<script lang="ts">
  import { glassSurface } from "../services/glassSurfaces";
  import {
    Check,
    Download,
    Edit3,
    Laptop,
    Power,
    Radar,
    Smartphone,
    Upload,
    WifiOff,
  } from "@lucide/svelte";
  import { t } from "../i18n/i18n.svelte";
  import {
    parseBackupJson,
    triggerBackupDownload,
  } from "../services/sync";
  import { player } from "../stores/player.svelte";
  import { autofocus } from "./attachments";
  import SettingsToggle from "./settings/SettingsToggle.svelte";
  import SyncDiscoveredPeers from "./sync/SyncDiscoveredPeers.svelte";
  import SyncManualPairSection from "./sync/SyncManualPairSection.svelte";
  import SyncPairedDevices from "./sync/SyncPairedDevices.svelte";

  let editingName = $state(false);
  let nameDraft = $state(player.syncConfig.deviceName);
  let fileInputEl = $state<HTMLInputElement | null>(null);

  const isAndroid = $derived(player.appInfo?.os?.toLowerCase() === "android");
  const pinnedCount = $derived(
    Object.keys(player.pinnedYouTubeVersions).length,
  );

  $effect(() => {
    nameDraft = player.syncConfig.deviceName;
  });

  $effect(() => {
    void player.refreshLanSyncStatus().then(() => void player.scanLanPeers(false));
  });

  function handleSaveDeviceName() {
    const clean = nameDraft.trim();
    if (clean) {
      player.updateSyncConfig({ deviceName: clean });
    } else {
      nameDraft = player.syncConfig.deviceName;
    }
    editingName = false;
  }

  function handleExportBackup() {
    const payload = player.exportSyncBackup();
    triggerBackupDownload(payload);
    player.showToast(
      t("sync.backupExported", {
        playlists: payload.playlists.length,
        likes: payload.likedTracks.length,
      }),
      "success",
    );
  }

  async function handleImportFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const payload = parseBackupJson(text);
      const stats = player.applyIncomingSyncPayload(
        payload,
        "merge",
        player.syncConfig.syncAppearance,
        file.name,
      );
      player.showToast(
        t("sync.backupImported", {
          playlists: stats.playlists,
          likes: stats.likes,
        }),
        "success",
      );
    } catch (err) {
      player.showToast(
        err instanceof Error ? err.message : t("sync.readFileError"),
        "error",
      );
    }
  }
</script>

