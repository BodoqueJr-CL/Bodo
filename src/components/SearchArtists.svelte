<script lang="ts">
  import { ChevronRight, Play, User } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { formatCompactNumber, resolveThumbnailSrc } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import type { ArtistHit } from "../utils/searchArtists";
  import VerifiedBadge from "./VerifiedBadge.svelte";

  let { artists, browsing = false }: { artists: ArtistHit[]; browsing?: boolean } = $props();
</script>

{#if artists.length}
  <section>
    <h2 class="mb-3 text-[17px] font-bold text-white">
      {t(browsing ? "home.recommendedArtists" : "search.artists")}
    </h2>
    <div class={["artist-results", { single: artists.length === 1 }]}>
      {#each artists as { artist, catalogTracks, exact } (artist.id)}
        {const avatar = $derived(resolveThumbnailSrc(artist.avatarUrl))}
        <div class="artist-row bodo-surface-card flex min-w-0 items-center gap-1 pr-3">
        <button
          type="button"
          class="group flex min-w-0 flex-1 items-center gap-3 rounded-xl p-3 text-left"
          aria-label={t("artist.openProfile", { artist: artist.name })}
          onclick={() => void player.openArtistProfile(artist, catalogTracks)}
        >
          <span class="portrait">
            {#if avatar}
              <img src={avatar} alt="" loading="lazy" class="size-full object-cover" />
            {:else}
              <User size={21} aria-hidden="true" />
            {/if}
          </span>
          <span class="min-w-0 flex-1">
            <span class="flex items-center gap-1.5 font-bold tracking-tight text-white">
              <span class="truncate">{artist.name}</span>
              {#if artist.verified}<VerifiedBadge class="size-4 shrink-0" />{/if}
            </span>
            <span class="mt-0.5 block truncate text-xs text-zinc-400">
              {catalogTracks ? "YouTube Music" : "SoundCloud"}
              {#if artist.followersCount}
                · {t("artist.followers", { count: formatCompactNumber(artist.followersCount) })}
              {/if}
            </span>
          </span>
          <ChevronRight class="size-4 shrink-0 text-zinc-400 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
        </button>
        {#if exact && catalogTracks?.length}
          <button
            type="button"
            class="bg-accent flex h-9 shrink-0 items-center justify-center gap-2 rounded-full px-3 text-xs font-bold"
            aria-label={t("menu.playItem", { title: artist.name })}
            onclick={() => player.playTrack(catalogTracks[0], catalogTracks)}
          >
            <Play class="size-3.5 fill-current" aria-hidden="true" />
            <span class="play-label">{t("main.playAll")}</span>
          </button>
        {/if}
        </div>
      {/each}
    </div>
  </section>
{/if}

<style>
  .artist-results { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 245px), 1fr)); }
  .portrait { display: grid; place-items: center; flex: none; width: 46px; aspect-ratio: 1; border-radius: 50%; overflow: hidden; background: var(--surface-hover); box-shadow: 0 0 0 1px #ffffff24; }
  .single .portrait { width: 60px; }
  .artist-row { container-type: inline-size; }
  .single .artist-row { font-size: 1.15rem; background-image: linear-gradient(110deg, rgba(var(--sc-accent-rgb), .16), transparent 80%); }
  button:focus-visible { outline: 2px solid var(--sc-accent-soft); outline-offset: 2px; }
  @container (max-width: 430px) { .play-label { display: none; } }
</style>
