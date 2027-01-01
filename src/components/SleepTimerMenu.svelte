<script lang="ts">
  import { glassSurface, glassRows } from "../services/glassSurfaces";
  import { Check, Moon, X } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { player } from "../stores/player.svelte";
  import { formatCountdown } from "../stores/storeHelpers";
  import { mountFloatingMenu } from "../services/floatingPosition";

  const PRESET_MINUTES = [15, 30, 45, 60];

  interface Props {
    placement?: "top" | "bottom";
    compact?: boolean;
  }

  let { placement = "top", compact = false }: Props = $props();

  let open = $state(false);
  let triggerEl = $state<HTMLButtonElement | null>(null);
  let menuEl = $state<HTMLDivElement | null>(null);

  $effect(() => {
    if (!open || !menuEl || !triggerEl) return;
    return mountFloatingMenu(menuEl, triggerEl, placement, () => { open = false; });
  });

  const isActive = $derived(player.sleepTimer.mode !== "off");
  const badgeText = $derived(
    player.sleepTimer.mode === "duration"
      ? formatCountdown(player.sleepTimer.remainingSec)
      : player.sleepTimer.mode === "end_of_track"
        ? "1♪"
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

<div class="relative inline-flex">
  <button
    bind:this={triggerEl}
    type="button"
    onclick={() => (open = !open)}
    title={titleText}
    aria-label={titleText}
    aria-expanded={open}
    aria-haspopup="dialog"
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
      bind:this={menuEl}
      popover="manual"
      role="dialog"
      tabindex="-1"
      aria-label={t("sleepTimer.title")}
      {@attach glassSurface} {@attach glassRows} class="bodo-floating-menu sleep-menu animate-menu-pop rounded-2xl p-1.5"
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

<style>
  .sleep-menu { position: fixed; inset: auto; margin: 0; width: min(14rem, calc(100vw - 16px)); max-height: calc(100dvh - 16px); overflow-y: auto; }
</style>
