<script lang="ts">
  import { glassTabs } from "../services/glassMotion";
  import { AudioLines, BarChart3, Disc3, Heart, History, ListMusic, Play } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { resolveThumbnailSrc } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import type { Track } from "../types/music";
  import {
    discoveryGenres,
    getPlayableLibrary,
    listeningPreferences,
    recommendLocalTracks,
  } from "../utils/musicDiscovery";
  import YouTubeDiscoveryResults from "./YouTubeDiscoveryResults.svelte";

  import SearchArtists from "./SearchArtists.svelte";
  import TrackContextMenu from "./TrackContextMenu.svelte";
  import { discoveryResults } from "../services/discoveryResults.svelte";
  import { searchArtists } from "../utils/searchArtists";

  let { selectedGenre = $bindable(null) }: { selectedGenre?: (typeof discoveryGenres)[number] | null } = $props();
  let menu: ReturnType<typeof TrackContextMenu> | undefined = $state();
  const library = $derived(getPlayableLibrary([
    ...player.localTracks,
    ...player.playlists.flatMap((playlist) => playlist.tracks),
    ...player.likedTracks,
    ...player.history,
  ], player.downloadedTracks));
  const preferences = $derived(listeningPreferences(player.listeningStats, player.history, library));
  const libraryPicks = $derived(recommendLocalTracks(library, preferences));
  const favoriteArtist = $derived(preferences.favoriteArtists[0]?.name);
  const personalized = $derived(Boolean(favoriteArtist || preferences.favoriteGenre));
  const discoveryQuery = $derived(
    selectedGenre?.query ||
      [favoriteArtist, preferences.favoriteGenre].filter(Boolean).join(" ") ||
      t("home.defaultYouTubeQuery"),
  );
  const discoveryTitle = $derived(
    selectedGenre ? t(selectedGenre.label)
      : favoriteArtist ? t("home.basedOnArtist", { artist: favoriteArtist })
      : personalized ? t("home.forYou")
      : t("home.discoverYouTube"),
  );

  const discovery = discoveryResults(() => discoveryQuery);
  const featured = $derived(searchArtists("", discovery.results, null, true).slice(0, 4));
  const recent = $derived(player.history.slice(0, 8));

  function showHistory() {
    player.setQueueTab("history");
    player.setQueueOpen(true);
  }
</script>

