import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Camera,
  Check,
  ChevronDown,
  Copy,
  Disc3,
  Download,
  Edit3,
  Laptop,
  Link2,
  Loader2,
  Pause,
  Play,
  Power,
  QrCode,
  Radar,
  RefreshCw,
  Send,
  SkipBack,
  SkipForward,
  Smartphone,
  Trash2,
  Upload,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { formatDuration, resolveThumbnailSrc } from "../services/soundcloud";
import {
  parseBackupJson,
  parsePairCode,
  triggerBackupDownload,
} from "../services/sync";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { SyncMode } from "../types/music";
import { SmoothSlider } from "./SmoothSlider";

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

function getBarcodeDetector(): BarcodeDetectorCtor | null {
  const win = window as unknown as { BarcodeDetector?: BarcodeDetectorCtor };
  return typeof win.BarcodeDetector === "function" ? win.BarcodeDetector : null;
}

function DeviceOsIcon({ os, className }: { os: string; className?: string }) {
  const lower = (os || "").toLowerCase();
  if (lower.includes("android") || lower.includes("ios")) {
    return <Smartphone className={className} />;
  }
  return <Laptop className={className} />;
}

function formatRelativeTime(ts?: number | null): string {
  if (!ts) return "Sin sincronizar aún";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Hace unos segundos";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Hace ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Hace ${diffHr} h`;
  return new Date(ts).toLocaleDateString();
}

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

