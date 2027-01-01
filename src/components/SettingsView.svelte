<script lang="ts">
  import { glassSurface } from "../services/glassSurfaces";
  import { glassTabs } from "../services/glassMotion";
  import {
    ArrowLeftRight,
    Bot,
    Cpu,
    Info,
    Palette,
    Plug,
    SlidersHorizontal,
  } from "@lucide/svelte";
  import type { Component } from "svelte";
  import type { TranslationKey } from "../i18n";
  import { t } from "../i18n/i18n.svelte";
  import { player } from "../stores/player.svelte";
  import type { SettingsTab } from "../types/music";
  import SettingsAboutTab from "./settings/SettingsAboutTab.svelte";
  import SettingsAppTab from "./settings/SettingsAppTab.svelte";
  import SettingsAppearanceTab from "./settings/SettingsAppearanceTab.svelte";
  import SettingsAudioTab from "./settings/SettingsAudioTab.svelte";

  let SyncPanelComp = $state<Component | null>(null);
  let IntegrationsPanelComp = $state<Component | null>(null);
  let McpPanelComp = $state<Component | null>(null);

  $effect(() => {
    if (player.settingsTab === "sync" && !SyncPanelComp) {
      void import("./SyncPanel.svelte").then((m) => {
        SyncPanelComp = m.default;
      });
    }
    if (player.settingsTab === "integrations" && !IntegrationsPanelComp) {
      void import("./IntegrationsPanel.svelte").then((m) => {
        IntegrationsPanelComp = m.default;
      });
    }
    if (player.settingsTab === "mcp" && !McpPanelComp) {
      void import("./McpSettingsPanel.svelte").then((m) => {
        McpPanelComp = m.default;
      });
    }
  });

  const TABS: {
    id: SettingsTab;
    labelKey: TranslationKey;
    icon: typeof SlidersHorizontal;
  }[] = [
    { id: "audio", labelKey: "settings.tabAudio", icon: SlidersHorizontal },
    { id: "appearance", labelKey: "settings.tabAppearance", icon: Palette },
    { id: "sync", labelKey: "settings.tabSync", icon: ArrowLeftRight },
    { id: "integrations", labelKey: "settings.tabIntegrations", icon: Plug },
    { id: "mcp", labelKey: "settings.tabMcp", icon: Bot },
    { id: "app", labelKey: "settings.tabApp", icon: Cpu },
    { id: "about", labelKey: "settings.tabAbout", icon: Info },
  ];

  $effect(() => {
    void player.refreshAudioCacheInfo();
    void player.refreshStorageInfo();
  });

  const isAndroid = $derived(player.appInfo?.os?.toLowerCase() === "android");
  const hasOnlineSyncPeer = $derived(
    Object.values(player.peerLiveStates).some((p) => p.online),
  );
  const visibleTabs = $derived(
    isAndroid
      ? TABS.filter((tab) => tab.id !== "mcp" && tab.id !== "integrations")
      : TABS,
  );
</script>

<div class="settings-page mx-auto flex w-full max-w-6xl flex-col gap-4 pb-8">
  <div {@attach glassSurface} class="glass-heading settings-heading">
    <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
      {t("settings.title")}
    </h1>
    <p class="mt-0.5 text-[12.5px] sm:text-[13px] text-zinc-400">
      {t("settings.subtitle")}
    </p>
  </div>

  <div class="flex flex-col gap-4 sm:gap-5 md:flex-row">
    <!-- Rail izquierdo de secciones -->
    <nav {@attach glassTabs} class="glass-rail no-scrollbar app-chrome -mx-1 flex md:sticky md:top-0 md:mx-0 md:w-48 md:self-start shrink-0 flex-row md:flex-col gap-1.5 md:gap-1 overflow-x-auto px-1 pb-1 md:px-0 md:pb-0">
      {#each visibleTabs as tab (tab.id)}
        {const Icon = $derived(tab.icon)}
        {const active = $derived(player.settingsTab === tab.id)}
        <button
          type="button"
          onclick={() => player.openSettings(tab.id)}
          data-glass-tab
          aria-current={active ? "page" : undefined}
          class="relative flex shrink-0 items-center gap-2 md:gap-2.5 rounded-full md:rounded-xl px-3.5 py-2 md:py-2.5 text-[12.5px] md:text-[13px] font-medium transition-all duration-200 {active
            ? 'nav-active-pill text-white ring-1 ring-white/[0.08] md:ring-0'
            : 'bg-white/[0.03] md:bg-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'}"
        >
          <Icon class="h-4 w-4 {active ? 'text-accent-soft' : ''}" />
          <span>{t(tab.labelKey)}</span>
          {#if tab.id === "audio" && player.settings.eqEnabled}
            <span class="accent-soft-bg text-accent-soft ml-auto rounded px-1.5 py-0.5 text-[9.5px] font-bold tracking-wider uppercase">
              EQ
            </span>
          {/if}
          {#if tab.id === "sync" && hasOnlineSyncPeer}
            <span
              class="ml-auto h-2 w-2 rounded-full bg-emerald-400"
              title={t("settings.peerOnlineTitle")}
            ></span>
          {/if}
          {#if tab.id === "mcp" && player.mcpServerInfo?.running}
            <span
              class="ml-auto h-2 w-2 rounded-full bg-emerald-400"
              title={t("settings.mcpActiveTitle")}
            ></span>
          {/if}
          {#if tab.id === "app" && player.ytDlpStatus?.available}
            <span
              class="ml-auto h-2 w-2 rounded-full bg-emerald-400"
              title={t("settings.engineReadyTitle")}
            ></span>
          {/if}
          {#if tab.id === "about" && player.updateInfo?.hasUpdate}
            <span
              class="bg-accent ml-auto h-2 w-2 rounded-full"
              title={t("settings.updateAvailableTitle", {
                version: player.updateInfo.latestVersion,
              })}
            ></span>
          {/if}
        </button>
      {/each}
    </nav>

    <!-- Contenido del tab activo -->
    {#key player.settingsTab}
      <div class="settings-content animate-view-enter flex min-w-0 flex-1 flex-col gap-4">
        {#if player.settingsTab === "audio"}
          <SettingsAudioTab />
        {/if}

        {#if player.settingsTab === "appearance"}
          <SettingsAppearanceTab {isAndroid} />
        {/if}

        {#if player.settingsTab === "sync" && SyncPanelComp}
          <SyncPanelComp />
        {/if}

        {#if player.settingsTab === "integrations" && !isAndroid && IntegrationsPanelComp}
          <IntegrationsPanelComp />
        {/if}

        {#if player.settingsTab === "mcp" && !isAndroid && McpPanelComp}
          <McpPanelComp />
        {/if}

        {#if player.settingsTab === "app"}
          <SettingsAppTab {isAndroid} />
        {/if}

        {#if player.settingsTab === "about"}
          <SettingsAboutTab {isAndroid} />
        {/if}
      </div>
    {/key}
  </div>
</div>
