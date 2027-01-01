<script lang="ts">
  import { glassRows } from "../services/glassSurfaces";
  import { glassTabs } from "../services/glassMotion";
  import { untrack } from "svelte";
  import {
    Activity,
    AudioLines,
    ChevronDown,
    Disc3,
    GripVertical,
    Heart,
    ListMusic,
    Loader2,
    MicVocal,
    MonitorSmartphone,
    Pause,
    Play,
    Repeat,
    Repeat1,
    Shuffle,
    SkipBack,
    SkipForward,
    Volume1,
    Volume2,
    VolumeX,
    X,
  } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { usesYouTubePlayback } from "../services/audioEngine";
  import { safeCssUrl } from "../services/colorUtils";
  import {
    formatDuration,
    formatLocalAudioQuality,
    formatLocalAudioTooltip,
    getAudioBadgeClasses,
    getTrackAudioFormat,
    resolveMediaSrc,
    resolveThumbnailSrc,
  } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import type { VisualizerStyle } from "../types/music";
  import AudioVisualizer from "./AudioVisualizer.svelte";
  import EqualizerBars from "./EqualizerBars.svelte";
  import LyricsView from "./LyricsView.svelte";
  import SleepTimerMenu from "./SleepTimerMenu.svelte";
  import SmoothSlider from "./SmoothSlider.svelte";

  const VISUALIZER_STYLES: VisualizerStyle[] = ["bars", "mirror", "wave"];
  function cycleVisualizerStyle() {
    const idx = VISUALIZER_STYLES.indexOf(player.settings.visualizerStyle || "bars");
    const next = VISUALIZER_STYLES[(idx + 1) % VISUALIZER_STYLES.length];
    player.updateSettings({ visualizerStyle: next });
  }

  let qDragFromIdx = $state<number | null>(null);
  let qDragOverIdx = $state<number | null>(null);
  let qListEl = $state<HTMLUListElement | null>(null);
  let queueLimit = $state(120);

  $effect(() => {
    if (qDragFromIdx === null) return;
    const handleMove = (event: PointerEvent) => {
      if (!qListEl) return;
      const items = Array.from(
        qListEl.querySelectorAll<HTMLElement>("[data-exp-queue-idx]"),
      );
      for (const el of items) {
        const rect = el.getBoundingClientRect();
        if (event.clientY >= rect.top && event.clientY <= rect.bottom) {
          qDragOverIdx = Number(el.dataset.expQueueIdx);
          break;
        }
      }
    };
    const cancel = () => {
      qDragFromIdx = null;
      qDragOverIdx = null;
    };
    const handleEnd = () => {
      const from = qDragFromIdx;
      const to = qDragOverIdx;
      if (from !== null && to !== null && from !== to) {
        player.reorderQueue(from, to);
      }
      qDragFromIdx = null;
      qDragOverIdx = null;
    };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", cancel);
    };
  });

  type OverlayPanel = "player" | "lyrics" | "queue";

  let heartKey = $state(0);
  let panel = $state<OverlayPanel>("player");

  // Smooth crossfade for main artwork and ambient backdrop
  let prevArt = $state<string | undefined>(undefined);
  let currArt = $state<string | undefined>(undefined);
  let artVisible = $state(true);

  const currentTrack = $derived(player.currentTrack);
  const isLiked = $derived(
    currentTrack
      ? player.likedTracks.some((tr) => tr.id === currentTrack.id)
      : false,
  );
  const RepeatIcon = $derived(player.repeatMode === "one" ? Repeat1 : Repeat);
  const VolumeIcon = $derived(
    player.volume === 0 ? VolumeX : player.volume < 0.45 ? Volume1 : Volume2,
  );
  const art = $derived(resolveMediaSrc(currentTrack?.artworkUrl));
  const glowArtCss = $derived(safeCssUrl(art));
  const showingSidePanel = $derived(panel !== "player");
  const hasOnlinePeer = $derived(
    Object.values(player.peerLiveStates).some((p) => p.online),
  );

  $effect(() => {
    const next = art;
    const current = untrack(() => currArt);
    if (next === current) return;

    untrack(() => {
      if (!current) {
        prevArt = undefined;
        currArt = next;
        artVisible = Boolean(next);
        return;
      }
      prevArt = current;
      currArt = next;
      artVisible = false;
    });

    if (!next || !current) return;

    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        artVisible = true;
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  });

  // Notify WebGL2 Liquid Glass engine across open/tab transitions (~360ms)
  $effect(() => {
    void panel;
    void player.isExpandedPlayerOpen;
    if (!player.isExpandedPlayerOpen) return;
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      window.dispatchEvent(new CustomEvent("bodo:liquid-remeasure"));
      if (now - start < 360) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  });

  const activeIdx = $derived.by(() => {
    if (!currentTrack) return -1;
    if (player.queueIndex >= 0 && player.queueIndex < player.queue.length) {
      return player.queueIndex;
    }
    return player.queue.findIndex((tr) => tr.id === currentTrack.id);
  });

  const upcomingEntries = $derived.by(() => {
    if (activeIdx >= 0) {
      const after = player.queue.slice(activeIdx + 1).map((track, offset) => ({
        track,
        originalIndex: activeIdx + 1 + offset,
      }));
      if (player.repeatMode === "all") {
        const before = player.queue.slice(0, activeIdx).map((track, idx) => ({
          track,
          originalIndex: idx,
        }));
        return [...after, ...before];
      }
      return after;
    }
    return player.queue.map((track, originalIndex) => ({
      track,
      originalIndex,
    }));
  });

  const modeTabs: { id: OverlayPanel; labelKey: "player.playingNow" | "player.lyrics" | "player.queue" }[] = [
    { id: "player", labelKey: "player.playingNow" },
    { id: "lyrics", labelKey: "player.lyrics" },
    { id: "queue", labelKey: "player.queue" },
  ];
