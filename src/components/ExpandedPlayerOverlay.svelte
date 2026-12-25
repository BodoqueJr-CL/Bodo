<script lang="ts">
  import {
    AudioLines,
    ChevronDown,
    Disc3,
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
    X,
  } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { safeCssUrl } from "../services/colorUtils";
  import { usesYouTubePlayback } from "../services/audioEngine";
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
  import EqualizerBars from "./EqualizerBars.svelte";
  import LyricsView from "./LyricsView.svelte";
  import SleepTimerMenu from "./SleepTimerMenu.svelte";
  import SmoothSlider from "./SmoothSlider.svelte";

  type OverlayPanel = "player" | "lyrics" | "queue";

  let heartKey = $state(0);
  let panel = $state<OverlayPanel>("player");

  const currentTrack = $derived(player.currentTrack);
  const isLiked = $derived(
    currentTrack
      ? player.likedTracks.some((tr) => tr.id === currentTrack.id)
      : false,
  );
  const RepeatIcon = $derived(player.repeatMode === "one" ? Repeat1 : Repeat);
  const art = $derived(resolveMediaSrc(currentTrack?.artworkUrl));
  const glowArtCss = $derived(
    safeCssUrl(resolveThumbnailSrc(currentTrack?.artworkUrl) ?? art),
  );
  const showingSidePanel = $derived(panel !== "player");
  const hasOnlinePeer = $derived(
    Object.values(player.peerLiveStates).some((p) => p.online),
  );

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
</script>

<svelte:window
  onkeydown={(e) => {
    if (player.isExpandedPlayerOpen && e.key === "Escape") {
      player.setExpandedPlayerOpen(false);
    }
  }}
/>

