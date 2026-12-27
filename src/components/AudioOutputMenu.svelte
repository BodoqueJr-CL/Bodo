<script lang="ts">
  import { Check, Headphones, RefreshCw } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import {
    isOutputSelectionSupported,
    listAudioOutputDevices,
    subscribeAudioDeviceChanges,
    type AudioOutputDevice,
  } from "../services/audioDevices";
  import { audioEngine } from "../services/audioEngine";
  import { player } from "../stores/player.svelte";

  interface Props {
    placement?: "top" | "bottom";
  }

  let { placement = "top" }: Props = $props();

  let open = $state(false);
  let supported = $state(false);
  let devices = $state<AudioOutputDevice[]>([]);
  let loading = $state(false);
  let wrapperEl = $state<HTMLDivElement | null>(null);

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
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapperEl && !wrapperEl.contains(event.target as Node)) {
        open = false;
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") open = false;
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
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
</script>

{#if supported}
  <div bind:this={wrapperEl} class="relative inline-flex">
    <button
      type="button"
      onclick={() => {
        open = !open;
        if (open) void refreshDevices();
      }}
      title={t("audio.outputTitle")}
      aria-label={t("audio.outputButtonAria")}
      aria-expanded={open}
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
        class="bodo-surface-elevated absolute right-0 z-50 w-72 overflow-hidden rounded-2xl p-2 shadow-2xl ring-1 ring-white/[0.1] backdrop-blur-2xl {placement ===
        'top'
          ? 'bottom-full mb-2.5'
          : 'top-full mt-2.5'}"
      >
        <div class="flex items-center justify-between px-2.5 pt-1 pb-2">
          <div class="min-w-0">
            <p class="text-[12.5px] font-bold text-white">
              {t("audio.outputTitle")}
            </p>
            <p class="truncate text-[10.5px] text-zinc-400">
              {t("audio.outputSubtitle")}
            </p>
          </div>
          <button
            type="button"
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
                <span class="min-w-0 flex-1 truncate">{device.label}</span>
                {#if active}
                  <Check class="text-accent-soft h-3.5 w-3.5 shrink-0" />
                {/if}
              </button>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>
{/if}
