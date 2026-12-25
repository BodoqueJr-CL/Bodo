import {
  AudioLines,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Clock3,
  Disc3,
  Download,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Heart,
  Link2,
  ListMusic,
  ListPlus,
  ListStart,
  Loader2,
  MoreVertical,
  Music2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../i18n/useI18n";
import { usesYouTubePlayback } from "../services/audioEngine";
import {
  formatDuration,
  formatLocalAudioQuality,
  formatLocalAudioTooltip,
  formatPlayCount,
  formatTotalDuration,
  formatTrackCount,
  getAudioBadgeClasses,
  getTrackAudioFormat,
  isImportableUrl,
  pickLocalAudioFiles,
  pickLocalAudioFolder,
  resolveMediaSrc,
  resolveThumbnailSrc,
} from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { Playlist, Track } from "../types/music";
import { AddToPlaylistMenu } from "./AddToPlaylistMenu";
import { EqualizerBars, VerifiedBadge } from "./BrandLogo";
import { HeroBanner } from "./HeroBanner";
import { PlaylistCard } from "./PlaylistCard";
import { filterAndSortTracks, type PlaylistSortMode } from "./playlistUtils";
import { SettingsView } from "./SettingsView";

interface TrackTableProps {
  tracks: Track[];
  onPlayTrack: (track: Track, index: number) => void;
  removablePlaylistId?: string;
  onRemoveTrack?: (trackId: string) => void;
  onReorder?: (fromIndex: number, toIndex: number) => void;
}

function TrackTable({
  tracks,
  onPlayTrack,
  removablePlaylistId,
  onRemoveTrack,
  onReorder,
}: TrackTableProps) {
  const { t } = useI18n();
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const likedTracks = usePlayerStore((state) => state.likedTracks);
  const playlists = usePlayerStore((state) => state.playlists);
  const density = usePlayerStore((state) => state.settings.density);
  const toggleLikeTrack = usePlayerStore((state) => state.toggleLikeTrack);
  const addToQueue = usePlayerStore((state) => state.addToQueue);
  const playNextInQueue = usePlayerStore((state) => state.playNextInQueue);
  const downloadedTracks = usePlayerStore((state) => state.downloadedTracks);
  const addTrackToPlaylist = usePlayerStore((state) => state.addTrackToPlaylist);
  const removeTrackFromPlaylist = usePlayerStore(
    (state) => state.removeTrackFromPlaylist,
  );
  const openCreateModal = usePlayerStore((state) => state.openCreateModal);
  const openSourcePicker = usePlayerStore((state) => state.openSourcePicker);
  const downloadTrack = usePlayerStore((state) => state.downloadTrack);
  const pinnedYouTubeVersions = usePlayerStore(
    (state) => state.pinnedYouTubeVersions,
  );

  // Mobile bottom action sheet state
  const [sheetTrack, setSheetTrack] = useState<Track | null>(null);
  const [sheetPickPlaylist, setSheetPickPlaylist] = useState(false);

  // Pointer-based Drag & Drop state
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const dragFromRef = useRef<number | null>(null);
  const dragOverRef = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const listBodyRef = useRef<HTMLDivElement>(null);

  // Window virtualization for playlists (> 24 tracks) to keep DOM & decoded images lean
  const shouldVirtualize = tracks.length > 24;
  const rowHeight = density === "compact" ? 48 : 56;
  const rowGap = 2;
  const rowStride = rowHeight + rowGap;
  const overscan = 4;

  const [visibleRange, setVisibleRange] = useState<{ start: number; end: number }>(() => ({
    start: 0,
    end: Math.min(tracks.length - 1, 35),
  }));

  useEffect(() => {
    if (!shouldVirtualize) return;
    const listEl = listBodyRef.current;
    const scrollParent = containerRef.current?.closest("main");
    if (!listEl || !scrollParent) return;

    let rafId: number | null = null;
    const updateWindow = () => {
      rafId = null;
      const listRect = listEl.getBoundingClientRect();
      const parentRect = scrollParent.getBoundingClientRect();
      const offsetTop = listRect.top - parentRect.top;
      const visibleTop = Math.max(0, -offsetTop);
      const visibleBottom = Math.max(0, parentRect.height - offsetTop);
      const start = Math.max(0, Math.floor(visibleTop / rowStride) - overscan);
      const end = Math.min(
        tracks.length - 1,
        Math.ceil(visibleBottom / rowStride) + overscan,
      );
      setVisibleRange((prev) =>
        prev.start === start && prev.end === end ? prev : { start, end },
      );
    };

    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(updateWindow);
    };

    updateWindow();
    scrollParent.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      scrollParent.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
    };
  }, [shouldVirtualize, tracks.length, rowStride]);

  const startIdx = shouldVirtualize
    ? Math.max(0, Math.min(visibleRange.start, Math.max(0, tracks.length - 1)))
    : 0;
  const endIdx = shouldVirtualize
    ? Math.max(startIdx, Math.min(visibleRange.end, tracks.length - 1))
    : tracks.length - 1;
  const renderedTracks = shouldVirtualize
    ? tracks.slice(startIdx, endIdx + 1)
    : tracks;
  const padTop = shouldVirtualize ? startIdx * rowStride : 0;
  const padBottom = shouldVirtualize
    ? Math.max(0, (tracks.length - 1 - endIdx) * rowStride)
    : 0;

  useEffect(() => {
    if (dragFromIdx === null || !onReorder) return;

    const handleMove = (event: PointerEvent) => {
      const container = containerRef.current;
      if (!container) return;
      const rows = Array.from(
        container.querySelectorAll<HTMLElement>("[data-track-idx]"),
      );
      let target: number | null = null;
      for (const el of rows) {
        const rect = el.getBoundingClientRect();
        if (event.clientY >= rect.top && event.clientY <= rect.bottom) {
          target = Number(el.dataset.trackIdx);
          break;
        }
      }
      if (target !== null && target !== dragOverRef.current) {
        dragOverRef.current = target;
        setDragOverIdx(target);
      }
    };

    const handleEnd = () => {
      const from = dragFromRef.current;
      const to = dragOverRef.current;
      if (from !== null && to !== null && from !== to) {
        onReorder(from, to);
      }
      dragFromRef.current = null;
      dragOverRef.current = null;
      setDragFromIdx(null);
      setDragOverIdx(null);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", handleEnd);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
    };
  }, [dragFromIdx, onReorder]);

  const allLocal = tracks.length > 0 && tracks.every((t) => t.isLocal);
  const hasLocal = tracks.some((t) => t.isLocal);
  const hasPlays = tracks.some((t) => Boolean(t.playbackCount));
  const metricHeaderLabel = allLocal
    ? t("main.colQuality")
    : hasLocal && hasPlays
      ? t("main.colQualityPlays")
      : t("main.colPlays");

  return (
    <div ref={containerRef} className="flex flex-col gap-0.5">
      {/* Cabecera de columnas (solo tablet/desktop) */}
      <div className="mb-1 hidden sm:flex items-center gap-3 border-b border-white/[0.06] px-3 pb-2 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
        {onReorder && <span className="w-4 shrink-0" />}
        <span className="w-6 text-center">#</span>
        <span className="flex-1">{t("main.colTitle")}</span>
        <span className="hidden md:inline w-28 shrink-0 text-right">{metricHeaderLabel}</span>
        <span className="hidden sm:inline w-[216px] shrink-0" />
        <span className="flex w-11 justify-end">
          <Clock3 className="h-3.5 w-3.5" />
        </span>
      </div>

      <div
        ref={listBodyRef}
        className="flex flex-col gap-0.5"
        style={
          shouldVirtualize
            ? { paddingTop: padTop, paddingBottom: padBottom }
            : undefined
        }
      >
        {renderedTracks.map((track, offset) => {
          const idx = startIdx + offset;
          const isCurrent = currentTrack?.id === track.id;
          const isLiked = likedTracks.some((t) => t.id === track.id);
          const isDownloaded = Boolean(!track.isLocal && downloadedTracks[track.id]);
          const thumbArt = resolveThumbnailSrc(track.artworkUrl);
          const fullArt = resolveMediaSrc(track.artworkUrl);
          const canRemove = Boolean(removablePlaylistId || onRemoveTrack);
          const isDraggingThis = dragFromIdx === idx;
          const isDropTarget =
            dragOverIdx === idx && dragFromIdx !== null && dragFromIdx !== idx;
          const insertAfter = isDropTarget && dragFromIdx < idx;

          return (
            <div
              key={`${track.id}-${idx}`}
              data-track-idx={idx}
              onClick={() => onPlayTrack(track, idx)}
              style={shouldVirtualize ? { height: rowHeight } : undefined}
              className={`group relative flex cursor-pointer items-center gap-2.5 sm:gap-3 rounded-xl px-2 sm:px-3 transition-all duration-150 ${
                shouldVirtualize ? "py-0" : "track-row"
              } ${
                isCurrent ? "queue-active-row" : "hover:bg-white/[0.055] active:bg-white/[0.07]"
              } ${isDraggingThis ? "opacity-40 scale-[0.99]" : "opacity-100"}`}
            >
              {isDropTarget && !insertAfter && (
                <span className="bg-accent pointer-events-none absolute top-0 right-3 left-3 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]" />
              )}

              {onReorder && (
                <button
                  type="button"
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dragFromRef.current = idx;
                    dragOverRef.current = idx;
                    setDragFromIdx(idx);
                    setDragOverIdx(idx);
                  }}
                  title={t("main.dragReorder")}
                  className="hidden sm:flex h-6 w-4 shrink-0 cursor-grab items-center justify-center text-zinc-600 opacity-0 transition hover:text-zinc-200 group-hover:opacity-100 active:cursor-grabbing"
                >
                  <GripVertical className="h-3.5 w-3.5" />
                </button>
              )}

              <div className="hidden sm:flex w-6 shrink-0 items-center justify-center text-[12px] tabular-nums text-zinc-500">
                {isCurrent ? (
                  <EqualizerBars playing={isPlaying} />
                ) : (
                  <>
                    <span className="group-hover:hidden">{idx + 1}</span>
                    <Play className="hidden h-3.5 w-3.5 fill-white text-white group-hover:block" />
                  </>
                )}
              </div>

              <div className="relative flex h-11 w-11 sm:h-10 sm:w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.06]">
                {thumbArt ? (
                  <img
                    src={thumbArt}
                    alt={track.title}
                    width={44}
                    height={44}
                    loading="lazy"
                    decoding="async"
                    onError={(e) => {
                      if (fullArt && e.currentTarget.src !== fullArt) {
                        e.currentTarget.src = fullArt;
                      }
                    }}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Disc3 className="h-4 w-4 text-zinc-500" />
                )}
                {isCurrent && (
                  <div className="absolute inset-0 flex sm:hidden items-center justify-center bg-black/50">
                    <EqualizerBars playing={isPlaying} />
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <p
                    className={`truncate text-[13.5px] font-medium ${
                      isCurrent ? "text-accent-soft" : "text-zinc-100"
                    }`}
                  >
                    {track.title}
                  </p>
                  {track.isLocal && (
                    <span
                      title={formatLocalAudioTooltip(track)}
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold tracking-wide uppercase ${getAudioBadgeClasses(track)}`}
                    >
                      {getTrackAudioFormat(track) ?? "Local"}
                    </span>
                  )}
                  {!track.isLocal && track.sourcePlatform === "spotify" && (
                    <span className="hidden sm:inline shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold tracking-wide text-emerald-300 uppercase">
                      Spotify
                    </span>
                  )}
                  {!track.isLocal && track.sourcePlatform === "youtube" && (
                    <span className="hidden sm:inline shrink-0 rounded bg-red-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold tracking-wide text-red-300 uppercase">
                      YT
                    </span>
                  )}
                  {isDownloaded && (
                    <span
                      title={t("main.downloadedOffline")}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold tracking-wide text-emerald-300"
                    >
                      <CheckCircle2 className="h-2.5 w-2.5" />
                      <span className="hidden sm:inline">{t("main.downloadedBadge")}</span>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-[12px] text-zinc-400">{track.artist}</p>
                  {track.artistVerified && <VerifiedBadge className="h-3 w-3 shrink-0" />}
                </div>
              </div>

              <span
                title={track.isLocal ? formatLocalAudioTooltip(track) : undefined}
                className="hidden md:inline w-28 shrink-0 truncate text-right text-[11.5px] tabular-nums text-zinc-400"
              >
                {track.isLocal
                  ? formatLocalAudioQuality(track) || "Original"
                  : track.playbackCount
                    ? formatPlayCount(track.playbackCount).replace(" reproducciones", "")
                    : "—"}
              </span>

              {/* Acciones desktop (hover) */}
              <div className="hidden sm:flex shrink-0 sm:w-[216px] items-center justify-end gap-0.5">
                {usesYouTubePlayback(track) && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openSourcePicker(track);
                    }}
                    title={
                      pinnedYouTubeVersions[track.id]
                        ? t("player.versionSaved")
                        : t("main.chooseYoutubeVersion")
                    }
                    aria-label={t("main.chooseYoutubeVersion")}
                    className={`rounded-full p-1.5 transition hover:text-white ${
                      pinnedYouTubeVersions[track.id]
                        ? "text-emerald-400"
                        : "text-zinc-500 opacity-0 group-hover:opacity-100"
                    }`}
                  >
                    <AudioLines className="h-4 w-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleLikeTrack(track);
                  }}
                  title={isLiked ? t("player.likeRemove") : t("player.likeAdd")}
                  className={`rounded-full p-1.5 transition active:scale-90 ${
                    isLiked
                      ? "text-accent"
                      : "text-zinc-500 opacity-0 hover:text-white group-hover:opacity-100"
                  }`}
                >
                  <Heart className="h-4 w-4" fill={isLiked ? "currentColor" : "none"} />
                </button>

                <AddToPlaylistMenu track={track} />

                {!track.isLocal && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void downloadTrack(track);
                    }}
                    title={isDownloaded ? t("main.downloadedOffline") : t("main.download")}
                    aria-label={isDownloaded ? t("main.downloadedOffline") : t("main.download")}
                    className={`rounded-full p-1.5 transition hover:text-white ${
                      isDownloaded
                        ? "text-emerald-400"
                        : "text-zinc-500 opacity-0 group-hover:opacity-100"
                    }`}
                  >
                    {isDownloaded ? (
                      <CheckCircle2 className="h-4 w-4" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    playNextInQueue(track);
                  }}
                  title={t("main.playNext")}
                  aria-label={t("main.playNext")}
                  className="rounded-full p-1.5 text-zinc-500 opacity-0 transition hover:text-white group-hover:opacity-100"
                >
                  <ListStart className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    addToQueue(track);
                  }}
                  title={t("main.addToQueue")}
                  className="rounded-full p-1.5 text-zinc-500 opacity-0 transition hover:text-white group-hover:opacity-100"
                >
                  <ListPlus className="h-4 w-4" />
                </button>

                {canRemove && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (onRemoveTrack) {
                        onRemoveTrack(track.id);
                      } else if (removablePlaylistId) {
                        removeTrackFromPlaylist(removablePlaylistId, track.id);
                      }
                    }}
                    title={t("main.remove")}
                    className="rounded-full p-1.5 text-zinc-500 opacity-0 transition hover:text-red-400 group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <span className="shrink-0 text-right text-[11px] sm:text-[12px] sm:w-11 tabular-nums text-zinc-500 sm:text-zinc-400">
                {formatDuration(track.durationMs)}
              </span>

              {/* Acciones táctiles en móvil (sin depender de hover) */}
              <div className="flex sm:hidden shrink-0 items-center">
                {isLiked && (
                  <Heart
                    className="text-accent mr-0.5 h-3.5 w-3.5 shrink-0"
                    fill="currentColor"
                  />
                )}
                <button
                  type="button"
                  aria-label={t("main.trackOptions")}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSheetPickPlaylist(false);
                    setSheetTrack(track);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 transition active:bg-white/10 active:text-white"
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
              </div>

              {isDropTarget && insertAfter && (
                <span className="bg-accent pointer-events-none absolute right-3 bottom-0 left-3 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]" />
              )}
            </div>
          );
        })}
      </div>

      {/* Hoja de acciones táctil para móvil (portal a document.body para evitar stacking contexts y overflow) */}
      {sheetTrack && typeof document !== "undefined" && (() => {
        const sheetLiked = likedTracks.some((t) => t.id === sheetTrack.id);
        const sheetArt = resolveThumbnailSrc(sheetTrack.artworkUrl);
        const sheetPinned = Boolean(pinnedYouTubeVersions[sheetTrack.id]);
        const sheetCanRemove = Boolean(removablePlaylistId || onRemoveTrack);
        const closeSheet = () => {
          setSheetTrack(null);
          setSheetPickPlaylist(false);
        };

        return createPortal(
          <div
            data-bodo-track-sheet="open"
            className="animate-backdrop-fade fixed inset-0 z-[120] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:hidden"
            onClick={closeSheet}
          >
            <div
              className="bodo-modal animate-overlay-up max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border-t border-white/[0.12] px-4 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-3.5 h-1 w-10 rounded-full bg-white/20" />

              <div className="flex items-center gap-3 border-b border-white/[0.07] pb-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-zinc-800 ring-1 ring-white/10">
                  {sheetArt ? (
                    <img
                      src={sheetArt}
                      alt={sheetTrack.title}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Disc3 className="h-5 w-5 text-zinc-500" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-bold text-white">
                    {sheetTrack.title}
                  </p>
                  <p className="truncate text-[12px] text-zinc-400">
                    {sheetTrack.artist} · {formatDuration(sheetTrack.durationMs)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeSheet}
                  aria-label={t("common.close")}
                  className="rounded-full p-1.5 text-zinc-400 active:bg-white/10 active:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {sheetPickPlaylist ? (
                <div className="mt-3 flex flex-col gap-1">
                  <div className="mb-1 flex items-center justify-between px-1">
                    <span className="text-[11px] font-bold tracking-wider text-zinc-400 uppercase">
                      {t("menu.addToPlaylist")}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSheetPickPlaylist(false)}
                      className="text-[12px] font-semibold text-zinc-300"
                    >
                      {t("common.back")}
                    </button>
                  </div>
                  <div className="max-h-52 overflow-y-auto">
                    {playlists.map((pl) => {
                      const alreadyIn = pl.tracks.some((t) => t.id === sheetTrack.id);
                      return (
                        <button
                          key={pl.id}
                          type="button"
                          onClick={() => {
                            if (alreadyIn) {
                              removeTrackFromPlaylist(pl.id, sheetTrack.id);
                            } else {
                              addTrackToPlaylist(pl.id, sheetTrack);
                            }
                            closeSheet();
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-3 text-left text-[13.5px] font-medium text-zinc-100 active:bg-white/10"
                        >
                          <span className="truncate">{pl.name}</span>
                          {alreadyIn && (
                            <Check className="text-accent h-4 w-4 shrink-0" strokeWidth={3} />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      closeSheet();
                      openCreateModal("menu");
                    }}
                    className="text-accent-soft mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[13.5px] font-semibold active:bg-white/10"
                  >
                    <FolderPlus className="h-4 w-4" />
                    {t("nav.newPlaylist")}
                  </button>
                </div>
              ) : (
                <div className="mt-2 flex flex-col gap-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      toggleLikeTrack(sheetTrack);
                      closeSheet();
                    }}
                    className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
                  >
                    <Heart
                      className={`h-4.5 w-4.5 ${sheetLiked ? "text-accent" : "text-zinc-400"}`}
                      fill={sheetLiked ? "currentColor" : "none"}
                    />
                    <span>{sheetLiked ? t("player.likeRemove") : t("player.likeAdd")}</span>
                  </button>

                  {usesYouTubePlayback(sheetTrack) && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = sheetTrack;
                        closeSheet();
                        openSourcePicker(target);
                      }}
                      className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
                    >
                      <AudioLines
                        className={`h-4.5 w-4.5 ${sheetPinned ? "text-emerald-400" : "text-zinc-400"}`}
                      />
                      <span>
                        {sheetPinned
                          ? t("main.changeSavedVersion")
                          : t("main.chooseYoutubeVersion")}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      playNextInQueue(sheetTrack);
                      closeSheet();
                    }}
                    className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
                  >
                    <ListStart className="h-4.5 w-4.5 text-zinc-400" />
                    <span>{t("main.playNext")}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      addToQueue(sheetTrack);
                      closeSheet();
                    }}
                    className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
                  >
                    <ListPlus className="h-4.5 w-4.5 text-zinc-400" />
                    <span>{t("main.addToQueue")}</span>
                  </button>

                  {!sheetTrack.isLocal && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = sheetTrack;
                        closeSheet();
                        void downloadTrack(target);
                      }}
                      className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
                    >
                      <Download className="h-4.5 w-4.5 text-zinc-400" />
                      <span>{t("main.download")}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setSheetPickPlaylist(true)}
                    className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
                  >
                    <Plus className="h-4.5 w-4.5 text-zinc-400" />
                    <span>{t("menu.addToPlaylist")}</span>
                  </button>

                  {sheetCanRemove && (
                    <button
                      type="button"
                      onClick={() => {
                        if (onRemoveTrack) {
                          onRemoveTrack(sheetTrack.id);
                        } else if (removablePlaylistId) {
                          removeTrackFromPlaylist(removablePlaylistId, sheetTrack.id);
                        }
                        closeSheet();
                      }}
                      className="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-red-300 active:bg-red-500/15"
                    >
                      <Trash2 className="h-4.5 w-4.5" />
                      <span>{t("main.removeFromList")}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>,
          document.body,
        );
      })()}
    </div>
  );
}

function HomeSkeletonSection({ title }: { title: string }) {
  return (
    <section>
      <div className="mb-3.5 flex items-center justify-between">
        <h2 className="text-[19px] font-bold tracking-tight text-white">{title}</h2>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-2">
            <div className="skeleton-shimmer aspect-square w-full rounded-xl" />
            <div className="skeleton-shimmer h-3.5 w-3/4 rounded" />
            <div className="skeleton-shimmer h-3 w-1/2 rounded" />
          </div>
        ))}
      </div>
    </section>
  );
}

function PlaylistDetailView({ playlist }: { playlist: Playlist }) {
  const { t } = useI18n();
  const [filterText, setFilterText] = useState("");
  const [sortMode, setSortMode] = useState<PlaylistSortMode>("original");
  const [onlyDownloaded, setOnlyDownloaded] = useState(false);
  const downloadedTracks = usePlayerStore((state) => state.downloadedTracks);
  const isSyncingPlaylistId = usePlayerStore((state) => state.isSyncingPlaylistId);
  const downloadPlaylist = usePlayerStore((state) => state.downloadPlaylist);
  const downloadProgress = usePlayerStore((state) => state.downloadProgress);
  const isImportingLocal = usePlayerStore((state) => state.isImportingLocal);
  const isLoadingRemotePlaylist = usePlayerStore(
    (state) => state.isLoadingRemotePlaylist,
  );
  const ambientGlow = usePlayerStore((state) => state.settings.ambientGlow);
  const playPlaylist = usePlayerStore((state) => state.playPlaylist);
  const syncPlaylist = usePlayerStore((state) => state.syncPlaylist);
  const deletePlaylist = usePlayerStore((state) => state.deletePlaylist);
  const setActiveView = usePlayerStore((state) => state.setActiveView);
  const importLocalFilesToLibrary = usePlayerStore(
    (state) => state.importLocalFilesToLibrary,
  );
  const reorderPlaylistTracks = usePlayerStore(
    (state) => state.reorderPlaylistTracks,
  );
  const saveRemotePreviewToLibrary = usePlayerStore(
    (state) => state.saveRemotePreviewToLibrary,
  );

  const isSyncing = isSyncingPlaylistId === playlist.id;
  const totalMs = playlist.tracks.reduce((sum, t) => sum + (t.durationMs || 0), 0);
  const isFiltered =
    filterText.trim().length > 0 || sortMode !== "original" || onlyDownloaded;
  const downloadedCount = playlist.tracks.filter(
    (tr) => !tr.isLocal && Boolean(downloadedTracks[tr.id]),
  ).length;
  const coverArt = resolveMediaSrc(playlist.artworkUrl);
  const coverGlowArt = resolveThumbnailSrc(playlist.artworkUrl) ?? coverArt;

  const filteredTracks = filterAndSortTracks(playlist.tracks, {
    query: filterText,
    sortMode,
    onlyDownloaded,
    downloadedIds: downloadedTracks,
  });

  const handleAddLocalToPlaylist = async () => {
    const paths = await pickLocalAudioFiles();
    if (paths.length > 0) {
      await importLocalFilesToLibrary(paths, playlist.id);
    }
  };

  return (
    <div className="flex flex-col gap-6 pb-8">
      {/* Cabecera de playlist */}
      <div className="bodo-surface-card relative flex flex-col sm:flex-row items-center sm:items-end text-center sm:text-left gap-4 sm:gap-6 overflow-hidden rounded-2xl p-4 sm:p-6 ring-1 ring-white/[0.06]">
        {ambientGlow && coverGlowArt && (
          <div
            className="pointer-events-none absolute -inset-6 scale-110 bg-cover bg-center opacity-28 blur-3xl transition-opacity duration-500"
            style={{ backgroundImage: `url("${coverGlowArt}")` }}
          />
        )}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "linear-gradient(to top, color-mix(in srgb, var(--bodo-surface) 82%, transparent), color-mix(in srgb, var(--bodo-surface) 38%, transparent) 55%, transparent)",
          }}
        />

        <div className="relative z-10 flex h-36 w-36 sm:h-44 sm:w-44 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-zinc-800/80 shadow-2xl ring-1 ring-white/10">
          {coverArt ? (
            <img
              src={coverArt}
              alt={playlist.name}
              className="h-full w-full object-cover"
            />
          ) : (
            <ListMusic className="h-14 w-14 text-zinc-600" />
          )}
        </div>

        <div className="relative z-10 flex min-w-0 w-full flex-1 flex-col items-center sm:items-start gap-2">
          <span className="text-accent-soft text-[11px] font-bold tracking-[0.14em] uppercase">
            {playlist.isRemotePreview
              ? t("main.playlistSoundCloud")
              : playlist.sourcePlatform === "spotify"
                ? t("main.playlistSpotify")
                : playlist.sourcePlatform === "youtube"
                  ? t("main.playlistYouTube")
                  : playlist.isImported
                    ? t("main.playlistSoundCloud")
                    : t("main.playlistLocal")}
          </span>
          <h1 className="text-[22px] sm:text-4xl font-extrabold leading-tight tracking-tight text-white">
            {playlist.name}
          </h1>
          {playlist.description && (
            <p className="line-clamp-2 max-w-2xl text-[12.5px] sm:text-[13px] text-zinc-200/80">
              {playlist.description}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-[12px] sm:text-[12.5px] text-zinc-200">
            <span className="inline-flex items-center gap-1 font-semibold text-white">
              {playlist.creator || "SoundCloud"}
              {playlist.creatorVerified && <VerifiedBadge className="h-3.5 w-3.5" />}
            </span>
            <span className="text-zinc-400">·</span>
            <span>{formatTrackCount(playlist.tracks.length)}</span>
            {totalMs > 0 && (
              <>
                <span className="text-zinc-400">·</span>
                <span className="text-zinc-300">{formatTotalDuration(totalMs)}</span>
              </>
            )}
            {(() => {
              const fmts = Array.from(
                new Set(
                  playlist.tracks
                    .filter((t) => t.isLocal)
                    .map((t) => getTrackAudioFormat(t))
                    .filter((f): f is string => Boolean(f)),
                ),
              ).slice(0, 3);
              if (fmts.length === 0) return null;
              return (
                <>
                  <span className="text-zinc-400">·</span>
                  <span className="rounded-md bg-white/[0.08] px-2 py-0.5 text-[10.5px] font-semibold tracking-wide text-zinc-200 uppercase">
                    {fmts.join(" · ")}
                  </span>
                </>
              );
            })()}
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-center sm:justify-start gap-2">
            <button
              type="button"
              disabled={playlist.tracks.length === 0}
              onClick={() => playPlaylist(playlist, 0, false)}
              className="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2 text-[13px] font-bold text-white transition-all hover:scale-[1.03] active:scale-[0.97] disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-zinc-500 disabled:shadow-none disabled:hover:scale-100"
            >
              <Play className="h-4 w-4 fill-current" />
              {t("player.play")}
            </button>

            <button
              type="button"
              disabled={playlist.tracks.length === 0}
              onClick={() => playPlaylist(playlist, undefined, true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.1] px-4 py-2 text-[12.5px] font-semibold text-white backdrop-blur transition hover:bg-white/[0.16] active:scale-[0.97] disabled:cursor-not-allowed disabled:bg-white/[0.05] disabled:text-zinc-500"
            >
              <Shuffle className="h-3.5 w-3.5" />
              {t("player.shuffle")}
            </button>

            {playlist.isRemotePreview ? (
              <button
                type="button"
                disabled={playlist.tracks.length === 0}
                onClick={saveRemotePreviewToLibrary}
                className="accent-soft-bg accent-border text-accent-soft inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[12.5px] font-semibold transition hover:text-white disabled:opacity-50"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                {t("main.saveToLibrary")}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={isImportingLocal}
                  onClick={() => void handleAddLocalToPlaylist()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.1] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 backdrop-blur transition hover:bg-white/[0.16] disabled:opacity-60"
                >
                  {isImportingLocal ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FolderPlus className="h-3.5 w-3.5" />
                  )}
                  {t("main.localMusic")}
                </button>

                {playlist.tracks.some((tr) => !tr.isLocal) && (
                  <div className="inline-flex items-center overflow-hidden rounded-full bg-white/[0.1] backdrop-blur">
                    <button
                      type="button"
                      disabled={Boolean(downloadProgress?.active)}
                      onClick={() => void downloadPlaylist(playlist, false)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.08] disabled:opacity-60"
                    >
                      {downloadProgress?.active ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      {t("main.download")}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(downloadProgress?.active)}
                      onClick={() => void downloadPlaylist(playlist, true)}
                      title={t("downloads.chooseFolder")}
                      aria-label={t("downloads.chooseFolder")}
                      className="border-l border-white/[0.1] px-2.5 py-2 text-zinc-200 transition hover:bg-white/[0.08] disabled:opacity-60"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {(playlist.sourceUrl || playlist.localFolderPath) && (
                  <button
                    type="button"
                    disabled={isSyncing}
                    title={playlist.localFolderPath ?? undefined}
                    onClick={() => void syncPlaylist(playlist.id)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.1] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 backdrop-blur transition hover:bg-white/[0.16] disabled:opacity-60"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`}
                    />
                    {isSyncing ? t("main.syncing") : t("main.sync")}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => deletePlaylist(playlist.id)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-2 text-[12.5px] font-medium text-zinc-300 backdrop-blur transition hover:bg-red-500/20 hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("main.delete")}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Aviso si una playlist de Spotify quedó guardada con el antiguo límite de 100 canciones */}
      {playlist.sourcePlatform === "spotify" && playlist.truncatedAtLimit && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-[12.5px] text-emerald-100">
          <span>{t("main.spotifyLimitNotice")}</span>
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => void syncPlaylist(playlist.id)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-500 px-3.5 py-1.5 text-[12px] font-bold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
            {isSyncing ? t("main.syncing") : t("main.syncAllNow")}
          </button>
        </div>
      )}

      {/* Filtro, ordenamiento y pista sobre reordenar */}
      {playlist.tracks.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder={t("main.filterPlaylist")}
                className="bodo-input h-9 w-full rounded-full pr-8 pl-9 text-[12.5px] text-zinc-100 placeholder-zinc-500 ring-1 ring-white/[0.06] outline-none transition focus:ring-[var(--sc-accent)]/50"
              />
              {filterText && (
                <button
                  type="button"
                  onClick={() => setFilterText("")}
                  aria-label={t("main.filterClear")}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-zinc-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as PlaylistSortMode)}
              aria-label={t("main.sortLabel")}
              className="bodo-input h-9 rounded-full px-3 text-[12px] font-medium text-zinc-200 ring-1 ring-white/[0.06] outline-none transition focus:ring-[var(--sc-accent)]/50"
            >
              <option value="original" className="bg-zinc-900 text-zinc-100">
                {t("main.sortOriginal")}
              </option>
              <option value="title" className="bg-zinc-900 text-zinc-100">
                {t("main.sortTitle")}
              </option>
              <option value="artist" className="bg-zinc-900 text-zinc-100">
                {t("main.sortArtist")}
              </option>
              <option value="duration" className="bg-zinc-900 text-zinc-100">
                {t("main.sortDuration")}
              </option>
              <option value="plays" className="bg-zinc-900 text-zinc-100">
                {t("main.sortPlays")}
              </option>
            </select>

            {downloadedCount > 0 && (
              <button
                type="button"
                onClick={() => setOnlyDownloaded((v) => !v)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold ring-1 transition ${
                  onlyDownloaded
                    ? "bg-emerald-500/20 text-emerald-200 ring-emerald-500/40"
                    : "bg-white/[0.05] text-zinc-300 ring-white/[0.06] hover:bg-white/[0.1]"
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  {t("main.onlyDownloaded")} ({downloadedCount})
                </span>
              </button>
            )}
          </div>

          {!playlist.isRemotePreview && !isFiltered && playlist.tracks.length > 1 && (
            <span className="hidden lg:inline text-[11.5px] text-zinc-500">
              {t("main.dragHint")}
            </span>
          )}
        </div>
      )}

      {/* Lista de pistas */}
      {isLoadingRemotePlaylist && playlist.tracks.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-zinc-400">
          <Loader2 className="text-accent h-7 w-7 animate-spin" />
          <p className="text-[13px]">{t("main.loadingSoundCloud")}</p>
        </div>
      ) : filteredTracks.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] px-6 py-16 text-center">
          <ListMusic className="mb-3 h-9 w-9 text-zinc-600" />
          <p className="text-[14px] font-semibold text-zinc-200">
            {isFiltered
              ? t("main.noFilterMatches")
              : t("main.emptyPlaylist")}
          </p>
          {!isFiltered && !playlist.isRemotePreview && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleAddLocalToPlaylist()}
                className="bg-accent accent-shadow inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-bold text-white transition active:scale-95"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                {t("main.addLocalMusic")}
              </button>
              <button
                type="button"
                onClick={() => {
                  const input = document.querySelector<HTMLInputElement>(
                    '[data-global-search="true"]',
                  );
                  if (input) {
                    input.focus();
                  } else {
                    setActiveView("search");
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.14]"
              >
                <Search className="h-3.5 w-3.5" />
                {t("main.searchSongs")}
              </button>
            </div>
          )}
        </div>
      ) : (
        <TrackTable
          tracks={filteredTracks}
          removablePlaylistId={playlist.isRemotePreview ? undefined : playlist.id}
          onReorder={
            !playlist.isRemotePreview && !isFiltered
              ? (from, to) => reorderPlaylistTracks(playlist.id, from, to)
              : undefined
          }
          onPlayTrack={(track) => {
            const realIndex = playlist.tracks.findIndex((t) => t.id === track.id);
            playPlaylist(playlist, realIndex >= 0 ? realIndex : 0, false);
          }}
        />
      )}
    </div>
  );
}

