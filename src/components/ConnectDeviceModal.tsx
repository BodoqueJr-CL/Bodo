import {
  ArrowDownToLine,
  Disc3,
  Laptop,
  Loader2,
  MonitorSmartphone,
  Pause,
  Play,
  RefreshCw,
  Send,
  Settings,
  SkipForward,
  Smartphone,
  WifiOff,
  X,
} from "lucide-react";
import { useEffect } from "react";
import { useI18n } from "../i18n/useI18n";
import { formatDuration, resolveThumbnailSrc } from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";

function OsIcon({ os, className }: { os: string; className?: string }) {
  return (os || "").toLowerCase().includes("android") ? (
    <Smartphone className={className} />
  ) : (
    <Laptop className={className} />
  );
}

export function ConnectDeviceModal() {
  const { t } = useI18n();
  const isOpen = usePlayerStore((s) => s.isConnectModalOpen);
  const setConnectModalOpen = usePlayerStore((s) => s.setConnectModalOpen);
  const syncConfig = usePlayerStore((s) => s.syncConfig);
  const pairedDevices = usePlayerStore((s) => s.pairedDevices);
  const peerLiveStates = usePlayerStore((s) => s.peerLiveStates);
  const isScanningPeers = usePlayerStore((s) => s.isScanningPeers);
  const handoffBusyDeviceId = usePlayerStore((s) => s.handoffBusyDeviceId);
  const isSyncBusy = usePlayerStore((s) => s.isSyncBusy);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const appInfo = usePlayerStore((s) => s.appInfo);

  const scanLanPeers = usePlayerStore((s) => s.scanLanPeers);
  const handoffToDevice = usePlayerStore((s) => s.handoffToDevice);
  const continueFromDevice = usePlayerStore((s) => s.continueFromDevice);
  const controlRemoteDevice = usePlayerStore((s) => s.controlRemoteDevice);
  const syncWithPairedDevice = usePlayerStore((s) => s.syncWithPairedDevice);
  const openSettings = usePlayerStore((s) => s.openSettings);
  const setExpandedPlayerOpen = usePlayerStore((s) => s.setExpandedPlayerOpen);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConnectModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, setConnectModalOpen]);

  if (!isOpen) return null;

  const canSendTrack = Boolean(currentTrack && !currentTrack.isLocal);

  return (
    <div
      className="animate-backdrop-fade fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-4 backdrop-blur-sm"
      onClick={() => setConnectModalOpen(false)}
    >
      <div
        className="bodo-modal animate-modal-pop flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-white/[0.1] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="accent-soft-bg text-accent-soft flex h-9 w-9 items-center justify-center rounded-xl">
              <MonitorSmartphone className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[15px] font-bold text-white">Bodo Connect</h2>
              <p className="text-[11.5px] text-zinc-400">
                {t("connect.subtitle")}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void scanLanPeers(false)}
              disabled={isScanningPeers}
              title={t("connect.refresh")}
              className="rounded-full p-2 text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
            >
              <RefreshCw
                className={`h-4 w-4 ${isScanningPeers ? "animate-spin text-accent-soft" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={() => setConnectModalOpen(false)}
              aria-label={t("common.close")}
              className="rounded-full p-2 text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {/* Este dispositivo */}
          <div className="mb-4 flex items-center gap-3 rounded-xl bg-white/[0.04] px-3.5 py-2.5 ring-1 ring-white/[0.08]">
            <OsIcon
              os={appInfo?.os ?? "Windows"}
              className="text-accent-soft h-5 w-5 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="text-[10.5px] font-bold tracking-wider text-emerald-400 uppercase">
                {t("connect.thisDevice")}
              </p>
              <p className="truncate text-[13.5px] font-semibold text-white">
                {syncConfig.deviceName}
              </p>
            </div>
          </div>

          {/* Dispositivos vinculados */}
          {pairedDevices.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-8 text-center">
              <MonitorSmartphone className="mx-auto mb-2.5 h-7 w-7 text-zinc-500" />
              <p className="text-[13.5px] font-semibold text-zinc-200">
                {t("connect.emptyTitle")}
              </p>
              <p className="mt-1 text-[12px] text-zinc-400">
                {t("connect.emptyBody")}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {pairedDevices.map((dev) => {
                const live = peerLiveStates[dev.deviceId];
                const isOnline = Boolean(live?.online);
                const pb = live?.playback ?? null;
                const track = pb?.track ?? null;
                const thumb = resolveThumbnailSrc(track?.artworkUrl);
                const busy = handoffBusyDeviceId === dev.deviceId;

                return (
                  <div
                    key={dev.deviceId}
                    className={`rounded-2xl p-3.5 ring-1 ${
                      isOnline
                        ? "bg-white/[0.04] ring-emerald-500/30"
                        : "bg-black/25 ring-white/[0.06] opacity-70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <OsIcon
                          os={live?.os || dev.os}
                          className={`h-4.5 w-4.5 shrink-0 ${
                            isOnline ? "text-emerald-300" : "text-zinc-500"
                          }`}
                        />
                        <div className="min-w-0">
                          <p className="truncate text-[13.5px] font-bold text-white">
                            {live?.deviceName || dev.deviceName}
                          </p>
                          <p className="text-[11px] text-zinc-400">
                            {isOnline ? t("connect.online") : t("connect.offline")}
                          </p>
                        </div>
                      </div>
                      {!isOnline && <WifiOff className="h-4 w-4 text-zinc-500" />}
                    </div>

                    {isOnline && track && pb && (
                      <div className="mt-2.5 flex items-center gap-2.5 rounded-xl bg-black/35 p-2 ring-1 ring-white/[0.06]">
                        <div className="h-9 w-9 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={track.title}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-zinc-500">
                              <Disc3 className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[12.5px] font-semibold text-white">
                            {track.title}
                          </p>
                          <p className="truncate text-[11px] text-zinc-400">
                            {track.artist} · {formatDuration(pb.positionMs)}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              void controlRemoteDevice(dev.deviceId, "toggle")
                            }
                            aria-label={t("connect.playPauseRemote")}
                            className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-zinc-950 active:scale-90"
                          >
                            {pb.isPlaying ? (
                              <Pause className="h-3.5 w-3.5 fill-current" />
                            ) : (
                              <Play className="h-3.5 w-3.5 translate-x-[1px] fill-current" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void controlRemoteDevice(dev.deviceId, "next")
                            }
                            aria-label={t("connect.nextRemote")}
                            className="rounded-full p-1.5 text-zinc-300 active:scale-90"
                          >
                            <SkipForward className="h-3.5 w-3.5 fill-current" />
                          </button>
                        </div>
                      </div>
                    )}

                    {isOnline && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {track && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              const ok = await continueFromDevice(dev.deviceId);
                              if (ok) setConnectModalOpen(false);
                            }}
                            className="bg-accent inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-bold text-white active:scale-95 disabled:opacity-50"
                          >
                            {busy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <ArrowDownToLine className="h-3.5 w-3.5" />
                            )}
                            {t("connect.bringHere")}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy || !canSendTrack}
                          onClick={async () => {
                            const ok = await handoffToDevice(dev.deviceId);
                            if (ok) setConnectModalOpen(false);
                          }}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-white/[0.1] px-3 py-1.5 text-[11.5px] font-semibold text-white transition hover:bg-white/[0.16] active:scale-95 disabled:opacity-40"
                        >
                          <Send className="h-3.5 w-3.5" />
                          {t("connect.sendThere")}
                        </button>
                        <button
                          type="button"
                          disabled={isSyncBusy}
                          onClick={() =>
                            void syncWithPairedDevice(dev.deviceId, "merge", false)
                          }
                          title={t("connect.syncPlaylists")}
                          className="inline-flex items-center justify-center rounded-full bg-white/[0.08] p-2 text-zinc-200 transition hover:bg-white/[0.16] active:scale-95"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${isSyncBusy ? "animate-spin" : ""}`}
                          />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="border-t border-white/[0.06] px-4 py-3">
          <button
            type="button"
            onClick={() => {
              setConnectModalOpen(false);
              setExpandedPlayerOpen(false);
              openSettings("sync");
            }}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-white/[0.07] py-2.5 text-[12.5px] font-semibold text-zinc-100 transition hover:bg-white/[0.13] active:scale-[0.98]"
          >
            <Settings className="h-4 w-4" />
            {t("connect.manageDevices")}
          </button>
        </div>
      </div>
    </div>
  );
}
