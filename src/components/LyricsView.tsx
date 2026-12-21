import { FileText, Loader2, Music2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { LyricLine } from "../types/music";

const SOURCE_LABELS: Record<string, string> = {
  custom: "Archivo .lrc",
  sidecar: "Archivo .lrc local",
  embedded: "Incrustada en el archivo",
  online: "En línea",
};

interface LyricsViewProps {
  variant?: "panel" | "full";
}

/** Progreso (0–100) de la línea activa para el relleno tipo karaoke. */
function lineProgress(lines: LyricLine[], idx: number, elapsedMs: number): number {
  const line = lines[idx];
  if (!line || line.timeMs === null) return 0;
  const next = lines.slice(idx + 1).find((l) => l.timeMs !== null);
  const gap = next?.timeMs != null ? next.timeMs - line.timeMs : 5000;
  const sungFor = Math.min(Math.max(gap - 120, 600), Math.max(1800, line.text.length * 85));
  const p = (elapsedMs - line.timeMs) / sungFor;
  return Math.max(0, Math.min(100, p * 100));
}

/** Reparte el progreso de la línea entre sus palabras (según su longitud). */
function wordFills(text: string, progress: number): { word: string; fill: number }[] {
  const words = text.split(/\s+/).filter(Boolean);
  const weights = words.map((w) => Math.max(w.length, 2) + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  const pos = (progress / 100) * total;
  let start = 0;
  return words.map((word, i) => {
    const w = weights[i];
    const fill = Math.max(0, Math.min(100, ((pos - start) / w) * 100));
    start += w;
    return { word, fill };
  });
}

export function LyricsView({ variant = "panel" }: LyricsViewProps) {
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const isLoading = usePlayerStore((s) => s.isLoadingLyrics);
  const elapsedMs = usePlayerStore((s) => s.elapsedMs);
  const durationMs = usePlayerStore((s) => s.durationMs);
  const seekTo = usePlayerStore((s) => s.seekTo);
  const loadLyricsForCurrent = usePlayerStore((s) => s.loadLyricsForCurrent);
  const attachCustomLrc = usePlayerStore((s) => s.attachCustomLrc);
  const clearCustomLrc = usePlayerStore((s) => s.clearCustomLrc);

  const containerRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLElement | null)[]>([]);
  const readingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [reading, setReading] = useState(false);

  const trackKey = `${currentTrack?.id ?? ""}|${currentTrack?.customLrcPath ?? ""}`;
  useEffect(() => {
    void loadLyricsForCurrent();
  }, [trackKey, loadLyricsForCurrent]);

  useEffect(
    () => () => {
      if (readingTimer.current) clearTimeout(readingTimer.current);
    },
    [],
  );

  const activeIdx = useMemo(() => {
    if (!lyrics?.synced) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.lines.length; i += 1) {
      const t = lyrics.lines[i].timeMs;
      if (t !== null && t <= elapsedMs + 120) idx = i;
      else break;
    }
    return idx;
  }, [lyrics, elapsedMs]);

  const full = variant === "full";

  useEffect(() => {
    if (reading) return;
    const container = containerRef.current;
    if (!container) return;
    const el = activeIdx >= 0 ? lineRefs.current[activeIdx] : null;
    if (!el) {
      if (activeIdx < 0) container.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const anchor = container.clientHeight * (full ? 0.36 : 0.4);
    container.scrollTo({
      top: Math.max(0, el.offsetTop - anchor + el.clientHeight / 2),
      behavior: "smooth",
    });
  }, [activeIdx, reading, full]);

  const startReading = () => {
    setReading(true);
    if (readingTimer.current) clearTimeout(readingTimer.current);
    readingTimer.current = setTimeout(() => setReading(false), 3500);
  };

  const stopReading = () => {
    if (readingTimer.current) clearTimeout(readingTimer.current);
    setReading(false);
  };

  const isCustom = Boolean(currentTrack?.customLrcPath);
  const progress =
    lyrics?.synced && activeIdx >= 0 ? lineProgress(lyrics.lines, activeIdx, elapsedMs) : 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2">
        <span className="truncate text-[11px] font-medium text-zinc-500">
          {lyrics
            ? `${SOURCE_LABELS[lyrics.source] ?? "Letra"}${lyrics.synced ? "" : " · sin sincronizar"}`
            : isLoading
              ? "Buscando letra…"
              : "Sin letra"}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void attachCustomLrc()}
            disabled={!currentTrack}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-zinc-200 transition hover:bg-white/[0.12] disabled:opacity-40"
          >
            <FileText className="h-3 w-3" />
            Cargar .lrc
          </button>
          {isCustom && (
            <button
              type="button"
              onClick={() => void clearCustomLrc()}
              title="Quitar archivo .lrc"
              aria-label="Quitar archivo .lrc"
              className="rounded-full p-1 text-zinc-400 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div
        ref={containerRef}
        onWheel={startReading}
        onTouchMove={startReading}
        className="lyrics-scroll relative min-h-0 flex-1 overflow-y-auto px-4 sm:px-5"
        style={{
          maskImage:
            "linear-gradient(to bottom, transparent 0, #000 9%, #000 86%, transparent 100%)",
          WebkitMaskImage:
            "linear-gradient(to bottom, transparent 0, #000 9%, #000 86%, transparent 100%)",
        }}
      >
        {isLoading ? (
          <div className="flex h-full items-center justify-center text-zinc-500">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : !lyrics ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.04] text-zinc-500">
              <Music2 className="h-5 w-5" />
            </div>
            <p className="text-[13px] font-medium text-zinc-300">
              No encontramos la letra
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-500">
              Carga un archivo .lrc o ponlo junto al audio con el mismo nombre.
            </p>
          </div>
        ) : (
          <div
            className={`flex flex-col ${full ? "gap-5 sm:gap-7 py-[26vh] sm:py-[36vh]" : "gap-4 py-[38%]"}`}
          >
            {lyrics.lines.map((line, i) => {
              const isGap = !line.text;
              const sizeClass = full
                ? "text-[clamp(22px,6vw,42px)] leading-[1.2]"
                : "text-[19px] leading-[1.25]";

              if (!lyrics.synced || line.timeMs === null) {
                return (
                  <p
                    key={i}
                    ref={(el) => {
                      lineRefs.current[i] = el;
                    }}
                    className={`${sizeClass} font-bold text-zinc-300/90`}
                  >
                    {line.text}
                  </p>
                );
              }

              const active = i === activeIdx;
              const dist = activeIdx < 0 ? i + 1 : Math.abs(i - activeIdx);
              const blurPx = reading || active || dist > 4 ? 0 : Math.min(dist, 4) * 0.9;
              const opacity = active ? 1 : Math.max(0.2, 0.62 - dist * 0.1);

              return (
                <button
                  key={i}
                  type="button"
                  ref={(el) => {
                    lineRefs.current[i] = el;
                  }}
                  data-active={active}
                  onClick={() => {
                    if (durationMs > 0 && line.timeMs !== null) {
                      stopReading();
                      seekTo(line.timeMs / durationMs);
                    }
                  }}
                  className={`lyric-line ${active ? "lyric-active" : "text-white"} ${sizeClass} text-left font-extrabold tracking-tight`}
                  style={
                    {
                      "--lb": blurPx > 0 ? `blur(${blurPx}px)` : "none",
                      "--lo": opacity,
                      "--ls": active ? 1 : 0.9,
                    } as React.CSSProperties
                  }
                >
                  {isGap ? (
                    <span
                      className={`lyric-dots ${active ? "lyric-dots-live" : ""}`}
                      aria-label="Instrumental"
                    >
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : active ? (
                    wordFills(line.text, progress).map(({ word, fill }, wi, arr) => (
                      <span
                        key={wi}
                        className="lyric-word"
                        style={{ "--wp": `${fill}%` } as React.CSSProperties}
                      >
                        {wi < arr.length - 1 ? `${word} ` : word}
                      </span>
                    ))
                  ) : (
                    line.text
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
