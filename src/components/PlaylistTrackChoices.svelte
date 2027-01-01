<script lang="ts">
  import { resolveThumbnailSrc } from "../services/soundcloud";
  import { Check, FolderPlus, ListMusic } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { player } from "../stores/player.svelte";
  import type { Track } from "../types/music";

  let { track, onClose, allowRemoval = false }: {
    track: Track;
    onClose: () => void;
    allowRemoval?: boolean;
  } = $props();
</script>

{#if player.playlists.length > 0}
  <ul class="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
    {#each player.playlists as playlist (playlist.id)}
      {const alreadyIn = $derived(playlist.tracks.some((item) => item.id === track.id))}
      <li>
        <button
          type="button"
          aria-pressed={allowRemoval ? alreadyIn : undefined}
          disabled={alreadyIn && !allowRemoval}
          onclick={() => {
            if (alreadyIn) {
              player.removeTrackFromPlaylist(playlist.id, track.id);
            } else {
              player.addTrackToPlaylist(playlist.id, track);
            }
            onClose();
          }}
          class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-zinc-200 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-50"
        >
          {#if player.settings.appTheme === "liquid-glass"}
            {const art = $derived(resolveThumbnailSrc(playlist.artworkUrl))}
            <span class="choice-cover" aria-hidden="true">
              {#if art}<img src={art} alt="" loading="lazy" />{:else}<ListMusic size={14} />{/if}
            </span>
          {/if}
          <span class="min-w-0 flex-1 truncate">{playlist.name}</span>
          {#if alreadyIn}
            <Check class="text-accent h-3.5 w-3.5 shrink-0" strokeWidth={3} />
          {/if}
        </button>
      </li>
    {/each}
  </ul>
{:else}
  <p class="px-2.5 py-2 text-[12px] text-zinc-500">{t("menu.noPlaylists")}</p>
{/if}

<div class="my-1 h-px bg-white/[0.07]"></div>

<button
  type="button"
  onclick={() => {
    onClose();
    player.setCreateModalOpen(true);
  }}
  class="text-accent-soft flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-semibold transition hover:bg-white/[0.07]"
>
  <FolderPlus class="h-3.5 w-3.5 shrink-0" />
  {t("nav.newPlaylist")}
</button>
