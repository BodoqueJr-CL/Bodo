<script lang="ts">
  import { glassSurface } from "../services/glassSurfaces";
  import {
    ArrowLeft,
    Loader2,
    MapPin,
    Play,
    Search,
    Shuffle,
    User,
  } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { safeCssUrl } from "../services/colorUtils";
  import { formatCompactNumber, resolveMediaSrc } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import type { Track } from "../types/music";
  import PlaylistCard from "./PlaylistCard.svelte";
  import TrackTable from "./TrackTable.svelte";
  import VerifiedBadge from "./VerifiedBadge.svelte";

  let { fromSearch }: { fromSearch: boolean } = $props();
  const profile = $derived(player.activeArtistProfile);
  const artist = $derived(profile?.artist ?? null);
  const catalog = $derived(artist?.id.startsWith("yt:"));
  const avatarSrc = $derived(resolveMediaSrc(artist?.avatarUrl));
  const bannerSrc = $derived(resolveMediaSrc(profile?.bannerUrl ?? artist?.avatarUrl));
  const bannerCss = $derived(safeCssUrl(bannerSrc));

  const topTrackIds = $derived(new Set((profile?.topTracks ?? []).map((tr) => tr.id)));
  const moreTracks = $derived(
    (profile?.tracks ?? []).filter((tr) => !topTrackIds.has(tr.id)),
  );

  const libraryMatches = $derived.by(() => {
    if (!artist) return [] as Track[];
    const needles = [artist.name.toLowerCase(), artist.username.toLowerCase()].filter(Boolean);
    const seen = new Set([...topTrackIds, ...moreTracks.map(track => track.id)]);
    const out: Track[] = [];
    const check = (tr: Track) => {
      if (seen.has(tr.id)) return;
      const a = tr.artist.toLowerCase();
      if (needles.some((n) => a.includes(n))) {
        seen.add(tr.id);
        out.push(tr);
      }
    };
    player.likedTracks.forEach(check);
    player.localTracks.forEach(check);
    player.playlists.forEach((p) => p.tracks.forEach(check));
    return out;
  });

  function playTop(shuffle = false) {
    const list =
      profile && profile.topTracks.length > 0
        ? profile.topTracks
        : profile?.tracks ?? [];
    if (list.length === 0) return;
    if (shuffle) {
      const idx = Math.floor(Math.random() * list.length);
      player.playPlaylist(
        {
          id: `artist-${artist?.id ?? "tmp"}`,
          name: artist?.name ?? "",
          tracks: list,
        },
        idx,
        true,
      );
    } else {
      player.playTrack(list[0], list);
    }
  }
</script>