{#if player.isExpandedPlayerOpen && currentTrack}
  <div
    class="animate-overlay-up fixed right-0 bottom-0 left-0 z-40 flex flex-col overflow-hidden {player
      .settings.customTitleBar
      ? 'top-0 md:top-8'
      : 'top-0'}"
    style="background-color: var(--bodo-bg);"
  >
    {#if glowArtCss}
      <div
        class="pointer-events-none absolute inset-0 scale-110 bg-cover bg-center opacity-28 blur-3xl transition-opacity duration-700"
        style="background-image: {glowArtCss};"
      ></div>
    {/if}
    <div class="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-black/65 to-[var(--bodo-bg)]"></div>

    <!-- Barra superior compacta -->
    <div class="relative z-10 flex shrink-0 items-center justify-between gap-2 px-4 py-3.5 sm:px-6 sm:py-5">
      <button
        type="button"
        onclick={() => player.setExpandedPlayerOpen(false)}
        aria-label={t("player.minimizePlayer")}
        class="inline-flex h-9 sm:h-auto items-center justify-center gap-1.5 rounded-full bg-white/[0.09] px-2.5 sm:px-3.5 sm:py-1.5 text-[12.5px] font-medium text-white transition hover:bg-white/[0.15] active:scale-95"
      >
        <ChevronDown class="h-4.5 w-4.5 sm:h-4 sm:w-4" />
        <span class="hidden sm:inline">{t("player.minimize")}</span>
      </button>

      <span class="truncate text-[10.5px] sm:text-[11px] font-bold tracking-[0.18em] text-zinc-300 uppercase">
        {panel === "lyrics"
          ? t("player.lyrics")
          : panel === "queue"
            ? `${t("player.queue")} (${player.queue.length})`
            : t("player.playingNow")}
      </span>

      <div class="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <div class="inline-flex h-9 items-center rounded-full bg-white/[0.09] px-1">
          <SleepTimerMenu placement="bottom" compact />
        </div>

        <button
          type="button"
          onclick={() => player.setConnectModalOpen(true)}
          title={t("player.devicesTooltip")}
          aria-label={t("player.devicesTooltip")}
          class="relative inline-flex h-9 sm:h-auto items-center justify-center gap-1.5 rounded-full px-2.5 sm:px-3 sm:py-1.5 text-[12.5px] font-medium transition active:scale-95 {hasOnlinePeer
            ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25'
            : 'bg-white/[0.09] text-white hover:bg-white/[0.15]'}"
        >
          <MonitorSmartphone class="h-4 w-4" />
          <span class="hidden sm:inline">{t("player.devices")}</span>
        </button>

        {#if usesYouTubePlayback(currentTrack)}
          <button
            type="button"
            onclick={() => player.openSourcePicker(currentTrack)}
            title={player.pinnedYouTubeVersions[currentTrack.id]
              ? t("player.versionSaved")
              : t("player.versionChoose")}
            aria-label={t("player.versionChoose")}
            class="relative inline-flex h-9 sm:h-auto items-center justify-center gap-1.5 rounded-full bg-white/[0.09] px-2.5 sm:px-3 sm:py-1.5 text-[12.5px] font-medium text-white transition hover:bg-white/[0.15] active:scale-95"
          >
            <AudioLines class="h-4 w-4" />
            <span class="hidden sm:inline">{t("player.version")}</span>
            {#if player.pinnedYouTubeVersions[currentTrack.id]}
              <span class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
            {/if}
          </button>
        {/if}

        <button
          type="button"
          onclick={() => (panel = panel === "lyrics" ? "player" : "lyrics")}
          aria-label={t("player.lyrics")}
          class="inline-flex h-9 sm:h-auto items-center justify-center gap-1.5 rounded-full px-2.5 sm:px-3.5 sm:py-1.5 text-[12.5px] font-medium transition active:scale-95 {panel ===
          'lyrics'
            ? 'bg-white text-zinc-900'
            : 'bg-white/[0.09] text-white hover:bg-white/[0.15]'}"
        >
          <MicVocal class="h-4 w-4" />
          <span class="hidden sm:inline">{t("player.lyrics")}</span>
        </button>

        <button
          type="button"
          onclick={() => (panel = panel === "queue" ? "player" : "queue")}
          aria-label={t("player.queue")}
          class="inline-flex h-9 sm:h-auto items-center justify-center gap-1.5 rounded-full px-2.5 sm:px-3.5 sm:py-1.5 text-[12.5px] font-medium transition active:scale-95 {panel ===
          'queue'
            ? 'bg-white text-zinc-900'
            : 'bg-white/[0.09] text-white hover:bg-white/[0.15]'}"
        >
          <ListMusic class="h-4 w-4" />
          <span class="hidden sm:inline">{t("player.queue")}</span>
        </button>
      </div>
    </div>

    <!-- Cuerpo principal -->
    <div class="relative z-10 flex min-h-0 flex-1 items-center justify-center gap-10 lg:gap-14 px-5 sm:px-6 pb-4 sm:pb-8">
      <div
        class="flex flex-col items-center justify-center {showingSidePanel
          ? 'hidden w-[380px] shrink-0 lg:flex'
          : 'w-full max-w-[440px]'}"
      >
        <div
          class="aspect-square w-full max-w-[min(74vw,300px)] sm:max-w-[340px] overflow-hidden rounded-2xl bg-zinc-900 shadow-2xl ring-1 ring-white/10 transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] {player.isPlaying
            ? 'scale-100'
            : 'scale-[0.95]'}"
        >
          {#if art}
            <img
              src={art}
              alt={currentTrack.title}
              class="h-full w-full object-cover"
            />
          {:else}
            <div class="flex h-full w-full items-center justify-center text-zinc-600">
              <Disc3 class="h-20 w-20" />
            </div>
          {/if}
        </div>

        <div class="mt-6 sm:mt-7 flex w-full items-center justify-between gap-3">
          <div class="min-w-0">
            <h1 class="truncate text-[20px] sm:text-2xl font-extrabold text-white">
              {currentTrack.title}
            </h1>
            <div class="mt-1 flex flex-wrap items-center gap-2">
              <p class="truncate text-[13.5px] sm:text-[14px] text-zinc-300">
                {currentTrack.artist}
              </p>
              {#if currentTrack.isLocal}
                {@const quality = formatLocalAudioQuality(currentTrack)}
                <span
                  title={formatLocalAudioTooltip(currentTrack)}
                  class="inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-[10.5px] font-semibold tracking-wide uppercase {getAudioBadgeClasses(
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
              class="shrink-0 rounded-full p-2 transition {isLiked
                ? 'text-accent animate-heart-pop'
                : 'text-zinc-400 hover:text-white'}"
            >
              <Heart class="h-6 w-6" fill={isLiked ? "currentColor" : "none"} />
            </button>
          {/key}
        </div>

        <div class="mt-5 sm:mt-6 w-full">
          <SmoothSlider
            value={player.progress}
            min={0}
            max={1}
            step={0.001}
            ariaLabel={t("player.progress")}
            formatTooltip={(val) => formatDuration(val * player.durationMs)}
            onChange={player.seekTo}
          />
          <div class="mt-1.5 flex justify-between text-[12px] tabular-nums text-zinc-400">
            <span>{formatDuration(player.elapsedMs)}</span>
            <span>{formatDuration(player.durationMs)}</span>
          </div>
        </div>

        <div class="mt-5 sm:mt-6 flex w-full items-center justify-between px-1 sm:justify-center sm:gap-7">
          <button
            type="button"
            onclick={player.toggleShuffle}
            aria-label={t("player.shuffle")}
            class="p-2 transition active:scale-90 {player.isShuffled
              ? 'text-accent'
              : 'text-zinc-400 hover:text-white'}"
          >
            <Shuffle class="h-5 w-5" />
          </button>
          <button
            type="button"
            onclick={player.playPrevious}
            aria-label={t("player.previous")}
            class="p-2 text-zinc-200 transition hover:text-white active:scale-90"
          >
            <SkipBack class="h-6 w-6 fill-current" />
          </button>
          <button
            type="button"
            onclick={player.togglePlay}
            aria-label={player.isPlaying ? t("player.pause") : t("player.play")}
            class="flex h-15 w-15 sm:h-14 sm:w-14 items-center justify-center rounded-full bg-white text-zinc-950 shadow-xl transition hover:scale-105 active:scale-95"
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
            class="p-2 text-zinc-200 transition hover:text-white active:scale-90"
          >
            <SkipForward class="h-6 w-6 fill-current" />
          </button>
          <button
            type="button"
            onclick={player.cycleRepeat}
            aria-label={t("player.repeat")}
            class="p-2 transition active:scale-90 {player.repeatMode !== 'off'
              ? 'text-accent'
              : 'text-zinc-400 hover:text-white'}"
          >
            <RepeatIcon class="h-5 w-5" />
          </button>
        </div>
      </div>

      <!-- Panel de Letras -->
      {#if panel === "lyrics"}
        <div class="h-full min-h-0 w-full max-w-[640px] flex-1 lg:flex-none">
          <LyricsView variant="full" />
        </div>
      {/if}

      <!-- Panel de Cola -->
      {#if panel === "queue"}
        <div class="flex h-full min-h-0 w-full max-w-[540px] flex-1 flex-col overflow-hidden rounded-2xl bg-black/25 ring-1 ring-white/[0.08] lg:flex-none">
          <div class="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            <p class="mb-1.5 px-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
              {t("player.playingNowFull")}
            </p>
            <div class="queue-active-row mb-4 flex items-center gap-3 rounded-xl px-2.5 py-2">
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
                <p class="truncate text-[12px] text-zinc-300/80">
                  {currentTrack.artist}
                </p>
              </div>
              <span class="shrink-0 text-[11.5px] tabular-nums text-zinc-300">
                {formatDuration(currentTrack.durationMs)}
              </span>
            </div>

            <p class="mb-1.5 px-2 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
              {t("player.upNext", { count: upcomingEntries.length })}
            </p>

            {#if upcomingEntries.length === 0}
              <div class="py-12 text-center text-[13px] text-zinc-400">
                {t("player.noMoreInQueue")}
              </div>
            {:else}
              <ul class="flex flex-col gap-0.5">
                {#each upcomingEntries.slice(0, 120) as entry (`${entry.track.id}-${entry.originalIndex}`)}
                  {@const thumb = resolveThumbnailSrc(entry.track.artworkUrl)}
                  <li class="flex items-center gap-2 rounded-xl px-2 py-1.5 active:bg-white/10">
                    <button
                      type="button"
                      onclick={() =>
                        player.jumpToQueueIndex(entry.originalIndex)}
                      class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <div class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.07]">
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
                        <p class="truncate text-[13px] font-medium text-zinc-100">
                          {entry.track.title}
                        </p>
                        <p class="truncate text-[11.5px] text-zinc-400">
                          {entry.track.artist}
                        </p>
                      </div>
                      <span class="shrink-0 text-[11px] tabular-nums text-zinc-500">
                        {formatDuration(entry.track.durationMs)}
                      </span>
                    </button>
                    <button
                      type="button"
                      onclick={() => player.removeFromQueue(entry.originalIndex)}
                      aria-label={t("player.removeFromQueue")}
                      class="rounded-full p-1.5 text-zinc-500 active:bg-white/10 active:text-white"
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
      <div class="relative z-10 flex lg:hidden shrink-0 items-center justify-between gap-3 border-t border-white/[0.08] bg-black/45 px-4 py-3 backdrop-blur-xl">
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
            <p class="truncate text-[11.5px] text-zinc-400">
              {currentTrack.artist}
            </p>
          </div>
        </button>

        <div class="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onclick={player.togglePlay}
            aria-label={player.isPlaying ? t("player.pause") : t("player.play")}
            class="flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-950 shadow active:scale-95"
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
            class="rounded-full p-2 text-zinc-200 active:scale-90"
          >
            <SkipForward class="h-4 w-4 fill-current" />
          </button>
        </div>
      </div>
    {/if}
  </div>
{/if}
