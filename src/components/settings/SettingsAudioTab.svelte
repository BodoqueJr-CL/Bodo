<script lang="ts">
  import { Check, Headphones, RefreshCw, RotateCcw } from "@lucide/svelte";
  import type { TranslationKey } from "../../i18n";
  import { t } from "../../i18n/i18n.svelte";
  import {
    isOutputSelectionSupported,
    listAudioOutputDevices,
    subscribeAudioDeviceChanges,
    type AudioOutputDevice,
  } from "../../services/audioDevices";
  import { audioEngine } from "../../services/audioEngine";
  import { player } from "../../stores/player.svelte";
  import {
    EQ_PRESETS,
    type AudioQuality,
    type EqPreset,
    type VisualizerStyle,
  } from "../../types/music";
  import AudioVisualizer from "../AudioVisualizer.svelte";
  import SmoothSlider from "../SmoothSlider.svelte";
  import SettingCard from "./SettingCard.svelte";
  import SettingsToggle from "./SettingsToggle.svelte";

  let outputSupported = $state(false);
  let outputDevices = $state<AudioOutputDevice[]>([]);
  let loadingOutputs = $state(false);

  async function refreshOutputDevices() {
    if (!outputSupported) return;
    loadingOutputs = true;
    try {
      outputDevices = await listAudioOutputDevices(
        t("audio.outputDefault"),
        t("audio.outputFallbackName"),
      );
    } finally {
      loadingOutputs = false;
    }
  }

  $effect(() => {
    outputSupported = isOutputSelectionSupported();
    if (!outputSupported) return;
    void refreshOutputDevices();
    return subscribeAudioDeviceChanges(() => {
      void refreshOutputDevices();
    });
  });

  async function pickOutputDevice(device: AudioOutputDevice) {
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
      void refreshOutputDevices();
    }
  }

  const VISUALIZER_OPTIONS: { id: VisualizerStyle; labelKey: TranslationKey }[] = [
    { id: "bars", labelKey: "visualizer.styleBars" },
    { id: "mirror", labelKey: "visualizer.styleMirror" },
    { id: "wave", labelKey: "visualizer.styleWave" },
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
      eqEnabled: true,
      eqPreset: "custom",
      eqBands: next,
    });
  }

  function handlePresetClick(presetId: Exclude<EqPreset, "custom">) {
    player.updateSettings({
      eqEnabled: true,
      eqPreset: presetId,
      eqBands: [...EQ_PRESETS[presetId]] as [
        number,
        number,
        number,
        number,
        number,
      ],
    });
  }

  const eqGeometry = $derived.by(() => {
    const width = 500;
    const height = 96;
    const midY = height / 2;
    const maxOffset = 34;
    const points = player.settings.eqBands.map((val, idx) => ({
      x: 42 + idx * ((width - 84) / 4),
      y: midY - (val / 12) * maxOffset,
    }));
    let linePath = `M 0 ${points[0].y} L ${points[0].x} ${points[0].y}`;
    for (let i = 0; i < points.length - 1; i += 1) {
      const p0 = points[i];
      const p1 = points[i + 1];
      const cx = (p0.x + p1.x) / 2;
      linePath += ` C ${cx} ${p0.y}, ${cx} ${p1.y}, ${p1.x} ${p1.y}`;
    }
    linePath += ` L ${width} ${points[points.length - 1].y}`;
    const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;
    return { width, height, midY, maxOffset, points, linePath, areaPath };
  });
</script>

<SettingCard
  title={t("settings.qualityTitle")}
  subtitle={t("settings.qualitySubtitle")}
