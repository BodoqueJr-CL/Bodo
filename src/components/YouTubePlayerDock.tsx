import { Maximize2, Minimize2, PlaySquare } from "lucide-react";
import { useState } from "react";
import { usePlayerStore } from "../stores/usePlayerStore";

/**
 * Contenedor visible y minimalista del reproductor oficial de YouTube IFrame API.
 * Solo se muestra cuando se usa el fallback de IFrame; durante la reproducción de audio
 * directo con yt-dlp permanece oculto.
 */
export function YouTubePlayerDock() {
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isActive = usePlayerStore((state) => state.isYouTubeIframeActive);
  const [compact, setCompact] = useState(false);

  return (
    <div
      className={`bodo-modal fixed right-4 bottom-[96px] z-30 overflow-hidden rounded-xl border border-white/[0.12] shadow-2xl shadow-black/70 backdrop-blur-xl transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        isActive
          ? compact
            ? "w-[210px] translate-y-0 opacity-100 pointer-events-auto"
            : "w-[272px] translate-y-0 opacity-100 pointer-events-auto"
          : "w-[240px] translate-y-6 opacity-0 pointer-events-none"
      }`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] bg-white/[0.04] px-2.5 py-1.5">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
          <PlaySquare className="h-3.5 w-3.5 shrink-0 text-red-500" />
          <span className="truncate">
            {currentTrack?.sourcePlatform === "spotify"
              ? "Spotify vía YouTube"
              : "YouTube Player"}
          </span>
        </span>
        <button
          type="button"
          onClick={() => setCompact((c) => !c)}
          title={compact ? "Ampliar mini-reproductor" : "Reducir mini-reproductor"}
          className="rounded p-0.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
        >
          {compact ? (
            <Maximize2 className="h-3 w-3" />
          ) : (
            <Minimize2 className="h-3 w-3" />
          )}
        </button>
      </div>

      <div
        className={`relative w-full bg-black transition-[height] duration-300 ${
          compact ? "h-[118px]" : "h-[153px]"
        }`}
      >
        <div id="yt-player-host" className="h-full w-full" />
      </div>
    </div>
  );
}
