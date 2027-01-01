<script lang="ts">
  import { glassRows } from "../services/glassSurfaces";
  import { glassTabs } from "../services/glassMotion";
  import {
    Disc3,
    GripVertical,
    History,
    ListMusic,
    Trash2,
    X,
  } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import {
    formatDuration,
    resolveMediaSrc,
    resolveThumbnailSrc,
  } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import EqualizerBars from "./EqualizerBars.svelte";
  import LyricsView from "./LyricsView.svelte";

  let dragFromIdx = $state<number | null>(null);
  let dragOverIdx = $state<number | null>(null);
  let contextList = $state<HTMLUListElement | null>(null);
  let listEl = $state<HTMLElement | null>(null);
  let scrollEl = $state<HTMLDivElement | null>(null);

  const activeIdx = $derived.by(() => {
    if (player.queueIndex >= 0 && player.queueIndex < player.queue.length) {
      return player.queueIndex;
    }
    if (player.currentTrack) {
      return player.queue.findIndex((tr) => tr.id === player.currentTrack!.id);
    }
    return -1;
  });

  const activeTrack = $derived(
    activeIdx >= 0 ? player.queue[activeIdx] : player.currentTrack,
  );

  const upcomingEntries = $derived.by(() => {
    if (activeIdx >= 0) {
      const after = player.queue.slice(activeIdx + 1).map((track, offset) => ({
        track,
        originalIndex: activeIdx + 1 + offset,
      }));
      if (player.repeatMode === "all") {
        const before = player.queue.slice(0, activeIdx).map((track, idx) => ({
          track,
          originalIndex: idx,
        }));
        return [...after, ...before];
      }
      return after;
    }
    return player.queue.map((track, originalIndex) => ({
      track,
      originalIndex,
    }));
  });

  const manualStart = $derived(activeIdx >= 0 ? activeIdx + 1 : 0);
  const manualEnd = $derived(manualStart + player.manualQueueCount);
  const manualEntries = $derived(
    upcomingEntries.filter(
      (entry) =>
        entry.originalIndex >= manualStart && entry.originalIndex < manualEnd,
    ),
  );
  const contextEntries = $derived(
    upcomingEntries.filter(
      (entry) =>
        !(entry.originalIndex >= manualStart && entry.originalIndex < manualEnd),
    ),
  );

  const activeArt = $derived(resolveThumbnailSrc(activeTrack?.artworkUrl));
  const activeFullArt = $derived(resolveMediaSrc(activeTrack?.artworkUrl));

  // Window virtualization for large upcoming queues (> 45 items)
  const shouldVirtualizeQueue = $derived(
    player.queueTab === "queue" && contextEntries.length > 45,
  );
  const qRowHeight = 52;
  const qRowStride = 54;
  const qOverscan = 8;

  let qRange = $state({ start: 0, end: 30 });

  $effect(() => {
    if (dragFromIdx === null) return;

    const handleMove = (event: PointerEvent) => {
      if (!listEl) return;
      if (scrollEl) {
        const sr = scrollEl.getBoundingClientRect();
        if (event.clientY < sr.top + 44) {
          scrollEl.scrollTop -= 10;
        } else if (event.clientY > sr.bottom - 44) {
          scrollEl.scrollTop += 10;
        }
      }
      const items = Array.from(
        listEl.querySelectorAll<HTMLElement>("[data-queue-idx]"),
      );
      let target: number | null = null;
      for (const el of items) {
        const rect = el.getBoundingClientRect();
        if (event.clientY >= rect.top && event.clientY <= rect.bottom) {
          target = Number(el.dataset.queueIdx);
          break;
        }
      }
      if (target !== null && target !== dragOverIdx) {
        dragOverIdx = target;
      }
    };

    const cancel = () => {
      dragFromIdx = null;
      dragOverIdx = null;
    };
    const handleEnd = () => {
      const from = dragFromIdx;
      const to = dragOverIdx;
      if (from !== null && to !== null && from !== to) {
        player.reorderQueue(from, to);
      }
      dragFromIdx = null;
      dragOverIdx = null;
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", cancel);
    };
  });

  $effect(() => {
    const total = contextEntries.length;
    void manualEntries.length;
    if (!shouldVirtualizeQueue || !player.isQueueOpen || !contextList || !scrollEl) {
      return;
    }

    let rafId: number | null = null;
    const updateWindow = () => {
      rafId = null;
      if (!contextList || !scrollEl) return;
      const listRect = contextList.getBoundingClientRect();
      const scrollRect = scrollEl.getBoundingClientRect();
      const offsetTop = listRect.top - scrollRect.top;
      const visibleTop = Math.max(0, -offsetTop);
      const visibleBottom = Math.max(0, scrollRect.height - offsetTop);
      const start = Math.max(0, Math.floor(visibleTop / qRowStride) - qOverscan);
      const end = Math.min(
        total - 1,
        Math.ceil(visibleBottom / qRowStride) + qOverscan,
      );
      if (qRange.start !== start || qRange.end !== end) {
        qRange = { start, end };
      }
    };

    const scheduleUpdate = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(updateWindow);
    };

    updateWindow();
    const sEl = scrollEl;
    sEl.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      sEl.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
    };
  });

  const qStart = $derived(
    shouldVirtualizeQueue
      ? Math.max(0, Math.min(qRange.start, Math.max(0, contextEntries.length - 1)))
      : 0,
  );
  const qEnd = $derived(
    shouldVirtualizeQueue
      ? Math.max(qStart, Math.min(qRange.end, contextEntries.length - 1))
      : contextEntries.length - 1,
  );
  const visibleContext = $derived(
    shouldVirtualizeQueue
      ? contextEntries.slice(qStart, qEnd + 1)
      : contextEntries,
  );
  const qPadTop = $derived(shouldVirtualizeQueue ? qStart * qRowStride : 0);
  const qPadBottom = $derived(
    shouldVirtualizeQueue
      ? Math.max(0, (contextEntries.length - 1 - qEnd) * qRowStride)
      : 0,
  );
