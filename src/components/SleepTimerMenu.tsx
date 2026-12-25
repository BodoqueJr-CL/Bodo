import { Check, Moon, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n/useI18n";
import { formatCountdown } from "../stores/storeHelpers";
import { usePlayerStore } from "../stores/usePlayerStore";

const PRESET_MINUTES = [15, 30, 45, 60];

interface SleepTimerMenuProps {
  placement?: "top" | "bottom";
  compact?: boolean;
}

export function SleepTimerMenu({
  placement = "top",
  compact = false,
}: SleepTimerMenuProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const sleepTimer = usePlayerStore((state) => state.sleepTimer);
  const setSleepTimerMinutes = usePlayerStore(
    (state) => state.setSleepTimerMinutes,
  );
  const setSleepTimerEndOfTrack = usePlayerStore(
    (state) => state.setSleepTimerEndOfTrack,
  );
  const clearSleepTimer = usePlayerStore((state) => state.clearSleepTimer);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const isActive = sleepTimer.mode !== "off";
  const badgeText =
    sleepTimer.mode === "duration"
      ? formatCountdown(sleepTimer.remainingSec)
      : sleepTimer.mode === "end_of_track"
        ? "1×"
        : null;

  return (
    <div ref={rootRef} className="relative inline-flex">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={
          sleepTimer.mode === "duration"
            ? t("sleepTimer.remaining", {
                time: formatCountdown(sleepTimer.remainingSec),
              })
            : sleepTimer.mode === "end_of_track"
              ? t("sleepTimer.activeTrackEnd")
              : t("sleepTimer.title")
        }
        aria-label={t("sleepTimer.title")}
        className={`inline-flex items-center gap-1 rounded-md p-1.5 transition ${
          isActive
            ? "text-accent bg-white/[0.08]"
            : "text-zinc-400 hover:bg-white/[0.06] hover:text-white"
        }`}
      >
        <Moon className={compact ? "h-4 w-4" : "h-[18px] w-[18px]"} />
        {badgeText && (
          <span className="text-[10.5px] font-bold tabular-nums leading-none">
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          className={`bodo-modal animate-view-enter absolute right-0 z-50 w-56 overflow-hidden rounded-2xl border border-white/[0.12] p-1.5 shadow-2xl ${
            placement === "top" ? "bottom-full mb-2.5" : "top-full mt-2"
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-2.5 py-1.5">
            <div>
              <p className="text-[12.5px] font-bold text-white">
                {t("sleepTimer.title")}
              </p>
              <p className="text-[10.5px] text-zinc-400">
                {sleepTimer.mode === "duration"
                  ? t("sleepTimer.remaining", {
                      time: formatCountdown(sleepTimer.remainingSec),
                    })
                  : sleepTimer.mode === "end_of_track"
                    ? t("sleepTimer.activeTrackEnd")
                    : t("sleepTimer.subtitle")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t("common.close")}
              className="rounded-full p-1 text-zinc-500 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-1 flex flex-col gap-0.5 border-t border-white/[0.07] pt-1">
            {PRESET_MINUTES.map((mins) => {
              const selected =
                sleepTimer.mode === "duration" &&
                Math.ceil(sleepTimer.remainingSec / 60) === mins;
              return (
                <button
                  key={mins}
                  type="button"
                  onClick={() => {
                    setSleepTimerMinutes(mins);
                    setOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12.5px] font-medium text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
                >
                  <span>{t("sleepTimer.minutes", { count: mins })}</span>
                  {selected && (
                    <Check className="text-accent h-3.5 w-3.5" strokeWidth={2.5} />
                  )}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => {
                setSleepTimerEndOfTrack();
                setOpen(false);
              }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-[12.5px] font-medium text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
            >
              <span>{t("sleepTimer.endOfTrack")}</span>
              {sleepTimer.mode === "end_of_track" && (
                <Check className="text-accent h-3.5 w-3.5" strokeWidth={2.5} />
              )}
            </button>

            {isActive && (
              <button
                type="button"
                onClick={() => {
                  clearSleepTimer();
                  setOpen(false);
                }}
                className="mt-0.5 flex w-full items-center justify-between rounded-xl border-t border-white/[0.06] px-2.5 py-2 text-left text-[12.5px] font-semibold text-red-300 transition hover:bg-red-500/15"
              >
                <span>{t("sleepTimer.cancel")}</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
