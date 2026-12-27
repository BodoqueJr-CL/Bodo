<script lang="ts">
  import {
    BarChart3,
    Disc3,
    Heart,
    ListMusic,
    Play,
    RefreshCw,
    User,
  } from "@lucide/svelte";
  import type { TranslationKey } from "../i18n";
  import { t } from "../i18n/i18n.svelte";
  import {
    formatCompactNumber,
    resolveThumbnailSrc,
  } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import {
    formatListenDuration,
    getLocalDateKey,
  } from "../stores/slices/statsSlice";
  import PlaylistCard from "./PlaylistCard.svelte";
  import TrackTable from "./TrackTable.svelte";
  import VerifiedBadge from "./VerifiedBadge.svelte";

  const GENRE_PILLS: { id: string; labelKey: TranslationKey; query: string }[] = [
    { id: "all", labelKey: "home.genreAll", query: "" },
    { id: "electronic", labelKey: "home.genreElectronic", query: "electronic" },
    { id: "hiphop", labelKey: "home.genreHipHop", query: "hip hop rap" },
    { id: "pop", labelKey: "home.genrePop", query: "pop hits" },
    { id: "indie", labelKey: "home.genreIndie", query: "indie alternative" },
    { id: "lofi", labelKey: "home.genreLofi", query: "lofi chill beats" },
    { id: "house", labelKey: "home.genreHouse", query: "house deep house" },
    { id: "latin", labelKey: "home.genreLatin", query: "latin reggaeton" },
    { id: "rnb", labelKey: "home.genreRnb", query: "r&b soul" },
    { id: "rock", labelKey: "home.genreRock", query: "rock" },
  ];

  $effect(() => {
    void player.history.length;
    void player.likedTracks.length;
    void player.listeningStats.totalPlays;
    void player.loadPersonalizedDiscovery();
  });

  const greetingKey = $derived.by((): TranslationKey => {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return "home.greetingMorning";
    if (h >= 12 && h < 19) return "home.greetingAfternoon";
    return "home.greetingEvening";
  });

  const todayListenMs = $derived(
    player.listeningStats.dailyMs[getLocalDateKey()] ?? 0,
  );

  const selectedGenreResults = $derived(
    player.selectedHomeGenre !== "all"
      ? player.homeGenreCache[player.selectedHomeGenre] ?? null
      : null,
  );

  const recommendedArtists = $derived(
    (player.personalizedResults?.artists ?? []).slice(0, 6),
  );

  const quickJumpItems = $derived.by(() => {
    const items: {
      id: string;
      title: string;
      art: string | undefined;
      kind: "liked" | "playlist" | "track";
      onOpen: () => void;
      onPlay: () => void;
    }[] = [];

    if (player.likedTracks.length > 0) {
      items.push({
        id: "liked-quick",
        title: t("nav.liked"),
        art: undefined,
        kind: "liked",
        onOpen: () => player.setActiveView("liked"),
        onPlay: () => player.playTrack(player.likedTracks[0], player.likedTracks),
      });
    }

    for (const pl of player.playlists.slice(0, 4)) {
      items.push({
        id: `pl-${pl.id}`,
        title: pl.name,
        art: resolveThumbnailSrc(pl.artworkUrl),
        kind: "playlist",
        onOpen: () => player.openPlaylist(pl.id),
        onPlay: () => {
          if (pl.tracks.length > 0) player.playPlaylist(pl, 0, false);
          else player.openPlaylist(pl.id);
        },
      });
    }

    if (items.length < 6) {
      for (const tr of player.history.slice(0, 6 - items.length)) {
        items.push({
          id: `tr-${tr.id}`,
          title: tr.title,
          art: resolveThumbnailSrc(tr.artworkUrl),
          kind: "track",
          onOpen: () => player.playTrack(tr),
          onPlay: () => player.playTrack(tr),
        });
      }
    }

    return items.slice(0, 6);
  });

  function refreshAll() {
    void player.loadHomeFeed(true);
    void player.loadPersonalizedDiscovery(true);
  }
</script>