</script>

<aside
  inert={!player.isQueueOpen}
  data-liquid-panel="queue"
  data-open={player.isQueueOpen ? "true" : "false"}
  class="bodo-queue-wrap app-chrome hidden md:flex shrink-0 overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] {player.isQueueOpen
    ? 'w-[264px] lg:w-[296px] opacity-100'
    : 'w-0 opacity-0'}"
>
  <div class="bodo-queue-card flex w-[264px] lg:w-[296px] shrink-0 flex-col overflow-hidden">
    <!-- Header tabs -->
    <div class="flex items-center justify-between border-b border-white/[0.06] px-3.5 pt-2.5">
      <div {@attach glassTabs} class="queue-tabs flex items-center gap-5">
        <button
          type="button"
          onclick={() => player.setQueueTab("queue")}
          aria-pressed={player.queueTab === "queue"}
          class="relative pb-3 text-[13.5px] font-semibold transition {player.queueTab ===
          'queue'
            ? 'text-white'
            : 'text-zinc-500 hover:text-zinc-200'}"
        >
          {t("queue.tabQueue")}
          {#if player.queueTab === "queue"}
            <span class="bg-accent absolute right-0 bottom-0 left-0 h-[2px] rounded-full"></span>
          {/if}
        </button>

        <button
          type="button"
          onclick={() => player.setQueueTab("history")}
          aria-pressed={player.queueTab === "history"}
          class="relative pb-3 text-[13.5px] font-semibold transition {player.queueTab ===
          'history'
            ? 'text-white'
            : 'text-zinc-500 hover:text-zinc-200'}"
        >
          {t("queue.tabHistory")}
          {#if player.queueTab === "history"}
            <span class="bg-accent absolute right-0 bottom-0 left-0 h-[2px] rounded-full"></span>
          {/if}
        </button>

        <button
          type="button"
          onclick={() => player.setQueueTab("lyrics")}
          aria-pressed={player.queueTab === "lyrics"}
          class="relative pb-3 text-[13.5px] font-semibold transition {player.queueTab ===
          'lyrics'
            ? 'text-white'
            : 'text-zinc-500 hover:text-zinc-200'}"
        >
          {t("queue.tabLyrics")}
          {#if player.queueTab === "lyrics"}
            <span class="bg-accent absolute right-0 bottom-0 left-0 h-[2px] rounded-full"></span>
          {/if}
        </button>
      </div>

      <button
        type="button"
        onclick={() => player.setQueueOpen(false)}
        aria-label={t("queue.closePanel")}
        class="mb-2.5 rounded-full p-1 text-zinc-400 transition hover:bg-white/[0.07] hover:text-white"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <!-- Contenido -->
    {#if player.queueTab === "lyrics"}
      <div class="animate-view-enter flex min-h-0 flex-1 flex-col pt-3">
        <LyricsView />
      </div>
    {:else}
      {#key player.queueTab}
        <div
          bind:this={scrollEl}
          {@attach glassRows}
          class="queue-list animate-view-enter flex-1 overflow-y-auto px-2.5 py-3"
        >
          {#if player.queueTab === "queue"}
            {#if !activeTrack && upcomingEntries.length === 0}
              <div class="flex h-full flex-col items-center justify-center px-6 text-center">
                <div class="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.04] text-zinc-500">
                  <ListMusic class="h-5 w-5" />
                </div>
                <p class="text-[13px] font-medium text-zinc-300">
                  {t("queue.emptyTitle")}
                </p>
                <p class="mt-1 text-[11.5px] leading-relaxed text-zinc-500">
                  {t("queue.emptyBody")}
                </p>
              </div>
            {:else}
              <div class="flex flex-col gap-4">
                {#if activeTrack}
                  <section>
                    <p class="mb-1.5 px-2 text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                      {t("player.playingNow")}
                    </p>
                    <div class="queue-active-row flex items-center gap-2.5 rounded-xl px-2.5 py-2">
                      <div class="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/10">
                        {#if activeArt}
                          <img
                            src={activeArt}
                            alt={activeTrack.title}
                            width={44}
                            height={44}
                            onerror={(e) => {
                              const img = e.currentTarget as HTMLImageElement;
                              if (activeFullArt && img.src !== activeFullArt) {
                                img.src = activeFullArt;
                              }
                            }}
                            class="h-full w-full object-cover"
                          />
                        {:else}
                          <div class="flex h-full w-full items-center justify-center text-zinc-500">
                            <Disc3 class="h-4 w-4" />
                          </div>
                        {/if}
                        <div class="absolute inset-0 flex items-center justify-center bg-black/45">
                          <EqualizerBars playing={player.isPlaying} />
                        </div>
                      </div>

                      <div class="min-w-0 flex-1">
                        <p class="truncate text-[13px] font-semibold text-white">
                          {activeTrack.title}
                        </p>
                        <p class="truncate text-[11.5px] text-zinc-300/80">
                          {activeTrack.artist}
                        </p>
                      </div>

                      <span class="shrink-0 text-[11.5px] tabular-nums text-zinc-300">
                        {formatDuration(activeTrack.durationMs)}
                      </span>
                    </div>
                  </section>
                {/if}

                {#if upcomingEntries.length > 0}
                  <section bind:this={listEl} class="flex flex-col gap-3">
                    {#if manualEntries.length > 0}
                      <div>
                        <div class="mb-1.5 flex items-center justify-between px-2">
                          <p class="text-accent-soft text-[11px] font-semibold tracking-wider uppercase">
                            {t("queue.inYourQueue", { count: manualEntries.length })}
                          </p>
                          <button
                            type="button"
                            onclick={player.clearQueue}
                            title={t("queue.clearQueue")}
                            class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
                          >
                            <Trash2 class="h-3 w-3" />
                            <span>{t("queue.clearQueue")}</span>
                          </button>
                        </div>
                        <ul class="flex flex-col gap-0.5">
                          {#each manualEntries as entry (`m-${entry.track.id}-${entry.originalIndex}`)}
                            {const track = $derived(entry.track)}
                            {const originalIndex = $derived(entry.originalIndex)}
                            {const art = $derived(resolveThumbnailSrc(track.artworkUrl))}
                            {const fullArt = $derived(resolveMediaSrc(track.artworkUrl))}
                            {const isDraggingThis = $derived(dragFromIdx === originalIndex)}
                            {const isDropTarget = $derived(
                              dragOverIdx === originalIndex &&
                              dragFromIdx !== null &&
                              dragFromIdx !== originalIndex,
                            )}
                            {const insertAfter = $derived(
                              isDropTarget &&
                              dragFromIdx !== null &&
                              dragFromIdx < originalIndex,
                            )}
                            <li
                              data-queue-idx={originalIndex}
                              class="group relative rounded-xl transition-opacity {isDraggingThis
                                ? 'opacity-40 scale-[0.98]'
                                : 'opacity-100'}"
                            >
                              {#if isDropTarget && !insertAfter}
                                <span class="bg-accent pointer-events-none absolute top-0 right-2 left-2 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]"></span>
                              {/if}
                              <div class="flex h-full w-full items-center gap-1 rounded-xl bg-white/[0.03] px-1 py-1.5 transition-colors hover:bg-white/[0.07]">
                                <button
                                  type="button"
                                  onpointerdown={(e) => {
                                    if (e.button !== 0 || !e.isPrimary) return;
                                    e.preventDefault();
                                    e.stopPropagation();
                                    dragFromIdx = originalIndex;
                                    dragOverIdx = originalIndex;
                                  }}
                                  title={t("queue.dragReorder")}
                                  class="flex h-7 w-4 shrink-0 cursor-grab items-center justify-center text-zinc-600 opacity-0 transition hover:text-zinc-300 group-hover:opacity-100 active:cursor-grabbing"
                                >
                                  <GripVertical class="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onclick={() =>
                                    player.jumpToQueueIndex(originalIndex)}
                                  class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                                >
                                  <div class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.07]">
                                    {#if art}
                                      <img
                                        src={art}
                                        alt={track.title}
                                        width={40}
                                        height={40}
                                        loading="lazy"
                                        decoding="async"
                                        onerror={(e) => {
                                          const img = e.currentTarget as HTMLImageElement;
                                          if (fullArt && img.src !== fullArt) {
                                            img.src = fullArt;
                                          }
                                        }}
                                        class="h-full w-full object-cover"
                                      />
                                    {:else}
                                      <Disc3 class="h-4 w-4 text-zinc-500" />
                                    {/if}
                                  </div>
                                  <div class="min-w-0 flex-1">
                                    <p class="truncate text-[13px] font-medium text-white">
                                      {track.title}
                                    </p>
                                    <p class="truncate text-[11.5px] text-zinc-400">
                                      {track.artist}
                                    </p>
                                  </div>
                                  <span class="shrink-0 pr-1.5 text-[11.5px] tabular-nums text-zinc-500 group-hover:hidden">
                                    {formatDuration(track.durationMs)}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onclick={(e) => {
                                    e.stopPropagation();
                                    player.removeFromQueue(originalIndex);
                                  }}
                                  title={t("player.removeFromQueue")}
                                  class="mr-1 hidden shrink-0 rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white group-hover:inline-flex"
                                >
                                  <X class="h-3.5 w-3.5" />
                                </button>
                              </div>
                              {#if isDropTarget && insertAfter}
                                <span class="bg-accent pointer-events-none absolute right-2 bottom-0 left-2 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]"></span>
                              {/if}
                            </li>
                          {/each}
                        </ul>
                      </div>
                    {/if}

                    {#if contextEntries.length > 0}
                      <div>
                        <div class="mb-1.5 flex items-center justify-between px-2">
                          <p class="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
                            {manualEntries.length > 0
                              ? t("queue.nextFromPlaylist", {
                                  count: contextEntries.length,
                                })
                              : t("player.upNext", {
                                  count: contextEntries.length,
                                })}
                          </p>
                          {#if manualEntries.length === 0}
                            <button
                              type="button"
                              onclick={player.clearQueue}
                              title={t("queue.clearQueue")}
                              class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
                            >
                              <Trash2 class="h-3 w-3" />
                              <span>{t("queue.clearQueue")}</span>
                            </button>
                          {/if}
                        </div>
                        <ul
                          class="flex flex-col gap-0.5"
                          bind:this={contextList}
                          style={shouldVirtualizeQueue
                            ? `padding-top: ${qPadTop}px; padding-bottom: ${qPadBottom}px;`
                            : undefined}
                        >
                          {#each visibleContext as entry (`${entry.track.id}-${entry.originalIndex}`)}
                            {const track = $derived(entry.track)}
                            {const originalIndex = $derived(entry.originalIndex)}
                            {const art = $derived(resolveThumbnailSrc(track.artworkUrl))}
                            {const fullArt = $derived(resolveMediaSrc(track.artworkUrl))}
                            {const isDraggingThis = $derived(dragFromIdx === originalIndex)}
                            {const isDropTarget = $derived(
                              dragOverIdx === originalIndex &&
                              dragFromIdx !== null &&
                              dragFromIdx !== originalIndex,
                            )}
                            {const insertAfter = $derived(
                              isDropTarget &&
                              dragFromIdx !== null &&
                              dragFromIdx < originalIndex,
                            )}
                            <li
                              data-queue-idx={originalIndex}
                              style={shouldVirtualizeQueue
                                ? `height: ${qRowHeight}px;`
                                : undefined}
                              class="group relative rounded-xl transition-opacity {isDraggingThis
                                ? 'opacity-40 scale-[0.98]'
                                : 'opacity-100'}"
                            >
                              {#if isDropTarget && !insertAfter}
                                <span class="bg-accent pointer-events-none absolute top-0 right-2 left-2 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]"></span>
                              {/if}

                              <div class="flex h-full w-full items-center gap-1 rounded-xl px-1 py-1.5 transition-colors hover:bg-white/[0.055]">
                                <button
                                  type="button"
                                  onpointerdown={(e) => {
                                    if (e.button !== 0 || !e.isPrimary) return;
                                    e.preventDefault();
                                    e.stopPropagation();
                                    dragFromIdx = originalIndex;
                                    dragOverIdx = originalIndex;
                                  }}
                                  title={t("queue.dragReorder")}
                                  class="flex h-7 w-4 shrink-0 cursor-grab items-center justify-center text-zinc-600 opacity-0 transition hover:text-zinc-300 group-hover:opacity-100 active:cursor-grabbing"
                                >
                                  <GripVertical class="h-3.5 w-3.5" />
                                </button>

                                <button
                                  type="button"
                                  onclick={() =>
                                    player.jumpToQueueIndex(originalIndex)}
                                  class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                                >
                                  <div class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.07]">
                                    {#if art}
                                      <img
                                        src={art}
                                        alt={track.title}
                                        width={40}
                                        height={40}
                                        loading="lazy"
                                        decoding="async"
                                        onerror={(e) => {
                                          const img = e.currentTarget as HTMLImageElement;
                                          if (fullArt && img.src !== fullArt) {
                                            img.src = fullArt;
                                          }
                                        }}
                                        class="h-full w-full object-cover"
                                      />
                                    {:else}
                                      <Disc3 class="h-4 w-4 text-zinc-500" />
                                    {/if}
                                  </div>

                                  <div class="min-w-0 flex-1">
                                    <p class="truncate text-[13px] font-medium text-zinc-200 group-hover:text-white">
                                      {track.title}
                                    </p>
                                    <p class="truncate text-[11.5px] text-zinc-400">
                                      {track.artist}
                                    </p>
                                  </div>

                                  <span class="shrink-0 pr-1.5 text-[11.5px] tabular-nums text-zinc-500 group-hover:hidden">
                                    {formatDuration(track.durationMs)}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  onclick={(e) => {
                                    e.stopPropagation();
                                    player.removeFromQueue(originalIndex);
                                  }}
                                  title={t("player.removeFromQueue")}
                                  class="mr-1 hidden shrink-0 rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white group-hover:inline-flex"
                                >
                                  <X class="h-3.5 w-3.5" />
                                </button>
                              </div>

                              {#if isDropTarget && insertAfter}
                                <span class="bg-accent pointer-events-none absolute right-2 bottom-0 left-2 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]"></span>
                              {/if}
                            </li>
                          {/each}
                        </ul>
                      </div>
                    {/if}
                  </section>
                {/if}
              </div>
            {/if}
          {:else if player.history.length === 0}
            <div class="flex h-full flex-col items-center justify-center px-6 text-center">
              <div class="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.04] text-zinc-500">
                <History class="h-5 w-5" />
              </div>
              <p class="text-[13px] font-medium text-zinc-300">
                {t("queue.historyEmptyTitle")}
              </p>
              <p class="mt-1 text-[11.5px] text-zinc-500">
                {t("queue.historyEmptyBody")}
              </p>
            </div>
          {:else}
            <ul class="flex flex-col gap-0.5">
              {#each player.history as track, idx (`${track.id}-${idx}`)}
                {const isActive = $derived(player.currentTrack?.id === track.id)}
                {const art = $derived(resolveThumbnailSrc(track.artworkUrl))}
                {const fullArt = $derived(resolveMediaSrc(track.artworkUrl))}
                <li>
                  <button
                    type="button"
                    onclick={() => player.playTrack(track)}
                    class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition {isActive
                      ? 'queue-active-row'
                      : 'hover:bg-white/[0.055]'}"
                  >
                    <div class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.07]">
                      {#if art}
                        <img
                          src={art}
                          alt={track.title}
                          width={40}
                          height={40}
                          loading="lazy"
                          decoding="async"
                          onerror={(e) => {
                            const img = e.currentTarget as HTMLImageElement;
                            if (fullArt && img.src !== fullArt) {
                              img.src = fullArt;
                            }
                          }}
                          class="h-full w-full object-cover"
                        />
                      {:else}
                        <Disc3 class="h-4 w-4 text-zinc-500" />
                      {/if}
                    </div>

                    <div class="min-w-0 flex-1">
                      <p class="truncate text-[13px] font-medium text-zinc-100">
                        {track.title}
                      </p>
                      <p class="truncate text-[11.5px] text-zinc-400">
                        {track.artist}
                      </p>
                    </div>

                    <span class="shrink-0 text-[11.5px] tabular-nums text-zinc-500">
                      {formatDuration(track.durationMs)}
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      {/key}
    {/if}
  </div>
</aside>
