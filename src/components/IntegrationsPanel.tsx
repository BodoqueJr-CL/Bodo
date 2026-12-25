import { openUrl } from "@tauri-apps/plugin-opener";
import {
  CheckCircle2,
  ExternalLink,
  Gamepad2,
  Loader2,
  LogOut,
  Radio,
  RefreshCw,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/useI18n";
import {
  configureListenBrainz,
  disconnectLastFm,
  disconnectListenBrainz,
  flushScrobbleQueue,
  getIntegrationsStatus,
  lastFmCompleteAuth,
  lastFmStartAuth,
  updateDiscordRpcConfig,
} from "../services/integrations";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { IntegrationsStatus } from "../types/music";

function ToggleSwitch({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50 ${
        checked ? "bg-accent" : "bg-white/[0.14]"
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}

export function IntegrationsPanel() {
  const { t } = useI18n();
  const appInfo = usePlayerStore((s) => s.appInfo);
  const showToast = usePlayerStore((s) => s.showToast);
  const isAndroid = appInfo?.os?.toLowerCase() === "android";

  const [status, setStatus] = useState<IntegrationsStatus | null>(null);
  const [discordIdInput, setDiscordIdInput] = useState("");
  const [savingDiscord, setSavingDiscord] = useState(false);

  const [lbTokenInput, setLbTokenInput] = useState("");
  const [savingLb, setSavingLb] = useState(false);

  const [lfmKeyInput, setLfmKeyInput] = useState("");
  const [lfmSecretInput, setLfmSecretInput] = useState("");
  const [pendingLfmToken, setPendingLfmToken] = useState<string | null>(null);
  const [savingLfm, setSavingLfm] = useState(false);
  const [flushing, setFlushing] = useState(false);

  const refresh = async () => {
    try {
      const next = await getIntegrationsStatus();
      setStatus(next);
      setDiscordIdInput(next.discordClientId || "");
      setLfmKeyInput(next.lastfmApiKey || "");
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => {
      void getIntegrationsStatus().then(setStatus).catch(() => {});
    }, 5000);
    return () => window.clearInterval(id);
  }, []);

  const handleSaveDiscord = async (enabled: boolean, clientId = discordIdInput) => {
    setSavingDiscord(true);
    try {
      const next = await updateDiscordRpcConfig(enabled, clientId);
      setStatus(next);
      showToast(
        enabled ? t("integrations.discordSaved") : t("integrations.discordDisabled"),
        "success",
      );
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setSavingDiscord(false);
    }
  };

  const handleSaveLb = async () => {
    setSavingLb(true);
    try {
      const next = await configureListenBrainz(true, lbTokenInput);
      setStatus(next);
      setLbTokenInput("");
      showToast(t("integrations.lbConnected"), "success");
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setSavingLb(false);
    }
  };

  const handleToggleLb = async (enabled: boolean) => {
    setSavingLb(true);
    try {
      const next = await configureListenBrainz(enabled, "");
      setStatus(next);
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setSavingLb(false);
    }
  };

  const handleDisconnectLb = async () => {
    setSavingLb(true);
    try {
      const next = await disconnectListenBrainz();
      setStatus(next);
      showToast(t("integrations.disconnected"), "info");
    } finally {
      setSavingLb(false);
    }
  };

  const handleStartLfm = async () => {
    setSavingLfm(true);
    try {
      const res = await lastFmStartAuth(lfmKeyInput, lfmSecretInput);
      setPendingLfmToken(res.token);
      await openUrl(res.authUrl);
      showToast(t("integrations.lfmApproveHint"), "info");
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setSavingLfm(false);
    }
  };

  const handleCompleteLfm = async () => {
    if (!pendingLfmToken) return;
    setSavingLfm(true);
    try {
      const next = await lastFmCompleteAuth(pendingLfmToken);
      setStatus(next);
      setPendingLfmToken(null);
      setLfmSecretInput("");
      showToast(t("integrations.lfmConnected"), "success");
    } catch (e) {
      showToast(String(e), "error");
    } finally {
      setSavingLfm(false);
    }
  };

  const handleDisconnectLfm = async () => {
    setSavingLfm(true);
    try {
      const next = await disconnectLastFm();
      setStatus(next);
      setPendingLfmToken(null);
      showToast(t("integrations.disconnected"), "info");
    } finally {
      setSavingLfm(false);
    }
  };

  const handleFlushQueue = async () => {
    setFlushing(true);
    try {
      const left = await flushScrobbleQueue();
      setStatus((prev) => (prev ? { ...prev, pendingScrobbles: left } : prev));
      showToast(
        left === 0
          ? t("integrations.queueFlushed")
          : t("integrations.queueRemaining", { count: left }),
        left === 0 ? "success" : "info",
      );
    } finally {
      setFlushing(false);
    }
  };

  const discordStateLabel = (() => {
    switch (status?.discordState) {
      case "connected":
        return { text: t("integrations.statusConnected"), cls: "bg-emerald-500/15 text-emerald-300" };
      case "waiting_discord":
        return { text: t("integrations.statusWaitingDiscord"), cls: "bg-amber-500/15 text-amber-200" };
      case "missing_client_id":
        return { text: t("integrations.statusMissingId"), cls: "bg-amber-500/15 text-amber-200" };
      default:
        return { text: t("integrations.statusOff"), cls: "bg-white/[0.08] text-zinc-400" };
    }
  })();

  return (
    <div className="flex flex-col gap-5">
      {/* Discord Rich Presence (solo escritorio) */}
      {!isAndroid && (
        <section className="bodo-surface-card rounded-2xl p-5 ring-1 ring-white/[0.07]">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Gamepad2 className="h-4.5 w-4.5 text-[#5865F2]" />
                <h3 className="text-[15px] font-bold text-white">
                  {t("integrations.discordTitle")}
                </h3>
                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${discordStateLabel.cls}`}>
                  {discordStateLabel.text}
                </span>
              </div>
              <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-400">
                {t("integrations.discordSubtitle")}
              </p>
            </div>
            <ToggleSwitch
              checked={Boolean(status?.discordEnabled)}
              disabled={savingDiscord}
              onChange={(next) => void handleSaveDiscord(next)}
            />
          </div>

          <div className="mt-4 flex flex-col gap-2.5 border-t border-white/[0.06] pt-4">
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={discordIdInput}
                onChange={(e) => setDiscordIdInput(e.target.value)}
                placeholder={t("integrations.discordClientIdPlaceholder")}
                className="bodo-input h-10 flex-1 rounded-xl px-3.5 text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/10 outline-none focus:ring-[#5865F2]/70"
              />
              <button
                type="button"
                disabled={savingDiscord}
                onClick={() => void handleSaveDiscord(Boolean(status?.discordEnabled), discordIdInput)}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#5865F2] px-4 text-[12.5px] font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
              >
                {savingDiscord && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {t("common.save")}
              </button>
            </div>
            <button
              type="button"
              onClick={() => void openUrl("https://discord.com/developers/applications")}
              className="inline-flex w-fit items-center gap-1.5 text-[11.5px] font-medium text-zinc-400 transition hover:text-white"
            >
              <ExternalLink className="h-3 w-3" />
              {t("integrations.discordHelpLink")}
            </button>
          </div>
        </section>
      )}

      {/* ListenBrainz */}
      <section className="bodo-surface-card rounded-2xl p-5 ring-1 ring-white/[0.07]">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Radio className="h-4.5 w-4.5 text-amber-400" />
              <h3 className="text-[15px] font-bold text-white">ListenBrainz</h3>
              {status?.listenbrainzConnected && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  {status.listenbrainzUsername}
                </span>
              )}
            </div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-400">
              {t("integrations.lbSubtitle")}
            </p>
          </div>
          {status?.listenbrainzConnected && (
            <ToggleSwitch
              checked={status.listenbrainzEnabled}
              disabled={savingLb}
              onChange={(next) => void handleToggleLb(next)}
            />
          )}
        </div>

        <div className="mt-4 flex flex-col gap-2.5 border-t border-white/[0.06] pt-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              value={lbTokenInput}
              onChange={(e) => setLbTokenInput(e.target.value)}
              placeholder={
                status?.listenbrainzConnected
                  ? t("integrations.lbReplaceToken")
                  : t("integrations.lbTokenPlaceholder")
              }
              className="bodo-input h-10 flex-1 rounded-xl px-3.5 text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/10 outline-none focus:ring-amber-400/60"
            />
            <button
              type="button"
              disabled={savingLb || !lbTokenInput.trim()}
              onClick={() => void handleSaveLb()}
              className="bg-accent inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-[12.5px] font-bold text-white transition disabled:opacity-50"
            >
              {savingLb && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t("integrations.connect")}
            </button>
            {status?.listenbrainzConnected && (
              <button
                type="button"
                disabled={savingLb}
                onClick={() => void handleDisconnectLb()}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-white/[0.07] px-3.5 text-[12.5px] font-medium text-zinc-300 transition hover:bg-red-500/20 hover:text-red-300"
              >
                <LogOut className="h-3.5 w-3.5" />
                {t("integrations.disconnect")}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => void openUrl("https://listenbrainz.org/settings/")}
            className="inline-flex w-fit items-center gap-1.5 text-[11.5px] font-medium text-zinc-400 transition hover:text-white"
          >
            <ExternalLink className="h-3 w-3" />
            {t("integrations.lbHelpLink")}
          </button>
        </div>
      </section>

      {/* Last.fm */}
      <section className="bodo-surface-card rounded-2xl p-5 ring-1 ring-white/[0.07]">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Radio className="h-4.5 w-4.5 text-red-400" />
              <h3 className="text-[15px] font-bold text-white">Last.fm</h3>
              {status?.lastfmConnected && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  {status.lastfmUsername}
                </span>
              )}
            </div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-zinc-400">
              {t("integrations.lfmSubtitle")}
            </p>
          </div>
          {status?.lastfmConnected && (
            <button
              type="button"
              disabled={savingLfm}
              onClick={() => void handleDisconnectLfm()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1.5 text-[12px] font-medium text-zinc-300 transition hover:bg-red-500/20 hover:text-red-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              {t("integrations.disconnect")}
            </button>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-2.5 border-t border-white/[0.06] pt-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={lfmKeyInput}
              onChange={(e) => setLfmKeyInput(e.target.value)}
              placeholder="Last.fm API Key"
              className="bodo-input h-10 rounded-xl px-3.5 text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/10 outline-none focus:ring-red-400/60"
            />
            <input
              type="password"
              value={lfmSecretInput}
              onChange={(e) => setLfmSecretInput(e.target.value)}
              placeholder={
                status?.lastfmHasSecret
                  ? t("integrations.lfmSecretSaved")
                  : "Last.fm Shared Secret"
              }
              className="bodo-input h-10 rounded-xl px-3.5 text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/10 outline-none focus:ring-red-400/60"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={savingLfm || !lfmKeyInput.trim() || (!lfmSecretInput.trim() && !status?.lastfmHasSecret)}
              onClick={() => void handleStartLfm()}
              className="bg-accent inline-flex h-10 items-center gap-2 rounded-xl px-4 text-[12.5px] font-bold text-white transition disabled:opacity-50"
            >
              {savingLfm && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t("integrations.lfmAuthorize")}
            </button>
            {pendingLfmToken && (
              <button
                type="button"
                disabled={savingLfm}
                onClick={() => void handleCompleteLfm()}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-[12.5px] font-bold text-white transition hover:bg-emerald-500 disabled:opacity-50"
              >
                {t("integrations.lfmConfirm")}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => void openUrl("https://www.last.fm/api/account/create")}
              className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-zinc-400 transition hover:text-white"
            >
              <ExternalLink className="h-3 w-3" />
              {t("integrations.lfmHelpLink")}
            </button>

            {(status?.pendingScrobbles ?? 0) > 0 && (
              <button
                type="button"
                disabled={flushing}
                onClick={() => void handleFlushQueue()}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1 text-[11.5px] font-semibold text-zinc-200 hover:bg-white/[0.14]"
              >
                <RefreshCw className={`h-3 w-3 ${flushing ? "animate-spin" : ""}`} />
                {t("integrations.flushQueue", { count: status?.pendingScrobbles ?? 0 })}
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
