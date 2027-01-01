<script lang="ts">
  import { glassSurface, glassRows } from "../services/glassSurfaces";
  import { mountFloatingMenu } from "../services/floatingPosition";
  import GlassAction from "./GlassAction.svelte";
  import {
    BookmarkPlus,
    Check,
    CheckCircle2,
    ChevronDown,
    Download,
    FolderOpen,
    FolderPlus,
    ListMusic,
    Loader2,
    Play,
    RefreshCw,
    Search,
    Shuffle,
    Trash2,
    X,
  } from "@lucide/svelte";
  import { formatTrackCount, t } from "../i18n/i18n.svelte";
  import { safeCssUrl } from "../services/colorUtils";
  import {
    formatTotalDuration,
    getTrackAudioFormat,
    pickLocalAudioFiles,
    resolveMediaSrc,
    resolveThumbnailSrc,
  } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import type { Playlist } from "../types/music";
  import { filterAndSortTracks, type PlaylistSortMode } from "./playlistUtils";
  import TrackTable from "./TrackTable.svelte";
  import VerifiedBadge from "./VerifiedBadge.svelte";

  interface Props {
    playlist: Playlist;
  }

  let { playlist }: Props = $props();

  let filterText = $state("");
  let sortMode = $state<PlaylistSortMode>("original");
  let sortMenuOpen = $state(false);
  let sortMenuEl = $state<HTMLDivElement>();
  let sortButton = $state<HTMLButtonElement>();
  $effect(() => {
    if (sortMenuOpen && sortMenuEl && sortButton) {
      return mountFloatingMenu(sortMenuEl, sortButton, "bottom", () => { sortMenuOpen = false; });
    }
  });
  let onlyDownloaded = $state(false);

  const sortOptions: { id: PlaylistSortMode; labelKey: "main.sortOriginal" | "main.sortTitle" | "main.sortArtist" | "main.sortDuration" | "main.sortPlays" }[] = [
    { id: "original", labelKey: "main.sortOriginal" },
    { id: "title", labelKey: "main.sortTitle" },
    { id: "artist", labelKey: "main.sortArtist" },
    { id: "duration", labelKey: "main.sortDuration" },
    { id: "plays", labelKey: "main.sortPlays" },
  ];

  const activeSortLabel = $derived(
    t(sortOptions.find((o) => o.id === sortMode)?.labelKey ?? "main.sortOriginal"),
  );

  // Reset filters when switching playlists
  $effect(() => {
    void playlist.id;
    filterText = "";
    sortMode = "original";
    sortMenuOpen = false;
    onlyDownloaded = false;
  });

  const isSyncing = $derived(player.isSyncingPlaylistId === playlist.id);
  const totalMs = $derived(
    playlist.tracks.reduce((sum, tr) => sum + (tr.durationMs || 0), 0),
  );
  const isFiltered = $derived(
    filterText.trim().length > 0 || sortMode !== "original" || onlyDownloaded,
  );
  const downloadedCount = $derived(
    playlist.tracks.filter(
      (tr) => !tr.isLocal && Boolean(player.downloadedTracks[tr.id]),
    ).length,
  );
  const coverArt = $derived(resolveMediaSrc(playlist.artworkUrl));
  const coverGlowArtCss = $derived(
    safeCssUrl(resolveThumbnailSrc(playlist.artworkUrl) ?? coverArt),
  );
  const localFormats = $derived(
    Array.from(
      new Set(
        playlist.tracks
          .filter((tr) => tr.isLocal)
          .map((tr) => getTrackAudioFormat(tr))
          .filter((f): f is string => Boolean(f)),
      ),
    ).slice(0, 3),
  );

  const filteredTracks = $derived(
    filterAndSortTracks(playlist.tracks, {
      query: filterText,
      sortMode,
      onlyDownloaded,
      downloadedIds: player.downloadedTracks,
    }),
  );

  async function handleAddLocalToPlaylist() {
    const paths = await pickLocalAudioFiles();
    if (paths.length > 0) {
      await player.importLocalFilesToLibrary(paths, playlist.id);
    }
  }
</script>