{#snippet skeletonGrid(title: string)}
  <section>
    <div class="mb-3 flex items-center justify-between">
      <h2 class="text-[18px] font-bold tracking-tight text-white">{title}</h2>
    </div>
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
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

<div class="flex flex-col gap-5 sm:gap-6 pb-8">
  <!-- Header con saludo + acceso a Resumen + Refresh -->
  <div class="flex flex-wrap items-center justify-between gap-3">
    <h1 class="text-2xl sm:text-[28px] font-extrabold tracking-tight text-white">
      {t(greetingKey)}
    </h1>

    <div class="flex items-center gap-2">
      {#if todayListenMs > 0 || player.listeningStats.totalPlays > 0}
        <button
          type="button"
          onclick={() => player.setActiveView("stats")}
          class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3.5 py-1.5 text-[12px] font-semibold text-zinc-200 ring-1 ring-white/[0.08] transition hover:bg-white/[0.13] hover:text-white"
        >
          <BarChart3 class="text-accent-soft h-3.5 w-3.5" />
          <span>
            {todayListenMs > 0
              ? t("stats.todayBadge", { time: formatListenDuration(todayListenMs) })
              : t("stats.viewFull")}
          </span>
        </button>
      {/if}

      <button
        type="button"
        onclick={refreshAll}
        title={t("home.refreshDiscovery")}
        aria-label={t("home.refreshDiscovery")}
        class="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.06] text-zinc-300 ring-1 ring-white/[0.08] transition hover:bg-white/[0.13] hover:text-white"
      >
        <RefreshCw
          class="h-3.5 w-3.5 {player.isLoadingHome || player.isLoadingPersonalized
            ? 'animate-spin'
            : ''}"
        />
      </button>
    </div>
  </div>

  <!-- Quick-jump Grid (2x3) -->
  {#if quickJumpItems.length >= 2}
    <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {#each quickJumpItems as item (item.id)}
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div
          onclick={item.onOpen}
          class="bodo-surface-card group flex h-14 cursor-pointer items-center gap-3 overflow-hidden rounded-xl pr-2.5 ring-1 ring-white/[0.06] transition hover:bg-white/[0.09]"
        >
          <div class="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden bg-zinc-800">
            {#if item.kind === "liked"}
              <div
                class="flex h-full w-full items-center justify-center text-white"
                style="background: linear-gradient(135deg, var(--sc-accent) 0%, color-mix(in srgb, var(--sc-accent) 45%, #000) 100%);"
              >
                <Heart class="h-5 w-5 fill-current" />
              </div>
            {:else if item.art}
              <img src={item.art} alt={item.title} class="h-full w-full object-cover" />
            {:else if item.kind === "playlist"}
              <ListMusic class="h-5 w-5 text-zinc-500" />
            {:else}
              <Disc3 class="h-5 w-5 text-zinc-500" />
            {/if}
          </div>
          <span class="min-w-0 flex-1 truncate text-[13px] font-semibold text-zinc-100 group-hover:text-white">
            {item.title}
          </span>
          <button
            type="button"
            aria-label={t("menu.playItem", { title: item.title })}
            onclick={(e) => {
              e.stopPropagation();
              item.onPlay();
            }}
            class="bg-accent accent-shadow flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white opacity-0 transition-all duration-200 group-hover:opacity-100 active:scale-95"
          >
            <Play class="h-3.5 w-3.5 translate-x-[1px] fill-current" />
          </button>
        </div>
      {/each}
    </div>
  {/if}

  <!-- Chips de descubrimiento por género / mood -->
  <div class="flex items-center gap-1.5 overflow-x-auto pb-1">
    {#each GENRE_PILLS as pill (pill.id)}
      {const active = $derived(player.selectedHomeGenre === pill.id)}
      <button
        type="button"
        onclick={() => void player.selectHomeGenre(pill.id, pill.query)}
        class="shrink-0 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold transition-all active:scale-95 {active
          ? 'bg-accent text-white shadow'
          : 'bg-white/[0.06] text-zinc-300 ring-1 ring-white/[0.06] hover:bg-white/[0.12] hover:text-white'}"
      >
        {t(pill.labelKey)}
      </button>
    {/each}
  </div>

  {#if player.homeError && !player.isLoadingHome && player.selectedHomeGenre === "all"}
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

  <!-- MODO GÉNERO SELECCIONADO -->
  {#if player.selectedHomeGenre !== "all"}
    {#if player.isLoadingHomeGenre && !selectedGenreResults}
      {@render skeletonGrid(t("home.genrePlaylists"))}
    {:else if selectedGenreResults}
      {#if (selectedGenreResults.artists?.length ?? 0) > 0}
        <section>
          <h2 class="mb-3 text-[18px] font-bold tracking-tight text-white">
            {t("home.recommendedArtists")}
          </h2>
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {#each (selectedGenreResults.artists ?? []).slice(0, 6) as artist (artist.id)}
              {const avatar = $derived(resolveThumbnailSrc(artist.avatarUrl))}
              <button
                type="button"
                onclick={() => void player.openArtistProfile(artist)}
                class="bodo-playlist-card group flex flex-col items-center rounded-2xl p-3 text-center transition hover:-translate-y-0.5 hover:bg-white/[0.05]"
              >
                <div class="flex aspect-square w-full max-w-[120px] items-center justify-center overflow-hidden rounded-full bg-zinc-800 ring-1 ring-white/[0.08] shadow-lg">
                  {#if avatar}
                    <img src={avatar} alt={artist.name} loading="lazy" class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" />
                  {:else}
                    <User class="h-9 w-9 text-zinc-500" />
                  {/if}
                </div>
                <p class="mt-2.5 flex max-w-full items-center gap-1 text-[13px] font-semibold text-zinc-100 group-hover:text-white">
                  <span class="truncate">{artist.name}</span>
                  {#if artist.verified}
                    <VerifiedBadge class="h-3 w-3 shrink-0" />
                  {/if}
                </p>
                {#if artist.followersCount}
                  <p class="mt-0.5 text-[11px] text-zinc-500">
                    {t("artist.followers", { count: formatCompactNumber(artist.followersCount) })}
                  </p>
                {/if}
              </button>
            {/each}
          </div>
        </section>
      {/if}

      {#if selectedGenreResults.playlists.length > 0}
        <section>
          <h2 class="mb-3 text-[18px] font-bold tracking-tight text-white">
            {t("home.genrePlaylists")}
          </h2>
          <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
            {#each selectedGenreResults.playlists.slice(0, 5) as card, idx (card.id)}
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

      {#if selectedGenreResults.tracks.length > 0}
        <section>
          <h2 class="mb-3 text-[18px] font-bold tracking-tight text-white">
            {t("home.genreTracks")}
          </h2>
          <TrackTable
            tracks={selectedGenreResults.tracks.slice(0, 12)}
            onPlayTrack={(track) =>
              player.playTrack(track, selectedGenreResults.tracks)}
          />
        </section>
      {/if}
    {/if}
  {:else}
    <!-- MODO TODO: Descubrimiento personalizado + Recientes + Artistas + Curated -->
    {#if recommendedArtists.length > 0}
      <section>
        <h2 class="mb-3 text-[18px] font-bold tracking-tight text-white">
          {player.personalizedSeedArtist
            ? t("home.basedOnArtist", { artist: player.personalizedSeedArtist })
            : t("home.recommendedArtists")}
        </h2>
        <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {#each recommendedArtists as artist (artist.id)}
            {const avatar = $derived(resolveThumbnailSrc(artist.avatarUrl))}
            <button
              type="button"
              onclick={() => void player.openArtistProfile(artist)}
              class="bodo-playlist-card group flex flex-col items-center rounded-2xl p-3 text-center transition hover:-translate-y-0.5 hover:bg-white/[0.05]"
            >
              <div class="flex aspect-square w-full max-w-[116px] items-center justify-center overflow-hidden rounded-full bg-zinc-800 ring-1 ring-white/[0.08] shadow-lg">
                {#if avatar}
                  <img src={avatar} alt={artist.name} loading="lazy" class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" />
                {:else}
                  <User class="h-9 w-9 text-zinc-500" />
                {/if}
              </div>
              <p class="mt-2.5 flex max-w-full items-center gap-1 text-[13px] font-semibold text-zinc-100 group-hover:text-white">
                <span class="truncate">{artist.name}</span>
                {#if artist.verified}
                  <VerifiedBadge class="h-3 w-3 shrink-0" />
                {/if}
              </p>
              {#if artist.followersCount}
                <p class="mt-0.5 text-[11px] text-zinc-500">
                  {t("artist.followers", { count: formatCompactNumber(artist.followersCount) })}
                </p>
              {/if}
            </button>
          {/each}
        </div>
      </section>
    {/if}

    {#if player.history.length > 0}
      <section>
        <h2 class="mb-3 text-[18px] font-bold tracking-tight text-white">
          {t("home.recentlyPlayed")}
        </h2>
        <div class="flex gap-2.5 overflow-x-auto pb-2">
          {#each player.history.slice(0, 8) as tr (tr.id)}
            {const art = $derived(resolveThumbnailSrc(tr.artworkUrl))}
            <div class="bodo-playlist-card group flex w-[138px] sm:w-[152px] shrink-0 flex-col rounded-2xl p-2 transition hover:-translate-y-0.5 hover:bg-white/[0.045]">
              <button
                type="button"
                onclick={() => player.playTrack(tr)}
                class="relative aspect-square w-full overflow-hidden rounded-xl bg-zinc-800 ring-1 ring-white/[0.06]"
              >
                {#if art}
                  <img src={art} alt={tr.title} loading="lazy" class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105" />
                {:else}
                  <div class="flex h-full w-full items-center justify-center text-zinc-500">
                    <Disc3 class="h-8 w-8" />
                  </div>
                {/if}
                <span class="bg-accent accent-shadow absolute right-2 bottom-2 flex h-8 w-8 items-center justify-center rounded-full text-white opacity-0 transition group-hover:opacity-100">
                  <Play class="h-3.5 w-3.5 translate-x-[1px] fill-current" />
                </span>
              </button>
              <p class="mt-2 truncate text-[12.5px] font-semibold text-zinc-100">
                {tr.title}
              </p>
              {#if !tr.isLocal}
                <button
                  type="button"
                  onclick={() => void player.openArtistByName(tr.artist)}
                  class="truncate text-left text-[11px] text-zinc-400 hover:text-white hover:underline"
                >
                  {tr.artist}
                </button>
              {:else}
                <p class="truncate text-[11px] text-zinc-400">{tr.artist}</p>
              {/if}
            </div>
          {/each}
        </div>
      </section>
    {/if}

    <div id="home-recommendations" class="flex flex-col gap-6">
      {#if player.isLoadingHome}
        {@render skeletonGrid(t("main.recommended"))}
        {@render skeletonGrid(t("main.moreLikeThis"))}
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
  {/if}
</div>
