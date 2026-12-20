import {
  Check,
  Cpu,
  Heart,
  Info,
  Keyboard,
  Palette,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { usePlayerStore } from "../stores/usePlayerStore";
import {
  EQ_PRESETS,
  type AccentTheme,
  type AudioQuality,
  type EqPreset,
  type SettingsTab,
} from "../types/music";

const TABS: { id: SettingsTab; label: string; icon: typeof SlidersHorizontal }[] = [
  { id: "audio", label: "Sonido", icon: SlidersHorizontal },
  { id: "appearance", label: "Diseño", icon: Palette },
  { id: "app", label: "Aplicación", icon: Cpu },
  { id: "about", label: "Acerca de", icon: Info },
];

const ACCENT_SWATCHES: { id: AccentTheme; label: string; color: string }[] = [
  { id: "orange", label: "SoundCloud", color: "#ff5500" },
  { id: "amber", label: "Ámbar", color: "#f59e0b" },
  { id: "emerald", label: "Esmeralda", color: "#10b981" },
  { id: "violet", label: "Violeta", color: "#8b5cf6" },
  { id: "pink", label: "Magenta", color: "#ec4899" },
  { id: "cyan", label: "Cian", color: "#06b6d4" },
];

const EQ_BAND_LABELS = ["60 Hz", "230 Hz", "910 Hz", "3.6 kHz", "14 kHz"];
const EQ_PRESET_LABELS: { id: Exclude<EqPreset, "custom">; label: string }[] = [
  { id: "flat", label: "Plano" },
  { id: "bass", label: "Bass Boost" },
  { id: "electronic", label: "Electrónica" },
  { id: "vocal", label: "Vocal" },
  { id: "lofi", label: "Lo-Fi" },
];

const SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: "Espacio", desc: "Reproducir / Pausar" },
  { keys: "Ctrl + K", desc: "Enfocar búsqueda o pegar link" },
  { keys: "Ctrl + I", desc: "Abrir importador de playlist" },
  { keys: "Ctrl + ,", desc: "Abrir Ajustes" },
  { keys: "Ctrl + →", desc: "Canción siguiente" },
  { keys: "Ctrl + ←", desc: "Canción anterior" },
  { keys: "M", desc: "Silenciar / Activar sonido" },
  { keys: "L", desc: "Me gusta a la canción actual" },
];

