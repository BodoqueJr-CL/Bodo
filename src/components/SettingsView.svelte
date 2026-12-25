<script lang="ts">
  import {
    ArrowLeftRight,
    Bot,
    Check,
    Cpu,
    Download,
    FolderOpen,
    HardDrive,
    Info,
    Keyboard,
    Languages,
    Loader2,
    Palette,
    Plug,
    RefreshCw,
    RotateCcw,
    SlidersHorizontal,
    Trash2,
    X,
  } from "@lucide/svelte";
  import type { Component, Snippet } from "svelte";
  import appLogo from "../assets/app-logo.png";
  import {
    LANGUAGE_LABELS,
    SUPPORTED_LANGUAGES,
    detectDeviceLanguage,
    type TranslationKey,
  } from "../i18n";
  import { currentLocaleTag, t } from "../i18n/i18n.svelte";
  import {
    APP_THEME_LIST,
    APP_THEME_PRESETS,
    type AppThemePreset,
  } from "../services/colorUtils";
  import { player } from "../stores/player.svelte";
  import {
    DEFAULT_SETTINGS,
    EQ_PRESETS,
    type AppLanguage,
    type AppThemeId,
    type AudioQuality,
    type EqPreset,
    type SettingsTab,
  } from "../types/music";
  import ColorPicker from "./ColorPicker.svelte";
  import SmoothSlider from "./SmoothSlider.svelte";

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

  const QUALITY_OPTIONS: {
    id: AudioQuality;
    labelKey: TranslationKey;
    detailKey: TranslationKey;
  }[] = [
    {
      id: "high",
      labelKey: "settings.qualityHigh",
      detailKey: "settings.qualityHighDetail",
    },
    {
      id: "standard",
      labelKey: "settings.qualityStandard",
      detailKey: "settings.qualityStandardDetail",
    },
    {
      id: "auto",
      labelKey: "settings.qualityAuto",
      detailKey: "settings.qualityAutoDetail",
    },
  ];

  const EQ_BAND_LABELS = ["60 Hz", "230 Hz", "910 Hz", "3.6 kHz", "14 kHz"];
  const EQ_PRESET_LABELS: {
    id: Exclude<EqPreset, "custom">;
    labelKey: TranslationKey;
  }[] = [
    { id: "flat", labelKey: "settings.eqFlat" },
    { id: "bass", labelKey: "settings.eqBass" },
    { id: "electronic", labelKey: "settings.eqElectronic" },
    { id: "vocal", labelKey: "settings.eqVocal" },
    { id: "lofi", labelKey: "settings.eqLofi" },
  ];

  const THEME_TAGLINE_KEYS: Record<AppThemeId, TranslationKey> = {
    bodo: "theme.bodo.tagline",
    "liquid-glass": "theme.liquidGlass.tagline",
    greenify: "theme.greenify.tagline",
  };

  function formatBytes(bytes: number): string {
    if (bytes <= 0) return "0 MB";
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    if (bytes >= 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  let colorChannel = $state<"accent" | "bg" | "surface">("accent");

  $effect(() => {
    void player.refreshAudioCacheInfo();
    void player.refreshStorageInfo();
  });

  function handleBandChange(index: number, value: number) {
    const next = [...player.settings.eqBands] as [
      number,
      number,
      number,
      number,
      number,
    ];
    next[index] = value;
    player.updateSettings({
      eqBands: next,
      eqPreset: "custom",
      eqEnabled: true,
    });
  }

  function handlePresetClick(presetId: Exclude<EqPreset, "custom">) {
    player.updateSettings({
      eqPreset: presetId,
      eqBands: [...EQ_PRESETS[presetId]] as [
        number,
        number,
        number,
        number,
        number,
      ],
      eqEnabled: true,
    });
  }

  const cacheBytes = $derived(player.audioCacheInfo?.totalBytes ?? 0);
  const cacheFiles = $derived(player.audioCacheInfo?.fileCount ?? 0);
  const isAndroid = $derived(player.appInfo?.os?.toLowerCase() === "android");
  const detectedLangLabel = LANGUAGE_LABELS[detectDeviceLanguage()];
  const hasOnlineSyncPeer = $derived(
    Object.values(player.peerLiveStates).some((p) => p.online),
  );
  const visibleTabs = $derived(
    TABS.filter(
      (tab) => !(isAndroid && (tab.id === "mcp" || tab.id === "integrations")),
    ),
  );

  const activePreset = $derived(
    APP_THEME_PRESETS[player.settings.appTheme] ?? APP_THEME_PRESETS.bodo,
  );
  const hasCustomColors = $derived(
    player.settings.accentColor.toLowerCase() !==
      activePreset.accent.toLowerCase() ||
      Boolean(player.settings.customBgColor) ||
      Boolean(player.settings.customSurfaceColor),
  );
  const activeChannelValue = $derived(
    colorChannel === "accent"
      ? player.settings.accentColor
      : colorChannel === "bg"
        ? (player.settings.customBgColor ?? activePreset.bg)
        : (player.settings.customSurfaceColor ?? activePreset.surface),
  );
  const hasCustomGlass = $derived(
    player.settings.glassBlur !== DEFAULT_SETTINGS.glassBlur ||
      player.settings.glassRefraction !== DEFAULT_SETTINGS.glassRefraction ||
      player.settings.glassDispersion !== DEFAULT_SETTINGS.glassDispersion ||
      player.settings.glassGlare !== DEFAULT_SETTINGS.glassGlare,
  );

  const eqGeometry = $derived.by(() => {
    const width = 500;
    const height = 96;
    const midY = height / 2;
    const maxOffset = 34;
    const points = player.settings.eqBands.map((val, idx) => ({
      x: 50 + idx * 100,
      y: midY - (Math.max(-12, Math.min(12, val)) / 12) * maxOffset,
    }));
    let linePath = `M 0 ${points[0].y} L ${points[0].x} ${points[0].y}`;
    for (let i = 0; i < points.length - 1; i++) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const cx = (p0.x + p1.x) / 2;
      linePath += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
    }
    linePath += ` L ${width} ${points[points.length - 1].y}`;
    const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;
    return { width, height, midY, maxOffset, points, linePath, areaPath };
  });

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

  const capabilities = $derived([
    "Spotify",
    "SoundCloud",
    t("settings.capYoutube"),
    t("settings.capLocal"),
    t("settings.capEq"),
  ]);
</script>

{#snippet toggle(
  checked: boolean,
  onChange: (next: boolean) => void,
  label?: string,
  description?: string,
)}
  <div class="flex items-center justify-between gap-4 py-2.5">
    {#if label || description}
      <div class="min-w-0">
        {#if label}
          <p class="text-[13.5px] font-medium text-zinc-100">{label}</p>
        {/if}
        {#if description}
          <p class="mt-0.5 text-[12px] text-zinc-400">{description}</p>
        {/if}
      </div>
    {/if}
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label ?? "Alternar opción"}
      onclick={() => onChange(!checked)}
      class="relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 {checked
        ? 'bg-accent'
        : 'bg-white/[0.14] hover:bg-white/[0.2]'}"
    >
      <span
        class="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] {checked
          ? 'translate-x-5'
          : 'translate-x-0'}"
      ></span>
    </button>
  </div>
{/snippet}