export function SyncPanel() {
  const syncConfig = usePlayerStore((s) => s.syncConfig);
  const pairedDevices = usePlayerStore((s) => s.pairedDevices);
  const discoveredPeers = usePlayerStore((s) => s.discoveredPeers);
  const peerLiveStates = usePlayerStore((s) => s.peerLiveStates);
  const syncServerInfo = usePlayerStore((s) => s.syncServerInfo);
  const isScanningPeers = usePlayerStore((s) => s.isScanningPeers);
  const isSyncBusy = usePlayerStore((s) => s.isSyncBusy);
  const handoffBusyDeviceId = usePlayerStore((s) => s.handoffBusyDeviceId);
  const lastSyncSummary = usePlayerStore((s) => s.lastSyncSummary);
  const currentTrack = usePlayerStore((s) => s.currentTrack);
  const appInfo = usePlayerStore((s) => s.appInfo);
  const playlistsCount = usePlayerStore((s) => s.playlists.length);
  const likesCount = usePlayerStore((s) => s.likedTracks.length);
  const pinnedCount = usePlayerStore(
    (s) => Object.keys(s.pinnedYouTubeVersions).length,
  );

  const updateSyncConfig = usePlayerStore((s) => s.updateSyncConfig);
  const startLanSyncHost = usePlayerStore((s) => s.startLanSyncHost);
  const stopLanSyncHost = usePlayerStore((s) => s.stopLanSyncHost);
  const refreshLanSyncStatus = usePlayerStore((s) => s.refreshLanSyncStatus);
  const scanLanPeers = usePlayerStore((s) => s.scanLanPeers);
  const pairWithDevice = usePlayerStore((s) => s.pairWithDevice);
  const unpairDevice = usePlayerStore((s) => s.unpairDevice);
  const syncWithPairedDevice = usePlayerStore((s) => s.syncWithPairedDevice);
  const handoffToDevice = usePlayerStore((s) => s.handoffToDevice);
  const continueFromDevice = usePlayerStore((s) => s.continueFromDevice);
  const controlRemoteDevice = usePlayerStore((s) => s.controlRemoteDevice);
  const applyIncomingSyncPayload = usePlayerStore(
    (s) => s.applyIncomingSyncPayload,
  );
  const exportSyncBackup = usePlayerStore((s) => s.exportSyncBackup);
  const showToast = usePlayerStore((s) => s.showToast);

  // Device name inline editor
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(syncConfig.deviceName);

  // Quick inline PIN pairing for auto-discovered peers
  const [pairingPeerId, setPairingPeerId] = useState<string | null>(null);
  const [pairingPin, setPairingPin] = useState("");

  // Manual / QR section
  const [showManualPair, setShowManualPair] = useState(pairedDevices.length === 0);
  const [manualTab, setManualTab] = useState<"show-qr" | "enter-code">("show-qr");
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pairInput, setPairInput] = useState("");
  const [hostIp, setHostIp] = useState("");
  const [hostPort, setHostPort] = useState("47821");
  const [hostPin, setHostPin] = useState("");
  const [connectError, setConnectError] = useState<string | null>(null);

  // Per-device sync mode selector
  const [deviceSyncModes, setDeviceSyncModes] = useState<Record<string, SyncMode>>({});

  // Camera QR Scanner state
  const [isScanningQr, setIsScanningQr] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isAndroid = appInfo?.os?.toLowerCase() === "android";
  const canSendCurrentTrack = Boolean(currentTrack && !currentTrack.isLocal);

  useEffect(() => {
    setNameDraft(syncConfig.deviceName);
  }, [syncConfig.deviceName]);

  useEffect(() => {
    void refreshLanSyncStatus().then(() => void scanLanPeers(false));
  }, [refreshLanSyncStatus, scanLanPeers]);

  useEffect(() => {
    if (!syncServerInfo?.pairCode) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(syncServerInfo.pairCode, {
      width: 240,
      margin: 2,
      color: { dark: "#090a0f", light: "#ffffff" },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [syncServerInfo?.pairCode]);

  const stopQrScanner = () => {
    if (scanTimerRef.current !== null) {
      clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setIsScanningQr(false);
  };

  useEffect(() => {
    return () => {
      stopQrScanner();
    };
  }, []);

  const applyParsedCode = (raw: string) => {
    setPairInput(raw);
    const parsed = parsePairCode(raw);
    if (parsed) {
      setHostIp(parsed.host);
      setHostPort(String(parsed.port));
      setHostPin(parsed.pin);
      setConnectError(null);
    }
  };

  const handleStartQrScan = async () => {
    const Detector = getBarcodeDetector();
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      showToast(
        "El escáner de cámara no está disponible aquí. Usa la detección automática o pega el código.",
        "info",
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
      });
      streamRef.current = stream;
      setIsScanningQr(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
      const detector = new Detector({ formats: ["qr_code"] });
      scanTimerRef.current = setInterval(async () => {
        const video = videoRef.current;
        if (!video || video.readyState < 2) return;
        try {
          const codes = await detector.detect(video);
          const found = codes.find((c) => c.rawValue && parsePairCode(c.rawValue));
          if (found?.rawValue) {
            applyParsedCode(found.rawValue);
            stopQrScanner();
            showToast("Código QR detectado", "success");
          }
        } catch {
          // Keep scanning frames.
        }
      }, 320);
    } catch {
      stopQrScanner();
      showToast(
        "No se pudo acceder a la cámara. Puedes elegir el dispositivo detectado o ingresar el PIN manualmente.",
        "error",
      );
    }
  };

  const handleCopyPairCode = async () => {
    if (!syncServerInfo?.pairCode) return;
    try {
      await navigator.clipboard.writeText(syncServerInfo.pairCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      showToast("Código de vinculación copiado", "success");
    } catch {
      showToast("No se pudo copiar al portapapeles", "error");
    }
  };

  const handleSaveDeviceName = () => {
    const clean = nameDraft.trim();
    if (clean) {
      updateSyncConfig({ deviceName: clean });
    } else {
      setNameDraft(syncConfig.deviceName);
    }
    setEditingName(false);
  };

  const handleManualPairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnectError(null);

    let targetHost = hostIp.trim();
    let targetPort = Number(hostPort) || 47821;
    let targetPin = hostPin.replace(/\s+/g, "").trim();

    if (pairInput.trim()) {
      const parsed = parsePairCode(pairInput);
      if (parsed) {
        targetHost = parsed.host;
        targetPort = parsed.port;
        targetPin = parsed.pin;
      }
    }

    if (!targetHost) {
      setConnectError("Escribe la IP del otro dispositivo o pega el código.");
      return;
    }
    if (targetPin.length !== 6 || !/^\d{6}$/.test(targetPin)) {
      setConnectError("El PIN debe tener exactamente 6 dígitos.");
      return;
    }

    const paired = await pairWithDevice(targetHost, targetPort, targetPin, true);
    if (paired) {
      setPairInput("");
      setHostPin("");
      setShowManualPair(false);
    } else {
      setConnectError(
        "No se pudo vincular. Verifica que ambos estén en el mismo Wi-Fi, con Bodo Connect activo y el PIN correcto.",
      );
    }
  };

  const handleQuickPairDiscovered = async (
    peerIp: string,
    peerPort: number,
  ) => {
    const cleanPin = pairingPin.replace(/\s+/g, "").trim();
    if (cleanPin.length !== 6 || !/^\d{6}$/.test(cleanPin)) {
      showToast("Ingresa el PIN de 6 dígitos que aparece en ese dispositivo.", "error");
      return;
    }
    const paired = await pairWithDevice(peerIp, peerPort, cleanPin, true);
    if (paired) {
      setPairingPeerId(null);
      setPairingPin("");
    }
  };

  const handleExportBackup = () => {
    const payload = exportSyncBackup();
    triggerBackupDownload(payload);
    showToast(
      `Respaldo exportado (${payload.playlists.length} playlists · ${payload.likedTracks.length} Me gusta)`,
      "success",
    );
  };

  const handleImportFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const payload = parseBackupJson(text);
      const stats = applyIncomingSyncPayload(
        payload,
        "merge",
        syncConfig.syncAppearance,
        file.name,
      );
      showToast(
        `Respaldo importado: ${stats.playlists} playlists · ${stats.likes} Me gusta`,
        "success",
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "No se pudo leer el archivo.",
        "error",
      );
    }
  };

  const pairedIds = new Set(pairedDevices.map((d) => d.deviceId));
  const unpairedDiscovered = discoveredPeers.filter(
    (p) => !pairedIds.has(p.deviceId),
  );

  return (
    <div className="flex flex-col gap-4">
      {/* 1. CABECERA DE BODO CONNECT (ESTADO DE ESTE DISPOSITIVO) */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="accent-soft-bg text-accent-soft flex h-11 w-11 shrink-0 items-center justify-center rounded-xl">
              {isAndroid ? (
                <Smartphone className="h-5 w-5" />
              ) : (
                <Laptop className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {editingName ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSaveDeviceName();
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      type="text"
                      value={nameDraft}
                      maxLength={32}
                      autoFocus
                      onChange={(e) => setNameDraft(e.target.value)}
                      onBlur={handleSaveDeviceName}
                      className="bodo-input h-7 w-40 rounded-lg px-2 text-[13px] font-bold text-white ring-1 ring-[var(--sc-accent)]/60 outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-md bg-white/10 p-1 text-emerald-300"
                      aria-label="Guardar nombre"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </form>
                ) : (
                  <>
                    <h3 className="truncate text-[15px] font-bold text-white">
                      {syncConfig.deviceName}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setEditingName(true)}
                      title="Renombrar este dispositivo"
                      className="rounded-md p-1 text-zinc-500 transition hover:bg-white/[0.07] hover:text-zinc-200"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}

                {syncServerInfo?.running ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                    Bodo Connect · {syncServerInfo.ip}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[10.5px] font-semibold text-zinc-400 ring-1 ring-white/[0.08]">
                    <WifiOff className="h-3 w-3" />
                    Desactivado
                  </span>
                )}
              </div>

              <p className="mt-0.5 text-[12px] text-zinc-400">
                Sincronización directa de playlists y continuidad de audio PC ↔ Android en tu Wi-Fi local.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isScanningPeers}
              onClick={() => void scanLanPeers(false)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3.5 py-2 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.14] active:scale-95 disabled:opacity-50"
            >
              <Radar className={`h-3.5 w-3.5 ${isScanningPeers ? "animate-spin text-accent-soft" : ""}`} />
              {isScanningPeers ? "Buscando..." : "Buscar en Wi-Fi"}
            </button>

            <button
              type="button"
              disabled={isSyncBusy}
              onClick={() =>
                syncServerInfo?.running
                  ? void stopLanSyncHost()
                  : void startLanSyncHost(false)
              }
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold transition active:scale-95 disabled:opacity-50 ${
                syncServerInfo?.running
                  ? "bg-red-500/15 text-red-200 ring-1 ring-red-500/30 hover:bg-red-500/25"
                  : "bg-accent accent-shadow text-white"
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              {syncServerInfo?.running ? "Pausar" : "Activar"}
            </button>
          </div>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center gap-2 text-[11.5px]">
          <span className="rounded-full bg-white/[0.05] px-2.5 py-1 text-zinc-200 ring-1 ring-white/[0.07]">
            {playlistsCount} playlists
          </span>
          <span className="rounded-full bg-white/[0.05] px-2.5 py-1 text-zinc-200 ring-1 ring-white/[0.07]">
            {likesCount} Me gusta
          </span>
          {pinnedCount > 0 && (
            <span className="rounded-full bg-white/[0.05] px-2.5 py-1 text-zinc-200 ring-1 ring-white/[0.07]">
              {pinnedCount} versiones guardadas
            </span>
          )}
          {syncServerInfo?.running && (
            <span className="ml-auto font-mono text-[11.5px] font-semibold text-zinc-300">
              PIN actual:{" "}
              <strong className="text-accent-soft tracking-wider">
                {syncServerInfo.pin.slice(0, 3)} {syncServerInfo.pin.slice(3)}
              </strong>
            </span>
          )}
        </div>

        {lastSyncSummary && (
          <div className="mt-3 flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3.5 py-2 text-[12px] text-emerald-200 ring-1 ring-emerald-500/25">
            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>{lastSyncSummary}</span>
          </div>
        )}
      </section>

      {/* 2. DISPOSITIVOS VINCULADOS (CONTINUIDAD DE AUDIO + CONTROL REMOTO + SYNC 1 CLIC) */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-[15px] font-bold text-white">
              <ArrowLeftRight className="text-accent-soft h-4 w-4" />
              Dispositivos vinculados
            </h3>
            <p className="mt-0.5 text-[12px] text-zinc-400">
              Sigue escuchando tu música entre teléfono y PC en el segundo exacto, controla la reproducción o sincroniza playlists con un toque.
            </p>
          </div>
          {pairedDevices.length > 0 && (
            <span className="shrink-0 rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300">
              {pairedDevices.length}
            </span>
          )}
        </div>

        {pairedDevices.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-6 text-center">
            <Wifi className="mx-auto mb-2 h-6 w-6 text-zinc-500" />
            <p className="text-[13px] font-semibold text-zinc-200">
              Aún no hay dispositivos vinculados
            </p>
            <p className="mt-1 text-[12px] text-zinc-400">
              Abre Bodo en tu PC y en tu teléfono en el mismo Wi-Fi: aparecerán automáticamente aquí abajo o puedes vincular con el QR / PIN una sola vez.
            </p>
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-3">
            {pairedDevices.map((dev) => {
              const live = peerLiveStates[dev.deviceId];
              const isOnline = Boolean(live?.online);
              const remotePlayback = live?.playback ?? null;
              const remoteTrack = remotePlayback?.track ?? null;
              const remoteArt = resolveThumbnailSrc(remoteTrack?.artworkUrl);
              const isBusyHere = handoffBusyDeviceId === dev.deviceId;
              const selectedMode = deviceSyncModes[dev.deviceId] ?? "merge";

              return (
                <div
                  key={dev.deviceId}
                  className={`rounded-2xl p-3.5 sm:p-4 ring-1 transition ${
                    isOnline
                      ? "bg-white/[0.035] ring-emerald-500/25"
                      : "bg-black/20 ring-white/[0.06] opacity-80"
                  }`}
                >
                  {/* Fila superior del dispositivo */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                          isOnline
                            ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                            : "bg-white/[0.06] text-zinc-400"
                        }`}
                      >
                        <DeviceOsIcon os={live?.os || dev.os} className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-[14px] font-bold text-white">
                            {live?.deviceName || dev.deviceName}
                          </p>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              isOnline
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-white/[0.06] text-zinc-400"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                isOnline ? "bg-emerald-400" : "bg-zinc-500"
                              }`}
                            />
                            {isOnline ? "En línea" : "Sin conexión"}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11.5px] text-zinc-400">
                          {live?.os || dev.os} · {live?.ip || dev.lastIp}
                          {isOnline && live
                            ? ` · ${live.playlistsCount} playlists · ${live.likesCount} Me gusta`
                            : ` · ${formatRelativeTime(dev.lastSyncAt)}`}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void unpairDevice(dev.deviceId)}
                      title="Desvincular dispositivo"
                      aria-label="Desvincular dispositivo"
                      className="rounded-full p-2 text-zinc-500 transition hover:bg-red-500/15 hover:text-red-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Tarjeta en vivo de lo que suena en ese dispositivo + Control remoto */}
                  {isOnline && remoteTrack && remotePlayback && (
                    <div className="mt-3 rounded-xl bg-black/35 p-3 ring-1 ring-white/[0.07]">
                      <div className="flex items-center gap-3">
                        <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/10">
                          {remoteArt ? (
                            <img
                              src={remoteArt}
                              alt={remoteTrack.title}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center text-zinc-500">
                              <Disc3 className="h-4 w-4" />
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-accent-soft text-[10px] font-bold tracking-wider uppercase">
                              {remotePlayback.isPlaying
                                ? "Sonando allá"
                                : "En pausa allá"}
                            </span>
                            <span className="text-[10.5px] tabular-nums text-zinc-400">
                              · {formatDuration(remotePlayback.positionMs)} /{" "}
                              {formatDuration(remotePlayback.durationMs)}
                            </span>
                          </div>
                          <p className="truncate text-[13px] font-semibold text-white">
                            {remoteTrack.title}
                          </p>
                          <p className="truncate text-[11.5px] text-zinc-400">
                            {remoteTrack.artist}
                          </p>
                        </div>

                        {/* Controles remotos rápidos */}
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              void controlRemoteDevice(dev.deviceId, "prev")
                            }
                            title="Anterior allá"
                            className="rounded-full p-1.5 text-zinc-300 transition hover:bg-white/10 hover:text-white active:scale-90"
                          >
                            <SkipBack className="h-4 w-4 fill-current" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void controlRemoteDevice(dev.deviceId, "toggle")
                            }
                            title={
                              remotePlayback.isPlaying ? "Pausar allá" : "Reproducir allá"
                            }
                            className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-zinc-950 shadow transition active:scale-90"
                          >
                            {remotePlayback.isPlaying ? (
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
                            title="Siguiente allá"
                            className="rounded-full p-1.5 text-zinc-300 transition hover:bg-white/10 hover:text-white active:scale-90"
                          >
                            <SkipForward className="h-4 w-4 fill-current" />
                          </button>
                        </div>
                      </div>

                      {/* Barra de volumen remota */}
                      <div className="mt-2.5 flex items-center gap-2.5 border-t border-white/[0.06] pt-2">
                        <Volume2 className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                        <span className="text-[11px] text-zinc-400">Volumen remoto</span>
                        <SmoothSlider
                          value={remotePlayback.volume ?? 0.72}
                          min={0}
                          max={1}
                          step={0.02}
                          ariaLabel={`Volumen de ${dev.deviceName}`}
                          formatTooltip={(v) => `${Math.round(v * 100)}%`}
                          onChange={(val) =>
                            void controlRemoteDevice(dev.deviceId, "volume", val)
                          }
                          className="flex-1"
                        />
                        <span className="w-8 text-right text-[11px] tabular-nums text-zinc-400">
                          {Math.round((remotePlayback.volume ?? 0.72) * 100)}%
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Botones de Continuidad (Handoff) */}
                  {isOnline && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {remoteTrack && (
                        <button
                          type="button"
                          disabled={isBusyHere}
                          onClick={() => void continueFromDevice(dev.deviceId)}
                          className="bg-accent accent-shadow inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold text-white transition active:scale-95 disabled:opacity-50"
                        >
                          {isBusyHere ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ArrowDownToLine className="h-3.5 w-3.5" />
                          )}
                          Seguir escuchando aquí
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusyHere || !canSendCurrentTrack}
                        title={
                          canSendCurrentTrack
                            ? `Continuar "${currentTrack?.title}" en ${dev.deviceName}`
                            : "Reproduce una canción de Spotify, SoundCloud o YouTube para enviarla"
                        }
                        onClick={() => void handoffToDevice(dev.deviceId)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.1] px-3.5 py-2 text-[12px] font-semibold text-white transition hover:bg-white/[0.16] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {isBusyHere ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send className="h-3.5 w-3.5" />
                        )}
                        Pasar mi música allá
                      </button>
                    </div>
                  )}

                  {/* Sincronización de Playlists con selector rápido */}
                  {isOnline && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                      <div className="flex items-center gap-1 rounded-full bg-black/30 p-0.5 ring-1 ring-white/[0.06]">
                        {(
                          [
                            { id: "merge", label: "Combinar" },
                            { id: "push", label: "Enviar" },
                            { id: "pull", label: "Traer" },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              setDeviceSyncModes((prev) => ({
                                ...prev,
                                [dev.deviceId]: opt.id,
                              }))
                            }
                            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                              selectedMode === opt.id
                                ? "bg-white/[0.14] text-white"
                                : "text-zinc-400 hover:text-zinc-200"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        disabled={isSyncBusy}
                        onClick={() =>
                          void syncWithPairedDevice(dev.deviceId, selectedMode, false)
                        }
                        className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.16] active:scale-95 disabled:opacity-50"
                      >
                        {isSyncBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : selectedMode === "push" ? (
                          <ArrowUpFromLine className="h-3.5 w-3.5" />
                        ) : selectedMode === "pull" ? (
                          <ArrowDownToLine className="h-3.5 w-3.5" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        Sincronizar playlists
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. DISPOSITIVOS DETECTADOS AUTOMÁTICAMENTE EN TU WI-FI */}
      {unpairedDiscovered.length > 0 && (
        <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-[var(--sc-accent)]/30">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-[15px] font-bold text-white">
                <Radar className="text-accent-soft h-4 w-4" />
                Encontrados en tu Wi-Fi
              </h3>
              <p className="mt-0.5 text-[12px] text-zinc-400">
                Detectados automáticamente. Pulsa Vincular e ingresa su PIN de 6 dígitos una sola vez.
              </p>
            </div>
          </div>

          <div className="mt-3.5 flex flex-col gap-2.5">
            {unpairedDiscovered.map((peer) => {
              const isEnteringPin = pairingPeerId === peer.deviceId;
              return (
                <div
                  key={peer.deviceId}
                  className="rounded-xl bg-white/[0.035] p-3 ring-1 ring-white/[0.08]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="accent-soft-bg text-accent-soft flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
                        <DeviceOsIcon os={peer.os} className="h-4.5 w-4.5" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-[13.5px] font-bold text-white">
                          {peer.deviceName}
                        </p>
                        <p className="truncate text-[11.5px] text-zinc-400">
                          {peer.os} · {peer.ip} · {peer.playlistsCount} playlists
                          {peer.nowPlayingTitle
                            ? ` · Sonando: ${peer.nowPlayingTitle}`
                            : ""}
                        </p>
                      </div>
                    </div>

                    {!isEnteringPin && (
                      <button
                        type="button"
                        onClick={() => {
                          setPairingPeerId(peer.deviceId);
                          setPairingPin("");
                        }}
                        className="bg-accent inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-bold text-white transition active:scale-95"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        Vincular
                      </button>
                    )}
                  </div>

                  {isEnteringPin && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleQuickPairDiscovered(peer.ip, peer.port);
                      }}
                      className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.07] pt-3"
                    >
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={7}
                        autoFocus
                        value={pairingPin}
                        onChange={(e) => setPairingPin(e.target.value)}
                        placeholder="PIN de 6 dígitos"
                        className="bodo-input h-9 w-36 rounded-xl px-3 font-mono text-[13px] tracking-widest text-white placeholder-zinc-500 ring-1 ring-white/15 outline-none focus:ring-[var(--sc-accent)]/70"
                      />
                      <button
                        type="submit"
                        disabled={isSyncBusy}
                        className="bg-accent inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[12px] font-bold text-white transition active:scale-95 disabled:opacity-50"
                      >
                        {isSyncBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Confirmar y sincronizar
                      </button>
                      <button
                        type="button"
                        onClick={() => setPairingPeerId(null)}
                        className="h-9 rounded-xl px-2.5 text-[12px] text-zinc-400 hover:text-white"
                      >
                        Cancelar
                      </button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. VINCULAR CON CÓDIGO QR O IP MANUAL */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <button
          type="button"
          onClick={() => setShowManualPair((v) => !v)}
          className="flex w-full items-center justify-between gap-3 text-left"
        >
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-[15px] font-bold text-white">
              <QrCode className="text-accent-soft h-4 w-4" />
              Vincular con código QR o IP manual
            </h3>
            <p className="mt-0.5 text-[12px] text-zinc-400">
              Escanea el QR o escribe el PIN de 6 dígitos si tu router bloquea la detección automática.
            </p>
          </div>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-200 ${
              showManualPair ? "rotate-180" : ""
            }`}
          />
        </button>

        {showManualPair && (
          <div className="mt-4 border-t border-white/[0.06] pt-4">
            <div className="mb-4 flex w-fit gap-1 rounded-full bg-black/30 p-1 ring-1 ring-white/[0.06]">
              <button
                type="button"
                onClick={() => setManualTab("show-qr")}
                className={`rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition ${
                  manualTab === "show-qr"
                    ? "bg-accent text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Mostrar mi QR y PIN
              </button>
              <button
                type="button"
                onClick={() => setManualTab("enter-code")}
                className={`rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition ${
                  manualTab === "enter-code"
                    ? "bg-accent text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Escanear o ingresar IP
              </button>
            </div>

            {manualTab === "show-qr" ? (
              syncServerInfo?.running ? (
                <div className="flex flex-col items-center gap-4 rounded-2xl bg-black/30 p-4 ring-1 ring-white/[0.08] sm:flex-row">
                  <div className="flex h-[152px] w-[152px] shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white p-2 shadow-xl">
                    {qrDataUrl ? (
                      <img
                        src={qrDataUrl}
                        alt="Código QR Bodo Connect"
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <QrCode className="h-14 w-14 text-zinc-800" />
                    )}
                  </div>

                  <div className="flex min-w-0 flex-1 flex-col gap-2.5 text-center sm:text-left">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="rounded-xl bg-white/[0.04] px-3 py-2 ring-1 ring-white/[0.07]">
                        <p className="text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
                          IP y puerto
                        </p>
                        <p className="mt-0.5 font-mono text-[13.5px] font-bold text-white">
                          {syncServerInfo.ip}:{syncServerInfo.port}
                        </p>
                      </div>

                      <div className="rounded-xl bg-white/[0.04] px-3 py-2 ring-1 ring-white/[0.07]">
                        <p className="text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
                          PIN de vinculación
                        </p>
                        <p className="text-accent-soft mt-0.5 font-mono text-[16px] font-extrabold tracking-[0.2em]">
                          {syncServerInfo.pin.slice(0, 3)} {syncServerInfo.pin.slice(3)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                      <button
                        type="button"
                        onClick={() => void handleCopyPairCode()}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.15]"
                      >
                        {copied ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copied ? "Copiado" : "Copiar código"}
                      </button>
                      <span className="text-[11px] text-zinc-500">
                        Solo necesitas vincular una vez. Si Windows muestra Firewall, permite Red Privada.
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl bg-black/25 p-4 text-center">
                  <p className="text-[12.5px] text-zinc-300">
                    Activa Bodo Connect arriba para generar tu QR y PIN de vinculación.
                  </p>
                </div>
              )
            ) : (
              <div>
                <div className="mb-3 flex justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      isScanningQr ? stopQrScanner() : void handleStartQrScan()
                    }
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.15]"
                  >
                    {isScanningQr ? (
                      <>
                        <X className="h-3.5 w-3.5" />
                        Cerrar cámara
                      </>
                    ) : (
                      <>
                        <Camera className="h-3.5 w-3.5" />
                        Escanear QR
                      </>
                    )}
                  </button>
                </div>

                {isScanningQr && (
                  <div className="relative mb-3.5 overflow-hidden rounded-2xl bg-black ring-1 ring-white/15">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="h-52 w-full object-cover"
                    />
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="h-36 w-36 rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
                    </div>
                  </div>
                )}

                <form
                  onSubmit={(e) => void handleManualPairSubmit(e)}
                  className="flex flex-col gap-3"
                >
                  <div>
                    <label className="mb-1 block text-[11.5px] font-medium text-zinc-400">
                      Código rápido (opcional)
                    </label>
                    <input
                      type="text"
                      value={pairInput}
                      onChange={(e) => applyParsedCode(e.target.value)}
                      placeholder="bodo://192.168.1.42:47821/482910"
                      className="bodo-input h-10 w-full rounded-xl px-3.5 font-mono text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none focus:ring-[var(--sc-accent)]/60"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    <div className="col-span-2 sm:col-span-1">
                      <label className="mb-1 block text-[11.5px] font-medium text-zinc-400">
                        Dirección IP
                      </label>
                      <input
                        type="text"
                        value={hostIp}
                        onChange={(e) => setHostIp(e.target.value)}
                        placeholder="192.168.1.42"
                        className="bodo-input h-10 w-full rounded-xl px-3 font-mono text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none focus:ring-[var(--sc-accent)]/60"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-zinc-400">
                        Puerto
                      </label>
                      <input
                        type="number"
                        value={hostPort}
                        onChange={(e) => setHostPort(e.target.value)}
                        placeholder="47821"
                        className="bodo-input h-10 w-full rounded-xl px-3 font-mono text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none focus:ring-[var(--sc-accent)]/60"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px] font-medium text-zinc-400">
                        PIN (6 dígitos)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={7}
                        value={hostPin}
                        onChange={(e) => setHostPin(e.target.value)}
                        placeholder="482910"
                        className="bodo-input h-10 w-full rounded-xl px-3 font-mono text-[13px] tracking-widest text-white placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none focus:ring-[var(--sc-accent)]/60"
                      />
                    </div>
                  </div>

                  {connectError && (
                    <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-[12px] text-red-200">
                      {connectError}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={isSyncBusy}
                      className="bg-accent accent-shadow inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-full px-5 py-2.5 text-[12.5px] font-bold text-white transition active:scale-95 disabled:opacity-50"
                    >
                      {isSyncBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Link2 className="h-4 w-4" />
                      )}
                      {isSyncBusy ? "Vinculando..." : "Vincular y sincronizar"}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 5. OPCIONES DE SINCRONIZACIÓN Y CONTINUIDAD */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <h3 className="text-[15px] font-bold text-white">
          Opciones de sincronización y continuidad
        </h3>
        <p className="mt-0.5 text-[12px] text-zinc-400">
          Elige cómo se comportan tus dispositivos vinculados y qué datos se mantienen sincronizados.
        </p>

        <div className="mt-3 divide-y divide-white/[0.06]">
          <MiniToggle
            checked={syncConfig.autoStartConnect}
            onChange={(v) => updateSyncConfig({ autoStartConnect: v })}
            label="Activar Bodo Connect automáticamente al abrir"
            description="Permite que tu PC y tu teléfono se detecten solos al estar en el mismo Wi-Fi."
          />
          <MiniToggle
            checked={syncConfig.autoSyncLibrary}
            onChange={(v) => updateSyncConfig({ autoSyncLibrary: v })}
            label="Auto-sincronizar playlists y Me gusta en segundo plano"
            description="Cada vez que agregues, edites o borres una canción, se actualiza en tu otro dispositivo."
          />
          <MiniToggle
            checked={syncConfig.handoffPauseSource}
            onChange={(v) => updateSyncConfig({ handoffPauseSource: v })}
            label="Pausar el otro dispositivo al transferir música"
            description="Al continuar una canción en tu PC o teléfono, el origen se pausa automáticamente."
          />
          <MiniToggle
            checked={syncConfig.handoffAutoAccept}
            onChange={(v) => updateSyncConfig({ handoffAutoAccept: v })}
            label="Aceptar transferencias de música al instante"
            description="Reproduce automáticamente aquí cuando envíes audio desde tu otro dispositivo vinculado."
          />
        </div>

        <div className="mt-4 border-t border-white/[0.06] pt-3.5">
          <p className="mb-2.5 text-[11.5px] font-semibold tracking-wider text-zinc-400 uppercase">
            Qué datos sincronizar
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { key: "syncPlaylists", label: "Playlists" },
                { key: "syncLikes", label: "Me gusta" },
                { key: "syncHistory", label: "Historial" },
                { key: "syncPinnedVersions", label: "Versiones YT guardadas" },
                { key: "syncAppearance", label: "Diseño, colores y EQ" },
              ] as const
            ).map((item) => {
              const active = syncConfig[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => updateSyncConfig({ [item.key]: !active })}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold ring-1 transition active:scale-95 ${
                    active
                      ? "accent-soft-bg text-white ring-[var(--sc-accent)]/55"
                      : "bg-white/[0.03] text-zinc-400 ring-white/[0.08] hover:text-zinc-200"
                  }`}
                >
                  {active && <Check className="text-accent-soft h-3.5 w-3.5" strokeWidth={3} />}
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 6. RESPALDO PORTÁTIL (.bodo.json) */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <h3 className="text-[15px] font-bold text-white">
          Respaldo portátil (.bodo.json)
        </h3>
        <p className="mt-0.5 text-[12px] text-zinc-400">
          Si no estás en el mismo Wi-Fi, exporta tus playlists y Me gusta a un archivo y ábrelo en tu otro dispositivo.
        </p>

        <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportBackup}
            className="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95"
          >
            <Download className="h-4 w-4" />
            Exportar respaldo
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95"
          >
            <Upload className="h-4 w-4" />
            Importar respaldo
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.bodo,application/json"
            onChange={(e) => void handleImportFileChange(e)}
            className="hidden"
          />
        </div>
      </section>
    </div>
  );
}
