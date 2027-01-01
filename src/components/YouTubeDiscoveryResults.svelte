<script lang="ts">
  import { untrack } from "svelte";
  import { AudioLines, Disc3, MoreHorizontal, Play, RefreshCw } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import type { discoveryResults } from "../services/discoveryResults.svelte";
  import { resolveThumbnailSrc } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import { createYouTubeDiscoveryTrack, selectRecommendations } from "../utils/musicDiscovery";
  import TrackContextMenu from "./TrackContextMenu.svelte";

  let {
    discovery,
    heading,
    browsing = false,
    heard,
    genre,
  }: {
    discovery: ReturnType<typeof discoveryResults>;
    heading: string;
    browsing?: boolean;
    heard?: Set<string>;
    genre?: string;
  } = $props();

  const results = $derived(discovery.results);
  const loading = $derived(discovery.loading);
  let trackMenu: ReturnType<typeof TrackContextMenu> | undefined = $state();

  const songs = $derived.by(() => {
    const candidates = results?.songs ?? [];
    // A playback tick must not remove the song the user just selected.
    const excluded = untrack(() => heard);
    const picks = browsing ? selectRecommendations(candidates, excluded ?? new Set()) : candidates;
    const visible = !picks.length && excluded?.size ? selectRecommendations(candidates, new Set()) : picks;
    return visible.slice(0, browsing ? 8 : 16).map((song) => {
      const track = createYouTubeDiscoveryTrack(song);
      return genre ? { ...track, genre } : track;
    });
  });
  const unavailable = $derived(results?.songs == null);
</script>

<section aria-label={heading} aria-busy={loading} class="discovery">
  <div class="section-heading">
    <h2><Disc3 size={18} class="text-accent-soft" aria-hidden="true" /> {heading}</h2>
    <button type="button" class="refresh" disabled={loading} onclick={discovery.refresh} aria-label={t("home.refreshDiscovery")} title={t("home.refreshDiscovery")}>
      <RefreshCw size={15} class={loading ? "animate-spin" : ""} />
    </button>
  </div>

  {#if loading}
    <p class="sr-only" role="status">{t("common.loading")}</p>
    <div class="song-grid" aria-hidden="true">
      {#each [0, 1, 2, 3] as item (item)}
        <div class="song-row bodo-surface-card">
          <span class="art skeleton-shimmer"></span>
          <span class="flex-1 space-y-2"><span class="skeleton-shimmer block h-3 w-3/4 rounded"></span><span class="skeleton-shimmer block h-2.5 w-1/2 rounded"></span></span>
        </div>
      {/each}
    </div>
  {:else}
    {#if songs.length > 0}
      <div class="song-grid">
        {#each songs as track (track.id)}
          {const artwork = $derived(resolveThumbnailSrc(track.artworkUrl))}
          {const isPlaying = $derived(player.currentTrack?.id === track.id && player.audioStatus === "playing")}
          <div class="song-row bodo-surface-card">
            <button
              type="button"
              class="song-play"
              aria-current={player.currentTrack?.id === track.id ? "true" : undefined}
              aria-label={t("menu.playItem", { title: track.title })}
              onclick={() => player.playTrack(track, songs)}
              oncontextmenu={(event) => trackMenu?.open(track, event)}
            >
              <span class="art">
                {#if artwork}<img src={artwork} alt="" loading="lazy" />{:else}<Disc3 size={20} aria-hidden="true" />{/if}
              </span>
              <span class="song-info">
                <span class="truncate text-sm font-semibold">{track.title}</span>
                <span class="truncate text-xs text-zinc-400">{track.artist}</span>
              </span>
              <span class="action" aria-hidden="true">
                {#if isPlaying}<AudioLines size={16} />{:else}<Play size={14} fill="currentColor" />{/if}
              </span>
            </button>
            <button
              type="button"
              class="refresh"
              aria-haspopup="dialog"
              aria-label={t("main.trackOptions")}
              title={t("main.trackOptions")}
              onclick={(event) => trackMenu?.open(track, event)}
              oncontextmenu={(event) => trackMenu?.open(track, event)}
              onkeydown={(event) => { if (event.code === "Space") event.stopPropagation(); }}
            ><MoreHorizontal size={16} aria-hidden="true" /></button>
          </div>
        {/each}
      </div>
      <TrackContextMenu bind:this={trackMenu} />
    {/if}

    {#if unavailable}
      <div class="notice bodo-surface-card" role="status">
        <p>{t("home.youtubeError")}</p>
        <button type="button" class="refresh" onclick={discovery.refresh} aria-label={t("main.retry")} title={t("main.retry")}><RefreshCw size={15} /></button>
      </div>
    {:else if !songs.length && browsing}
      <p class="notice bodo-surface-card" role="status">{t("home.youtubeEmpty")}</p>
    {/if}
  {/if}
</section>

<style>
  .discovery { container-type: inline-size; }
  .section-heading, .section-heading h2, .notice { display: flex; align-items: center; gap: 9px; }
  .section-heading { justify-content: space-between; margin-bottom: 10px; }
  .section-heading h2 { font-size: 1.03rem; font-weight: 750; letter-spacing: -0.02em; }
  .refresh, .action { display: grid; place-items: center; width: 31px; height: 31px; flex: none; border-radius: 50%; background: var(--surface-hover); }
  .refresh:disabled { opacity: 0.4; }
  .refresh:not(:disabled):hover { background: #fff2; }
  .song-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .song-row { display: flex; align-items: center; min-width: 0; gap: 7px; padding: 6px 8px 6px 6px; border: 1px solid var(--divider-color); text-align: left; }
  .song-play { display: flex; flex: 1; align-items: center; min-width: 0; gap: 8px; text-align: left; border-radius: 5px; }
  .song-row:hover { border-color: rgba(var(--sc-accent-rgb), 0.40); }
  .art { display: grid; place-items: center; width: 46px; height: 46px; overflow: hidden; flex: none; border-radius: max(5px, calc(var(--card-radius) * 0.55)); background-color: rgba(var(--sc-accent-rgb), 0.13); color: var(--sc-accent-soft); }
  .art img { width: 100%; height: 100%; object-fit: cover; }
  .song-info { display: grid; gap: 2px; flex: 1; min-width: 0; }
  .action { background: rgba(var(--sc-accent-rgb), 0.2); color: var(--sc-accent-soft); }
  .notice { justify-content: space-between; margin-top: 8px; padding: 10px 12px; border: 1px solid var(--divider-color); font-size: 0.84rem; color: #d4d4d8; }
  button:focus-visible { outline: 2px solid var(--sc-accent-soft); outline-offset: 2px; }
  @container (max-width: 480px) { .song-grid { grid-template-columns: 1fr; } }
</style>
