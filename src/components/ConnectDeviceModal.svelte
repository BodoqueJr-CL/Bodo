<script lang="ts">
  import { glassSurface } from "../services/glassSurfaces";
  import {
    ArrowDownToLine,
    Disc3,
    Laptop,
    Loader2,
    MonitorSmartphone,
    Pause,
    Play,
    RefreshCw,
    Send,
    Settings,
    SkipForward,
    Smartphone,
    WifiOff,
    X,
  } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import { formatDuration, resolveThumbnailSrc } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";

  const canSendTrack = $derived(
    Boolean(player.currentTrack && !player.currentTrack.isLocal),
  );

  function isAndroidOs(os: string): boolean {
    return (os || "").toLowerCase().includes("android");
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (player.isConnectModalOpen && e.key === "Escape") {
      player.setConnectModalOpen(false);
    }
  }}
/>

{#if player.isConnectModalOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="animate-backdrop-fade fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4 backdrop-blur-sm"
    onclick={() => player.setConnectModalOpen(false)}
  >
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div
      {@attach glassSurface} class="bodo-modal animate-modal-pop flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-white/[0.1] shadow-2xl"
      onclick={(e) => e.stopPropagation()}
    >
      <div class="flex items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
        <div class="flex items-center gap-2.5">
          <div class="accent-soft-bg text-accent-soft flex h-9 w-9 items-center justify-center rounded-xl">
            <MonitorSmartphone class="h-4.5 w-4.5" />
          </div>
          <div>
            <h2 class="text-[15px] font-bold text-white">Bodo Connect</h2>
            <p class="text-[11.5px] text-zinc-400">
              {t("connect.subtitle")}
            </p>
          </div>
        </div>

        <div class="flex items-center gap-1">
          <button
            type="button"
            onclick={() => void player.scanLanPeers(false)}
            disabled={player.isScanningPeers}
            title={t("connect.refresh")}
            class="rounded-full p-2 text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
          >
            <RefreshCw
              class="h-4 w-4 {player.isScanningPeers
                ? 'animate-spin text-accent-soft'
                : ''}"
            />
          </button>
          <button
            type="button"
            onclick={() => player.setConnectModalOpen(false)}
            aria-label={t("common.close")}
            class="rounded-full p-2 text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <!-- Este dispositivo -->
        <div class="mb-4 flex items-center gap-3 rounded-xl bg-white/[0.04] px-3.5 py-2.5 ring-1 ring-white/[0.08]">
          {#if isAndroidOs(player.appInfo?.os ?? "Windows")}
            <Smartphone class="text-accent-soft h-5 w-5 shrink-0" />
          {:else}
            <Laptop class="text-accent-soft h-5 w-5 shrink-0" />
          {/if}
          <div class="min-w-0 flex-1">
            <p class="text-[10.5px] font-bold tracking-wider text-emerald-400 uppercase">
              {t("connect.thisDevice")}
            </p>
            <p class="truncate text-[13.5px] font-semibold text-white">
              {player.syncConfig.deviceName}
            </p>
          </div>
        </div>

        <!-- Dispositivos vinculados -->
        {#if player.pairedDevices.length === 0}
          <div class="rounded-2xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-8 text-center">
            <MonitorSmartphone class="mx-auto mb-2.5 h-7 w-7 text-zinc-500" />
            <p class="text-[13.5px] font-semibold text-zinc-200">
              {t("connect.emptyTitle")}
            </p>
            <p class="mt-1 text-[12px] text-zinc-400">
              {t("connect.emptyBody")}
            </p>
          </div>
        {:else}
          <div class="flex flex-col gap-3">
            {#each player.pairedDevices as dev (dev.deviceId)}
              {const live = $derived(player.peerLiveStates[dev.deviceId])}
              {const isOnline = $derived(Boolean(live?.online))}
              {const pb = $derived(live?.playback ?? null)}
              {const track = $derived(pb?.track ?? null)}
              {const thumb = $derived(resolveThumbnailSrc(track?.artworkUrl))}
              {const busy = $derived(player.handoffBusyDeviceId === dev.deviceId)}
              <div
                class="glass-tile rounded-2xl p-3.5 ring-1 {isOnline
                  ? 'bg-white/[0.04] ring-emerald-500/30'
                  : 'bg-black/25 ring-white/[0.06] opacity-70'}"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="flex min-w-0 items-center gap-2.5">
                    {#if isAndroidOs(live?.os || dev.os)}
                      <Smartphone
                        class="h-4.5 w-4.5 shrink-0 {isOnline
                          ? 'text-emerald-300'
                          : 'text-zinc-500'}"
                      />
                    {:else}
                      <Laptop
                        class="h-4.5 w-4.5 shrink-0 {isOnline
                          ? 'text-emerald-300'
                          : 'text-zinc-500'}"
                      />
                    {/if}
                    <div class="min-w-0">
                      <p class="truncate text-[13.5px] font-bold text-white">
                        {live?.deviceName || dev.deviceName}
                      </p>
                      <p class="text-[11px] text-zinc-400">
                        {isOnline ? t("connect.online") : t("connect.offline")}
                      </p>
                    </div>
                  </div>
                  {#if !isOnline}
                    <WifiOff class="h-4 w-4 text-zinc-500" />
                  {/if}
                </div>

                {#if isOnline && track && pb}
                  <div class="mt-2.5 flex items-center gap-2.5 rounded-xl bg-black/35 p-2 ring-1 ring-white/[0.06]">
                    <div class="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                      {#if thumb}
                        <img
                          src={thumb}
                          alt={track.title}
                          class="h-full w-full object-cover"
                        />
                      {:else}
                        <div class="flex h-full w-full items-center justify-center text-zinc-500">
                          <Disc3 class="h-4 w-4" />
                        </div>
                      {/if}
                    </div>
                    <div class="min-w-0 flex-1">
                      <p class="truncate text-[12.5px] font-semibold text-white">
                        {track.title}
                      </p>
                      <p class="truncate text-[11px] text-zinc-400">
                        {track.artist} · {formatDuration(pb.positionMs)}
                      </p>
                    </div>
                    <div class="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onclick={() =>
                          void player.controlRemoteDevice(dev.deviceId, "toggle")}
                        aria-label={t("connect.playPauseRemote")}
                        class="flex h-7 w-7 items-center justify-center rounded-full bg-white text-zinc-950 active:scale-90"
                      >
                        {#if pb.isPlaying}
                          <Pause class="h-3.5 w-3.5 fill-current" />
                        {:else}
                          <Play class="h-3.5 w-3.5 translate-x-[1px] fill-current" />
                        {/if}
                      </button>
                      <button
                        type="button"
                        onclick={() =>
                          void player.controlRemoteDevice(dev.deviceId, "next")}
                        aria-label={t("connect.nextRemote")}
                        class="rounded-full p-1.5 text-zinc-300 active:scale-90"
                      >
                        <SkipForward class="h-3.5 w-3.5 fill-current" />
                      </button>
                    </div>
                  </div>
                {/if}

                {#if isOnline}
                  <div class="mt-3 flex flex-wrap gap-2">
                    {#if track}
                      <button
                        type="button"
                        disabled={busy}
                        onclick={async () => {
                          const ok = await player.continueFromDevice(dev.deviceId);
                          if (ok) player.setConnectModalOpen(false);
                        }}
                        class="bg-accent inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-bold text-white active:scale-95 disabled:opacity-50"
                      >
                        {#if busy}
                          <Loader2 class="h-3.5 w-3.5 animate-spin" />
                        {:else}
                          <ArrowDownToLine class="h-3.5 w-3.5" />
                        {/if}
                        {t("connect.bringHere")}
                      </button>
                    {/if}
                    <button
                      type="button"
                      disabled={busy || !canSendTrack}
                      onclick={async () => {
                        const ok = await player.handoffToDevice(dev.deviceId);
                        if (ok) player.setConnectModalOpen(false);
                      }}
                      class="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-white/[0.1] px-3 py-1.5 text-[11.5px] font-semibold text-white transition hover:bg-white/[0.16] active:scale-95 disabled:opacity-40"
                    >
                      <Send class="h-3.5 w-3.5" />
                      {t("connect.sendThere")}
                    </button>
                    <button
                      type="button"
                      disabled={player.isSyncBusy}
                      onclick={() =>
                        void player.syncWithPairedDevice(dev.deviceId, "merge", false)}
                      title={t("connect.syncPlaylists")}
                      class="inline-flex items-center justify-center rounded-full bg-white/[0.08] p-2 text-zinc-200 transition hover:bg-white/[0.16] active:scale-95"
                    >
                      <RefreshCw
                        class="h-3.5 w-3.5 {player.isSyncBusy ? 'animate-spin' : ''}"
                      />
                    </button>
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <div class="border-t border-white/[0.06] px-4 py-3">
        <button
          type="button"
          onclick={() => {
            player.setConnectModalOpen(false);
            player.setExpandedPlayerOpen(false);
            player.openSettings("sync");
          }}
          class="flex w-full items-center justify-center gap-2 rounded-xl bg-white/[0.07] py-2.5 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.13] active:scale-[0.98]"
        >
          <Settings class="h-4 w-4" />
          {t("connect.manageDevices")}
        </button>
      </div>
    </div>
  </div>
{/if}