export function MainView() {
  const { t } = useI18n();
  const [localFilter, setLocalFilter] = useState("");

  const activeView = usePlayerStore((state) => state.activeView);
  const libraryTab = usePlayerStore((state) => state.libraryTab);
  const selectedPlaylistId = usePlayerStore((state) => state.selectedPlaylistId);
  const remotePreviewPlaylist = usePlayerStore(
    (state) => state.remotePreviewPlaylist,
  );
  const homeSections = usePlayerStore((state) => state.homeSections);
  const isLoadingHome = usePlayerStore((state) => state.isLoadingHome);
  const homeError = usePlayerStore((state) => state.homeError);
  const searchQuery = usePlayerStore((state) => state.searchQuery);
  const searchResults = usePlayerStore((state) => state.searchResults);
  const isSearching = usePlayerStore((state) => state.isSearching);
  const searchError = usePlayerStore((state) => state.searchError);
  const playlists = usePlayerStore((state) => state.playlists);
  const localTracks = usePlayerStore((state) => state.localTracks);
  const likedTracks = usePlayerStore((state) => state.likedTracks);
  const isImportingLocal = usePlayerStore((state) => state.isImportingLocal);

  const loadHomeFeed = usePlayerStore((state) => state.loadHomeFeed);
  const setLibraryTab = usePlayerStore((state) => state.setLibraryTab);
  const openPlaylist = usePlayerStore((state) => state.openPlaylist);
  const openRemotePlaylistCard = usePlayerStore(
    (state) => state.openRemotePlaylistCard,
  );
  const playRemotePlaylistCard = usePlayerStore(
    (state) => state.playRemotePlaylistCard,
  );
  const playTrack = usePlayerStore((state) => state.playTrack);
  const playPlaylist = usePlayerStore((state) => state.playPlaylist);
  const importFromUrl = usePlayerStore((state) => state.importFromUrl);
  const importLocalFilesToLibrary = usePlayerStore(
    (state) => state.importLocalFilesToLibrary,
  );
  const removeLocalTrack = usePlayerStore((state) => state.removeLocalTrack);
  const openCreateModal = usePlayerStore((state) => state.openCreateModal);

  const selectedPlaylist =
    playlists.find((p) => p.id === selectedPlaylistId) ??
    (remotePreviewPlaylist?.id === selectedPlaylistId
      ? remotePreviewPlaylist
      : null);

  const filteredLocalTracks = localFilter.trim()
    ? localTracks.filter(
        (t) =>
          t.title.toLowerCase().includes(localFilter.toLowerCase()) ||
          t.artist.toLowerCase().includes(localFilter.toLowerCase()),
      )
    : localTracks;

  const handleImportLocalFiles = async () => {
    const paths = await pickLocalAudioFiles();
    if (paths.length > 0) {
      await importLocalFilesToLibrary(paths);
    }
  };

  const handleImportLocalFolder = async () => {
    const paths = await pickLocalAudioFolder();
    if (paths.length > 0) {
      await importLocalFilesToLibrary(paths);
    }
  };

  const viewKey = `${activeView}-${selectedPlaylistId ?? "root"}`;

  return (
    <main
      data-liquid-panel="main"
      className="bodo-main flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-3.5 py-3.5 md:px-6 md:py-5"
    >
      <div key={viewKey} className="animate-view-enter flex flex-col">
        {/* VISTA INICIO */}
        {activeView === "home" && (
          <div className="flex flex-col gap-7 pb-8">
            <HeroBanner />

            {homeError && !isLoadingHome && (
              <div className="flex items-center justify-between gap-4 rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
                <span>{homeError}</span>
                <button
                  type="button"
                  onClick={() => void loadHomeFeed(true)}
                  className="shrink-0 rounded-full bg-red-500/20 px-3.5 py-1 text-[12px] font-semibold text-white hover:bg-red-500/30"
                >
                  {t("main.retry")}
                </button>
              </div>
            )}

            <div id="home-recommendations" className="flex flex-col gap-8">
              {isLoadingHome ? (
                <>
                  <HomeSkeletonSection title={t("main.recommended")} />
                  <HomeSkeletonSection title={t("main.moreLikeThis")} />
                </>
              ) : (
                homeSections.slice(0, 4).map((section) => (
                  <section key={section.id}>
                    <div className="mb-3 sm:mb-4 flex items-center justify-between">
                      <h2 className="text-[17px] sm:text-[19px] font-bold tracking-tight text-white">
                        {section.title}
                      </h2>
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                      {section.items.slice(0, 5).map((card, idx) => (
                        <PlaylistCard
                          key={card.id}
                          card={card}
                          index={idx}
                          onOpen={(c) => void openRemotePlaylistCard(c)}
                          onPlay={(c) => void playRemotePlaylistCard(c)}
                        />
                      ))}
                    </div>
                  </section>
                ))
              )}
            </div>
          </div>
        )}

        {/* VISTA BUSCAR */}
        {activeView === "search" && (
          <div className="flex flex-col gap-6 pb-8">
            <div className="flex items-center justify-between">
              <h1 className="text-2xl font-bold tracking-tight text-white">
                {searchQuery.trim()
                  ? t("main.searchResultsFor", { query: searchQuery.trim() })
                  : t("nav.search")}
              </h1>
            </div>

            {isImportableUrl(searchQuery) && (
              <div className="accent-soft-bg accent-border flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-white">
                    {t("main.detectedLink")}
                  </p>
                  <p className="truncate text-[12px] text-zinc-300">{searchQuery}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void importFromUrl(searchQuery)}
                  className="bg-accent shrink-0 rounded-full px-4 py-1.5 text-[12.5px] font-bold text-white"
                >
                  {t("main.importNow")}
                </button>
              </div>
            )}

            {isSearching && (
              <div className="flex flex-col items-center justify-center gap-3 py-16 text-zinc-400">
                <Loader2 className="text-accent h-7 w-7 animate-spin" />
                <p className="text-[13px]">{t("main.searchingSoundCloud")}</p>
              </div>
            )}

            {searchError && !isSearching && (
              <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
                {searchError}
              </div>
            )}

            {!isSearching && !searchResults && !searchError && (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] py-16 text-center">
                <Search className="mb-3 h-9 w-9 text-zinc-600" />
                <p className="text-[14px] font-semibold text-zinc-200">
                  {t("main.searchEmptyTitle")}
                </p>
                <p className="mt-1 max-w-sm text-[12.5px] text-zinc-500">
                  {t("main.searchEmptyBody")}
                </p>
              </div>
            )}

            {!isSearching && searchResults && (
              <>
                {searchResults.playlists.length > 0 && (
                  <section>
                    <h2 className="mb-3 sm:mb-4 text-[17px] font-bold text-white">
                      {t("common.playlists")}
                    </h2>
                    <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                      {searchResults.playlists.slice(0, 5).map((card, idx) => (
                        <PlaylistCard
                          key={card.id}
                          card={card}
                          index={idx}
                          onOpen={(c) => void openRemotePlaylistCard(c)}
                          onPlay={(c) => void playRemotePlaylistCard(c)}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {searchResults.tracks.length > 0 && (
                  <section>
                    <h2 className="mb-3 text-[17px] font-bold text-white">
                      {t("main.songs")}
                    </h2>
                    <TrackTable
                      tracks={searchResults.tracks}
                      onPlayTrack={(track) => playTrack(track, searchResults.tracks)}
                    />
                  </section>
                )}

                {searchResults.tracks.length === 0 &&
                  searchResults.playlists.length === 0 && (
                    <p className="py-12 text-center text-[13.5px] text-zinc-400">
                      {t("main.noSearchResults", { query: searchQuery })}
                    </p>
                  )}
              </>
            )}
          </div>
        )}

        {/* VISTA TU BIBLIOTECA */}
        {activeView === "library" && (
          <div className="flex flex-col gap-6 pb-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-white">
                  {t("nav.library")}
                </h1>
                <p className="mt-0.5 text-[13px] text-zinc-400">
                  {t("main.librarySubtitle")}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {libraryTab === "playlists"
                  ? playlists.length > 0 && (
                      <button
                        type="button"
                        onClick={() => openCreateModal("menu")}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.14]"
                      >
                        <Plus className="h-4 w-4" />
                        {t("nav.newPlaylist")}
                      </button>
                    )
                  : localTracks.length > 0 && (
                      <>
                        <button
                          type="button"
                          disabled={isImportingLocal}
                          onClick={() => void handleImportLocalFolder()}
                          className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.14] disabled:opacity-50"
                        >
                          <FolderOpen className="h-4 w-4" />
                          {t("main.folder")}
                        </button>
                        <button
                          type="button"
                          disabled={isImportingLocal}
                          onClick={() => void handleImportLocalFiles()}
                          className="bg-accent accent-shadow inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-bold text-white transition active:scale-[0.97] disabled:opacity-50"
                        >
                          {isImportingLocal ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <FolderPlus className="h-4 w-4" />
                          )}
                          {t("main.files")}
                        </button>
                      </>
                    )}
              </div>
            </div>

            {/* Tabs de biblioteca */}
            <div className="flex w-fit items-center gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
              <button
                type="button"
                onClick={() => setLibraryTab("playlists")}
                className={`rounded-full px-4 py-1.5 text-[12.5px] font-semibold transition-all ${
                  libraryTab === "playlists"
                    ? "bg-accent text-white shadow"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                {t("common.playlists")} ({playlists.length})
              </button>
              <button
                type="button"
                onClick={() => setLibraryTab("local")}
                className={`rounded-full px-4 py-1.5 text-[12.5px] font-semibold transition-all ${
                  libraryTab === "local"
                    ? "bg-accent text-white shadow"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                {t("main.localMusic")} ({localTracks.length})
              </button>
            </div>

            {libraryTab === "playlists" ? (
              playlists.length === 0 ? (
                <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] px-6 py-20 text-center">
                  <div className="accent-soft-bg text-accent-soft mb-4 flex h-14 w-14 items-center justify-center rounded-2xl">
                    <Link2 className="h-7 w-7" />
                  </div>
                  <h2 className="text-[16px] font-bold text-white">
                    {t("main.firstPlaylistTitle")}
                  </h2>
                  <p className="mt-1.5 max-w-md text-[13px] text-zinc-400">
                    {t("main.firstPlaylistBody")}
                  </p>
                  <div className="mt-5">
                    <button
                      type="button"
                      onClick={() => openCreateModal("menu")}
                      className="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-bold text-white transition active:scale-[0.97]"
                    >
                      <Plus className="h-4 w-4" />
                      {t("nav.newPlaylist")}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                  {playlists.map((pl, idx) => {
                    const art = resolveMediaSrc(pl.artworkUrl);
                    return (
                      <article
                        key={pl.id}
                        onClick={() => openPlaylist(pl.id)}
                        style={{ "--stagger": Math.min(idx, 8) } as React.CSSProperties}
                        className="bodo-playlist-card animate-card-enter group m-0 sm:-m-2.5 flex cursor-pointer flex-col rounded-2xl p-1.5 sm:p-2.5 transition-all duration-200 hover:-translate-y-1 hover:bg-white/[0.045]"
                      >
                        <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-white/[0.06] ring-1 ring-white/[0.06] group-hover:shadow-xl group-hover:shadow-black/45">
                          {art ? (
                            <img
                              src={art}
                              alt={pl.name}
                              loading="lazy"
                              decoding="async"
                              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-900 text-zinc-600">
                              <ListMusic className="h-10 w-10" />
                            </div>
                          )}
                          <button
                            type="button"
                            aria-label={t("menu.playItem", { title: pl.name })}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (pl.tracks.length > 0) {
                                playPlaylist(pl, 0, false);
                              } else {
                                openPlaylist(pl.id);
                              }
                            }}
                            className="bg-accent accent-shadow absolute right-2 bottom-2 sm:right-2.5 sm:bottom-2.5 flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full text-white opacity-95 sm:opacity-0 sm:translate-y-2.5 sm:scale-90 transition-all duration-300 active:scale-95 sm:group-hover:translate-y-0 sm:group-hover:scale-100 sm:group-hover:opacity-100"
                          >
                            <Play className="h-4 w-4 sm:h-4.5 sm:w-4.5 translate-x-0.5 fill-current" />
                          </button>
                        </div>
                        <div className="mt-2.5 min-w-0 px-0.5">
                          <h3 className="truncate text-[13.5px] font-semibold text-zinc-100 group-hover:text-white">
                            {pl.name}
                          </h3>
                          <p className="mt-0.5 truncate text-[12px] text-zinc-400">
                            {pl.sourcePlatform === "spotify"
                              ? pl.creator
                                ? `Spotify · ${pl.creator}`
                                : "Spotify"
                              : pl.sourcePlatform === "youtube"
                                ? pl.creator
                                  ? `YouTube · ${pl.creator}`
                                  : "YouTube"
                                : pl.isImported
                                  ? pl.creator
                                    ? `SoundCloud · ${pl.creator}`
                                    : "SoundCloud"
                                  : "Local"}
                          </p>
                          <p className="mt-0.5 text-[11px] text-zinc-500">
                            {formatTrackCount(pl.tracks.length)}
                          </p>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )
            ) : localTracks.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] px-6 py-20 text-center">
                <div className="accent-soft-bg text-accent-soft mb-4 flex h-14 w-14 items-center justify-center rounded-2xl">
                  <Music2 className="h-7 w-7" />
                </div>
                <h2 className="text-[16px] font-bold text-white">
                  {t("main.addPcMusicTitle")}
                </h2>
                <p className="mt-1.5 max-w-md text-[13px] text-zinc-400">
                  {t("main.addPcMusicBody")}
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleImportLocalFiles()}
                    className="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-bold text-white transition active:scale-[0.97]"
                  >
                    <FolderPlus className="h-4 w-4" />
                    {t("main.selectFiles")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleImportLocalFolder()}
                    className="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-5 py-2.5 text-[13px] font-semibold text-white transition hover:bg-white/[0.14]"
                  >
                    <FolderOpen className="h-4 w-4" />
                    {t("main.selectFolder")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="relative w-full max-w-xs">
                    <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                    <input
                      type="text"
                      value={localFilter}
                      onChange={(e) => setLocalFilter(e.target.value)}
                      placeholder={t("main.searchLocalPlaceholder")}
                      className="bodo-input h-9 w-full rounded-full pr-3 pl-9 text-[12.5px] text-zinc-100 placeholder-zinc-500 ring-1 ring-white/[0.06] outline-none focus:ring-[var(--sc-accent)]/50"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => playTrack(localTracks[0], localTracks)}
                    className="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-[12.5px] font-bold text-white transition active:scale-95"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    {t("main.playAll")}
                  </button>
                </div>

                <TrackTable
                  tracks={filteredLocalTracks}
                  onRemoveTrack={removeLocalTrack}
                  onPlayTrack={(track) => playTrack(track, filteredLocalTracks)}
                />
              </div>
            )}
          </div>
        )}

        {/* VISTA ME GUSTA */}
        {activeView === "liked" && (
          <div className="flex flex-col gap-6 pb-8">
            <div
              className="bodo-surface-card relative flex flex-col sm:flex-row items-center sm:items-end text-center sm:text-left gap-4 sm:gap-5 overflow-hidden rounded-2xl p-5 sm:p-6 ring-1 ring-white/[0.06]"
              style={{
                background:
                  "linear-gradient(135deg, rgba(var(--sc-accent-rgb), 0.34) 0%, color-mix(in srgb, var(--bodo-surface) 78%, rgba(var(--sc-accent-rgb), 0.16)) 52%, var(--bodo-surface) 100%)",
              }}
            >
              <div
                className="flex h-28 w-28 sm:h-36 sm:w-36 shrink-0 items-center justify-center rounded-xl text-white shadow-2xl"
                style={{
                  background:
                    "linear-gradient(135deg, var(--sc-accent) 0%, color-mix(in srgb, var(--sc-accent) 52%, #000000) 100%)",
                }}
              >
                <Heart className="h-11 w-11 sm:h-14 sm:w-14 fill-current" />
              </div>
              <div className="flex flex-col items-center sm:items-start gap-1.5 sm:gap-2">
                <span className="text-accent-soft text-[11px] font-bold tracking-[0.14em] uppercase">
                  {t("main.collection")}
                </span>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                  {t("nav.liked")}
                </h1>
                <p className="text-[13px] text-zinc-200">
                  {formatTrackCount(likedTracks.length)}
                </p>
                {likedTracks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => playTrack(likedTracks[0], likedTracks)}
                    className="bg-accent accent-shadow mt-1 inline-flex w-fit items-center gap-2 rounded-full px-5 py-2 text-[13px] font-bold text-white transition hover:scale-[1.03] active:scale-[0.97]"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    {t("main.playAll")}
                  </button>
                )}
              </div>
            </div>

            {likedTracks.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] py-16 text-center">
                <Heart className="mx-auto mb-2.5 h-8 w-8 text-zinc-600" />
                <p className="text-[13.5px] font-medium text-zinc-300">
                  {t("main.likedEmptyTitle")}
                </p>
                <p className="mt-1 text-[12px] text-zinc-500">
                  {t("main.likedEmptyBody")}
                </p>
              </div>
            ) : (
              <TrackTable
                tracks={likedTracks}
                onPlayTrack={(track) => playTrack(track, likedTracks)}
              />
            )}
          </div>
        )}

        {/* VISTA DETALLE DE PLAYLIST */}
        {activeView === "playlist" && selectedPlaylist && (
          <PlaylistDetailView playlist={selectedPlaylist} />
        )}

        {/* VISTA AJUSTES */}
        {activeView === "settings" && <SettingsView />}
      </div>
    </main>
  );
}
