<script lang="ts">
  import { glassTabs } from "../../services/glassMotion";
  import { Check, RotateCcw } from "@lucide/svelte";
  import type { TranslationKey } from "../../i18n";
  import { t } from "../../i18n/i18n.svelte";
  import {
    APP_THEME_LIST,
    APP_THEME_PRESETS,
    type AppThemePreset,
  } from "../../services/colorUtils";
  import { player } from "../../stores/player.svelte";
  import { DEFAULT_SETTINGS, type AppThemeId, type VisualizerStyle } from "../../types/music";
  import ColorPicker from "../ColorPicker.svelte";
  import SmoothSlider from "../SmoothSlider.svelte";
  import AudioVisualizer from "../AudioVisualizer.svelte";
  import SettingCard from "./SettingCard.svelte";
  import SettingsToggle from "./SettingsToggle.svelte";

  interface Props {
    isAndroid: boolean;
  }

  let { isAndroid }: Props = $props();

  const THEME_TAGLINE_KEYS: Record<AppThemeId, TranslationKey> = {
    bodo: "theme.bodo.tagline",
    "liquid-glass": "theme.liquidGlass.tagline",
    greenify: "theme.greenify.tagline",
  };

  const GLASS_SLIDERS: {
    key: "glassBlur" | "glassRefraction" | "glassDispersion" | "glassGlare";
    labelKey: TranslationKey;
    max: number;
    unit: string;
  }[] = [
    { key: "glassBlur", labelKey: "settings.glassBlur", max: 32, unit: " px" },
    {
      key: "glassRefraction",
      labelKey: "settings.glassRefraction",
      max: 100,
      unit: "%",
    },
    {
      key: "glassDispersion",
      labelKey: "settings.glassDispersion",
      max: 100,
      unit: "%",
    },
    { key: "glassGlare", labelKey: "settings.glassGlare", max: 100, unit: "%" },
  ];

  const VISUALIZER_OPTIONS: { id: VisualizerStyle; labelKey: TranslationKey }[] = [
    { id: "bars", labelKey: "visualizer.styleBars" },
    { id: "mirror", labelKey: "visualizer.styleMirror" },
    { id: "wave", labelKey: "visualizer.styleWave" },
  ];
  let colorChannel = $state<"accent" | "bg" | "surface">("accent");

  const activePreset = $derived(
    APP_THEME_PRESETS[player.settings.appTheme] ?? APP_THEME_PRESETS.bodo,
  );
  const hasCustomColors = $derived(
    Boolean(player.settings.customBgColor) ||
      Boolean(player.settings.customSurfaceColor) ||
      player.settings.accentColor.toLowerCase() !==
        activePreset.accent.toLowerCase(),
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
</script>

{#snippet themePreview(preset: AppThemePreset)}
  {const isGlass = $derived(preset.id === "liquid-glass")}
  {const isGreenify = $derived(preset.id === "greenify")}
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
          ? `${preset.sidebar}80`
          : preset.sidebar}; border-radius: {isGlass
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

<SettingCard
  title={t("settings.designTitle")}
  subtitle={t("settings.designSubtitle")}
>
  <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
    {#each APP_THEME_LIST as theme (theme.id)}
      {const active = $derived(player.settings.appTheme === theme.id)}
      <button
        type="button"
        aria-pressed={active}
        onclick={() => player.applyAppThemePreset(theme.id)}
        class="glass-tile group flex flex-col gap-2.5 rounded-xl p-2.5 text-left ring-1 transition-all duration-200 {active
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
</SettingCard>

{#if player.settings.appTheme === "liquid-glass"}
  {#snippet glassRight()}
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
  {/snippet}
  <SettingCard
    title={t("settings.glassTitle")}
    subtitle={t("settings.glassSubtitle")}
    right={hasCustomGlass ? glassRight : undefined}
  >
    <div class="flex flex-col gap-3.5">
      {#each GLASS_SLIDERS as slider (slider.key)}
        {const val = $derived(player.settings[slider.key])}
        <div class="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
          <div class="flex items-center justify-between sm:w-36 sm:shrink-0">
            <span class="text-[12.5px] font-medium text-zinc-200">
              {t(slider.labelKey)}
            </span>
            <span class="sm:hidden text-[12px] tabular-nums text-zinc-300">
              {val}{slider.unit}
            </span>
          </div>
          <SmoothSlider
            value={val}
            min={0}
            max={slider.max}
            step={1}
            ariaLabel={t(slider.labelKey)}
            formatTooltip={(v) => `${v}${slider.unit}`}
            onChange={(v) => player.updateSettings({ [slider.key]: v })}
            class="flex-1 sm:px-1.5"
          />
          <span class="hidden sm:inline w-14 text-right text-[12px] tabular-nums text-zinc-300">
            {val}{slider.unit}
          </span>
        </div>
      {/each}
    </div>
  </SettingCard>
{/if}

{#snippet colorsRight()}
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
{/snippet}
<SettingCard
  title={t("settings.colorsTitle")}
  subtitle={t("settings.colorsSubtitle")}
  right={hasCustomColors ? colorsRight : undefined}
>
  <div class="mb-4 flex flex-col gap-3 rounded-xl bg-black/25 p-3.5 ring-1 ring-white/[0.06]">
    <SettingsToggle
      checked={player.settings.dynamicAccent}
      onChange={(v) => player.updateSettings({ dynamicAccent: v })}
      label={t("settings.dynamicAccentLabel")}
      description={t("settings.dynamicAccentDesc")}
    />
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
</SettingCard>

<SettingCard title={t("settings.behaviorTitle")}>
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
      <div {@attach glassTabs} class="flex gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
        {#each ["comfortable", "compact"] as const as d (d)}
          <button
            type="button"
            aria-pressed={player.settings.density === d}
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
      <div {@attach glassTabs} class="flex gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
        {#each ["smooth", "reduced"] as const as m (m)}
          <button
            type="button"
            aria-pressed={player.settings.motion === m}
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

    <SettingsToggle
      checked={player.settings.ambientGlow}
      onChange={(v) => player.updateSettings({ ambientGlow: v })}
      label={t("settings.ambientGlowLabel")}
      description={t("settings.ambientGlowDesc")}
    />
    {#if !isAndroid}
      <SettingsToggle
        checked={player.settings.customTitleBar}
        onChange={(v) => player.updateSettings({ customTitleBar: v })}
        label={t("settings.customTitleBarLabel")}
        description={t("settings.customTitleBarDesc")}
      />
      <SettingsToggle
        checked={player.settings.openQueueOnStart}
        onChange={(v) => player.updateSettings({ openQueueOnStart: v })}
        label={t("settings.openQueueLabel")}
        description={t("settings.openQueueDesc")}
      />
    {/if}
  </div>
</SettingCard>

{#snippet visRight()}
  <SettingsToggle
    checked={player.settings.visualizerEnabled}
    onChange={(v) => player.updateSettings({ visualizerEnabled: v })}
  />
{/snippet}
<SettingCard
  title={t("visualizer.title")}
  subtitle={t("visualizer.subtitle")}
  right={visRight}
>
  <div class="flex flex-col gap-3">
    <div class="overflow-hidden rounded-xl bg-black/30 px-3 py-3 ring-1 ring-white/[0.06]">
      <div class="mb-1.5 flex items-center justify-between text-[11px] text-zinc-400">
        <span>{t("visualizer.livePreview")}</span>
        <div {@attach glassTabs} class="flex items-center gap-1 rounded-full bg-white/[0.05] p-0.5">
          {#each VISUALIZER_OPTIONS as opt (opt.id)}
            {const active = $derived((player.settings.visualizerStyle || "bars") === opt.id)}
            <button
              type="button"
              aria-pressed={active}
              onclick={() => player.updateSettings({ visualizerStyle: opt.id })}
              class="rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold transition {active
                ? 'bg-accent text-white'
                : 'text-zinc-400 hover:text-white'}"
            >
              {t(opt.labelKey)}
            </button>
          {/each}
        </div>
      </div>
      <AudioVisualizer
        playing={player.isPlaying && player.settings.visualizerEnabled}
        style={player.settings.visualizerStyle || "bars"}
        height={56}
        barCount={42}
      />
    </div>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span class="text-[12px] font-semibold text-zinc-200">{t("visualizer.placement")}</span>
      <div {@attach glassTabs} class="flex gap-1 rounded-full bg-black/25 p-1">
        {#each ["background", "compact"] as const as placement (placement)}
          <button
            type="button"
            aria-pressed={(player.settings.visualizerPlacement || "background") === placement}
            onclick={() => player.updateSettings({ visualizerPlacement: placement })}
            class="rounded-full px-3 py-1 text-[11px] font-semibold transition {(player.settings.visualizerPlacement || "background") === placement ? 'bg-accent text-white' : 'text-zinc-400 hover:text-white'}"
          >
            {t(placement === "background" ? "visualizer.background" : "visualizer.compact")}
          </button>
        {/each}
      </div>
    </div>
    <p class="text-[12px] text-zinc-400">
      {t("visualizer.enableDesc")}
    </p>
  </div>
</SettingCard>
