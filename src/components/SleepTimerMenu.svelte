<script lang="ts">
  import { Check, Moon, X } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { player } from "../stores/player.svelte";
  import { formatCountdown } from "../stores/storeHelpers";

  const PRESET_MINUTES = [15, 30, 45, 60];

  interface Props {
    placement?: "top" | "bottom";
    compact?: boolean;
  }

  let { placement = "top", compact = false }: Props = $props();

  let open = $state(false);
  let rootEl = $state<HTMLDivElement | null>(null);

  const isActive = $derived(player.sleepTimer.mode !== "off");
  const badgeText = $derived(
    player.sleepTimer.mode === "duration"
      ? formatCountdown(player.sleepTimer.remainingSec)
      : player.sleepTimer.mode === "end_of_track"
        ? "1×"
        : null,
  );
  const titleText = $derived(
    player.sleepTimer.mode === "duration"
      ? t("sleepTimer.remaining", {
          time: formatCountdown(player.sleepTimer.remainingSec),
        })
      : player.sleepTimer.mode === "end_of_track"
        ? t("sleepTimer.activeTrackEnd")
        : t("sleepTimer.title"),
  );
</script>

<svelte:document
  onmousedown={(e) => {
    if (open && rootEl && !rootEl.contains(e.target as Node)) {
      open = false;
    }
  }}
/>

<svelte:window
  onkeydown={(e) => {
    if (open && e.key === "Escape") open = false;
  }}
/>

<div bind:this={rootEl} class="relative inline-flex">
  <button
    type="button"
    onclick={() => (open = !open)}
    title={titleText}
    aria-label={t("sleepTimer.title")}
    class="inline-flex items-center justify-center gap-1 transition {compact
      ? isActive
        ? 'h-9 min-w-9 rounded-full px-2 text-accent'
        : 'h-9 w-9 rounded-full text-zinc-100 hover:text-white'
      : isActive
        ? 'rounded-md p-1.5 text-accent bg-white/[0.08]'
        : 'rounded-md p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-white'}"
  >
    <Moon class={compact ? "h-4 w-4" : "h-[18px] w-[18px]"} />
    {#if badgeText}
      <span class="text-[10.5px] font-bold tabular-nums leading-none">
        {badgeText}
      </span>
    {/if}
  </button>

  {#if open}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      class="bodo-modal animate-menu-pop absolute right-0 z-50 w-56 overflow-hidden rounded-2xl border border-white/[0.12] p-1.5 shadow-2xl {placement ===
      'top'
        ? 'bottom-full mb-2.5'
        : 'top-full mt-2'}"
      onclick={(e) => e.stopPropagation()}
    >
      <div class="flex items-center justify-between px-2.5 py-1.5">
        <div>
          <p class="text-[12.5px] font-bold text-white">
            {t("sleepTimer.title")}
          </p>
          <p class="text-[10.5px] text-zinc-400">
            {player.sleepTimer.mode === "duration"
              ? t("sleepTimer.remaining", {
                  time: formatCountdown(player.sleepTimer.remainingSec),
                })
              : player.sleepTimer.mode === "end_of_track"
                ? t("sleepTimer.activeTrackEnd")
                : t("sleepTimer.subtitle")}
          </p>
        </div>
        <button
          type="button"
          onclick={() => (open = false)}
          aria-label={t("common.close")}
          class="rounded-full p-1 text-zinc-500 hover:bg-white/10 hover:text-white"
        >
          <X class="h-3.5 w-3.5" />
        </button>
      </div>

      <div class="mt-1 flex flex-col gap-0.5 border-t border-white/[0.07] pt-1">
        {#each PRESET_MINUTES as mins (mins)}
          {const selected = $derived(
            player.sleepTimer.mode === "duration" &&
            Math.ceil(player.sleepTimer.remainingSec / 60) === mins,
          )}
          <button
            type="button"
            onclick={() => {
              player.setSleepTimerMinutes(mins);
              open = false;
            }}
            class="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12.5px] font-medium text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
          >
            <span>{t("sleepTimer.minutes", { count: mins })}</span>
            {#if selected}
              <Check class="text-accent h-3.5 w-3.5" strokeWidth={2.5} />
            {/if}
          </button>
        {/each}

        <button
          type="button"
          onclick={() => {
            player.setSleepTimerEndOfTrack();
            open = false;
          }}
          class="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12.5px] font-medium text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
        >
          <span>{t("sleepTimer.endOfTrack")}</span>
          {#if player.sleepTimer.mode === "end_of_track"}
            <Check class="text-accent h-3.5 w-3.5" strokeWidth={2.5} />
          {/if}
        </button>

        {#if isActive}
          <button
            type="button"
            onclick={() => {
              player.clearSleepTimer();
              open = false;
            }}
            class="mt-0.5 flex w-full items-center justify-between rounded-xl border-t border-white/[0.06] px-2.5 py-2 text-left text-[12.5px] font-semibold text-red-300 transition hover:bg-red-500/15"
          >
            <span>{t("sleepTimer.cancel")}</span>
          </button>
        {/if}
      </div>
    </div>
  {/if}
</div>