>
  <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
    {#each QUALITY_OPTIONS as opt (opt.id)}
      {const active = $derived(player.settings.audioQuality === opt.id)}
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
</SettingCard>

{#snippet eqRight()}
  <SettingsToggle
    checked={player.settings.eqEnabled}
    onChange={(v) => player.updateSettings({ eqEnabled: v })}
  />
{/snippet}
<SettingCard
  title={t("settings.eqTitle")}
  subtitle={t("settings.eqSubtitle")}
  right={eqRight}
>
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
        {const active = $derived(player.settings.eqPreset === preset.id)}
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
        {const val = $derived(player.settings.eqBands[idx])}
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
</SettingCard>

<SettingCard title={t("settings.playbackTitle")}>
  <div class="divide-y divide-white/[0.06]">
    <div class="pb-3">
      <SettingsToggle
        checked={player.settings.crossfadeEnabled}
        onChange={(v) => player.updateSettings({ crossfadeEnabled: v })}
        label={t("settings.crossfadeLabel")}
        description={t("settings.crossfadeDesc")}
      />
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
      <SettingsToggle
        checked={player.settings.fadeOnPlayPause}
        onChange={(v) => player.updateSettings({ fadeOnPlayPause: v })}
        label={t("settings.pauseFadeLabel")}
        description={t("settings.pauseFadeDesc")}
      />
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
    <SettingsToggle
      checked={player.settings.normalizeVolume}
      onChange={(v) => player.updateSettings({ normalizeVolume: v })}
      label={t("settings.normalizeLabel")}
      description={t("settings.normalizeDesc")}
    />
    <SettingsToggle
      checked={player.settings.skipMusicIntros}
      onChange={(v) => player.updateSettings({ skipMusicIntros: v })}
      label={t("settings.skipIntrosLabel")}
      description={t("settings.skipIntrosDesc")}
    />
    <SettingsToggle
      checked={player.settings.lowRamBuffer}
      onChange={(v) => player.updateSettings({ lowRamBuffer: v })}
      label={t("settings.lowRamLabel")}
      description={t("settings.lowRamDesc")}
    />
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
          {const active = $derived(player.settings.playbackRate === rate)}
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
</SettingCard>

{#snippet outputRight()}
  {#if outputSupported}
    <button
      type="button"
      onclick={() => void refreshOutputDevices()}
      aria-label={t("audio.outputRefresh")}
      class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-[11.5px] font-semibold text-zinc-200 transition hover:bg-white/[0.12]"
    >
      <RefreshCw class="h-3.5 w-3.5 {loadingOutputs ? 'animate-spin' : ''}" />
      {t("audio.outputRefresh")}
    </button>
  {/if}
{/snippet}
<SettingCard
  title={t("audio.outputTitle")}
  subtitle={t("audio.outputSubtitle")}
  right={outputRight}
>
  {#if !outputSupported}
    <p class="rounded-xl bg-white/[0.03] px-3.5 py-2.5 text-[12.5px] text-zinc-400 ring-1 ring-white/[0.06]">
      {t("audio.outputUnsupported")}
    </p>
  {:else}
    <div class="flex flex-col gap-1.5">
      {#each outputDevices as dev (dev.deviceId)}
        {const active = $derived((player.settings.audioOutputDeviceId || "default") === dev.deviceId)}
        <button
          type="button"
          onclick={() => void pickOutputDevice(dev)}
          class="flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left ring-1 transition {active
            ? 'accent-soft-bg ring-[var(--sc-accent)]/60 text-white'
            : 'bg-white/[0.02] ring-white/[0.06] text-zinc-300 hover:bg-white/[0.06] hover:text-white'}"
        >
          <Headphones class="h-4 w-4 shrink-0 {active ? 'text-accent-soft' : 'text-zinc-500'}" />
          <span class="min-w-0 flex-1 truncate text-[13px] font-medium">
            {dev.label}
          </span>
          {#if active}
            <Check class="text-accent-soft h-4 w-4 shrink-0" />
          {/if}
        </button>
      {/each}
    </div>
  {/if}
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
        <div class="flex items-center gap-1 rounded-full bg-white/[0.05] p-0.5">
          {#each VISUALIZER_OPTIONS as opt (opt.id)}
            {const active = $derived((player.settings.visualizerStyle || "bars") === opt.id)}
            <button
              type="button"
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
    <p class="text-[12px] text-zinc-400">
      {t("visualizer.enableDesc")}
    </p>
  </div>
</SettingCard>
