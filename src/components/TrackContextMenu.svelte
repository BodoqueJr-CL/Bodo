<script lang="ts">
  import { glassSurface, glassRows } from "../services/glassSurfaces";
  import { ChevronLeft, Heart, ListPlus, ListStart, Plus } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { player } from "../stores/player.svelte";
  import type { Track } from "../types/music";
  import PlaylistTrackChoices from "./PlaylistTrackChoices.svelte";

  let menu = $state<HTMLDivElement>();
  let selection = $state.raw<{ track: Track; trigger: HTMLElement; x: number; y: number }>();
  let choosingPlaylist = $state(false);
  const liked = $derived(player.likedTracks.some((track) => track.id === selection?.track.id));

  export function open(track: Track, event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    const trigger = event.currentTarget as HTMLElement;
    const bounds = trigger.getBoundingClientRect();
    const atPointer = event.type === "contextmenu" && (event.clientX !== 0 || event.clientY !== 0);
    choosingPlaylist = false;
    selection = {
      track,
      trigger,
      x: atPointer ? event.clientX : bounds.left,
      y: atPointer ? event.clientY : bounds.bottom,
    };
  }

  function close() {
    menu?.hidePopover();
  }

  $effect(() => {
    if (!menu || !selection) return;
    if (!menu.matches(":popover-open")) {
      selection.trigger.focus({ preventScroll: true });
      menu.showPopover();
    }

    const margin = 8;
    const place = () => {
      if (!menu || !selection) return;
      // Measure before the opening spring scales the surface.
      const left = Math.max(margin, Math.min(selection.x, window.innerWidth - menu.offsetWidth - margin));
      const top = Math.max(margin, Math.min(selection.y, window.innerHeight - menu.offsetHeight - margin));
      menu.style.left = left + "px";
      menu.style.top = top + "px";
      menu.style.transformOrigin = (selection.x - left) + "px " + (selection.y - top) + "px";
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    window.addEventListener("resize", place);
    const firstAction = choosingPlaylist ? "[data-playlist-back]" : "button";
    menu.querySelector<HTMLButtonElement>(firstAction)?.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
  });
</script>

{#if selection}
  {const track = $derived(selection.track)}
  <div
    bind:this={menu}
    popover="auto"
    role="dialog"
    tabindex="-1"
    aria-label={t("main.trackOptions")}
    {@attach glassSurface} {@attach glassRows} class="track-menu bodo-floating-menu rounded-xl border border-white/10 p-1.5 text-zinc-100 shadow-2xl shadow-black/60 backdrop-blur-xl"
    ontoggle={(event) => {
      if (event.newState === "closed" && !event.currentTarget.matches(":popover-open")) {
        selection = undefined;
      }
    }}
    onkeydown={(event) => { if (event.code === "Space") event.stopPropagation(); }}
  >
    {#if choosingPlaylist}
      <button type="button" class="track-action" data-playlist-back onclick={() => (choosingPlaylist = false)}>
        <ChevronLeft size={16} aria-hidden="true" /> {t("common.back")}
      </button>
      <p class="px-2.5 py-1 text-[11px] font-semibold text-zinc-400">{t("menu.addToPlaylist")}</p>
      <PlaylistTrackChoices {track} onClose={close} />
    {:else}
      <button type="button" class="track-action" onclick={() => (choosingPlaylist = true)}>
        <Plus size={16} aria-hidden="true" /> {t("menu.addToPlaylist")}
      </button>
      <button type="button" class="track-action" onclick={() => { player.toggleLikeTrack(track); close(); }}>
        <Heart size={16} fill={liked ? "currentColor" : "none"} aria-hidden="true" />
        {t(liked ? "player.likeRemove" : "player.likeAdd")}
      </button>
      <button type="button" class="track-action" onclick={() => { player.playNextInQueue(track); close(); }}>
        <ListStart size={16} aria-hidden="true" /> {t("main.playNext")}
      </button>
      <button type="button" class="track-action" onclick={() => { player.addToQueue(track); close(); }}>
        <ListPlus size={16} aria-hidden="true" /> {t("main.addToQueue")}
      </button>
    {/if}
  </div>
{/if}

<style>
  .track-menu {
    position: fixed;
    inset: auto;
    margin: 0;
    width: min(15rem, calc(100vw - 16px));
    max-height: calc(100dvh - 16px);
    overflow-y: auto;
  }
  .track-action {
    display: flex;
    align-items: center;
    width: 100%;
    gap: 9px;
    border-radius: 8px;
    padding: 8px 10px;
    text-align: left;
    font-size: 0.8rem;
  }
  .track-action:hover, .track-action:focus-visible { background: var(--surface-hover); }
</style>