{#snippet trackCards(tracks: Track[])}
  <div class="track-row">
    {#each tracks as track (track.id)}
      {const artwork = $derived(resolveThumbnailSrc(track.artworkUrl))}
      <button
        type="button"
        class="track-card bodo-surface-card"
        aria-label={t("menu.playItem", { title: track.title })}
        title={track.title + " · " + track.artist}
        aria-current={player.currentTrack?.id === track.id ? "true" : undefined}
        onclick={() => player.playTrack(track, tracks)}
        oncontextmenu={(event) => menu?.open(track, event)}
      >
        <span class="track-art">
          {#if artwork}<img src={artwork} alt="" loading="lazy" />{:else}<Disc3 size={25} aria-hidden="true" />{/if}
          <span class="track-play" aria-hidden="true">
            {#if player.currentTrack?.id === track.id && player.isPlaying}
              <AudioLines size={15} />
            {:else}
              <Play size={13} fill="currentColor" />
            {/if}
          </span>
        </span>
        <span class="truncate text-sm font-semibold">{track.title}</span>
        <span class="truncate text-xs text-zinc-400">{track.artist}</span>
      </button>
    {/each}
  </div>
{/snippet}

<div class="home flex flex-col gap-5 pb-7 sm:gap-6">
  <header class="home-heading">
    <h1>{t("nav.home")}</h1>
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" class="home-control" onclick={showHistory}>
        <History size={16} class="text-accent-soft" aria-hidden="true" /> {t("queue.tabHistory")}
      </button>
      {#if player.listeningStats.totalPlays > 0}
        <button type="button" class="home-control" onclick={() => player.setActiveView("stats")}>
          <BarChart3 size={16} class="text-accent-soft" aria-hidden="true" /> {t("nav.stats")}
        </button>
      {/if}
    </div>
  </header>

  {#if player.playlists.length > 0 || player.likedTracks.length > 0}
    <div class="quick-grid" aria-label={t("home.quickPicks")} role="group">
      {#if player.likedTracks.length > 0}
        <button type="button" class="quick-card bodo-surface-card" onclick={() => player.setActiveView("liked")}>
          <span class="quick-art"><Heart size={18} fill="currentColor" aria-hidden="true" /></span>
          <span class="truncate">{t("nav.liked")}</span>
        </button>
      {/if}
      {#each player.playlists.slice(0, 4) as playlist (playlist.id)}
        {const cover = $derived(resolveThumbnailSrc(playlist.artworkUrl))}
        <button type="button" class="quick-card bodo-surface-card" onclick={() => player.openPlaylist(playlist.id)}>
          <span class="quick-art">
            {#if cover}<img src={cover} alt="" loading="lazy" />{:else}<ListMusic size={19} aria-hidden="true" />{/if}
          </span>
          <span class="truncate">{playlist.name}</span>
        </button>
      {/each}
    </div>
  {/if}

  <TrackContextMenu bind:this={menu} />

  {#if recent.length > 0}
    <section aria-labelledby="home-recent">
      <h2 id="home-recent" class="section-title">{t("home.recentlyPlayed")}</h2>
      {@render trackCards(recent)}
    </section>
  {/if}

  {#if libraryPicks.length > 0}
    <section aria-labelledby="home-library-picks">
      <h2 id="home-library-picks" class="section-title">{t("home.libraryPicks")}</h2>
      {@render trackCards(libraryPicks)}
    </section>
  {/if}

  <div class="browse-group">
    <div {@attach glassTabs} class="genres" role="group" aria-label={t("home.discoverTitle")}>
      <button type="button" class="home-control genre" aria-pressed={selectedGenre === null} onclick={() => (selectedGenre = null)}>
        {t(personalized ? "home.forYou" : "home.genreAll")}
      </button>
      {#each discoveryGenres as genre (genre.label)}
        <button type="button" class="home-control genre" aria-pressed={selectedGenre === genre} onclick={() => (selectedGenre = genre)}>
          {t(genre.label)}
        </button>
      {/each}
    </div>

    <YouTubeDiscoveryResults
      {discovery}
      heading={discoveryTitle}
      browsing
      heard={selectedGenre ? undefined : preferences.heard}
      genre={selectedGenre?.query}
    />
  </div>
  <SearchArtists artists={featured} browsing />
</div>

<style>
  .home { color: #fff; }
  .home-heading { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px 14px; }
  .home-heading h1 { font-size: clamp(1.4rem, 3.2vw, 2.1rem); font-weight: 800; letter-spacing: -0.045em; line-height: 1.15; }
  .home-control { display: inline-flex; min-height: 34px; align-items: center; gap: 7px; border: 1px solid var(--divider-color); border-radius: 999px; background: var(--surface-hover); padding: 0 11px; font-size: 0.79rem; font-weight: 650; }
  .home-control:hover { background: #fff2; }
  .section-title { margin-bottom: 9px; font-size: 1.03rem; font-weight: 750; letter-spacing: -0.02em; }
  .quick-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 160px), 1fr)); gap: 8px; }
  .quick-card { display: flex; align-items: center; gap: 8px; min-width: 0; overflow: hidden; padding-right: 9px; border: 1px solid var(--divider-color); text-align: left; font-size: 0.82rem; font-weight: 650; }
  .quick-art, .track-art { display: grid; flex: none; place-items: center; overflow: hidden; background: rgba(var(--sc-accent-rgb), 0.14); color: var(--sc-accent-soft); }
  .quick-art { width: 44px; height: 44px; }
  .quick-art img, .track-art img { width: 100%; height: 100%; object-fit: cover; }
  .track-row { display: flex; gap: 10px; overflow-x: auto; padding: 4px 4px 9px; scroll-snap-type: x proximity; }
  .track-card { scroll-snap-align: start; scroll-margin-inline: 4px; }
  .track-card[aria-current=true] { border-color: var(--sc-accent-soft); }
  .track-card[aria-current=true] .track-play { background: var(--sc-accent); color: var(--sc-accent-fg); }
  .track-card .truncate { padding-inline: 2px; }
  .track-play { transition: transform .2s ease; }
  .track-card:is(:hover,:focus-visible) .track-play { transform: scale(1.12); }
  .track-card { display: flex; flex: 0 0 clamp(124px, 14%, 158px); min-width: 0; flex-direction: column; gap: 3px; padding: 6px; border: 1px solid var(--divider-color); text-align: left; }
  .quick-card:hover, .track-card:hover { border-color: rgba(var(--sc-accent-rgb), 0.40); }
  .track-art { position: relative; width: 100%; aspect-ratio: 1; margin-bottom: 2px; border-radius: max(5px, calc(var(--card-radius) * 0.55)); }
  .track-play { position: absolute; right: 5px; bottom: 5px; display: grid; place-items: center; width: 25px; height: 25px; border-radius: 50%; background: #101014df; color: white; }
  .genres { display: flex; gap: 6px; overflow-x: auto; padding: 4px 4px 9px; margin-bottom: 8px; }
  .genre { flex: none; }
  .genre[aria-pressed="true"] { border-color: rgba(var(--sc-accent-rgb), 0.45); background: rgba(var(--sc-accent-rgb), 0.2); color: var(--sc-accent-soft); }
  button:focus-visible { outline: 2px solid var(--sc-accent-soft); outline-offset: 2px; }
</style>
