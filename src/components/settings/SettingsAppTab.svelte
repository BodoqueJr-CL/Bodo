<script lang="ts">
  import { glassTabs } from "../../services/glassMotion";
  import GlassAction from "../GlassAction.svelte";
  import {
    Check,
    Download,
    FolderOpen,
    HardDrive,
    Keyboard,
    Languages,
    Loader2,
    RefreshCw,
    RotateCcw,
    Trash2,
    X,
  } from "@lucide/svelte";
  import {
    LANGUAGE_LABELS,
    SUPPORTED_LANGUAGES,
    detectDeviceLanguage,
  } from "../../i18n";
  import { t } from "../../i18n/i18n.svelte";
  import { player } from "../../stores/player.svelte";
  import type { AppLanguage } from "../../types/music";
  import { formatBytes } from "../../utils/format";
  import SettingCard from "./SettingCard.svelte";
  import SettingsToggle from "./SettingsToggle.svelte";

  interface Props {
    isAndroid: boolean;
  }

  let { isAndroid }: Props = $props();

  const detectedLangLabel = LANGUAGE_LABELS[detectDeviceLanguage()];
  const cacheBytes = $derived(player.audioCacheInfo?.totalBytes ?? 0);
  const cacheFiles = $derived(player.audioCacheInfo?.fileCount ?? 0);

  const shortcuts = $derived([
    { keys: t("shortcut.space"), desc: t("shortcut.playPause") },
    { keys: "Ctrl + K", desc: t("shortcut.search") },
    { keys: "Ctrl + N", desc: t("shortcut.newPlaylist") },
    { keys: "Ctrl + I", desc: t("shortcut.import") },
    { keys: "Ctrl + ,", desc: t("shortcut.settings") },
    { keys: "Ctrl + →", desc: t("shortcut.next") },
    { keys: "Ctrl + ←", desc: t("shortcut.prev") },
    { keys: "M", desc: t("shortcut.mute") },
    { keys: "L", desc: t("shortcut.like") },
  ]);
</script>

