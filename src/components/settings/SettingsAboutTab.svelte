<script lang="ts">
  import GlassAction from "../GlassAction.svelte";
  import { Loader2, RefreshCw } from "@lucide/svelte";
  import appLogo from "../../assets/app-logo.png";
  import { currentLocaleTag, t } from "../../i18n/i18n.svelte";
  import { player } from "../../stores/player.svelte";
  import SettingCard from "./SettingCard.svelte";
  import SettingsToggle from "./SettingsToggle.svelte";

  interface Props {
    isAndroid: boolean;
  }

  let { isAndroid }: Props = $props();

  const appVersion = $derived(player.appInfo?.version ?? "1.4.6");

  const capabilities = $derived([
    "Spotify",
    "SoundCloud",
    t("settings.capYoutube"),
    t("settings.capLocal"),
    t("settings.capEq"),
  ]);
</script>

<SettingCard
  title={t("settings.updatesTitle")}
  subtitle={t("settings.updatesSubtitle")}
>
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div class="flex flex-wrap items-center gap-2.5">
      <span
        class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold ring-1 {player
          .updateInfo?.hasUpdate
          ? 'accent-soft-bg text-accent-soft ring-[var(--sc-accent)]/40'
          : player.updateInfo && !player.updateError
            ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'
            : 'bg-white/[0.05] text-zinc-300 ring-white/[0.1]'}"
      >
        <span
          class="h-2 w-2 rounded-full {player.updateInfo?.hasUpdate
            ? 'bg-accent animate-pulse'
            : player.updateInfo && !player.updateError
              ? 'bg-emerald-400'
              : 'bg-zinc-500'}"
        ></span>
        {player.updateInfo?.hasUpdate
          ? t("settings.updateStatusNew", {
              version: player.updateInfo.latestVersion,
            })
          : player.updateInfo && !player.updateError
            ? t("settings.updateStatusUpToDate", {
                version: player.updateInfo.currentVersion,
              })
            : t("settings.updateStatusInstalled", {
                version: appVersion,
              })}
      </span>
      {#if player.lastUpdateCheckAt}
        <span class="text-[11.5px] text-zinc-500">
          {t("settings.lastCheck", {
            time: new Date(player.lastUpdateCheckAt).toLocaleTimeString(
              currentLocaleTag(),
              { hour: "2-digit", minute: "2-digit" },
            ),
          })}
        </span>
      {/if}
    </div>

    <div class="flex flex-wrap items-center gap-2">
      {#if player.updateInfo?.hasUpdate}
        <button
          type="button"
          onclick={player.openUpdateModal}
          class="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-bold text-white transition active:scale-95"
        >
          {t("settings.updateToVersion", {
            version: player.updateInfo.latestVersion,
          })}
        </button>
      {/if}

      <button
        type="button"
        aria-busy={player.isCheckingUpdates}
        disabled={player.isCheckingUpdates}
        onclick={() => void player.checkForAppUpdates(false)}
        class="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95 disabled:opacity-50"
      >
        <GlassAction busy={player.isCheckingUpdates} label={player.isCheckingUpdates
          ? t("settings.checkingUpdates")
          : t("settings.checkUpdates")}>
          {#if player.isCheckingUpdates}
            <Loader2 class="h-3.5 w-3.5 animate-spin" />
          {:else}
            <RefreshCw class="h-3.5 w-3.5" />
          {/if}
        </GlassAction>
      </button>
    </div>
  </div>

  {#if player.updateError}
    <p class="mt-3 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
      {player.updateError}
    </p>
  {/if}

  <div class="mt-4 divide-y divide-white/[0.06] border-t border-white/[0.06] pt-1">
    <SettingsToggle
      checked={player.settings.autoCheckUpdates}
      onChange={(v) =>
        player.updateSettings({
          autoCheckUpdates: v,
          autoInstallUpdates: v
            ? player.settings.autoInstallUpdates
            : false,
        })}
      label={t("settings.autoCheckLabel")}
      description={t("settings.autoCheckDesc")}
    />
    <SettingsToggle
      checked={player.settings.autoInstallUpdates}
      onChange={(v) =>
        player.updateSettings({
          autoInstallUpdates: v,
          ...(v ? { autoCheckUpdates: true } : {}),
        })}
      label={t("settings.autoInstallLabel")}
      description={isAndroid
        ? t("settings.autoInstallDescAndroid")
        : t("settings.autoInstallDescDesktop")}
    />
  </div>
</SettingCard>

<SettingCard title={t("settings.aboutTitle")}>
  <div class="flex flex-wrap items-center gap-4 border-b border-white/[0.06] pb-5">
    <img src={appLogo} alt="Bodo" class="h-16 w-16 object-contain" />
    <div class="min-w-0">
      <div class="flex items-center gap-2.5">
        <p class="text-[18px] font-extrabold tracking-tight text-white">
          Bodo
        </p>
        <span class="accent-soft-bg text-accent-soft rounded-full px-2.5 py-0.5 text-[11px] font-bold">
          v{appVersion}
        </span>
      </div>
      <p class="mt-1 text-[13px] text-zinc-400">
        {t("settings.aboutTagline")}
      </p>
    </div>
  </div>

  <div class="mt-4 flex flex-wrap gap-2">
    {#each capabilities as cap (cap)}
      <span class="rounded-full bg-white/[0.05] px-3 py-1 text-[11.5px] font-medium text-zinc-200 ring-1 ring-white/[0.07]">
        {cap}
      </span>
    {/each}
  </div>

  <div class="mt-5 flex flex-col gap-3 text-[13px] text-zinc-300">
    <div class="flex justify-between border-b border-white/[0.06] pb-2">
      <span class="text-zinc-400">{t("common.system")}</span>
      <span class="font-semibold capitalize text-white">
        {player.appInfo?.os ?? "Windows"}
      </span>
    </div>
    <div class="flex justify-between border-b border-white/[0.06] pb-2">
      <span class="text-zinc-400">{t("common.version")}</span>
      <span class="font-semibold text-white">
        {appVersion}
      </span>
    </div>
    <p class="text-[12px] leading-relaxed text-zinc-400">
      {t("settings.aboutAiNote")}
    </p>
  </div>
</SettingCard>
