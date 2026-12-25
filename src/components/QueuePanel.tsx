import { Disc3, GripVertical, History, ListMusic, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/useI18n";
import {
  formatDuration,
  resolveMediaSrc,
  resolveThumbnailSrc,
} from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";
import { EqualizerBars } from "./BrandLogo";
import { LyricsView } from "./LyricsView";

export function QueuePanel() {
  const { t } = useI18n();
  const isQueueOpen = usePlayerStore((state) => state.isQueueOpen);
  const queueTab = usePlayerStore((state) => state.queueTab);
  const queue = usePlayerStore((state) => state.queue);
  const queueIndex = usePlayerStore((state) => state.queueIndex);
  const manualQueueCount = usePlayerStore((state) => state.manualQueueCount);
  const repeatMode = usePlayerStore((state) => state.repeatMode);
  const history = usePlayerStore((state) => state.history);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const setQueueOpen = usePlayerStore((state) => state.setQueueOpen);
  const setQueueTab = usePlayerStore((state) => state.setQueueTab);
  const jumpToQueueIndex = usePlayerStore((state) => state.jumpToQueueIndex);
  const removeFromQueue = usePlayerStore((state) => state.removeFromQueue);
  const clearQueue = usePlayerStore((state) => state.clearQueue);
  const reorderQueue = usePlayerStore((state) => state.reorderQueue);
  const playTrack = usePlayerStore((state) => state.playTrack);

  // Pointer drag state for reordering upcoming tracks
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const dragFromRef = useRef<number | null>(null);
  const dragOverRef = useRef<number | null>(null);
  const listRef = useRef<HTMLElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (dragFromIdx === null) return;

    const handleMove = (event: PointerEvent) => {
      const container = listRef.current;
      if (!container) return;
      const items = Array.from(
        container.querySelectorAll<HTMLElement>("[data-queue-idx]"),
      );
      let target: number | null = null;
      for (const el of items) {
        const rect = el.getBoundingClientRect();
        if (event.clientY >= rect.top && event.clientY <= rect.bottom) {
          target = Number(el.dataset.queueIdx);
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
        reorderQueue(from, to);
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
  }, [dragFromIdx, reorderQueue]);

  const activeIdx =
    queueIndex >= 0 && queueIndex < queue.length
      ? queueIndex
      : currentTrack
        ? queue.findIndex((t) => t.id === currentTrack.id)
        : -1;

  const activeTrack = activeIdx >= 0 ? queue[activeIdx] : currentTrack;
  const upcomingEntries =
    activeIdx >= 0
      ? [
          ...queue
            .slice(activeIdx + 1)
            .map((track, offset) => ({
              track,
              originalIndex: activeIdx + 1 + offset,
            })),
          ...(repeatMode === "all"
            ? queue
                .slice(0, activeIdx)
                .map((track, idx) => ({ track, originalIndex: idx }))
            : []),
        ]
      : queue.map((track, originalIndex) => ({ track, originalIndex }));

  const manualStart = activeIdx >= 0 ? activeIdx + 1 : 0;
  const manualEnd = manualStart + manualQueueCount;
  const manualEntries = upcomingEntries.filter(
    (entry) => entry.originalIndex >= manualStart && entry.originalIndex < manualEnd,
  );
  const contextEntries = upcomingEntries.filter(
    (entry) => !(entry.originalIndex >= manualStart && entry.originalIndex < manualEnd),
  );

  const activeArt = resolveThumbnailSrc(activeTrack?.artworkUrl);
  const activeFullArt = resolveMediaSrc(activeTrack?.artworkUrl);

  // Window virtualization for large upcoming queues (> 45 items)
  const shouldVirtualizeQueue =
    queueTab === "queue" && upcomingEntries.length > 45;
  const qRowHeight = 52;
  const qRowStride = 54;
  const qOverscan = 8;

  const [qRange, setQRange] = useState<{ start: number; end: number }>(() => ({
    start: 0,
    end: Math.min(upcomingEntries.length - 1, 30),
  }));

  useEffect(() => {
    if (!shouldVirtualizeQueue || !isQueueOpen) return;
    const listEl = listRef.current;
    const scrollEl = scrollContainerRef.current;
    if (!listEl || !scrollEl) return;

    let rafId: number | null = null;
    const updateWindow = () => {
      rafId = null;
      const listRect = listEl.getBoundingClientRect();
      const scrollRect = scrollEl.getBoundingClientRect();
      const offsetTop = listRect.top - scrollRect.top;
      const visibleTop = Math.max(0, -offsetTop);
      const visibleBottom = Math.max(0, scrollRect.height - offsetTop);
      const start = Math.max(0, Math.floor(visibleTop / qRowStride) - qOverscan);
      const end = Math.min(
        upcomingEntries.length - 1,
        Math.ceil(visibleBottom / qRowStride) + qOverscan,
      );
      setQRange((prev) =>
        prev.start === start && prev.end === end ? prev : { start, end },
      );
    };

    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(updateWindow);
    };

    updateWindow();
    scrollEl.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      scrollEl.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
    };
  }, [shouldVirtualizeQueue, isQueueOpen, upcomingEntries.length]);

  const qStart = shouldVirtualizeQueue
    ? Math.max(0, Math.min(qRange.start, Math.max(0, upcomingEntries.length - 1)))
    : 0;
  const qEnd = shouldVirtualizeQueue
    ? Math.max(qStart, Math.min(qRange.end, upcomingEntries.length - 1))
    : upcomingEntries.length - 1;
  const visibleUpcoming = shouldVirtualizeQueue
    ? upcomingEntries.slice(qStart, qEnd + 1)
    : upcomingEntries;
  const qPadTop = shouldVirtualizeQueue ? qStart * qRowStride : 0;
  const qPadBottom = shouldVirtualizeQueue
    ? Math.max(0, (upcomingEntries.length - 1 - qEnd) * qRowStride)
    : 0;

  return (
    <aside
      data-liquid-panel="queue"
      data-open={isQueueOpen ? "true" : "false"}
      className={`bodo-queue-wrap app-chrome hidden lg:flex shrink-0 overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        isQueueOpen ? "my-2 mr-2 w-[308px] opacity-100" : "my-2 mr-0 w-0 opacity-0"
      }`}
    >
      <div className="bodo-queue-card flex w-[308px] shrink-0 flex-col overflow-hidden rounded-2xl ring-1 ring-white/[0.06]">
        {/* Header tabs */}
        <div className="flex items-center justify-between border-b border-white/[0.06] px-4 pt-3.5">
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setQueueTab("queue")}
              className={`relative pb-3 text-[13.5px] font-semibold transition ${
                queueTab === "queue"
                  ? "text-white"
                  : "text-zinc-500 hover:text-zinc-200"
              }`}
            >
              {t("queue.tabQueue")}
              {queueTab === "queue" && (
                <span className="bg-accent absolute right-0 bottom-0 left-0 h-[2px] rounded-full" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setQueueTab("history")}
              className={`relative pb-3 text-[13.5px] font-semibold transition ${
                queueTab === "history"
                  ? "text-white"
                  : "text-zinc-500 hover:text-zinc-200"
              }`}
            >
              {t("queue.tabHistory")}
              {queueTab === "history" && (
                <span className="bg-accent absolute right-0 bottom-0 left-0 h-[2px] rounded-full" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setQueueTab("lyrics")}
              className={`relative pb-3 text-[13.5px] font-semibold transition ${
                queueTab === "lyrics"
                  ? "text-white"
                  : "text-zinc-500 hover:text-zinc-200"
              }`}
            >
              {t("queue.tabLyrics")}
              {queueTab === "lyrics" && (
                <span className="bg-accent absolute right-0 bottom-0 left-0 h-[2px] rounded-full" />
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setQueueOpen(false)}
            aria-label={t("queue.closePanel")}
            className="mb-2.5 rounded-full p-1 text-zinc-400 transition hover:bg-white/[0.07] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Contenido */}
        {queueTab === "lyrics" ? (
          <div key="lyrics" className="animate-view-enter flex min-h-0 flex-1 flex-col pt-3">
            <LyricsView />
          </div>
        ) : (
        <div
          key={queueTab}
          ref={scrollContainerRef}
          className="animate-view-enter flex-1 overflow-y-auto px-2.5 py-3"
        >
          {queueTab === "queue" ? (
            !activeTrack && upcomingEntries.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.04] text-zinc-500">
                  <ListMusic className="h-5 w-5" />
                </div>
                <p className="text-[13px] font-medium text-zinc-300">
                  {t("queue.emptyTitle")}
                </p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-zinc-500">
                  {t("queue.emptyBody")}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                {activeTrack && (
                  <section>
                    <p className="mb-1.5 px-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                      {t("player.playingNow")}
                    </p>
                    <div className="queue-active-row flex items-center gap-2.5 rounded-xl px-2.5 py-2">
                      <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/10">
                        {activeArt ? (
                          <img
                            src={activeArt}
                            alt={activeTrack.title}
                            width={44}
                            height={44}
                            onError={(e) => {
                              if (
                                activeFullArt &&
                                e.currentTarget.src !== activeFullArt
                              ) {
                                e.currentTarget.src = activeFullArt;
                              }
                            }}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-zinc-500">
                            <Disc3 className="h-4 w-4" />
                          </div>
                        )}
                        <div className="absolute inset-0 flex items-center justify-center bg-black/45">
                          <EqualizerBars playing={isPlaying} />
                        </div>
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-white">
                          {activeTrack.title}
                        </p>
                        <p className="truncate text-[11.5px] text-zinc-300/80">
                          {activeTrack.artist}
                        </p>
                      </div>

                      <span className="shrink-0 text-[11.5px] tabular-nums text-zinc-300">
                        {formatDuration(activeTrack.durationMs)}
                      </span>
                    </div>
                  </section>
                )}

                {upcomingEntries.length > 0 && (
                  <section ref={listRef} className="flex flex-col gap-3">
                    {manualEntries.length > 0 && (
                      <div>
                        <div className="mb-1.5 flex items-center justify-between px-2">
                          <p className="text-accent-soft text-[11px] font-semibold tracking-wider uppercase">
                            {t("queue.inYourQueue", { count: manualEntries.length })}
                          </p>
                          <button
                            type="button"
                            onClick={clearQueue}
                            title={t("queue.clearQueue")}
                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{t("queue.clearQueue")}</span>
                          </button>
                        </div>
                        <ul className="flex flex-col gap-0.5">
                          {manualEntries.map(({ track, originalIndex }) => {
                            const art = resolveThumbnailSrc(track.artworkUrl);
                            const fullArt = resolveMediaSrc(track.artworkUrl);
                            const isDraggingThis = dragFromIdx === originalIndex;
                            const isDropTarget =
                              dragOverIdx === originalIndex &&
                              dragFromIdx !== null &&
                              dragFromIdx !== originalIndex;
                            const insertAfter =
                              isDropTarget && dragFromIdx < originalIndex;
                            return (
                              <li
                                key={`m-${track.id}-${originalIndex}`}
                                data-queue-idx={originalIndex}
                                className={`group relative rounded-xl transition-opacity ${
                                  isDraggingThis ? "opacity-40 scale-[0.98]" : "opacity-100"
                                }`}
                              >
                                {isDropTarget && !insertAfter && (
                                  <span className="bg-accent pointer-events-none absolute top-0 right-2 left-2 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]" />
                                )}
                                <div className="flex h-full w-full items-center gap-1 rounded-xl bg-white/[0.03] px-1 py-1.5 transition-colors hover:bg-white/[0.07]">
                                  <button
                                    type="button"
                                    onPointerDown={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      dragFromRef.current = originalIndex;
                                      dragOverRef.current = originalIndex;
                                      setDragFromIdx(originalIndex);
                                      setDragOverIdx(originalIndex);
                                    }}
                                    title={t("queue.dragReorder")}
                                    className="flex h-7 w-4 shrink-0 cursor-grab items-center justify-center text-zinc-600 opacity-0 transition hover:text-zinc-300 group-hover:opacity-100 active:cursor-grabbing"
                                  >
                                    <GripVertical className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => jumpToQueueIndex(originalIndex)}
                                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                                  >
                                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.07]">
                                      {art ? (
                                        <img
                                          src={art}
                                          alt={track.title}
                                          width={40}
                                          height={40}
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
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-[13px] font-medium text-white">
                                        {track.title}
                                      </p>
                                      <p className="truncate text-[11.5px] text-zinc-400">
                                        {track.artist}
                                      </p>
                                    </div>
                                    <span className="shrink-0 pr-1.5 text-[11.5px] tabular-nums text-zinc-500 group-hover:hidden">
                                      {formatDuration(track.durationMs)}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      removeFromQueue(originalIndex);
                                    }}
                                    title={t("player.removeFromQueue")}
                                    className="mr-1 hidden shrink-0 rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white group-hover:inline-flex"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                                {isDropTarget && insertAfter && (
                                  <span className="bg-accent pointer-events-none absolute right-2 bottom-0 left-2 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]" />
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {contextEntries.length > 0 && (
                      <div>
                        <div className="mb-1.5 flex items-center justify-between px-2">
                          <p className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
                            {manualEntries.length > 0
                              ? t("queue.nextFromPlaylist", { count: contextEntries.length })
                              : t("player.upNext", { count: contextEntries.length })}
                          </p>
                          {manualEntries.length === 0 && (
                            <button
                              type="button"
                              onClick={clearQueue}
                              title={t("queue.clearQueue")}
                              className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>{t("queue.clearQueue")}</span>
                            </button>
                          )}
                        </div>
                        <ul
                          className="flex flex-col gap-0.5"
                          style={
                            shouldVirtualizeQueue && manualEntries.length === 0
                              ? { paddingTop: qPadTop, paddingBottom: qPadBottom }
                              : undefined
                          }
                        >
                          {(manualEntries.length === 0 ? visibleUpcoming : contextEntries.slice(0, 120)).map(({ track, originalIndex }) => {
                            const art = resolveThumbnailSrc(track.artworkUrl);
                            const fullArt = resolveMediaSrc(track.artworkUrl);
                            const isDraggingThis = dragFromIdx === originalIndex;
                            const isDropTarget =
                              dragOverIdx === originalIndex &&
                              dragFromIdx !== null &&
                              dragFromIdx !== originalIndex;
                            const insertAfter =
                              isDropTarget && dragFromIdx < originalIndex;

                            return (
                              <li
                                key={`${track.id}-${originalIndex}`}
                                data-queue-idx={originalIndex}
                                style={
                                  shouldVirtualizeQueue && manualEntries.length === 0
                                    ? { height: qRowHeight }
                                    : undefined
                                }
                                className={`group relative rounded-xl transition-opacity ${
                                  isDraggingThis ? "opacity-40 scale-[0.98]" : "opacity-100"
                                }`}
                              >
                                {isDropTarget && !insertAfter && (
                                  <span className="bg-accent pointer-events-none absolute top-0 right-2 left-2 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]" />
                                )}

                                <div className="flex h-full w-full items-center gap-1 rounded-xl px-1 py-1.5 transition-colors hover:bg-white/[0.055]">
                                  <button
                                    type="button"
                                    onPointerDown={(e) => {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      dragFromRef.current = originalIndex;
                                      dragOverRef.current = originalIndex;
                                      setDragFromIdx(originalIndex);
                                      setDragOverIdx(originalIndex);
                                    }}
                                    title={t("queue.dragReorder")}
                                    className="flex h-7 w-4 shrink-0 cursor-grab items-center justify-center text-zinc-600 opacity-0 transition hover:text-zinc-300 group-hover:opacity-100 active:cursor-grabbing"
                                  >
                                    <GripVertical className="h-3.5 w-3.5" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => jumpToQueueIndex(originalIndex)}
                                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                                  >
                                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.07]">
                                      {art ? (
                                        <img
                                          src={art}
                                          alt={track.title}
                                          width={40}
                                          height={40}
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
                                    </div>

                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-[13px] font-medium text-zinc-200 group-hover:text-white">
                                        {track.title}
                                      </p>
                                      <p className="truncate text-[11.5px] text-zinc-400">
                                        {track.artist}
                                      </p>
                                    </div>

                                    <span className="shrink-0 pr-1.5 text-[11.5px] tabular-nums text-zinc-500 group-hover:hidden">
                                      {formatDuration(track.durationMs)}
                                    </span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      removeFromQueue(originalIndex);
                                    }}
                                    title={t("player.removeFromQueue")}
                                    className="mr-1 hidden shrink-0 rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white group-hover:inline-flex"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                </div>

                                {isDropTarget && insertAfter && (
                                  <span className="bg-accent pointer-events-none absolute right-2 bottom-0 left-2 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]" />
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </section>
                )}
              </div>
            )
          ) : history.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.04] text-zinc-500">
                <History className="h-5 w-5" />
              </div>
              <p className="text-[13px] font-medium text-zinc-300">
                {t("queue.historyEmptyTitle")}
              </p>
              <p className="mt-1 text-[11.5px] text-zinc-500">
                {t("queue.historyEmptyBody")}
              </p>
            </div>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {history.map((track, idx) => {
                const isActive = currentTrack?.id === track.id;
                const art = resolveThumbnailSrc(track.artworkUrl);
                const fullArt = resolveMediaSrc(track.artworkUrl);
                return (
                  <li key={`${track.id}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => playTrack(track)}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                        isActive ? "queue-active-row" : "hover:bg-white/[0.055]"
                      }`}
                    >
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.07]">
                        {art ? (
                          <img
                            src={art}
                            alt={track.title}
                            width={40}
                            height={40}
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
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium text-zinc-100">
                          {track.title}
                        </p>
                        <p className="truncate text-[11.5px] text-zinc-400">
                          {track.artist}
                        </p>
                      </div>

                      <span className="shrink-0 text-[11.5px] tabular-nums text-zinc-500">
                        {formatDuration(track.durationMs)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        )}
      </div>
    </aside>
  );
}