<div class="flex flex-col gap-6 pb-8">
  <div class="flex items-center justify-between gap-2">
    <button
      type="button"
      onclick={() =>
        player.setActiveView(fromSearch ? "search" : "home")}
      class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3.5 py-1.5 text-[12.5px] font-semibold text-zinc-200 transition hover:bg-white/[0.12] hover:text-white"
    >
      <ArrowLeft class="h-4 w-4" />
      {t("artist.back")}
    </button>
  </div>

  {#if player.isLoadingArtist && !artist}
    <div class="flex flex-col items-center justify-center gap-3 py-20 text-zinc-400">
      <Loader2 class="text-accent h-7 w-7 animate-spin" />
      <p class="text-[13px]">{t("artist.loading")}</p>
    </div>
  {:else if player.artistError && !artist}
    <div class="flex flex-col items-center justify-center gap-3 rounded-2xl border border-red-500/25 bg-red-500/10 px-6 py-14 text-center">
      <p class="text-[14px] font-semibold text-red-100">{player.artistError}</p>
      <button
        type="button"
        onclick={() => player.setActiveView("search")}
        class="inline-flex items-center gap-2 rounded-full bg-white/[0.1] px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-white/[0.18]"
      >
        <Search class="h-4 w-4" />
        {t("nav.search")}
      </button>
    </div>
  {:else if profile && artist}
    <!-- Hero Banner -->
    <div {@attach glassSurface} class="bodo-surface-card collection-hero artist-hero relative overflow-hidden rounded-2xl p-5 sm:p-7 ring-1 ring-white/[0.08]">
      {#if bannerCss}
        <div
          class="pointer-events-none absolute -inset-6 bg-cover bg-center opacity-35 blur-2xl"
          style="background-image: {bannerCss};"
        ></div>
      {/if}
      <div class="collection-scrim pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/35 to-black/20"></div>

      <div class="relative flex flex-col sm:flex-row items-center sm:items-end gap-5 text-center sm:text-left">
        <div class="cover-glass flex h-28 w-28 sm:h-36 sm:w-36 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-800 shadow-2xl ring-2 ring-white/15">
          {#if avatarSrc}
            <img src={avatarSrc} alt={artist.name} class="h-full w-full object-cover" />
          {:else}
            <User class="h-14 w-14 text-zinc-500" />
          {/if}
        </div>

        <div class="min-w-0 flex-1">
          {#if artist.verified}
            <span class="mb-1.5 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-[10.5px] font-bold tracking-wider text-zinc-100 uppercase backdrop-blur">
              <VerifiedBadge class="h-3.5 w-3.5" />
              {t("artist.verified")}
            </span>
          {/if}
          <h1 class="truncate text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
            {artist.name}
          </h1>
          <div class="mt-1.5 flex flex-wrap items-center justify-center sm:justify-start gap-x-3 gap-y-1 text-[12.5px] text-zinc-200/85">
            {#if catalog}
              <span>YouTube Music</span>
            {/if}
            {#if artist.followersCount}
              <span>{t("artist.followers", { count: formatCompactNumber(artist.followersCount) })}</span>
            {/if}
            {#if artist.trackCount}
              <span>{t("artist.tracksCount", { count: formatCompactNumber(artist.trackCount) })}</span>
            {/if}
            {#if artist.city || artist.country}
              <span class="inline-flex items-center gap-1">
                <MapPin class="h-3.5 w-3.5 opacity-75" />
                {[artist.city, artist.country].filter(Boolean).join(", ")}
              </span>
            {/if}
          </div>

          <div class="mt-4 flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
            <button
              type="button"
              disabled={profile.topTracks.length === 0 && profile.tracks.length === 0}
              onclick={() => playTop(false)}
              class="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-5 py-2 text-[13px] font-bold text-white transition hover:scale-[1.03] active:scale-[0.97] disabled:opacity-45"
            >
              <Play class="h-4 w-4 fill-current" />
              {catalog ? t("main.playAll") : t("artist.playTop")}
            </button>
            <button
              type="button"
              disabled={profile.topTracks.length === 0 && profile.tracks.length === 0}
              onclick={() => playTop(true)}
              class="inline-flex items-center gap-2 rounded-full bg-white/[0.1] px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-white/[0.18] active:scale-[0.97] disabled:opacity-45"
            >
              <Shuffle class="h-4 w-4" />
              {t("player.shuffle")}
            </button>
          </div>
        </div>
      </div>

      {#if profile.description}
        <p class="relative mt-4 line-clamp-3 max-w-3xl text-[12.5px] leading-relaxed text-zinc-200/80">
          {profile.description}
        </p>
      {/if}
    </div>

    {#if player.isLoadingArtist}
      <div class="flex items-center gap-2 text-[12.5px] text-zinc-400">
        <Loader2 class="text-accent h-4 w-4 animate-spin" />
        <span>{t("artist.loading")}</span>
      </div>
    {/if}

    {#if profile.topTracks.length > 0}
      <section>
        <h2 class="mb-3 text-[18px] font-bold text-white">
          {t("artist.topTracks")}
        </h2>
        <TrackTable
          tracks={profile.topTracks}
          onPlayTrack={(track) => player.playTrack(track, profile.topTracks)}
        />
      </section>
    {/if}

    {#if profile.playlists.length > 0}
      <section>
        <h2 class="mb-3 text-[18px] font-bold text-white">
          {t("artist.playlists")}
        </h2>
        <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {#each profile.playlists.slice(0, 10) as card, idx (card.id)}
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

    {#if moreTracks.length > 0}
      <section>
        <h2 class="mb-3 text-[18px] font-bold text-white">
          {catalog ? t("main.songs") : t("artist.allTracks")}
        </h2>
        <TrackTable
          tracks={moreTracks}
          enableContextMenu
          onPlayTrack={(track) => player.playTrack(track, moreTracks)}
        />
      </section>
    {/if}

    {#if libraryMatches.length > 0}
      <section>
        <h2 class="mb-3 text-[18px] font-bold text-white">
          {t("artist.inLibrary")} ({libraryMatches.length})
        </h2>
        <TrackTable
          tracks={libraryMatches}
          onPlayTrack={(track) => player.playTrack(track, libraryMatches)}
        />
      </section>
    {/if}
  {/if}
</div>
