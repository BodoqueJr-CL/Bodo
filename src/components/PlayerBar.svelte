<script lang="ts">
  import LiquidLens from "./LiquidLens.svelte";
  import {
    AudioLines,
    Disc3,
    Heart,
    ListMusic,
    Loader2,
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
  } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { usesYouTubePlayback } from "../services/audioEngine";
  import {
    formatDuration,
    formatLocalAudioQuality,
    formatLocalAudioTooltip,
    getAudioBadgeClasses,
    getTrackAudioFormat,
    resolveMediaSrc,
  } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import AudioOutputMenu from "./AudioOutputMenu.svelte";
  import SleepTimerMenu from "./SleepTimerMenu.svelte";
  import SmoothSlider from "./SmoothSlider.svelte";

  let heartKey = $state(0);

  const hasOnlinePeer = $derived(
    Object.values(player.peerLiveStates).some((p) => p.online),
  );
  const isLiked = $derived(
    player.currentTrack
      ? player.likedTracks.some((tr) => tr.id === player.currentTrack!.id)
      : false,
  );
  const RepeatIcon = $derived(player.repeatMode === "one" ? Repeat1 : Repeat);
  const VolumeIcon = $derived(
    player.volume === 0 ? VolumeX : player.volume < 0.45 ? Volume1 : Volume2,
  );
  const currentArt = $derived(resolveMediaSrc(player.currentTrack?.artworkUrl));
</script>

<footer
  data-liquid-panel="player"
  class="bodo-player app-chrome relative flex h-[66px] md:h-[var(--player-height,76px)] shrink-0 items-center justify-between gap-2 md:gap-4 px-3 md:px-4 backdrop-blur-md"
