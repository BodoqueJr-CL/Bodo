<script lang="ts">
  import { untrack } from "svelte";
  import {
    ArrowDown,
    Check,
    FileText,
    Loader2,
    Music2,
    RotateCcw,
    Search,
    Timer,
    X,
  } from "@lucide/svelte";
  import type { TranslationKey } from "../i18n";
  import { t } from "../i18n/i18n.svelte";
  import { audioEngine } from "../services/audioEngine";
  import { formatDuration, searchLyricsCandidates } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";
  import type { LyricLine, LyricsCandidate } from "../types/music";

  const SOURCE_LABEL_KEYS: Record<string, TranslationKey> = {
    custom: "lyrics.sourceCustom",
    sidecar: "lyrics.sourceSidecar",
    embedded: "lyrics.sourceEmbedded",
    online: "lyrics.sourceOnline",
  };

  interface Props {
    variant?: "panel" | "full";
  }

  let { variant = "panel" }: Props = $props();

  function findActiveLineIndex(lines: LyricLine[], effectiveMs: number): number {
    let idx = -1;
    for (let i = 0; i < lines.length; i += 1) {
      const tm = lines[i].timeMs;
      if (tm !== null && tm <= effectiveMs) {
        idx = i;
      } else if (tm !== null) {
        break;
      }
    }
    return idx;
  }

  function computeWordFillPercentages(
    lines: LyricLine[],
    idx: number,
    effectiveMs: number,
  ): number[] {
    const line = lines[idx];
    if (!line || line.timeMs === null || !line.text) return [];

    if (line.words && line.words.length >= 2) {
      return line.words.map((w, wi) => {
        const start = w.timeMs;
        const nextWordStart =
          wi + 1 < line.words!.length ? line.words![wi + 1].timeMs : undefined;
        const fallbackEnd =
          nextWordStart && nextWordStart > start
            ? nextWordStart
            : start + Math.max(240, w.text.length * 85);
        const end = w.endMs && w.endMs > start ? w.endMs : fallbackEnd;
        const p = (effectiveMs - start) / Math.max(60, end - start);
        return Math.max(0, Math.min(1, p)) * 112;
      });
    }

    const words = line.text.split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];

    let next: LyricLine | undefined;
    for (let i = idx + 1; i < lines.length; i += 1) {
      if (lines[i].timeMs !== null) {
        next = lines[i];
        break;
      }
    }
    const gap = next?.timeMs != null ? next.timeMs - line.timeMs : 4500;
    const sungFor = Math.min(
      Math.max(gap - 120, 480),
      Math.max(1500, line.text.length * 82),
    );
    const lineProgress = Math.max(
      0,
      Math.min(100, ((effectiveMs - line.timeMs) / sungFor) * 100),
    );

    const weights = words.map((w) => Math.max(w.length, 2) + 0.9);
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const pos = (lineProgress / 100) * totalWeight;

    let start = 0;
    return words.map((_, i) => {
      const w = weights[i];
      const fill = Math.max(0, Math.min(1, (pos - start) / w));
      start += w;
      return fill * 112;
    });
  }

  function getLineWords(line: LyricLine): string[] {
    if (line.words && line.words.length >= 2) {
      return line.words.map((w) => w.text);
    }
    return line.text.split(/\s+/).filter(Boolean);
  }

  function formatOffsetLabel(offsetMs: number): string {
    if (offsetMs === 0) return "0.0s";
    const sec = (offsetMs / 1000).toFixed(1);
    return offsetMs > 0 ? `+${sec}s` : `${sec}s`;
  }

  let containerEl = $state<HTMLDivElement | null>(null);
  let lineRefs: (HTMLElement | null)[] = [];
  let wordRefs: (HTMLSpanElement | null)[] = [];
  let readingTimer: ReturnType<typeof setTimeout> | null = null;
  let activeIdxRaw = -1;

  let activeIdx = $state(-1);
  let reading = $state(false);
  let showOffsetBar = $state(false);
  let showSearch = $state(false);
  let searchQuery = $state("");
  let candidates = $state<LyricsCandidate[]>([]);
  let isSearching = $state(false);
  let searchError = $state<string | null>(null);

  const currentTrack = $derived(player.currentTrack);
  const lyrics = $derived(player.lyrics);
  const trackId = $derived(currentTrack?.id ?? "");
  const pinnedId = $derived(
    trackId ? player.pinnedLyrics[trackId] ?? null : null,
  );
  const offsetMs = $derived(trackId ? player.lyricOffsets[trackId] ?? 0 : 0);
  const isCustom = $derived(Boolean(currentTrack?.customLrcPath));
  const full = $derived(variant === "full");
  const trackKey = $derived(
    `${trackId}|${currentTrack?.customLrcPath ?? ""}|${pinnedId ?? ""}`,
  );
  const firstTimedMs = $derived(
    lyrics?.lines.find((l) => l.timeMs !== null)?.timeMs ?? null,
  );
  const showIntroDots = $derived(
    Boolean(
      lyrics?.synced &&
        activeIdx === -1 &&
        firstTimedMs !== null &&
        firstTimedMs >= 2800,
    ),
  );
  const effectiveDurationMs = $derived(
    Math.max(player.durationMs, currentTrack?.durationMs ?? 0),
  );
  const badgeText = $derived.by(() => {
    if (player.isLoadingLyrics) return t("lyrics.searching");
    if (!lyrics) return t("lyrics.none");
    const srcKey = SOURCE_LABEL_KEYS[lyrics.source] ?? "lyrics.sourceFallback";
    const src = t(srcKey);
    if (lyrics.wordSynced) return t("lyrics.wordByWord", { source: src });
    if (lyrics.synced) return src;
    return t("lyrics.unsynced", { source: src });
  });

  function syncWordFillsDom(idx: number, effectiveMs: number) {
    if (!lyrics?.synced || idx < 0) return;
    const fills = computeWordFillPercentages(lyrics.lines, idx, effectiveMs);
    wordRefs.length = fills.length;
    for (let i = 0; i < fills.length; i += 1) {
      const el = wordRefs[i];
      if (el) el.style.setProperty("--wp", `${fills[i].toFixed(1)}%`);
    }
  }

  function scrollToActive(smooth = true) {
    if (!containerEl) return;
    const el = activeIdx >= 0 ? lineRefs[activeIdx] : null;
    if (!el) {
      if (activeIdx < 0) {
        containerEl.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
      }
      return;
    }
    const cRect = containerEl.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    const relativeTop = eRect.top - cRect.top + containerEl.scrollTop;
    const anchor = containerEl.clientHeight * (full ? 0.36 : 0.38);
    containerEl.scrollTo({
      top: Math.max(0, relativeTop - anchor + el.clientHeight / 2),
      behavior: smooth ? "smooth" : "auto",
    });
  }

  function startReading() {
    reading = true;
    if (readingTimer) clearTimeout(readingTimer);
    readingTimer = setTimeout(() => (reading = false), 4500);
  }

  function resumeFollow() {
    if (readingTimer) clearTimeout(readingTimer);
    reading = false;
    requestAnimationFrame(() => scrollToActive(true));
  }

  function stopFollowingReset() {
    if (readingTimer) clearTimeout(readingTimer);
    reading = false;
  }

  async function runManualSearch(queryText?: string) {
    if (!currentTrack) return;
    isSearching = true;
    searchError = null;
    try {
      const list = await searchLyricsCandidates(
        currentTrack.title,
        currentTrack.artist,
        currentTrack.durationMs,
        queryText?.trim() || null,
      );
      candidates = list;
      if (list.length === 0) searchError = t("lyrics.searchEmpty");
    } catch {
      searchError = t("lyrics.searchError");
    } finally {
      isSearching = false;
    }
  }

  function handleOpenSearch() {
    const next = !showSearch;
    showSearch = next;
    showOffsetBar = false;
    if (next && currentTrack) {
      searchQuery = `${currentTrack.artist} ${currentTrack.title}`.trim();
      void runManualSearch();
    }
  }

  function handleSearchSubmit(e: SubmitEvent) {
    e.preventDefault();
    void runManualSearch(searchQuery);
  }

  $effect(() => {
    void trackKey;
    showSearch = false;
    candidates = [];
    searchError = null;
    activeIdx = -1;
    activeIdxRaw = -1;
    void player.loadLyricsForCurrent();
  });

  $effect(() => {
    if (showSearch && currentTrack && !searchQuery) {
      searchQuery = `${currentTrack.artist} ${currentTrack.title}`.trim();
    }
  });

  $effect(() => () => {
    if (readingTimer) clearTimeout(readingTimer);
  });

  // Motor rAF a 60fps: actualiza --wp directamente en el DOM sin re-renderizar cada frame
  $effect(() => {
    const currentLyrics = lyrics;
    const playing = player.isPlaying;
    const offset = offsetMs;

    if (!currentLyrics?.synced) {
      activeIdx = -1;
      activeIdxRaw = -1;
      return;
    }

    const update = (fallbackElapsedMs: number) => {
      const liveSec = audioEngine.getCurrentTimeSec();
      const baseMs = liveSec > 0 ? liveSec * 1000 : fallbackElapsedMs;
      const effectiveMs = baseMs + offset + 90;
      const nextIdx = findActiveLineIndex(currentLyrics.lines, effectiveMs);
      if (nextIdx !== activeIdxRaw) {
        activeIdxRaw = nextIdx;
        activeIdx = nextIdx;
      }
      syncWordFillsDom(nextIdx, effectiveMs);
    };

    if (!playing) {
      // Subscribe to elapsedMs while paused so manual seeks refresh immediately
      update(player.elapsedMs);
      return;
    }

    update(untrack(() => player.elapsedMs));

    let rafId = 0;
    const loop = () => {
      if (!document.hidden) {
        update(untrack(() => player.elapsedMs));
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  });

  $effect(() => {
    if (!lyrics?.synced || activeIdx < 0) return;
    const liveSec = audioEngine.getCurrentTimeSec();
    const baseMs = liveSec > 0 ? liveSec * 1000 : player.elapsedMs;
    syncWordFillsDom(activeIdx, baseMs + offsetMs + 90);
  });

  $effect(() => {
    void activeIdx;
    if (reading || showSearch) return;
    scrollToActive(true);
  });
</script>

<div class="relative flex h-full min-h-0 flex-col">
  <!-- Barra superior compacta de letras -->
  <div class="flex shrink-0 items-center justify-between gap-2 px-3 pb-2">
    <div class="flex min-w-0 items-center gap-1.5">
      <span class="truncate text-[11px] font-medium text-zinc-400">
        {badgeText}
      </span>
      {#if pinnedId && !isCustom}
        <span
          class="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
          title={t("lyrics.pinnedTooltip")}
        ></span>
      {/if}
    </div>

    <div class="flex shrink-0 items-center gap-1">
      {#if lyrics?.synced}
        <button
          type="button"
          onclick={() => {
            showOffsetBar = !showOffsetBar;
            showSearch = false;
          }}
          title={t("lyrics.adjustSync")}
          aria-label={t("lyrics.adjustSync")}
          class="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10.5px] font-semibold tabular-nums transition {showOffsetBar ||
          offsetMs !== 0
            ? 'accent-soft-bg text-accent-soft'
            : 'bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12]'}"
        >
          <Timer class="h-3 w-3" />
          {offsetMs !== 0 ? formatOffsetLabel(offsetMs) : t("lyrics.syncBtn")}
        </button>
      {/if}

      <button
        type="button"
        onclick={handleOpenSearch}
        disabled={!currentTrack}
        title={t("lyrics.searchOther")}
        aria-label={t("lyrics.searchBtn")}
        class="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold transition disabled:opacity-40 {showSearch
          ? 'bg-white text-zinc-900'
          : 'bg-white/[0.06] text-zinc-200 hover:bg-white/[0.12]'}"
      >
        <Search class="h-3 w-3" />
        {#if full}
          <span class="hidden sm:inline">{t("common.search")}</span>
        {/if}
      </button>

      <button
        type="button"
        onclick={() => void player.attachCustomLrc()}
        disabled={!currentTrack}
        title={t("lyrics.loadLrcTooltip")}
        class="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] font-semibold text-zinc-200 transition hover:bg-white/[0.12] disabled:opacity-40"
      >
        <FileText class="h-3 w-3" />
        <span>.lrc</span>
      </button>

      {#if isCustom}
        <button
          type="button"
          onclick={() => void player.clearCustomLrc()}
          title={t("lyrics.removeLrc")}
          aria-label={t("lyrics.removeLrc")}
          class="rounded-full p-1 text-zinc-400 transition hover:bg-white/10 hover:text-white"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      {/if}
    </div>
  </div>

  <!-- Control fino de desfase / sincronización por canción -->
  {#if showOffsetBar && currentTrack}
    <div class="animate-view-enter mx-3 mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-white/[0.05] px-3 py-2 ring-1 ring-white/[0.08]">
      <span class="text-[11px] font-medium text-zinc-300">
        {t("lyrics.offsetLabel")}
        <strong class="font-mono text-white tabular-nums">
          {formatOffsetLabel(offsetMs)}
        </strong>
      </span>
      <div class="flex items-center gap-1">
        {#each [-500, -100, 100, 500] as delta (delta)}
          <button
            type="button"
            onclick={() =>
              player.setTrackLyricOffset(currentTrack.id, offsetMs + delta)}
            class="rounded-lg bg-white/[0.08] px-2 py-1 text-[10.5px] font-semibold tabular-nums text-zinc-100 transition hover:bg-white/[0.16] active:scale-95"
          >
            {delta > 0 ? `+${delta / 1000}` : delta / 1000}s
          </button>
        {/each}
        {#if offsetMs !== 0}
          <button
            type="button"
            onclick={() => player.setTrackLyricOffset(currentTrack.id, 0)}
            title={t("lyrics.resetOffset")}
            class="ml-0.5 rounded-lg bg-white/[0.08] p-1 text-zinc-300 transition hover:bg-white/[0.16] hover:text-white"
          >
            <RotateCcw class="h-3 w-3" />
          </button>
        {/if}
      </div>
    </div>
  {/if}

  <!-- Buscador manual de letras (LRCLIB) -->
  {#if showSearch}
    <div class="animate-view-enter flex min-h-0 flex-1 flex-col gap-2 px-3 pb-3">
      <form onsubmit={handleSearchSubmit} class="flex shrink-0 items-center gap-1.5">
        <input
          type="text"
          bind:value={searchQuery}
          placeholder={t("lyrics.searchPlaceholder")}
          class="bodo-input h-9 min-w-0 flex-1 rounded-xl px-3 text-[12px] text-white placeholder-zinc-500 ring-1 ring-white/10 outline-none focus:ring-[var(--sc-accent)]/60"
        />
        <button
          type="submit"
          disabled={isSearching}
          class="bg-accent inline-flex h-9 shrink-0 items-center justify-center rounded-xl px-3.5 text-[12px] font-bold text-white transition active:scale-95 disabled:opacity-50"
        >
          {#if isSearching}
            <Loader2 class="h-3.5 w-3.5 animate-spin" />
          {:else}
            {t("common.search")}
          {/if}
        </button>
      </form>

      {#if pinnedId && currentTrack}
        <button
          type="button"
          onclick={() => {
            void player.clearPinnedTrackLyrics(currentTrack.id);
            showSearch = false;
          }}
          class="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full bg-white/[0.07] px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.14] hover:text-white"
        >
          <RotateCcw class="h-3 w-3" />
          {t("lyrics.backToAuto")}
        </button>
      {/if}

      <div class="min-h-0 flex-1 overflow-y-auto pr-1">
        {#if isSearching}
          <div class="flex h-36 items-center justify-center text-zinc-400">
            <Loader2 class="h-5 w-5 animate-spin" />
          </div>
        {:else if searchError}
          <p class="py-8 text-center text-[12px] text-zinc-400">{searchError}</p>
        {:else}
          <ul class="flex flex-col gap-1.5">
            {#each candidates as cand (cand.id)}
              {const isActive = $derived(lyrics?.lrclibId === cand.id)}
              {const durMatch = $derived(
                currentTrack &&
                currentTrack.durationMs > 0 &&
                cand.durationMs > 0 &&
                Math.abs(cand.durationMs - currentTrack.durationMs) <= 5000,
              )}
              <li>
                <button
                  type="button"
                  onclick={() => {
                    if (!currentTrack) return;
                    void player.pinTrackLyrics(currentTrack.id, cand.id);
                    showSearch = false;
                  }}
                  aria-pressed={isActive}
                  class="glass-tile flex w-full flex-col gap-1 rounded-xl p-2.5 text-left ring-1 transition {isActive
                    ? 'accent-soft-bg ring-[var(--sc-accent)]/60'
                    : 'bg-white/[0.03] ring-white/[0.07] hover:bg-white/[0.08]'}"
                >
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                      <p class="truncate text-[12.5px] font-semibold text-white">
                        {cand.trackName}
                      </p>
                      <p class="truncate text-[11px] text-zinc-400">
                        {cand.artistName}{cand.albumName
                          ? ` · ${cand.albumName}`
                          : ""}
                      </p>
                    </div>
                    <span
                      class="shrink-0 text-[11px] font-semibold tabular-nums {durMatch
                        ? 'text-emerald-400'
                        : 'text-zinc-400'}"
                    >
                      {cand.durationMs > 0 ? formatDuration(cand.durationMs) : "—"}
                    </span>
                  </div>

                  <div class="flex flex-wrap items-center gap-1.5">
                    <span
                      class="rounded px-1.5 py-[1px] text-[9.5px] font-bold uppercase {cand.synced
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-white/[0.08] text-zinc-400'}"
                    >
                      {cand.synced
                        ? t("lyrics.badgeSynced")
                        : t("lyrics.badgePlain")}
                    </span>
                    {#if isActive}
                      <span class="inline-flex items-center gap-0.5 rounded bg-white/15 px-1.5 py-[1px] text-[9.5px] font-bold text-white uppercase">
                        <Check class="h-2.5 w-2.5" strokeWidth={3} />
                        {t("lyrics.badgeCurrent")}
                      </span>
                    {/if}
                    {#if cand.preview}
                      <span class="min-w-0 flex-1 truncate text-[10.5px] text-zinc-500 italic">
                        “{cand.preview}”
                      </span>
                    {/if}
                  </div>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </div>
  {:else}
    <!-- Lienzo principal de letras con scroll suave y máscara -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      bind:this={containerEl}
      onwheel={startReading}
      ontouchmove={startReading}
      class="lyrics-scroll relative min-h-0 flex-1 overflow-y-auto px-4 sm:px-5"
      style="mask-image: linear-gradient(to bottom, transparent 0, #000 10%, #000 86%, transparent 100%); -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 10%, #000 86%, transparent 100%);"
    >
      {#if player.isLoadingLyrics}
        <div class="flex h-full flex-col items-center justify-center gap-2.5 text-zinc-400">
          <Loader2 class="text-accent-soft h-5 w-5 animate-spin" />
          <span class="text-[12px]">{t("lyrics.searchingSynced")}</span>
        </div>
      {:else if !lyrics}
        <div class="flex h-full flex-col items-center justify-center px-4 text-center">
          <div class="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.05] text-zinc-400">
            <Music2 class="h-5 w-5" />
          </div>
          <p class="text-[13.5px] font-semibold text-zinc-200">
            {t("lyrics.notFoundTitle")}
          </p>
          <p class="mt-1 max-w-[260px] text-[11.5px] leading-relaxed text-zinc-500">
            {t("lyrics.notFoundBody")}
          </p>
          <div class="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onclick={handleOpenSearch}
              disabled={!currentTrack}
              class="bg-accent inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-bold text-white transition active:scale-95 disabled:opacity-40"
            >
              <Search class="h-3.5 w-3.5" />
              {t("lyrics.searchBtn")}
            </button>
            <button
              type="button"
              onclick={() => void player.attachCustomLrc()}
              disabled={!currentTrack}
              class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.15] disabled:opacity-40"
            >
              <FileText class="h-3.5 w-3.5" />
              {t("lyrics.loadLrc")}
            </button>
          </div>
        </div>
      {:else}
        <div
          class="flex flex-col {full
            ? 'gap-5 sm:gap-7 py-[26vh] sm:py-[36vh]'
            : 'gap-4 py-[36%]'}"
        >
          {#if showIntroDots}
            <div
              class="lyric-line lyric-active mb-1 text-left"
              style="--lo: 1; --ls: 1;"
            >
              <span
                class="lyric-dots {player.isPlaying
                  ? 'lyric-dots-live'
                  : ''} {full ? 'text-[34px]' : 'text-[24px]'}"
                aria-label={t("lyrics.introAria")}
              >
                <i></i>
                <i></i>
                <i></i>
              </span>
            </div>
          {/if}

          {#each lyrics.lines as line, i (i)}
            {const isGap = $derived(!line.text)}
            {const sizeClass = $derived(
              full
              ? "text-[clamp(22px,6vw,42px)] leading-[1.22]"
              : "text-[18.5px] leading-[1.28]",
            )}
            {#if !lyrics.synced || line.timeMs === null}
              <p
                bind:this={lineRefs[i]}
                class="{sizeClass} font-bold text-zinc-200/90"
              >
                {line.text}
              </p>
            {:else}
              {const active = $derived(i === activeIdx)}
              {const isPast = $derived(activeIdx >= 0 && i < activeIdx)}
              {const dist = $derived(activeIdx < 0 ? i + 1 : Math.abs(i - activeIdx))}
              {const blurPx = $derived(reading || active || dist > 4 ? 0 : Math.min(dist, 4) * 0.75)}
              {const opacity = $derived(
                active
                ? 1
                : isPast
                  ? Math.max(0.18, 0.42 - dist * 0.08)
                  : Math.max(0.22, 0.62 - dist * 0.1),
              )}
              {const activeWords = $derived(active && !isGap ? getLineWords(line) : null)}
              <button
                type="button"
                bind:this={lineRefs[i]}
                data-lyric-line
                  data-active={active}
                aria-current={active ? "true" : undefined}
                onclick={() => {
                  if (effectiveDurationMs > 0 && line.timeMs !== null) {
                    const targetMs = Math.max(0, line.timeMs - offsetMs);
                    stopFollowingReset();
                    player.seekTo(targetMs / effectiveDurationMs);
                    activeIdxRaw = i;
                    activeIdx = i;
                  }
                }}
                class="lyric-line {active
                  ? 'lyric-active'
                  : 'text-white'} {sizeClass} text-left font-extrabold tracking-tight"
                style="--lb: {blurPx > 0
                  ? `blur(${blurPx}px)`
                  : 'none'}; --lo: {opacity}; --ls: {active ? 1 : 0.92};"
              >
                {#if isGap}
                  <span
                    class="lyric-dots {active && player.isPlaying
                      ? 'lyric-dots-live'
                      : ''}"
                    aria-label={t("lyrics.instrumentalAria")}
                  >
                    <i></i>
                    <i></i>
                    <i></i>
                  </span>
                {:else if active && activeWords}
                  {#each activeWords as word, wi (wi)}
                    <span
                      bind:this={wordRefs[wi]}
                      class="lyric-word"
                      style="--wp: 0%;"
                    >{wi < activeWords.length - 1 ? `${word} ` : word}</span>
                  {/each}
                {:else}
                  {line.text}
                {/if}
              </button>
            {/if}
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  <!-- Botón flotante para volver a seguir la línea activa tras hacer scroll manual -->
  {#if !showSearch && reading && lyrics?.synced && activeIdx >= 0}
    <button
      type="button"
      onclick={resumeFollow}
      class="animate-toast-in bg-accent accent-shadow absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11.5px] font-bold text-white transition active:scale-95"
    >
      <ArrowDown class="h-3.5 w-3.5" />
      {t("lyrics.follow")}
    </button>
  {/if}
</div>
