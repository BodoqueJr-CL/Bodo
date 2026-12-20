import {
  ChevronDown,
  Disc3,
  Heart,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { useState, type CSSProperties } from "react";
import { formatDuration } from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";

export function ExpandedPlayerOverlay() {
  const [heartKey, setHeartKey] = useState(0);

  const isOpen = usePlayerStore((state) => state.isExpandedPlayerOpen);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const audioStatus = usePlayerStore((state) => state.audioStatus);
  const progress = usePlayerStore((state) => state.progress);
  const elapsedMs = usePlayerStore((state) => state.elapsedMs);
  const durationMs = usePlayerStore((state) => state.durationMs);
  const repeatMode = usePlayerStore((state) => state.repeatMode);
  const isShuffled = usePlayerStore((state) => state.isShuffled);
  const likedTracks = usePlayerStore((state) => state.likedTracks);

  const setExpandedPlayerOpen = usePlayerStore(
    (state) => state.setExpandedPlayerOpen,
  );
  const togglePlay = usePlayerStore((state) => state.togglePlay);
  const playNext = usePlayerStore((state) => state.playNext);
  const playPrevious = usePlayerStore((state) => state.playPrevious);
  const seekTo = usePlayerStore((state) => state.seekTo);
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat);
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle);
  const toggleLikeTrack = usePlayerStore((state) => state.toggleLikeTrack);

  if (!isOpen || !currentTrack) return null;

  const isLiked = likedTracks.some((t) => t.id === currentTrack.id);
  const RepeatIcon = repeatMode === "one" ? Repeat1 : Repeat;
  const progressStyle = {
    "--fill-pct": `${Math.round(progress * 1000) / 10}%`,
    "--sc-fill-color": "var(--sc-accent)",
  } as CSSProperties;

  return (
    <div className="animate-overlay-up fixed inset-0 z-40 flex flex-col overflow-hidden bg-[#0b0c10]">
      {currentTrack.artworkUrl && (
        <div
          className="pointer-events-none absolute inset-0 scale-110 bg-cover bg-center opacity-25 blur-3xl transition-opacity duration-700"
          style={{ backgroundImage: `url(${currentTrack.artworkUrl})` }}
        />
      )}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/40 via-black/60 to-[#0b0c10]" />

      <div className="relative z-10 flex items-center justify-between px-6 py-5">
        <button
          type="button"
          onClick={() => setExpandedPlayerOpen(false)}
          className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12.5px] font-medium text-white transition hover:bg-white/[0.15]"
        >
          <ChevronDown className="h-4 w-4" />
          Minimizar
        </button>
        <span className="text-[11px] font-bold tracking-[0.2em] text-zinc-400 uppercase">
          Reproduciendo ahora
        </span>
        <div className="w-24" />
      </div>

      <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 pb-10">
        <div
          className={`aspect-square w-full max-w-[340px] overflow-hidden rounded-2xl bg-zinc-900 shadow-2xl ring-1 ring-white/10 transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isPlaying ? "scale-100" : "scale-[0.95]"
          }`}
        >
          {currentTrack.artworkUrl ? (
            <img
              src={currentTrack.artworkUrl}
              alt={currentTrack.title}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-zinc-600">
              <Disc3 className="h-20 w-20" />
            </div>
          )}
        </div>

        <div className="mt-7 flex w-full max-w-lg items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-extrabold text-white">
              {currentTrack.title}
            </h1>
            <p className="mt-1 truncate text-[14px] text-zinc-300">
              {currentTrack.artist}
            </p>
          </div>
          <button
            key={heartKey}
            type="button"
            onClick={() => {
              setHeartKey((k) => k + 1);
              toggleLikeTrack(currentTrack);
            }}
            className={`rounded-full p-2 transition ${
              isLiked ? "text-accent animate-heart-pop" : "text-zinc-400 hover:text-white"
            }`}
          >
            <Heart className="h-6 w-6" fill={isLiked ? "currentColor" : "none"} />
          </button>
        </div>

        <div className="group mt-6 w-full max-w-lg">
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={progress}
            onChange={(e) => seekTo(Number(e.target.value))}
            className="sc-slider sc-slider-grow w-full"
            style={progressStyle}
          />
          <div className="mt-2 flex justify-between text-[12px] tabular-nums text-zinc-400">
            <span>{formatDuration(elapsedMs)}</span>
            <span>{formatDuration(durationMs)}</span>
          </div>
        </div>

        <div className="mt-6 flex items-center gap-7">
          <button
            type="button"
            onClick={toggleShuffle}
            className={`transition active:scale-90 ${
              isShuffled ? "text-accent" : "text-zinc-400 hover:text-white"
            }`}
          >
            <Shuffle className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={playPrevious}
            className="text-zinc-200 transition hover:text-white active:scale-90"
          >
            <SkipBack className="h-6 w-6 fill-current" />
          </button>
          <button
            type="button"
            onClick={togglePlay}
            className="flex h-14 w-14 items-center justify-center rounded-full bg-white text-zinc-950 shadow-xl transition hover:scale-105 active:scale-95"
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
            className="text-zinc-200 transition hover:text-white active:scale-90"
          >
            <SkipForward className="h-6 w-6 fill-current" />
          </button>
          <button
            type="button"
            onClick={cycleRepeat}
            className={`transition active:scale-90 ${
              repeatMode !== "off" ? "text-accent" : "text-zinc-400 hover:text-white"
            }`}
          >
            <RepeatIcon className="h-5 w-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
