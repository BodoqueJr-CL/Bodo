import {
  Disc3,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { usePlayerStore } from "../stores/usePlayerStore";

function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function PlayerBar() {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const volume = usePlayerStore((state) => state.volume);
  const progress = usePlayerStore((state) => state.progress);
  const repeatMode = usePlayerStore((state) => state.repeatMode);
  const isShuffled = usePlayerStore((state) => state.isShuffled);
  const togglePlay = usePlayerStore((state) => state.togglePlay);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const setProgress = usePlayerStore((state) => state.setProgress);
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);

  const durationMs = currentTrack?.durationMs ?? 0;
  const elapsedMs = durationMs * progress;
  const RepeatIcon = repeatMode === "one" ? Repeat1 : Repeat;

  return (
    <footer className="app-chrome flex h-20 shrink-0 items-center justify-between gap-4 border-t border-zinc-800/80 bg-zinc-950 px-4">
      {/* Pista actual */}
      <div className="flex w-1/3 min-w-0 items-center gap-3">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-900 text-zinc-600 ring-1 ring-zinc-800">
          {currentTrack?.artworkUrl ? (
            <img
              src={currentTrack.artworkUrl}
              alt={currentTrack.title}
              className="h-full w-full object-cover"
            />
          ) : (
            <Disc3 className="h-5 w-5" />
          )}
        </div>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-zinc-100">
            {currentTrack ? currentTrack.title : "Nada reproduciéndose"}
          </p>
          <p className="truncate text-xs text-zinc-500">
            {currentTrack ? currentTrack.artist : "Selecciona una pista de SoundCloud"}
          </p>
        </div>
      </div>

      {/* Controles y barra de progreso */}
      <div className="flex w-1/3 max-w-md flex-col items-center gap-1.5">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={toggleShuffle}
            aria-label="Aleatorio"
            className={`transition-colors ${
              isShuffled ? "text-orange-400" : "text-zinc-400 hover:text-zinc-100"
            }`}
          >
            <Shuffle className="h-4 w-4" />
          </button>

          <button
            type="button"
            disabled={!currentTrack}
            aria-label="Anterior"
            className="text-zinc-300 transition-colors hover:text-white disabled:cursor-not-allowed disabled:text-zinc-600"
          >
            <SkipBack className="h-4.5 w-4.5 fill-current" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            disabled={!currentTrack}
            aria-label={isPlaying ? "Pausar" : "Reproducir"}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-zinc-950 transition hover:scale-105 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400 disabled:hover:scale-100"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 translate-x-0.5 fill-current" />
            )}
          </button>

          <button
            type="button"
            disabled={!currentTrack}
            aria-label="Siguiente"
            className="text-zinc-300 transition-colors hover:text-white disabled:cursor-not-allowed disabled:text-zinc-600"
          >
            <SkipForward className="h-4.5 w-4.5 fill-current" />
          </button>

          <button
            type="button"
            onClick={cycleRepeat}
            aria-label="Repetir"
            className={`transition-colors ${
              repeatMode !== "off"
                ? "text-orange-400"
                : "text-zinc-400 hover:text-zinc-100"
            }`}
          >
            <RepeatIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="flex w-full items-center gap-2 text-[11px] tabular-nums text-zinc-500">
          <span className="w-9 text-right">{formatTime(elapsedMs)}</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={progress}
            disabled={!currentTrack}
            onChange={(event) => setProgress(Number(event.target.value))}
            aria-label="Progreso de reproducción"
            className="h-1 flex-1 cursor-pointer appearance-none rounded-full bg-zinc-800 disabled:cursor-not-allowed"
          />
          <span className="w-9">{formatTime(durationMs)}</span>
        </div>
      </div>

      {/* Control de volumen */}
      <div className="hidden sm:flex w-1/3 items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setVolume(volume === 0 ? 0.75 : 0)}
          aria-label={volume === 0 ? "Activar sonido" : "Silenciar"}
          className="text-zinc-400 transition-colors hover:text-zinc-100"
        >
          {volume === 0 ? (
            <VolumeX className="h-4.5 w-4.5" />
          ) : (
            <Volume2 className="h-4.5 w-4.5" />
          )}
        </button>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(event) => setVolume(Number(event.target.value))}
          aria-label="Volumen"
          className="h-1 w-24 cursor-pointer appearance-none rounded-full bg-zinc-800"
        />
      </div>
    </footer>
  );
}
