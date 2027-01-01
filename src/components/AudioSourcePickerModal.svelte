<script lang="ts">
  import { glassSurface } from "../services/glassSurfaces";
  import {
    AlertCircle,
    AudioLines,
    Check,
    Disc3,
    Loader2,
    RotateCcw,
    Search,
    X,
  } from "@lucide/svelte";
  import type { TranslationKey } from "../i18n";
  import { t } from "../i18n/i18n.svelte";
  import {
    formatDuration,
    resolveYouTubeAudioStream,
    searchYouTubeVersions,
  } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import type { YouTubeCandidate, YouTubeSourceKind } from "../types/music";

  const SOURCE_BADGES: Record<
    YouTubeSourceKind,
    { labelKey: TranslationKey; className: string }
  > = {
    ytmusic_song: {
      labelKey: "source.ytmusic",
      className: "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30",
    },
    topic: {
      labelKey: "source.topic",
      className: "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/25",
    },
    official_audio: {
      labelKey: "source.officialAudio",
      className: "bg-white/[0.08] text-zinc-200 ring-1 ring-white/[0.12]",
    },
    music_video: {
      labelKey: "source.musicVideo",
      className: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/25",
    },
    other: {
      labelKey: "source.other",
      className: "bg-white/[0.06] text-zinc-400 ring-1 ring-white/[0.08]",
    },
  };

  let query = $state("");
  let results = $state<YouTubeCandidate[]>([]);
  let isLoading = $state(false);
  let error = $state<string | null>(null);
  let verifyingVideoId = $state<string | null>(null);
  let blockedErrors = $state<Record<string, string>>({});
  let searchSeq = 0;
  let activeTrackId: string | null = null;

  const track = $derived(player.sourcePickerTrack);
  const pinned = $derived(
    track ? player.pinnedYouTubeVersions[track.id] : undefined,
  );

  async function runSearch(customQuery?: string | null) {
    const current = player.sourcePickerTrack;
    if (!current) return;
    const seq = ++searchSeq;
    isLoading = true;
    error = null;
    blockedErrors = {};
    try {
      const items = await searchYouTubeVersions(
        current.title,
        current.artist,
        current.durationMs,
        customQuery,
      );
      if (seq !== searchSeq) return;
      results = items;
      if (items.length === 0) {
        error = t("source.noResults");
      }
    } catch (err) {
      if (seq !== searchSeq) return;
      results = [];
      error =
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : t("source.searchError");
    } finally {
      if (seq === searchSeq) {
        isLoading = false;
      }
    }
  }

  $effect(() => {
    const id = track?.id ?? null;
    activeTrackId = id;
    if (!track) {
      searchSeq += 1;
      return;
    }
    query = `${track.artist} ${track.title}`.trim();
    verifyingVideoId = null;
    blockedErrors = {};
    void runSearch(null);
  });

  function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    void runSearch(query.trim() || null);
  }

  async function handleSelectCandidate(cand: YouTubeCandidate) {
    if (!track || verifyingVideoId) return;
    const requestedTrackId = track.id;
    verifyingVideoId = cand.videoId;
    const nextErrors = { ...blockedErrors };
    delete nextErrors[cand.videoId];
    blockedErrors = nextErrors;

    try {
      await resolveYouTubeAudioStream(
        track.title,
        track.artist,
        track.durationMs,
        cand.videoId,
        player.settings.audioQuality,
        false,
        true,
      );
      if (activeTrackId !== requestedTrackId) return;
      verifyingVideoId = null;
      player.selectTrackYouTubeVersion(track, {
        videoId: cand.videoId,
        title: cand.title,
        channel: cand.channel,
      });
    } catch (err) {
      if (activeTrackId !== requestedTrackId) return;
      const msg =
        typeof err === "string"
          ? err
          : err instanceof Error
            ? err.message
            : t("source.loadError");
      blockedErrors = { ...blockedErrors, [cand.videoId]: msg };
      verifyingVideoId = null;
    }
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (track && e.key === "Escape") {
      player.closeSourcePicker();
    }
  }}
/>

