<script lang="ts">
  import { glassSurface, glassRows } from "../services/glassSurfaces";
  import { mountFloatingMenu } from "../services/floatingPosition";
  import { Plus } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import type { Track } from "../types/music";
  import PlaylistTrackChoices from "./PlaylistTrackChoices.svelte";

  interface Props {
    track: Track;
  }

  let { track }: Props = $props();
  let open = $state(false);
  let trigger = $state<HTMLButtonElement>();
  let menu = $state<HTMLDivElement>();

  $effect(() => {
    if (open && menu && trigger) return mountFloatingMenu(menu, trigger, "top", () => { open = false; });
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="relative" onclick={(e) => e.stopPropagation()}>
  <button
    type="button"
    bind:this={trigger}
    aria-expanded={open}
    aria-haspopup="dialog"
    onclick={() => (open = !open)}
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
      bind:this={menu}
      popover="manual"
      role="dialog"
      aria-label={t("menu.addToPlaylist")}
      {@attach glassSurface} {@attach glassRows} class="bodo-floating-menu anchored-menu animate-menu-pop w-56 rounded-xl border border-white/[0.1] p-1.5 shadow-2xl"
    >
      <p class="px-2.5 pt-1 pb-1.5 text-[10.5px] font-bold tracking-wider text-zinc-400 uppercase">
        {t("menu.addToPlaylist")}
      </p>

      <PlaylistTrackChoices {track} onClose={() => (open = false)} allowRemoval />
    </div>
  {/if}
</div>
