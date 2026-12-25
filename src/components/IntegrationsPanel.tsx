import { Gamepad2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/useI18n";
import {
  getIntegrationsStatus,
  updateDiscordRpcConfig,
} from "../services/integrations";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { IntegrationsStatus } from "../types/music";

export function IntegrationsPanel() {
  const { t } = useI18n();
  const showToast = usePlayerStore((s) => s.showToast);

  const [status, setStatus] = useState<IntegrationsStatus | null>(null);
  const [savingDiscord, setSavingDiscord] = useState(false);

  useEffect(() => {
    void getIntegrationsStatus().then(setStatus).catch(() => {});
    const id = window.setInterval(() => {
      void getIntegrationsStatus().then(setStatus).catch(() => {});
    }, 4000);
    return () => window.clearInterval(id);
  }, []);

  const handleToggleDiscord = async (enabled: boolean) => {
    setSavingDiscord(true);
    try {
      const next = await updateDiscordRpcConfig(enabled);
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

  const badge = (() => {
    switch (status?.discordState) {
      case "connected":
        return {
          text: t("integrations.statusConnected"),
          cls: "bg-emerald-500/15 text-emerald-300",
        };
      case "waiting_discord":
        return {
          text: t("integrations.statusWaitingDiscord"),
          cls: "bg-amber-500/15 text-amber-200",
        };
      default:
        return {
          text: t("integrations.statusOff"),
          cls: "bg-white/[0.08] text-zinc-400",
        };
    }
  })();

  return (
    <div className="flex flex-col gap-5">
      <section className="bodo-surface-card rounded-2xl p-5 ring-1 ring-white/[0.07]">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Gamepad2 className="h-4.5 w-4.5 text-[#5865F2]" />
              <h3 className="text-[15px] font-bold text-white">
                {t("integrations.discordTitle")}
              </h3>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}
              >
                {badge.text}
              </span>
            </div>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-zinc-400">
              {t("integrations.discordSubtitle")}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(status?.discordEnabled)}
            disabled={savingDiscord}
            onClick={() => void handleToggleDiscord(!status?.discordEnabled)}
            className={`relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 disabled:opacity-50 ${
              status?.discordEnabled ? "bg-accent" : "bg-white/[0.14]"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${
                status?.discordEnabled ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </section>
    </div>
  );
}