{#snippet settingCard(
  title: string,
  subtitle: string | undefined,
  right: Snippet | undefined,
  children: Snippet,
)}
  <section class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0 flex-1">
        <h3 class="text-[14.5px] sm:text-[15px] font-bold text-white">{title}</h3>
        {#if subtitle}
          <p class="mt-0.5 text-[12px] sm:text-[12.5px] text-zinc-400">
            {subtitle}
          </p>
        {/if}
      </div>
      {#if right}
        <div class="shrink-0">{@render right()}</div>
      {/if}
    </div>
    <div class="mt-3.5 sm:mt-4">{@render children()}</div>
  </section>
{/snippet}

{#snippet themePreview(preset: AppThemePreset)}
  {@const isGlass = preset.id === "liquid-glass"}
  {@const isGreenify = preset.id === "greenify"}
  <div
    class="relative flex h-[84px] w-full flex-col overflow-hidden rounded-lg p-1.5 ring-1 ring-white/10"
    style="background: {isGlass
      ? `radial-gradient(circle at 18% 18%, ${preset.accent}68, transparent 58%), radial-gradient(circle at 82% 82%, #38bdf858, transparent 55%), ${preset.bg}`
      : preset.bg};"
  >
    <div class="flex min-h-0 flex-1 gap-1.5">
      <div
        class="flex w-7 shrink-0 flex-col gap-1 p-1"
        style="background-color: {isGlass
          ? `${preset.sidebar}7d`
          : preset.sidebar}; border-radius: {isGlass
          ? 7
          : isGreenify
            ? 5
            : 3}px; border: {isGlass
          ? '1px solid rgba(255,255,255,0.22)'
          : isGreenify
            ? 'none'
            : '1px solid rgba(255,255,255,0.06)'}; {isGlass
          ? 'box-shadow: inset 0 1px 0 rgba(255,255,255,0.25);'
          : ''}"
      >
        <span
          class="h-1 w-full rounded-full"
          style="background-color: {preset.accent};"
        ></span>
        <span class="h-1 w-3/4 rounded-full bg-white/25"></span>
        <span class="h-1 w-4/5 rounded-full bg-white/15"></span>
      </div>

      <div
        class="flex flex-1 flex-col overflow-hidden p-1.5"
        style="background: {isGreenify
          ? `linear-gradient(180deg, ${preset.accent}3c 0%, ${preset.surface} 62%)`
          : isGlass
            ? `${preset.surface}72`
            : `radial-gradient(circle at 20% 0%, ${preset.accent}22, transparent 70%), ${preset.surface}`}; border-radius: {isGlass
          ? 7
          : isGreenify
            ? 5
            : 3}px; border: {isGlass
          ? '1px solid rgba(255,255,255,0.2)'
          : isGreenify
            ? 'none'
            : '1px solid rgba(255,255,255,0.05)'}; {isGlass
          ? 'box-shadow: inset 0 1px 0 rgba(255,255,255,0.22);'
          : ''}"
      >
        <div
          class="mb-1 h-4 w-full"
          style="background: linear-gradient(90deg, {preset.card}, {preset.accent}4a); border-radius: {isGreenify
            ? 3
            : 4}px;"
        ></div>
        <div class="grid flex-1 grid-cols-3 gap-1">
          {#each [0, 1, 2] as k (k)}
            <span
              style="background-color: {isGlass
                ? 'rgba(255,255,255,0.09)'
                : preset.card}; border-radius: 3px;"
            ></span>
          {/each}
        </div>
      </div>
    </div>

    <div
      class="mt-1 flex h-3.5 items-center justify-between px-1.5"
      style="background-color: {isGlass
        ? `${preset.player}88`
        : preset.player}; border-radius: {isGlass
        ? 8
        : 3}px; border: {isGlass
        ? '1px solid rgba(255,255,255,0.24)'
        : isGreenify
          ? 'none'
          : '1px solid rgba(255,255,255,0.06)'}; {isGlass
        ? 'box-shadow: inset 0 1px 0 rgba(255,255,255,0.24);'
        : ''}"
    >
      <span class="h-1.5 w-6 rounded-full bg-white/25"></span>
      <span
        class="h-1.5 w-8 rounded-full"
        style="background-color: {preset.accent};"
      ></span>
      <span class="h-1.5 w-4 rounded-full bg-white/20"></span>
    </div>
  </div>
{/snippet}

