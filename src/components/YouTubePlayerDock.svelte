<script lang="ts">
  import { Maximize2, Minimize2, PlaySquare } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { player } from "../stores/player.svelte";

  let compact = $state(false);
</script>

<div
  class="bodo-modal fixed right-4 bottom-[96px] z-30 overflow-hidden rounded-xl border border-white/[0.12] shadow-2xl shadow-black/70 backdrop-blur-xl transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] {player.isYouTubeIframeActive
    ? compact
      ? 'w-[210px] translate-y-0 opacity-100 pointer-events-auto'
      : 'w-[272px] translate-y-0 opacity-100 pointer-events-auto'
    : 'w-[240px] translate-y-6 opacity-0 pointer-events-none'}"
>
  <div class="flex items-center justify-between gap-2 border-b border-white/[0.06] bg-white/[0.04] px-2.5 py-1.5">
    <span class="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-zinc-200">
      <PlaySquare class="h-3.5 w-3.5 shrink-0 text-red-500" />
      <span class="truncate">
        {player.currentTrack?.sourcePlatform === "spotify"
          ? t("ytDock.spotifyViaYoutube")
          : "YouTube Player"}
      </span>
    </span>
    <button
      type="button"
      onclick={() => (compact = !compact)}
      title={compact ? t("ytDock.expand") : t("ytDock.collapse")}
      class="rounded p-0.5 text-zinc-400 transition hover:bg-white/10 hover:text-white"
    >
      {#if compact}
        <Maximize2 class="h-3 w-3" />
      {:else}
        <Minimize2 class="h-3 w-3" />
      {/if}
    </button>
  </div>

  <div
    class="relative w-full bg-black transition-[height] duration-300 {compact ? 'h-[118px]' : 'h-[153px]'}"
  >
    <div id="yt-player-host" class="h-full w-full"></div>
  </div>
</div>
