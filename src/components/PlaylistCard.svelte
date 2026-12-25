<script lang="ts">
  import { Disc3, Play } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { formatPlayCount, formatTrackCount } from "../services/soundcloud";
  import type { HomePlaylistCard } from "../types/music";
  import VerifiedBadge from "./VerifiedBadge.svelte";

  interface Props {
    card: HomePlaylistCard;
    index?: number;
    onOpen: (card: HomePlaylistCard) => void;
    onPlay: (card: HomePlaylistCard) => void;
  }

  let { card, index = 0, onOpen, onPlay }: Props = $props();

  let meta = $derived(
    formatPlayCount(card.playbackCount) ||
      (card.trackCount ? formatTrackCount(card.trackCount) : "Playlist"),
  );
</script>

<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
<article
  onclick={() => onOpen(card)}
  style="--stagger: {Math.min(index, 6)}"
  class="bodo-playlist-card animate-card-enter group flex cursor-pointer flex-col p-2 hover:-translate-y-0.5"
>
  <div class="relative aspect-square w-full overflow-hidden rounded-[calc(var(--card-radius,12px)-4px)] bg-white/[0.06] ring-1 ring-white/[0.06] transition-shadow duration-300 group-hover:shadow-xl group-hover:shadow-black/45">
    {#if card.artworkUrl}
      <img
        src={card.artworkUrl}
        alt={card.title}
        loading="lazy"
        decoding="async"
        class="h-full w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105"
      />
    {:else}
      <div class="flex h-full w-full items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-900 text-zinc-600">
        <Disc3 class="h-10 w-10" />
      </div>
    {/if}

    <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100"></div>

    <button
      type="button"
      onclick={(e) => {
        e.stopPropagation();
        onPlay(card);
      }}
      aria-label={t("menu.playItem", { title: card.title })}
      class="bg-accent accent-shadow absolute right-2 bottom-2 sm:right-2.5 sm:bottom-2.5 flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full text-white opacity-95 sm:opacity-0 sm:translate-y-2.5 sm:scale-90 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-110 active:scale-95 sm:group-hover:translate-y-0 sm:group-hover:scale-100 sm:group-hover:opacity-100"
    >
      <Play class="h-4 w-4 sm:h-4.5 sm:w-4.5 translate-x-0.5 fill-current" />
    </button>
  </div>

  <div class="mt-2.5 min-w-0 px-0.5">
    <div class="flex items-center gap-1.5">
      <h3 class="truncate text-[13.5px] font-semibold text-zinc-100 transition-colors group-hover:text-white">
        {card.title}
      </h3>
      {#if card.creatorVerified}
        <VerifiedBadge class="h-3.5 w-3.5" />
      {/if}
    </div>
    <p class="mt-0.5 truncate text-[12px] text-zinc-400">{card.creator}</p>
    <p class="mt-0.5 truncate text-[11px] text-zinc-500">{meta}</p>
  </div>
</article>