function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <p className="text-[13.5px] font-medium text-zinc-100">{label}</p>
        {description && (
          <p className="mt-0.5 text-[12px] text-zinc-400">{description}</p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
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
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl bg-[#13141a] p-5 ring-1 ring-white/[0.06]">
      <h3 className="text-[15px] font-bold text-white">{title}</h3>
      {subtitle && (
        <p className="mt-0.5 text-[12.5px] text-zinc-400">{subtitle}</p>
      )}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function SettingsView() {
  const settingsTab = usePlayerStore((state) => state.settingsTab);
  const openSettings = usePlayerStore((state) => state.openSettings);
  const settings = usePlayerStore((state) => state.settings);
  const updateSettings = usePlayerStore((state) => state.updateSettings);
  const resetSettings = usePlayerStore((state) => state.resetSettings);
  const clearHistory = usePlayerStore((state) => state.clearHistory);
  const loadHomeFeed = usePlayerStore((state) => state.loadHomeFeed);

  const appInfo = usePlayerStore((state) => state.appInfo);
  const playlistsCount = usePlayerStore((state) => state.playlists.length);
  const likesCount = usePlayerStore((state) => state.likedTracks.length);
  const historyCount = usePlayerStore((state) => state.history.length);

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

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 pb-10">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-white">
          Ajustes
        </h1>
        <p className="mt-1 text-[13px] text-zinc-400">
          Configura el sonido, la apariencia, los atajos y los datos locales de la app.
        </p>
      </div>

      <div className="flex flex-col gap-6 md:flex-row">
        {/* Rail izquierdo de secciones */}
        <nav className="app-chrome flex md:w-52 shrink-0 flex-row md:flex-col gap-1 overflow-x-auto pb-1 md:pb-0">
          {TABS.map(({ id, label, icon: Icon }) => {
            const active = settingsTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => openSettings(id)}
                className={`relative flex shrink-0 items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-[13px] font-medium transition-all duration-200 ${
                  active
                    ? "nav-active-pill text-white"
                    : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100"
                }`}
              >
                {active && (
                  <span className="bg-accent hidden md:block absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full" />
                )}
                <Icon className={`h-4 w-4 ${active ? "text-accent-soft" : ""}`} />
                <span>{label}</span>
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
                title="Calidad de streaming"
                subtitle="Elige el balance entre fidelidad y consumo de ancho de banda."
              >
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-black/25 p-1 ring-1 ring-white/[0.06]">
                  {(
                    [
                      { id: "high", label: "Alta (160k)" },
                      { id: "standard", label: "Estándar (96k)" },
                      { id: "auto", label: "Automática" },
                    ] as { id: AudioQuality; label: string }[]
                  ).map((opt) => {
                    const active = settings.audioQuality === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateSettings({ audioQuality: opt.id })}
                        className={`rounded-lg py-2 text-[12.5px] font-semibold transition-all ${
                          active
                            ? "bg-accent text-white shadow"
                            : "text-zinc-400 hover:bg-white/[0.05] hover:text-white"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2.5 text-[11.5px] text-zinc-500">
                  La calidad se aplica a la siguiente canción que empiece a reproducirse.
                </p>
              </SettingCard>

              <SettingCard
                title="Ecualizador de 5 bandas"
                subtitle="Ajuste en tiempo real con Web Audio API sin sobrecargar la memoria."
              >
                <Toggle
                  checked={settings.eqEnabled}
                  onChange={(v) => updateSettings({ eqEnabled: v })}
                  label="Activar ecualizador"
                />

                <div
                  className={`mt-3 transition-opacity duration-200 ${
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
                          {preset.label}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => handlePresetClick("flat")}
                      className="ml-auto inline-flex items-center gap-1 text-[11.5px] text-zinc-400 hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Restablecer
                    </button>
                  </div>

                  <div className="flex flex-col gap-3">
                    {EQ_BAND_LABELS.map((bandLabel, idx) => {
                      const val = settings.eqBands[idx];
                      const pct = ((val + 12) / 24) * 100;
                      return (
                        <div key={bandLabel} className="flex items-center gap-3">
                          <span className="w-14 text-[12px] font-medium tabular-nums text-zinc-400">
                            {bandLabel}
                          </span>
                          <input
                            type="range"
                            min={-12}
                            max={12}
                            step={0.5}
                            value={val}
                            onChange={(e) =>
                              handleBandChange(idx, Number(e.target.value))
                            }
                            className="sc-slider flex-1"
                            style={
                              {
                                "--fill-pct": `${pct}%`,
                              } as React.CSSProperties
                            }
                          />
                          <span className="w-12 text-right text-[12px] tabular-nums text-zinc-200">
                            {val > 0 ? `+${val}` : val} dB
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </SettingCard>

              <SettingCard title="Reproducción y rendimiento">
                <div className="divide-y divide-white/[0.06]">
                  <Toggle
                    checked={settings.normalizeVolume}
                    onChange={(v) => updateSettings({ normalizeVolume: v })}
                    label="Normalización de volumen"
                    description="Compresión suave para igualar canciones muy altas o muy bajas."
                  />
                  <Toggle
                    checked={settings.lowRamBuffer}
                    onChange={(v) => updateSettings({ lowRamBuffer: v })}
                    label="Modo ahorro de RAM (buffer 15s)"
                    description="Reduce el buffer de audio HLS de 30s a 15s para consumir menos memoria."
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
                    <div>
                      <p className="text-[13.5px] font-medium text-zinc-100">
                        Velocidad de reproducción
                      </p>
                      <p className="text-[12px] text-zinc-400">
                        Ideal para sets largos, remixes o podcasts.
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
          {settingsTab === "appearance" && (
            <>
              <SettingCard
                title="Color de acento"
                subtitle="Personaliza el color principal de botones, barras y elementos activos."
              >
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {ACCENT_SWATCHES.map((swatch) => {
                    const active = settings.accentTheme === swatch.id;
                    return (
                      <button
                        key={swatch.id}
                        type="button"
                        onClick={() => updateSettings({ accentTheme: swatch.id })}
                        className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-left ring-1 transition-all duration-200 ${
                          active
                            ? "bg-white/[0.08] ring-white/30"
                            : "bg-white/[0.02] ring-white/[0.06] hover:bg-white/[0.05]"
                        }`}
                      >
                        <span
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full shadow-inner"
                          style={{ backgroundColor: swatch.color }}
                        >
                          {active && <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />}
                        </span>
                        <span className="text-[13px] font-medium text-zinc-100">
                          {swatch.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </SettingCard>

              <SettingCard title="Interfaz y animaciones">
                <div className="divide-y divide-white/[0.06]">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
                    <div>
                      <p className="text-[13.5px] font-medium text-zinc-100">
                        Densidad de listas
                      </p>
                      <p className="text-[12px] text-zinc-400">
                        Muestra más canciones en pantalla con el modo compacto.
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
                          {d === "comfortable" ? "Cómoda" : "Compacta"}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <p className="text-[13.5px] font-medium text-zinc-100">
                        Animaciones
                      </p>
                      <p className="text-[12px] text-zinc-400">
                        Transiciones GPU fluidas al navegar o abrir paneles.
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
                          {m === "smooth" ? "Fluidas" : "Reducidas"}
                        </button>
                      ))}
                    </div>
                  </div>

                  <Toggle
                    checked={settings.ambientGlow}
                    onChange={(v) => updateSettings({ ambientGlow: v })}
                    label="Brillo ambiental dinámico"
                    description="Tinte suave con la portada de la playlist y el reproductor inferior."
                  />
                  <Toggle
                    checked={settings.showHeroBanner}
                    onChange={(v) => updateSettings({ showHeroBanner: v })}
                    label="Mostrar banner de bienvenida"
                    description="Ocultarlo deja más espacio para las playlists en Inicio."
                  />
                  <Toggle
                    checked={settings.openQueueOnStart}
                    onChange={(v) => updateSettings({ openQueueOnStart: v })}
                    label="Abrir panel de Cola al iniciar"
                    description="Controla si el panel derecho aparece abierto al lanzar la app."
                  />
                </div>
              </SettingCard>
            </>
          )}

          {/* APLICACIÓN */}
          {settingsTab === "app" && (
            <>
              <SettingCard
                title="Atajos de teclado"
                subtitle="Controla la reproducción rápidamente desde cualquier vista."
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {SHORTCUTS.map((s) => (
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

              <SettingCard
                title="Datos locales y mantenimiento"
                subtitle="Todo se guarda localmente en tu dispositivo con huella mínima."
              >
                <div className="mb-4 grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
                    <p className="text-xl font-bold text-white">{playlistsCount}</p>
                    <p className="text-[11px] text-zinc-400">Playlists</p>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
                    <p className="text-xl font-bold text-white">{likesCount}</p>
                    <p className="text-[11px] text-zinc-400">Me gusta</p>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/[0.05]">
                    <p className="text-xl font-bold text-white">{historyCount}</p>
                    <p className="text-[11px] text-zinc-400">Historial</p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={() => void loadHomeFeed(true)}
                    className="inline-flex items-center gap-2 rounded-full bg-white/[0.07] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.13]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Recargar Inicio
                  </button>
                  <button
                    type="button"
                    onClick={clearHistory}
                    className="inline-flex items-center gap-2 rounded-full bg-white/[0.07] px-4 py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.13]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Limpiar historial
                  </button>
                  <button
                    type="button"
                    onClick={resetSettings}
                    className="inline-flex items-center gap-2 rounded-full bg-white/[0.05] px-4 py-2 text-[12.5px] font-medium text-zinc-300 transition hover:bg-red-500/15 hover:text-red-300"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restablecer ajustes
                  </button>
                </div>
              </SettingCard>
            </>
          )}

          {/* ACERCA DE */}
          {settingsTab === "about" && (
            <SettingCard title="BodoSoundcloud">
              <div className="flex flex-col gap-3 text-[13px] text-zinc-300">
                <div className="flex justify-between border-b border-white/[0.06] pb-2">
                  <span className="text-zinc-400">Versión</span>
                  <span className="font-semibold text-white">
                    v{appInfo?.version ?? "0.1.0"}
                  </span>
                </div>
                <div className="flex justify-between border-b border-white/[0.06] pb-2">
                  <span className="text-zinc-400">Sistema</span>
                  <span className="font-semibold capitalize text-white">
                    {appInfo?.os ?? "Windows"}
                  </span>
                </div>
                <div className="flex justify-between border-b border-white/[0.06] pb-2">
                  <span className="text-zinc-400">Arquitectura</span>
                  <span className="font-semibold text-white">
                    Tauri v2 · Rust · React 19 · HLS.js
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Soporte móvil</span>
                  <span className="text-accent-soft font-semibold">
                    Preparado para Android (Tauri Mobile)
                  </span>
                </div>

                <p className="mt-2 inline-flex items-center gap-1.5 text-[12px] text-zinc-500">
                  <Heart className="text-accent h-3.5 w-3.5 fill-current" />
                  Diseñado para consumir mínima RAM y ofrecer máxima fluidez.
                </p>
              </div>
            </SettingCard>
          )}
        </div>
      </div>
    </div>
  );
}
