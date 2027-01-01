<script lang="ts">
  import { glassSurface, glassRows } from "../services/glassSurfaces";
  import { Check, Headphones, RefreshCw } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import {
    isOutputSelectionSupported,
    canRequestAudioDeviceAccess,
    discoverAudioOutput,
    hasOutputPicker,
    listAudioOutputDevices,
    subscribeAudioDeviceChanges,
    type AudioOutputDevice,
  } from "../services/audioDevices";
  import { audioEngine } from "../services/audioEngine";
  import { mountFloatingMenu } from "../services/floatingPosition";
  import { player } from "../stores/player.svelte";

  interface Props {
    placement?: "top" | "bottom";
  }

  let { placement = "top" }: Props = $props();

  let open = $state(false);
  let supported = $state(false);
  let devices = $state<AudioOutputDevice[]>([]);
  let loading = $state(false);
  let triggerEl = $state<HTMLButtonElement | null>(null);
  let menuEl = $state<HTMLDivElement | null>(null);

  const selectedId = $derived(player.settings.audioOutputDeviceId || "default");
  const isCustomActive = $derived(selectedId !== "default");

  async function refreshDevices() {
    if (!supported) return;
    loading = true;
    try {
      devices = await listAudioOutputDevices(
        t("audio.outputDefault"),
        t("audio.outputFallbackName"),
      );
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    supported = isOutputSelectionSupported();
    if (!supported) return;
    void refreshDevices();
    return subscribeAudioDeviceChanges(() => {
      void refreshDevices();
    });
  });

  $effect(() => {
    if (!open || !menuEl || !triggerEl) return;
    return mountFloatingMenu(menuEl, triggerEl, placement, () => { open = false; });
  });

  async function handleSelect(device: AudioOutputDevice) {
    const ok = await audioEngine.setOutputDevice(device.deviceId);
    if (ok) {
      player.updateSettings({ audioOutputDeviceId: device.deviceId });
      player.showToast(
        t("audio.outputSwitched", { name: device.label }),
        "success",
      );
    } else {
      player.updateSettings({ audioOutputDeviceId: "default" });
      player.showToast(t("audio.outputFallback"), "info");
      void refreshDevices();
    }
    open = false;
  }

  async function discoverDevices() {
    loading = true;
    try {
      const device = await discoverAudioOutput();
      await refreshDevices();
      if (device) await handleSelect(device);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      player.showToast(t("audio.outputAccessError"), "info");
    } finally {
      loading = false;
    }
  }
</script>

{#if supported}
  <div class="relative inline-flex">
    <button
      bind:this={triggerEl}
      type="button"
      onclick={() => {
        open = !open;
        if (open) void refreshDevices();
      }}
      title={t("audio.outputTitle")}
      aria-label={t("audio.outputButtonAria")}
      aria-expanded={open}
      aria-haspopup="dialog"
      class="relative rounded-md p-1.5 transition {isCustomActive || open
        ? 'text-accent hover:bg-white/[0.06]'
        : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'}"
    >
      <Headphones class="h-[18px] w-[18px]" />
      {#if isCustomActive}
        <span class="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[var(--sc-accent)]"></span>
      {/if}
    </button>

    {#if open}
      <div
        bind:this={menuEl}
        popover="manual"
        role="dialog"
        tabindex="-1"
        aria-label={t("audio.outputTitle")}
        {@attach glassSurface} {@attach glassRows} class="bodo-floating-menu output-menu animate-menu-pop rounded-2xl p-2"
      >
        <div class="flex items-center justify-between px-2.5 pt-1 pb-2">
          <div class="min-w-0">
            <p class="text-[12.5px] font-bold text-white">
              {t("audio.outputTitle")}
            </p>
            <p class="text-[11.5px] leading-snug text-zinc-300">
              {t("audio.outputSubtitle")}
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onclick={() => void refreshDevices()}
            aria-label={t("audio.outputRefresh")}
            title={t("audio.outputRefresh")}
            class="shrink-0 rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
          >
            <RefreshCw class="h-3.5 w-3.5 {loading ? 'animate-spin' : ''}" />
          </button>
        </div>

        <ul class="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
          {#each devices as device (device.deviceId)}
            {const active = $derived(selectedId === device.deviceId)}
            <li>
              <button
                type="button"
                onclick={() => void handleSelect(device)}
                class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[12.5px] transition {active
                  ? 'accent-soft-bg text-white font-semibold'
                  : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white'}"
              >
                <span title={device.label} class="min-w-0 flex-1 break-words line-clamp-2">{device.label}</span>
                {#if active}
                  <Check class="text-accent-soft h-3.5 w-3.5 shrink-0" />
                {/if}
              </button>
            </li>
          {/each}
        </ul>
        {#if hasOutputPicker() || canRequestAudioDeviceAccess()}
          <button type="button" disabled={loading} onclick={() => void discoverDevices()} class="mt-1 w-full rounded-xl px-2.5 py-2 text-left text-[12px] font-semibold text-accent-soft hover:bg-white/[0.06] disabled:opacity-50">
            {t(hasOutputPicker() ? "audio.outputChoose" : "audio.outputAllowMicrophone")}
          </button>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .output-menu {
    position: fixed;
    inset: auto;
    margin: 0;
    width: min(21rem, calc(100vw - 16px));
    max-height: calc(100dvh - 16px);
    overflow-y: auto;
  }
</style>
