<script lang="ts">
  import { glassSurface, glassRows } from "../services/glassSurfaces";
  import {
    AudioLines,
    Check,
    CheckCircle2,
    Clock3,
    Disc3,
    Download,
    FolderPlus,
    GripVertical,
    Heart,
    ListPlus,
    ListStart,
    MoreVertical,
    Play,
    Plus,
    Trash2,
    X,
  } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { usesYouTubePlayback } from "../services/audioEngine";
  import {
    formatCompactNumber,
    formatDuration,
    formatLocalAudioQuality,
    formatLocalAudioTooltip,
    getAudioBadgeClasses,
    getTrackAudioFormat,
    resolveMediaSrc,
    resolveThumbnailSrc,
  } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import { dragState } from "../stores/dragState.svelte";
  import type { Track } from "../types/music";
  import AddToPlaylistMenu from "./AddToPlaylistMenu.svelte";
  import { portal } from "./attachments";
  import EqualizerBars from "./EqualizerBars.svelte";
  import TrackContextMenu from "./TrackContextMenu.svelte";
  import VerifiedBadge from "./VerifiedBadge.svelte";

  interface Props {
    tracks: Track[];
    onPlayTrack: (track: Track, index: number) => void;
    removablePlaylistId?: string;
    onRemoveTrack?: (trackId: string) => void;
    onReorder?: (fromIndex: number, toIndex: number) => void;
    enableContextMenu?: boolean;
  }

  let {
    tracks,
    onPlayTrack,
    removablePlaylistId,
    onRemoveTrack,
    onReorder,
    enableContextMenu = false,
  }: Props = $props();
  let trackMenu: ReturnType<typeof TrackContextMenu> | undefined = $state();

  // Mobile bottom action sheet state
  let sheetTrack = $state<Track | null>(null);
  let sheetPickPlaylist = $state(false);

  // Pointer-based Drag & Drop state (supports reorder + drop onto Sidebar playlists / Liked)
  let dragFromIdx = $state<number | null>(null);
  let dragOverIdx = $state<number | null>(null);
  let pendingDragIdx = $state<number | null>(null);
  let pendingDragStart = { x: 0, y: 0 };
  let containerEl = $state<HTMLDivElement | null>(null);
  let listBodyEl = $state<HTMLDivElement | null>(null);

  // Window virtualization for playlists (> 24 tracks) to keep DOM & decoded images lean
  const shouldVirtualize = $derived(tracks.length > 24);
  const rowHeight = $derived(player.settings.density === "compact" ? 48 : 56);
  const rowGap = 2;
  const rowStride = $derived(rowHeight + rowGap);
  const overscan = 4;

  let visibleRange = $state({ start: 0, end: 35 });

  $effect(() => {
    const total = tracks.length;
    const stride = rowStride;
    if (!shouldVirtualize || !listBodyEl || !containerEl) return;
    const scrollParent =
      containerEl.closest(".bodo-main-scroll") ?? containerEl.closest("main");
    if (!scrollParent) return;

    let rafId: number | null = null;
    const updateWindow = () => {
      rafId = null;
      if (!listBodyEl) return;
      const listRect = listBodyEl.getBoundingClientRect();
      const parentRect = scrollParent.getBoundingClientRect();
      const offsetTop = listRect.top - parentRect.top;
      const visibleTop = Math.max(0, -offsetTop);
      const visibleBottom = Math.max(0, parentRect.height - offsetTop);
      const start = Math.max(0, Math.floor(visibleTop / stride) - overscan);
      const end = Math.min(
        total - 1,
        Math.ceil(visibleBottom / stride) + overscan,
      );
      if (visibleRange.start !== start || visibleRange.end !== end) {
        visibleRange = { start, end };
      }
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
  });

  $effect(() => {
    if (dragFromIdx === null && pendingDragIdx === null) return;

    const handleMove = (event: PointerEvent) => {
      if (dragFromIdx === null && pendingDragIdx !== null) {
        const dist = Math.hypot(
          event.clientX - pendingDragStart.x,
          event.clientY - pendingDragStart.y,
        );
        if (dist < 8) return;
        const tr = tracks[pendingDragIdx];
        if (!tr) {
          pendingDragIdx = null;
          return;
        }
        dragFromIdx = pendingDragIdx;
        dragOverIdx = pendingDragIdx;
        pendingDragIdx = null;
        dragState.start(tr, event.clientX, event.clientY);
      }

      if (dragFromIdx === null) return;
      const draggedTrack = tracks[dragFromIdx];
      if (draggedTrack) {
        dragState.update(event.clientX, event.clientY);
      }

      if (!containerEl || dragState.hoverPlaylistId || dragState.hoverLiked) {
        return;
      }

      // Edge auto-scroll when reordering inside a scrollable playlist
      if (onReorder) {
        const scrollParent =
          containerEl.closest<HTMLElement>(".bodo-main-scroll") ??
          containerEl.closest<HTMLElement>("main");
        if (scrollParent) {
          const sr = scrollParent.getBoundingClientRect();
          if (event.clientY < sr.top + 48) {
            scrollParent.scrollTop -= 12;
          } else if (event.clientY > sr.bottom - 48) {
            scrollParent.scrollTop += 12;
          }
        }

        const rows = Array.from(
          containerEl.querySelectorAll<HTMLElement>("[data-track-idx]"),
        );
        let target: number | null = null;
        for (const el of rows) {
          const rect = el.getBoundingClientRect();
          if (event.clientY >= rect.top && event.clientY <= rect.bottom) {
            target = Number(el.dataset.trackIdx);
            break;
          }
        }
        if (target !== null && target !== dragOverIdx) {
          dragOverIdx = target;
        }
      }
    };

    const handleEnd = () => {
      const from = dragFromIdx;
      const to = dragOverIdx;
      const hoverPl = dragState.hoverPlaylistId;
      const hoverLiked = dragState.hoverLiked;
      const draggedTrack = from !== null ? tracks[from] : null;

      if (draggedTrack && hoverPl) {
        player.addTrackToPlaylist(hoverPl, draggedTrack);
      } else if (draggedTrack && hoverLiked) {
        const alreadyLiked = player.likedTracks.some(
          (t) => t.id === draggedTrack.id,
        );
        if (!alreadyLiked) {
          player.toggleLikeTrack(draggedTrack);
        }
      } else if (onReorder && from !== null && to !== null && from !== to) {
        onReorder(from, to);
      }

      dragState.clear();
      pendingDragIdx = null;
      dragFromIdx = null;
      dragOverIdx = null;
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", handleEnd);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
    };
  });

  const startIdx = $derived(
    shouldVirtualize
      ? Math.max(0, Math.min(visibleRange.start, Math.max(0, tracks.length - 1)))
      : 0,
  );
  const endIdx = $derived(
    shouldVirtualize
      ? Math.max(startIdx, Math.min(visibleRange.end, tracks.length - 1))
      : tracks.length - 1,
  );
  const renderedTracks = $derived(
    shouldVirtualize ? tracks.slice(startIdx, endIdx + 1) : tracks,
  );
  const padTop = $derived(shouldVirtualize ? startIdx * rowStride : 0);
  const padBottom = $derived(
    shouldVirtualize ? Math.max(0, (tracks.length - 1 - endIdx) * rowStride) : 0,
  );

  const allLocal = $derived(tracks.length > 0 && tracks.every((tr) => tr.isLocal));
  const hasLocal = $derived(tracks.some((tr) => tr.isLocal));
  const hasPlays = $derived(tracks.some((tr) => Boolean(tr.playbackCount)));
  const metricHeaderLabel = $derived(
    allLocal
      ? t("main.colQuality")
      : hasLocal && hasPlays
        ? t("main.colQualityPlays")
        : t("main.colPlays"),
  );
  const canRemove = $derived(Boolean(removablePlaylistId || onRemoveTrack));

  function closeSheet() {
    sheetTrack = null;
    sheetPickPlaylist = false;
  }
</script>

<div {@attach glassRows} bind:this={containerEl} class="track-list flex flex-col gap-0.5">
  <!-- Cabecera de columnas (solo tablet/desktop) -->
  <div class="track-columns mb-1 hidden sm:flex items-center gap-3 border-b border-white/[0.06] px-3 pb-2 text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
    {#if onReorder}
      <span class="w-4 shrink-0"></span>
    {/if}
    <span class="w-6 text-center">#</span>
    <span class="flex-1">{t("main.colTitle")}</span>
    <span class="hidden md:inline w-28 shrink-0 text-right">{metricHeaderLabel}</span>
    <span class="hidden sm:inline w-[216px] shrink-0"></span>
    <span class="flex w-11 justify-end">
      <Clock3 class="h-3.5 w-3.5" />
    </span>
  </div>

  <div
    bind:this={listBodyEl}
    class="flex flex-col gap-0.5"
    style={shouldVirtualize
      ? `padding-top: ${padTop}px; padding-bottom: ${padBottom}px;`
      : undefined}
  >
    {#each renderedTracks as track, offset (`${track.id}-${startIdx + offset}`)}
      {const idx = $derived(startIdx + offset)}
      {const isCurrent = $derived(player.currentTrack?.id === track.id)}
      {const isLiked = $derived(player.likedTracks.some((tr) => tr.id === track.id))}
      {const isDownloaded = $derived(
        Boolean(
        !track.isLocal && player.downloadedTracks[track.id],
      ),
      )}
      {const thumbArt = $derived(resolveThumbnailSrc(track.artworkUrl))}
      {const fullArt = $derived(resolveMediaSrc(track.artworkUrl))}
      {const isDraggingThis = $derived(dragFromIdx === idx)}
      {const isDropTarget = $derived(dragOverIdx === idx && dragFromIdx !== null && dragFromIdx !== idx)}
      {const insertAfter = $derived(isDropTarget && dragFromIdx !== null && dragFromIdx < idx)}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div
        data-track-idx={idx}
        aria-current={isCurrent ? "true" : undefined}
        oncontextmenu={(event) => trackMenu?.open(track, event)}
        onpointerdown={(e) => {
          if (e.button !== 0 || e.pointerType !== "mouse") return;
          const target = e.target as HTMLElement;
          if (target.closest("button, a, input")) return;
          pendingDragIdx = idx;
          pendingDragStart = { x: e.clientX, y: e.clientY };
        }}
        onclick={() => {
          if (dragFromIdx !== null) return;
          onPlayTrack(track, idx);
        }}
        style={shouldVirtualize ? `height: ${rowHeight}px;` : undefined}
        class="group relative flex cursor-pointer items-center gap-2.5 sm:gap-3 rounded-xl px-2 sm:px-3 transition-all duration-150 {shouldVirtualize
          ? 'py-0'
          : 'track-row'} {isCurrent
          ? 'queue-active-row'
          : 'hover:bg-white/[0.055] active:bg-white/[0.07]'} {isDraggingThis
          ? 'opacity-40 scale-[0.99]'
          : 'opacity-100'}"
      >
        {#if isDropTarget && !insertAfter}
          <span class="bg-accent pointer-events-none absolute top-0 right-3 left-3 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]"></span>
        {/if}

        {#if onReorder}
          <button
            type="button"
            onclick={(e) => e.stopPropagation()}
            onpointerdown={(e) => {
              if (e.button !== 0 || !e.isPrimary) return;
              e.preventDefault();
              e.stopPropagation();
              dragFromIdx = idx;
              dragOverIdx = idx;
              dragState.start(track, e.clientX, e.clientY);
            }}
            title={t("main.dragReorder")}
            class="hidden sm:flex h-6 w-4 shrink-0 cursor-grab items-center justify-center text-zinc-600 opacity-0 transition hover:text-zinc-200 group-hover:opacity-100 active:cursor-grabbing"
          >
            <GripVertical class="h-3.5 w-3.5" />
          </button>
        {/if}

        <div class="hidden sm:flex w-6 shrink-0 items-center justify-center text-[12px] tabular-nums text-zinc-500">
          {#if isCurrent}
            <EqualizerBars playing={player.isPlaying} />
          {:else}
            <span class="group-hover:hidden">{idx + 1}</span>
            <Play class="hidden h-3.5 w-3.5 fill-white text-white group-hover:block" />
          {/if}
        </div>

        <div class="relative flex h-11 w-11 sm:h-10 sm:w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.06]">
          {#if thumbArt}
            <img
              src={thumbArt}
              alt={track.title}
              width={44}
              height={44}
              loading="lazy"
              decoding="async"
              onerror={(e) => {
                const img = e.currentTarget as HTMLImageElement;
                if (fullArt && img.src !== fullArt) img.src = fullArt;
              }}
              class="h-full w-full object-cover"
            />
          {:else}
            <Disc3 class="h-4 w-4 text-zinc-500" />
          {/if}
          {#if isCurrent}
            <div class="absolute inset-0 flex sm:hidden items-center justify-center bg-black/50">
              <EqualizerBars playing={player.isPlaying} />
            </div>
          {/if}
        </div>

        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5 sm:gap-2">
            <p
              class="truncate text-[13.5px] font-medium {isCurrent
                ? 'text-accent-soft'
                : 'text-zinc-100'}"
            >
              {track.title}
            </p>
            {#if track.isLocal}
              <span
                title={formatLocalAudioTooltip(track)}
                class="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-semibold tracking-wide uppercase {getAudioBadgeClasses(
                  track,
                )}"
              >
                {getTrackAudioFormat(track) ?? "Local"}
              </span>
            {/if}
            {#if !track.isLocal && track.sourcePlatform === "spotify"}
              <span class="hidden sm:inline shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold tracking-wide text-emerald-300 uppercase">
                Spotify
              </span>
            {/if}
            {#if !track.isLocal && track.sourcePlatform === "youtube"}
              <span class="hidden sm:inline shrink-0 rounded bg-red-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold tracking-wide text-red-300 uppercase">
                YT
              </span>
            {/if}
            {#if isDownloaded}
              <span
                title={t("main.downloadedOffline")}
                class="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold tracking-wide text-emerald-300"
              >
                <CheckCircle2 class="h-2.5 w-2.5" />
                <span class="hidden sm:inline">{t("main.downloadedBadge")}</span>
              </span>
            {/if}
          </div>
          <div class="flex items-center gap-1.5">
            {#if !track.isLocal}
              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  void player.openArtistByName(track.artist);
                }}
                title={t("artist.openProfile", { artist: track.artist })}
                class="truncate text-left text-[12px] text-zinc-400 transition hover:text-white hover:underline"
              >
                {track.artist}
              </button>
            {:else}
              <p class="truncate text-[12px] text-zinc-400">{track.artist}</p>
            {/if}
            {#if track.artistVerified}
              <VerifiedBadge class="h-3 w-3 shrink-0" />
            {/if}
          </div>
        </div>

        <span
          title={track.isLocal ? formatLocalAudioTooltip(track) : undefined}
          class="hidden md:inline w-28 shrink-0 truncate text-right text-[11.5px] tabular-nums text-zinc-400"
        >
          {track.isLocal
            ? formatLocalAudioQuality(track) || "Original"
            : track.playbackCount
              ? formatCompactNumber(track.playbackCount)
              : "—"}
        </span>

        <!-- Acciones desktop (hover) -->
        <div class="track-actions hidden sm:flex shrink-0 sm:w-[216px] items-center justify-end gap-0.5">
          {#if usesYouTubePlayback(track)}
            <button
              type="button"
              onclick={(e) => {
                e.stopPropagation();
                player.openSourcePicker(track);
              }}
              title={player.pinnedYouTubeVersions[track.id]
                ? t("player.versionSaved")
                : t("main.chooseYoutubeVersion")}
              aria-label={t("main.chooseYoutubeVersion")}
              class="rounded-full p-1.5 transition hover:text-white {player
                .pinnedYouTubeVersions[track.id]
                ? 'text-emerald-400'
                : 'text-zinc-500 opacity-0 group-hover:opacity-100'}"
            >
              <AudioLines class="h-4 w-4" />
            </button>
          {/if}

          <button
            type="button"
            onclick={(e) => {
              e.stopPropagation();
              player.toggleLikeTrack(track);
            }}
            title={isLiked ? t("player.likeRemove") : t("player.likeAdd")}
            class="rounded-full p-1.5 transition active:scale-90 {isLiked
              ? 'text-accent'
              : 'text-zinc-500 opacity-0 hover:text-white group-hover:opacity-100'}"
          >
            <Heart class="h-4 w-4" fill={isLiked ? "currentColor" : "none"} />
          </button>

          <AddToPlaylistMenu {track} />

          {#if !track.isLocal}
            <button
              type="button"
              onclick={(e) => {
                e.stopPropagation();
                void player.downloadTrack(track);
              }}
              title={isDownloaded
                ? t("main.downloadedOffline")
                : t("main.download")}
              aria-label={isDownloaded
                ? t("main.downloadedOffline")
                : t("main.download")}
              class="rounded-full p-1.5 transition hover:text-white {isDownloaded
                ? 'text-emerald-400'
                : 'text-zinc-500 opacity-0 group-hover:opacity-100'}"
            >
              {#if isDownloaded}
                <CheckCircle2 class="h-4 w-4" />
              {:else}
                <Download class="h-4 w-4" />
              {/if}
            </button>
          {/if}

          <button
            type="button"
            onclick={(e) => {
              e.stopPropagation();
              player.playNextInQueue(track);
            }}
            title={t("main.playNext")}
            aria-label={t("main.playNext")}
            class="rounded-full p-1.5 text-zinc-500 opacity-0 transition hover:text-white group-hover:opacity-100"
          >
            <ListStart class="h-4 w-4" />
          </button>

          <button
            type="button"
            onclick={(e) => {
              e.stopPropagation();
              player.addToQueue(track);
            }}
            title={t("main.addToQueue")}
            class="rounded-full p-1.5 text-zinc-500 opacity-0 transition hover:text-white group-hover:opacity-100"
          >
            <ListPlus class="h-4 w-4" />
          </button>

          {#if canRemove}
            <button
              type="button"
              onclick={(e) => {
                e.stopPropagation();
                if (onRemoveTrack) {
                  onRemoveTrack(track.id);
                } else if (removablePlaylistId) {
                  player.removeTrackFromPlaylist(removablePlaylistId, track.id);
                }
              }}
              title={t("main.remove")}
              class="rounded-full p-1.5 text-zinc-500 opacity-0 transition hover:text-red-400 group-hover:opacity-100"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          {/if}
        </div>

        <span class="shrink-0 text-right text-[11px] sm:text-[12px] sm:w-11 tabular-nums text-zinc-500 sm:text-zinc-400">
          {formatDuration(track.durationMs)}
        </span>

        <!-- Acciones táctiles en móvil -->
        <div class="flex sm:hidden shrink-0 items-center">
          {#if isLiked}
            <Heart
              class="text-accent mr-0.5 h-3.5 w-3.5 shrink-0"
              fill="currentColor"
            />
          {/if}
          <button
            type="button"
            aria-label={t("main.trackOptions")}
            onclick={(e) => {
              e.stopPropagation();
              sheetPickPlaylist = false;
              sheetTrack = track;
            }}
            class="flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 transition active:bg-white/10 active:text-white"
          >
            <MoreVertical class="h-4 w-4" />
          </button>
        </div>

        {#if isDropTarget && insertAfter}
          <span class="bg-accent pointer-events-none absolute right-3 bottom-0 left-3 z-10 h-[2px] rounded-full shadow-[0_0_8px_var(--sc-accent)]"></span>
        {/if}
      </div>
    {/each}
  </div>
</div>

{#if enableContextMenu}
  <TrackContextMenu bind:this={trackMenu} />
{/if}

<!-- Hoja de acciones táctil para móvil (portal a document.body) -->
{#if sheetTrack}
  {const st = $derived(sheetTrack)}
  {const sheetLiked = $derived(player.likedTracks.some((tr) => tr.id === st.id))}
  {const sheetArt = $derived(resolveThumbnailSrc(st.artworkUrl))}
  {const sheetPinned = $derived(Boolean(player.pinnedYouTubeVersions[st.id]))}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    {@attach portal}
    data-bodo-track-sheet="open"
    class="animate-backdrop-fade fixed inset-0 z-[120] flex items-end justify-center bg-black/70 backdrop-blur-sm sm:hidden"
    onclick={closeSheet}
  >
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      {@attach glassSurface} class="bodo-modal animate-overlay-up max-h-[85dvh] w-full overflow-y-auto rounded-t-3xl border-t border-white/[0.12] px-4 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl"
      onclick={(e) => e.stopPropagation()}
    >
      <div class="mx-auto mb-3.5 h-1 w-10 rounded-full bg-white/20"></div>

      <div class="flex items-center gap-3 border-b border-white/[0.07] pb-3.5">
        <div class="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-zinc-800 ring-1 ring-white/10">
          {#if sheetArt}
            <img
              src={sheetArt}
              alt={st.title}
              class="h-full w-full object-cover"
            />
          {:else}
            <Disc3 class="h-5 w-5 text-zinc-500" />
          {/if}
        </div>
        <div class="min-w-0 flex-1">
          <p class="truncate text-[14px] font-bold text-white">{st.title}</p>
          <p class="truncate text-[12px] text-zinc-400">
            {st.artist} · {formatDuration(st.durationMs)}
          </p>
        </div>
        <button
          type="button"
          onclick={closeSheet}
          aria-label={t("common.close")}
          class="rounded-full p-1.5 text-zinc-400 active:bg-white/10 active:text-white"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      {#if sheetPickPlaylist}
        <div class="mt-3 flex flex-col gap-1">
          <div class="mb-1 flex items-center justify-between px-1">
            <span class="text-[11px] font-bold tracking-wider text-zinc-400 uppercase">
              {t("menu.addToPlaylist")}
            </span>
            <button
              type="button"
              onclick={() => (sheetPickPlaylist = false)}
              class="text-[12px] font-semibold text-zinc-300"
            >
              {t("common.back")}
            </button>
          </div>
          <div class="max-h-52 overflow-y-auto">
            {#each player.playlists as pl (pl.id)}
              {const alreadyIn = $derived(pl.tracks.some((tr) => tr.id === st.id))}
              <button
                type="button"
                onclick={() => {
                  if (alreadyIn) {
                    player.removeTrackFromPlaylist(pl.id, st.id);
                  } else {
                    player.addTrackToPlaylist(pl.id, st);
                  }
                  closeSheet();
                }}
                class="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-3 text-left text-[13.5px] font-medium text-zinc-100 active:bg-white/10"
              >
                <span class="truncate">{pl.name}</span>
                {#if alreadyIn}
                  <Check
                    class="text-accent h-4 w-4 shrink-0"
                    strokeWidth={3}
                  />
                {/if}
              </button>
            {/each}
          </div>
          <button
            type="button"
            onclick={() => {
              closeSheet();
              player.openCreateModal("menu");
            }}
            class="text-accent-soft mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[13.5px] font-semibold active:bg-white/10"
          >
            <FolderPlus class="h-4 w-4" />
            {t("nav.newPlaylist")}
          </button>
        </div>
      {:else}
        <div class="mt-2 flex flex-col gap-0.5">
          <button
            type="button"
            onclick={() => {
              player.toggleLikeTrack(st);
              closeSheet();
            }}
            class="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
          >
            <Heart
              class="h-4.5 w-4.5 {sheetLiked ? 'text-accent' : 'text-zinc-400'}"
              fill={sheetLiked ? "currentColor" : "none"}
            />
            <span>
              {sheetLiked ? t("player.likeRemove") : t("player.likeAdd")}
            </span>
          </button>

          {#if usesYouTubePlayback(st)}
            <button
              type="button"
              onclick={() => {
                closeSheet();
                player.openSourcePicker(st);
              }}
              class="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
            >
              <AudioLines
                class="h-4.5 w-4.5 {sheetPinned
                  ? 'text-emerald-400'
                  : 'text-zinc-400'}"
              />
              <span>
                {sheetPinned
                  ? t("main.changeSavedVersion")
                  : t("main.chooseYoutubeVersion")}
              </span>
            </button>
          {/if}

          <button
            type="button"
            onclick={() => {
              player.playNextInQueue(st);
              closeSheet();
            }}
            class="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
          >
            <ListStart class="h-4.5 w-4.5 text-zinc-400" />
            <span>{t("main.playNext")}</span>
          </button>

          <button
            type="button"
            onclick={() => {
              player.addToQueue(st);
              closeSheet();
            }}
            class="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
          >
            <ListPlus class="h-4.5 w-4.5 text-zinc-400" />
            <span>{t("main.addToQueue")}</span>
          </button>

          {#if !st.isLocal}
            <button
              type="button"
              onclick={() => {
                closeSheet();
                void player.downloadTrack(st);
              }}
              class="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
            >
              <Download class="h-4.5 w-4.5 text-zinc-400" />
              <span>{t("main.download")}</span>
            </button>
          {/if}

          <button
            type="button"
            onclick={() => (sheetPickPlaylist = true)}
            class="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-zinc-100 active:bg-white/10"
          >
            <Plus class="h-4.5 w-4.5 text-zinc-400" />
            <span>{t("menu.addToPlaylist")}</span>
          </button>

          {#if canRemove}
            <button
              type="button"
              onclick={() => {
                if (onRemoveTrack) {
                  onRemoveTrack(st.id);
                } else if (removablePlaylistId) {
                  player.removeTrackFromPlaylist(removablePlaylistId, st.id);
                }
                closeSheet();
              }}
              class="flex w-full items-center gap-3.5 rounded-xl px-3 py-3 text-left text-[14px] font-medium text-red-300 active:bg-red-500/15"
            >
              <Trash2 class="h-4.5 w-4.5" />
              <span>{t("main.removeFromList")}</span>
            </button>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}
