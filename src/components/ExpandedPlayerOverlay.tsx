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
} from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/useI18n";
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
import { usePlayerStore } from "../stores/usePlayerStore";
import { EqualizerBars } from "./BrandLogo";
import { LyricsView } from "./LyricsView";
import { SleepTimerMenu } from "./SleepTimerMenu";
import { SmoothSlider } from "./SmoothSlider";

type OverlayPanel = "player" | "lyrics" | "queue";

export function ExpandedPlayerOverlay() {
  const { t } = useI18n();
  const [heartKey, setHeartKey] = useState(0);
  const [panel, setPanel] = useState<OverlayPanel>("player");

  const isOpen = usePlayerStore((state) => state.isExpandedPlayerOpen);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const audioStatus = usePlayerStore((state) => state.audioStatus);
  const progress = usePlayerStore((state) => state.progress);
  const elapsedMs = usePlayerStore((state) => state.elapsedMs);
  const durationMs = usePlayerStore((state) => state.durationMs);
  const repeatMode = usePlayerStore((state) => state.repeatMode);
  const isShuffled = usePlayerStore((state) => state.isShuffled);
  const customTitleBar = usePlayerStore((state) => state.settings.customTitleBar);
  const likedTracks = usePlayerStore((state) => state.likedTracks);
  const queue = usePlayerStore((state) => state.queue);
  const queueIndex = usePlayerStore((state) => state.queueIndex);

  const setExpandedPlayerOpen = usePlayerStore(
    (state) => state.setExpandedPlayerOpen,
  );
  const setConnectModalOpen = usePlayerStore(
    (state) => state.setConnectModalOpen,
  );
  const peerLiveStates = usePlayerStore((state) => state.peerLiveStates);
  const openSourcePicker = usePlayerStore((state) => state.openSourcePicker);
  const pinnedYouTubeVersions = usePlayerStore(
    (state) => state.pinnedYouTubeVersions,
  );
  const togglePlay = usePlayerStore((state) => state.togglePlay);
  const playNext = usePlayerStore((state) => state.playNext);
  const playPrevious = usePlayerStore((state) => state.playPrevious);
  const seekTo = usePlayerStore((state) => state.seekTo);
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const toggleLikeTrack = usePlayerStore((state) => state.toggleLikeTrack);
  const jumpToQueueIndex = usePlayerStore((state) => state.jumpToQueueIndex);
  const removeFromQueue = usePlayerStore((state) => state.removeFromQueue);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setExpandedPlayerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, setExpandedPlayerOpen]);

  if (!isOpen || !currentTrack) return null;

  const isLiked = likedTracks.some((t) => t.id === currentTrack.id);
  const RepeatIcon = repeatMode === "one" ? Repeat1 : Repeat;
  const art = resolveMediaSrc(currentTrack.artworkUrl);
  const glowArt = resolveThumbnailSrc(currentTrack.artworkUrl) ?? art;
  const showingSidePanel = panel !== "player";
  const hasOnlinePeer = Object.values(peerLiveStates).some((p) => p.online);

  const activeIdx =
    queueIndex >= 0 && queueIndex < queue.length
      ? queueIndex
      : queue.findIndex((t) => t.id === currentTrack.id);
  const upcomingEntries =
    activeIdx >= 0
      ? [
          ...queue
            .slice(activeIdx + 1)
            .map((track, offset) => ({
              track,
              originalIndex: activeIdx + 1 + offset,
            })),
          ...(repeatMode === "all"
            ? queue
                .slice(0, activeIdx)
                .map((track, idx) => ({ track, originalIndex: idx }))
            : []),
        ]
      : queue.map((track, originalIndex) => ({ track, originalIndex }));

  return (
    <div
      className={`animate-overlay-up fixed right-0 bottom-0 left-0 z-40 flex flex-col overflow-hidden ${
        customTitleBar ? "top-0 md:top-8" : "top-0"
      }`}
      style={{ backgroundColor: "var(--bodo-bg)" }}
    >
      {glowArt && (
        <div
          className="pointer-events-none absolute inset-0 scale-110 bg-cover bg-center opacity-28 blur-3xl transition-opacity duration-700"
          style={{ backgroundImage: `url("${glowArt}")` }}
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-black/65 to-[var(--bodo-bg)]" />

      {/* Barra superior compacta y libre de colisiones en móvil */}
      <div className="relative z-10 flex shrink-0 items-center justify-between gap-2 px-4 py-3.5 sm:px-6 sm:py-5">
        <button
          type="button"
          onClick={() => setExpandedPlayerOpen(false)}
          aria-label={t("player.minimizePlayer")}
          className="inline-flex h-9 sm:h-auto items-center justify-center gap-1.5 rounded-full bg-white/[0.09] px-2.5 sm:px-3.5 sm:py-1.5 text-[12.5px] font-medium text-white transition hover:bg-white/[0.15] active:scale-95"
        >
          <ChevronDown className="h-4.5 w-4.5 sm:h-4 sm:w-4" />
          <span className="hidden sm:inline">{t("player.minimize")}</span>
        </button>

        <span className="truncate text-[10.5px] sm:text-[11px] font-bold tracking-[0.18em] text-zinc-300 uppercase">
          {panel === "lyrics"
            ? t("player.lyrics")
            : panel === "queue"
              ? `${t("player.queue")} (${queue.length})`
              : t("player.playingNow")}
        </span>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <div className="inline-flex h-9 items-center rounded-full bg-white/[0.09] px-1">
            <SleepTimerMenu placement="bottom" compact />
          </div>

          <button
            type="button"
            onClick={() => setConnectModalOpen(true)}
            title={t("player.devicesTooltip")}
            aria-label={t("player.devicesTooltip")}
            className={`relative inline-flex h-9 sm:h-auto items-center justify-center gap-1.5 rounded-full px-2.5 sm:px-3 sm:py-1.5 text-[12.5px] font-medium transition active:scale-95 ${
              hasOnlinePeer
                ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25"
                : "bg-white/[0.09] text-white hover:bg-white/[0.15]"
            }`}
          >
            <MonitorSmartphone className="h-4 w-4" />
            <span className="hidden sm:inline">{t("player.devices")}</span>
          </button>

          {usesYouTubePlayback(currentTrack) && (
            <button
              type="button"
              onClick={() => openSourcePicker(currentTrack)}
              title={
                pinnedYouTubeVersions[currentTrack.id]
                  ? t("player.versionSaved")
                  : t("player.versionChoose")
              }
              aria-label={t("player.versionChoose")}
              className="relative inline-flex h-9 sm:h-auto items-center justify-center gap-1.5 rounded-full bg-white/[0.09] px-2.5 sm:px-3 sm:py-1.5 text-[12.5px] font-medium text-white transition hover:bg-white/[0.15] active:scale-95"
            >
              <AudioLines className="h-4 w-4" />
              <span className="hidden sm:inline">{t("player.version")}</span>
              {pinnedYouTubeVersions[currentTrack.id] && (
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setPanel((p) => (p === "lyrics" ? "player" : "lyrics"))}
            aria-label={t("player.lyrics")}
            className={`inline-flex h-9 sm:h-auto items-center justify-center gap-1.5 rounded-full px-2.5 sm:px-3.5 sm:py-1.5 text-[12.5px] font-medium transition active:scale-95 ${
              panel === "lyrics"
                ? "bg-white text-zinc-900"
                : "bg-white/[0.09] text-white hover:bg-white/[0.15]"
            }`}
          >
            <MicVocal className="h-4 w-4" />
            <span className="hidden sm:inline">{t("player.lyrics")}</span>
          </button>

          <button
            type="button"
            onClick={() => setPanel((p) => (p === "queue" ? "player" : "queue"))}
            aria-label={t("player.queue")}
            className={`inline-flex h-9 sm:h-auto items-center justify-center gap-1.5 rounded-full px-2.5 sm:px-3.5 sm:py-1.5 text-[12.5px] font-medium transition active:scale-95 ${
              panel === "queue"
                ? "bg-white text-zinc-900"
                : "bg-white/[0.09] text-white hover:bg-white/[0.15]"
            }`}
          >
            <ListMusic className="h-4 w-4" />
            <span className="hidden sm:inline">{t("player.queue")}</span>
          </button>
        </div>
      </div>

      {/* Cuerpo principal */}
      <div className="relative z-10 flex min-h-0 flex-1 items-center justify-center gap-10 lg:gap-14 px-5 sm:px-6 pb-4 sm:pb-8">
        <div
          className={`flex flex-col items-center justify-center ${
            showingSidePanel ? "hidden w-[380px] shrink-0 lg:flex" : "w-full max-w-[440px]"
          }`}
        >
          <div
            className={`aspect-square w-full max-w-[min(74vw,300px)] sm:max-w-[340px] overflow-hidden rounded-2xl bg-zinc-900 shadow-2xl ring-1 ring-white/10 transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isPlaying ? "scale-100" : "scale-[0.95]"
            }`}
          >
            {art ? (
              <img
                src={art}
                alt={currentTrack.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-zinc-600">
                <Disc3 className="h-20 w-20" />
              </div>
            )}
          </div>

          <div className="mt-6 sm:mt-7 flex w-full items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="truncate text-[20px] sm:text-2xl font-extrabold text-white">
                {currentTrack.title}
              </h1>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <p className="truncate text-[13.5px] sm:text-[14px] text-zinc-300">
                  {currentTrack.artist}
                </p>
                {currentTrack.isLocal && (
                  <span
                    title={formatLocalAudioTooltip(currentTrack)}
                    className={`inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-[10.5px] font-semibold tracking-wide uppercase ${getAudioBadgeClasses(currentTrack)}`}
                  >
                    {getTrackAudioFormat(currentTrack) ?? "LOCAL"}
                    {formatLocalAudioQuality(currentTrack)
                      ? ` · ${formatLocalAudioQuality(currentTrack)}`
                      : ""}
                  </span>
                )}
              </div>
            </div>
            <button
              key={heartKey}
              type="button"
              onClick={() => {
                setHeartKey((k) => k + 1);
                toggleLikeTrack(currentTrack);
              }}
              aria-label={isLiked ? t("player.likeRemove") : t("player.likeAdd")}
              className={`shrink-0 rounded-full p-2 transition ${
                isLiked ? "text-accent animate-heart-pop" : "text-zinc-400 hover:text-white"
              }`}
            >
              <Heart className="h-6 w-6" fill={isLiked ? "currentColor" : "none"} />
            </button>
          </div>

          <div className="mt-5 sm:mt-6 w-full">
            <SmoothSlider
              value={progress}
              min={0}
              max={1}
              step={0.001}
              ariaLabel={t("player.progress")}
              formatTooltip={(val) => formatDuration(val * durationMs)}
              onChange={seekTo}
            />
            <div className="mt-1.5 flex justify-between text-[12px] tabular-nums text-zinc-400">
              <span>{formatDuration(elapsedMs)}</span>
              <span>{formatDuration(durationMs)}</span>
            </div>
          </div>

          <div className="mt-5 sm:mt-6 flex w-full items-center justify-between px-1 sm:justify-center sm:gap-7">
            <button
              type="button"
              onClick={toggleShuffle}
              aria-label={t("player.shuffle")}
              className={`p-2 transition active:scale-90 ${
                isShuffled ? "text-accent" : "text-zinc-400 hover:text-white"
              }`}
            >
              <Shuffle className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={playPrevious}
              aria-label={t("player.previous")}
              className="p-2 text-zinc-200 transition hover:text-white active:scale-90"
            >
              <SkipBack className="h-6 w-6 fill-current" />
            </button>
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? t("player.pause") : t("player.play")}
              className="flex h-15 w-15 sm:h-14 sm:w-14 items-center justify-center rounded-full bg-white text-zinc-950 shadow-xl transition hover:scale-105 active:scale-95"
            >
              {audioStatus === "loading" ? (
                <Loader2 className="h-6 w-6 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-6 w-6 fill-current" />
              ) : (
                <Play className="h-6 w-6 translate-x-0.5 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={() => playNext(false)}
              aria-label={t("player.next")}
              className="p-2 text-zinc-200 transition hover:text-white active:scale-90"
            >
              <SkipForward className="h-6 w-6 fill-current" />
            </button>
            <button
              type="button"
              onClick={cycleRepeat}
              aria-label={t("player.repeat")}
              className={`p-2 transition active:scale-90 ${
                repeatMode !== "off" ? "text-accent" : "text-zinc-400 hover:text-white"
              }`}
            >
              <RepeatIcon className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Panel de Letras */}
        {panel === "lyrics" && (
          <div className="h-full min-h-0 w-full max-w-[640px] flex-1 lg:flex-none">
            <LyricsView variant="full" />
          </div>
        )}

        {/* Panel de Cola (clave para móvil y tablet donde el panel lateral no se muestra) */}
        {panel === "queue" && (
          <div className="flex h-full min-h-0 w-full max-w-[540px] flex-1 flex-col overflow-hidden rounded-2xl bg-black/25 ring-1 ring-white/[0.08] lg:flex-none">
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
              <p className="mb-1.5 px-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                {t("player.playingNowFull")}
              </p>
              <div className="queue-active-row mb-4 flex items-center gap-3 rounded-xl px-2.5 py-2">
                <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/10">
                  {art ? (
                    <img
                      src={art}
                      alt={currentTrack.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-500">
                      <Disc3 className="h-4 w-4" />
                    </div>
                  )}
                  <div className="absolute inset-0 flex items-center justify-center bg-black/45">
                    <EqualizerBars playing={isPlaying} />
                  </div>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-semibold text-white">
                    {currentTrack.title}
                  </p>
                  <p className="truncate text-[12px] text-zinc-300/80">
                    {currentTrack.artist}
                  </p>
                </div>
                <span className="shrink-0 text-[11.5px] tabular-nums text-zinc-300">
                  {formatDuration(currentTrack.durationMs)}
                </span>
              </div>

              <p className="mb-1.5 px-2 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
                {t("player.upNext", { count: upcomingEntries.length })}
              </p>

              {upcomingEntries.length === 0 ? (
                <div className="py-12 text-center text-[13px] text-zinc-400">
                  {t("player.noMoreInQueue")}
                </div>
              ) : (
                <ul className="flex flex-col gap-0.5">
                  {upcomingEntries.slice(0, 120).map(({ track, originalIndex }) => {
                    const thumb = resolveThumbnailSrc(track.artworkUrl);
                    return (
                      <li
                        key={`${track.id}-${originalIndex}`}
                        className="flex items-center gap-2 rounded-xl px-2 py-1.5 active:bg-white/10"
                      >
                        <button
                          type="button"
                          onClick={() => jumpToQueueIndex(originalIndex)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.07]">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={track.title}
                                loading="lazy"
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <Disc3 className="h-4 w-4 text-zinc-500" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-medium text-zinc-100">
                              {track.title}
                            </p>
                            <p className="truncate text-[11.5px] text-zinc-400">
                              {track.artist}
                            </p>
                          </div>
                          <span className="shrink-0 text-[11px] tabular-nums text-zinc-500">
                            {formatDuration(track.durationMs)}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => removeFromQueue(originalIndex)}
                          aria-label={t("player.removeFromQueue")}
                          className="rounded-full p-1.5 text-zinc-500 active:bg-white/10 active:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Mini barra de controles en móvil cuando estás viendo Letras o Cola */}
      {showingSidePanel && (
        <div className="relative z-10 flex lg:hidden shrink-0 items-center justify-between gap-3 border-t border-white/[0.08] bg-black/45 px-4 py-3 backdrop-blur-xl">
          <button
            type="button"
            onClick={() => setPanel("player")}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          >
            <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/10">
              {art ? (
                <img src={art} alt={currentTrack.title} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-zinc-500">
                  <Disc3 className="h-4 w-4" />
                </div>
              )}
            </div>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold text-white">
                {currentTrack.title}
              </p>
              <p className="truncate text-[11.5px] text-zinc-400">
                {currentTrack.artist}
              </p>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? t("player.pause") : t("player.play")}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-950 shadow active:scale-95"
            >
              {audioStatus === "loading" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isPlaying ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 translate-x-[1px] fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={() => playNext(false)}
              aria-label={t("player.next")}
              className="rounded-full p-2 text-zinc-200 active:scale-90"
            >
              <SkipForward className="h-4 w-4 fill-current" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
