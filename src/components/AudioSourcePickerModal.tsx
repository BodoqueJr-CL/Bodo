import {
  AlertCircle,
  AudioLines,
  Check,
  Disc3,
  Loader2,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useI18n } from "../i18n/useI18n";
import type { TranslationKey } from "../i18n";
import {
  formatDuration,
  resolveYouTubeAudioStream,
  searchYouTubeVersions,
} from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { YouTubeCandidate, YouTubeSourceKind } from "../types/music";

const SOURCE_BADGES: Record<
  YouTubeSourceKind,
  { labelKey: TranslationKey; className: string }
> = {
  ytmusic_song: {
    labelKey: "source.ytmusic",
    className: "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30",
  },
  topic: {
    labelKey: "source.topic",
    className: "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/25",
  },
  official_audio: {
    labelKey: "source.officialAudio",
    className: "bg-white/[0.08] text-zinc-200 ring-1 ring-white/[0.12]",
  },
  music_video: {
    labelKey: "source.musicVideo",
    className: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/25",
  },
  other: {
    labelKey: "source.other",
    className: "bg-white/[0.06] text-zinc-400 ring-1 ring-white/[0.08]",
  },
};

export function AudioSourcePickerModal() {
  const { t } = useI18n();
  const track = usePlayerStore((s) => s.sourcePickerTrack);
  const pinnedVersions = usePlayerStore((s) => s.pinnedYouTubeVersions);
  const audioQuality = usePlayerStore((s) => s.settings.audioQuality);
  const closeSourcePicker = usePlayerStore((s) => s.closeSourcePicker);
  const selectTrackYouTubeVersion = usePlayerStore(
    (s) => s.selectTrackYouTubeVersion,
  );
  const resetTrackYouTubeVersion = usePlayerStore(
    (s) => s.resetTrackYouTubeVersion,
  );

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<YouTubeCandidate[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verifyingVideoId, setVerifyingVideoId] = useState<string | null>(null);
  const [blockedErrors, setBlockedErrors] = useState<Record<string, string>>({});
  const searchSeqRef = useRef(0);
  const activeTrackIdRef = useRef<string | null>(null);

  const runSearch = async (customQuery?: string | null) => {
    if (!track) return;
    const seq = ++searchSeqRef.current;
    setIsLoading(true);
    setError(null);
    setBlockedErrors({});
    try {
      const items = await searchYouTubeVersions(
        track.title,
        track.artist,
        track.durationMs,
        customQuery,
      );
      if (seq !== searchSeqRef.current) return;
      setResults(items);
      if (items.length === 0) {
        setError(t("source.noResults"));
      }
    } catch (err) {
      if (seq !== searchSeqRef.current) return;
      setResults([]);
      setError(
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : t("source.searchError"),
      );
    } finally {
      if (seq === searchSeqRef.current) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    activeTrackIdRef.current = track?.id ?? null;
    if (!track) {
      searchSeqRef.current += 1;
      return;
    }
    setQuery(`${track.artist} ${track.title}`.trim());
    setVerifyingVideoId(null);
    setBlockedErrors({});
    void runSearch(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id]);

  useEffect(() => {
    if (!track) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        closeSourcePicker();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [track, closeSourcePicker]);

  if (!track) return null;

  const pinned = pinnedVersions[track.id];

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(query.trim() || null);
  };

  const handleSelectCandidate = async (cand: YouTubeCandidate) => {
    if (verifyingVideoId) return;
    const requestedTrackId = track.id;
    setVerifyingVideoId(cand.videoId);
    setBlockedErrors((prev) => {
      const next = { ...prev };
      delete next[cand.videoId];
      return next;
    });

    try {
      await resolveYouTubeAudioStream(
        track.title,
        track.artist,
        track.durationMs,
        cand.videoId,
        audioQuality,
        false,
        true,
      );
      if (activeTrackIdRef.current !== requestedTrackId) return;
      setVerifyingVideoId(null);
      selectTrackYouTubeVersion(track, {
        videoId: cand.videoId,
        title: cand.title,
        channel: cand.channel,
      });
    } catch (err) {
      if (activeTrackIdRef.current !== requestedTrackId) return;
      const msg =
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : t("source.loadError");
      setBlockedErrors((prev) => ({ ...prev, [cand.videoId]: msg }));
      setVerifyingVideoId(null);
    }
  };

  return (
    <div
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4 backdrop-blur-sm"
      onClick={closeSourcePicker}
    >
      <div
        className="bodo-modal animate-modal-pop flex max-h-[88dvh] sm:max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl shadow-2xl ring-1 ring-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <AudioLines className="text-accent h-4 w-4 shrink-0" />
              <h2 className="text-[15px] font-bold text-white">
                {t("source.title")}
              </h2>
              {pinned && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                  <Check className="h-2.5 w-2.5" strokeWidth={3} />
                  {t("source.saved")}
                </span>
              )}
            </div>
            <p className="mt-1 truncate text-[12.5px] font-medium text-zinc-200">
              {track.title} · {track.artist}
              {track.durationMs > 0 ? ` · ${formatDuration(track.durationMs)}` : ""}
            </p>
            <p className="mt-0.5 text-[11.5px] text-zinc-400">
              {t("source.subtitle")}
            </p>
            {pinned && (
              <button
                type="button"
                onClick={() => resetTrackYouTubeVersion(track.id)}
                className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-white/[0.12] hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                {t("source.resetAuto")}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={closeSourcePicker}
            aria-label={t("common.close")}
            className="rounded-full p-1.5 text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Buscador o enlace directo */}
        <form
          onSubmit={handleSubmit}
          className="flex items-center gap-2 border-b border-white/[0.06] px-4 py-3 sm:px-5"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("source.searchPlaceholder")}
              className="bodo-input h-9 w-full rounded-xl pr-3 pl-9 text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/10 outline-none focus:ring-[var(--sc-accent)]/60"
            />
          </div>
          <button
            type="submit"
            disabled={isLoading || Boolean(verifyingVideoId)}
            className="bg-accent inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-bold text-white transition active:scale-95 disabled:opacity-50"
          >
            {isLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t("common.search")}
          </button>
        </form>

        {/* Resultados */}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center gap-2.5 py-12 text-zinc-400">
              <Loader2 className="text-accent h-5 w-5 animate-spin" />
              <p className="text-[12.5px]">{t("source.searching")}</p>
            </div>
          ) : error ? (
            <div className="px-4 py-12 text-center text-[12.5px] text-zinc-400">
              {error}
            </div>
          ) : (
            <ul className="flex flex-col gap-1">
              {results.map((cand) => {
                const isPinnedActive = pinned?.videoId === cand.videoId;
                const isCurrentActive =
                  !pinned && cand.videoId === track.youtubeVideoId;
                const isVerifying = verifyingVideoId === cand.videoId;
                const blockedMsg = blockedErrors[cand.videoId];
                const badge = SOURCE_BADGES[cand.sourceKind] ?? SOURCE_BADGES.other;
                const durMatch =
                  track.durationMs > 0 &&
                  cand.durationMs > 0 &&
                  Math.abs(cand.durationMs - track.durationMs) <= 5_000;

                return (
                  <li key={cand.videoId}>
                    <button
                      type="button"
                      disabled={Boolean(verifyingVideoId)}
                      onClick={() => void handleSelectCandidate(cand)}
                      className={`group flex w-full flex-col gap-1.5 rounded-xl px-2.5 py-2 text-left transition disabled:cursor-wait ${
                        blockedMsg
                          ? "bg-red-500/[0.08] ring-1 ring-red-500/25"
                          : isPinnedActive
                            ? "bg-emerald-500/[0.09] ring-1 ring-emerald-500/35"
                            : isCurrentActive
                              ? "accent-soft-bg ring-1 ring-[var(--sc-accent)]/40"
                              : "hover:bg-white/[0.06]"
                      }`}
                    >
                      <div className="flex w-full items-center gap-3">
                        <div className="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.08]">
                          {cand.thumbnailUrl ? (
                            <img
                              src={cand.thumbnailUrl}
                              alt={cand.title}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <Disc3 className="h-4 w-4 text-zinc-500" />
                          )}
                          {isVerifying && (
                            <div className="absolute inset-0 flex items-center justify-center bg-black/65">
                              <Loader2 className="h-4 w-4 animate-spin text-white" />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-[13px] font-semibold text-white">
                              {cand.title}
                            </p>
                            {isPinnedActive && (
                              <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500 px-1.5 py-[1px] text-[9.5px] font-bold text-zinc-950 uppercase">
                                <Check className="h-2.5 w-2.5" strokeWidth={3} />
                                {t("source.savedBadge")}
                              </span>
                            )}
                            {isCurrentActive && (
                              <span className="bg-accent inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-[1px] text-[9.5px] font-bold text-white uppercase">
                                {t("source.inUseBadge")}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-[11.5px] text-zinc-400">
                            {cand.channel}
                            {cand.album ? ` · ${cand.album}` : ""}
                          </p>
                          <div className="mt-1 flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded px-1.5 py-[1px] text-[9.5px] font-semibold ${badge.className}`}
                            >
                              {t(badge.labelKey)}
                            </span>
                            {isVerifying && (
                              <span className="text-[10.5px] font-medium text-zinc-300">
                                {t("source.verifying")}
                              </span>
                            )}
                          </div>
                        </div>

                        <span
                          className={`shrink-0 text-[12px] font-medium tabular-nums ${
                            durMatch ? "text-emerald-400" : "text-zinc-400"
                          }`}
                        >
                          {cand.durationMs > 0 ? formatDuration(cand.durationMs) : "—"}
                        </span>
                      </div>

                      {blockedMsg && (
                        <div className="flex items-center gap-1.5 rounded-lg bg-red-500/15 px-2.5 py-1.5 text-[11px] font-medium text-red-200">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-300" />
                          <span>
                            {blockedMsg.toLowerCase().includes("bloque")
                              ? t("source.blockedError")
                              : blockedMsg}
                          </span>
                        </div>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
