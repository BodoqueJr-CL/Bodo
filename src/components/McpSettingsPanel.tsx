import {
  Bot,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Power,
  RefreshCw,
  Terminal,
  Wrench,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/useI18n";
import { usePlayerStore } from "../stores/usePlayerStore";

const MCP_TOOLS = [
  "bodo_get_state",
  "bodo_play_pause",
  "bodo_next",
  "bodo_previous",
  "bodo_seek",
  "bodo_set_volume",
  "bodo_set_modes",
  "bodo_search",
  "bodo_play_query",
  "bodo_list_playlists",
  "bodo_play_playlist",
  "bodo_get_queue",
  "bodo_add_to_queue",
  "bodo_toggle_like",
  "bodo_get_lyrics",
  "bodo_import_url",
  "bodo_set_theme",
];

function MiniToggle({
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
        <p className="text-[13px] font-medium text-zinc-100">{label}</p>
        {description && (
          <p className="mt-0.5 text-[11.5px] text-zinc-400">{description}</p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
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

export function McpSettingsPanel() {
  const { t } = useI18n();
  const mcpConfig = usePlayerStore((s) => s.mcpConfig);
  const mcpServerInfo = usePlayerStore((s) => s.mcpServerInfo);
  const isMcpBusy = usePlayerStore((s) => s.isMcpBusy);
  const mcpError = usePlayerStore((s) => s.mcpError);
  const updateMcpConfig = usePlayerStore((s) => s.updateMcpConfig);
  const startMcp = usePlayerStore((s) => s.startMcp);
  const stopMcp = usePlayerStore((s) => s.stopMcp);
  const refreshMcpStatus = usePlayerStore((s) => s.refreshMcpStatus);
  const regenerateMcpToken = usePlayerStore((s) => s.regenerateMcpToken);

  const [portDraft, setPortDraft] = useState(String(mcpConfig.port));
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    setPortDraft(String(mcpConfig.port));
  }, [mcpConfig.port]);

  useEffect(() => {
    void refreshMcpStatus();
  }, [refreshMcpStatus]);

  const activePort = mcpServerInfo?.running ? mcpServerInfo.port : mcpConfig.port;
  const endpointUrl = `http://127.0.0.1:${activePort}/mcp`;
  const hasAuth = mcpConfig.requireAuth && Boolean(mcpConfig.token);

  const claudeCmd = hasAuth
    ? `claude mcp add bodo --transport http ${endpointUrl} --header "Authorization: Bearer ${mcpConfig.token}"`
    : `claude mcp add bodo --transport http ${endpointUrl}`;

  const codexCmd = hasAuth
    ? `codex mcp add bodo --url ${endpointUrl}`
    : `codex mcp add bodo --url ${endpointUrl}`;

  const jsonSnippet = JSON.stringify(
    {
      mcpServers: {
        bodo: hasAuth
          ? {
              url: endpointUrl,
              headers: {
                Authorization: `Bearer ${mcpConfig.token}`,
              },
            }
          : {
              url: endpointUrl,
            },
      },
    },
    null,
    2,
  );

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleApplyAndRestart = () => {
    const parsed = Number(portDraft);
    const cleanPort =
      Number.isFinite(parsed) && parsed >= 1024 && parsed <= 65535
        ? Math.floor(parsed)
        : 47825;
    setPortDraft(String(cleanPort));
    updateMcpConfig({ port: cleanPort });
    void startMcp({ port: cleanPort });
  };

  const isRunning = Boolean(mcpServerInfo?.running);

  return (
    <div className="flex flex-col gap-4">
      {/* Estado y encendido */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="accent-soft-bg text-accent-soft flex h-11 w-11 shrink-0 items-center justify-center rounded-xl">
              <Bot className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[15px] font-bold text-white">
                  {t("mcp.title")}
                </h3>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ring-1 ${
                    isRunning
                      ? "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30"
                      : "bg-white/[0.06] text-zinc-400 ring-white/[0.08]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isRunning ? "animate-pulse bg-emerald-400" : "bg-zinc-500"
                    }`}
                  />
                  {isRunning
                    ? t("mcp.statusActive", { port: activePort })
                    : t("mcp.statusInactive")}
                </span>
              </div>
              <p className="mt-0.5 text-[12px] text-zinc-400">
                {t("mcp.subtitle")}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isMcpBusy}
            onClick={() => (isRunning ? void stopMcp() : void startMcp())}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-bold transition active:scale-95 disabled:opacity-50 ${
              isRunning
                ? "bg-red-500/15 text-red-200 ring-1 ring-red-500/30 hover:bg-red-500/25"
                : "bg-accent accent-shadow text-white"
            }`}
          >
            {isMcpBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Power className="h-3.5 w-3.5" />
            )}
            {isRunning ? t("mcp.stop") : t("mcp.start")}
          </button>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center gap-2 text-[11.5px] text-zinc-300">
          <span className="rounded-full bg-white/[0.05] px-2.5 py-1 font-mono ring-1 ring-white/[0.07]">
            {endpointUrl}
          </span>
          {mcpServerInfo && (
            <span className="rounded-full bg-white/[0.05] px-2.5 py-1 ring-1 ring-white/[0.07]">
              {t("mcp.requests", { count: mcpServerInfo.requestCount })}
            </span>
          )}
          {mcpServerInfo?.lastClient && (
            <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-emerald-200 ring-1 ring-emerald-500/25">
              {t("mcp.lastClient", { name: mcpServerInfo.lastClient })}
            </span>
          )}
        </div>

        {mcpError && (
          <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-[12px] text-red-200">
            {mcpError}
          </div>
        )}
      </section>

      {/* Configuración */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <h3 className="text-[15px] font-bold text-white">
          {t("mcp.configTitle")}
        </h3>

        <div className="mt-2 divide-y divide-white/[0.06]">
          <MiniToggle
            checked={mcpConfig.autoStart}
            onChange={(v) => updateMcpConfig({ autoStart: v })}
            label={t("mcp.autoStartLabel")}
            description={t("mcp.autoStartDesc")}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="text-[13px] font-medium text-zinc-100">
                {t("mcp.portLabel")}
              </p>
              <p className="text-[11.5px] text-zinc-400">Default: 47825</p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1024}
                max={65535}
                value={portDraft}
                onChange={(e) => setPortDraft(e.target.value)}
                className="bodo-input h-9 w-28 rounded-xl px-3 font-mono text-[12.5px] text-white ring-1 ring-white/10 outline-none focus:ring-[var(--sc-accent)]/60"
              />
              {isRunning && (
                <button
                  type="button"
                  disabled={isMcpBusy}
                  onClick={handleApplyAndRestart}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white/[0.08] px-3.5 text-[12px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95 disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t("mcp.restart")}
                </button>
              )}
            </div>
          </div>

          <div>
            <MiniToggle
              checked={mcpConfig.requireAuth}
              onChange={(v) => {
                updateMcpConfig({ requireAuth: v });
                if (v && !mcpConfig.token) {
                  void regenerateMcpToken();
                } else if (isRunning) {
                  void startMcp({ requireAuth: v });
                }
              }}
              label={t("mcp.authLabel")}
              description={t("mcp.authDesc")}
            />

            {mcpConfig.requireAuth && (
              <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl bg-black/25 p-2.5 ring-1 ring-white/[0.06]">
                <KeyRound className="h-4 w-4 shrink-0 text-amber-300" />
                <span className="sr-only">{t("mcp.tokenLabel")}</span>
                <code className="min-w-0 flex-1 truncate font-mono text-[12px] text-zinc-200">
                  {mcpConfig.token || "..."}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText("token", mcpConfig.token)}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 py-1 text-[11px] font-semibold text-zinc-100 hover:bg-white/[0.15]"
                >
                  {copiedId === "token" ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedId === "token" ? t("mcp.copied") : t("mcp.copy")}
                </button>
                <button
                  type="button"
                  onClick={() => void regenerateMcpToken()}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/[0.08] px-2.5 py-1 text-[11px] font-semibold text-zinc-100 hover:bg-white/[0.15]"
                >
                  <RefreshCw className="h-3 w-3" />
                  {t("mcp.regenerate")}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Snippets de conexión */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <h3 className="flex items-center gap-2 text-[15px] font-bold text-white">
          <Terminal className="text-accent-soft h-4 w-4" />
          {t("mcp.connectTitle")}
        </h3>
        <p className="mt-0.5 text-[12px] text-zinc-400">
          {t("mcp.connectSubtitle")}
        </p>

        <div className="mt-4 flex flex-col gap-3">
          {[
            { id: "claude", label: "Claude Code", code: claudeCmd },
            { id: "codex", label: "Codex CLI", code: codexCmd },
            { id: "json", label: "JSON (Cursor / Antigravity / mcp.json)", code: jsonSnippet },
          ].map((item) => (
            <div key={item.id} className="overflow-hidden rounded-xl bg-black/35 ring-1 ring-white/[0.07]">
              <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5">
                <span className="text-[11px] font-semibold text-zinc-300">
                  {item.label}
                </span>
                <button
                  type="button"
                  onClick={() => void copyText(item.id, item.code)}
                  className="inline-flex items-center gap-1 rounded-md bg-white/[0.07] px-2 py-0.5 text-[10.5px] font-semibold text-zinc-200 transition hover:bg-white/[0.14]"
                >
                  {copiedId === item.id ? (
                    <Check className="h-3 w-3 text-emerald-400" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedId === item.id ? t("mcp.copied") : t("mcp.copy")}
                </button>
              </div>
              <pre className="overflow-x-auto p-3 font-mono text-[11.5px] leading-relaxed text-zinc-200">
                <code>{item.code}</code>
              </pre>
            </div>
          ))}
        </div>
      </section>

      {/* Lista de herramientas */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <h3 className="flex items-center gap-2 text-[14.5px] font-bold text-white">
          <Wrench className="text-accent-soft h-4 w-4" />
          {t("mcp.toolsTitle", { count: MCP_TOOLS.length })}
        </h3>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {MCP_TOOLS.map((name) => (
            <code
              key={name}
              className="rounded-lg bg-white/[0.05] px-2.5 py-1 font-mono text-[11px] text-zinc-200 ring-1 ring-white/[0.07]"
            >
              {name}
            </code>
          ))}
        </div>
      </section>
    </div>
  );
}
