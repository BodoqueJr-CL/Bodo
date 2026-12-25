<script lang="ts">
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
  import { t } from "../i18n/i18n.svelte";
  import {
    formatTrackCount,
    isImportableUrl,
    pickLocalAudioFiles,
    pickLocalAudioFolder,
    resolveMediaSrc,
  } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import HeroBanner from "./HeroBanner.svelte";
  import PlaylistCard from "./PlaylistCard.svelte";
  import PlaylistDetailView from "./PlaylistDetailView.svelte";
  import SettingsView from "./SettingsView.svelte";
  import TrackTable from "./TrackTable.svelte";

  let localFilter = $state("");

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

{#snippet homeSkeletonSection(title: string)}
  <section>
    <div class="mb-3.5 flex items-center justify-between">
      <h2 class="text-[19px] font-bold tracking-tight text-white">{title}</h2>
    </div>
    <div class="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
      {#each [0, 1, 2, 3, 4] as i (i)}
        <div class="flex flex-col gap-2">
          <div class="skeleton-shimmer aspect-square w-full rounded-xl"></div>
          <div class="skeleton-shimmer h-3.5 w-3/4 rounded"></div>
          <div class="skeleton-shimmer h-3 w-1/2 rounded"></div>
        </div>
      {/each}
    </div>
  </section>
{/snippet}

<main
  data-liquid-panel="main"
  class="bodo-main flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-3 py-3 md:px-5 md:py-4"
>
  {#key viewKey}
    <div class="animate-view-enter flex flex-col">
      <!-- VISTA INICIO -->
      {#if player.activeView === "home"}
        <div class="flex flex-col gap-5 sm:gap-6 pb-6">
          <HeroBanner />

          {#if player.homeError && !player.isLoadingHome}
            <div class="flex items-center justify-between gap-4 rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
              <span>{player.homeError}</span>
              <button
                type="button"
                onclick={() => void player.loadHomeFeed(true)}
                class="shrink-0 rounded-full bg-red-500/20 px-3.5 py-1 text-[12px] font-semibold text-white hover:bg-red-500/30"
              >
                {t("main.retry")}
              </button>
            </div>
          {/if}

          <div id="home-recommendations" class="flex flex-col gap-6">
            {#if player.isLoadingHome}
              {@render homeSkeletonSection(t("main.recommended"))}
              {@render homeSkeletonSection(t("main.moreLikeThis"))}
            {:else}
              {#each player.homeSections.slice(0, 4) as section (section.id)}
                <section>
                  <div class="mb-2.5 sm:mb-3 flex items-center justify-between">
                    <h2 class="text-[17px] sm:text-[18.5px] font-bold tracking-tight text-white">
                      {section.title}
                    </h2>
                  </div>

                  <div class="grid grid-cols-2 gap-2 sm:gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                    {#each section.items.slice(0, 5) as card, idx (card.id)}
                      <PlaylistCard
                        {card}
                        index={idx}
                        onOpen={(c) => void player.openRemotePlaylistCard(c)}
                        onPlay={(c) => void player.playRemotePlaylistCard(c)}
                      />
                    {/each}
                  </div>
                </section>
              {/each}
            {/if}
          </div>
        </div>
      {/if}

      <!-- VISTA BUSCAR -->
      {#if player.activeView === "search"}
        <div class="flex flex-col gap-6 pb-8">
          <div class="flex items-center justify-between">
            <h1 class="text-2xl font-bold tracking-tight text-white">
              {player.searchQuery.trim()
                ? t("main.searchResultsFor", { query: player.searchQuery.trim() })
                : t("nav.search")}
            </h1>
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

          {#if player.isSearching}
            <div class="flex flex-col items-center justify-center gap-3 py-16 text-zinc-400">
              <Loader2 class="text-accent h-7 w-7 animate-spin" />
              <p class="text-[13px]">{t("main.searchingSoundCloud")}</p>
            </div>
          {:else if player.searchError}
            <div class="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-3 text-[13px] text-red-200">
              {player.searchError}
            </div>
          {:else if !player.searchResults}
            <div class="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] py-16 text-center">
              <Search class="mb-3 h-9 w-9 text-zinc-600" />
              <p class="text-[14px] font-semibold text-zinc-200">
                {t("main.searchEmptyTitle")}
              </p>
              <p class="mt-1 max-w-sm text-[12.5px] text-zinc-500">
                {t("main.searchEmptyBody")}
              </p>
            </div>
          {:else}
            {@const results = player.searchResults}
            {#if results.playlists.length > 0}
              <section>
                <h2 class="mb-3 sm:mb-4 text-[17px] font-bold text-white">
                  {t("common.playlists")}
                </h2>
                <div class="grid grid-cols-2 gap-2.5 sm:gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                  {#each results.playlists.slice(0, 5) as card, idx (card.id)}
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

            {#if results.tracks.length > 0}
              <section>
                <h2 class="mb-3 text-[17px] font-bold text-white">
                  {t("main.songs")}
                </h2>
                <TrackTable
                  tracks={results.tracks}
                  onPlayTrack={(track) => player.playTrack(track, results.tracks)}
                />
              </section>
            {/if}

            {#if results.tracks.length === 0 && results.playlists.length === 0}
              <p class="py-12 text-center text-[13.5px] text-zinc-400">
                {t("main.noSearchResults", { query: player.searchQuery })}
              </p>
            {/if}
          {/if}
        </div>
      {/if}

      <!-- VISTA TU BIBLIOTECA -->
      {#if player.activeView === "library"}
        <div class="flex flex-col gap-6 pb-8">
          <div class="flex flex-wrap items-center justify-between gap-3">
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
                  disabled={player.isImportingLocal}
                  onclick={() => void handleImportLocalFiles()}
                  class="bg-accent accent-shadow inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-bold text-white transition active:scale-[0.97] disabled:opacity-50"
                >
                  {#if player.isImportingLocal}
                    <Loader2 class="h-4 w-4 animate-spin" />
                  {:else}
                    <FolderPlus class="h-4 w-4" />
                  {/if}
                  {t("main.files")}
                </button>
              {/if}
            </div>
          </div>

          <!-- Tabs de biblioteca -->
          <div class="flex w-fit items-center gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
            <button
              type="button"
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
                  {@const art = resolveMediaSrc(pl.artworkUrl)}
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
            class="bodo-surface-card relative flex flex-col sm:flex-row items-center sm:items-end text-center sm:text-left gap-4 sm:gap-5 overflow-hidden rounded-2xl p-5 sm:p-6 ring-1 ring-white/[0.06]"
            style="background: linear-gradient(135deg, rgba(var(--sc-accent-rgb), 0.34) 0%, color-mix(in srgb, var(--bodo-surface) 78%, rgba(var(--sc-accent-rgb), 0.16)) 52%, var(--bodo-surface) 100%);"
          >
            <div
              class="flex h-28 w-28 sm:h-36 sm:w-36 shrink-0 items-center justify-center rounded-xl text-white shadow-2xl"
              style="background: linear-gradient(135deg, var(--sc-accent) 0%, color-mix(in srgb, var(--sc-accent) 52%, #000000) 100%);"
            >
              <Heart class="h-11 w-11 sm:h-14 sm:w-14 fill-current" />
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

      <!-- VISTA AJUSTES -->
      {#if player.activeView === "settings"}
        <SettingsView />
      {/if}
    </div>
  {/key}
</main>
