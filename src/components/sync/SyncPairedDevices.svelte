<script lang="ts">
  import { glassSurface } from "../../services/glassSurfaces";
  import {
    ArrowDownToLine,
    ArrowLeftRight,
    ArrowUpFromLine,
    Disc3,
    Laptop,
    Loader2,
    Pause,
    Play,
    RefreshCw,
    Send,
    SkipBack,
    SkipForward,
    Smartphone,
    Trash2,
    Volume2,
    Wifi,
  } from "@lucide/svelte";
  import { currentLocaleTag, t } from "../../i18n/i18n.svelte";
  import { formatDuration, resolveThumbnailSrc } from "../../services/soundcloud";
  import { player } from "../../stores/player.svelte";
  import type { SyncMode } from "../../types/music";
  import SmoothSlider from "../SmoothSlider.svelte";
  import { formatRelativeTime, isMobileOs } from "./syncUiHelpers";

  let deviceSyncModes = $state<Record<string, SyncMode>>({});

  const canSendCurrentTrack = $derived(
    Boolean(player.currentTrack && !player.currentTrack.isLocal),
  );
</script>

<section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
  <div class="flex items-center justify-between gap-3">
    <div>
      <h3 class="flex items-center gap-2 text-[15px] font-bold text-white">
        <ArrowLeftRight class="text-accent-soft h-4 w-4" />
        {t("sync.pairedTitle")}
      </h3>
      <p class="mt-0.5 text-[12px] text-zinc-400">
        {t("sync.pairedSubtitle")}
      </p>
    </div>
    {#if player.pairedDevices.length > 0}
      <span class="shrink-0 rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300">
        {player.pairedDevices.length}
      </span>
    {/if}
  </div>

  {#if player.pairedDevices.length === 0}
    <div class="mt-4 rounded-xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-6 text-center">
      <Wifi class="mx-auto mb-2 h-6 w-6 text-zinc-500" />
      <p class="text-[13px] font-semibold text-zinc-200">
        {t("sync.pairedEmptyTitle")}
      </p>
      <p class="mt-1 text-[12px] text-zinc-400">
        {t("sync.pairedEmptyBody")}
      </p>
    </div>
  {:else}
    <div class="mt-4 flex flex-col gap-3">
      {#each player.pairedDevices as dev (dev.deviceId)}
        {const live = $derived(player.peerLiveStates[dev.deviceId])}
        {const isOnline = $derived(Boolean(live?.online))}
        {const remotePlayback = $derived(live?.playback ?? null)}
        {const remoteTrack = $derived(remotePlayback?.track ?? null)}
        {const remoteArt = $derived(resolveThumbnailSrc(remoteTrack?.artworkUrl))}
        {const isBusyHere = $derived(player.handoffBusyDeviceId === dev.deviceId)}
        {const selectedMode = $derived(deviceSyncModes[dev.deviceId] ?? "merge")}
        <div
          class="rounded-2xl p-3.5 sm:p-4 ring-1 transition {isOnline
            ? 'bg-white/[0.035] ring-emerald-500/25'
            : 'bg-black/20 ring-white/[0.06] opacity-80'}"
        >
          <div class="flex flex-wrap items-center justify-between gap-2.5">
            <div class="flex min-w-0 items-center gap-3">
              <div
                class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl {isOnline
                  ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                  : 'bg-white/[0.06] text-zinc-400'}"
              >
                {#if isMobileOs(live?.os || dev.os)}
                  <Smartphone class="h-5 w-5" />
                {:else}
                  <Laptop class="h-5 w-5" />
                {/if}
              </div>
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                  <p class="truncate text-[14px] font-bold text-white">
                    {live?.deviceName || dev.deviceName}
                  </p>
                  <span
                    class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold {isOnline
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-white/[0.06] text-zinc-400'}"
                  >
                    <span
                      class="h-1.5 w-1.5 rounded-full {isOnline
                        ? 'bg-emerald-400'
                        : 'bg-zinc-500'}"
                    ></span>
                    {isOnline ? t("sync.online") : t("sync.offline")}
                  </span>
                </div>
                <p class="mt-0.5 truncate text-[11.5px] text-zinc-400">
                  {live?.os || dev.os} · {live?.ip || dev.lastIp}
                  {#if isOnline && live}
                    · {t("sync.playlistsCount", { count: live.playlistsCount })} · {t("sync.likesCount", { count: live.likesCount })}
                  {:else}
                    · {formatRelativeTime(dev.lastSyncAt, currentLocaleTag())}
                  {/if}
                </p>
              </div>
            </div>

            <button
              type="button"
              onclick={() => void player.unpairDevice(dev.deviceId)}
              title={t("sync.unpair")}
              aria-label={t("sync.unpair")}
              class="rounded-full p-2 text-zinc-500 transition hover:bg-red-500/15 hover:text-red-300"
            >
              <Trash2 class="h-4 w-4" />
            </button>
          </div>

          {#if isOnline && remoteTrack && remotePlayback}
            <div class="mt-3 rounded-xl bg-black/35 p-3 ring-1 ring-white/[0.07]">
              <div class="flex items-center gap-3">
                <div class="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/10">
                  {#if remoteArt}
                    <img
                      src={remoteArt}
                      alt={remoteTrack.title}
                      class="h-full w-full object-cover"
                    />
                  {:else}
                    <div class="flex h-full w-full items-center justify-center text-zinc-500">
                      <Disc3 class="h-4 w-4" />
                    </div>
                  {/if}
                </div>
                <div class="min-w-0 flex-1">
                  <div class="flex items-center gap-1.5">
                    <span class="text-accent-soft text-[10px] font-bold tracking-wider uppercase">
                      {remotePlayback.isPlaying
                        ? t("sync.playingThere")
                        : t("sync.pausedThere")}
                    </span>
                    <span class="text-[10.5px] tabular-nums text-zinc-400">
                      · {formatDuration(remotePlayback.positionMs)} / {formatDuration(remotePlayback.durationMs)}
                    </span>
                  </div>
                  <p class="truncate text-[13px] font-semibold text-white">
                    {remoteTrack.title}
                  </p>
                  <p class="truncate text-[11.5px] text-zinc-400">
                    {remoteTrack.artist}
                  </p>
                </div>

                <div class="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onclick={() =>
                      void player.controlRemoteDevice(dev.deviceId, "prev")}
                    title={t("sync.prevThere")}
                    class="rounded-full p-1.5 text-zinc-300 transition hover:bg-white/10 hover:text-white active:scale-90"
                  >
                    <SkipBack class="h-4 w-4 fill-current" />
                  </button>
                  <button
                    type="button"
                    onclick={() =>
                      void player.controlRemoteDevice(dev.deviceId, "toggle")}
                    title={remotePlayback.isPlaying
                      ? t("sync.pauseThere")
                      : t("sync.playThere")}
                    class="flex h-8 w-8 items-center justify-center rounded-full bg-white text-zinc-950 shadow transition active:scale-90"
                  >
                    {#if remotePlayback.isPlaying}
                      <Pause class="h-3.5 w-3.5 fill-current" />
                    {:else}
                      <Play class="h-3.5 w-3.5 translate-x-[1px] fill-current" />
                    {/if}
                  </button>
                  <button
                    type="button"
                    onclick={() =>
                      void player.controlRemoteDevice(dev.deviceId, "next")}
                    title={t("sync.nextThere")}
                    class="rounded-full p-1.5 text-zinc-300 transition hover:bg-white/10 hover:text-white active:scale-90"
                  >
                    <SkipForward class="h-4 w-4 fill-current" />
                  </button>
                </div>
              </div>

              <div class="mt-2.5 flex items-center gap-2.5 border-t border-white/[0.06] pt-2">
                <Volume2 class="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                <span class="text-[11px] text-zinc-400">
                  {t("sync.remoteVolume")}
                </span>
                <SmoothSlider
                  value={remotePlayback.volume ?? 0.72}
                  min={0}
                  max={1}
                  step={0.02}
                  ariaLabel={`${t("sync.remoteVolume")} · ${dev.deviceName}`}
                  formatTooltip={(v) => `${Math.round(v * 100)}%`}
                  onChange={(val) =>
                    void player.controlRemoteDevice(
                      dev.deviceId,
                      "volume",
                      val,
                    )}
                  class="flex-1"
                />
                <span class="w-8 text-right text-[11px] tabular-nums text-zinc-400">
                  {Math.round((remotePlayback.volume ?? 0.72) * 100)}%
                </span>
              </div>
            </div>
          {/if}

          {#if isOnline}
            <div class="mt-3 flex flex-wrap items-center gap-2">
              {#if remoteTrack}
                <button
                  type="button"
                  disabled={isBusyHere}
                  onclick={() => void player.continueFromDevice(dev.deviceId)}
                  class="bg-accent accent-shadow inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold text-white transition active:scale-95 disabled:opacity-50"
                >
                  {#if isBusyHere}
                    <Loader2 class="h-3.5 w-3.5 animate-spin" />
                  {:else}
                    <ArrowDownToLine class="h-3.5 w-3.5" />
                  {/if}
                  {t("sync.continueHere")}
                </button>
              {/if}

              <button
                type="button"
                disabled={isBusyHere || !canSendCurrentTrack}
                title={canSendCurrentTrack
                  ? t("sync.continueTrackOn", {
                      title: player.currentTrack?.title ?? "",
                      device: dev.deviceName,
                    })
                  : t("sync.handoffPlayFirst")}
                onclick={() => void player.handoffToDevice(dev.deviceId)}
                class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.1] px-3.5 py-2 text-[12px] font-semibold text-white transition hover:bg-white/[0.16] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {#if isBusyHere}
                  <Loader2 class="h-3.5 w-3.5 animate-spin" />
                {:else}
                  <Send class="h-3.5 w-3.5" />
                {/if}
                {t("sync.sendThere")}
              </button>
            </div>

            <div class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
              <div class="flex items-center gap-1 rounded-full bg-black/30 p-0.5 ring-1 ring-white/[0.06]">
                {#each [
                  { id: "merge" as const, label: t("sync.modeMerge") },
                  { id: "push" as const, label: t("sync.modePush") },
                  { id: "pull" as const, label: t("sync.modePull") },
                ] as opt (opt.id)}
                  <button
                    type="button"
                    onclick={() => {
                      deviceSyncModes = {
                        ...deviceSyncModes,
                        [dev.deviceId]: opt.id,
                      };
                    }}
                    class="rounded-full px-2.5 py-1 text-[11px] font-semibold transition {selectedMode ===
                    opt.id
                      ? 'bg-white/[0.14] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'}"
                  >
                    {opt.label}
                  </button>
                {/each}
              </div>

              <button
                type="button"
                disabled={player.isSyncBusy}
                onclick={() =>
                  void player.syncWithPairedDevice(
                    dev.deviceId,
                    selectedMode,
                    false,
                  )}
                class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.16] active:scale-95 disabled:opacity-50"
              >
                {#if player.isSyncBusy}
                  <Loader2 class="h-3.5 w-3.5 animate-spin" />
                {:else if selectedMode === "push"}
                  <ArrowUpFromLine class="h-3.5 w-3.5" />
                {:else if selectedMode === "pull"}
                  <ArrowDownToLine class="h-3.5 w-3.5" />
                {:else}
                  <RefreshCw class="h-3.5 w-3.5" />
                {/if}
                {t("sync.syncPlaylists")}
              </button>
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</section>