{#if track}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="animate-backdrop-fade fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4 backdrop-blur-sm"
    onclick={player.closeSourcePicker}
  >
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      {@attach glassSurface} class="bodo-modal animate-modal-pop flex max-h-[88dvh] sm:max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl shadow-2xl ring-1 ring-white/10"
      onclick={(e) => e.stopPropagation()}
    >
      <!-- Cabecera -->
      <div class="flex items-start justify-between gap-3 border-b border-white/[0.06] px-4 py-3.5 sm:px-5 sm:py-4">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <AudioLines class="text-accent h-4 w-4 shrink-0" />
            <h2 class="text-[15px] font-bold text-white">
              {t("source.title")}
            </h2>
            {#if pinned}
              <span class="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                <Check class="h-2.5 w-2.5" strokeWidth={3} />
                {t("source.saved")}
              </span>
            {/if}
          </div>
          <p class="mt-1 truncate text-[12.5px] font-medium text-zinc-200">
            {track.title} · {track.artist}{track.durationMs > 0
              ? ` · ${formatDuration(track.durationMs)}`
              : ""}
          </p>
          <p class="mt-0.5 text-[11.5px] text-zinc-400">
            {t("source.subtitle")}
          </p>
          {#if pinned}
            <button
              type="button"
              onclick={() => player.resetTrackYouTubeVersion(track.id)}
              class="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-white/[0.12] hover:text-white"
            >
              <RotateCcw class="h-3 w-3" />
              {t("source.resetAuto")}
            </button>
          {/if}
        </div>
        <button
          type="button"
          onclick={player.closeSourcePicker}
          aria-label={t("common.close")}
          class="rounded-full p-1.5 text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
        >
          <X class="h-4 w-4" />
        </button>
      </div>

      <!-- Buscador o enlace directo -->
      <form
        onsubmit={handleSubmit}
        class="flex items-center gap-2 border-b border-white/[0.06] px-4 py-3 sm:px-5"
      >
        <div class="relative flex-1">
          <Search class="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            bind:value={query}
            placeholder={t("source.searchPlaceholder")}
            class="bodo-input h-9 w-full rounded-xl pr-3 pl-9 text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/10 outline-none focus:ring-[var(--sc-accent)]/60"
          />
        </div>
        <button
          type="submit"
          disabled={isLoading || Boolean(verifyingVideoId)}
          class="bg-accent inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl px-4 text-[12.5px] font-bold text-white transition active:scale-95 disabled:opacity-50"
        >
          {#if isLoading}
            <Loader2 class="h-3.5 w-3.5 animate-spin" />
          {/if}
          {t("common.search")}
        </button>
      </form>

      <!-- Resultados -->
      <div class="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {#if isLoading}
          <div class="flex flex-col items-center justify-center gap-2.5 py-12 text-zinc-400">
            <Loader2 class="text-accent h-5 w-5 animate-spin" />
            <p class="text-[12.5px]">{t("source.searching")}</p>
          </div>
        {:else if error}
          <div class="px-4 py-12 text-center text-[12.5px] text-zinc-400">
            {error}
          </div>
        {:else}
          <ul class="flex flex-col gap-1">
            {#each results as cand (cand.videoId)}
              {const isPinnedActive = $derived(pinned?.videoId === cand.videoId)}
              {const isCurrentActive = $derived(!pinned && cand.videoId === track.youtubeVideoId)}
              {const isVerifying = $derived(verifyingVideoId === cand.videoId)}
              {const blockedMsg = $derived(blockedErrors[cand.videoId])}
              {const badge = $derived(SOURCE_BADGES[cand.sourceKind] ?? SOURCE_BADGES.other)}
              {const durMatch = $derived(
                track.durationMs > 0 &&
                cand.durationMs > 0 &&
                Math.abs(cand.durationMs - track.durationMs) <= 5_000,
              )}
              <li>
                <button
                  type="button"
                  disabled={Boolean(verifyingVideoId)}
                  onclick={() => void handleSelectCandidate(cand)}
                  class="glass-tile group flex w-full flex-col gap-1.5 rounded-xl px-2.5 py-2 text-left transition disabled:cursor-wait {blockedMsg
                    ? 'bg-red-500/[0.08] ring-1 ring-red-500/25'
                    : isPinnedActive
                      ? 'bg-emerald-500/[0.09] ring-1 ring-emerald-500/35'
                      : isCurrentActive
                        ? 'accent-soft-bg ring-1 ring-[var(--sc-accent)]/40'
                        : 'hover:bg-white/[0.06]'}"
                >
                  <div class="flex w-full items-center gap-3">
                    <div class="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/[0.08]">
                      {#if cand.thumbnailUrl}
                        <img
                          src={cand.thumbnailUrl}
                          alt={cand.title}
                          loading="lazy"
                          class="h-full w-full object-cover"
                        />
                      {:else}
                        <Disc3 class="h-4 w-4 text-zinc-500" />
                      {/if}
                      {#if isVerifying}
                        <div class="absolute inset-0 flex items-center justify-center bg-black/65">
                          <Loader2 class="h-4 w-4 animate-spin text-white" />
                        </div>
                      {/if}
                    </div>

                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-1.5">
                        <p class="truncate text-[13px] font-semibold text-white">
                          {cand.title}
                        </p>
                        {#if isPinnedActive}
                          <span class="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-500 px-1.5 py-[1px] text-[9.5px] font-bold text-zinc-950 uppercase">
                            <Check class="h-2.5 w-2.5" strokeWidth={3} />
                            {t("source.savedBadge")}
                          </span>
                        {/if}
                        {#if isCurrentActive}
                          <span class="bg-accent inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-[1px] text-[9.5px] font-bold text-white uppercase">
                            {t("source.inUseBadge")}
                          </span>
                        {/if}
                      </div>
                      <p class="mt-0.5 truncate text-[11.5px] text-zinc-400">
                        {cand.channel}{cand.album ? ` · ${cand.album}` : ""}
                      </p>
                      <div class="mt-1 flex items-center gap-1.5">
                        <span
                          class="inline-flex items-center rounded px-1.5 py-[1px] text-[9.5px] font-semibold {badge.className}"
                        >
                          {t(badge.labelKey)}
                        </span>
                        {#if isVerifying}
                          <span class="text-[10.5px] font-medium text-zinc-300">
                            {t("source.verifying")}
                          </span>
                        {/if}
                      </div>
                    </div>

                    <span
                      class="shrink-0 text-[12px] font-medium tabular-nums {durMatch
                        ? 'text-emerald-400'
                        : 'text-zinc-400'}"
                    >
                      {cand.durationMs > 0 ? formatDuration(cand.durationMs) : "—"}
                    </span>
                  </div>

                  {#if blockedMsg}
                    <div class="flex items-center gap-1.5 rounded-lg bg-red-500/15 px-2.5 py-1.5 text-[11px] font-medium text-red-200">
                      <AlertCircle class="h-3.5 w-3.5 shrink-0 text-red-300" />
                      <span>
                        {blockedMsg.toLowerCase().includes("bloque")
                          ? t("source.blockedError")
                          : blockedMsg}
                      </span>
                    </div>
                  {/if}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </div>
  </div>
{/if}
