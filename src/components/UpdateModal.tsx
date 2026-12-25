import {
  ArrowRight,
  Download,
  ExternalLink,
  Loader2,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo } from "react";
import appLogo from "../assets/app-logo.png";
import { useI18n } from "../i18n/useI18n";
import {
  formatUpdateBytes,
  openExternalReleaseUrl,
} from "../services/updater";
import { usePlayerStore } from "../stores/usePlayerStore";
import {
  parseInlineMarkdown,
  parseReleaseNotes,
} from "./updateNotesParser";

function InlineMarkdownText({ text }: { text: string }) {
  const tokens = parseInlineMarkdown(text);
  return (
    <>
      {tokens.map((tok, i) => {
        switch (tok.kind) {
          case "bold":
            return (
              <strong key={i} className="font-semibold text-white">
                {tok.value}
              </strong>
            );
          case "italic":
            return (
              <em key={i} className="italic text-zinc-100">
                {tok.value}
              </em>
            );
          case "code":
            return (
              <code
                key={i}
                className="rounded-md bg-white/[0.08] px-1.5 py-[1px] font-mono text-[11.5px] font-medium text-zinc-100 ring-1 ring-white/[0.07]"
              >
                {tok.value}
              </code>
            );
          case "link":
            return (
              <button
                key={i}
                type="button"
                onClick={() => void openExternalReleaseUrl(tok.url)}
                className="text-accent-soft underline decoration-white/30 underline-offset-2 transition hover:text-white"
              >
                {tok.label}
              </button>
            );
          default:
            return <span key={i}>{tok.value}</span>;
        }
      })}
    </>
  );
}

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

  const sections = useMemo(
    () => parseReleaseNotes(info?.releaseNotes),
    [info?.releaseNotes],
  );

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

  return (
    <div
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-5 backdrop-blur-sm"
      onClick={() => {
        if (!isInstalling) closeUpdateModal();
      }}
    >
      <div
        className="bodo-modal animate-modal-pop flex max-h-[88dvh] w-full sm:max-w-[540px] flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-white/[0.12] p-5 sm:p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className="flex shrink-0 items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-2xl bg-white/[0.06] ring-1 ring-white/[0.1]">
              <img
                src={appLogo}
                alt="Bodo"
                className="h-9 w-9 object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Sparkles className="text-accent-soft h-3.5 w-3.5 shrink-0" />
                <span className="text-accent-soft text-[10.5px] font-bold tracking-[0.12em] uppercase">
                  {isInstalling && autoInstallUpdates
                    ? t("update.autoUpdating")
                    : t("update.available")}
                </span>
              </div>
              <h2 className="mt-0.5 truncate text-[19px] font-extrabold tracking-tight text-white">
                Bodo v{info.latestVersion}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-zinc-400">
                <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.07] px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-200">
                  <span>v{info.currentVersion}</span>
                  <ArrowRight className="h-3 w-3 text-zinc-500" />
                  <span className="text-accent-soft font-semibold">
                    v{info.latestVersion}
                  </span>
                </span>
                {formattedDate && <span>· {formattedDate}</span>}
                {info.assetSize > 0 && (
                  <span>· {formatUpdateBytes(info.assetSize)}</span>
                )}
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={isInstalling}
            onClick={closeUpdateModal}
            aria-label={t("common.close")}
            className="rounded-full p-1.5 text-zinc-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Novedades (renderizado Markdown limpio y seguro) */}
        {sections.length > 0 && (
          <div className="mt-4 min-h-0 flex-1 overflow-y-auto rounded-2xl bg-black/28 p-4 ring-1 ring-white/[0.07]">
            <p className="mb-3 text-[10.5px] font-bold tracking-[0.14em] text-zinc-400 uppercase">
              {t("update.whatsNew")}
            </p>

            <div className="flex flex-col gap-4">
              {sections.map((section, secIdx) => (
                <div key={secIdx} className="flex flex-col gap-2">
                  {section.title && (
                    <h3 className="text-[13px] font-bold text-white">
                      <InlineMarkdownText text={section.title} />
                    </h3>
                  )}

                  {section.paragraphs.map((p, pIdx) => (
                    <p
                      key={pIdx}
                      className="text-[12.5px] leading-relaxed text-zinc-300"
                    >
                      <InlineMarkdownText text={p} />
                    </p>
                  ))}

                  {section.bullets.length > 0 && (
                    <ul className="flex flex-col gap-2.5">
                      {section.bullets.map((item, bIdx) => (
                        <li key={bIdx} className="flex flex-col gap-1.5">
                          <div className="flex items-start gap-2.5 text-[12.5px] leading-relaxed text-zinc-200">
                            <span className="bg-accent/85 mt-[8px] h-1.5 w-1.5 shrink-0 rounded-full" />
                            <div className="min-w-0 flex-1">
                              <InlineMarkdownText text={item.text} />
                            </div>
                          </div>

                          {item.children.length > 0 && (
                            <ul className="ml-4 flex flex-col gap-1.5 border-l border-white/[0.08] pl-3.5">
                              {item.children.map((child, cIdx) => (
                                <li
                                  key={cIdx}
                                  className="flex items-start gap-2 text-[12px] leading-relaxed text-zinc-300/95"
                                >
                                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-zinc-500" />
                                  <div className="min-w-0 flex-1">
                                    <InlineMarkdownText text={child} />
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Progreso de descarga */}
        {isInstalling && progress && (
          <div className="mt-4 shrink-0 rounded-xl bg-white/[0.04] p-3.5 ring-1 ring-white/[0.08]">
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
          <div className="mt-4 flex shrink-0 items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] text-amber-100">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <span>{t("update.androidPermission")}</span>
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="mt-4 shrink-0 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-[12px] text-red-200">
            {error}
          </div>
        )}

        {/* Acciones */}
        <div className="mt-4 shrink-0 flex flex-col gap-2">
          {needsAndroidPermission ? (
            <button
              type="button"
              onClick={retryAndroidApkInstall}
              className="bg-accent accent-shadow inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-[13.5px] font-bold text-white transition hover:brightness-110 active:scale-[0.98]"
            >
              <Download className="h-4 w-4" />
              {t("update.installApk")}
            </button>
          ) : (
            <button
              type="button"
              disabled={isInstalling || !info.assetUrl}
              onClick={() => void installAvailableUpdate()}
              className="bg-accent accent-shadow inline-flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 text-[13.5px] font-bold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-55"
            >
              {isInstalling ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {isInstalling ? t("update.updating") : t("update.updateNow")}
            </button>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isInstalling}
                onClick={closeUpdateModal}
                className="rounded-full bg-white/[0.08] px-4 py-1.5 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.15] disabled:opacity-40"
              >
                {t("common.later")}
              </button>
              <button
                type="button"
                disabled={isInstalling}
                onClick={() => skipUpdateVersion(info.latestVersion)}
                className="rounded-full bg-white/[0.04] px-3.5 py-1.5 text-[12px] font-medium text-zinc-400 transition hover:bg-white/[0.1] hover:text-zinc-200 disabled:opacity-40"
              >
                {t("update.skipVersion")}
              </button>
            </div>

            <button
              type="button"
              onClick={() => void openExternalReleaseUrl(info.releaseUrl)}
              className="inline-flex items-center gap-1.5 px-2 py-1 text-[11.5px] font-medium text-zinc-400 transition hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {t("update.viewRelease")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
