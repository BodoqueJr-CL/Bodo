<script lang="ts">
  import { glassSurface } from "../services/glassSurfaces";
  import {
    BarChart3,
    Clock3,
    Disc3,
    Flame,
    Play,
    RotateCcw,
    Sparkles,
    Users,
  } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { resolveThumbnailSrc } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import {
    computeDailyActivity,
    computeSourceBreakdown,
    computeTopArtists,
    computeTopTracks,
    formatListenDuration,
  } from "../stores/slices/statsSlice";
  import type { Track, TrackListenStat } from "../types/music";

  let confirmReset = $state(false);
  let resetTimer: ReturnType<typeof setTimeout> | null = null;

  $effect(() => {
    return () => {
      if (resetTimer) clearTimeout(resetTimer);
    };
  });

  const stats = $derived(player.listeningStats);
  const isEmpty = $derived(stats.totalPlays === 0 && stats.totalListenMs < 5000);
  const topArtists = $derived(computeTopArtists(stats, 8));
  const topTracks = $derived(computeTopTracks(stats, 10));
  const daily = $derived(computeDailyActivity(stats, 14));
  const sources = $derived(computeSourceBreakdown(stats));

  const uniqueArtistsCount = $derived(
    computeTopArtists(stats, 500).length,
  );
  const peakHourLabel = $derived.by(() => {
    const hours = stats.hourlyPlays;
    if (!hours || hours.length === 0) return "—";
    let bestIdx = 0;
    let bestVal = 0;
    for (let i = 0; i < hours.length; i += 1) {
      if (hours[i] > bestVal) {
        bestVal = hours[i];
        bestIdx = i;
      }
    }
    if (bestVal === 0) return "—";
    return `${String(bestIdx).padStart(2, "0")}:00`;
  });

  const maxDailyMs = $derived(
    Math.max(1, ...daily.map((d) => d.ms)),
  );
  const maxTrackScore = $derived(
    Math.max(1, ...topTracks.map((tr) => tr.playCount * 1000 + tr.totalListenMs / 1000)),
  );
  const totalSourceMs = $derived(
    Math.max(1, sources.reduce((acc, s) => acc + s.totalListenMs, 0)),
  );

  function findPlayableTrack(stat: TrackListenStat): Track | null {
    const all: Track[] = [
      ...player.history,
      ...player.likedTracks,
      ...player.localTracks,
    ];
    for (const tr of all) {
      if (tr.id === stat.trackId) return tr;
    }
    for (const pl of player.playlists) {
      for (const tr of pl.tracks) {
        if (tr.id === stat.trackId) return tr;
      }
    }
    return null;
  }

  function handlePlayStatTrack(stat: TrackListenStat) {
    const found = findPlayableTrack(stat);
    if (found) {
      player.playTrack(found);
      return;
    }
    void player.runSearch(`${stat.title} ${stat.artist}`);
  }

  function handleResetClick() {
    if (!confirmReset) {
      confirmReset = true;
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        confirmReset = false;
      }, 4000);
      return;
    }
    confirmReset = false;
    player.resetListeningStats();
  }

  function sourceLabel(platform: string): string {
    if (platform === "spotify") return "Spotify";
    if (platform === "youtube") return "YouTube";
    if (platform === "local") return "Local";
    return "SoundCloud";
  }

  function sourceColorClass(platform: string): string {
    if (platform === "spotify") return "bg-emerald-400";
    if (platform === "youtube") return "bg-red-400";
    if (platform === "local") return "bg-cyan-400";
    return "bg-accent";
  }
</script>

