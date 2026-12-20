import {
  Disc3,
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useState, type CSSProperties } from "react";
import { formatDuration } from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";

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
  const likedTracks = usePlayerStore((state) => state.likedTracks);
  const eqEnabled = usePlayerStore((state) => state.settings.eqEnabled);
  const ambientGlow = usePlayerStore((state) => state.settings.ambientGlow);

  const togglePlay = usePlayerStore((state) => state.togglePlay);
  const playNext = usePlayerStore((state) => state.playNext);
  const playPrevious = usePlayerStore((state) => state.playPrevious);
  const seekTo = usePlayerStore((state) => state.seekTo);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const setQueueOpen = usePlayerStore((state) => state.setQueueOpen);
  const openSettings = usePlayerStore((state) => state.openSettings);
  const setExpandedPlayerOpen = usePlayerStore(
    (state) => state.setExpandedPlayerOpen,
  );
  const toggleLikeTrack = usePlayerStore((state) => state.toggleLikeTrack);

  const isLiked = currentTrack
    ? likedTracks.some((t) => t.id === currentTrack.id)
    : false;
  const RepeatIcon = repeatMode === "one" ? Repeat1 : Repeat;
  const VolumeIcon = volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;

  const progressStyle = {
    "--fill-pct": `${Math.round(progress * 1000) / 10}%`,
    "--sc-fill-color": "var(--sc-accent)",
  } as CSSProperties;

  const volumeStyle = {
    "--fill-pct": `${Math.round(volume * 100)}%`,
    "--sc-fill-color": "#ffffff",
  } as CSSProperties;

  return (
    <footer className="app-chrome relative flex h-[84px] shrink-0 items-center justify-between gap-4 border-t border-white/[0.06] bg-[#0f1015]/95 px-4 backdrop-blur-md">
      {/* Brillo ambiental superior sutil */}
      {ambientGlow && currentTrack && (
        <div
          className="pointer-events-none absolute top-0 right-1/4 left-1/4 h-[1px] opacity-60 transition-opacity duration-500"
          style={{
            background:
              "linear-gradient(90deg, transparent 0%, var(--sc-accent) 50%, transparent 100%)",
          }}
        />
      )}

      {/* Pista actual + corazón pegado a la info (no empujado al centro) */}
      <div className="flex w-[28%] min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={() => currentTrack && setExpandedPlayerOpen(true)}
          disabled={!currentTrack}
          className="group relative flex h-[52px] w-[52px] shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#1a1c24] text-zinc-600 ring-1 ring-white/[0.08] transition-all hover:ring-[var(--sc-accent)]/60 disabled:hover:ring-white/[0.08]"
        >
          {currentTrack?.artworkUrl ? (
            <img
              src={currentTrack.artworkUrl}
              alt={currentTrack.title}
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
          <p className="truncate text-[12px] text-zinc-400">
            {currentTrack
              ? currentTrack.artist
              : "Elige una canción o importa una playlist"}
          </p>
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
            <Heart
              className="h-4 w-4"
              fill={isLiked ? "currentColor" : "none"}
            />
          </button>
        )}
      </div>

      {/* Controles y barra de progreso */}
      <div className="flex w-[44%] max-w-[600px] flex-col items-center gap-1.5">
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

        <div className="group flex w-full items-center gap-2.5 text-[11px] tabular-nums text-zinc-400">
          <span className="w-9 text-right">{formatDuration(elapsedMs)}</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={progress}
            disabled={!currentTrack}
            onChange={(e) => seekTo(Number(e.target.value))}
            aria-label="Progreso de reproducción"
            className="sc-slider sc-slider-grow flex-1"
            style={progressStyle}
          />
          <span className="w-9">{formatDuration(durationMs)}</span>
        </div>
      </div>

      {/* Volumen y herramientas */}
      <div className="flex w-[28%] items-center justify-end gap-2.5">
        <button
          type="button"
          onClick={() => openSettings("audio")}
          title={eqEnabled ? "Ecualizador activo (Ajustes de sonido)" : "Ajustes de sonido y EQ"}
          className={`hidden xl:inline-flex rounded-md p-1.5 transition ${
            eqEnabled
              ? "accent-soft-bg text-accent-soft"
              : "text-zinc-400 hover:bg-white/[0.06] hover:text-white"
          }`}
        >
          <SlidersHorizontal className="h-[16px] w-[16px]" />
        </button>

        <div className="hidden sm:flex items-center gap-2">
          <button
            type="button"
            onClick={() => setVolume(volume === 0 ? 0.78 : 0)}
            aria-label={volume === 0 ? "Activar sonido" : "Silenciar"}
            className="text-zinc-300 transition hover:text-white"
          >
            <VolumeIcon className="h-[18px] w-[18px]" />
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            aria-label="Volumen"
            className="sc-slider sc-slider-volume w-24"
            style={volumeStyle}
          />
        </div>

        <button
          type="button"
          onClick={() => setQueueOpen(!isQueueOpen)}
          title={isQueueOpen ? "Ocultar cola" : "Mostrar cola"}
          className={`hidden lg:inline-flex rounded-md p-1.5 transition ${
            isQueueOpen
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
