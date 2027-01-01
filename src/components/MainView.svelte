<script lang="ts">
  import { glassSurface } from "../services/glassSurfaces";
  import GlassAction from "./GlassAction.svelte";
  import { glassTabs } from "../services/glassMotion";
  import LiquidLens from "./LiquidLens.svelte";
  import {
    FolderOpen,
    FolderPlus,
    Heart,
    Link2,
    ListMusic,
    Loader2,
    Music2,
    Play,
    Plus,
    Search,
  } from "@lucide/svelte";
  import { formatTrackCount, t } from "../i18n/i18n.svelte";
  import {
    isImportableUrl,
    pickLocalAudioFiles,
    pickLocalAudioFolder,
    resolveMediaSrc,
    resolveThumbnailSrc,
  } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import ArtistView from "./ArtistView.svelte";
  import HomeView from "./HomeView.svelte";
  import PlaylistCard from "./PlaylistCard.svelte";
  import PlaylistDetailView from "./PlaylistDetailView.svelte";
  import SettingsView from "./SettingsView.svelte";
  import StatsView from "./StatsView.svelte";
  import TrackTable from "./TrackTable.svelte";
  import SearchArtists from "./SearchArtists.svelte";
  import { discoveryResults } from "../services/discoveryResults.svelte";
  import { searchArtists } from "../utils/searchArtists";
  import YouTubeDiscoveryResults from "./YouTubeDiscoveryResults.svelte";

  type SearchFilterTab = "all" | "artists" | "tracks" | "playlists";
  let searchTab = $state<SearchFilterTab>("all");
  let localFilter = $state("");
  let homeGenre = $state.raw<import("svelte").ComponentProps<typeof HomeView>["selectedGenre"]>(null);
  let scrollArea: HTMLDivElement;
  let previousView = "";
  let artistFromSearch = $state(false);
  let searchScroll = 0;
  const discovery = discoveryResults(() => player.submittedSearchQuery);
  const artists = $derived.by(() => {
    if (searchTab === "tracks" || searchTab === "playlists") return [];
    const hits = searchArtists(player.submittedSearchQuery, discovery.results, player.searchResults);
    return hits.slice(0, searchTab === "artists" ? 12 : 4);
  });
  const showSongs = $derived(searchTab === "all" || searchTab === "tracks");
  const showPlaylists = $derived(searchTab === "all" || searchTab === "playlists");

  // Keep the current search and its scroll position when returning from a profile.
  $effect.pre(() => {
    const view = player.activeView;
    if (view === "search") {
      void player.submittedSearchQuery;
      void searchTab;
    }
    if (view === "artist" && previousView !== "artist") {
      artistFromSearch = previousView === "search";
      if (artistFromSearch) searchScroll = scrollArea?.scrollTop ?? 0;
    }
    const restore = view === "search" && previousView === "artist" && artistFromSearch;
    previousView = view;
    const frame = requestAnimationFrame(() => {
      if (scrollArea) scrollArea.scrollTop = restore ? searchScroll : 0;
    });
    return () => cancelAnimationFrame(frame);
  });

  $effect(() => {
    void player.submittedSearchQuery;
    searchTab = "all";
  });

  const searchLibMatches = $derived.by(() => {
    const q = player.submittedSearchQuery.toLowerCase();
    if (!q || isImportableUrl(q)) return { playlists: [], tracks: [] };
    const playlists = player.playlists.filter((p) =>
      p.name.toLowerCase().includes(q),
    );
    const seen = new Set<string>();
    const tracks = [...player.likedTracks, ...player.localTracks].filter((tr) => {
      if (seen.has(tr.id)) return false;
      const match =
        [tr.title, tr.artist, `${tr.artist} ${tr.title}`, `${tr.title} ${tr.artist}`]
          .some((value) => value.toLowerCase().includes(q));
      if (match) seen.add(tr.id);
      return match;
    });
    return { playlists: playlists.slice(0, 5), tracks: tracks.slice(0, 6) };
  });

  const hasLibrary = $derived((showSongs && searchLibMatches.tracks.length > 0)
    || (showPlaylists && searchLibMatches.playlists.length > 0));
  const hasResults = $derived(hasLibrary || artists.length > 0
    || (showSongs && (discovery.results?.songs?.length || player.searchResults?.tracks.length))
    || (showPlaylists && player.searchResults?.playlists.length));
  const catalogError = $derived(searchTab !== "playlists" && discovery.results &&
    (discovery.results.songs === null || (searchTab !== "tracks" && discovery.results.artists === null)));

  const likedCovers = $derived(player.likedTracks.slice(0, 8)
    .map(track => resolveThumbnailSrc(track.artworkUrl))
    .filter((url): url is string => Boolean(url)).slice(0, 2));

  const selectedPlaylist = $derived(
    player.playlists.find((p) => p.id === player.selectedPlaylistId) ??
      (player.remotePreviewPlaylist?.id === player.selectedPlaylistId
        ? player.remotePreviewPlaylist
        : null),
  );

  const filteredLocalTracks = $derived(
    localFilter.trim()
      ? player.localTracks.filter(
          (tr) =>
            tr.title.toLowerCase().includes(localFilter.toLowerCase()) ||
            tr.artist.toLowerCase().includes(localFilter.toLowerCase()),
        )
      : player.localTracks,
  );

  const viewKey = $derived(
    `${player.activeView}-${player.selectedPlaylistId ?? "root"}`,
  );

  async function handleImportLocalFiles() {
    const paths = await pickLocalAudioFiles();
    if (paths.length > 0) {
      await player.importLocalFilesToLibrary(paths);
    }
  }

  async function handleImportLocalFolder() {
    const paths = await pickLocalAudioFolder();
    if (paths.length > 0) {
      await player.importLocalFilesToLibrary(paths);
    }
  }