</script>

<svelte:window
  onkeydown={(e) => {
    if (player.isExpandedPlayerOpen && e.key === "Escape" && !e.defaultPrevented &&
        !document.querySelector(":popover-open, dialog[open], [aria-modal=true]") &&
        !player.isConnectModalOpen && !player.sourcePickerTrack) {
      player.setExpandedPlayerOpen(false);
    }
  }}
/>

{#if player.isExpandedPlayerOpen && currentTrack}
  <div
    data-liquid-expanded="true"
    class="bodo-expanded animate-overlay-up fixed right-0 bottom-0 left-0 z-40 flex flex-col overflow-hidden {player
      .settings.customTitleBar
      ? 'top-0 md:top-8'
      : 'top-0'}"
  >
    <!-- Fondo temático (se oculta automáticamente en Liquid Glass con WebGL2 activo) -->
    <div class="bodo-expanded-bg pointer-events-none absolute inset-0 overflow-hidden">
      {#if glowArtCss}
        <div
          class="bodo-expanded-art-glow absolute -inset-12 scale-110 bg-cover bg-center blur-3xl transition-opacity duration-700"
          style="background-image: {glowArtCss};"
        ></div>
      {/if}
      <div class="bodo-expanded-scrim absolute inset-0"></div>
    </div>

    {#if player.settings.visualizerEnabled && player.settings.visualizerPlacement !== "compact"}
      <div class="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-[44%] opacity-45 sm:h-[52%]">
        <AudioVisualizer
          playing={player.isPlaying}
          style={player.settings.visualizerStyle || "bars"}
          barCount={64}
          fill
        />
      </div>
    {/if}

    <!-- Barra superior equilibrada de 3 columnas -->
    <header class="relative z-20 grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 py-3 sm:px-6 sm:py-4">
      <div class="flex items-center justify-start">
        <button
          type="button"
          onclick={() => player.setExpandedPlayerOpen(false)}
          aria-label={t("player.minimizePlayer")}
          class="bodo-expanded-pill inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-3 sm:px-3.5 text-[12.5px] font-medium text-zinc-100 transition hover:text-white active:scale-95"
        >
          <ChevronDown class="h-4.5 w-4.5 sm:h-4 sm:w-4" />
          <span class="hidden sm:inline">{t("player.minimize")}</span>
        </button>
      </div>

      <!-- Selector central segmentado -->
      <nav {@attach glassTabs}
        data-liquid-panel="expanded-nav"
        aria-label={t("player.playingNow")}
        class="bodo-expanded-seg inline-flex h-9 items-center gap-0.5 rounded-full p-1"
      >
        {#each modeTabs as tab (tab.id)}
          {const active = $derived(panel === tab.id)}
          <button
            type="button"
            onclick={() => (panel = tab.id)}
            aria-pressed={active}
            aria-label={t(tab.labelKey)}
            class="bodo-expanded-seg-btn inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 sm:px-3.5 text-[12px] font-semibold transition-all active:scale-95 {active
              ? 'is-active'
              : 'text-zinc-300/85 hover:text-white'}"
          >
            {#if tab.id === "player"}
              <Disc3 class="h-3.5 w-3.5 shrink-0" />
            {:else if tab.id === "lyrics"}
              <MicVocal class="h-3.5 w-3.5 shrink-0" />
            {:else}
              <ListMusic class="h-3.5 w-3.5 shrink-0" />
            {/if}
            <span class="hidden sm:inline">{t(tab.labelKey)}</span>
            {#if tab.id === "queue" && upcomingEntries.length > 0}
              <span class="hidden md:inline text-[10.5px] tabular-nums opacity-70">
                {upcomingEntries.length}
              </span>
            {/if}
          </button>
        {/each}
      </nav>

      <!-- Acciones derechas compactas (solo íconos, consistentes con PlayerBar) -->
      <div class="flex shrink-0 items-center justify-end gap-1.5">
        <div class="bodo-expanded-pill inline-flex h-9 min-w-9 items-center justify-center rounded-full">
          <SleepTimerMenu placement="bottom" compact />
        </div>

        <button
          type="button"
          onclick={() => player.setConnectModalOpen(true)}
          title={t("player.devicesTooltip")}
          aria-label={t("player.devicesTooltip")}
          class="bodo-expanded-pill relative inline-flex h-9 w-9 items-center justify-center rounded-full transition active:scale-95 {hasOnlinePeer
            ? 'text-emerald-400'
            : 'text-zinc-200 hover:text-white'}"
        >
          <MonitorSmartphone class="h-[17px] w-[17px]" />
          {#if hasOnlinePeer}
            <span class="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
          {/if}
        </button>

        {#if usesYouTubePlayback(currentTrack)}
          <button
            type="button"
            onclick={() => player.openSourcePicker(currentTrack)}
            title={player.pinnedYouTubeVersions[currentTrack.id]
              ? t("player.versionSaved")
              : t("player.versionChoose")}
            aria-label={t("player.versionChoose")}
            class="bodo-expanded-pill relative inline-flex h-9 w-9 items-center justify-center rounded-full transition active:scale-95 {player.pinnedYouTubeVersions[currentTrack.id]
              ? 'text-emerald-400'
              : 'text-zinc-200 hover:text-white'}"
          >
            <AudioLines class="h-[17px] w-[17px]" />
            {#if player.pinnedYouTubeVersions[currentTrack.id]}
              <span class="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
            {/if}
          </button>
        {/if}
      </div>
    </header>

    <!-- Cuerpo principal adaptativo -->
    <div
      class="expanded-body relative z-10 flex min-h-0 flex-1 items-center justify-center px-5 sm:px-8 pb-5 sm:pb-8 pt-1 {showingSidePanel
        ? 'gap-6 lg:gap-10 xl:gap-14'
        : ''}"
    >
      <!-- Columna izquierda / reproductor central -->
      <div
        data-liquid-panel={showingSidePanel ? "expanded-player" : "expanded-solo"}
        class="bodo-expanded-player-card flex-col items-center justify-center transition-[width,padding] duration-300 {showingSidePanel
          ? 'hidden w-[356px] xl:w-[392px] shrink-0 p-5 xl:p-6 lg:flex'
          : 'flex w-full max-w-[460px] p-5 sm:p-7'}"
      >
        <!-- Carátula con crossfade suave entre pistas -->
        <div
          class="bodo-expanded-art relative aspect-square w-full overflow-hidden shadow-2xl transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] {showingSidePanel
            ? 'max-w-[320px] xl:max-w-[344px]'
            : 'max-w-[min(76vw,340px)] sm:max-w-[384px]'} {player.isPlaying
            ? 'scale-100'
            : 'scale-[0.94]'}"
        >
          {#if prevArt}
            <img
              src={prevArt}
              alt=""
              aria-hidden="true"
              class="absolute inset-0 h-full w-full object-cover transition-opacity duration-500"
              style="opacity: {artVisible || !currArt ? 0 : 1};"
            />
          {/if}
          {#if currArt}
            {#key currArt}
              <img
                src={currArt}
                alt={currentTrack.title}
                class="absolute inset-0 h-full w-full object-cover transition-opacity duration-500"
                style="opacity: {artVisible ? 1 : 0};"
              />
            {/key}
          {:else}
            <div class="flex h-full w-full items-center justify-center bg-zinc-900/70 text-zinc-500">
              <Disc3 class="h-20 w-20" />
            </div>
          {/if}
        </div>

        <!-- Metadatos y Like -->
        <div class="mt-6 flex w-full items-center justify-between gap-3">
          <div class="min-w-0">
            <h1
              class="truncate font-extrabold tracking-tight text-white {showingSidePanel
                ? 'text-[20px] xl:text-[22px]'
                : 'text-[22px] sm:text-[26px]'}"
            >
              {currentTrack.title}
            </h1>
            <div class="mt-1 flex flex-wrap items-center gap-2">
              {#if !currentTrack.isLocal}
                <button
                  type="button"
                  onclick={() => void player.openArtistByName(currentTrack.artist)}
                  title={t("artist.openProfile", { artist: currentTrack.artist })}
                  class="truncate text-left text-[13.5px] sm:text-[14.5px] text-zinc-200/80 transition hover:text-white hover:underline"
                >
                  {currentTrack.artist}
                </button>
              {:else}
                <p class="truncate text-[13.5px] sm:text-[14.5px] text-zinc-200/80">
                  {currentTrack.artist}
                </p>
              {/if}
              {#if currentTrack.isLocal}
                {const quality = $derived(formatLocalAudioQuality(currentTrack))}
                <span
                  title={formatLocalAudioTooltip(currentTrack)}
                  class="inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-[10px] font-semibold tracking-wide uppercase {getAudioBadgeClasses(
                    currentTrack,
                  )}"
                >
                  {getTrackAudioFormat(currentTrack) ?? "LOCAL"}{quality
                    ? ` · ${quality}`
                    : ""}
                </span>
              {/if}
            </div>
          </div>

          {#key heartKey}
            <button
              type="button"
              onclick={() => {
                heartKey += 1;
                player.toggleLikeTrack(currentTrack);
              }}
              aria-label={isLiked ? t("player.likeRemove") : t("player.likeAdd")}
              class="shrink-0 rounded-full p-2 transition hover:bg-white/[0.08] {isLiked
                ? 'text-accent animate-heart-pop'
                : 'text-zinc-300/80 hover:text-white'}"
            >
              <Heart class="h-5.5 w-5.5" fill={isLiked ? "currentColor" : "none"} />
            </button>
          {/key}
        </div>

        <!-- Visualizador en tiempo real -->
        {#if player.settings.visualizerEnabled && player.settings.visualizerPlacement === "compact"}
          <div class="compact-spectrum group/vis relative mt-3.5 w-full px-1">
            <AudioVisualizer
              playing={player.isPlaying}
              style={player.settings.visualizerStyle || "bars"}
              height={showingSidePanel ? 34 : 42}
              barCount={showingSidePanel ? 30 : 38}
            />
            <button
              type="button"
              onclick={cycleVisualizerStyle}
              title={t("visualizer.cycleStyle")}
              aria-label={t("visualizer.cycleStyle")}
              class="absolute top-0 right-1 inline-flex items-center gap-1 rounded-full bg-black/50 px-2 py-0.5 text-[10px] font-semibold text-zinc-200 opacity-0 ring-1 ring-white/10 transition hover:text-white focus-visible:opacity-100 group-hover/vis:opacity-100"
            >
              <Activity class="h-3 w-3" />
              {player.settings.visualizerStyle === "mirror"
                ? t("visualizer.styleMirror")
                : player.settings.visualizerStyle === "wave"
                  ? t("visualizer.styleWave")
                  : t("visualizer.styleBars")}
            </button>
          </div>
        {/if}

        <!-- Barra de progreso -->
        <div class="mt-5 w-full">
          {#key player.currentTrack?.id}
            <SmoothSlider
              value={player.progress}
              min={0}
              max={1}
              step={0.001}
              ariaLabel={t("player.progress")}
              formatTooltip={(val) => formatDuration(val * player.durationMs)}
              commitOnRelease
              onChange={player.seekTo}
            />
          {/key}
          <div class="mt-1.5 flex justify-between text-[11.5px] font-medium tabular-nums text-zinc-300/75">
            <span>{formatDuration(player.elapsedMs)}</span>
            <span>{formatDuration(player.durationMs)}</span>
          </div>
        </div>

        <!-- Controles principales -->
        <div class="mt-4 sm:mt-5 flex w-full items-center justify-between px-1 sm:justify-center sm:gap-6">
          <button
            type="button"
            onclick={player.toggleShuffle}
            aria-label={t("player.shuffle")}
            class="rounded-full p-2 transition hover:bg-white/[0.08] active:scale-90 {player.isShuffled
              ? 'text-accent'
              : 'text-zinc-300/85 hover:text-white'}"
          >
            <Shuffle class="h-4.5 w-4.5" />
          </button>

          <button
            type="button"
            onclick={player.playPrevious}
            aria-label={t("player.previous")}
            class="rounded-full p-2 text-zinc-100 transition hover:bg-white/[0.08] hover:text-white active:scale-90"
          >
            <SkipBack class="h-5.5 w-5.5 fill-current" />
          </button>

          <button
            type="button"
            onclick={player.togglePlay}
            aria-label={player.isPlaying ? t("player.pause") : t("player.play")}
            class="bodo-expanded-play-btn flex h-14 w-14 items-center justify-center rounded-full shadow-xl transition hover:scale-105 active:scale-95"
          >
            {#if player.audioStatus === "loading"}
              <Loader2 class="h-6 w-6 animate-spin" />
            {:else if player.isPlaying}
              <Pause class="h-6 w-6 fill-current" />
            {:else}
              <Play class="h-6 w-6 translate-x-0.5 fill-current" />
            {/if}
          </button>

          <button
            type="button"
            onclick={() => player.playNext(false)}
            aria-label={t("player.next")}
            class="rounded-full p-2 text-zinc-100 transition hover:bg-white/[0.08] hover:text-white active:scale-90"
          >
            <SkipForward class="h-5.5 w-5.5 fill-current" />
          </button>

          <button
            type="button"
            onclick={player.cycleRepeat}
            aria-label={t("player.repeat")}
            class="rounded-full p-2 transition hover:bg-white/[0.08] active:scale-90 {player.repeatMode !== 'off'
              ? 'text-accent'
              : 'text-zinc-300/85 hover:text-white'}"
          >
            <RepeatIcon class="h-4.5 w-4.5" />
          </button>
        </div>

        <!-- Control de volumen integrado (escritorio / tablet) -->
        <div class="mt-5 hidden sm:flex w-full max-w-[260px] items-center gap-2.5 text-zinc-300/80">
          <button
            type="button"
            onclick={player.toggleMute}
            aria-label={player.volume === 0 ? t("player.unmute") : t("player.mute")}
            class="rounded-full p-1 transition hover:bg-white/[0.08] hover:text-white"
          >
            <VolumeIcon class="h-4 w-4" />
          </button>
          <SmoothSlider
            value={player.volume}
            min={0}
            max={1}
            step={0.01}
            fillColor="#ffffff"
            hideThumbUntilHover
            allowWheel
            ariaLabel={t("player.volume")}
            formatTooltip={(val) => `${Math.round(val * 100)}%`}
            onChange={player.setVolume}
            class="flex-1"
          />
        </div>
      </div>

      <!-- Panel de Letras -->
      {#if panel === "lyrics"}
        <div
          data-liquid-panel="expanded-lyrics"
          class="bodo-expanded-panel animate-view-enter flex h-full min-h-0 w-full max-w-[700px] flex-1 flex-col overflow-hidden"
        >
          <LyricsView variant="full" />
        </div>
      {/if}

      <!-- Panel de Cola -->
      {#if panel === "queue"}
        <div
          data-liquid-panel="expanded-queue"
          class="bodo-expanded-panel animate-view-enter flex h-full min-h-0 w-full max-w-[520px] flex-1 flex-col overflow-hidden lg:flex-none"
        >
          <div
            {@attach glassRows}
            class="queue-list bodo-expanded-queue-scroll min-h-0 flex-1 overflow-y-auto px-3.5 py-3.5 sm:px-4 sm:py-4"
            onscroll={({ currentTarget: el }) => {
              if (queueLimit < upcomingEntries.length && el.scrollHeight - el.scrollTop - el.clientHeight < 360) queueLimit += 120;
            }}
          >
            <p class="mb-2 px-2 text-[10.5px] font-bold tracking-[0.14em] text-zinc-300/75 uppercase">
              {t("player.playingNowFull")}
            </p>
            <div class="queue-active-row mb-5 flex items-center gap-3 rounded-xl px-3 py-2.5">
              <div class="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/10">
                {#if art}
                  <img
                    src={art}
                    alt={currentTrack.title}
                    class="h-full w-full object-cover"
                  />
                {:else}
                  <div class="flex h-full w-full items-center justify-center text-zinc-500">
                    <Disc3 class="h-4 w-4" />
                  </div>
                {/if}
                <div class="absolute inset-0 flex items-center justify-center bg-black/45">
                  <EqualizerBars playing={player.isPlaying} />
                </div>
              </div>
              <div class="min-w-0 flex-1">
                <p class="truncate text-[13.5px] font-semibold text-white">
                  {currentTrack.title}
                </p>
                <p class="truncate text-[12px] text-zinc-200/80">
                  {currentTrack.artist}
                </p>
              </div>
              <span class="shrink-0 text-[11.5px] tabular-nums text-zinc-200/80">
                {formatDuration(currentTrack.durationMs)}
              </span>
            </div>

            <p class="mb-2 px-2 text-[10.5px] font-bold tracking-[0.14em] text-zinc-400 uppercase">
              {t("player.upNext", { count: upcomingEntries.length })}
            </p>

            {#if upcomingEntries.length === 0}
              <div class="py-12 text-center text-[13px] text-zinc-400">
                {t("player.noMoreInQueue")}
              </div>
            {:else}
              <ul bind:this={qListEl} class="flex flex-col gap-0.5">
                {#each upcomingEntries.slice(0, queueLimit) as entry (`${entry.track.id}-${entry.originalIndex}`)}
                  {const thumb = $derived(resolveThumbnailSrc(entry.track.artworkUrl))}
                  {const isDragging = $derived(qDragFromIdx === entry.originalIndex)}
                  {const isDragTarget = $derived(qDragOverIdx === entry.originalIndex && qDragFromIdx !== null && qDragFromIdx !== entry.originalIndex)}
                  <li
                    data-exp-queue-idx={entry.originalIndex}
                    class="group flex items-center gap-1.5 rounded-xl px-2 py-1.5 transition hover:bg-white/[0.06] active:bg-white/10 {isDragging ? 'opacity-45' : ''} {isDragTarget ? 'ring-1 ring-[var(--sc-accent)]/70 bg-white/[0.08]' : ''}"
                  >
                    <button
                      type="button"
                      aria-label={t("dnd.dragTrackHint")}
                      onpointerdown={(e) => {
                        if (e.button !== 0 || !e.isPrimary) return;
                        e.preventDefault();
                        qDragFromIdx = entry.originalIndex;
                        qDragOverIdx = entry.originalIndex;
                      }}
                      class="hidden sm:inline-flex cursor-grab touch-none rounded p-1 text-zinc-500 opacity-0 transition hover:text-zinc-200 active:cursor-grabbing group-hover:opacity-100"
                    >
                      <GripVertical class="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onclick={() =>
                        player.jumpToQueueIndex(entry.originalIndex)}
                      class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <div class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800/90 ring-1 ring-white/[0.08]">
                        {#if thumb}
                          <img
                            src={thumb}
                            alt={entry.track.title}
                            loading="lazy"
                            class="h-full w-full object-cover"
                          />
                        {:else}
                          <Disc3 class="h-4 w-4 text-zinc-500" />
                        {/if}
                      </div>
                      <div class="min-w-0 flex-1">
                        <p class="truncate text-[13px] font-medium text-zinc-100 group-hover:text-white">
                          {entry.track.title}
                        </p>
                        <p class="truncate text-[11.5px] text-zinc-400">
                          {entry.track.artist}
                        </p>
                      </div>
                      <span class="shrink-0 text-[11px] tabular-nums text-zinc-400/90">
                        {formatDuration(entry.track.durationMs)}
                      </span>
                    </button>
                    <button
                      type="button"
                      onclick={() => player.removeFromQueue(entry.originalIndex)}
                      aria-label={t("player.removeFromQueue")}
                      class="rounded-full p-1.5 text-zinc-400 opacity-70 transition hover:bg-white/10 hover:text-white hover:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                    >
                      <X class="h-3.5 w-3.5" />
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        </div>
      {/if}
    </div>

    <!-- Mini barra de controles en móvil cuando estás viendo Letras o Cola -->
    {#if showingSidePanel}
      <div
        data-liquid-panel="expanded-mini"
        class="bodo-expanded-mini relative z-20 flex lg:hidden shrink-0 items-center justify-between gap-3 px-4 py-3"
      >
        <button
          type="button"
          onclick={() => (panel = "player")}
          class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <div class="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/10">
            {#if art}
              <img
                src={art}
                alt={currentTrack.title}
                class="h-full w-full object-cover"
              />
            {:else}
              <div class="flex h-full w-full items-center justify-center text-zinc-500">
                <Disc3 class="h-4 w-4" />
              </div>
            {/if}
          </div>
          <div class="min-w-0">
            <p class="truncate text-[13px] font-semibold text-white">
              {currentTrack.title}
            </p>
            <p class="truncate text-[11.5px] text-zinc-300/80">
              {currentTrack.artist}
            </p>
          </div>
        </button>

        <div class="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onclick={player.togglePlay}
            aria-label={player.isPlaying ? t("player.pause") : t("player.play")}
            class="bodo-expanded-play-btn flex h-9 w-9 items-center justify-center rounded-full shadow active:scale-95"
          >
            {#if player.audioStatus === "loading"}
              <Loader2 class="h-4 w-4 animate-spin" />
            {:else if player.isPlaying}
              <Pause class="h-4 w-4 fill-current" />
            {:else}
              <Play class="h-4 w-4 translate-x-[1px] fill-current" />
            {/if}
          </button>
          <button
            type="button"
            onclick={() => player.playNext(false)}
            aria-label={t("player.next")}
            class="rounded-full p-2 text-zinc-100 active:scale-90"
          >
            <SkipForward class="h-4 w-4 fill-current" />
          </button>
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  .expanded-body { container-type: size; }
  .bodo-expanded-player-card {
    max-height: 100%;
    overflow-y: auto;
    justify-content: safe center;
    --controls-height: 324px;
  }
  .bodo-expanded-player-card > :global(*) { flex-shrink: 0; }
  .bodo-expanded-player-card:has(.compact-spectrum) { --controls-height: 382px; }
  .bodo-expanded-player-card .bodo-expanded-art {
    width: clamp(86px, 100cqh - var(--controls-height), 100%);
  }
  @container (height < 620px) {
    .bodo-expanded-player-card {
      padding-block: 14px;
      --controls-height: 244px;
    }
    .bodo-expanded-player-card:has(.compact-spectrum) { --controls-height: 296px; }
    .bodo-expanded-player-card > div:not(.bodo-expanded-art) { margin-top: 10px; }
    .bodo-expanded-player-card .bodo-expanded-play-btn { width: 46px; height: 46px; }
  }
  @media (max-width: 639px) {
    .bodo-expanded-player-card { --controls-height: 245px; }
    .bodo-expanded-player-card:has(.compact-spectrum) { --controls-height: 303px; }
  }
  @media (max-width: 480px) {
    .bodo-expanded > header { grid-template-columns: auto 1fr auto; padding-inline: 8px; }
    .bodo-expanded-seg { justify-self: center; }
    .bodo-expanded-seg-btn { padding-inline: 7px; }
  }
</style>
