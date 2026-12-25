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
} from "lucide-react";
import { Suspense, lazy, useEffect, useState } from "react";
import appLogo from "../assets/app-logo.png";
import {
  LANGUAGE_LABELS,
  SUPPORTED_LANGUAGES,
  detectDeviceLanguage,
  type TranslationKey,
} from "../i18n";
import { useI18n } from "../i18n/useI18n";
import {
  APP_THEME_LIST,
  APP_THEME_PRESETS,
  type AppThemePreset,
} from "../services/colorUtils";
import { usePlayerStore } from "../stores/usePlayerStore";
import {
  DEFAULT_SETTINGS,
  EQ_PRESETS,
  type AppLanguage,
  type AppThemeId,
  type AudioQuality,
  type EqPreset,
  type SettingsTab,
} from "../types/music";
import { ColorPicker } from "./ColorPicker";
import { SmoothSlider } from "./SmoothSlider";

const IntegrationsPanel = lazy(() =>
  import("./IntegrationsPanel").then((m) => ({ default: m.IntegrationsPanel })),
);
const McpSettingsPanel = lazy(() =>
  import("./McpSettingsPanel").then((m) => ({ default: m.McpSettingsPanel })),
);
const SyncPanel = lazy(() =>
  import("./SyncPanel").then((m) => ({ default: m.SyncPanel })),
);

const TABS: { id: SettingsTab; labelKey: TranslationKey; icon: typeof SlidersHorizontal }[] = [
  { id: "audio", labelKey: "settings.tabAudio", icon: SlidersHorizontal },
  { id: "appearance", labelKey: "settings.tabAppearance", icon: Palette },
  { id: "sync", labelKey: "settings.tabSync", icon: ArrowLeftRight },
  { id: "integrations", labelKey: "settings.tabIntegrations", icon: Plug },
  { id: "mcp", labelKey: "settings.tabMcp", icon: Bot },
  { id: "app", labelKey: "settings.tabApp", icon: Cpu },
  { id: "about", labelKey: "settings.tabAbout", icon: Info },
];

const QUALITY_OPTIONS: { id: AudioQuality; labelKey: TranslationKey; detailKey: TranslationKey }[] = [
  { id: "high", labelKey: "settings.qualityHigh", detailKey: "settings.qualityHighDetail" },
  { id: "standard", labelKey: "settings.qualityStandard", detailKey: "settings.qualityStandardDetail" },
  { id: "auto", labelKey: "settings.qualityAuto", detailKey: "settings.qualityAutoDetail" },
];