>
  <!-- Barra de progreso delgada arriba del mini-reproductor en móvil -->
  {#if player.currentTrack}
    <div class="pointer-events-none absolute top-0 right-2 left-2 h-[2.5px] overflow-hidden rounded-full bg-white/10 md:hidden">
      <div
        class="bg-accent h-full transition-[width] duration-200 {player.audioStatus ===
        'loading'
          ? 'animate-pulse'
          : ''}"
        style="width: {player.audioStatus === 'loading'
          ? 38
          : Math.max(0, Math.min(100, player.progress * 100))}%;"
      ></div>
    </div>
  {/if}

  {#if player.settings.ambientGlow && player.currentTrack}
    <div
      class="bodo-player-glow pointer-events-none hidden md:block absolute top-0 right-1/4 left-1/4 h-[1px] opacity-60 transition-opacity duration-500"
      style="background: linear-gradient(90deg, transparent 0%, var(--sc-accent) 50%, transparent 100%);"
    ></div>
  {/if}

  <!-- Pista actual -->
  <div class="flex min-w-0 flex-1 md:flex-none md:w-[28%] items-center gap-2.5 md:gap-3">
    <button
      type="button"
      onclick={() => player.currentTrack && player.setExpandedPlayerOpen(true)}
      disabled={!player.currentTrack}
      title={player.currentTrack ? t("player.expanded") : undefined}
      aria-label={player.currentTrack ? t("player.expanded") : undefined}
      class="group relative flex h-[44px] w-[44px] md:h-[52px] md:w-[52px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/[0.06] text-zinc-600 ring-1 ring-white/[0.08] transition-all hover:ring-[var(--sc-accent)]/60 disabled:hover:ring-white/[0.08]"
    >
      {#if currentArt}
        <img
          src={currentArt}
          alt={player.currentTrack?.title ?? ""}
          class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
        />
      {:else}
        <Disc3 class="h-5 w-5" />
      {/if}
    </button>

    <div class="min-w-0 flex-1 md:max-w-[230px]">
      <p class="truncate text-[13.5px] font-semibold text-white">
        {player.currentTrack
          ? player.currentTrack.title
          : t("player.nothingPlaying")}
      </p>
      <div class="flex items-center gap-1.5">
        {#if player.currentTrack && !player.currentTrack.isLocal}
          {const artistName = $derived(player.currentTrack.artist)}
          <button
            type="button"
            onclick={() => void player.openArtistByName(artistName)}
            title={t("artist.openProfile", { artist: artistName })}
            class="truncate text-left text-[12px] text-zinc-400 transition hover:text-white hover:underline"
          >
            {player.audioStatus === "loading"
              ? t("player.loadingAudio", { artist: artistName })
              : artistName}
          </button>
        {:else}
          <p class="truncate text-[12px] text-zinc-400">
            {player.currentTrack
              ? player.audioStatus === "loading"
                ? t("player.loadingAudio", { artist: player.currentTrack.artist })
                : player.currentTrack.artist
              : t("player.pickTrack")}
          </p>
        {/if}
        {#if player.currentTrack?.isLocal}
          {const quality = $derived(formatLocalAudioQuality(player.currentTrack))}
          <span
            title={formatLocalAudioTooltip(player.currentTrack)}
            class="hidden xl:inline-flex shrink-0 items-center rounded px-1.5 py-[1px] text-[9.5px] font-semibold tracking-wide uppercase {getAudioBadgeClasses(
              player.currentTrack,
            )}"
          >
            {getTrackAudioFormat(player.currentTrack) ?? "LOCAL"}{quality
              ? ` · ${quality}`
              : ""}
          </span>
        {/if}
      </div>
    </div>

    {#if player.currentTrack}
      {const track = $derived(player.currentTrack)}
      {#key heartKey}
        <button
          type="button"
          onclick={() => {
            heartKey += 1;
            player.toggleLikeTrack(track);
          }}
          aria-label={isLiked ? t("player.likeRemove") : t("player.likeAdd")}
          class="hidden md:inline-flex shrink-0 rounded-full p-1.5 transition {isLiked
            ? 'text-accent animate-heart-pop'
            : 'text-zinc-400 hover:text-white'}"
        >
          <Heart class="h-4 w-4" fill={isLiked ? "currentColor" : "none"} />
        </button>
      {/key}
    {/if}
  </div>

  <!-- Controles compactos solo en móvil -->
  <div class="flex md:hidden shrink-0 items-center gap-1.5">
    {#if player.currentTrack}
      {const track = $derived(player.currentTrack)}
      <button
        type="button"
        onclick={() => {
          heartKey += 1;
          player.toggleLikeTrack(track);
        }}
        aria-label={isLiked ? t("player.likeRemove") : t("player.likeAdd")}
        class="rounded-full p-2 transition {isLiked
          ? 'text-accent'
          : 'text-zinc-400'}"
      >
        <Heart class="h-4 w-4" fill={isLiked ? "currentColor" : "none"} />
      </button>
    {/if}
    <button
      type="button"
      onclick={player.togglePlay}
      disabled={!player.currentTrack}
      aria-label={player.isPlaying ? t("player.pause") : t("player.play")}
      class="flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-950 shadow transition active:scale-95 disabled:opacity-40"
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
      disabled={!player.currentTrack}
      aria-label={t("player.next")}
      class="rounded-full p-2 text-zinc-200 transition active:scale-90 disabled:opacity-40"
    >
      <SkipForward class="h-4 w-4 fill-current" />
    </button>
  </div>

  <!-- Controles y barra de progreso suave (desktop) -->
  <div class="player-transport hidden md:flex w-[44%] max-w-[600px] flex-col items-center gap-1">
    <div class="flex items-center gap-5">
      <button
        type="button"
        onclick={player.toggleShuffle}
        aria-pressed={player.isShuffled}
        aria-label={t("player.shuffle")}
        class="transition active:scale-90 {player.isShuffled
          ? 'text-accent'
          : 'text-zinc-400 hover:text-white'}"
      >
        <Shuffle class="h-4 w-4" />
      </button>

      <button
        type="button"
        onclick={player.playPrevious}
        disabled={!player.currentTrack}
        aria-label={t("player.previous")}
        class="text-zinc-200 transition hover:text-white active:scale-90 disabled:cursor-not-allowed disabled:text-zinc-600"
      >
        <SkipBack class="h-[18px] w-[18px] fill-current" />
      </button>

      <button
        type="button"
        onclick={player.togglePlay}
        disabled={!player.currentTrack}
        aria-label={player.isPlaying ? t("player.pause") : t("player.play")}
        class="flex h-10 w-10 items-center justify-center rounded-full bg-white text-zinc-950 shadow-md transition-all duration-150 hover:scale-105 active:scale-95 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400 disabled:hover:scale-100"
      >
        {#if player.audioStatus === "loading"}
          <Loader2 class="h-4.5 w-4.5 animate-spin" />
        {:else if player.isPlaying}
          <Pause class="h-4.5 w-4.5 fill-current" />
        {:else}
          <Play class="h-4.5 w-4.5 translate-x-[1px] fill-current" />
        {/if}
      </button>

      <button
        type="button"
        onclick={() => player.playNext(false)}
        disabled={!player.currentTrack}
        aria-label={t("player.next")}
        class="text-zinc-200 transition hover:text-white active:scale-90 disabled:cursor-not-allowed disabled:text-zinc-600"
      >
        <SkipForward class="h-[18px] w-[18px] fill-current" />
      </button>

      <button
        type="button"
        onclick={player.cycleRepeat}
        aria-pressed={player.repeatMode !== "off"}
        aria-label={t("player.repeat")}
        class="transition active:scale-90 {player.repeatMode !== 'off'
          ? 'text-accent'
          : 'text-zinc-400 hover:text-white'}"
      >
        <RepeatIcon class="h-4 w-4" />
      </button>
    </div>

    <div class="flex w-full items-center gap-2.5 text-[11px] tabular-nums text-zinc-400">
      <span class="w-9 text-right">{formatDuration(player.elapsedMs)}</span>
      {#key player.currentTrack?.id}
        <SmoothSlider
          value={player.progress}
          min={0}
          max={1}
          step={0.001}
          disabled={!player.currentTrack}
          ariaLabel={t("player.progress")}
          formatTooltip={(val) => formatDuration(val * player.durationMs)}
          commitOnRelease
          onChange={player.seekTo}
          class="flex-1"
        />
      {/key}
      <span class="w-9">{formatDuration(player.durationMs)}</span>
    </div>
  </div>

  <!-- Volumen perceptual suave y herramientas (desktop) -->
  <div class="player-tools hidden md:flex w-[28%] items-center justify-end gap-3">
    <div class="player-volume hidden sm:flex items-center gap-2">
      <button
        type="button"
        onclick={player.toggleMute}
        aria-label={player.volume === 0 ? t("player.unmute") : t("player.mute")}
        class="text-zinc-300 transition hover:text-white"
      >
        <VolumeIcon class="h-[18px] w-[18px]" />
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
        class="w-24"
      />
    </div>

    <div class="player-actions contents">
      <LiquidLens />
    {#if player.currentTrack && usesYouTubePlayback(player.currentTrack)}
      {const track = $derived(player.currentTrack)}
      <button
        type="button"
        onclick={() => player.openSourcePicker(track)}
        title={player.pinnedYouTubeVersions[track.id]
          ? t("player.versionSaved")
          : t("player.versionChoose")}
        aria-label={t("player.versionChoose")}
        class="relative rounded-md p-1.5 transition {player.pinnedYouTubeVersions[track.id]
          ? 'text-emerald-400 hover:bg-white/[0.06]'
          : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'}"
      >
        <AudioLines class="h-[18px] w-[18px]" />
        {#if player.pinnedYouTubeVersions[track.id]}
          <span class="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
        {/if}
      </button>
    {/if}

    <AudioOutputMenu placement="top" />

    <SleepTimerMenu placement="top" />

    <button
      type="button"
      onclick={() => player.setConnectModalOpen(true)}
      title={t("player.devicesTooltip")}
      aria-label={t("player.devicesTooltip")}
      class="relative rounded-md p-1.5 transition {hasOnlinePeer
        ? 'text-emerald-400 hover:bg-white/[0.06]'
        : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'}"
    >
      <MonitorSmartphone class="h-[18px] w-[18px]" />
      {#if hasOnlinePeer}
        <span class="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
      {/if}
    </button>

    <button
      type="button"
      onclick={() => player.setQueueOpen(!player.isQueueOpen)}
      aria-expanded={player.isQueueOpen}
      title={player.isQueueOpen
        ? t("player.hideQueue")
        : t("player.showQueue")}
      aria-label={player.isQueueOpen
        ? t("player.hideQueue")
        : t("player.showQueue")}
      class="hidden md:inline-flex rounded-md p-1.5 transition {player.isQueueOpen
        ? 'text-accent hover:bg-white/[0.06]'
        : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'}"
    >
      <ListMusic class="h-[18px] w-[18px]" />
    </button>
    </div>
  </div>
</footer>