<div class="flex flex-col gap-4">
  <!-- 1. CABECERA DE BODO CONNECT -->
  <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex min-w-0 items-center gap-3">
        <div class="accent-soft-bg text-accent-soft flex h-11 w-11 shrink-0 items-center justify-center rounded-xl">
          {#if isAndroid}
            <Smartphone class="h-5 w-5" />
          {:else}
            <Laptop class="h-5 w-5" />
          {/if}
        </div>
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            {#if editingName}
              <form
                onsubmit={(e) => {
                  e.preventDefault();
                  handleSaveDeviceName();
                }}
                class="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  bind:value={nameDraft}
                  maxlength={32}
                  {@attach autofocus}
                  onblur={handleSaveDeviceName}
                  class="bodo-input h-7 w-40 rounded-lg px-2 text-[13px] font-bold text-white ring-1 ring-[var(--sc-accent)]/60 outline-none"
                />
                <button
                  type="submit"
                  class="rounded-md bg-white/10 p-1 text-emerald-300"
                  aria-label={t("sync.saveName")}
                >
                  <Check class="h-3.5 w-3.5" />
                </button>
              </form>
            {:else}
              <h3 class="truncate text-[15px] font-bold text-white">
                {player.syncConfig.deviceName}
              </h3>
              <button
                type="button"
                onclick={() => (editingName = true)}
                title={t("sync.renameDevice")}
                class="rounded-md p-1 text-zinc-500 transition hover:bg-white/[0.07] hover:text-zinc-200"
              >
                <Edit3 class="h-3.5 w-3.5" />
              </button>
            {/if}

            {#if player.syncServerInfo?.running}
              <span class="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400"></span>
                Bodo Connect · {player.syncServerInfo.ip}
              </span>
            {:else}
              <span class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[10.5px] font-semibold text-zinc-400 ring-1 ring-white/[0.08]">
                <WifiOff class="h-3 w-3" />
                {t("sync.disabled")}
              </span>
            {/if}
          </div>

          <p class="mt-0.5 text-[12px] text-zinc-400">
            {t("sync.headerSubtitle")}
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={player.isScanningPeers}
          onclick={() => void player.scanLanPeers(false)}
          class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3.5 py-2 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.14] active:scale-95 disabled:opacity-50"
        >
          <Radar
            class="h-3.5 w-3.5 {player.isScanningPeers
              ? 'animate-spin text-accent-soft'
              : ''}"
          />
          {player.isScanningPeers ? t("sync.scanning") : t("sync.scanWifi")}
        </button>

        <button
          type="button"
          disabled={player.isSyncBusy}
          onclick={() =>
            player.syncServerInfo?.running
              ? void player.stopLanSyncHost()
              : void player.startLanSyncHost(false)}
          class="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold transition active:scale-95 disabled:opacity-50 {player
            .syncServerInfo?.running
            ? 'bg-red-500/15 text-red-200 ring-1 ring-red-500/30 hover:bg-red-500/25'
            : 'bg-accent accent-shadow text-white'}"
        >
          <Power class="h-3.5 w-3.5" />
          {player.syncServerInfo?.running ? t("sync.pause") : t("sync.enable")}
        </button>
      </div>
    </div>

    <div class="mt-3.5 flex flex-wrap items-center gap-2 text-[11.5px]">
      <span class="rounded-full bg-white/[0.05] px-2.5 py-1 text-zinc-200 ring-1 ring-white/[0.07]">
        {t("sync.playlistsCount", { count: player.playlists.length })}
      </span>
      <span class="rounded-full bg-white/[0.05] px-2.5 py-1 text-zinc-200 ring-1 ring-white/[0.07]">
        {t("sync.likesCount", { count: player.likedTracks.length })}
      </span>
      {#if pinnedCount > 0}
        <span class="rounded-full bg-white/[0.05] px-2.5 py-1 text-zinc-200 ring-1 ring-white/[0.07]">
          {t("sync.pinnedCount", { count: pinnedCount })}
        </span>
      {/if}
      {#if player.syncServerInfo?.running}
        {const pin = $derived(player.syncServerInfo.pin)}
        <span class="ml-auto font-mono text-[11.5px] font-semibold text-zinc-300">
          {t("sync.currentPin")}
          <strong class="text-accent-soft tracking-wider">
            {pin.slice(0, 3)} {pin.slice(3)}
          </strong>
        </span>
      {/if}
    </div>

    {#if player.lastSyncSummary}
      <div class="mt-3 flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3.5 py-2 text-[12px] text-emerald-200 ring-1 ring-emerald-500/25">
        <Check class="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <span>{player.lastSyncSummary}</span>
      </div>
    {/if}
  </section>

  <!-- 2. DISPOSITIVOS VINCULADOS -->
  <SyncPairedDevices />

  <!-- 3. DISPOSITIVOS DETECTADOS AUTOMÁTICAMENTE -->
  <SyncDiscoveredPeers />

  <!-- 4. VINCULAR CON CÓDIGO QR O IP MANUAL -->
  <SyncManualPairSection />

  <!-- 5. OPCIONES DE SINCRONIZACIÓN -->
  <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <h3 class="text-[15px] font-bold text-white">
      {t("sync.optionsTitle")}
    </h3>
    <p class="mt-0.5 text-[12px] text-zinc-400">
      {t("sync.optionsSubtitle")}
    </p>

    <div class="mt-3 divide-y divide-white/[0.06]">
      <SettingsToggle
        compact
        checked={player.syncConfig.autoStartConnect}
        onChange={(v) => player.updateSyncConfig({ autoStartConnect: v })}
        label={t("sync.autoStartLabel")}
        description={t("sync.autoStartDesc")}
      />
      <SettingsToggle
        compact
        checked={player.syncConfig.autoSyncLibrary}
        onChange={(v) => player.updateSyncConfig({ autoSyncLibrary: v })}
        label={t("sync.autoSyncLabel")}
        description={t("sync.autoSyncDesc")}
      />
      <SettingsToggle
        compact
        checked={player.syncConfig.handoffPauseSource}
        onChange={(v) => player.updateSyncConfig({ handoffPauseSource: v })}
        label={t("sync.pauseSourceLabel")}
        description={t("sync.pauseSourceDesc")}
      />
      <SettingsToggle
        compact
        checked={player.syncConfig.handoffAutoAccept}
        onChange={(v) => player.updateSyncConfig({ handoffAutoAccept: v })}
        label={t("sync.autoAcceptLabel")}
        description={t("sync.autoAcceptDesc")}
      />
    </div>

    <div class="mt-4 border-t border-white/[0.06] pt-3.5">
      <p class="mb-2.5 text-[11.5px] font-semibold tracking-wider text-zinc-400 uppercase">
        {t("sync.whatToSync")}
      </p>
      <div class="flex flex-wrap gap-2">
        {#each [
          { key: "syncPlaylists" as const, label: t("sync.dataPlaylists") },
          { key: "syncLikes" as const, label: t("sync.dataLikes") },
          { key: "syncHistory" as const, label: t("sync.dataHistory") },
          { key: "syncPinnedVersions" as const, label: t("sync.dataPinned") },
          { key: "syncAppearance" as const, label: t("sync.dataAppearance") },
        ] as item (item.key)}
          {const active = $derived(player.syncConfig[item.key])}
          <button
            type="button"
            onclick={() => player.updateSyncConfig({ [item.key]: !active })}
            class="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold ring-1 transition active:scale-95 {active
              ? 'accent-soft-bg text-white ring-[var(--sc-accent)]/55'
              : 'bg-white/[0.03] text-zinc-400 ring-white/[0.08] hover:text-zinc-200'}"
          >
            {#if active}
              <Check class="text-accent-soft h-3.5 w-3.5" strokeWidth={3} />
            {/if}
            {item.label}
          </button>
        {/each}
      </div>
    </div>
  </section>

  <!-- 6. RESPALDO PORTÁTIL -->
  <section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <h3 class="text-[15px] font-bold text-white">
      {t("sync.backupTitle")}
    </h3>
    <p class="mt-0.5 text-[12px] text-zinc-400">
      {t("sync.backupSubtitle")}
    </p>

    <div class="mt-3.5 flex flex-wrap items-center gap-2.5">
      <button
        type="button"
        onclick={handleExportBackup}
        class="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95"
      >
        <Download class="h-4 w-4" />
        {t("sync.exportBackup")}
      </button>

      <button
        type="button"
        onclick={() => fileInputEl?.click()}
        class="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95"
      >
        <Upload class="h-4 w-4" />
        {t("sync.importBackup")}
      </button>

      <input
        bind:this={fileInputEl}
        type="file"
        accept=".json,.bodo,application/json"
        onchange={(e) => void handleImportFileChange(e)}
        class="hidden"
      />
    </div>
  </section>
</div>
