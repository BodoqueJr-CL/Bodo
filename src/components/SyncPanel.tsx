import {
  ArrowLeftRight,
  Camera,
  Check,
  Copy,
  Download,
  Laptop,
  Loader2,
  QrCode,
  Radio,
  RefreshCw,
  Smartphone,
  Upload,
  Wifi,
  X,
} from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import {
  parseBackupJson,
  parsePairCode,
  triggerBackupDownload,
} from "../services/sync";
import { usePlayerStore } from "../stores/usePlayerStore";
import type { SyncMode } from "../types/music";

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

function getBarcodeDetector(): BarcodeDetectorCtor | null {
  const win = window as unknown as { BarcodeDetector?: BarcodeDetectorCtor };
  return typeof win.BarcodeDetector === "function" ? win.BarcodeDetector : null;
}

export function SyncPanel() {
  const syncServerInfo = usePlayerStore((s) => s.syncServerInfo);
  const isSyncBusy = usePlayerStore((s) => s.isSyncBusy);
  const lastSyncSummary = usePlayerStore((s) => s.lastSyncSummary);
  const appInfo = usePlayerStore((s) => s.appInfo);
  const playlistsCount = usePlayerStore((s) => s.playlists.length);
  const likesCount = usePlayerStore((s) => s.likedTracks.length);
  const pinnedCount = usePlayerStore(
    (s) => Object.keys(s.pinnedYouTubeVersions).length,
  );

  const startLanSyncHost = usePlayerStore((s) => s.startLanSyncHost);
  const stopLanSyncHost = usePlayerStore((s) => s.stopLanSyncHost);
  const refreshLanSyncStatus = usePlayerStore((s) => s.refreshLanSyncStatus);
  const syncWithPeer = usePlayerStore((s) => s.syncWithPeer);
  const applyIncomingSyncPayload = usePlayerStore(
    (s) => s.applyIncomingSyncPayload,
  );
  const exportSyncBackup = usePlayerStore((s) => s.exportSyncBackup);
  const showToast = usePlayerStore((s) => s.showToast);

  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [includeSettings, setIncludeSettings] = useState(true);
  const [mode, setMode] = useState<SyncMode>("merge");

  const [pairInput, setPairInput] = useState("");
  const [hostIp, setHostIp] = useState("");
  const [hostPort, setHostPort] = useState("47821");
  const [hostPin, setHostPin] = useState("");
  const [connectError, setConnectError] = useState<string | null>(null);

  // Camera QR Scanner state (supported on Android WebView & Chromium via BarcodeDetector)
  const [isScanningQr, setIsScanningQr] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isAndroid = appInfo?.os?.toLowerCase() === "android";

  useEffect(() => {
    void refreshLanSyncStatus();
  }, [refreshLanSyncStatus]);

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
        "El escáner de cámara no está disponible aquí. Pega el código o escribe la IP y el PIN.",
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
        "No se pudo acceder a la cámara. Puedes escribir la IP y el PIN manualmente.",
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
      showToast("Código de enlace copiado", "success");
    } catch {
      showToast("No se pudo copiar al portapapeles", "error");
    }
  };

  const handleConnectSubmit = async (e: React.FormEvent) => {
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

    const ok = await syncWithPeer(
      targetHost,
      targetPort,
      targetPin,
      mode,
      includeSettings,
    );
    if (!ok) {
      setConnectError(
        "No se pudo completar la sincronización. Verifica que ambos estén en el mismo Wi-Fi y que el PIN sea correcto.",
      );
    }
  };

  const handleExportBackup = () => {
    const payload = exportSyncBackup(includeSettings);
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
        mode === "push" ? "merge" : mode,
        includeSettings,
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

  return (
    <div className="flex flex-col gap-4">
      {/* Resumen de biblioteca sincronizable */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="accent-soft-bg text-accent-soft flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
              {isAndroid ? (
                <Smartphone className="h-5 w-5" />
              ) : (
                <Laptop className="h-5 w-5" />
              )}
            </div>
            <div>
              <h3 className="text-[15px] font-bold text-white">
                Sincronizar PC ↔ Android
              </h3>
              <p className="text-[12px] text-zinc-400">
                Directo por tu Wi-Fi local (sin cuentas ni servidores) o mediante archivo .bodo.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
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
          </div>
        </div>

        {lastSyncSummary && (
          <div className="mt-3.5 flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3.5 py-2 text-[12px] text-emerald-200 ring-1 ring-emerald-500/25">
            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span>{lastSyncSummary}</span>
          </div>
        )}
      </section>

      {/* 1. Modo Host: Compartir este dispositivo por Wi-Fi */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-[15px] font-bold text-white">
              <Wifi className="text-accent-soft h-4 w-4" />
              Paso 1 · Compartir este dispositivo
            </h3>
            <p className="mt-0.5 text-[12.5px] text-zinc-400">
              Actívalo aquí y escanéalo o ingresa el código en tu otro dispositivo conectado al mismo Wi-Fi.
            </p>
          </div>

          <button
            type="button"
            disabled={isSyncBusy}
            onClick={() =>
              syncServerInfo?.running
                ? void stopLanSyncHost()
                : void startLanSyncHost(includeSettings)
            }
            className={`inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-[12.5px] font-bold transition active:scale-95 disabled:opacity-50 ${
              syncServerInfo?.running
                ? "bg-red-500/15 text-red-200 ring-1 ring-red-500/35 hover:bg-red-500/25"
                : "bg-accent accent-shadow text-white"
            }`}
          >
            {isSyncBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Radio className="h-3.5 w-3.5" />
            )}
            {syncServerInfo?.running ? "Detener" : "Activar Wi-Fi Sync"}
          </button>
        </div>

        {syncServerInfo?.running && (
          <div className="mt-4 flex flex-col items-center gap-5 rounded-2xl bg-black/30 p-4 ring-1 ring-white/[0.08] sm:flex-row sm:items-center">
            <div className="flex h-[156px] w-[156px] shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white p-2 shadow-xl">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt="Código QR de sincronización Bodo"
                  className="h-full w-full object-contain"
                />
              ) : (
                <QrCode className="h-14 w-14 text-zinc-800" />
              )}
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-2.5 text-center sm:text-left">
              <div className="inline-flex w-fit items-center gap-1.5 self-center rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30 sm:self-start">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                Escuchando en tu red Wi-Fi
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="rounded-xl bg-white/[0.04] px-3 py-2 ring-1 ring-white/[0.07]">
                  <p className="text-[10.5px] font-semibold tracking-wider text-zinc-400 uppercase">
                    IP y puerto
                  </p>
                  <p className="mt-0.5 font-mono text-[14px] font-bold text-white">
                    {syncServerInfo.ip}:{syncServerInfo.port}
                  </p>
                </div>

                <div className="rounded-xl bg-white/[0.04] px-3 py-2 ring-1 ring-white/[0.07]">
                  <p className="text-[10.5px] font-semibold tracking-wider text-zinc-400 uppercase">
                    PIN de 6 dígitos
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
                  {copied ? "Copiado" : "Copiar código completo"}
                </button>
                <span className="text-[11px] text-zinc-500">
                  Si Windows pregunta por Firewall, permite Red Privada.
                </span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 2. Modo Cliente: Conectar al otro dispositivo */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-[15px] font-bold text-white">
              <ArrowLeftRight className="text-accent-soft h-4 w-4" />
              Paso 2 · Conectar a otro dispositivo
            </h3>
            <p className="mt-0.5 text-[12.5px] text-zinc-400">
              Pega el código, escanea el QR o escribe la IP y PIN que aparecen en tu PC o Android.
            </p>
          </div>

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
          <div className="relative mt-4 overflow-hidden rounded-2xl bg-black ring-1 ring-white/15">
            <video
              ref={videoRef}
              playsInline
              muted
              className="h-56 w-full object-cover"
            />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-36 w-36 rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
            </div>
            <p className="absolute right-0 bottom-2 left-0 text-center text-[11.5px] font-medium text-white drop-shadow">
              Apunta al código QR de Bodo en el otro dispositivo
            </p>
          </div>
        )}

        <form onSubmit={(e) => void handleConnectSubmit(e)} className="mt-4 flex flex-col gap-3.5">
          {/* Código rápido */}
          <div>
            <label className="mb-1 block text-[11.5px] font-medium text-zinc-400">
              Código rápido (opcional)
            </label>
            <input
              type="text"
              value={pairInput}
              onChange={(e) => applyParsedCode(e.target.value)}
              placeholder="Ej. bodo://192.168.1.42:47821/482910"
              className="bodo-input h-10 w-full rounded-xl px-3.5 font-mono text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none focus:ring-[var(--sc-accent)]/60"
            />
          </div>

          {/* Campos manuales */}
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

          {/* Modo de sincronización */}
          <div className="flex flex-col gap-2 pt-1">
            <span className="text-[11.5px] font-medium text-zinc-400">
              Dirección de sincronización
            </span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  {
                    id: "merge",
                    label: "Combinar ambos",
                    desc: "Bidireccional sin perder nada",
                  },
                  {
                    id: "push",
                    label: "Enviar a otro",
                    desc: "Copia este dispositivo al otro",
                  },
                  {
                    id: "pull",
                    label: "Recibir aquí",
                    desc: "Trae todo del otro dispositivo",
                  },
                ] as const
              ).map((opt) => {
                const active = mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMode(opt.id)}
                    className={`flex flex-col items-start rounded-xl px-3.5 py-2.5 text-left ring-1 transition ${
                      active
                        ? "accent-soft-bg ring-[var(--sc-accent)]/60 text-white"
                        : "bg-white/[0.02] text-zinc-300 ring-white/[0.06] hover:bg-white/[0.05]"
                    }`}
                  >
                    <span className="text-[12.5px] font-semibold">{opt.label}</span>
                    <span className="mt-0.5 text-[11px] text-zinc-400">{opt.desc}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px] text-zinc-300 select-none">
            <input
              type="checkbox"
              checked={includeSettings}
              onChange={(e) => setIncludeSettings(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--sc-accent)]"
            />
            Incluir diseño, colores personalizados y ecualizador
          </label>

          {connectError && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-[12px] text-red-200">
              {connectError}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSyncBusy}
              className="bg-accent accent-shadow inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-full px-5 py-2.5 text-[13px] font-bold text-white transition active:scale-95 disabled:opacity-50"
            >
              {isSyncBusy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              {isSyncBusy ? "Sincronizando..." : "Sincronizar ahora"}
            </button>
          </div>
        </form>
      </section>

      {/* 3. Respaldo portátil (.bodo.json) */}
      <section className="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
        <h3 className="text-[15px] font-bold text-white">
          Respaldo portátil (.bodo.json)
        </h3>
        <p className="mt-0.5 text-[12.5px] text-zinc-400">
          Útil si no estás en el mismo Wi-Fi: exporta tus playlists, Me gusta, historial y ajustes y ábrelo en tu otro dispositivo.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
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
