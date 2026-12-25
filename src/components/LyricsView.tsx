import {
  ArrowDown,
  Check,
  FileText,
  Loader2,
  Music2,
  RotateCcw,
  Search,
  Timer,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useI18n } from "../i18n/useI18n";
import type { TranslationKey } from "../i18n";
import { audioEngine } from "../services/audioEngine";
import { formatDuration, searchLyricsCandidates } from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { LyricLine, LyricsCandidate } from "../types/music";

const SOURCE_LABEL_KEYS: Record<string, TranslationKey> = {
  custom: "lyrics.sourceCustom",
  sidecar: "lyrics.sourceSidecar",
  embedded: "lyrics.sourceEmbedded",
  online: "lyrics.sourceOnline",
};

interface LyricsViewProps {
  variant?: "panel" | "full";
}

function findActiveLineIndex(lines: LyricLine[], effectiveMs: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].timeMs;
    if (t !== null && t <= effectiveMs) {
      idx = i;
    } else if (t !== null) {
      break;
    }
  }
  return idx;
}

/**
 * Calcula el porcentaje (0–100) de relleno de cada palabra de la línea activa.
 * Si el archivo .lrc tiene marcas reales por palabra (<mm:ss.xx>), las usa directamente.
 * De lo contrario, reparte suavemente el progreso según el peso de cada palabra.
 */
function computeWordFillPercentages(
  lines: LyricLine[],
  idx: number,
  effectiveMs: number,
): number[] {
  const line = lines[idx];
  if (!line || line.timeMs === null || !line.text) return [];

  if (line.words && line.words.length >= 2) {
    return line.words.map((w, wi) => {
      const start = w.timeMs;
      const nextWordStart =
        wi + 1 < line.words!.length ? line.words![wi + 1].timeMs : undefined;
      const fallbackEnd =
        nextWordStart && nextWordStart > start
          ? nextWordStart
          : start + Math.max(240, w.text.length * 85);
      const end = w.endMs && w.endMs > start ? w.endMs : fallbackEnd;
      const p = (effectiveMs - start) / Math.max(60, end - start);
      const clamped = Math.max(0, Math.min(1, p));
      // Escala 0..112 para que 0% sea totalmente tenue y 100% sea blanco sólido con borde difuminado
      return clamped * 112;
    });
  }

  const words = line.text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const next = lines.slice(idx + 1).find((l) => l.timeMs !== null);
  const gap = next?.timeMs != null ? next.timeMs - line.timeMs : 4500;
  // Acota la duración cantada para que pausas instrumentales largas no ralenticen la frase
  const sungFor = Math.min(
    Math.max(gap - 120, 480),
    Math.max(1500, line.text.length * 82),
  );
  const lineProgress = Math.max(
    0,
    Math.min(100, ((effectiveMs - line.timeMs) / sungFor) * 100),
  );

  const weights = words.map((w) => Math.max(w.length, 2) + 0.9);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const pos = (lineProgress / 100) * totalWeight;

  let start = 0;
  return words.map((_, i) => {
    const w = weights[i];
    const fill = Math.max(0, Math.min(1, (pos - start) / w));
    start += w;
    return fill * 112;
  });
}

function getLineWords(line: LyricLine): string[] {
  if (line.words && line.words.length >= 2) {
    return line.words.map((w) => w.text);
  }
  return line.text.split(/\s+/).filter(Boolean);
}

function formatOffsetLabel(offsetMs: number): string {
  if (offsetMs === 0) return "0.0s";
  const sec = (offsetMs / 1000).toFixed(1);
  return offsetMs > 0 ? `+${sec}s` : `${sec}s`;
}

