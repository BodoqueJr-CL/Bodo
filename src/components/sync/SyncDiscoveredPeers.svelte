<script lang="ts">
  import { glassSurface } from "../../services/glassSurfaces";
  import { Laptop, Link2, Loader2, Radar, Smartphone } from "@lucide/svelte";
  import { t } from "../../i18n/i18n.svelte";
  import { player } from "../../stores/player.svelte";
  import { autofocus } from "../attachments";
  import { isMobileOs } from "./syncUiHelpers";

  let pairingPeerId = $state<string | null>(null);
  let pairingPin = $state("");

  const unpairedDiscovered = $derived.by(() => {
    const ids = new Set(player.pairedDevices.map((d) => d.deviceId));
    return player.discoveredPeers.filter((p) => !ids.has(p.deviceId));
  });

  async function handleQuickPairDiscovered(peerIp: string, peerPort: number) {
    const cleanPin = pairingPin.replace(/\s+/g, "").trim();
    if (cleanPin.length !== 6 || !/^\d{6}$/.test(cleanPin)) {
      player.showToast(t("sync.enterPeerPin"), "error");
      return;
    }
    const paired = await player.pairWithDevice(peerIp, peerPort, cleanPin, true);
    if (paired) {
      pairingPeerId = null;
      pairingPin = "";
    }
  }
</script>

{#if unpairedDiscovered.length > 0}
  <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-[var(--sc-accent)]/30">
    <div>
      <h3 class="flex items-center gap-2 text-[15px] font-bold text-white">
        <Radar class="text-accent-soft h-4 w-4" />
        {t("sync.foundWifiTitle")}
      </h3>
      <p class="mt-0.5 text-[12px] text-zinc-400">
        {t("sync.foundWifiSubtitle")}
      </p>
    </div>

    <div class="mt-3.5 flex flex-col gap-2.5">
      {#each unpairedDiscovered as peer (peer.deviceId)}
        {const isEnteringPin = $derived(pairingPeerId === peer.deviceId)}
        <div class="rounded-xl bg-white/[0.035] p-3 ring-1 ring-white/[0.08]">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex min-w-0 items-center gap-3">
              <div class="accent-soft-bg text-accent-soft flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
                {#if isMobileOs(peer.os)}
                  <Smartphone class="h-4.5 w-4.5" />
                {:else}
                  <Laptop class="h-4.5 w-4.5" />
                {/if}
              </div>
              <div class="min-w-0">
                <p class="truncate text-[13.5px] font-bold text-white">
                  {peer.deviceName}
                </p>
                <p class="truncate text-[11.5px] text-zinc-400">
                  {peer.os} · {peer.ip} · {t("sync.playlistsCount", {
                    count: peer.playlistsCount,
                  })}{peer.nowPlayingTitle
                    ? ` · ${t("sync.playingNowInline", { title: peer.nowPlayingTitle })}`
                    : ""}
                </p>
              </div>
            </div>

            {#if !isEnteringPin}
              <button
                type="button"
                onclick={() => {
                  pairingPeerId = peer.deviceId;
                  pairingPin = "";
                }}
                class="bg-accent inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-bold text-white transition active:scale-95"
              >
                <Link2 class="h-3.5 w-3.5" />
                {t("sync.pair")}
              </button>
            {/if}
          </div>

          {#if isEnteringPin}
            <form
              onsubmit={(e) => {
                e.preventDefault();
                void handleQuickPairDiscovered(peer.ip, peer.port);
              }}
              class="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.07] pt-3"
            >
              <input
                type="text"
                inputmode="numeric"
                maxlength={7}
                {@attach autofocus}
                bind:value={pairingPin}
                placeholder={t("sync.pinPlaceholder")}
                class="bodo-input h-9 w-36 rounded-xl px-3 font-mono text-[13px] tracking-widest text-white placeholder-zinc-500 ring-1 ring-white/15 outline-none focus:ring-[var(--sc-accent)]/70"
              />
              <button
                type="submit"
                disabled={player.isSyncBusy}
                class="bg-accent inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[12px] font-bold text-white transition active:scale-95 disabled:opacity-50"
              >
                {#if player.isSyncBusy}
                  <Loader2 class="h-3.5 w-3.5 animate-spin" />
                {/if}
                {t("sync.confirmAndSync")}
              </button>
              <button
                type="button"
                onclick={() => (pairingPeerId = null)}
                class="h-9 rounded-xl px-2.5 text-[12px] text-zinc-400 hover:text-white"
              >
                {t("common.cancel")}
              </button>
            </form>
          {/if}
        </div>
      {/each}
    </div>
  </section>
{/if}