const EQ_BAND_LABELS = ["60 Hz", "230 Hz", "910 Hz", "3.6 kHz", "14 kHz"];
const EQ_PRESET_LABELS: { id: Exclude<EqPreset, "custom">; labelKey: TranslationKey }[] = [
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

function EqResponseCurve({
  bands,
  enabled,
}: {
  bands: [number, number, number, number, number];
  enabled: boolean;
}) {
  const width = 500;
  const height = 96;
  const midY = height / 2;
  const maxOffset = 34;

  const points = bands.map((val, idx) => ({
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

  return (
    <div
      className={`mb-4 overflow-hidden rounded-xl bg-black/30 px-2 py-2 ring-1 ring-white/[0.05] transition-opacity duration-200 ${
        enabled ? "opacity-100" : "opacity-40"
      }`}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[88px] w-full"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="eqCurveFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--sc-accent)" stopOpacity="0.34" />
            <stop offset="100%" stopColor="var(--sc-accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Guías horizontales */}
        <line
          x1="0"
          y1={midY - maxOffset}
          x2={width}
          y2={midY - maxOffset}
          stroke="rgba(255,255,255,0.05)"
          strokeWidth="1"
        />
        <line
          x1="0"
          y1={midY}
          x2={width}
          y2={midY}
          stroke="rgba(255,255,255,0.14)"
          strokeWidth="1"
          strokeDasharray="4 4"
        />
        <line
          x1="0"
          y1={midY + maxOffset}
          x2={width}
          y2={midY + maxOffset}
          stroke="rgba(255,255,255,0.05)"
          strokeWidth="1"
        />

        {/* Área y curva */}
        <path d={areaPath} fill="url(#eqCurveFill)" />
        <path
          d={linePath}
          fill="none"
          stroke="var(--sc-accent)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />

        {/* Puntos por banda */}
        {points.map((pt, i) => (
          <g key={i}>
            <circle
              cx={pt.x}
              cy={pt.y}
              r="7"
              fill="var(--sc-accent)"
              fillOpacity="0.22"
            />
            <circle
              cx={pt.x}
              cy={pt.y}
              r="3.8"
              fill="#ffffff"
              stroke="var(--sc-accent)"
              strokeWidth="2"
            />
          </g>
        ))}
      </svg>
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  description?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      {(label || description) && (
        <div className="min-w-0">
          {label && <p className="text-[13.5px] font-medium text-zinc-100">{label}</p>}
          {description && (
            <p className="mt-0.5 text-[12px] text-zinc-400">{description}</p>
          )}
        </div>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label ?? "Alternar opción"}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ${
          checked ? "bg-accent" : "bg-white/[0.14] hover:bg-white/[0.2]"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            checked ? "translate-x-5" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}

function SettingCard({
  title,
  subtitle,
  right,
  children,
}: {
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[14.5px] sm:text-[15px] font-bold text-white">{title}</h3>
          {subtitle && (
            <p className="mt-0.5 text-[12px] sm:text-[12.5px] text-zinc-400">{subtitle}</p>
          )}
        </div>
        {right && <div className="shrink-0">{right}</div>}
      </div>
      <div className="mt-3.5 sm:mt-4">{children}</div>
    </section>
  );
}

function ThemePreviewMini({ preset }: { preset: AppThemePreset }) {
  const isGlass = preset.id === "liquid-glass";
  const isGreenify = preset.id === "greenify";

  return (
    <div
      className="relative flex h-[84px] w-full flex-col overflow-hidden rounded-lg p-1.5 ring-1 ring-white/10"
      style={{
        background: isGlass
          ? `radial-gradient(circle at 18% 18%, ${preset.accent}68, transparent 58%), radial-gradient(circle at 82% 82%, #38bdf858, transparent 55%), ${preset.bg}`
          : preset.bg,
      }}
    >
      <div className="flex min-h-0 flex-1 gap-1.5">
        {/* Mini sidebar */}
        <div
          className="flex w-7 shrink-0 flex-col gap-1 p-1"
          style={{
            backgroundColor: isGlass ? `${preset.sidebar}7d` : preset.sidebar,
            borderRadius: isGlass ? 7 : isGreenify ? 5 : 3,
            border: isGlass
              ? "1px solid rgba(255,255,255,0.22)"
              : isGreenify
                ? "none"
                : "1px solid rgba(255,255,255,0.06)",
            boxShadow: isGlass ? "inset 0 1px 0 rgba(255,255,255,0.25)" : undefined,
          }}
        >
          <span
            className="h-1 w-full rounded-full"
            style={{ backgroundColor: preset.accent }}
          />
          <span className="h-1 w-3/4 rounded-full bg-white/25" />
          <span className="h-1 w-4/5 rounded-full bg-white/15" />
        </div>

        {/* Mini main */}
        <div
          className="flex flex-1 flex-col overflow-hidden p-1.5"
          style={{
            background: isGreenify
              ? `linear-gradient(180deg, ${preset.accent}3c 0%, ${preset.surface} 62%)`
              : isGlass
                ? `${preset.surface}72`
                : `radial-gradient(circle at 20% 0%, ${preset.accent}22, transparent 70%), ${preset.surface}`,
            borderRadius: isGlass ? 7 : isGreenify ? 5 : 3,
            border: isGlass
              ? "1px solid rgba(255,255,255,0.2)"
              : isGreenify
                ? "none"
                : "1px solid rgba(255,255,255,0.05)",
            boxShadow: isGlass ? "inset 0 1px 0 rgba(255,255,255,0.22)" : undefined,
          }}
        >
          <div
            className="mb-1 h-4 w-full"
            style={{
              background: `linear-gradient(90deg, ${preset.card}, ${preset.accent}4a)`,
              borderRadius: isGreenify ? 3 : 4,
            }}
          />
          <div className="grid flex-1 grid-cols-3 gap-1">
            <span
              style={{
                backgroundColor: isGlass ? "rgba(255,255,255,0.09)" : preset.card,
                borderRadius: 3,
              }}
            />
            <span
              style={{
                backgroundColor: isGlass ? "rgba(255,255,255,0.09)" : preset.card,
                borderRadius: 3,
              }}
            />
            <span
              style={{
                backgroundColor: isGlass ? "rgba(255,255,255,0.09)" : preset.card,
                borderRadius: 3,
              }}
            />
          </div>
        </div>
      </div>

      {/* Mini player bar */}
      <div
        className="mt-1 flex h-3.5 items-center justify-between px-1.5"
        style={{
          backgroundColor: isGlass ? `${preset.player}88` : preset.player,
          borderRadius: isGlass ? 8 : isGreenify ? 3 : 3,
          border: isGlass
            ? "1px solid rgba(255,255,255,0.24)"
            : isGreenify
              ? "none"
              : "1px solid rgba(255,255,255,0.06)",
          boxShadow: isGlass ? "inset 0 1px 0 rgba(255,255,255,0.24)" : undefined,
        }}
      >
        <span className="h-1.5 w-6 rounded-full bg-white/25" />
        <span
          className="h-1.5 w-8 rounded-full"
          style={{ backgroundColor: preset.accent }}
        />
        <span className="h-1.5 w-4 rounded-full bg-white/20" />
      </div>
    </div>
  );
}

export function SettingsView() {
  const { t, localeTag } = useI18n();
  const settingsTab = usePlayerStore((state) => state.settingsTab);
  const openSettings = usePlayerStore((state) => state.openSettings);
  const settings = usePlayerStore((state) => state.settings);
  const dynamicAccentColor = usePlayerStore((state) => state.dynamicAccentColor);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const updateSettings = usePlayerStore((state) => state.updateSettings);
  const toggleLaunchAtStartup = usePlayerStore((state) => state.toggleLaunchAtStartup);
  const applyAppThemePreset = usePlayerStore((state) => state.applyAppThemePreset);
  const resetSettings = usePlayerStore((state) => state.resetSettings);
  const clearHistory = usePlayerStore((state) => state.clearHistory);
  const loadHomeFeed = usePlayerStore((state) => state.loadHomeFeed);

  const appInfo = usePlayerStore((state) => state.appInfo);
  const ytDlpStatus = usePlayerStore((state) => state.ytDlpStatus);
  const isUpdatingYtDlp = usePlayerStore((state) => state.isUpdatingYtDlp);
  const installOrUpdateYtDlp = usePlayerStore(
    (state) => state.installOrUpdateYtDlp,
  );
  const audioCacheInfo = usePlayerStore((state) => state.audioCacheInfo);
  const storageInfo = usePlayerStore((state) => state.storageInfo);
  const openStorageDir = usePlayerStore((state) => state.openStorageDir);
  const refreshStorageInfo = usePlayerStore((state) => state.refreshStorageInfo);
  const mcpServerInfo = usePlayerStore((state) => state.mcpServerInfo);
  const isClearingCache = usePlayerStore((state) => state.isClearingCache);
  const refreshAudioCacheInfo = usePlayerStore(
    (state) => state.refreshAudioCacheInfo,
  );
  const clearAudioCache = usePlayerStore((state) => state.clearAudioCache);
  const downloadProgress = usePlayerStore((state) => state.downloadProgress);
  const chooseDownloadFolder = usePlayerStore((state) => state.chooseDownloadFolder);
  const openConfiguredDownloadFolder = usePlayerStore(
    (state) => state.openConfiguredDownloadFolder,
  );
  const cancelActiveDownload = usePlayerStore((state) => state.cancelActiveDownload);

  const playlistsCount = usePlayerStore((state) => state.playlists.length);
  const localCount = usePlayerStore((state) => state.localTracks.length);
  const likesCount = usePlayerStore((state) => state.likedTracks.length);
  const historyCount = usePlayerStore((state) => state.history.length);
  const peerLiveStates = usePlayerStore((state) => state.peerLiveStates);
  const hasOnlineSyncPeer = Object.values(peerLiveStates).some((p) => p.online);
  const updateInfo = usePlayerStore((state) => state.updateInfo);
  const isCheckingUpdates = usePlayerStore((state) => state.isCheckingUpdates);
  const updateError = usePlayerStore((state) => state.updateError);
  const lastUpdateCheckAt = usePlayerStore((state) => state.lastUpdateCheckAt);
  const checkForAppUpdates = usePlayerStore((state) => state.checkForAppUpdates);
  const openUpdateModal = usePlayerStore((state) => state.openUpdateModal);

  const [colorChannel, setColorChannel] = useState<"accent" | "bg" | "surface">(
    "accent",
  );

  useEffect(() => {
    void refreshAudioCacheInfo();
    void refreshStorageInfo();
  }, [refreshAudioCacheInfo, refreshStorageInfo]);

  const handleBandChange = (index: number, value: number) => {
    const next = [...settings.eqBands] as [number, number, number, number, number];
    next[index] = value;
    updateSettings({ eqBands: next, eqPreset: "custom", eqEnabled: true });
  };

  const handlePresetClick = (presetId: Exclude<EqPreset, "custom">) => {
    updateSettings({
      eqPreset: presetId,
      eqBands: [...EQ_PRESETS[presetId]] as [number, number, number, number, number],
      eqEnabled: true,
    });
  };

  const cacheBytes = audioCacheInfo?.totalBytes ?? 0;
  const cacheFiles = audioCacheInfo?.fileCount ?? 0;
  const isAndroid = appInfo?.os?.toLowerCase() === "android";
  const detectedLangLabel = LANGUAGE_LABELS[detectDeviceLanguage()];

  const shortcuts: { keys: string; desc: string }[] = [
    { keys: t("shortcut.space"), desc: t("shortcut.playPause") },
    { keys: "Ctrl + K", desc: t("shortcut.search") },
    { keys: "Ctrl + N", desc: t("shortcut.newPlaylist") },
    { keys: "Ctrl + I", desc: t("shortcut.import") },
    { keys: "Ctrl + ,", desc: t("shortcut.settings") },
    { keys: "Ctrl + →", desc: t("shortcut.next") },
    { keys: "Ctrl + ←", desc: t("shortcut.prev") },
    { keys: "M", desc: t("shortcut.mute") },
    { keys: "L", desc: t("shortcut.like") },
  ];

  const capabilities = [
    "Spotify",
    "SoundCloud",
    t("settings.capYoutube"),
    t("settings.capLocal"),
    t("settings.capEq"),
  ];

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 sm:gap-6 pb-8 sm:pb-10">
      <div>
        <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
          {t("settings.title")}
        </h1>
        <p className="mt-0.5 sm:mt-1 text-[12.5px] sm:text-[13px] text-zinc-400">
          {t("settings.subtitle")}
        </p>
      </div>

      <div className="flex flex-col gap-4 sm:gap-6 md:flex-row">
        {/* Rail izquierdo de secciones (horizontal scrollable en móvil) */}
        <nav className="no-scrollbar app-chrome -mx-1 flex md:mx-0 md:w-52 shrink-0 flex-row md:flex-col gap-1.5 md:gap-1 overflow-x-auto px-1 pb-1 md:px-0 md:pb-0">
          {TABS.filter(
            (tab) =>
              !(isAndroid && (tab.id === "mcp" || tab.id === "integrations")),
          ).map(({ id, labelKey, icon: Icon }) => {
            const active = settingsTab === id;
            const label = t(labelKey);
            return (
              <button
                key={id}
                type="button"
                onClick={() => openSettings(id)}
                className={`relative flex shrink-0 items-center gap-2 md:gap-2.5 rounded-full md:rounded-xl px-3.5 py-2 md:py-2.5 text-[12.5px] md:text-[13px] font-medium transition-all duration-200 ${
                  active
                    ? "nav-active-pill text-white ring-1 ring-white/[0.08] md:ring-0"
                    : "bg-white/[0.03] md:bg-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100"
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? "text-accent-soft" : ""}`} />
                <span>{label}</span>
                {id === "audio" && settings.eqEnabled && (
                  <span className="accent-soft-bg text-accent-soft ml-auto rounded px-1.5 py-0.5 text-[9.5px] font-bold tracking-wider uppercase">
                    EQ
                  </span>
                )}
                {id === "sync" && hasOnlineSyncPeer && (
                  <span
                    className="ml-auto h-2 w-2 rounded-full bg-emerald-400"
                    title={t("settings.peerOnlineTitle")}
                  />
                )}
                {id === "mcp" && mcpServerInfo?.running && (
                  <span
                    className="ml-auto h-2 w-2 rounded-full bg-emerald-400"
                    title={t("settings.mcpActiveTitle")}
                  />
                )}
                {id === "app" && ytDlpStatus?.available && (
                  <span
                    className="ml-auto h-2 w-2 rounded-full bg-emerald-400"
                    title={t("settings.engineReadyTitle")}
                  />
                )}
                {id === "about" && updateInfo?.hasUpdate && (
                  <span
                    className="bg-accent ml-auto h-2 w-2 rounded-full"
                    title={t("settings.updateAvailableTitle", {
                      version: updateInfo.latestVersion,
                    })}
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Contenido del tab activo */}
        <div key={settingsTab} className="animate-view-enter flex min-w-0 flex-1 flex-col gap-4">
          {/* SONIDO */}
          {settingsTab === "audio" && (
            <>
              <SettingCard
                title={t("settings.qualityTitle")}
                subtitle={t("settings.qualitySubtitle")}
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {QUALITY_OPTIONS.map((opt) => {
                    const active = settings.audioQuality === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateSettings({ audioQuality: opt.id })}
                        className={`flex flex-col items-start rounded-xl px-4 py-3 text-left ring-1 transition-all duration-200 ${
                          active
                            ? "accent-soft-bg ring-[var(--sc-accent)]/60 text-white"
                            : "bg-white/[0.02] ring-white/[0.06] text-zinc-300 hover:bg-white/[0.05]"
                        }`}
                      >
                        <span className="flex w-full items-center justify-between text-[13.5px] font-semibold">
                          <span>{t(opt.labelKey)}</span>
                          {active && <Check className="text-accent-soft h-4 w-4" />}
                        </span>
                        <span className="mt-0.5 text-[11.5px] text-zinc-400">
                          {t(opt.detailKey)}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-cyan-500/[0.07] px-3.5 py-2.5 ring-1 ring-cyan-500/20">
                  <span className="text-[12px] font-semibold text-cyan-200">
                    {t("settings.losslessTitle")}
                  </span>
                  <span className="text-[11.5px] text-cyan-100/75">
                    {t("settings.losslessDetail")}
                  </span>
                </div>
              </SettingCard>

              <SettingCard
                title={t("settings.eqTitle")}
                subtitle={t("settings.eqSubtitle")}
                right={
                  <Toggle
                    checked={settings.eqEnabled}
                    onChange={(v) => updateSettings({ eqEnabled: v })}
                  />
                }
              >
                <EqResponseCurve bands={settings.eqBands} enabled={settings.eqEnabled} />

                <div
                  className={`transition-opacity duration-200 ${
                    settings.eqEnabled ? "opacity-100" : "opacity-50"
                  }`}
                >
                  <div className="mb-4 flex flex-wrap items-center gap-1.5">
                    {EQ_PRESET_LABELS.map((preset) => {
                      const active = settings.eqPreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handlePresetClick(preset.id)}
                          className={`rounded-full px-3 py-1 text-[11.5px] font-semibold transition ${
                            active
                              ? "bg-accent text-white"
                              : "bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12]"
                          }`}
                        >
                          {t(preset.labelKey)}
                        </button>
                      );
                    })}
                    {settings.eqPreset === "custom" && (
                      <span className="accent-soft-bg text-accent-soft rounded-full px-3 py-1 text-[11.5px] font-semibold">
                        {t("settings.eqCustom")}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handlePresetClick("flat")}
                      className="ml-auto inline-flex items-center gap-1 text-[11.5px] text-zinc-400 transition hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" />
                      {t("common.reset")}
                    </button>
                  </div>

                  <div className="flex flex-col gap-3">
                    {EQ_BAND_LABELS.map((bandLabel, idx) => {
                      const val = settings.eqBands[idx];
                      return (
                        <div key={bandLabel} className="flex items-center gap-2 sm:gap-3">
                          <span className="w-11 sm:w-14 shrink-0 text-[11.5px] sm:text-[12px] font-medium tabular-nums text-zinc-400">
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
                            className="flex-1 px-1 sm:px-1.5"
                          />
                          <span className="w-11 sm:w-14 shrink-0 text-right text-[11.5px] sm:text-[12px] tabular-nums text-zinc-200">
                            {val > 0 ? `+${val}` : val} dB
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </SettingCard>

              <SettingCard title={t("settings.playbackTitle")}>
                <div className="divide-y divide-white/[0.06]">
                  <div className="pb-3">
                    <Toggle
                      checked={settings.crossfadeEnabled}
                      onChange={(v) => updateSettings({ crossfadeEnabled: v })}
                      label={t("settings.crossfadeLabel")}
                      description={t("settings.crossfadeDesc")}
                    />
                    {settings.crossfadeEnabled && (
                      <div className="mt-2.5 flex items-center gap-3 pl-0 sm:pl-1">
                        <span className="w-24 shrink-0 text-[12px] text-zinc-400">
                          {t("settings.crossfadeDuration")}
                        </span>
                        <SmoothSlider
                          value={settings.crossfadeDurationSec}
                          min={1}
                          max={12}
                          step={1}
                          ariaLabel={t("settings.crossfadeDuration")}
                          formatTooltip={(v) => `${v} s`}
                          onChange={(v) =>
                            updateSettings({ crossfadeDurationSec: v })
                          }
                          className="flex-1 px-1"
                        />
                        <span className="w-10 shrink-0 text-right text-[12px] font-semibold tabular-nums text-zinc-200">
                          {settings.crossfadeDurationSec} s
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="py-1">
                    <Toggle
                      checked={settings.fadeOnPlayPause}
                      onChange={(v) => updateSettings({ fadeOnPlayPause: v })}
                      label={t("settings.pauseFadeLabel")}
                      description={t("settings.pauseFadeDesc")}
                    />
                    {settings.fadeOnPlayPause && (
                      <div className="mt-1.5 mb-2 flex items-center gap-3 pl-0 sm:pl-1">
                        <span className="w-24 shrink-0 text-[12px] text-zinc-400">
                          {t("settings.pauseFadeDuration")}
                        </span>
                        <SmoothSlider
                          value={settings.pauseFadeDurationMs}
                          min={100}
                          max={800}
                          step={20}
                          ariaLabel={t("settings.pauseFadeDuration")}
                          formatTooltip={(v) => `${v} ms`}
                          onChange={(v) =>
                            updateSettings({ pauseFadeDurationMs: v })
                          }
                          className="flex-1 px-1"
                        />
                        <span className="w-14 shrink-0 text-right text-[12px] font-semibold tabular-nums text-zinc-200">
                          {settings.pauseFadeDurationMs} ms
                        </span>
                      </div>
                    )}
                  </div>
                  <Toggle
                    checked={settings.normalizeVolume}
                    onChange={(v) => updateSettings({ normalizeVolume: v })}
                    label={t("settings.normalizeLabel")}
                    description={t("settings.normalizeDesc")}
                  />
                  <Toggle
                    checked={settings.skipMusicIntros}
                    onChange={(v) => updateSettings({ skipMusicIntros: v })}
                    label={t("settings.skipIntrosLabel")}
                    description={t("settings.skipIntrosDesc")}
                  />
                  <Toggle
                    checked={settings.lowRamBuffer}
                    onChange={(v) => updateSettings({ lowRamBuffer: v })}
                    label={t("settings.lowRamLabel")}
                    description={t("settings.lowRamDesc")}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
                    <div>
                      <p className="text-[13.5px] font-medium text-zinc-100">
                        {t("settings.speedLabel")}
                      </p>
                      <p className="text-[12px] text-zinc-400">
                        {t("settings.speedDesc")}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
                      {[0.75, 1, 1.25, 1.5].map((rate) => {
                        const active = settings.playbackRate === rate;
                        return (
                          <button
                            key={rate}
                            type="button"
                            onClick={() => updateSettings({ playbackRate: rate })}
                            className={`rounded-full px-3 py-1 text-[12px] font-semibold transition ${
                              active
                                ? "bg-accent text-white"
                                : "text-zinc-400 hover:text-white"
                            }`}
                          >
                            {rate}×
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </SettingCard>
            </>
          )}

          {/* DISEÑO */}
          {settingsTab === "appearance" && (() => {
            const activePreset =
              APP_THEME_PRESETS[settings.appTheme] ?? APP_THEME_PRESETS.bodo;
            const hasCustomColors =
              settings.accentColor.toLowerCase() !==
                activePreset.accent.toLowerCase() ||
              Boolean(settings.customBgColor) ||
              Boolean(settings.customSurfaceColor);
            const activeChannelValue =
              colorChannel === "accent"
                ? settings.accentColor
                : colorChannel === "bg"
                  ? (settings.customBgColor ?? activePreset.bg)
                  : (settings.customSurfaceColor ?? activePreset.surface);

            const hasCustomGlass =
              settings.glassBlur !== DEFAULT_SETTINGS.glassBlur ||
              settings.glassRefraction !== DEFAULT_SETTINGS.glassRefraction ||
              settings.glassDispersion !== DEFAULT_SETTINGS.glassDispersion ||
              settings.glassGlare !== DEFAULT_SETTINGS.glassGlare;

            return (
              <>
                <SettingCard
                  title={t("settings.designTitle")}
                  subtitle={t("settings.designSubtitle")}
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {APP_THEME_LIST.map((theme) => {
                      const active = settings.appTheme === theme.id;
                      return (
                        <button
                          key={theme.id}
                          type="button"
                          onClick={() => applyAppThemePreset(theme.id)}
                          className={`group flex flex-col gap-2.5 rounded-xl p-2.5 text-left ring-1 transition-all duration-200 ${
                            active
                              ? "accent-soft-bg ring-[var(--sc-accent)]/70"
                              : "bg-white/[0.02] ring-white/[0.06] hover:bg-white/[0.05]"
                          }`}
                        >
                          <ThemePreviewMini preset={theme} />
                          <div className="flex items-start justify-between gap-2 px-0.5">
                            <div className="min-w-0">
                              <p className="truncate text-[13px] font-bold text-white">
                                {theme.name}
                              </p>
                              <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-zinc-400">
                                {t(THEME_TAGLINE_KEYS[theme.id])}
                              </p>
                            </div>
                            {active && (
                              <span className="bg-accent mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full">
                                <Check className="h-3 w-3" strokeWidth={3} />
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </SettingCard>

                {settings.appTheme === "liquid-glass" && (
                  <SettingCard
                    title={t("settings.glassTitle")}
                    subtitle={t("settings.glassSubtitle")}
                    right={
                      hasCustomGlass ? (
                        <button
                          type="button"
                          onClick={() =>
                            updateSettings({
                              glassBlur: DEFAULT_SETTINGS.glassBlur,
                              glassRefraction: DEFAULT_SETTINGS.glassRefraction,
                              glassDispersion: DEFAULT_SETTINGS.glassDispersion,
                              glassGlare: DEFAULT_SETTINGS.glassGlare,
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1.5 text-[11.5px] font-semibold text-zinc-200 transition hover:bg-white/[0.14]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {t("settings.glassReset")}
                        </button>
                      ) : undefined
                    }
                  >
                    <div className="flex flex-col gap-3.5">
                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                        <div className="flex items-center justify-between sm:w-36 sm:shrink-0">
                          <span className="text-[12.5px] font-medium text-zinc-200">
                            {t("settings.glassBlur")}
                          </span>
                          <span className="sm:hidden text-[12px] tabular-nums text-zinc-300">
                            {settings.glassBlur} px
                          </span>
                        </div>
                        <SmoothSlider
                          value={settings.glassBlur}
                          min={0}
                          max={32}
                          step={1}
                          ariaLabel={t("settings.glassBlur")}
                          formatTooltip={(v) => `${v} px`}
                          onChange={(v) => updateSettings({ glassBlur: v })}
                          className="flex-1 sm:px-1.5"
                        />
                        <span className="hidden sm:inline w-14 text-right text-[12px] tabular-nums text-zinc-300">
                          {settings.glassBlur} px
                        </span>
                      </div>

                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                        <div className="flex items-center justify-between sm:w-36 sm:shrink-0">
                          <span className="text-[12.5px] font-medium text-zinc-200">
                            {t("settings.glassRefraction")}
                          </span>
                          <span className="sm:hidden text-[12px] tabular-nums text-zinc-300">
                            {settings.glassRefraction}%
                          </span>
                        </div>
                        <SmoothSlider
                          value={settings.glassRefraction}
                          min={0}
                          max={100}
                          step={1}
                          ariaLabel={t("settings.glassRefraction")}
                          formatTooltip={(v) => `${v}%`}
                          onChange={(v) => updateSettings({ glassRefraction: v })}
                          className="flex-1 sm:px-1.5"
                        />
                        <span className="hidden sm:inline w-14 text-right text-[12px] tabular-nums text-zinc-300">
                          {settings.glassRefraction}%
                        </span>
                      </div>

                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                        <div className="flex items-center justify-between sm:w-36 sm:shrink-0">
                          <span className="text-[12.5px] font-medium text-zinc-200">
                            {t("settings.glassDispersion")}
                          </span>
                          <span className="sm:hidden text-[12px] tabular-nums text-zinc-300">
                            {settings.glassDispersion}%
                          </span>
                        </div>
                        <SmoothSlider
                          value={settings.glassDispersion}
                          min={0}
                          max={100}
                          step={1}
                          ariaLabel={t("settings.glassDispersion")}
                          formatTooltip={(v) => `${v}%`}
                          onChange={(v) => updateSettings({ glassDispersion: v })}
                          className="flex-1 sm:px-1.5"
                        />
                        <span className="hidden sm:inline w-14 text-right text-[12px] tabular-nums text-zinc-300">
                          {settings.glassDispersion}%
                        </span>
                      </div>

                      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                        <div className="flex items-center justify-between sm:w-36 sm:shrink-0">
                          <span className="text-[12.5px] font-medium text-zinc-200">
                            {t("settings.glassGlare")}
                          </span>
                          <span className="sm:hidden text-[12px] tabular-nums text-zinc-300">
                            {settings.glassGlare}%
                          </span>
                        </div>
                        <SmoothSlider
                          value={settings.glassGlare}
                          min={0}
                          max={100}
                          step={1}
                          ariaLabel={t("settings.glassGlare")}
                          formatTooltip={(v) => `${v}%`}
                          onChange={(v) => updateSettings({ glassGlare: v })}
                          className="flex-1 sm:px-1.5"
                        />
                        <span className="hidden sm:inline w-14 text-right text-[12px] tabular-nums text-zinc-300">
                          {settings.glassGlare}%
                        </span>
                      </div>
                    </div>
                  </SettingCard>
                )}

                <SettingCard
                  title={t("settings.colorsTitle")}
                  subtitle={t("settings.colorsSubtitle")}
                  right={
                    hasCustomColors ? (
                      <button
                        type="button"
                        onClick={() =>
                          updateSettings({
                            accentColor: activePreset.accent,
                            customBgColor: null,
                            customSurfaceColor: null,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1.5 text-[11.5px] font-semibold text-zinc-200 transition hover:bg-white/[0.14]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {t("common.reset")}
                      </button>
                    ) : undefined
                  }
                >
                  <div className="mb-4 flex flex-col gap-3 rounded-xl bg-black/25 p-3.5 ring-1 ring-white/[0.06]">
                    <Toggle
                      checked={settings.dynamicAccent}
                      onChange={(v) => updateSettings({ dynamicAccent: v })}
                      label={t("settings.dynamicAccentLabel")}
                      description={t("settings.dynamicAccentDesc")}
                    />
                    {settings.dynamicAccent && (
                      <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5 text-[11.5px] text-zinc-300">
                        <span
                          className="h-4 w-4 shrink-0 rounded-full ring-1 ring-white/25 transition-colors duration-500"
                          style={{
                            backgroundColor:
                              dynamicAccentColor ?? settings.accentColor,
                          }}
                        />
                        {dynamicAccentColor && currentTrack ? (
                          <span className="truncate">
                            {t("settings.dynamicAccentUsing", {
                              color: dynamicAccentColor.toUpperCase(),
                              title: currentTrack.title,
                            })}
                          </span>
                        ) : (
                          <span className="text-zinc-400">
                            {t("settings.dynamicAccentFallback")}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Selector de canal */}
                  <div className="mb-4 flex w-fit gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
                    {(
                      [
                        { id: "accent", label: t("settings.colorAccent") },
                        { id: "bg", label: t("settings.colorBg") },
                        { id: "surface", label: t("settings.colorSurface") },
                      ] as const
                    ).map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => setColorChannel(ch.id)}
                        className={`rounded-full px-3.5 py-1 text-[12px] font-semibold transition ${
                          colorChannel === ch.id
                            ? "bg-accent"
                            : "text-zinc-400 hover:text-white"
                        }`}
                      >
                        {ch.label}
                      </button>
                    ))}
                  </div>

                  {colorChannel === "accent" && settings.dynamicAccent && (
                    <p className="mb-2.5 text-[11.5px] text-zinc-400">
                      {t("settings.colorAccentFallbackHint")}
                    </p>
                  )}

                  <ColorPicker
                    value={activeChannelValue}
                    onChange={(hex) => {
                      if (colorChannel === "accent") {
                        updateSettings({ accentColor: hex });
                      } else if (colorChannel === "bg") {
                        updateSettings({ customBgColor: hex });
                      } else {
                        updateSettings({ customSurfaceColor: hex });
                      }
                    }}
                  />
                </SettingCard>

                <SettingCard title={t("settings.behaviorTitle")}>
                <div className="divide-y divide-white/[0.06]">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
                    <div>
                      <p className="text-[13.5px] font-medium text-zinc-100">
                        {t("settings.densityLabel")}
                      </p>
                      <p className="text-[12px] text-zinc-400">
                        {t("settings.densityDesc")}
                      </p>
                    </div>
                    <div className="flex gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
                      {(["comfortable", "compact"] as const).map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => updateSettings({ density: d })}
                          className={`rounded-full px-3.5 py-1 text-[12px] font-semibold transition ${
                            settings.density === d
                              ? "bg-accent text-white"
                              : "text-zinc-400 hover:text-white"
                          }`}
                        >
                          {d === "comfortable"
                            ? t("settings.densityComfortable")
                            : t("settings.densityCompact")}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <p className="text-[13.5px] font-medium text-zinc-100">
                        {t("settings.motionLabel")}
                      </p>
                      <p className="text-[12px] text-zinc-400">
                        {t("settings.motionDesc")}
                      </p>
                    </div>
                    <div className="flex gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
                      {(["smooth", "reduced"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => updateSettings({ motion: m })}
                          className={`rounded-full px-3.5 py-1 text-[12px] font-semibold transition ${
                            settings.motion === m
                              ? "bg-accent text-white"
                              : "text-zinc-400 hover:text-white"
                          }`}
                        >
                          {m === "smooth"
                            ? t("settings.motionSmooth")
                            : t("settings.motionReduced")}
                        </button>
                      ))}
                    </div>
                  </div>

                  <Toggle
                    checked={settings.ambientGlow}
                    onChange={(v) => updateSettings({ ambientGlow: v })}
                    label={t("settings.ambientGlowLabel")}
                    description={t("settings.ambientGlowDesc")}
                  />
                  <Toggle
                    checked={settings.showHeroBanner}
                    onChange={(v) => updateSettings({ showHeroBanner: v })}
                    label={t("settings.heroBannerLabel")}
                    description={t("settings.heroBannerDesc")}
                  />
                  {!isAndroid && (
                    <Toggle
                      checked={settings.customTitleBar}
                      onChange={(v) => updateSettings({ customTitleBar: v })}
                      label={t("settings.customTitleBarLabel")}
                      description={t("settings.customTitleBarDesc")}
                    />
                  )}
                  {!isAndroid && (
                    <Toggle
                      checked={settings.openQueueOnStart}
                      onChange={(v) => updateSettings({ openQueueOnStart: v })}
                      label={t("settings.openQueueLabel")}
                      description={t("settings.openQueueDesc")}
                    />
                  )}
                </div>
              </SettingCard>
              </>
            );
          })()}

          {/* SINCRONIZAR PC <-> ANDROID */}
          {settingsTab === "sync" && (
            <Suspense fallback={null}>
              <SyncPanel />
            </Suspense>
          )}

          {/* INTEGRACIONES (DISCORD RICH PRESENCE) */}
          {settingsTab === "integrations" && !isAndroid && (
            <Suspense fallback={null}>
              <IntegrationsPanel />
            </Suspense>
          )}

          {/* SERVIDOR MCP (IA) */}
          {settingsTab === "mcp" && !isAndroid && (
            <Suspense fallback={null}>
              <McpSettingsPanel />
            </Suspense>
          )}

          {/* SISTEMA */}
          {settingsTab === "app" && (
            <>
              <SettingCard
                title={t("settings.languageTitle")}
                subtitle={t("settings.languageSubtitle")}
                right={<Languages className="h-4 w-4 text-zinc-400" />}
              >
                <div className="flex flex-wrap gap-2">
                  {(["auto", ...SUPPORTED_LANGUAGES] as AppLanguage[]).map((opt) => {
                    const active = (settings.language ?? "auto") === opt;
                    const label =
                      opt === "auto"
                        ? t("settings.languageAuto", { lang: detectedLangLabel })
                        : LANGUAGE_LABELS[opt];
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => updateSettings({ language: opt })}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold ring-1 transition ${
                          active
                            ? "bg-accent ring-transparent text-white"
                            : "bg-white/[0.04] ring-white/[0.08] text-zinc-200 hover:bg-white/[0.1]"
                        }`}
                      >
                        {active && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                        {label}
                      </button>
                    );
                  })}
                </div>
              </SettingCard>

              {!isAndroid && (
                <SettingCard title={t("settings.startupTitle")}>
                  <div className="divide-y divide-white/[0.06]">
                    <Toggle
                      checked={settings.launchAtStartup}
                      onChange={(v) => void toggleLaunchAtStartup(v)}
                      label={t("settings.launchAtStartupLabel")}
                      description={t("settings.launchAtStartupDesc")}
                    />
                    <Toggle
                      checked={settings.closeToTray}
                      onChange={(v) => updateSettings({ closeToTray: v })}
                      label={t("settings.closeToTrayLabel")}
                      description={t("settings.closeToTrayDesc")}
                    />
                  </div>
                </SettingCard>
              )}

              <SettingCard
                title={
                  isAndroid
                    ? t("settings.engineAndroidTitle")
                    : t("settings.engineDesktopTitle")
                }
                subtitle={t("settings.engineSubtitle")}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div
                    className="flex items-center gap-2.5"
                    title={ytDlpStatus?.path ?? undefined}
                  >
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold ring-1 ${
                        isAndroid || ytDlpStatus?.available
                          ? "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30"
                          : "bg-white/[0.05] text-zinc-300 ring-white/[0.1]"
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          isAndroid || ytDlpStatus?.available
                            ? "bg-emerald-400"
                            : "bg-zinc-500"
                        }`}
                      />
                      {isAndroid
                        ? t("settings.engineAndroidReady")
                        : ytDlpStatus?.available
                          ? t("settings.engineDesktopReady", {
                              version: ytDlpStatus.version ?? "",
                            })
                          : t("settings.engineAutoDownload")}
                    </span>
                    {!isAndroid && ytDlpStatus?.available && (
                      <span className="text-[12px] text-zinc-500">
                        {ytDlpStatus.source === "managed"
                          ? t("settings.engineManaged")
                          : t("settings.engineSystem")}
                      </span>
                    )}
                  </div>

                  {!isAndroid && (
                    <button
                      type="button"
                      disabled={isUpdatingYtDlp}
                      onClick={() => void installOrUpdateYtDlp()}
                      className="bg-accent inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-bold text-white transition active:scale-95 disabled:opacity-50"
                    >
                      {isUpdatingYtDlp && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      {isUpdatingYtDlp
                        ? t("settings.downloading")
                        : ytDlpStatus?.available
                          ? t("common.update")
                          : t("common.install")}
                    </button>
                  )}
                </div>
              </SettingCard>

              <SettingCard
                title={t("settings.storageTitle")}
                subtitle={t("settings.storageSubtitle")}
              >
                <div className="mb-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                  <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
                    <p className="text-xl font-bold text-white tabular-nums">
                      {playlistsCount}
                    </p>
                    <p className="text-[11px] text-zinc-400">{t("common.playlists")}</p>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
                    <p className="text-xl font-bold text-white tabular-nums">
                      {localCount}
                    </p>
                    <p className="text-[11px] text-zinc-400">{t("settings.statLocal")}</p>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
                    <p className="text-xl font-bold text-white tabular-nums">
                      {likesCount}
                    </p>
                    <p className="text-[11px] text-zinc-400">{t("common.liked")}</p>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
                    <p className="text-xl font-bold text-white tabular-nums">
                      {formatBytes(cacheBytes)}
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      {t("settings.statCache", { count: cacheFiles })}
                    </p>
                  </div>
                </div>

                {!isAndroid && storageInfo?.path && (
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/25 px-3.5 py-2.5 ring-1 ring-white/[0.06]">
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-semibold tracking-wider text-zinc-400 uppercase">
                        {t("settings.storageLocation")}
                      </p>
                      <p
                        className="mt-0.5 truncate font-mono text-[12px] text-zinc-200"
                        title={storageInfo.path}
                      >
                        {storageInfo.path}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void openStorageDir()}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      {t("settings.openFolder")}
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    disabled={isClearingCache || cacheFiles === 0}
                    onClick={() => void clearAudioCache()}
                    className="inline-flex items-center gap-2 rounded-full bg-white/[0.07] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.13] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {isClearingCache ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <HardDrive className="h-3.5 w-3.5" />
                    )}
                    {t("settings.clearAudioCache")}
                  </button>
                  <button
                    type="button"
                    disabled={historyCount === 0}
                    onClick={clearHistory}
                    className="inline-flex items-center gap-2 rounded-full bg-white/[0.07] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.13] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {t("settings.clearHistory")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadHomeFeed(true)}
                    className="inline-flex items-center gap-2 rounded-full bg-white/[0.07] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.13]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {t("settings.reloadHome")}
                  </button>
                  <button
                    type="button"
                    onClick={resetSettings}
                    className="inline-flex items-center gap-2 rounded-full bg-white/[0.05] px-4 py-2 text-[12.5px] font-medium text-zinc-300 transition hover:bg-red-500/15 hover:text-red-300"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {t("settings.resetSettings")}
                  </button>
                </div>
              </SettingCard>

              <SettingCard
                title={t("downloads.settingsTitle")}
                subtitle={t("downloads.settingsSubtitle")}
                right={<Download className="h-4 w-4 text-zinc-400" />}
              >
                <div className="flex flex-col gap-3">
                  <div className="rounded-xl bg-black/25 px-3.5 py-2.5 text-[12px] text-zinc-300 ring-1 ring-white/[0.06]">
                    <span className="text-zinc-500">{t("downloads.destinationLabel")}: </span>
                    <span className="font-mono text-zinc-100 break-all">
                      {settings.downloadFolderLabel ||
                        settings.downloadFolder ||
                        (isAndroid ? "Music/Bodo" : t("downloads.defaultFolder"))}
                    </span>
                  </div>
                  {!isAndroid && (
                    <div className="flex flex-wrap items-center justify-between gap-3 py-1">
                      <span className="text-[12.5px] font-medium text-zinc-200">
                        {t("downloads.mp3QualityLabel")}
                      </span>
                      <div className="flex items-center gap-1 rounded-full bg-black/25 p-1 ring-1 ring-white/[0.06]">
                        {([192, 256, 320] as const).map((br) => {
                          const active = (settings.downloadMp3Bitrate ?? 320) === br;
                          return (
                            <button
                              key={br}
                              type="button"
                              onClick={() => updateSettings({ downloadMp3Bitrate: br })}
                              className={`rounded-full px-3 py-1 text-[11.5px] font-semibold transition ${
                                active
                                  ? "bg-accent text-white"
                                  : "text-zinc-400 hover:text-white"
                              }`}
                            >
                              {br} kbps
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void chooseDownloadFolder()}
                      className="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.14]"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      {t("downloads.chooseFolder")}
                    </button>
                    {!isAndroid && (
                      <button
                        type="button"
                        onClick={() => void openConfiguredDownloadFolder()}
                        className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] px-4 py-2 text-[12.5px] font-medium text-zinc-200 transition hover:bg-white/[0.12]"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        {t("settings.openFolder")}
                      </button>
                    )}
                    {settings.downloadFolder && (
                      <button
                        type="button"
                        onClick={() =>
                          updateSettings({
                            downloadFolder: null,
                            downloadFolderLabel: null,
                          })
                        }
                        className="rounded-full bg-white/[0.05] px-4 py-2 text-[12px] font-medium text-zinc-400 transition hover:text-white"
                      >
                        {t("downloads.resetFolder")}
                      </button>
                    )}
                  </div>
                  {downloadProgress?.active && (
                    <div className="mt-1 rounded-xl border border-white/[0.08] bg-black/25 p-3">
                      <div className="flex items-center justify-between gap-2 text-[12px]">
                        <span className="truncate font-semibold text-white">
                          {downloadProgress.label} ({downloadProgress.current}/{downloadProgress.total})
                        </span>
                        <button
                          type="button"
                          onClick={cancelActiveDownload}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] text-zinc-200 hover:bg-red-500/20 hover:text-red-200"
                        >
                          <X className="h-3 w-3" />
                          {t("common.cancel")}
                        </button>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-zinc-400">
                        {downloadProgress.currentTrackTitle}
                      </p>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className="bg-accent h-full rounded-full transition-all duration-200"
                          style={{
                            width: `${Math.round((downloadProgress.current / Math.max(1, downloadProgress.total)) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </SettingCard>

              {!isAndroid && (
                <SettingCard
                  title={t("settings.shortcutsTitle")}
                  subtitle={t("settings.shortcutsSubtitle")}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {shortcuts.map((s) => (
                      <div
                        key={s.keys}
                        className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.025] px-3.5 py-2 ring-1 ring-white/[0.05]"
                      >
                        <span className="inline-flex items-center gap-2 text-[12.5px] text-zinc-300">
                          <Keyboard className="h-3.5 w-3.5 text-zinc-500" />
                          {s.desc}
                        </span>
                        <kbd className="shrink-0 rounded-md bg-black/40 px-2 py-0.5 text-[11px] font-semibold text-zinc-200 ring-1 ring-white/10">
                          {s.keys}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </SettingCard>
              )}
            </>
          )}

          {/* ACERCA DE */}
          {settingsTab === "about" && (
            <>
              <SettingCard
                title={t("settings.updatesTitle")}
                subtitle={t("settings.updatesSubtitle")}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold ring-1 ${
                        updateInfo?.hasUpdate
                          ? "accent-soft-bg text-accent-soft ring-[var(--sc-accent)]/40"
                          : updateInfo && !updateError
                            ? "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30"
                            : "bg-white/[0.05] text-zinc-300 ring-white/[0.1]"
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          updateInfo?.hasUpdate
                            ? "bg-accent animate-pulse"
                            : updateInfo && !updateError
                              ? "bg-emerald-400"
                              : "bg-zinc-500"
                        }`}
                      />
                      {updateInfo?.hasUpdate
                        ? t("settings.updateStatusNew", {
                            version: updateInfo.latestVersion,
                          })
                        : updateInfo && !updateError
                          ? t("settings.updateStatusUpToDate", {
                              version: updateInfo.currentVersion,
                            })
                          : t("settings.updateStatusInstalled", {
                              version: appInfo?.version ?? "1.1.0",
                            })}
                    </span>
                    {lastUpdateCheckAt && (
                      <span className="text-[11.5px] text-zinc-500">
                        {t("settings.lastCheck", {
                          time: new Date(lastUpdateCheckAt).toLocaleTimeString(
                            localeTag,
                            { hour: "2-digit", minute: "2-digit" },
                          ),
                        })}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {updateInfo?.hasUpdate && (
                      <button
                        type="button"
                        onClick={openUpdateModal}
                        className="bg-accent accent-shadow inline-flex items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-bold text-white transition active:scale-95"
                      >
                        {t("settings.updateToVersion", {
                          version: updateInfo.latestVersion,
                        })}
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isCheckingUpdates}
                      onClick={() => void checkForAppUpdates(false)}
                      className="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95 disabled:opacity-50"
                    >
                      {isCheckingUpdates ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      {isCheckingUpdates
                        ? t("settings.checkingUpdates")
                        : t("settings.checkUpdates")}
                    </button>
                  </div>
                </div>

                {updateError && (
                  <p className="mt-3 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
                    {updateError}
                  </p>
                )}

                <div className="mt-4 divide-y divide-white/[0.06] border-t border-white/[0.06] pt-1">
                  <Toggle
                    checked={settings.autoCheckUpdates}
                    onChange={(v) =>
                      updateSettings({
                        autoCheckUpdates: v,
                        autoInstallUpdates: v ? settings.autoInstallUpdates : false,
                      })
                    }
                    label={t("settings.autoCheckLabel")}
                    description={t("settings.autoCheckDesc")}
                  />
                  <Toggle
                    checked={settings.autoInstallUpdates}
                    onChange={(v) =>
                      updateSettings({
                        autoInstallUpdates: v,
                        ...(v ? { autoCheckUpdates: true } : {}),
                      })
                    }
                    label={t("settings.autoInstallLabel")}
                    description={
                      isAndroid
                        ? t("settings.autoInstallDescAndroid")
                        : t("settings.autoInstallDescDesktop")
                    }
                  />
                </div>
              </SettingCard>

              <SettingCard title={t("settings.aboutTitle")}>
                <div className="flex flex-wrap items-center gap-4 border-b border-white/[0.06] pb-5">
                  <img
                    src={appLogo}
                    alt="Bodo"
                    className="h-16 w-16 object-contain"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2.5">
                      <p className="text-[18px] font-extrabold tracking-tight text-white">
                        Bodo
                      </p>
                      <span className="accent-soft-bg text-accent-soft rounded-full px-2.5 py-0.5 text-[11px] font-bold">
                        v{appInfo?.version ?? "1.1.0"}
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] text-zinc-400">
                      {t("settings.aboutTagline")}
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  {capabilities.map((cap) => (
                    <span
                      key={cap}
                      className="rounded-full bg-white/[0.05] px-3 py-1 text-[11.5px] font-medium text-zinc-200 ring-1 ring-white/[0.07]"
                    >
                      {cap}
                    </span>
                  ))}
                </div>

                <div className="mt-5 flex flex-col gap-3 text-[13px] text-zinc-300">
                  <div className="flex justify-between border-b border-white/[0.06] pb-2">
                    <span className="text-zinc-400">{t("common.system")}</span>
                    <span className="font-semibold capitalize text-white">
                      {appInfo?.os ?? "Windows"}
                    </span>
                  </div>
                  <div className="flex justify-between border-b border-white/[0.06] pb-2">
                    <span className="text-zinc-400">{t("common.version")}</span>
                    <span className="font-semibold text-white">
                      {appInfo?.version ?? "1.2.0"}
                    </span>
                  </div>
                  <p className="text-[12px] leading-relaxed text-zinc-400">
                    {t("settings.aboutAiNote")}
                  </p>
                </div>
              </SettingCard>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