</script>

<main
  data-liquid-panel="main"
  class="bodo-main flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
>
  <div bind:this={scrollArea} class="bodo-main-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3 md:px-5 md:py-4">
  {#key viewKey}
    <div class="animate-view-enter flex flex-col">
      <!-- VISTA INICIO -->
      {#if player.activeView === "home"}
        <HomeView bind:selectedGenre={homeGenre} />
      {/if}

      <!-- VISTA BUSCAR -->
      {#if player.activeView === "search"}
        <div class="flex flex-col gap-6 pb-8">
          <div {@attach glassSurface} class="glass-heading flex flex-wrap items-center justify-between gap-3">
            <h1 class="min-w-0 max-w-full truncate text-2xl font-bold tracking-tight text-white" title={player.submittedSearchQuery}>
              {player.submittedSearchQuery
                ? t("main.searchResultsFor", { query: player.submittedSearchQuery })
                : t("nav.search")}
            </h1>

            {#if player.submittedSearchQuery}
              <div {@attach glassTabs} class="search-filters relative isolate flex flex-wrap items-center gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
                <LiquidLens />
                {#each (["all", "artists", "tracks", "playlists"] as SearchFilterTab[]) as tabId (tabId)}
                  {const active = $derived(searchTab === tabId)}
                  <button
                    type="button"
                    aria-pressed={active}
                    onclick={() => (searchTab = tabId)}
                    class="rounded-full px-3 py-1 text-[12px] font-semibold transition {active
                      ? 'bg-accent text-white shadow'
                      : 'text-zinc-400 hover:text-white'}"
                  >
                    {tabId === "all"
                      ? t("search.tabAll")
                      : tabId === "artists"
                        ? t("search.tabArtists")
                        : tabId === "tracks"
                          ? t("search.tabTracks")
                          : t("search.tabPlaylists")}
                  </button>
                {/each}
              </div>
            {/if}
          </div>

          {#if isImportableUrl(player.searchQuery)}
            <div class="accent-soft-bg accent-border flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
              <div class="min-w-0">
                <p class="text-[13px] font-semibold text-white">
                  {t("main.detectedLink")}
                </p>
                <p class="truncate text-[12px] text-zinc-300">
                  {player.searchQuery}
                </p>
              </div>
              <button
                type="button"
                onclick={() => void player.importFromUrl(player.searchQuery)}
                class="bg-accent shrink-0 rounded-full px-4 py-1.5 text-[12.5px] font-bold text-white"
              >
                {t("main.importNow")}
              </button>
            </div>
          {/if}

          {#if searchTab === "artists" && discovery.loading && !artists.length}
            <div class="skeleton-shimmer h-20 rounded-2xl" role="status"><span class="sr-only">{t("common.loading")}</span></div>
          {/if}
          <SearchArtists {artists} />

          {#if hasLibrary}
            <section>
              <h2 class="mb-3 text-[17px] font-bold text-white">
                {t("search.inYourLibrary")}
              </h2>
              {#if showPlaylists && searchLibMatches.playlists.length > 0}
                <div class="mb-3 flex flex-wrap gap-2">
                  {#each searchLibMatches.playlists as pl (pl.id)}
                    {const art = $derived(resolveThumbnailSrc(pl.artworkUrl))}
                    <button
                      type="button"
                      onclick={() => player.openPlaylist(pl.id)}
                      class="bodo-surface-card flex items-center gap-2.5 rounded-xl pr-3.5 ring-1 ring-white/[0.06] transition hover:bg-white/[0.09]"
                    >
                      <div class="flex h-10 w-10 items-center justify-center overflow-hidden rounded-l-xl bg-zinc-800">
                        {#if art}
                          <img src={art} alt={pl.name} class="h-full w-full object-cover" />
                        {:else}
                          <ListMusic class="h-4 w-4 text-zinc-500" />
                        {/if}
                      </div>
                      <span class="max-w-[180px] truncate text-[12.5px] font-semibold text-white">
                        {pl.name}
                      </span>
                    </button>
                  {/each}
                </div>
              {/if}
              {#if showSongs && searchLibMatches.tracks.length > 0}
                <TrackTable
                  tracks={searchLibMatches.tracks}
                  enableContextMenu
                  onPlayTrack={(track) =>
                    player.playTrack(track, searchLibMatches.tracks)}
                />
              {/if}
            </section>
          {/if}

          {#if player.submittedSearchQuery && showSongs && (discovery.loading || discovery.results?.songs?.length)}
            <YouTubeDiscoveryResults {discovery} heading="YouTube Music" />
          {/if}
          {#if catalogError}
            <div class="bodo-surface-card flex items-center justify-between gap-3 rounded-xl p-3 text-[13px] text-zinc-200" role="status">
              <span>{t(hasResults ? "home.youtubePartial" : "home.youtubeError")}</span>
              <button type="button" class="shrink-0 rounded-full bg-white/10 px-3 py-1.5 hover:bg-white/20" onclick={discovery.refresh}>{t("main.retry")}</button>
            </div>
          {/if}

          {#if player.isSearching}
            <div class="flex flex-col items-center justify-center gap-2 py-4 text-zinc-400">
              <Loader2 class="text-accent h-7 w-7 animate-spin" />
              <p class="text-[13px]">{t("main.searchingSoundCloud")}</p>
            </div>
          {:else if player.searchError}
            <div class="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
              {player.searchError}
              <button type="button" class="ml-2 font-semibold underline" onclick={() => void player.runSearch(player.submittedSearchQuery)}>{t("main.retry")}</button>
            </div>
          {:else if !player.submittedSearchQuery && !isImportableUrl(player.searchQuery)}
            <div class="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] py-16 text-center">
              <Search class="mb-3 h-9 w-9 text-zinc-600" />
              <p class="text-[14px] font-semibold text-zinc-200">
                {t("main.searchEmptyTitle")}
              </p>
              <p class="mt-1 max-w-sm text-[12.5px] text-zinc-500">
                {t("main.searchEmptyBody")}
              </p>
            </div>
          {:else if player.searchResults && player.submittedSearchQuery}
            {const results = $derived(player.searchResults)}

            {#if showPlaylists && results.playlists.length > 0}
              <section>
                <h2 class="mb-3 sm:mb-4 text-[17px] font-bold text-white">
                  {t("common.playlists")}
                </h2>
                <div class="grid grid-cols-2 gap-2.5 sm:gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                  {#each results.playlists.slice(0, searchTab === "playlists" ? 12 : 5) as card, idx (card.id)}
                    <PlaylistCard
                      {card}
                      index={idx}
                      onOpen={(c) => void player.openRemotePlaylistCard(c)}
                      onPlay={(c) => void player.playRemotePlaylistCard(c)}
                    />
                  {/each}
                </div>
              </section>
            {/if}

            {#if showSongs && results.tracks.length > 0}
              <section>
                <h2 class="mb-3 text-[17px] font-bold text-white">
                  SoundCloud · {t("main.songs")}
                </h2>
                <TrackTable
                  tracks={results.tracks}
                  enableContextMenu
                  onPlayTrack={(track) => player.playTrack(track, results.tracks)}
                />
              </section>
            {/if}

            {#if !hasResults && !catalogError && (searchTab === "playlists" || !discovery.loading)}
              <p class="rounded-2xl border border-dashed border-white/10 px-5 py-10 text-center text-sm text-zinc-400" role="status">
                {t("main.noSearchResults", { query: player.submittedSearchQuery })}
              </p>
            {/if}
          {/if}
        </div>
      {/if}

      <!-- VISTA TU BIBLIOTECA -->
      {#if player.activeView === "library"}
        <div class="flex flex-col gap-6 pb-8">
          <div {@attach glassSurface} class="glass-heading library-heading flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 class="text-2xl font-bold tracking-tight text-white">
                {t("nav.library")}
              </h1>
              <p class="mt-0.5 text-[13px] text-zinc-400">
                {t("main.librarySubtitle")}
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              {#if player.libraryTab === "playlists"}
                {#if player.playlists.length > 0}
                  <button
                    type="button"
                    onclick={() => player.openCreateModal("menu")}
                    class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.14]"
                  >
                    <Plus class="h-4 w-4" />
                    {t("nav.newPlaylist")}
                  </button>
                {/if}
              {:else if player.localTracks.length > 0}
                <button
                  type="button"
                  disabled={player.isImportingLocal}
                  onclick={() => void handleImportLocalFolder()}
                  class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.14] disabled:opacity-50"
                >
                  <FolderOpen class="h-4 w-4" />
                  {t("main.folder")}
                </button>
                <button
                  type="button"
                  aria-busy={player.isImportingLocal}
                  disabled={player.isImportingLocal}
                  onclick={() => void handleImportLocalFiles()}
                  class="bg-accent accent-shadow inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-bold text-white transition active:scale-[0.97] disabled:opacity-50"
                >
                  <GlassAction busy={player.isImportingLocal} label={t("main.files")}>
                    {#if player.isImportingLocal}
                      <Loader2 class="h-4 w-4 animate-spin" />
                    {:else}
                      <FolderPlus class="h-4 w-4" />
                    {/if}
                  </GlassAction>
                </button>
              {/if}
            </div>
          </div>

          <!-- Tabs de biblioteca -->
          <div {@attach glassTabs} class="flex w-fit items-center gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
            <button
              type="button"
              aria-pressed={player.libraryTab === "playlists"}
              onclick={() => player.setLibraryTab("playlists")}
              class="rounded-full px-4 py-1.5 text-[12.5px] font-semibold transition-all {player.libraryTab ===
              'playlists'
                ? 'bg-accent text-white shadow'
                : 'text-zinc-400 hover:text-white'}"
            >
              {t("common.playlists")} ({player.playlists.length})
            </button>
            <button
              type="button"
              aria-pressed={player.libraryTab === "local"}
              onclick={() => player.setLibraryTab("local")}
              class="rounded-full px-4 py-1.5 text-[12.5px] font-semibold transition-all {player.libraryTab ===
              'local'
                ? 'bg-accent text-white shadow'
                : 'text-zinc-400 hover:text-white'}"
            >
              {t("main.localMusic")} ({player.localTracks.length})
            </button>
          </div>

          {#if player.libraryTab === "playlists"}
            {#if player.playlists.length === 0}
              <div class="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] px-6 py-20 text-center">
                <div class="accent-soft-bg text-accent-soft mb-4 flex h-14 w-14 items-center justify-center rounded-2xl">
                  <Link2 class="h-7 w-7" />
                </div>
                <h2 class="text-[16px] font-bold text-white">
                  {t("main.firstPlaylistTitle")}
                </h2>
                <p class="mt-1.5 max-w-md text-[13px] text-zinc-400">
                  {t("main.firstPlaylistBody")}
                </p>
                <div class="mt-5">
                  <button
                    type="button"
                    onclick={() => player.openCreateModal("menu")}
                    class="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-bold text-white transition active:scale-[0.97]"
                  >
                    <Plus class="h-4 w-4" />
                    {t("nav.newPlaylist")}
                  </button>
                </div>
              </div>
            {:else}
              <div class="grid grid-cols-2 gap-2.5 sm:gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                {#each player.playlists as pl, idx (pl.id)}
                  {const art = $derived(resolveMediaSrc(pl.artworkUrl))}
                  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
                  <article
                    onclick={() => player.openPlaylist(pl.id)}
                    style="--stagger: {Math.min(idx, 8)};"
                    class="bodo-playlist-card animate-card-enter group flex cursor-pointer flex-col rounded-2xl p-2 sm:p-2.5 transition-all duration-200 hover:-translate-y-1 hover:bg-white/[0.045]"
                  >
                    <div class="relative aspect-square w-full overflow-hidden rounded-xl bg-white/[0.06] ring-1 ring-white/[0.06] group-hover:shadow-xl group-hover:shadow-black/45">
                      {#if art}
                        <img
                          src={art}
                          alt={pl.name}
                          loading="lazy"
                          decoding="async"
                          class="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                        />
                      {:else}
                        <div class="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-900 text-zinc-600">
                          <ListMusic class="h-10 w-10" />
                        </div>
                      {/if}
                      <button
                        type="button"
                        aria-label={t("menu.playItem", { title: pl.name })}
                        onclick={(e) => {
                          e.stopPropagation();
                          if (pl.tracks.length > 0) {
                            player.playPlaylist(pl, 0, false);
                          } else {
                            player.openPlaylist(pl.id);
                          }
                        }}
                        class="bg-accent accent-shadow absolute right-2 bottom-2 sm:right-2.5 sm:bottom-2.5 flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full text-white opacity-95 sm:opacity-0 sm:translate-y-2.5 sm:scale-90 transition-all duration-300 active:scale-95 sm:group-hover:translate-y-0 sm:group-hover:scale-100 sm:group-hover:opacity-100"
                      >
                        <Play class="h-4 w-4 sm:h-4.5 sm:w-4.5 translate-x-0.5 fill-current" />
                      </button>
                    </div>
                    <div class="mt-2.5 min-w-0 px-0.5">
                      <h3 class="truncate text-[13.5px] font-semibold text-zinc-100 group-hover:text-white">
                        {pl.name}
                      </h3>
                      <p class="mt-0.5 truncate text-[12px] text-zinc-400">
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
                      <p class="mt-0.5 text-[11px] text-zinc-500">
                        {formatTrackCount(pl.tracks.length)}
                      </p>
                    </div>
                  </article>
                {/each}
              </div>
            {/if}
          {:else if player.localTracks.length === 0}
            <div class="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] px-6 py-20 text-center">
              <div class="accent-soft-bg text-accent-soft mb-4 flex h-14 w-14 items-center justify-center rounded-2xl">
                <Music2 class="h-7 w-7" />
              </div>
              <h2 class="text-[16px] font-bold text-white">
                {t("main.addPcMusicTitle")}
              </h2>
              <p class="mt-1.5 max-w-md text-[13px] text-zinc-400">
                {t("main.addPcMusicBody")}
              </p>
              <div class="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onclick={() => void handleImportLocalFiles()}
                  class="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-bold text-white transition active:scale-[0.97]"
                >
                  <FolderPlus class="h-4 w-4" />
                  {t("main.selectFiles")}
                </button>
                <button
                  type="button"
                  onclick={() => void handleImportLocalFolder()}
                  class="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-5 py-2.5 text-[13px] font-semibold text-white transition hover:bg-white/[0.14]"
                >
                  <FolderOpen class="h-4 w-4" />
                  {t("main.selectFolder")}
                </button>
              </div>
            </div>
          {:else}
            <div class="flex flex-col gap-4">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="relative w-full max-w-xs">
                  <Search class="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    bind:value={localFilter}
                    placeholder={t("main.searchLocalPlaceholder")}
                    class="bodo-input h-9 w-full rounded-full pr-3 pl-9 text-[12.5px] text-zinc-100 placeholder-zinc-500 ring-1 ring-white/[0.06] outline-none focus:ring-[var(--sc-accent)]/50"
                  />
                </div>
                <button
                  type="button"
                  onclick={() =>
                    player.playTrack(player.localTracks[0], player.localTracks)}
                  class="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-[12.5px] font-bold text-white transition active:scale-95"
                >
                  <Play class="h-3.5 w-3.5 fill-current" />
                  {t("main.playAll")}
                </button>
              </div>

              <TrackTable
                tracks={filteredLocalTracks}
                onRemoveTrack={player.removeLocalTrack}
                onPlayTrack={(track) =>
                  player.playTrack(track, filteredLocalTracks)}
              />
            </div>
          {/if}
        </div>
      {/if}

      <!-- VISTA ME GUSTA -->
      {#if player.activeView === "liked"}
        <div class="flex flex-col gap-6 pb-8">
          <div
            {@attach glassSurface} class="bodo-surface-card collection-hero liked-hero relative flex flex-col sm:flex-row items-center sm:items-end text-center sm:text-left gap-4 sm:gap-5 overflow-hidden rounded-2xl p-5 sm:p-6 ring-1 ring-white/[0.06]"
            style={player.settings.appTheme === "liquid-glass" ? undefined : "background: linear-gradient(135deg, rgba(var(--sc-accent-rgb), 0.34) 0%, color-mix(in srgb, var(--bodo-surface) 78%, rgba(var(--sc-accent-rgb), 0.16)) 52%, var(--bodo-surface) 100%);"}
          >
            <div
              class="liked-cover flex h-28 w-28 sm:h-36 sm:w-36 shrink-0 items-center justify-center rounded-xl text-white shadow-2xl"
              style="background: linear-gradient(135deg, var(--sc-accent) 0%, color-mix(in srgb, var(--sc-accent) 52%, #000000) 100%);"
            >
              {#if player.settings.appTheme === "liquid-glass"}
                {#each likedCovers as cover}
                  <img class="liked-sleeve" src={cover} alt="" aria-hidden="true" />
                {/each}
              {/if}
              <span class="liked-crystal"><Heart class="h-11 w-11 sm:h-14 sm:w-14 fill-current" /></span>
            </div>
            <div class="flex flex-col items-center sm:items-start gap-1.5 sm:gap-2">
              <span class="text-accent-soft text-[11px] font-bold tracking-[0.14em] uppercase">
                {t("main.collection")}
              </span>
              <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                {t("nav.liked")}
              </h1>
              <p class="text-[13px] text-zinc-200">
                {formatTrackCount(player.likedTracks.length)}
              </p>
              {#if player.likedTracks.length > 0}
                <button
                  type="button"
                  onclick={() =>
                    player.playTrack(player.likedTracks[0], player.likedTracks)}
                  class="bg-accent accent-shadow mt-1 inline-flex w-fit items-center gap-2 rounded-full px-5 py-2 text-[13px] font-bold text-white transition hover:scale-[1.03] active:scale-[0.97]"
                >
                  <Play class="h-4 w-4 fill-current" />
                  {t("main.playAll")}
                </button>
              {/if}
            </div>
          </div>

          {#if player.likedTracks.length === 0}
            <div class="rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] py-16 text-center">
              <Heart class="mx-auto mb-2.5 h-8 w-8 text-zinc-600" />
              <p class="text-[13.5px] font-medium text-zinc-300">
                {t("main.likedEmptyTitle")}
              </p>
              <p class="mt-1 text-[12px] text-zinc-500">
                {t("main.likedEmptyBody")}
              </p>
            </div>
          {:else}
            <TrackTable
              tracks={player.likedTracks}
              onPlayTrack={(track) => player.playTrack(track, player.likedTracks)}
            />
          {/if}
        </div>
      {/if}

      <!-- VISTA DETALLE DE PLAYLIST -->
      {#if player.activeView === "playlist" && selectedPlaylist}
        <PlaylistDetailView playlist={selectedPlaylist} />
      {/if}

      <!-- VISTA PERFIL DE ARTISTA -->
      {#if player.activeView === "artist"}
        <ArtistView fromSearch={artistFromSearch} />
      {/if}

      <!-- VISTA ESTADÍSTICAS -->
      {#if player.activeView === "stats"}
        <StatsView />
      {/if}

      <!-- VISTA AJUSTES -->
      {#if player.activeView === "settings"}
        <SettingsView />
      {/if}
    </div>
  {/key}
  </div>
</main>