<div class="@container flex flex-col gap-6 pb-8">
  <div {@attach glassSurface} class="glass-heading flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 class="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
        {t("stats.title")}
      </h1>
      <p class="mt-0.5 text-[13px] text-zinc-400">
        {t("stats.subtitle")}
      </p>
    </div>

    {#if !isEmpty}
      <button
        type="button"
        onclick={handleResetClick}
        class="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition {confirmReset
          ? 'bg-red-500/25 text-red-100 ring-1 ring-red-400/50'
          : 'bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12] hover:text-white'}"
      >
        <RotateCcw class="h-3.5 w-3.5" />
        {confirmReset ? t("stats.resetConfirm") : t("stats.reset")}
      </button>
    {/if}
  </div>

  {#if isEmpty}
    <div class="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] px-6 py-20 text-center">
      <div class="accent-soft-bg text-accent-soft mb-4 flex h-14 w-14 items-center justify-center rounded-2xl">
        <BarChart3 class="h-7 w-7" />
      </div>
      <h2 class="text-[16px] font-bold text-white">{t("stats.emptyTitle")}</h2>
      <p class="mt-1.5 max-w-md text-[13px] text-zinc-400">
        {t("stats.emptyBody")}
      </p>
    </div>
  {:else}
    <!-- 4 KPI Cards -->
    <div class="stats-grid grid grid-cols-2 gap-3 @min-[700px]:grid-cols-4">
      <div {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 ring-1 ring-white/[0.06]">
        <div class="flex items-center gap-2 text-[11.5px] font-semibold text-zinc-400">
          <Clock3 class="text-accent-soft h-4 w-4" />
          <span>{t("stats.totalTime")}</span>
        </div>
        <p class="mt-2 text-2xl font-extrabold tracking-tight tabular-nums text-white">
          {formatListenDuration(stats.totalListenMs)}
        </p>
      </div>

      <div {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 ring-1 ring-white/[0.06]">
        <div class="flex items-center gap-2 text-[11.5px] font-semibold text-zinc-400">
          <Sparkles class="text-accent-soft h-4 w-4" />
          <span>{t("stats.totalPlays")}</span>
        </div>
        <p class="mt-2 text-2xl font-extrabold tracking-tight tabular-nums text-white">
          {stats.totalPlays.toLocaleString()}
        </p>
      </div>

      <div {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 ring-1 ring-white/[0.06]">
        <div class="flex items-center gap-2 text-[11.5px] font-semibold text-zinc-400">
          <Users class="text-accent-soft h-4 w-4" />
          <span>{t("stats.uniqueArtists")}</span>
        </div>
        <p class="mt-2 text-2xl font-extrabold tracking-tight tabular-nums text-white">
          {uniqueArtistsCount.toLocaleString()}
        </p>
      </div>

      <div {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 ring-1 ring-white/[0.06]">
        <div class="flex items-center gap-2 text-[11.5px] font-semibold text-zinc-400">
          <Flame class="text-accent-soft h-4 w-4" />
          <span>{t("stats.peakHour")}</span>
        </div>
        <p class="mt-2 text-2xl font-extrabold tracking-tight tabular-nums text-white">
          {peakHourLabel}
        </p>
      </div>
    </div>

    <!-- 14-day Activity Bar Chart -->
    <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
      <h2 class="mb-4 text-[15px] font-bold text-white">
        {t("stats.activity14d")}
      </h2>
      <div class="flex h-36 gap-1 @min-[500px]:gap-2">
        {#each daily as day, idx (day.dateKey)}
          {const pct = $derived(day.ms > 0 ? Math.max(8, Math.round((day.ms / maxDailyMs) * 100)) : 3)}
          {const isToday = $derived(idx === daily.length - 1)}
          <div
            class="group grid min-w-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_16px] justify-items-center gap-1.5"
            title={`${day.label}: ${formatListenDuration(day.ms)}`}
          >
            <div class="flex min-h-0 w-full items-end">
              <div
                class="w-full rounded-t-md transition-all duration-300 {day.ms > 0
                  ? isToday
                    ? 'bg-accent shadow-[0_0_12px_rgba(var(--sc-accent-rgb),0.45)]'
                    : 'bg-[var(--sc-accent)]/60 group-hover:bg-[var(--sc-accent)]'
                  : 'bg-white/[0.06]'}"
                style="height: {pct}%;"
              ></div>
            </div>
            <span class="whitespace-nowrap text-[9.5px] sm:text-[10px] tabular-nums {isToday ? 'justify-self-end @min-[500px]:justify-self-center font-bold text-white' : 'text-zinc-500'}">
              {idx % 2 === 1 || isToday ? day.label : ""}
            </span>
          </div>
        {/each}
      </div>
    </section>

    <!-- Top Artists & Top Tracks -->
    <div class="grid grid-cols-1 gap-5 @min-[790px]:grid-cols-2">
      <!-- Top Artists -->
      <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <h2 class="mb-3.5 text-[15px] font-bold text-white">
          {t("stats.topArtists")}
        </h2>
        <div class="flex flex-col gap-1.5">
          {#each topArtists as artist, idx (artist.artist)}
            {const art = $derived(resolveThumbnailSrc(artist.artworkUrl))}
            <button
              type="button"
              onclick={() => void player.openArtistByName(artist.artist)}
              class="group flex items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-white/[0.06]"
            >
              <span class="w-5 shrink-0 text-center text-[12px] font-bold tabular-nums text-zinc-500">
                {idx + 1}
              </span>
              <div class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-800 ring-1 ring-white/[0.08]">
                {#if art}
                  <img src={art} alt={artist.artist} class="h-full w-full object-cover" />
                {:else}
                  <Users class="h-4 w-4 text-zinc-500" />
                {/if}
              </div>
              <div class="min-w-0 flex-1">
                <p class="truncate text-[13.5px] font-semibold text-zinc-100 group-hover:text-white">
                  {artist.artist}
                </p>
                <p class="truncate text-[11.5px] text-zinc-400">
                  {formatListenDuration(artist.totalListenMs)} · {t("stats.playsCount", { count: artist.playCount })}
                </p>
              </div>
            </button>
          {/each}
        </div>
      </section>

      <!-- Top Tracks -->
      <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <h2 class="mb-3.5 text-[15px] font-bold text-white">
          {t("stats.topTracks")}
        </h2>
        <div class="flex flex-col gap-1.5">
          {#each topTracks as tr, idx (tr.trackId)}
            {const art = $derived(resolveThumbnailSrc(tr.artworkUrl))}
            {const barPct = $derived(Math.max(8, Math.round(((tr.playCount * 1000 + tr.totalListenMs / 1000) / maxTrackScore) * 100)))}
            <div class="group relative flex items-center gap-3 overflow-hidden rounded-xl px-2.5 py-2 transition hover:bg-white/[0.06]">
              <div
                class="pointer-events-none absolute inset-y-0 left-0 bg-[var(--sc-accent)]/[0.08]"
                style="width: {barPct}%;"
              ></div>
              <span class="relative w-5 shrink-0 text-center text-[12px] font-bold tabular-nums text-zinc-500">
                {idx + 1}
              </span>
              <button
                type="button"
                onclick={() => handlePlayStatTrack(tr)}
                aria-label={tr.title}
                class="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.08]"
              >
                {#if art}
                  <img src={art} alt={tr.title} class="h-full w-full object-cover" />
                {:else}
                  <Disc3 class="h-4 w-4 text-zinc-500" />
                {/if}
                <span class="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 transition group-hover:opacity-100">
                  <Play class="h-4 w-4 fill-white text-white" />
                </span>
              </button>
              <div class="relative min-w-0 flex-1">
                <button
                  type="button"
                  onclick={() => handlePlayStatTrack(tr)}
                  class="block max-w-full truncate text-left text-[13px] font-semibold text-zinc-100 hover:underline"
                >
                  {tr.title}
                </button>
                <button
                  type="button"
                  onclick={() => void player.openArtistByName(tr.artist)}
                  class="block max-w-full truncate text-left text-[11.5px] text-zinc-400 hover:text-white hover:underline"
                >
                  {tr.artist}
                </button>
              </div>
              <span class="relative shrink-0 text-right text-[11.5px] font-semibold tabular-nums text-zinc-300">
                {t("stats.playsCount", { count: tr.playCount })}
              </span>
            </div>
          {/each}
        </div>
      </section>
    </div>

    <!-- Source Breakdown -->
    {#if sources.length > 0}
      <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <h2 class="mb-3 text-[15px] font-bold text-white">
          {t("stats.sourcesTitle")}
        </h2>
        <div class="flex h-3 w-full overflow-hidden rounded-full bg-white/[0.06]">
          {#each sources as src (src.platform)}
            {const pct = $derived(Math.max(4, (src.totalListenMs / totalSourceMs) * 100))}
            <div
              class="{sourceColorClass(src.platform)} h-full transition-all"
              style="width: {pct}%;"
              title={`${sourceLabel(src.platform)}: ${formatListenDuration(src.totalListenMs)}`}
            ></div>
          {/each}
        </div>
        <div class="mt-3 flex flex-wrap gap-4">
          {#each sources as src (src.platform)}
            <div class="flex items-center gap-2 text-[12px] text-zinc-300">
              <span class="h-2.5 w-2.5 rounded-full {sourceColorClass(src.platform)}"></span>
              <span class="font-semibold text-white">{sourceLabel(src.platform)}</span>
              <span class="text-zinc-400">
                {Math.round((src.totalListenMs / totalSourceMs) * 100)}% · {formatListenDuration(src.totalListenMs)}
              </span>
            </div>
          {/each}
        </div>
      </section>
    {/if}
  {/if}
</div>
