<script lang="ts">
  import { Check, FolderPlus, Plus } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { player } from "../stores/player.svelte";
  import type { Track } from "../types/music";

  interface Props {
    track: Track;
  }

  let { track }: Props = $props();
  let open = $state(false);
  let openDown = $state(false);
  let containerEl = $state<HTMLDivElement | null>(null);

  $effect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (containerEl && !containerEl.contains(event.target as Node)) {
        open = false;
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") open = false;
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleEsc);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleEsc);
    };
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div bind:this={containerEl} class="relative" onclick={(e) => e.stopPropagation()}>
  <button
    type="button"
    onclick={() => {
      if (!open && containerEl) {
        openDown = containerEl.getBoundingClientRect().top < 260;
      }
      open = !open;
    }}
    title={t("menu.addToPlaylist")}
    aria-label={t("menu.addToPlaylist")}
    class="rounded-full p-1.5 transition active:scale-90 {open
      ? 'accent-soft-bg text-accent-soft opacity-100'
      : 'text-zinc-500 opacity-0 hover:text-white group-hover:opacity-100'}"
  >
    <Plus class="h-4 w-4" />
  </button>

  {#if open}
    <div
      class="bodo-modal animate-modal-pop absolute right-0 z-30 w-56 overflow-hidden rounded-xl border border-white/[0.1] p-1.5 shadow-2xl shadow-black/70 backdrop-blur-xl {openDown
        ? 'top-full mt-1.5'
        : 'bottom-full mb-1.5'}"
    >
      <p class="px-2.5 pt-1 pb-1.5 text-[10.5px] font-bold tracking-wider text-zinc-400 uppercase">
        {t("menu.addToPlaylist")}
      </p>

      {#if player.playlists.length > 0}
        <ul class="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
          {#each player.playlists as pl (pl.id)}
            {const alreadyIn = $derived(pl.tracks.some((tr) => tr.id === track.id))}
            <li>
              <button
                type="button"
                onclick={() => {
                  if (alreadyIn) {
                    player.removeTrackFromPlaylist(pl.id, track.id);
                  } else {
                    player.addTrackToPlaylist(pl.id, track);
                  }
                  open = false;
                }}
                class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
              >
                <span class="truncate">{pl.name}</span>
                {#if alreadyIn}
                  <Check class="text-accent h-3.5 w-3.5 shrink-0" strokeWidth={3} />
                {/if}
              </button>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="px-2.5 py-2 text-[12px] text-zinc-500">
          {t("menu.noPlaylists")}
        </p>
      {/if}

      <div class="my-1 h-px bg-white/[0.07]"></div>

      <button
        type="button"
        onclick={() => {
          open = false;
          player.setCreateModalOpen(true);
        }}
        class="text-accent-soft flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-semibold transition hover:bg-white/[0.07]"
      >
        <FolderPlus class="h-3.5 w-3.5 shrink-0" />
        {t("nav.newPlaylist")}
      </button>
    </div>
  {/if}
</div>
