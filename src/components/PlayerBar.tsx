import {
  AudioLines,
  Disc3,
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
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
} from "lucide-react";
import { useState } from "react";
import { useI18n } from "../i18n/useI18n";
import { usesYouTubePlayback } from "../services/audioEngine";
import {
  formatDuration,
  formatLocalAudioQuality,
  formatLocalAudioTooltip,
  getAudioBadgeClasses,
  getTrackAudioFormat,
  resolveMediaSrc,
} from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";
import { SleepTimerMenu } from "./SleepTimerMenu";
import { SmoothSlider } from "./SmoothSlider";

export function PlayerBar() {
  const { t } = useI18n();
  const [heartKey, setHeartKey] = useState(0);

  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const audioStatus = usePlayerStore((state) => state.audioStatus);
  const volume = usePlayerStore((state) => state.volume);
  const progress = usePlayerStore((state) => state.progress);
  const elapsedMs = usePlayerStore((state) => state.elapsedMs);
  const durationMs = usePlayerStore((state) => state.durationMs);
  const repeatMode = usePlayerStore((state) => state.repeatMode);
  const isShuffled = usePlayerStore((state) => state.isShuffled);
  const isQueueOpen = usePlayerStore((state) => state.isQueueOpen);
  const queueTab = usePlayerStore((state) => state.queueTab);
  const toggleLyricsPanel = usePlayerStore((state) => state.toggleLyricsPanel);
  const openSourcePicker = usePlayerStore((state) => state.openSourcePicker);
  const pinnedYouTubeVersions = usePlayerStore(
    (state) => state.pinnedYouTubeVersions,
  );
  const likedTracks = usePlayerStore((state) => state.likedTracks);
  const ambientGlow = usePlayerStore((state) => state.settings.ambientGlow);

  const togglePlay = usePlayerStore((state) => state.togglePlay);
  const playNext = usePlayerStore((state) => state.playNext);
  const playPrevious = usePlayerStore((state) => state.playPrevious);
  const seekTo = usePlayerStore((state) => state.seekTo);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMute = usePlayerStore((state) => state.toggleMute);
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const setQueueOpen = usePlayerStore((state) => state.setQueueOpen);
  const setExpandedPlayerOpen = usePlayerStore(
    (state) => state.setExpandedPlayerOpen,
  );
  const setConnectModalOpen = usePlayerStore(
    (state) => state.setConnectModalOpen,
  );
  const peerLiveStates = usePlayerStore((state) => state.peerLiveStates);
  const toggleLikeTrack = usePlayerStore((state) => state.toggleLikeTrack);

  const hasOnlinePeer = Object.values(peerLiveStates).some((p) => p.online);

  const isLiked = currentTrack
    ? likedTracks.some((t) => t.id === currentTrack.id)
    : false;
  const RepeatIcon = repeatMode === "one" ? Repeat1 : Repeat;
  const VolumeIcon = volume === 0 ? VolumeX : volume < 0.45 ? Volume1 : Volume2;
  const currentArt = resolveMediaSrc(currentTrack?.artworkUrl);

  return (
    <footer
      data-liquid-panel="player"
      className="bodo-player app-chrome relative flex h-[66px] md:h-[84px] shrink-0 items-center justify-between gap-2 md:gap-4 border-t px-3 md:px-4 backdrop-blur-md"
    >
      {/* Barra de progreso delgada arriba del mini-reproductor en móvil */}
      {currentTrack && (
        <div className="pointer-events-none absolute top-0 right-2 left-2 h-[2.5px] overflow-hidden rounded-full bg-white/10 md:hidden">
          <div
            className={`bg-accent h-full transition-[width] duration-200 ${
              audioStatus === "loading" ? "animate-pulse" : ""
            }`}
            style={{
              width:
                audioStatus === "loading"
                  ? "38%"
                  : `${Math.max(0, Math.min(100, progress * 100))}%`,
            }}
          />
        </div>
      )}

      {ambientGlow && currentTrack && (
        <div
          className="bodo-player-glow pointer-events-none hidden md:block absolute top-0 right-1/4 left-1/4 h-[1px] opacity-60 transition-opacity duration-500"
          style={{
            background:
              "linear-gradient(90deg, transparent 0%, var(--sc-accent) 50%, transparent 100%)",
          }}
        />
      )}

      {/* Pista actual (en móvil tocar abre la vista expandida con letras) */}
      <div className="flex min-w-0 flex-1 md:flex-none md:w-[28%] items-center gap-2.5 md:gap-3">
        <button
          type="button"
          onClick={() => currentTrack && setExpandedPlayerOpen(true)}
          disabled={!currentTrack}
          className="group relative flex h-[44px] w-[44px] md:h-[52px] md:w-[52px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/[0.06] text-zinc-600 ring-1 ring-white/[0.08] transition-all hover:ring-[var(--sc-accent)]/60 disabled:hover:ring-white/[0.08]"
        >
          {currentArt ? (
            <img
              src={currentArt}
              alt={currentTrack?.title ?? ""}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          ) : (
            <Disc3 className="h-5 w-5" />
          )}
        </button>

        <div
          onClick={() => currentTrack && setExpandedPlayerOpen(true)}
          className={`min-w-0 flex-1 md:max-w-[230px] ${currentTrack ? "cursor-pointer md:cursor-default" : ""}`}
        >
          <p className="truncate text-[13.5px] font-semibold text-white">
            {currentTrack ? currentTrack.title : t("player.nothingPlaying")}
          </p>
          <div className="flex items-center gap-1.5">
            <p className="truncate text-[12px] text-zinc-400">
              {currentTrack
                ? audioStatus === "loading"
                  ? t("player.loadingAudio", { artist: currentTrack.artist })
                  : currentTrack.artist
                : t("player.pickTrack")}
            </p>
            {currentTrack?.isLocal && (
              <span
                title={formatLocalAudioTooltip(currentTrack)}
                className={`hidden xl:inline-flex shrink-0 items-center rounded px-1.5 py-[1px] text-[9.5px] font-semibold tracking-wide uppercase ${getAudioBadgeClasses(currentTrack)}`}
              >
                {getTrackAudioFormat(currentTrack) ?? "LOCAL"}
                {formatLocalAudioQuality(currentTrack)
                  ? ` · ${formatLocalAudioQuality(currentTrack)}`
                  : ""}
              </span>
            )}
          </div>
        </div>

        {currentTrack && (
          <button
            key={heartKey}
            type="button"
            onClick={() => {
              setHeartKey((k) => k + 1);
              toggleLikeTrack(currentTrack);
            }}
            aria-label={isLiked ? t("player.likeRemove") : t("player.likeAdd")}
            className={`hidden md:inline-flex shrink-0 rounded-full p-1.5 transition ${
              isLiked ? "text-accent animate-heart-pop" : "text-zinc-400 hover:text-white"
            }`}
          >
            <Heart className="h-4 w-4" fill={isLiked ? "currentColor" : "none"} />
          </button>
        )}
      </div>

      {/* Controles compactos solo en móvil */}
      <div className="flex md:hidden shrink-0 items-center gap-1.5">
        {currentTrack && (
          <button
            type="button"
            onClick={() => {
              setHeartKey((k) => k + 1);
              toggleLikeTrack(currentTrack);
            }}
            aria-label={isLiked ? t("player.likeRemove") : t("player.likeAdd")}
            className={`rounded-full p-2 transition ${
              isLiked ? "text-accent" : "text-zinc-400"
            }`}
          >
            <Heart className="h-4 w-4" fill={isLiked ? "currentColor" : "none"} />
          </button>
        )}
        <button
          type="button"
          onClick={togglePlay}
          disabled={!currentTrack}
          aria-label={isPlaying ? t("player.pause") : t("player.play")}
          className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-zinc-950 shadow transition active:scale-95 disabled:opacity-40"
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
          disabled={!currentTrack}
          aria-label={t("player.next")}
          className="rounded-full p-2 text-zinc-200 transition active:scale-90 disabled:opacity-40"
        >
          <SkipForward className="h-4 w-4 fill-current" />
        </button>
      </div>

      {/* Controles y barra de progreso suave (desktop) */}
      <div className="hidden md:flex w-[44%] max-w-[600px] flex-col items-center gap-1">
        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={toggleShuffle}
            aria-label={t("player.shuffle")}
            className={`transition active:scale-90 ${
              isShuffled ? "text-accent" : "text-zinc-400 hover:text-white"
            }`}
          >
            <Shuffle className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={playPrevious}
            disabled={!currentTrack}
            aria-label={t("player.previous")}
            className="text-zinc-200 transition hover:text-white active:scale-90 disabled:cursor-not-allowed disabled:text-zinc-600"
          >
            <SkipBack className="h-[18px] w-[18px] fill-current" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            disabled={!currentTrack}
            aria-label={isPlaying ? t("player.pause") : t("player.play")}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-zinc-950 shadow-md transition-all duration-150 hover:scale-105 active:scale-95 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400 disabled:hover:scale-100"
          >
            {audioStatus === "loading" ? (
              <Loader2 className="h-4.5 w-4.5 animate-spin" />
            ) : isPlaying ? (
              <Pause className="h-4.5 w-4.5 fill-current" />
            ) : (
              <Play className="h-4.5 w-4.5 translate-x-[1px] fill-current" />
            )}
          </button>

          <button
            type="button"
            onClick={() => playNext(false)}
            disabled={!currentTrack}
            aria-label={t("player.next")}
            className="text-zinc-200 transition hover:text-white active:scale-90 disabled:cursor-not-allowed disabled:text-zinc-600"
          >
            <SkipForward className="h-[18px] w-[18px] fill-current" />
          </button>

          <button
            type="button"
            onClick={cycleRepeat}
            aria-label={t("player.repeat")}
            className={`transition active:scale-90 ${
              repeatMode !== "off" ? "text-accent" : "text-zinc-400 hover:text-white"
            }`}
          >
            <RepeatIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="flex w-full items-center gap-2.5 text-[11px] tabular-nums text-zinc-400">
          <span className="w-9 text-right">{formatDuration(elapsedMs)}</span>
          <SmoothSlider
            value={progress}
            min={0}
            max={1}
            step={0.001}
            disabled={!currentTrack}
            ariaLabel={t("player.progress")}
            formatTooltip={(val) => formatDuration(val * durationMs)}
            onChange={seekTo}
            className="flex-1"
          />
          <span className="w-9">{formatDuration(durationMs)}</span>
        </div>
      </div>

      {/* Volumen perceptual suave y herramientas (desktop) */}
      <div className="hidden md:flex w-[28%] items-center justify-end gap-3">
        <div className="hidden sm:flex items-center gap-2">
          <button
            type="button"
            onClick={toggleMute}
            aria-label={volume === 0 ? t("player.unmute") : t("player.mute")}
            className="text-zinc-300 transition hover:text-white"
          >
            <VolumeIcon className="h-[18px] w-[18px]" />
          </button>
          <SmoothSlider
            value={volume}
            min={0}
            max={1}
            step={0.01}
            fillColor="#ffffff"
            hideThumbUntilHover
            allowWheel
            ariaLabel={t("player.volume")}
            formatTooltip={(val) => `${Math.round(val * 100)}%`}
            onChange={setVolume}
            className="w-24"
          />
        </div>

        {currentTrack && usesYouTubePlayback(currentTrack) && (
          <button
            type="button"
            onClick={() => openSourcePicker(currentTrack)}
            title={
              pinnedYouTubeVersions[currentTrack.id]
                ? t("player.versionSaved")
                : t("player.versionChoose")
            }
            aria-label={t("player.versionChoose")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11.5px] font-medium text-zinc-200 transition hover:bg-white/[0.12] hover:text-white"
          >
            <AudioLines className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t("player.version")}</span>
            {pinnedYouTubeVersions[currentTrack.id] && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            )}
          </button>
        )}

        <SleepTimerMenu placement="top" />

        <button
          type="button"
          onClick={() => setConnectModalOpen(true)}
          title={t("player.devicesTooltip")}
          aria-label={t("player.devicesTooltip")}
          className={`relative rounded-md p-1.5 transition ${
            hasOnlinePeer
              ? "text-emerald-400 hover:bg-white/[0.06]"
              : "text-zinc-400 hover:bg-white/[0.06] hover:text-white"
          }`}
        >
          <MonitorSmartphone className="h-[18px] w-[18px]" />
          {hasOnlinePeer && (
            <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-emerald-400" />
          )}
        </button>

        <button
          type="button"
          onClick={toggleLyricsPanel}
          disabled={!currentTrack}
          title={t("player.lyrics")}
          aria-label={t("player.lyrics")}
          className={`hidden lg:inline-flex rounded-md p-1.5 transition disabled:opacity-40 ${
            isQueueOpen && queueTab === "lyrics"
              ? "text-accent"
              : "text-zinc-400 hover:bg-white/[0.06] hover:text-white"
          }`}
        >
          <MicVocal className="h-[18px] w-[18px]" />
        </button>

        <button
          type="button"
          onClick={() => setQueueOpen(!isQueueOpen)}
          title={isQueueOpen ? t("player.hideQueue") : t("player.showQueue")}
          className={`hidden lg:inline-flex rounded-md p-1.5 transition ${
            isQueueOpen && queueTab !== "lyrics"
              ? "text-accent"
              : "text-zinc-400 hover:bg-white/[0.06] hover:text-white"
          }`}
        >
          <ListMusic className="h-[18px] w-[18px]" />
        </button>

        <button
          type="button"
          onClick={() => currentTrack && setExpandedPlayerOpen(true)}
          disabled={!currentTrack}
          title={t("player.expanded")}
          className="hidden sm:inline-flex rounded-md p-1.5 text-zinc-400 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      </div>
    </footer>
  );
}