<div class="flex flex-col gap-6 pb-8">
  <!-- Cabecera de playlist -->
  <div {@attach glassSurface} class="bodo-surface-card collection-hero playlist-hero relative flex flex-col sm:flex-row items-center sm:items-end text-center sm:text-left gap-4 sm:gap-6 overflow-hidden rounded-2xl p-4 sm:p-6 ring-1 ring-white/[0.06]">
    {#if player.settings.ambientGlow && coverGlowArtCss}
      <div
        class="pointer-events-none absolute -inset-6 scale-110 bg-cover bg-center opacity-28 blur-3xl transition-opacity duration-500"
        style="background-image: {coverGlowArtCss};"
      ></div>
    {/if}
    <div
      class="collection-scrim pointer-events-none absolute inset-0"
      style="background: linear-gradient(to top, color-mix(in srgb, var(--bodo-surface) 82%, transparent), color-mix(in srgb, var(--bodo-surface) 38%, transparent) 55%, transparent);"
    ></div>

    <div class="cover-glass relative z-10 flex h-36 w-36 sm:h-44 sm:w-44 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-zinc-800/80 shadow-2xl ring-1 ring-white/10">
      {#if coverArt}
        <img
          src={coverArt}
          alt={playlist.name}
          class="h-full w-full object-cover"
        />
      {:else}
        <ListMusic class="h-14 w-14 text-zinc-600" />
      {/if}
    </div>

    <div class="relative z-10 flex min-w-0 w-full flex-1 flex-col items-center sm:items-start gap-2">
      <span class="text-accent-soft text-[11px] font-bold tracking-[0.14em] uppercase">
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
      <h1 class="text-[22px] sm:text-4xl font-extrabold leading-tight tracking-tight text-white">
        {playlist.name}
      </h1>
      {#if playlist.description}
        <p class="line-clamp-2 max-w-2xl text-[12.5px] sm:text-[13px] text-zinc-200/80">
          {playlist.description}
        </p>
      {/if}
      <div class="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-[12px] sm:text-[12.5px] text-zinc-200">
        <span class="inline-flex items-center gap-1 font-semibold text-white">
          {playlist.creator || "SoundCloud"}
          {#if playlist.creatorVerified}
            <VerifiedBadge class="h-3.5 w-3.5" />
          {/if}
        </span>
        <span class="text-zinc-400">·</span>
        <span>{formatTrackCount(playlist.tracks.length)}</span>
        {#if totalMs > 0}
          <span class="text-zinc-400">·</span>
          <span class="text-zinc-300">{formatTotalDuration(totalMs)}</span>
        {/if}
        {#if localFormats.length > 0}
          <span class="text-zinc-400">·</span>
          <span class="rounded-md bg-white/[0.08] px-2 py-0.5 text-[10.5px] font-semibold tracking-wide text-zinc-200 uppercase">
            {localFormats.join(" · ")}
          </span>
        {/if}
      </div>

      <div class="collection-actions mt-2 flex flex-wrap items-center justify-center sm:justify-start gap-2">
        <button
          type="button"
          disabled={playlist.tracks.length === 0}
          onclick={() => player.playPlaylist(playlist, 0, false)}
          class="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2 text-[13px] font-bold text-white transition-all hover:scale-[1.03] active:scale-[0.97] disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-zinc-500 disabled:shadow-none disabled:hover:scale-100"
        >
          <Play class="h-4 w-4 fill-current" />
          {t("player.play")}
        </button>

        <button
          type="button"
          disabled={playlist.tracks.length === 0}
          onclick={() => player.playPlaylist(playlist, undefined, true)}
          class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.1] px-4 py-2 text-[12.5px] font-semibold text-white backdrop-blur transition hover:bg-white/[0.16] active:scale-[0.97] disabled:cursor-not-allowed disabled:bg-white/[0.05] disabled:text-zinc-500"
        >
          <Shuffle class="h-3.5 w-3.5" />
          {t("player.shuffle")}
        </button>

        {#if playlist.isRemotePreview}
          <button
            type="button"
            disabled={playlist.tracks.length === 0}
            onclick={player.saveRemotePreviewToLibrary}
            class="accent-soft-bg accent-border text-accent-soft inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-[12.5px] font-semibold transition hover:text-white disabled:opacity-50"
          >
            <BookmarkPlus class="h-3.5 w-3.5" />
            {t("main.saveToLibrary")}
          </button>
        {:else}
          <button
            type="button"
            aria-busy={player.isImportingLocal}
            disabled={player.isImportingLocal}
            onclick={() => void handleAddLocalToPlaylist()}
            class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.1] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 backdrop-blur transition hover:bg-white/[0.16] disabled:opacity-60"
          >
            <GlassAction busy={player.isImportingLocal} label={t("main.localMusic")}>
              {#if player.isImportingLocal}
                <Loader2 class="h-3.5 w-3.5 animate-spin" />
              {:else}
                <FolderPlus class="h-3.5 w-3.5" />
              {/if}
            </GlassAction>
          </button>

          {#if playlist.tracks.some((tr) => !tr.isLocal)}
            <div class="split-download inline-flex items-center overflow-hidden rounded-full bg-white/[0.1] backdrop-blur">
              <button
                type="button"
                disabled={Boolean(player.downloadProgress?.active)}
                onclick={() => void player.downloadPlaylist(playlist, false)}
                class="inline-flex items-center gap-1.5 px-3.5 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.08] disabled:opacity-60"
              >
                {#if player.downloadProgress?.active}
                  <Loader2 class="h-3.5 w-3.5 animate-spin" />
                {:else}
                  <Download class="h-3.5 w-3.5" />
                {/if}
                {t("main.download")}
              </button>
              <button
                type="button"
                disabled={Boolean(player.downloadProgress?.active)}
                onclick={() => void player.downloadPlaylist(playlist, true)}
                title={t("downloads.chooseFolder")}
                aria-label={t("downloads.chooseFolder")}
                class="border-l border-white/[0.1] px-2.5 py-2 text-zinc-200 transition hover:bg-white/[0.08] disabled:opacity-60"
              >
                <FolderOpen class="h-3.5 w-3.5" />
              </button>
            </div>
          {/if}

          {#if playlist.sourceUrl || playlist.localFolderPath}
            <button
              type="button"
              disabled={isSyncing}
              title={playlist.localFolderPath ?? undefined}
              onclick={() => void player.syncPlaylist(playlist.id)}
              class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.1] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 backdrop-blur transition hover:bg-white/[0.16] disabled:opacity-60"
            >
              <RefreshCw
                class="h-3.5 w-3.5 {isSyncing ? 'animate-spin' : ''}"
              />
              {isSyncing ? t("main.syncing") : t("main.sync")}
            </button>
          {/if}

          <button
            type="button"
            onclick={() => player.deletePlaylist(playlist.id)}
            class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-2 text-[12.5px] font-medium text-zinc-300 backdrop-blur transition hover:bg-red-500/20 hover:text-red-300"
          >
            <Trash2 class="h-3.5 w-3.5" />
            {t("main.delete")}
          </button>
        {/if}
      </div>
    </div>
  </div>

  <!-- Aviso de antiguo límite de 100 canciones en Spotify -->
  {#if playlist.sourcePlatform === "spotify" && playlist.truncatedAtLimit}
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-[12.5px] text-emerald-100">
      <span>{t("main.spotifyLimitNotice")}</span>
      <button
        type="button"
        disabled={isSyncing}
        onclick={() => void player.syncPlaylist(playlist.id)}
        class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-500 px-3.5 py-1.5 text-[12px] font-bold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
      >
        <RefreshCw class="h-3.5 w-3.5 {isSyncing ? 'animate-spin' : ''}" />
        {isSyncing ? t("main.syncing") : t("main.syncAllNow")}
      </button>
    </div>
  {/if}

  <!-- Filtro, ordenamiento y pista sobre reordenar -->
  {#if playlist.tracks.length > 0}
    <div class="collection-tools flex flex-wrap items-center justify-between gap-2.5">
      <div class="flex flex-wrap items-center gap-2 w-full sm:w-auto">
        <div class="relative w-full sm:w-64">
          <Search class="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            bind:value={filterText}
            placeholder={t("main.filterPlaylist")}
            class="bodo-input h-9 w-full rounded-full pr-8 pl-9 text-[12.5px] text-zinc-100 placeholder-zinc-500 ring-1 ring-white/[0.06] outline-none transition focus:ring-[var(--sc-accent)]/50"
          />
          {#if filterText}
            <button
              type="button"
              onclick={() => (filterText = "")}
              aria-label={t("main.filterClear")}
              class="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-0.5 text-zinc-400 hover:text-white"
            >
              <X class="h-3.5 w-3.5" />
            </button>
          {/if}
        </div>

        <div class="relative">
          <button
            type="button"
            bind:this={sortButton}
            aria-haspopup="listbox"
            aria-expanded={sortMenuOpen}
            aria-label={t("main.sortLabel")}
            onclick={() => (sortMenuOpen = !sortMenuOpen)}
            class="bodo-input inline-flex h-9 items-center gap-2 rounded-full pr-3 pl-3.5 text-[12px] font-medium text-zinc-100 ring-1 ring-white/[0.08] outline-none transition hover:bg-white/[0.09] focus:ring-[var(--sc-accent)]/50"
          >
            <span>{activeSortLabel}</span>
            <ChevronDown
              class="h-3.5 w-3.5 text-zinc-400 transition-transform duration-150 {sortMenuOpen
                ? 'rotate-180 text-white'
                : ''}"
            />
          </button>

          {#if sortMenuOpen}
            <div
              bind:this={sortMenuEl}
              popover="manual"
              role="listbox"
              aria-label={t("main.sortLabel")}
              {@attach glassSurface} {@attach glassRows} class="bodo-floating-menu anchored-menu animate-menu-pop w-48 rounded-2xl border border-white/[0.12] p-1.5 shadow-2xl"
            >
              {#each sortOptions as opt (opt.id)}
                {const selected = $derived(sortMode === opt.id)}
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onclick={() => {
                    sortButton?.focus({ preventScroll: true });
                    sortMode = opt.id;
                    sortMenuOpen = false;
                  }}
                  class="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[12.5px] font-medium transition {selected
                    ? 'accent-soft-bg text-white'
                    : 'text-zinc-200 hover:bg-white/[0.08] hover:text-white'}"
                >
                  <span>{t(opt.labelKey)}</span>
                  {#if selected}
                    <Check class="text-accent h-3.5 w-3.5 shrink-0" strokeWidth={2.5} />
                  {/if}
                </button>
              {/each}
            </div>
          {/if}
        </div>

        {#if downloadedCount > 0}
          <button
            type="button"
            onclick={() => (onlyDownloaded = !onlyDownloaded)}
            class="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold ring-1 transition {onlyDownloaded
              ? 'bg-emerald-500/20 text-emerald-200 ring-emerald-500/40'
              : 'bg-white/[0.05] text-zinc-300 ring-white/[0.06] hover:bg-white/[0.1]'}"
          >
            <CheckCircle2 class="h-3.5 w-3.5" />
            <span>{t("main.onlyDownloaded")} ({downloadedCount})</span>
          </button>
        {/if}
      </div>

      {#if !playlist.isRemotePreview && !isFiltered && playlist.tracks.length > 1}
        <span class="hidden lg:inline text-[11.5px] text-zinc-500">
          {t("main.dragHint")}
        </span>
      {/if}
    </div>
  {/if}

  <!-- Lista de pistas -->
  {#if player.isLoadingRemotePlaylist && playlist.tracks.length === 0}
    <div class="flex flex-col items-center justify-center gap-3 py-16 text-zinc-400">
      <Loader2 class="text-accent h-7 w-7 animate-spin" />
      <p class="text-[13px]">{t("main.loadingSoundCloud")}</p>
    </div>
  {:else if filteredTracks.length === 0}
    <div class="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] px-6 py-16 text-center">
      <ListMusic class="mb-3 h-9 w-9 text-zinc-600" />
      <p class="text-[14px] font-semibold text-zinc-200">
        {isFiltered ? t("main.noFilterMatches") : t("main.emptyPlaylist")}
      </p>
      {#if !isFiltered && !playlist.isRemotePreview}
        <div class="mt-4 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onclick={() => void handleAddLocalToPlaylist()}
            class="bg-accent accent-shadow inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-bold text-white transition active:scale-95"
          >
            <FolderPlus class="h-3.5 w-3.5" />
            {t("main.addLocalMusic")}
          </button>
          <button
            type="button"
            onclick={() => {
              const input = document.querySelector<HTMLInputElement>(
                '[data-global-search="true"]',
              );
              if (input) {
                input.focus();
              } else {
                player.setActiveView("search");
              }
            }}
            class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.14]"
          >
            <Search class="h-3.5 w-3.5" />
            {t("main.searchSongs")}
          </button>
        </div>
      {/if}
    </div>
  {:else}
    <TrackTable
      tracks={filteredTracks}
      removablePlaylistId={playlist.isRemotePreview ? undefined : playlist.id}
      onReorder={!playlist.isRemotePreview && !isFiltered
        ? (from, to) => player.reorderPlaylistTracks(playlist.id, from, to)
        : undefined}
      onPlayTrack={(track) => {
        const realIndex = playlist.tracks.findIndex((tr) => tr.id === track.id);
        player.playPlaylist(playlist, realIndex >= 0 ? realIndex : 0, false);
      }}
    />
  {/if}
</div>
