import {
  Download,
  ExternalLink,
  Loader2,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect } from "react";
import appLogo from "../assets/app-logo.png";
import { useI18n } from "../i18n/useI18n";
import {
  formatUpdateBytes,
  openExternalReleaseUrl,
} from "../services/updater";
import { usePlayerStore } from "../stores/usePlayerStore";

export function UpdateModal() {
  const { t, localeTag } = useI18n();
  const autoInstallUpdates = usePlayerStore((s) => s.settings.autoInstallUpdates);
  const isOpen = usePlayerStore((s) => s.isUpdateModalOpen);
  const info = usePlayerStore((s) => s.updateInfo);
  const progress = usePlayerStore((s) => s.updateProgress);
  const error = usePlayerStore((s) => s.updateError);
  const isInstalling = usePlayerStore((s) => s.isInstallingUpdate);
  const needsAndroidPermission = usePlayerStore(
    (s) => s.updateNeedsAndroidPermission,
  );
  const closeUpdateModal = usePlayerStore((s) => s.closeUpdateModal);
  const skipUpdateVersion = usePlayerStore((s) => s.skipUpdateVersion);
  const installAvailableUpdate = usePlayerStore(
    (s) => s.installAvailableUpdate,
  );
  const retryAndroidApkInstall = usePlayerStore(
    (s) => s.retryAndroidApkInstall,
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isInstalling) {
        closeUpdateModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isInstalling, closeUpdateModal]);

  if (!isOpen || !info || !info.hasUpdate) return null;

  const formattedDate = info.publishedAt
    ? new Date(info.publishedAt).toLocaleDateString(localeTag, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  const progressStageLabel = progress
    ? progress.stage === "verifying"
      ? t("update.stageVerifying")
      : progress.stage === "installing"
        ? t("update.stageInstalling")
        : progress.stage === "ready"
          ? t("update.stageReady")
          : t("update.stageDownloading")
    : "";

  const notesLines = info.releaseNotes
    ? info.releaseNotes
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
    : [];

  return (
    <div
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm"
      onClick={() => {
        if (!isInstalling) closeUpdateModal();
      }}
    >
      <div
        className="bodo-modal animate-modal-pop flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-white/[0.12] p-5 sm:p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={appLogo}
              alt="Bodo"
              className="h-12 w-12 shrink-0 object-contain"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Sparkles className="text-accent-soft h-3.5 w-3.5 shrink-0" />
                <span className="text-accent-soft text-[11px] font-bold tracking-wider uppercase">
                  {isInstalling && autoInstallUpdates
                    ? t("update.autoUpdating")
                    : t("update.available")}
                </span>
              </div>
              <h2 className="mt-0.5 truncate text-[17px] font-extrabold text-white">
                Bodo v{info.latestVersion}
              </h2>
              <p className="mt-0.5 text-[11.5px] text-zinc-400">
                {t("update.currentVersion", { version: info.currentVersion })}
                {formattedDate ? ` · ${formattedDate}` : ""}
                {info.assetSize > 0
                  ? ` · ${formatUpdateBytes(info.assetSize)}`
                  : ""}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isInstalling}
            onClick={closeUpdateModal}
            aria-label={t("common.close")}
            className="rounded-full p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Novedades */}
        {notesLines.length > 0 && (
          <div className="mt-4 max-h-48 overflow-y-auto rounded-xl bg-black/30 p-3.5 ring-1 ring-white/[0.07]">
            <p className="mb-1.5 text-[11px] font-bold tracking-wider text-zinc-400 uppercase">
              {t("update.whatsNew")}
            </p>
            <div className="flex flex-col gap-1 text-[12.5px] leading-relaxed text-zinc-200">
              {notesLines.map((line, idx) => (
                <p
                  key={idx}
                  className={
                    line.startsWith("#")
                      ? "mt-1 font-bold text-white"
                      : "text-zinc-200/95"
                  }
                >
                  {line.replace(/^#{1,3}\s*/, "")}
                </p>
              ))}
            </div>
          </div>
        )}

        {/* Progreso de descarga */}
        {isInstalling && progress && (
          <div className="mt-4 rounded-xl bg-white/[0.04] p-3.5 ring-1 ring-white/[0.08]">
            <div className="flex items-center justify-between gap-2 text-[12px]">
              <span className="inline-flex items-center gap-2 font-medium text-white">
                <Loader2 className="text-accent h-3.5 w-3.5 animate-spin" />
                {progressStageLabel}
              </span>
              <span className="text-accent-soft font-mono font-bold tabular-nums">
                {progress.percent}%
              </span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/[0.1]">
              <div
                className="bg-accent h-full rounded-full transition-all duration-150"
                style={{ width: `${Math.max(3, progress.percent)}%` }}
              />
            </div>
            {progress.totalBytes > 0 && (
              <p className="mt-1.5 text-right text-[11px] tabular-nums text-zinc-400">
                {formatUpdateBytes(progress.downloadedBytes)} /{" "}
                {formatUpdateBytes(progress.totalBytes)}
              </p>
            )}
          </div>
        )}

        {/* Aviso de permiso de instalación Android */}
        {needsAndroidPermission && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] text-amber-100">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <span>{t("update.androidPermission")}</span>
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[12px] text-red-200">
            {error}
          </div>
        )}

        {/* Acciones */}
        <div className="mt-5 flex flex-col gap-2">
          {needsAndroidPermission ? (
            <button
              type="button"
              onClick={retryAndroidApkInstall}
              className="bg-accent accent-shadow inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-bold text-white transition active:scale-[0.98]"
            >
              <Download className="h-4 w-4" />
              {t("update.installApk")}
            </button>
          ) : (
            <button
              type="button"
              disabled={isInstalling || !info.assetUrl}
              onClick={() => void installAvailableUpdate()}
              className="bg-accent accent-shadow inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-bold text-white transition active:scale-[0.98] disabled:opacity-55"
            >
              {isInstalling ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {isInstalling ? t("update.updating") : t("update.updateNow")}
            </button>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isInstalling}
              onClick={closeUpdateModal}
              className="rounded-full bg-white/[0.08] py-2 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.15] disabled:opacity-40"
            >
              {t("common.later")}
            </button>
            <button
              type="button"
              disabled={isInstalling}
              onClick={() => skipUpdateVersion(info.latestVersion)}
              className="rounded-full bg-white/[0.04] py-2 text-[12.5px] font-medium text-zinc-400 transition hover:bg-white/[0.1] hover:text-zinc-200 disabled:opacity-40"
            >
              {t("update.skipVersion")}
            </button>
          </div>

          <button
            type="button"
            onClick={() => void openExternalReleaseUrl(info.releaseUrl)}
            className="mt-1 inline-flex items-center justify-center gap-1.5 text-[11.5px] font-medium text-zinc-400 transition hover:text-white"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t("update.viewRelease")}
          </button>
        </div>
      </div>
    </div>
  );
}
