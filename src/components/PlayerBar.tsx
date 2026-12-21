import {
  AudioLines,
  Disc3,
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  MicVocal,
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
import { SmoothSlider } from "./SmoothSlider";

export function PlayerBar() {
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
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const setQueueOpen = usePlayerStore((state) => state.setQueueOpen);
  const setExpandedPlayerOpen = usePlayerStore(
    (state) => state.setExpandedPlayerOpen,
  );
  const toggleLikeTrack = usePlayerStore((state) => state.toggleLikeTrack);

  const isLiked = currentTrack
    ? likedTracks.some((t) => t.id === currentTrack.id)
    : false;
  const RepeatIcon = repeatMode === "one" ? Repeat1 : Repeat;
  const VolumeIcon = volume === 0 ? VolumeX : volume < 0.45 ? Volume1 : Volume2;
  const currentArt = resolveMediaSrc(currentTrack?.artworkUrl);

  return (
    <footer
      data-liquid-panel="player"
      className="bodo-player app-chrome relative flex h-[84px] shrink-0 items-center justify-between gap-4 border-t px-4 backdrop-blur-md"
    >
      {ambientGlow && currentTrack && (
        <div
          className="bodo-player-glow pointer-events-none absolute top-0 right-1/4 left-1/4 h-[1px] opacity-60 transition-opacity duration-500"
          style={{
            background:
              "linear-gradient(90deg, transparent 0%, var(--sc-accent) 50%, transparent 100%)",
          }}
        />
      )}

      {/* Pista actual */}
      <div className="flex w-[28%] min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={() => currentTrack && setExpandedPlayerOpen(true)}
          disabled={!currentTrack}
          className="group relative flex h-[52px] w-[52px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/[0.06] text-zinc-600 ring-1 ring-white/[0.08] transition-all hover:ring-[var(--sc-accent)]/60 disabled:hover:ring-white/[0.08]"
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

        <div className="min-w-0 max-w-[230px]">
          <p className="truncate text-[13.5px] font-semibold text-white">
            {currentTrack ? currentTrack.title : "Nada reproduciéndose"}
          </p>
          <div className="flex items-center gap-1.5">
            <p className="truncate text-[12px] text-zinc-400">
              {currentTrack
                ? currentTrack.artist
                : "Elige una canción o agrega música local"}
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
            aria-label={isLiked ? "Quitar de Me gusta" : "Añadir a Me gusta"}
            className={`hidden sm:inline-flex shrink-0 rounded-full p-1.5 transition ${
              isLiked ? "text-accent animate-heart-pop" : "text-zinc-400 hover:text-white"
            }`}
          >
            <Heart className="h-4 w-4" fill={isLiked ? "currentColor" : "none"} />
          </button>
        )}
      </div>

      {/* Controles y barra de progreso suave */}
      <div className="flex w-[44%] max-w-[600px] flex-col items-center gap-1">
        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={toggleShuffle}
            aria-label="Aleatorio"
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
            aria-label="Anterior"
            className="text-zinc-200 transition hover:text-white active:scale-90 disabled:cursor-not-allowed disabled:text-zinc-600"
          >
            <SkipBack className="h-[18px] w-[18px] fill-current" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            disabled={!currentTrack}
            aria-label={isPlaying ? "Pausar" : "Reproducir"}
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
            aria-label="Siguiente"
            className="text-zinc-200 transition hover:text-white active:scale-90 disabled:cursor-not-allowed disabled:text-zinc-600"
          >
            <SkipForward className="h-[18px] w-[18px] fill-current" />
          </button>

          <button
            type="button"
            onClick={cycleRepeat}
            aria-label="Repetir"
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
            ariaLabel="Progreso de reproducción"
            formatTooltip={(val) => formatDuration(val * durationMs)}
            onChange={seekTo}
            className="flex-1"
          />
          <span className="w-9">{formatDuration(durationMs)}</span>
        </div>
      </div>

      {/* Volumen perceptual suave y herramientas */}
      <div className="flex w-[28%] items-center justify-end gap-3">
        <div className="hidden sm:flex items-center gap-2">
          <button
            type="button"
            onClick={() => setVolume(volume === 0 ? 0.65 : 0)}
            aria-label={volume === 0 ? "Activar sonido" : "Silenciar"}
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
            ariaLabel="Volumen"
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
                ? "Versión guardada · cambiar"
                : "Elegir versión de audio"
            }
            aria-label="Elegir versión de audio"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11.5px] font-medium text-zinc-200 transition hover:bg-white/[0.12] hover:text-white"
          >
            <AudioLines className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Versión</span>
            {pinnedYouTubeVersions[currentTrack.id] && (
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={toggleLyricsPanel}
          disabled={!currentTrack}
          title="Letras"
          aria-label="Letras"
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
          title={isQueueOpen ? "Ocultar cola" : "Mostrar cola"}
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
          title="Pantalla expandida"
          className="hidden sm:inline-flex rounded-md p-1.5 text-zinc-400 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      </div>
    </footer>
  );
}