{#snippet langIcon()}
  <Languages class="h-4 w-4 text-zinc-400" />
{/snippet}
<SettingCard
  title={t("settings.languageTitle")}
  subtitle={t("settings.languageSubtitle")}
  right={langIcon}
>
  <div class="flex flex-wrap gap-2">
    {#each ["auto", ...SUPPORTED_LANGUAGES] as AppLanguage[] as opt (opt)}
      {const active = $derived((player.settings.language ?? "auto") === opt)}
      {const label = $derived(
        opt === "auto"
          ? t("settings.languageAuto", { lang: detectedLangLabel })
          : LANGUAGE_LABELS[opt],
      )}
      <button
        type="button"
        aria-pressed={active}
        onclick={() => player.updateSettings({ language: opt })}
        class="glass-tile inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold ring-1 transition {active
          ? 'bg-accent ring-transparent text-white'
          : 'bg-white/[0.04] ring-white/[0.08] text-zinc-200 hover:bg-white/[0.1]'}"
      >
        {#if active}
          <Check class="h-3.5 w-3.5" strokeWidth={3} />
        {/if}
        {label}
      </button>
    {/each}
  </div>
</SettingCard>

{#if !isAndroid}
  <SettingCard title={t("settings.startupTitle")}>
    <div class="divide-y divide-white/[0.06]">
      <SettingsToggle
        checked={player.settings.launchAtStartup}
        onChange={(v) => void player.toggleLaunchAtStartup(v)}
        label={t("settings.launchAtStartupLabel")}
        description={t("settings.launchAtStartupDesc")}
      />
      <SettingsToggle
        checked={player.settings.closeToTray}
        onChange={(v) => player.updateSettings({ closeToTray: v })}
        label={t("settings.closeToTrayLabel")}
        description={t("settings.closeToTrayDesc")}
      />
    </div>
  </SettingCard>
{/if}

<SettingCard
  title={isAndroid
    ? t("settings.engineAndroidTitle")
    : t("settings.engineDesktopTitle")}
  subtitle={t("settings.engineSubtitle")}
>
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div
      class="flex items-center gap-2.5"
      title={player.ytDlpStatus?.path ?? undefined}
    >
      <span
        class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold ring-1 {isAndroid ||
        player.ytDlpStatus?.available
          ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
          : 'bg-white/[0.05] text-zinc-300 ring-white/[0.1]'}"
      >
        <span
          class="h-2 w-2 rounded-full {isAndroid ||
          player.ytDlpStatus?.available
            ? 'bg-emerald-400'
            : 'bg-zinc-500'}"
        ></span>
        {isAndroid
          ? t("settings.engineAndroidReady")
          : player.ytDlpStatus?.available
            ? t("settings.engineDesktopReady", {
                version: player.ytDlpStatus.version ?? "",
              })
            : t("settings.engineAutoDownload")}
      </span>
      {#if !isAndroid && player.ytDlpStatus?.available}
        <span class="text-[12px] text-zinc-500">
          {player.ytDlpStatus.source === "managed"
            ? t("settings.engineManaged")
            : t("settings.engineSystem")}
        </span>
      {/if}
    </div>

    {#if !isAndroid}
      <button
        type="button"
        aria-busy={player.isUpdatingYtDlp}
        disabled={player.isUpdatingYtDlp}
        onclick={() => void player.installOrUpdateYtDlp()}
        class="bg-accent inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-bold text-white transition active:scale-95 disabled:opacity-50"
      >
        <GlassAction busy={player.isUpdatingYtDlp} label={player.isUpdatingYtDlp
          ? t("settings.downloading")
          : player.ytDlpStatus?.available
            ? t("common.update")
            : t("common.install")}>
          {#if player.isUpdatingYtDlp}
            <Loader2 class="h-3.5 w-3.5 animate-spin" />
          {/if}
        </GlassAction>
      </button>
    {/if}
  </div>
</SettingCard>

<SettingCard
  title={t("settings.storageTitle")}
  subtitle={t("settings.storageSubtitle")}
>
  <div class="mb-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
    <div class="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
      <p class="text-xl font-bold text-white tabular-nums">
        {player.playlists.length}
      </p>
      <p class="text-[11px] text-zinc-400">{t("common.playlists")}</p>
    </div>
    <div class="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
      <p class="text-xl font-bold text-white tabular-nums">
        {player.localTracks.length}
      </p>
      <p class="text-[11px] text-zinc-400">{t("settings.statLocal")}</p>
    </div>
    <div class="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
      <p class="text-xl font-bold text-white tabular-nums">
        {player.likedTracks.length}
      </p>
      <p class="text-[11px] text-zinc-400">{t("common.liked")}</p>
    </div>
    <div class="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
      <p class="text-xl font-bold text-white tabular-nums">
        {formatBytes(cacheBytes)}
      </p>
      <p class="text-[11px] text-zinc-400">
        {t("settings.statCache", { count: cacheFiles })}
      </p>
    </div>
  </div>

  {#if !isAndroid && player.storageInfo?.path}
    <div class="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/25 px-3.5 py-2.5 ring-1 ring-white/[0.06]">
      <div class="min-w-0 flex-1">
        <p class="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
          {t("settings.storageLocation")}
        </p>
        <p
          class="mt-0.5 truncate font-mono text-[12px] text-zinc-200"
          title={player.storageInfo.path}
        >
          {player.storageInfo.path}
        </p>
      </div>
      <button
        type="button"
        onclick={() => void player.openStorageDir()}
        class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95"
      >
        <FolderOpen class="h-3.5 w-3.5" />
        {t("settings.openFolder")}
      </button>
    </div>
  {/if}

  <div class="flex flex-wrap gap-2.5">
    <button
      type="button"
      disabled={player.isClearingCache || cacheFiles === 0}
      onclick={() => void player.clearAudioCache()}
      class="inline-flex items-center gap-2 rounded-full bg-white/[0.07] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.13] disabled:cursor-not-allowed disabled:opacity-45"
    >
      {#if player.isClearingCache}
        <Loader2 class="h-3.5 w-3.5 animate-spin" />
      {:else}
        <HardDrive class="h-3.5 w-3.5" />
      {/if}
      {t("settings.clearAudioCache")}
    </button>
    <button
      type="button"
      disabled={player.history.length === 0}
      onclick={player.clearHistory}
      class="inline-flex items-center gap-2 rounded-full bg-white/[0.07] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.13] disabled:cursor-not-allowed disabled:opacity-45"
    >
      <Trash2 class="h-3.5 w-3.5" />
      {t("settings.clearHistory")}
    </button>
    <button
      type="button"
      onclick={() => player.setActiveView("home")}
      class="inline-flex items-center gap-2 rounded-full bg-white/[0.07] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.13]"
    >
      <RefreshCw class="h-3.5 w-3.5" />
      {t("settings.reloadHome")}
    </button>
    <button
      type="button"
      onclick={player.resetSettings}
      class="inline-flex items-center gap-2 rounded-full bg-white/[0.05] px-4 py-2 text-[12.5px] font-medium text-zinc-300 transition hover:bg-red-500/15 hover:text-red-300"
    >
      <RotateCcw class="h-3.5 w-3.5" />
      {t("settings.resetSettings")}
    </button>
  </div>
</SettingCard>

{#snippet dlIcon()}
  <Download class="h-4 w-4 text-zinc-400" />
{/snippet}
<SettingCard
  title={t("downloads.settingsTitle")}
  subtitle={t("downloads.settingsSubtitle")}
  right={dlIcon}
>
  <div class="flex flex-col gap-3">
    <div class="rounded-xl bg-black/25 px-3.5 py-2.5 text-[12px] text-zinc-300 ring-1 ring-white/[0.06]">
      <span class="text-zinc-500">{t("downloads.destinationLabel")}: </span>
      <span class="font-mono text-zinc-100 break-all">
        {player.settings.downloadFolderLabel ||
          player.settings.downloadFolder ||
          (isAndroid ? "Music/Bodo" : t("downloads.defaultFolder"))}
      </span>
    </div>
    {#if !isAndroid}
      <div class="flex flex-wrap items-center justify-between gap-3 py-1">
        <span class="text-[12.5px] font-medium text-zinc-200">
          {t("downloads.mp3QualityLabel")}
        </span>
        <div {@attach glassTabs} class="flex items-center gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
          {#each [192, 256, 320] as const as br (br)}
            {const active = $derived((player.settings.downloadMp3Bitrate ?? 320) === br)}
            <button
              type="button"
              aria-pressed={active}
              onclick={() =>
                player.updateSettings({ downloadMp3Bitrate: br })}
              class="rounded-full px-3 py-1 text-[11.5px] font-semibold transition {active
                ? 'bg-accent text-white'
                : 'text-zinc-400 hover:text-white'}"
            >
              {br} kbps
            </button>
          {/each}
        </div>
      </div>
    {/if}
    <div class="flex flex-wrap gap-2">
      <button
        type="button"
        onclick={() => void player.chooseDownloadFolder()}
        class="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.14]"
      >
        <FolderOpen class="h-3.5 w-3.5" />
        {t("downloads.chooseFolder")}
      </button>
      {#if !isAndroid}
        <button
          type="button"
          onclick={() => void player.openConfiguredDownloadFolder()}
          class="inline-flex items-center gap-2 rounded-full bg-white/[0.06] px-4 py-2 text-[12.5px] font-medium text-zinc-200 transition hover:bg-white/[0.12]"
        >
          <FolderOpen class="h-3.5 w-3.5" />
          {t("settings.openFolder")}
        </button>
      {/if}
      {#if player.settings.downloadFolder}
        <button
          type="button"
          onclick={() =>
            player.updateSettings({
              downloadFolder: null,
              downloadFolderLabel: null,
            })}
          class="rounded-full bg-white/[0.05] px-4 py-2 text-[12px] font-medium text-zinc-400 transition hover:text-white"
        >
          {t("downloads.resetFolder")}
        </button>
      {/if}
    </div>
    {#if player.downloadProgress?.active}
      {const dp = $derived(player.downloadProgress)}
      <div class="mt-1 rounded-xl border border-white/[0.08] bg-black/25 p-3">
        <div class="flex items-center justify-between gap-2 text-[12px]">
          <span class="truncate font-semibold text-white">
            {dp.label} ({dp.current}/{dp.total})
          </span>
          <button
            type="button"
            onclick={player.cancelActiveDownload}
            class="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] text-zinc-200 hover:bg-red-500/20 hover:text-red-200"
          >
            <X class="h-3 w-3" />
            {t("common.cancel")}
          </button>
        </div>
        <p class="mt-1 truncate text-[11px] text-zinc-400">
          {dp.currentTrackTitle}
        </p>
        <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
          <div
            class="bg-accent h-full rounded-full transition-all duration-200"
            style="width: {Math.round((dp.current / Math.max(1, dp.total)) * 100)}%;"
          ></div>
        </div>
      </div>
    {/if}
  </div>
</SettingCard>

{#if !isAndroid}
  <SettingCard
    title={t("settings.shortcutsTitle")}
    subtitle={t("settings.shortcutsSubtitle")}
  >
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
      {#each shortcuts as s (s.keys)}
        <div class="flex items-center justify-between gap-3 rounded-xl bg-white/[0.025] px-3.5 py-2 ring-1 ring-white/[0.05]">
          <span class="inline-flex items-center gap-2 text-[12.5px] text-zinc-300">
            <Keyboard class="h-3.5 w-3.5 text-zinc-500" />
            {s.desc}
          </span>
          <kbd class="shrink-0 rounded-md bg-black/40 px-2 py-0.5 text-[11px] font-semibold text-zinc-200 ring-1 ring-white/10">
            {s.keys}
          </kbd>
        </div>
      {/each}
    </div>
  </SettingCard>
{/if}