export function LyricsView({ variant = "panel" }: LyricsViewProps) {
  const { t } = useI18n();
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const lyrics = usePlayerStore((s) => s.lyrics);
  const isLoading = usePlayerStore((s) => s.isLoadingLyrics);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const elapsedMs = usePlayerStore((s) => s.elapsedMs);
  const durationMs = usePlayerStore((s) => s.durationMs);
  const pinnedLyrics = usePlayerStore((s) => s.pinnedLyrics);
  const lyricOffsets = usePlayerStore((s) => s.lyricOffsets);
  const seekTo = usePlayerStore((s) => s.seekTo);
  const loadLyricsForCurrent = usePlayerStore((s) => s.loadLyricsForCurrent);
  const pinTrackLyrics = usePlayerStore((s) => s.pinTrackLyrics);
  const clearPinnedTrackLyrics = usePlayerStore((s) => s.clearPinnedTrackLyrics);
  const setTrackLyricOffset = usePlayerStore((s) => s.setTrackLyricOffset);
  const attachCustomLrc = usePlayerStore((s) => s.attachCustomLrc);
  const clearCustomLrc = usePlayerStore((s) => s.clearCustomLrc);

  const containerRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<(HTMLElement | null)[]>([]);
  const wordRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const readingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeIdxRef = useRef(-1);

  const [activeIdx, setActiveIdx] = useState(-1);
  const [reading, setReading] = useState(false);
  const [showOffsetBar, setShowOffsetBar] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [candidates, setCandidates] = useState<LyricsCandidate[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const trackId = currentTrack?.id ?? "";
  const pinnedId = trackId ? pinnedLyrics[trackId] ?? null : null;
  const offsetMs = trackId ? lyricOffsets[trackId] ?? 0 : 0;
  const isCustom = Boolean(currentTrack?.customLrcPath);
  const full = variant === "full";

  const trackKey = `${trackId}|${currentTrack?.customLrcPath ?? ""}|${pinnedId ?? ""}`;
  useEffect(() => {
    setShowSearch(false);
    setCandidates([]);
    setSearchError(null);
    setActiveIdx(-1);
    activeIdxRef.current = -1;
    void loadLyricsForCurrent();
  }, [trackKey, loadLyricsForCurrent]);

  useEffect(() => {
    if (showSearch && currentTrack && !searchQuery) {
      setSearchQuery(`${currentTrack.artist} ${currentTrack.title}`.trim());
    }
  }, [showSearch, currentTrack, searchQuery]);

  useEffect(
    () => () => {
      if (readingTimer.current) clearTimeout(readingTimer.current);
    },
    [],
  );

  // Motor rAF a 60fps: actualiza --wp directamente en el DOM sin re-renderizar React cada frame
  const syncWordFillsDom = useCallback(
    (idx: number, effectiveMs: number) => {
      if (!lyrics?.synced || idx < 0) return;
      const fills = computeWordFillPercentages(lyrics.lines, idx, effectiveMs);
      wordRefs.current.length = fills.length;
      for (let i = 0; i < fills.length; i += 1) {
        const el = wordRefs.current[i];
        if (el) {
          el.style.setProperty("--wp", `${fills[i].toFixed(1)}%`);
        }
      }
    },
    [lyrics],
  );

  useEffect(() => {
    if (!lyrics?.synced) {
      setActiveIdx(-1);
      activeIdxRef.current = -1;
      return;
    }

    const tick = () => {
      const liveSec = audioEngine.getCurrentTimeSec();
      const baseMs = liveSec > 0 ? liveSec * 1000 : elapsedMs;
      const effectiveMs = baseMs + offsetMs + 90;
      const nextIdx = findActiveLineIndex(lyrics.lines, effectiveMs);
      if (nextIdx !== activeIdxRef.current) {
        activeIdxRef.current = nextIdx;
        setActiveIdx(nextIdx);
      }
      syncWordFillsDom(nextIdx, effectiveMs);
    };

    tick();

    if (!isPlaying) return;

    let rafId = 0;
    const loop = () => {
      if (!document.hidden) {
        tick();
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [lyrics, isPlaying, elapsedMs, offsetMs, syncWordFillsDom]);

  // Al cambiar activeIdx, asegura que los nuevos wordRefs reciban su relleno inmediato
  useEffect(() => {
    if (!lyrics?.synced || activeIdx < 0) return;
    const liveSec = audioEngine.getCurrentTimeSec();
    const baseMs = liveSec > 0 ? liveSec * 1000 : elapsedMs;
    syncWordFillsDom(activeIdx, baseMs + offsetMs + 90);
  }, [activeIdx, lyrics, elapsedMs, offsetMs, syncWordFillsDom]);

  const scrollToActive = useCallback(
    (smooth = true) => {
      const container = containerRef.current;
      if (!container) return;
      const el = activeIdx >= 0 ? lineRefs.current[activeIdx] : null;
      if (!el) {
        if (activeIdx < 0) {
          container.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
        }
        return;
      }
      const cRect = container.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const relativeTop = eRect.top - cRect.top + container.scrollTop;
      const anchor = container.clientHeight * (full ? 0.36 : 0.38);
      container.scrollTo({
        top: Math.max(0, relativeTop - anchor + el.clientHeight / 2),
        behavior: smooth ? "smooth" : "auto",
      });
    },
    [activeIdx, full],
  );

  useEffect(() => {
    if (reading || showSearch) return;
    scrollToActive(true);
  }, [activeIdx, reading, showSearch, scrollToActive]);

  const startReading = () => {
    setReading(true);
    if (readingTimer.current) clearTimeout(readingTimer.current);
    readingTimer.current = setTimeout(() => setReading(false), 4500);
  };

  const resumeFollow = () => {
    if (readingTimer.current) clearTimeout(readingTimer.current);
    setReading(false);
    requestAnimationFrame(() => scrollToActive(true));
  };

  const runManualSearch = async (queryText?: string) => {
    if (!currentTrack) return;
    setIsSearching(true);
    setSearchError(null);
    try {
      const list = await searchLyricsCandidates(
        currentTrack.title,
        currentTrack.artist,
        currentTrack.durationMs,
        queryText?.trim() || null,
      );
      setCandidates(list);
      if (list.length === 0) {
        setSearchError(t("lyrics.searchEmpty"));
      }
    } catch {
      setSearchError(t("lyrics.searchError"));
    } finally {
      setIsSearching(false);
    }
  };

  const handleOpenSearch = () => {
    const next = !showSearch;
    setShowSearch(next);
    setShowOffsetBar(false);
    if (next && currentTrack) {
      const defaultQ = `${currentTrack.artist} ${currentTrack.title}`.trim();
      setSearchQuery(defaultQ);
      void runManualSearch();
    }
  };

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runManualSearch(searchQuery);
  };

  const firstTimedMs = useMemo(
    () => lyrics?.lines.find((l) => l.timeMs !== null)?.timeMs ?? null,
    [lyrics],
  );
  const showIntroDots = Boolean(
    lyrics?.synced && activeIdx === -1 && firstTimedMs !== null && firstTimedMs >= 2800,
  );
  const effectiveDurationMs = Math.max(durationMs, currentTrack?.durationMs ?? 0);

  const badgeText = useMemo(() => {
    if (isLoading) return t("lyrics.searching");
    if (!lyrics) return t("lyrics.none");
    const srcKey = SOURCE_LABEL_KEYS[lyrics.source] ?? "lyrics.sourceFallback";
    const src = t(srcKey);
    if (lyrics.wordSynced) return t("lyrics.wordByWord", { source: src });
    if (lyrics.synced) return src;
    return t("lyrics.unsynced", { source: src });
  }, [isLoading, lyrics, t]);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {/* Barra superior compacta de letras */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[11px] font-medium text-zinc-400">
            {badgeText}
          </span>
          {pinnedId && !isCustom && (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" title={t("lyrics.pinnedTooltip")} />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {lyrics?.synced && (
            <button
              type="button"
              onClick={() => {
                setShowOffsetBar((v) => !v);
                setShowSearch(false);
              }}
              title={t("lyrics.adjustSync")}
              aria-label={t("lyrics.adjustSync")}
              className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10.5px] font-semibold tabular-nums transition ${
                showOffsetBar || offsetMs !== 0
                  ? "accent-soft-bg text-accent-soft"
                  : "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12]"
              }`}
            >
              <Timer className="h-3 w-3" />
              {offsetMs !== 0 ? formatOffsetLabel(offsetMs) : t("lyrics.syncBtn")}
            </button>
          )}

          <button
            type="button"
            onClick={handleOpenSearch}
            disabled={!currentTrack}
            title={t("lyrics.searchOther")}
            aria-label={t("lyrics.searchBtn")}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold transition disabled:opacity-40 ${
              showSearch
                ? "bg-white text-zinc-900"
                : "bg-white/[0.06] text-zinc-200 hover:bg-white/[0.12]"
            }`}
          >
            <Search className="h-3 w-3" />
            {full && <span className="hidden sm:inline">{t("common.search")}</span>}
          </button>

          <button
            type="button"
            onClick={() => void attachCustomLrc()}
            disabled={!currentTrack}
            title={t("lyrics.loadLrcTooltip")}
            className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-zinc-200 transition hover:bg-white/[0.12] disabled:opacity-40"
          >
            <FileText className="h-3 w-3" />
            <span>.lrc</span>
          </button>

          {isCustom && (
            <button
              type="button"
              onClick={() => void clearCustomLrc()}
              title={t("lyrics.removeLrc")}
              aria-label={t("lyrics.removeLrc")}
              className="rounded-full p-1 text-zinc-400 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Control fino de desfase / sincronización por canción */}
      {showOffsetBar && currentTrack && (
        <div className="animate-view-enter mx-3 mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-white/[0.05] px-3 py-2 ring-1 ring-white/[0.08]">
          <span className="text-[11px] font-medium text-zinc-300">
            {t("lyrics.offsetLabel")}{" "}
            <strong className="font-mono text-white tabular-nums">
              {formatOffsetLabel(offsetMs)}
            </strong>
          </span>
          <div className="flex items-center gap-1">
            {[-500, -100, 100, 500].map((delta) => (
              <button
                key={delta}
                type="button"
                onClick={() => setTrackLyricOffset(currentTrack.id, offsetMs + delta)}
                className="rounded-lg bg-white/[0.08] px-2 py-1 text-[10.5px] font-semibold tabular-nums text-zinc-100 transition hover:bg-white/[0.16] active:scale-95"
              >
                {delta > 0 ? `+${delta / 1000}` : delta / 1000}s
              </button>
            ))}
            {offsetMs !== 0 && (
              <button
                type="button"
                onClick={() => setTrackLyricOffset(currentTrack.id, 0)}
                title={t("lyrics.resetOffset")}
                className="ml-0.5 rounded-lg bg-white/[0.08] p-1 text-zinc-300 transition hover:bg-white/[0.16] hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Buscador manual de letras (LRCLIB) */}
      {showSearch ? (
        <div className="animate-view-enter flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3">
          <form onSubmit={handleSearchSubmit} className="flex shrink-0 items-center gap-1.5">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("lyrics.searchPlaceholder")}
              className="bodo-input h-9 min-w-0 flex-1 rounded-xl px-3 text-[12px] text-white placeholder-zinc-500 ring-1 ring-white/10 outline-none focus:ring-[var(--sc-accent)]/60"
            />
            <button
              type="submit"
              disabled={isSearching}
              className="bg-accent inline-flex h-9 shrink-0 items-center justify-center rounded-xl px-3.5 text-[12px] font-bold text-white transition active:scale-95 disabled:opacity-50"
            >
              {isSearching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : t("common.search")}
            </button>
          </form>

          {pinnedId && currentTrack && (
            <button
              type="button"
              onClick={() => {
                void clearPinnedTrackLyrics(currentTrack.id);
                setShowSearch(false);
              }}
              className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full bg-white/[0.07] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.14] hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              {t("lyrics.backToAuto")}
            </button>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            {isSearching ? (
              <div className="flex h-36 items-center justify-center text-zinc-400">
                <Loader2 className="h-5 w-5 animate-spin" />
              </div>
            ) : searchError ? (
              <p className="py-8 text-center text-[12px] text-zinc-400">{searchError}</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {candidates.map((cand) => {
                  const isActive = lyrics?.lrclibId === cand.id;
                  const durMatch =
                    currentTrack &&
                    currentTrack.durationMs > 0 &&
                    cand.durationMs > 0 &&
                    Math.abs(cand.durationMs - currentTrack.durationMs) <= 5000;

                  return (
                    <li key={cand.id}>
                      <button
                        type="button"
                        onClick={() => {
                          if (!currentTrack) return;
                          void pinTrackLyrics(currentTrack.id, cand.id);
                          setShowSearch(false);
                        }}
                        className={`flex w-full flex-col gap-1 rounded-xl p-2.5 text-left ring-1 transition ${
                          isActive
                            ? "accent-soft-bg ring-[var(--sc-accent)]/60"
                            : "bg-white/[0.03] ring-white/[0.07] hover:bg-white/[0.08]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-[12.5px] font-semibold text-white">
                              {cand.trackName}
                            </p>
                            <p className="truncate text-[11px] text-zinc-400">
                              {cand.artistName}
                              {cand.albumName ? ` · ${cand.albumName}` : ""}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 text-[11px] font-semibold tabular-nums ${
                              durMatch ? "text-emerald-400" : "text-zinc-400"
                            }`}
                          >
                            {cand.durationMs > 0 ? formatDuration(cand.durationMs) : "—"}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded px-1.5 py-[1px] text-[9.5px] font-bold uppercase ${
                              cand.synced
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-white/[0.08] text-zinc-400"
                            }`}
                          >
                            {cand.synced ? t("lyrics.badgeSynced") : t("lyrics.badgePlain")}
                          </span>
                          {isActive && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-white/15 px-1.5 py-[1px] text-[9.5px] font-bold text-white uppercase">
                              <Check className="h-2.5 w-2.5" strokeWidth={3} />
                              {t("lyrics.badgeCurrent")}
                            </span>
                          )}
                          {cand.preview && (
                            <span className="min-w-0 flex-1 truncate text-[10.5px] text-zinc-500 italic">
                              “{cand.preview}”
                            </span>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : (
        /* Lienzo principal de letras con scroll suave y máscara */
        <div
          ref={containerRef}
          onWheel={startReading}
          onTouchMove={startReading}
          className="lyrics-scroll relative min-h-0 flex-1 overflow-y-auto px-4 sm:px-5"
          style={{
            maskImage:
              "linear-gradient(to bottom, transparent 0, #000 10%, #000 86%, transparent 100%)",
            WebkitMaskImage:
              "linear-gradient(to bottom, transparent 0, #000 10%, #000 86%, transparent 100%)",
          }}
        >
          {isLoading ? (
            <div className="flex h-full flex-col items-center justify-center gap-2.5 text-zinc-400">
              <Loader2 className="text-accent-soft h-5 w-5 animate-spin" />
              <span className="text-[12px]">{t("lyrics.searchingSynced")}</span>
            </div>
          ) : !lyrics ? (
            <div className="flex h-full flex-col items-center justify-center px-4 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.05] text-zinc-400">
                <Music2 className="h-5 w-5" />
              </div>
              <p className="text-[13.5px] font-semibold text-zinc-200">
                {t("lyrics.notFoundTitle")}
              </p>
              <p className="mt-1 max-w-[260px] text-[11.5px] leading-relaxed text-zinc-500">
                {t("lyrics.notFoundBody")}
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenSearch}
                  disabled={!currentTrack}
                  className="bg-accent inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-bold text-white transition active:scale-95 disabled:opacity-40"
                >
                  <Search className="h-3.5 w-3.5" />
                  {t("lyrics.searchBtn")}
                </button>
                <button
                  type="button"
                  onClick={() => void attachCustomLrc()}
                  disabled={!currentTrack}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.15] disabled:opacity-40"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {t("lyrics.loadLrc")}
                </button>
              </div>
            </div>
          ) : (
            <div
              className={`flex flex-col ${full ? "gap-5 sm:gap-7 py-[26vh] sm:py-[36vh]" : "gap-4 py-[36%]"}`}
            >
              {showIntroDots && (
                <div className="lyric-line lyric-active mb-1 text-left" style={{ "--lo": 1, "--ls": 1 } as React.CSSProperties}>
                  <span
                    className={`lyric-dots ${isPlaying ? "lyric-dots-live" : ""} ${full ? "text-[34px]" : "text-[24px]"}`}
                    aria-label={t("lyrics.introAria")}
                  >
                    <i />
                    <i />
                    <i />
                  </span>
                </div>
              )}

              {lyrics.lines.map((line, i) => {
                const isGap = !line.text;
                const sizeClass = full
                  ? "text-[clamp(22px,6vw,42px)] leading-[1.22]"
                  : "text-[18.5px] leading-[1.28]";

                if (!lyrics.synced || line.timeMs === null) {
                  return (
                    <p
                      key={i}
                      ref={(el) => {
                        lineRefs.current[i] = el;
                      }}
                      className={`${sizeClass} font-bold text-zinc-200/90`}
                    >
                      {line.text}
                    </p>
                  );
                }

                const active = i === activeIdx;
                const isPast = activeIdx >= 0 && i < activeIdx;
                const dist = activeIdx < 0 ? i + 1 : Math.abs(i - activeIdx);
                const blurPx =
                  reading || active || dist > 4 ? 0 : Math.min(dist, 4) * 0.75;
                const opacity = active
                  ? 1
                  : isPast
                    ? Math.max(0.18, 0.42 - dist * 0.08)
                    : Math.max(0.22, 0.62 - dist * 0.1);

                const activeWords = active && !isGap ? getLineWords(line) : null;

                return (
                  <button
                    key={i}
                    type="button"
                    ref={(el) => {
                      lineRefs.current[i] = el;
                    }}
                    data-active={active}
                    aria-current={active ? "true" : undefined}
                    onClick={() => {
                      if (effectiveDurationMs > 0 && line.timeMs !== null) {
                        const targetMs = Math.max(0, line.timeMs - offsetMs);
                        stopFollowingReset();
                        seekTo(targetMs / effectiveDurationMs);
                        activeIdxRef.current = i;
                        setActiveIdx(i);
                      }
                    }}
                    className={`lyric-line ${active ? "lyric-active" : "text-white"} ${sizeClass} text-left font-extrabold tracking-tight`}
                    style={
                      {
                        "--lb": blurPx > 0 ? `blur(${blurPx}px)` : "none",
                        "--lo": opacity,
                        "--ls": active ? 1 : 0.92,
                      } as React.CSSProperties
                    }
                  >
                    {isGap ? (
                      <span
                        className={`lyric-dots ${active && isPlaying ? "lyric-dots-live" : ""}`}
                        aria-label={t("lyrics.instrumentalAria")}
                      >
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : active && activeWords ? (
                      activeWords.map((word, wi, arr) => (
                        <span
                          key={wi}
                          ref={(el) => {
                            wordRefs.current[wi] = el;
                          }}
                          className="lyric-word"
                          style={{ "--wp": "0%" } as React.CSSProperties}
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
      )}

      {/* Botón flotante para volver a seguir la línea activa tras hacer scroll manual */}
      {!showSearch && reading && lyrics?.synced && activeIdx >= 0 && (
        <button
          type="button"
          onClick={resumeFollow}
          className="animate-toast-in bg-accent accent-shadow absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11.5px] font-bold text-white transition active:scale-95"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          {t("lyrics.follow")}
        </button>
      )}
    </div>
  );

  function stopFollowingReset() {
    if (readingTimer.current) clearTimeout(readingTimer.current);
    setReading(false);
  }
}
