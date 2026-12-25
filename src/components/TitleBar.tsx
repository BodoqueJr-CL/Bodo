import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import appLogo from "../assets/app-logo.png";
import { useI18n } from "../i18n/useI18n";
import {
  windowClose,
  windowIsMaximized,
  windowMinimize,
  windowStartDragging,
  windowToggleMaximize,
} from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";

export function TitleBar() {
  const { t } = useI18n();
  const appInfo = usePlayerStore((s) => s.appInfo);
  const customTitleBar = usePlayerStore((s) => s.settings.customTitleBar);
  const [maximized, setMaximized] = useState(false);

  const isDesktop = !appInfo || (appInfo.os || "").toLowerCase() !== "android";
  const isVisible = isDesktop && customTitleBar;

  useEffect(() => {
    if (!isVisible) return;
    let alive = true;
    const syncMax = () => {
      void windowIsMaximized()
        .then((m) => {
          if (alive) setMaximized(m);
        })
        .catch(() => {});
    };
    syncMax();
    window.addEventListener("resize", syncMax);
    return () => {
      alive = false;
      window.removeEventListener("resize", syncMax);
    };
  }, [isVisible]);

  if (!isVisible) return null;

  const handleDragMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    if (e.detail === 2) {
      void windowToggleMaximize()
        .then(setMaximized)
        .catch(() => {});
      return;
    }
    void windowStartDragging();
  };

  const handleToggleMax = async () => {
    try {
      const next = await windowToggleMaximize();
      setMaximized(next);
    } catch {
      // ignore outside Tauri
    }
  };

  return (
    <div
      onMouseDown={handleDragMouseDown}
      className="bodo-titlebar app-chrome relative z-[60] hidden h-8 shrink-0 items-center justify-between select-none md:flex"
    >
      <div className="pointer-events-none flex min-w-0 items-center gap-2 pl-3">
        <img
          src={appLogo}
          alt="Bodo"
          className="h-4 w-4 shrink-0 object-contain"
        />
        <span className="truncate text-[11.5px] font-semibold tracking-tight text-zinc-200/90">
          Bodo
        </span>
      </div>

      <div className="flex h-full shrink-0 items-center">
        <button
          type="button"
          onClick={() => void windowMinimize()}
          aria-label={t("window.minimize")}
          title={t("window.minimize")}
          className="bodo-titlebar-btn flex h-full w-11 items-center justify-center text-zinc-300 transition-colors hover:bg-white/[0.09] hover:text-white active:bg-white/[0.14]"
        >
          <Minus className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>

        <button
          type="button"
          onClick={() => void handleToggleMax()}
          aria-label={maximized ? t("window.restore") : t("window.maximize")}
          title={maximized ? t("window.restore") : t("window.maximize")}
          className="bodo-titlebar-btn flex h-full w-11 items-center justify-center text-zinc-300 transition-colors hover:bg-white/[0.09] hover:text-white active:bg-white/[0.14]"
        >
          {maximized ? (
            <Copy className="h-3 w-3 rotate-90" strokeWidth={1.75} />
          ) : (
            <Square className="h-3 w-3" strokeWidth={1.75} />
          )}
        </button>

        <button
          type="button"
          onClick={() => void windowClose()}
          aria-label={t("common.close")}
          title={t("common.close")}
          className="bodo-titlebar-btn flex h-full w-11 items-center justify-center text-zinc-300 transition-colors hover:bg-[#e11d48] hover:text-white active:bg-[#be123c]"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.85} />
        </button>
      </div>
    </div>
  );
}