<div class="mx-auto flex w-full max-w-6xl flex-col gap-4 pb-8">
  <div>
    <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
      {t("settings.title")}
    </h1>
    <p class="mt-0.5 text-[12.5px] sm:text-[13px] text-zinc-400">
      {t("settings.subtitle")}
    </p>
  </div>

  <div class="flex flex-col gap-4 sm:gap-5 md:flex-row">
    <!-- Rail izquierdo de secciones -->
    <nav class="no-scrollbar app-chrome -mx-1 flex md:sticky md:top-0 md:mx-0 md:w-48 md:self-start shrink-0 flex-row md:flex-col gap-1.5 md:gap-1 overflow-x-auto px-1 pb-1 md:px-0 md:pb-0">
      {#each visibleTabs as tab (tab.id)}
        {@const Icon = tab.icon}
        {@const active = player.settingsTab === tab.id}
        <button
          type="button"
          onclick={() => player.openSettings(tab.id)}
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
      <div class="animate-view-enter flex min-w-0 flex-1 flex-col gap-4">
        <!-- SONIDO -->
        {#if player.settingsTab === "audio"}
          {#snippet qualityBody()}
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {#each QUALITY_OPTIONS as opt (opt.id)}
                {@const active = player.settings.audioQuality === opt.id}
                <button
                  type="button"
                  onclick={() => player.updateSettings({ audioQuality: opt.id })}
                  class="flex flex-col items-start rounded-xl px-4 py-3 text-left ring-1 transition-all duration-200 {active
                    ? 'accent-soft-bg ring-[var(--sc-accent)]/60 text-white'
                    : 'bg-white/[0.02] ring-white/[0.06] text-zinc-300 hover:bg-white/[0.05]'}"
                >
                  <span class="flex w-full items-center justify-between text-[13.5px] font-semibold">
                    <span>{t(opt.labelKey)}</span>
                    {#if active}
                      <Check class="text-accent-soft h-4 w-4" />
                    {/if}
                  </span>
                  <span class="mt-0.5 text-[11.5px] text-zinc-400">
                    {t(opt.detailKey)}
                  </span>
                </button>
              {/each}
            </div>
            <div class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-cyan-500/[0.07] px-3.5 py-2.5 ring-1 ring-cyan-500/20">
              <span class="text-[12px] font-semibold text-cyan-200">
                {t("settings.losslessTitle")}
              </span>
              <span class="text-[11.5px] text-cyan-100/75">
                {t("settings.losslessDetail")}
              </span>
            </div>
          {/snippet}
          {@render settingCard(
            t("settings.qualityTitle"),
            t("settings.qualitySubtitle"),
            undefined,
            qualityBody,
          )}

          {#snippet eqRight()}
            {@render toggle(player.settings.eqEnabled, (v) =>
              player.updateSettings({ eqEnabled: v }),
            )}
          {/snippet}
          {#snippet eqBody()}
            <div
              class="mb-4 overflow-hidden rounded-xl bg-black/30 px-2 py-2 ring-1 ring-white/[0.05] transition-opacity duration-200 {player
                .settings.eqEnabled
                ? 'opacity-100'
                : 'opacity-40'}"
            >
              <svg
                viewBox="0 0 {eqGeometry.width} {eqGeometry.height}"
                class="h-[88px] w-full"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="eqCurveFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="var(--sc-accent)" stop-opacity="0.34" />
                    <stop offset="100%" stop-color="var(--sc-accent)" stop-opacity="0.02" />
                  </linearGradient>
                </defs>
                <line
                  x1="0"
                  y1={eqGeometry.midY - eqGeometry.maxOffset}
                  x2={eqGeometry.width}
                  y2={eqGeometry.midY - eqGeometry.maxOffset}
                  stroke="rgba(255,255,255,0.05)"
                  stroke-width="1"
                />
                <line
                  x1="0"
                  y1={eqGeometry.midY}
                  x2={eqGeometry.width}
                  y2={eqGeometry.midY}
                  stroke="rgba(255,255,255,0.14)"
                  stroke-width="1"
                  stroke-dasharray="4 4"
                />
                <line
                  x1="0"
                  y1={eqGeometry.midY + eqGeometry.maxOffset}
                  x2={eqGeometry.width}
                  y2={eqGeometry.midY + eqGeometry.maxOffset}
                  stroke="rgba(255,255,255,0.05)"
                  stroke-width="1"
                />
                <path d={eqGeometry.areaPath} fill="url(#eqCurveFill)" />
                <path
                  d={eqGeometry.linePath}
                  fill="none"
                  stroke="var(--sc-accent)"
                  stroke-width="2.5"
                  stroke-linecap="round"
                />
                {#each eqGeometry.points as pt, i (i)}
                  <g>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r="7"
                      fill="var(--sc-accent)"
                      fill-opacity="0.22"
                    />
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r="3.8"
                      fill="#ffffff"
                      stroke="var(--sc-accent)"
                      stroke-width="2"
                    />
                  </g>
                {/each}
              </svg>
            </div>

            <div
              class="transition-opacity duration-200 {player.settings.eqEnabled
                ? 'opacity-100'
                : 'opacity-50'}"
            >
              <div class="mb-4 flex flex-wrap items-center gap-1.5">
                {#each EQ_PRESET_LABELS as preset (preset.id)}
                  {@const active = player.settings.eqPreset === preset.id}
                  <button
                    type="button"
                    onclick={() => handlePresetClick(preset.id)}
                    class="rounded-full px-3 py-1 text-[11.5px] font-semibold transition {active
                      ? 'bg-accent text-white'
                      : 'bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12]'}"
                  >
                    {t(preset.labelKey)}
                  </button>
                {/each}
                {#if player.settings.eqPreset === "custom"}
                  <span class="accent-soft-bg text-accent-soft rounded-full px-3 py-1 text-[11.5px] font-semibold">
                    {t("settings.eqCustom")}
                  </span>
                {/if}
                <button
                  type="button"
                  onclick={() => handlePresetClick("flat")}
                  class="ml-auto inline-flex items-center gap-1 text-[11.5px] text-zinc-400 transition hover:text-white"
                >
                  <RotateCcw class="h-3 w-3" />
                  {t("common.reset")}
                </button>
              </div>

              <div class="flex flex-col gap-3">
                {#each EQ_BAND_LABELS as bandLabel, idx (bandLabel)}
                  {@const val = player.settings.eqBands[idx]}
                  <div class="flex items-center gap-2 sm:gap-3">
                    <span class="w-11 sm:w-14 shrink-0 text-[11.5px] sm:text-[12px] font-medium tabular-nums text-zinc-400">
                      {bandLabel}
                    </span>
                    <SmoothSlider
                      value={val}
                      min={-12}
                      max={12}
                      step={0.5}
                      ariaLabel={t("settings.eqBandAria", { band: bandLabel })}
                      formatTooltip={(v) => `${v > 0 ? `+${v}` : v} dB`}
                      onChange={(nextVal) => handleBandChange(idx, nextVal)}
                      class="flex-1 px-1 sm:px-1.5"
                    />
                    <span class="w-11 sm:w-14 shrink-0 text-right text-[11.5px] sm:text-[12px] tabular-nums text-zinc-200">
                      {val > 0 ? `+${val}` : val} dB
                    </span>
                  </div>
                {/each}
              </div>
            </div>
          {/snippet}
          {@render settingCard(
            t("settings.eqTitle"),
            t("settings.eqSubtitle"),
            eqRight,
            eqBody,
          )}

          {#snippet playbackBody()}
            <div class="divide-y divide-white/[0.06]">
              <div class="pb-3">
                {@render toggle(
                  player.settings.crossfadeEnabled,
                  (v) => player.updateSettings({ crossfadeEnabled: v }),
                  t("settings.crossfadeLabel"),
                  t("settings.crossfadeDesc"),
                )}
                {#if player.settings.crossfadeEnabled}
                  <div class="mt-2.5 flex items-center gap-3 pl-0 sm:pl-1">
                    <span class="w-24 shrink-0 text-[12px] text-zinc-400">
                      {t("settings.crossfadeDuration")}
                    </span>
                    <SmoothSlider
                      value={player.settings.crossfadeDurationSec}
                      min={1}
                      max={12}
                      step={1}
                      ariaLabel={t("settings.crossfadeDuration")}
                      formatTooltip={(v) => `${v} s`}
                      onChange={(v) =>
                        player.updateSettings({ crossfadeDurationSec: v })}
                      class="flex-1 px-1"
                    />
                    <span class="w-10 shrink-0 text-right text-[12px] font-semibold tabular-nums text-zinc-200">
                      {player.settings.crossfadeDurationSec} s
                    </span>
                  </div>
                {/if}
              </div>
              <div class="py-1">
                {@render toggle(
                  player.settings.fadeOnPlayPause,
                  (v) => player.updateSettings({ fadeOnPlayPause: v }),
                  t("settings.pauseFadeLabel"),
                  t("settings.pauseFadeDesc"),
                )}
                {#if player.settings.fadeOnPlayPause}
                  <div class="mt-1.5 mb-2 flex items-center gap-3 pl-0 sm:pl-1">
                    <span class="w-24 shrink-0 text-[12px] text-zinc-400">
                      {t("settings.pauseFadeDuration")}
                    </span>
                    <SmoothSlider
                      value={player.settings.pauseFadeDurationMs}
                      min={100}
                      max={800}
                      step={20}
                      ariaLabel={t("settings.pauseFadeDuration")}
                      formatTooltip={(v) => `${v} ms`}
                      onChange={(v) =>
                        player.updateSettings({ pauseFadeDurationMs: v })}
                      class="flex-1 px-1"
                    />
                    <span class="w-14 shrink-0 text-right text-[12px] font-semibold tabular-nums text-zinc-200">
                      {player.settings.pauseFadeDurationMs} ms
                    </span>
                  </div>
                {/if}
              </div>
              {@render toggle(
                player.settings.normalizeVolume,
                (v) => player.updateSettings({ normalizeVolume: v }),
                t("settings.normalizeLabel"),
                t("settings.normalizeDesc"),
              )}
              {@render toggle(
                player.settings.skipMusicIntros,
                (v) => player.updateSettings({ skipMusicIntros: v }),
                t("settings.skipIntrosLabel"),
                t("settings.skipIntrosDesc"),
              )}
              {@render toggle(
                player.settings.lowRamBuffer,
                (v) => player.updateSettings({ lowRamBuffer: v }),
                t("settings.lowRamLabel"),
                t("settings.lowRamDesc"),
              )}
              <div class="flex flex-wrap items-center justify-between gap-3 pt-3">
                <div>
                  <p class="text-[13.5px] font-medium text-zinc-100">
                    {t("settings.speedLabel")}
                  </p>
                  <p class="text-[12px] text-zinc-400">
                    {t("settings.speedDesc")}
                  </p>
                </div>
                <div class="flex items-center gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
                  {#each [0.75, 1, 1.25, 1.5] as rate (rate)}
                    {@const active = player.settings.playbackRate === rate}
                    <button
                      type="button"
                      onclick={() => player.updateSettings({ playbackRate: rate })}
                      class="rounded-full px-3 py-1 text-[12px] font-semibold transition {active
                        ? 'bg-accent text-white'
                        : 'text-zinc-400 hover:text-white'}"
                    >
                      {rate}×
                    </button>
                  {/each}
                </div>
              </div>
            </div>
          {/snippet}
          {@render settingCard(
            t("settings.playbackTitle"),
            undefined,
            undefined,
            playbackBody,
          )}
        {/if}

        <!-- DISEÑO -->
        {#if player.settingsTab === "appearance"}
          {#snippet designBody()}
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {#each APP_THEME_LIST as theme (theme.id)}
                {@const active = player.settings.appTheme === theme.id}
                <button
                  type="button"
                  onclick={() => player.applyAppThemePreset(theme.id)}
                  class="group flex flex-col gap-2.5 rounded-xl p-2.5 text-left ring-1 transition-all duration-200 {active
                    ? 'accent-soft-bg ring-[var(--sc-accent)]/70'
                    : 'bg-white/[0.02] ring-white/[0.06] hover:bg-white/[0.05]'}"
                >
                  {@render themePreview(theme)}
                  <div class="flex items-start justify-between gap-2 px-0.5">
                    <div class="min-w-0">
                      <p class="truncate text-[13px] font-bold text-white">
                        {theme.name}
                      </p>
                      <p class="mt-0.5 line-clamp-2 text-[11px] leading-snug text-zinc-400">
                        {t(THEME_TAGLINE_KEYS[theme.id])}
                      </p>
                    </div>
                    {#if active}
                      <span class="bg-accent mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full">
                        <Check class="h-3 w-3" strokeWidth={3} />
                      </span>
                    {/if}
                  </div>
                </button>
              {/each}
            </div>
          {/snippet}
          {@render settingCard(
            t("settings.designTitle"),
            t("settings.designSubtitle"),
            undefined,
            designBody,
          )}

          {#if player.settings.appTheme === "liquid-glass"}
            {#snippet glassRight()}
              {#if hasCustomGlass}
                <button
                  type="button"
                  onclick={() =>
                    player.updateSettings({
                      glassBlur: DEFAULT_SETTINGS.glassBlur,
                      glassRefraction: DEFAULT_SETTINGS.glassRefraction,
                      glassDispersion: DEFAULT_SETTINGS.glassDispersion,
                      glassGlare: DEFAULT_SETTINGS.glassGlare,
                    })}
                  class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1.5 text-[11.5px] font-semibold text-zinc-200 transition hover:bg-white/[0.14]"
                >
                  <RotateCcw class="h-3 w-3" />
                  {t("settings.glassReset")}
                </button>
              {/if}
            {/snippet}
            {#snippet glassBody()}
              <div class="flex flex-col gap-3.5">
                <div class="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                  <div class="flex items-center justify-between sm:w-36 sm:shrink-0">
                    <span class="text-[12.5px] font-medium text-zinc-200">
                      {t("settings.glassBlur")}
                    </span>
                    <span class="sm:hidden text-[12px] tabular-nums text-zinc-300">
                      {player.settings.glassBlur} px
                    </span>
                  </div>
                  <SmoothSlider
                    value={player.settings.glassBlur}
                    min={0}
                    max={32}
                    step={1}
                    ariaLabel={t("settings.glassBlur")}
                    formatTooltip={(v) => `${v} px`}
                    onChange={(v) => player.updateSettings({ glassBlur: v })}
                    class="flex-1 sm:px-1.5"
                  />
                  <span class="hidden sm:inline w-14 text-right text-[12px] tabular-nums text-zinc-300">
                    {player.settings.glassBlur} px
                  </span>
                </div>

                <div class="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                  <div class="flex items-center justify-between sm:w-36 sm:shrink-0">
                    <span class="text-[12.5px] font-medium text-zinc-200">
                      {t("settings.glassRefraction")}
                    </span>
                    <span class="sm:hidden text-[12px] tabular-nums text-zinc-300">
                      {player.settings.glassRefraction}%
                    </span>
                  </div>
                  <SmoothSlider
                    value={player.settings.glassRefraction}
                    min={0}
                    max={100}
                    step={1}
                    ariaLabel={t("settings.glassRefraction")}
                    formatTooltip={(v) => `${v}%`}
                    onChange={(v) =>
                      player.updateSettings({ glassRefraction: v })}
                    class="flex-1 sm:px-1.5"
                  />
                  <span class="hidden sm:inline w-14 text-right text-[12px] tabular-nums text-zinc-300">
                    {player.settings.glassRefraction}%
                  </span>
                </div>

                <div class="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                  <div class="flex items-center justify-between sm:w-36 sm:shrink-0">
                    <span class="text-[12.5px] font-medium text-zinc-200">
                      {t("settings.glassDispersion")}
                    </span>
                    <span class="sm:hidden text-[12px] tabular-nums text-zinc-300">
                      {player.settings.glassDispersion}%
                    </span>
                  </div>
                  <SmoothSlider
                    value={player.settings.glassDispersion}
                    min={0}
                    max={100}
                    step={1}
                    ariaLabel={t("settings.glassDispersion")}
                    formatTooltip={(v) => `${v}%`}
                    onChange={(v) =>
                      player.updateSettings({ glassDispersion: v })}
                    class="flex-1 sm:px-1.5"
                  />
                  <span class="hidden sm:inline w-14 text-right text-[12px] tabular-nums text-zinc-300">
                    {player.settings.glassDispersion}%
                  </span>
                </div>

                <div class="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                  <div class="flex items-center justify-between sm:w-36 sm:shrink-0">
                    <span class="text-[12.5px] font-medium text-zinc-200">
                      {t("settings.glassGlare")}
                    </span>
                    <span class="sm:hidden text-[12px] tabular-nums text-zinc-300">
                      {player.settings.glassGlare}%
                    </span>
                  </div>
                  <SmoothSlider
                    value={player.settings.glassGlare}
                    min={0}
                    max={100}
                    step={1}
                    ariaLabel={t("settings.glassGlare")}
                    formatTooltip={(v) => `${v}%`}
                    onChange={(v) => player.updateSettings({ glassGlare: v })}
                    class="flex-1 sm:px-1.5"
                  />
                  <span class="hidden sm:inline w-14 text-right text-[12px] tabular-nums text-zinc-300">
                    {player.settings.glassGlare}%
                  </span>
                </div>
              </div>
            {/snippet}
            {@render settingCard(
              t("settings.glassTitle"),
              t("settings.glassSubtitle"),
              hasCustomGlass ? glassRight : undefined,
              glassBody,
            )}
          {/if}

          {#snippet colorsRight()}
            {#if hasCustomColors}
              <button
                type="button"
                onclick={() =>
                  player.updateSettings({
                    accentColor: activePreset.accent,
                    customBgColor: null,
                    customSurfaceColor: null,
                  })}
                class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1.5 text-[11.5px] font-semibold text-zinc-200 transition hover:bg-white/[0.14]"
              >
                <RotateCcw class="h-3 w-3" />
                {t("common.reset")}
              </button>
            {/if}
          {/snippet}
          {#snippet colorsBody()}
            <div class="mb-4 flex flex-col gap-3 rounded-xl bg-black/25 p-3.5 ring-1 ring-white/[0.06]">
              {@render toggle(
                player.settings.dynamicAccent,
                (v) => player.updateSettings({ dynamicAccent: v }),
                t("settings.dynamicAccentLabel"),
                t("settings.dynamicAccentDesc"),
              )}
              {#if player.settings.dynamicAccent}
                <div class="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5 text-[11.5px] text-zinc-300">
                  <span
                    class="h-4 w-4 shrink-0 rounded-full ring-1 ring-white/25 transition-colors duration-500"
                    style="background-color: {player.dynamicAccentColor ??
                      player.settings.accentColor};"
                  ></span>
                  {#if player.dynamicAccentColor && player.currentTrack}
                    <span class="truncate">
                      {t("settings.dynamicAccentUsing", {
                        color: player.dynamicAccentColor.toUpperCase(),
                        title: player.currentTrack.title,
                      })}
                    </span>
                  {:else}
                    <span class="text-zinc-400">
                      {t("settings.dynamicAccentFallback")}
                    </span>
                  {/if}
                </div>
              {/if}
            </div>

            <div class="mb-4 flex w-fit gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
              {#each [
                { id: "accent" as const, label: t("settings.colorAccent") },
                { id: "bg" as const, label: t("settings.colorBg") },
                { id: "surface" as const, label: t("settings.colorSurface") },
              ] as ch (ch.id)}
                <button
                  type="button"
                  onclick={() => (colorChannel = ch.id)}
                  class="rounded-full px-3.5 py-1 text-[12px] font-semibold transition {colorChannel ===
                  ch.id
                    ? 'bg-accent'
                    : 'text-zinc-400 hover:text-white'}"
                >
                  {ch.label}
                </button>
              {/each}
            </div>

            {#if colorChannel === "accent" && player.settings.dynamicAccent}
              <p class="mb-2.5 text-[11.5px] text-zinc-400">
                {t("settings.colorAccentFallbackHint")}
              </p>
            {/if}

            <ColorPicker
              value={activeChannelValue}
              onChange={(hex) => {
                if (colorChannel === "accent") {
                  player.updateSettings({ accentColor: hex });
                } else if (colorChannel === "bg") {
                  player.updateSettings({ customBgColor: hex });
                } else {
                  player.updateSettings({ customSurfaceColor: hex });
                }
              }}
            />
          {/snippet}
          {@render settingCard(
            t("settings.colorsTitle"),
            t("settings.colorsSubtitle"),
            hasCustomColors ? colorsRight : undefined,
            colorsBody,
          )}

          {#snippet behaviorBody()}
            <div class="divide-y divide-white/[0.06]">
              <div class="flex flex-wrap items-center justify-between gap-3 pb-3">
                <div>
                  <p class="text-[13.5px] font-medium text-zinc-100">
                    {t("settings.densityLabel")}
                  </p>
                  <p class="text-[12px] text-zinc-400">
                    {t("settings.densityDesc")}
                  </p>
                </div>
                <div class="flex gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
                  {#each ["comfortable", "compact"] as const as d (d)}
                    <button
                      type="button"
                      onclick={() => player.updateSettings({ density: d })}
                      class="rounded-full px-3.5 py-1 text-[12px] font-semibold transition {player
                        .settings.density === d
                        ? 'bg-accent text-white'
                        : 'text-zinc-400 hover:text-white'}"
                    >
                      {d === "comfortable"
                        ? t("settings.densityComfortable")
                        : t("settings.densityCompact")}
                    </button>
                  {/each}
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p class="text-[13.5px] font-medium text-zinc-100">
                    {t("settings.motionLabel")}
                  </p>
                  <p class="text-[12px] text-zinc-400">
                    {t("settings.motionDesc")}
                  </p>
                </div>
                <div class="flex gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
                  {#each ["smooth", "reduced"] as const as m (m)}
                    <button
                      type="button"
                      onclick={() => player.updateSettings({ motion: m })}
                      class="rounded-full px-3.5 py-1 text-[12px] font-semibold transition {player
                        .settings.motion === m
                        ? 'bg-accent text-white'
                        : 'text-zinc-400 hover:text-white'}"
                    >
                      {m === "smooth"
                        ? t("settings.motionSmooth")
                        : t("settings.motionReduced")}
                    </button>
                  {/each}
                </div>
              </div>

              {@render toggle(
                player.settings.ambientGlow,
                (v) => player.updateSettings({ ambientGlow: v }),
                t("settings.ambientGlowLabel"),
                t("settings.ambientGlowDesc"),
              )}
              {@render toggle(
                player.settings.showHeroBanner,
                (v) => player.updateSettings({ showHeroBanner: v }),
                t("settings.heroBannerLabel"),
                t("settings.heroBannerDesc"),
              )}
              {#if !isAndroid}
                {@render toggle(
                  player.settings.customTitleBar,
                  (v) => player.updateSettings({ customTitleBar: v }),
                  t("settings.customTitleBarLabel"),
                  t("settings.customTitleBarDesc"),
                )}
                {@render toggle(
                  player.settings.openQueueOnStart,
                  (v) => player.updateSettings({ openQueueOnStart: v }),
                  t("settings.openQueueLabel"),
                  t("settings.openQueueDesc"),
                )}
              {/if}
            </div>
          {/snippet}
          {@render settingCard(
            t("settings.behaviorTitle"),
            undefined,
            undefined,
            behaviorBody,
          )}
        {/if}

        <!-- SINCRONIZAR PC <-> ANDROID -->
        {#if player.settingsTab === "sync" && SyncPanelComp}
          <SyncPanelComp />
        {/if}

        <!-- INTEGRACIONES -->
        {#if player.settingsTab === "integrations" && !isAndroid && IntegrationsPanelComp}
          <IntegrationsPanelComp />
        {/if}

        <!-- SERVIDOR MCP -->
        {#if player.settingsTab === "mcp" && !isAndroid && McpPanelComp}
          <McpPanelComp />
        {/if}

        <!-- SISTEMA -->
        {#if player.settingsTab === "app"}
          {#snippet langIcon()}
            <Languages class="h-4 w-4 text-zinc-400" />
          {/snippet}
          {#snippet langBody()}
            <div class="flex flex-wrap gap-2">
              {#each ["auto", ...SUPPORTED_LANGUAGES] as AppLanguage[] as opt (opt)}
                {@const active = (player.settings.language ?? "auto") === opt}
                {@const label =
                  opt === "auto"
                    ? t("settings.languageAuto", { lang: detectedLangLabel })
                    : LANGUAGE_LABELS[opt]}
                <button
                  type="button"
                  onclick={() => player.updateSettings({ language: opt })}
                  class="inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold ring-1 transition {active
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
          {/snippet}
          {@render settingCard(
            t("settings.languageTitle"),
            t("settings.languageSubtitle"),
            langIcon,
            langBody,
          )}

          {#if !isAndroid}
            {#snippet startupBody()}
              <div class="divide-y divide-white/[0.06]">
                {@render toggle(
                  player.settings.launchAtStartup,
                  (v) => void player.toggleLaunchAtStartup(v),
                  t("settings.launchAtStartupLabel"),
                  t("settings.launchAtStartupDesc"),
                )}
                {@render toggle(
                  player.settings.closeToTray,
                  (v) => player.updateSettings({ closeToTray: v }),
                  t("settings.closeToTrayLabel"),
                  t("settings.closeToTrayDesc"),
                )}
              </div>
            {/snippet}
            {@render settingCard(
              t("settings.startupTitle"),
              undefined,
              undefined,
              startupBody,
            )}
          {/if}

          {#snippet engineBody()}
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
                  disabled={player.isUpdatingYtDlp}
                  onclick={() => void player.installOrUpdateYtDlp()}
                  class="bg-accent inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-bold text-white transition active:scale-95 disabled:opacity-50"
                >
                  {#if player.isUpdatingYtDlp}
                    <Loader2 class="h-3.5 w-3.5 animate-spin" />
                  {/if}
                  {player.isUpdatingYtDlp
                    ? t("settings.downloading")
                    : player.ytDlpStatus?.available
                      ? t("common.update")
                      : t("common.install")}
                </button>
              {/if}
            </div>
          {/snippet}
          {@render settingCard(
            isAndroid
              ? t("settings.engineAndroidTitle")
              : t("settings.engineDesktopTitle"),
            t("settings.engineSubtitle"),
            undefined,
            engineBody,
          )}

          {#snippet storageBody()}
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
                onclick={() => void player.loadHomeFeed(true)}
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
          {/snippet}
          {@render settingCard(
            t("settings.storageTitle"),
            t("settings.storageSubtitle"),
            undefined,
            storageBody,
          )}

          {#snippet dlIcon()}
            <Download class="h-4 w-4 text-zinc-400" />
          {/snippet}
          {#snippet dlBody()}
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
                  <div class="flex items-center gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
                    {#each [192, 256, 320] as const as br (br)}
                      {@const active =
                        (player.settings.downloadMp3Bitrate ?? 320) === br}
                      <button
                        type="button"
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
                {@const dp = player.downloadProgress}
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
          {/snippet}
          {@render settingCard(
            t("downloads.settingsTitle"),
            t("downloads.settingsSubtitle"),
            dlIcon,
            dlBody,
          )}

          {#if !isAndroid}
            {#snippet shortcutsBody()}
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
            {/snippet}
            {@render settingCard(
              t("settings.shortcutsTitle"),
              t("settings.shortcutsSubtitle"),
              undefined,
              shortcutsBody,
            )}
          {/if}
        {/if}

        <!-- ACERCA DE -->
        {#if player.settingsTab === "about"}
          {#snippet updatesBody()}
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
                          version: player.appInfo?.version ?? "1.1.0",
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
                  disabled={player.isCheckingUpdates}
                  onclick={() => void player.checkForAppUpdates(false)}
                  class="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95 disabled:opacity-50"
                >
                  {#if player.isCheckingUpdates}
                    <Loader2 class="h-3.5 w-3.5 animate-spin" />
                  {:else}
                    <RefreshCw class="h-3.5 w-3.5" />
                  {/if}
                  {player.isCheckingUpdates
                    ? t("settings.checkingUpdates")
                    : t("settings.checkUpdates")}
                </button>
              </div>
            </div>

            {#if player.updateError}
              <p class="mt-3 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
                {player.updateError}
              </p>
            {/if}

            <div class="mt-4 divide-y divide-white/[0.06] border-t border-white/[0.06] pt-1">
              {@render toggle(
                player.settings.autoCheckUpdates,
                (v) =>
                  player.updateSettings({
                    autoCheckUpdates: v,
                    autoInstallUpdates: v
                      ? player.settings.autoInstallUpdates
                      : false,
                  }),
                t("settings.autoCheckLabel"),
                t("settings.autoCheckDesc"),
              )}
              {@render toggle(
                player.settings.autoInstallUpdates,
                (v) =>
                  player.updateSettings({
                    autoInstallUpdates: v,
                    ...(v ? { autoCheckUpdates: true } : {}),
                  }),
                t("settings.autoInstallLabel"),
                isAndroid
                  ? t("settings.autoInstallDescAndroid")
                  : t("settings.autoInstallDescDesktop"),
              )}
            </div>
          {/snippet}
          {@render settingCard(
            t("settings.updatesTitle"),
            t("settings.updatesSubtitle"),
            undefined,
            updatesBody,
          )}

          {#snippet aboutBody()}
            <div class="flex flex-wrap items-center gap-4 border-b border-white/[0.06] pb-5">
              <img
                src={appLogo}
                alt="Bodo"
                class="h-16 w-16 object-contain"
              />
              <div class="min-w-0">
                <div class="flex items-center gap-2.5">
                  <p class="text-[18px] font-extrabold tracking-tight text-white">
                    Bodo
                  </p>
                  <span class="accent-soft-bg text-accent-soft rounded-full px-2.5 py-0.5 text-[11px] font-bold">
                    v{player.appInfo?.version ?? "1.1.0"}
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
                  {player.appInfo?.version ?? "1.2.0"}
                </span>
              </div>
              <p class="text-[12px] leading-relaxed text-zinc-400">
                {t("settings.aboutAiNote")}
              </p>
            </div>
          {/snippet}
          {@render settingCard(
            t("settings.aboutTitle"),
            undefined,
            undefined,
            aboutBody,
          )}
        {/if}
      </div>
    {/key}
  </div>
</div>
