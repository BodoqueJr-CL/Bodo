<script lang="ts">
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
  } from "@lucide/svelte";
  import QRCode from "qrcode";
  import { currentLocaleTag, t } from "../i18n/i18n.svelte";
  import { formatDuration, resolveThumbnailSrc } from "../services/soundcloud";
  import {
    parseBackupJson,
    parsePairCode,
    triggerBackupDownload,
  } from "../services/sync";
  import { player } from "../stores/player.svelte";
  import type { SyncMode } from "../types/music";
  import SmoothSlider from "./SmoothSlider.svelte";

  interface BarcodeDetectorLike {
    detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
  }

  type BarcodeDetectorCtor = new (options?: {
    formats?: string[];
  }) => BarcodeDetectorLike;

  function getBarcodeDetector(): BarcodeDetectorCtor | null {
    const win = window as unknown as { BarcodeDetector?: BarcodeDetectorCtor };
    return typeof win.BarcodeDetector === "function"
      ? win.BarcodeDetector
      : null;
  }

  function isMobileOs(os: string): boolean {
    const lower = (os || "").toLowerCase();
    return lower.includes("android") || lower.includes("ios");
  }

  function formatRelativeTime(ts: number | null | undefined): string {
    if (!ts) return t("sync.neverSynced");
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return t("sync.justNow");
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return t("sync.minsAgo", { n: diffMin });
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return t("sync.hrsAgo", { n: diffHr });
    return new Date(ts).toLocaleDateString(currentLocaleTag());
  }

  function autofocus(node: HTMLInputElement) {
    queueMicrotask(() => node.focus());
  }

  let editingName = $state(false);
  let nameDraft = $state(player.syncConfig.deviceName);
  let pairingPeerId = $state<string | null>(null);
  let pairingPin = $state("");
  let showManualPair = $state(player.pairedDevices.length === 0);
  let manualTab = $state<"show-qr" | "enter-code">("show-qr");
  let qrDataUrl = $state<string | null>(null);
  let copied = $state(false);
  let pairInput = $state("");
  let hostIp = $state("");
  let hostPort = $state("47821");
  let hostPin = $state("");
  let connectError = $state<string | null>(null);
  let deviceSyncModes = $state<Record<string, SyncMode>>({});

  let isScanningQr = $state(false);
  let videoEl = $state<HTMLVideoElement | null>(null);
  let mediaStream: MediaStream | null = null;
  let scanTimer: ReturnType<typeof setInterval> | null = null;
  let fileInputEl = $state<HTMLInputElement | null>(null);

  const isAndroid = $derived(player.appInfo?.os?.toLowerCase() === "android");
  const canSendCurrentTrack = $derived(
    Boolean(player.currentTrack && !player.currentTrack.isLocal),
  );
  const pinnedCount = $derived(
    Object.keys(player.pinnedYouTubeVersions).length,
  );
  const unpairedDiscovered = $derived.by(() => {
    const ids = new Set(player.pairedDevices.map((d) => d.deviceId));
    return player.discoveredPeers.filter((p) => !ids.has(p.deviceId));
  });

  $effect(() => {
    nameDraft = player.syncConfig.deviceName;
  });

  $effect(() => {
    void player.refreshLanSyncStatus().then(() => void player.scanLanPeers(false));
  });

  $effect(() => {
    const code = player.syncServerInfo?.pairCode;
    if (!code) {
      qrDataUrl = null;
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(code, {
      width: 240,
      margin: 2,
      color: { dark: "#090a0f", light: "#ffffff" },
    })
      .then((url) => {
        if (!cancelled) qrDataUrl = url;
      })
      .catch(() => {
        if (!cancelled) qrDataUrl = null;
      });
    return () => {
      cancelled = true;
    };
  });

  function stopQrScanner() {
    if (scanTimer !== null) {
      clearInterval(scanTimer);
      scanTimer = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((tr) => tr.stop());
      mediaStream = null;
    }
    isScanningQr = false;
  }

  $effect(() => () => stopQrScanner());

  function applyParsedCode(raw: string) {
    pairInput = raw;
    const parsed = parsePairCode(raw);
    if (parsed) {
      hostIp = parsed.host;
      hostPort = String(parsed.port);
      hostPin = parsed.pin;
      connectError = null;
    }
  }

  async function handleStartQrScan() {
    const Detector = getBarcodeDetector();
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      player.showToast(
        "El escáner de cámara no está disponible aquí. Usa la detección automática o pega el código.",
        "info",
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
      });
      mediaStream = stream;
      isScanningQr = true;
      requestAnimationFrame(() => {
        if (videoEl) {
          videoEl.srcObject = stream;
          void videoEl.play().catch(() => {});
        }
      });
      const detector = new Detector({ formats: ["qr_code"] });
      scanTimer = setInterval(async () => {
        if (!videoEl || videoEl.readyState < 2) return;
        try {
          const codes = await detector.detect(videoEl);
          const found = codes.find(
            (c) => c.rawValue && parsePairCode(c.rawValue),
          );
          if (found?.rawValue) {
            applyParsedCode(found.rawValue);
            stopQrScanner();
            player.showToast("Código QR detectado", "success");
          }
        } catch {
          // Keep scanning frames.
        }
      }, 320);
    } catch {
      stopQrScanner();
      player.showToast(
        "No se pudo acceder a la cámara. Puedes elegir el dispositivo detectado o ingresar el PIN manualmente.",
        "error",
      );
    }
  }

  async function handleCopyPairCode() {
    const code = player.syncServerInfo?.pairCode;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
      setTimeout(() => (copied = false), 1800);
      player.showToast("Código de vinculación copiado", "success");
    } catch {
      player.showToast("No se pudo copiar al portapapeles", "error");
    }
  }

  function handleSaveDeviceName() {
    const clean = nameDraft.trim();
    if (clean) {
      player.updateSyncConfig({ deviceName: clean });
    } else {
      nameDraft = player.syncConfig.deviceName;
    }
    editingName = false;
  }

  async function handleManualPairSubmit(e: SubmitEvent) {
    e.preventDefault();
    connectError = null;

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
      connectError = "Escribe la IP del otro dispositivo o pega el código.";
      return;
    }
    if (targetPin.length !== 6 || !/^\d{6}$/.test(targetPin)) {
      connectError = "El PIN debe tener exactamente 6 dígitos.";
      return;
    }

    const paired = await player.pairWithDevice(
      targetHost,
      targetPort,
      targetPin,
      true,
    );
    if (paired) {
      pairInput = "";
      hostPin = "";
      showManualPair = false;
    } else {
      connectError =
        "No se pudo vincular. Verifica que ambos estén en el mismo Wi-Fi, con Bodo Connect activo y el PIN correcto.";
    }
  }

  async function handleQuickPairDiscovered(peerIp: string, peerPort: number) {
    const cleanPin = pairingPin.replace(/\s+/g, "").trim();
    if (cleanPin.length !== 6 || !/^\d{6}$/.test(cleanPin)) {
      player.showToast(
        "Ingresa el PIN de 6 dígitos que aparece en ese dispositivo.",
        "error",
      );
      return;
    }
    const paired = await player.pairWithDevice(peerIp, peerPort, cleanPin, true);
    if (paired) {
      pairingPeerId = null;
      pairingPin = "";
    }
  }

  function handleExportBackup() {
    const payload = player.exportSyncBackup();
    triggerBackupDownload(payload);
    player.showToast(
      `Respaldo exportado (${payload.playlists.length} playlists · ${payload.likedTracks.length} Me gusta)`,
      "success",
    );
  }

  async function handleImportFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const payload = parseBackupJson(text);
      const stats = player.applyIncomingSyncPayload(
        payload,
        "merge",
        player.syncConfig.syncAppearance,
        file.name,
      );
      player.showToast(
        `Respaldo importado: ${stats.playlists} playlists · ${stats.likes} Me gusta`,
        "success",
      );
    } catch (err) {
      player.showToast(
        err instanceof Error ? err.message : "No se pudo leer el archivo.",
        "error",
      );
    }
  }
</script>

{#snippet miniToggle(
  checked: boolean,
  onChange: (next: boolean) => void,
  label: string,
  description?: string,
)}
  <div class="flex items-center justify-between gap-4 py-2.5">
    <div class="min-w-0">
      <p class="text-[13px] font-medium text-zinc-100">{label}</p>
      {#if description}
        <p class="mt-0.5 text-[11.5px] text-zinc-400">{description}</p>
      {/if}
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onclick={() => onChange(!checked)}
      class="relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 {checked
        ? 'bg-accent'
        : 'bg-white/[0.14] hover:bg-white/[0.2]'}"
    >
      <span
        class="absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] {checked
          ? 'translate-x-5'
          : 'translate-x-0'}"
      ></span>
    </button>
  </div>
{/snippet}

<div class="flex flex-col gap-4">
  <!-- 1. CABECERA DE BODO CONNECT -->
  <section class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="flex min-w-0 items-center gap-3">
        <div class="accent-soft-bg text-accent-soft flex h-11 w-11 shrink-0 items-center justify-center rounded-xl">
          {#if isAndroid}
            <Smartphone class="h-5 w-5" />
          {:else}
            <Laptop class="h-5 w-5" />
          {/if}
        </div>
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            {#if editingName}
              <form
                onsubmit={(e) => {
                  e.preventDefault();
                  handleSaveDeviceName();
                }}
                class="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  bind:value={nameDraft}
                  maxlength={32}
                  use:autofocus
                  onblur={handleSaveDeviceName}
                  class="bodo-input h-7 w-40 rounded-lg px-2 text-[13px] font-bold text-white ring-1 ring-[var(--sc-accent)]/60 outline-none"
                />
                <button
                  type="submit"
                  class="rounded-md bg-white/10 p-1 text-emerald-300"
                  aria-label={t("sync.saveName")}
                >
                  <Check class="h-3.5 w-3.5" />
                </button>
              </form>
            {:else}
              <h3 class="truncate text-[15px] font-bold text-white">
                {player.syncConfig.deviceName}
              </h3>
              <button
                type="button"
                onclick={() => (editingName = true)}
                title={t("sync.renameDevice")}
                class="rounded-md p-1 text-zinc-500 transition hover:bg-white/[0.07] hover:text-zinc-200"
              >
                <Edit3 class="h-3.5 w-3.5" />
              </button>
            {/if}

            {#if player.syncServerInfo?.running}
              <span class="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
                <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400"></span>
                Bodo Connect · {player.syncServerInfo.ip}
              </span>
            {:else}
              <span class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[10.5px] font-semibold text-zinc-400 ring-1 ring-white/[0.08]">
                <WifiOff class="h-3 w-3" />
                {t("sync.disabled")}
              </span>
            {/if}
          </div>

          <p class="mt-0.5 text-[12px] text-zinc-400">
            {t("sync.headerSubtitle")}
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={player.isScanningPeers}
          onclick={() => void player.scanLanPeers(false)}
          class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3.5 py-2 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.14] active:scale-95 disabled:opacity-50"
        >
          <Radar
            class="h-3.5 w-3.5 {player.isScanningPeers
              ? 'animate-spin text-accent-soft'
              : ''}"
          />
          {player.isScanningPeers ? t("sync.scanning") : t("sync.scanWifi")}
        </button>

        <button
          type="button"
          disabled={player.isSyncBusy}
          onclick={() =>
            player.syncServerInfo?.running
              ? void player.stopLanSyncHost()
              : void player.startLanSyncHost(false)}
          class="inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold transition active:scale-95 disabled:opacity-50 {player
            .syncServerInfo?.running
            ? 'bg-red-500/15 text-red-200 ring-1 ring-red-500/30 hover:bg-red-500/25'
            : 'bg-accent accent-shadow text-white'}"
        >
          <Power class="h-3.5 w-3.5" />
          {player.syncServerInfo?.running ? t("sync.pause") : t("sync.enable")}
        </button>
      </div>
    </div>

    <div class="mt-3.5 flex flex-wrap items-center gap-2 text-[11.5px]">
      <span class="rounded-full bg-white/[0.05] px-2.5 py-1 text-zinc-200 ring-1 ring-white/[0.07]">
        {t("sync.playlistsCount", { count: player.playlists.length })}
      </span>
      <span class="rounded-full bg-white/[0.05] px-2.5 py-1 text-zinc-200 ring-1 ring-white/[0.07]">
        {t("sync.likesCount", { count: player.likedTracks.length })}
      </span>
      {#if pinnedCount > 0}
        <span class="rounded-full bg-white/[0.05] px-2.5 py-1 text-zinc-200 ring-1 ring-white/[0.07]">
          {t("sync.pinnedCount", { count: pinnedCount })}
        </span>
      {/if}
      {#if player.syncServerInfo?.running}
        {@const pin = player.syncServerInfo.pin}
        <span class="ml-auto font-mono text-[11.5px] font-semibold text-zinc-300">
          {t("sync.currentPin")}
          <strong class="text-accent-soft tracking-wider">
            {pin.slice(0, 3)} {pin.slice(3)}
          </strong>
        </span>
      {/if}
    </div>

    {#if player.lastSyncSummary}
      <div class="mt-3 flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3.5 py-2 text-[12px] text-emerald-200 ring-1 ring-emerald-500/25">
        <Check class="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <span>{player.lastSyncSummary}</span>
      </div>
    {/if}
  </section>

  <!-- 2. DISPOSITIVOS VINCULADOS -->
  <section class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <div class="flex items-center justify-between gap-3">
      <div>
        <h3 class="flex items-center gap-2 text-[15px] font-bold text-white">
          <ArrowLeftRight class="text-accent-soft h-4 w-4" />
          {t("sync.pairedTitle")}
        </h3>
        <p class="mt-0.5 text-[12px] text-zinc-400">
          {t("sync.pairedSubtitle")}
        </p>
      </div>
      {#if player.pairedDevices.length > 0}
        <span class="shrink-0 rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-semibold text-zinc-300">
          {player.pairedDevices.length}
        </span>
      {/if}
    </div>

    {#if player.pairedDevices.length === 0}
      <div class="mt-4 rounded-xl border border-dashed border-white/[0.1] bg-black/20 px-4 py-6 text-center">
        <Wifi class="mx-auto mb-2 h-6 w-6 text-zinc-500" />
        <p class="text-[13px] font-semibold text-zinc-200">
          {t("sync.pairedEmptyTitle")}
        </p>
        <p class="mt-1 text-[12px] text-zinc-400">
          {t("sync.pairedEmptyBody")}
        </p>
      </div>
    {:else}
      <div class="mt-4 flex flex-col gap-3">
        {#each player.pairedDevices as dev (dev.deviceId)}
          {@const live = player.peerLiveStates[dev.deviceId]}
          {@const isOnline = Boolean(live?.online)}
          {@const remotePlayback = live?.playback ?? null}
          {@const remoteTrack = remotePlayback?.track ?? null}
          {@const remoteArt = resolveThumbnailSrc(remoteTrack?.artworkUrl)}
          {@const isBusyHere = player.handoffBusyDeviceId === dev.deviceId}
          {@const selectedMode = deviceSyncModes[dev.deviceId] ?? "merge"}
          <div
            class="rounded-2xl p-3.5 sm:p-4 ring-1 transition {isOnline
              ? 'bg-white/[0.035] ring-emerald-500/25'
              : 'bg-black/20 ring-white/[0.06] opacity-80'}"
          >
            <div class="flex flex-wrap items-center justify-between gap-2.5">
              <div class="flex min-w-0 items-center gap-3">
                <div
                  class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl {isOnline
                    ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                    : 'bg-white/[0.06] text-zinc-400'}"
                >
                  {#if isMobileOs(live?.os || dev.os)}
                    <Smartphone class="h-5 w-5" />
                  {:else}
                    <Laptop class="h-5 w-5" />
                  {/if}
                </div>
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-2">
                    <p class="truncate text-[14px] font-bold text-white">
                      {live?.deviceName || dev.deviceName}
                    </p>
                    <span
                      class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold {isOnline
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-white/[0.06] text-zinc-400'}"
                    >
                      <span
                        class="h-1.5 w-1.5 rounded-full {isOnline
                          ? 'bg-emerald-400'
                          : 'bg-zinc-500'}"
                      ></span>
                      {isOnline ? t("sync.online") : t("sync.offline")}
                    </span>
                  </div>
                  <p class="mt-0.5 truncate text-[11.5px] text-zinc-400">
                    {live?.os || dev.os} · {live?.ip || dev.lastIp}
                    {#if isOnline && live}
                      · {t("sync.playlistsCount", { count: live.playlistsCount })} · {t("sync.likesCount", { count: live.likesCount })}
                    {:else}
                      · {formatRelativeTime(dev.lastSyncAt)}
                    {/if}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onclick={() => void player.unpairDevice(dev.deviceId)}
                title={t("sync.unpair")}
                aria-label={t("sync.unpair")}
                class="rounded-full p-2 text-zinc-500 transition hover:bg-red-500/15 hover:text-red-300"
              >
                <Trash2 class="h-4 w-4" />
              </button>
            </div>

            {#if isOnline && remoteTrack && remotePlayback}
              <div class="mt-3 rounded-xl bg-black/35 p-3 ring-1 ring-white/[0.07]">
                <div class="flex items-center gap-3">
                  <div class="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-zinc-800 ring-1 ring-white/10">
                    {#if remoteArt}
                      <img
                        src={remoteArt}
                        alt={remoteTrack.title}
                        class="h-full w-full object-cover"
                      />
                    {:else}
                      <div class="flex h-full w-full items-center justify-center text-zinc-500">
                        <Disc3 class="h-4 w-4" />
                      </div>
                    {/if}
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5">
                      <span class="text-accent-soft text-[10px] font-bold tracking-wider uppercase">
                        {remotePlayback.isPlaying
                          ? t("sync.playingThere")
                          : t("sync.pausedThere")}
                      </span>
                      <span class="text-[10.5px] tabular-nums text-zinc-400">
                        · {formatDuration(remotePlayback.positionMs)} / {formatDuration(remotePlayback.durationMs)}
                      </span>
                    </div>
                    <p class="truncate text-[13px] font-semibold text-white">
                      {remoteTrack.title}
                    </p>
                    <p class="truncate text-[11.5px] text-zinc-400">
                      {remoteTrack.artist}
                    </p>
                  </div>

                  <div class="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onclick={() =>
                        void player.controlRemoteDevice(dev.deviceId, "prev")}
                      title={t("sync.prevThere")}
                      class="rounded-full p-1.5 text-zinc-300 transition hover:bg-white/10 hover:text-white active:scale-90"
                    >
                      <SkipBack class="h-4 w-4 fill-current" />
                    </button>
                    <button
                      type="button"
                      onclick={() =>
                        void player.controlRemoteDevice(dev.deviceId, "toggle")}
                      title={remotePlayback.isPlaying
                        ? t("sync.pauseThere")
                        : t("sync.playThere")}
                      class="flex h-8 w-8 items-center justify-center rounded-full bg-white text-zinc-950 shadow transition active:scale-90"
                    >
                      {#if remotePlayback.isPlaying}
                        <Pause class="h-3.5 w-3.5 fill-current" />
                      {:else}
                        <Play class="h-3.5 w-3.5 translate-x-[1px] fill-current" />
                      {/if}
                    </button>
                    <button
                      type="button"
                      onclick={() =>
                        void player.controlRemoteDevice(dev.deviceId, "next")}
                      title={t("sync.nextThere")}
                      class="rounded-full p-1.5 text-zinc-300 transition hover:bg-white/10 hover:text-white active:scale-90"
                    >
                      <SkipForward class="h-4 w-4 fill-current" />
                    </button>
                  </div>
                </div>

                <div class="mt-2.5 flex items-center gap-2.5 border-t border-white/[0.06] pt-2">
                  <Volume2 class="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                  <span class="text-[11px] text-zinc-400">
                    {t("sync.remoteVolume")}
                  </span>
                  <SmoothSlider
                    value={remotePlayback.volume ?? 0.72}
                    min={0}
                    max={1}
                    step={0.02}
                    ariaLabel={`Volumen de ${dev.deviceName}`}
                    formatTooltip={(v) => `${Math.round(v * 100)}%`}
                    onChange={(val) =>
                      void player.controlRemoteDevice(
                        dev.deviceId,
                        "volume",
                        val,
                      )}
                    class="flex-1"
                  />
                  <span class="w-8 text-right text-[11px] tabular-nums text-zinc-400">
                    {Math.round((remotePlayback.volume ?? 0.72) * 100)}%
                  </span>
                </div>
              </div>
            {/if}

            {#if isOnline}
              <div class="mt-3 flex flex-wrap items-center gap-2">
                {#if remoteTrack}
                  <button
                    type="button"
                    disabled={isBusyHere}
                    onclick={() => void player.continueFromDevice(dev.deviceId)}
                    class="bg-accent accent-shadow inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] font-bold text-white transition active:scale-95 disabled:opacity-50"
                  >
                    {#if isBusyHere}
                      <Loader2 class="h-3.5 w-3.5 animate-spin" />
                    {:else}
                      <ArrowDownToLine class="h-3.5 w-3.5" />
                    {/if}
                    {t("sync.continueHere")}
                  </button>
                {/if}

                <button
                  type="button"
                  disabled={isBusyHere || !canSendCurrentTrack}
                  title={canSendCurrentTrack
                    ? `Continuar "${player.currentTrack?.title}" en ${dev.deviceName}`
                    : "Reproduce una canción de Spotify, SoundCloud o YouTube para enviarla"}
                  onclick={() => void player.handoffToDevice(dev.deviceId)}
                  class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.1] px-3.5 py-2 text-[12px] font-semibold text-white transition hover:bg-white/[0.16] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {#if isBusyHere}
                    <Loader2 class="h-3.5 w-3.5 animate-spin" />
                  {:else}
                    <Send class="h-3.5 w-3.5" />
                  {/if}
                  {t("sync.sendThere")}
                </button>
              </div>

              <div class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
                <div class="flex items-center gap-1 rounded-full bg-black/30 p-0.5 ring-1 ring-white/[0.06]">
                  {#each [
                    { id: "merge" as const, label: t("sync.modeMerge") },
                    { id: "push" as const, label: t("sync.modePush") },
                    { id: "pull" as const, label: t("sync.modePull") },
                  ] as opt (opt.id)}
                    <button
                      type="button"
                      onclick={() => {
                        deviceSyncModes = {
                          ...deviceSyncModes,
                          [dev.deviceId]: opt.id,
                        };
                      }}
                      class="rounded-full px-2.5 py-1 text-[11px] font-semibold transition {selectedMode ===
                      opt.id
                        ? 'bg-white/[0.14] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'}"
                    >
                      {opt.label}
                    </button>
                  {/each}
                </div>

                <button
                  type="button"
                  disabled={player.isSyncBusy}
                  onclick={() =>
                    void player.syncWithPairedDevice(
                      dev.deviceId,
                      selectedMode,
                      false,
                    )}
                  class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.16] active:scale-95 disabled:opacity-50"
                >
                  {#if player.isSyncBusy}
                    <Loader2 class="h-3.5 w-3.5 animate-spin" />
                  {:else if selectedMode === "push"}
                    <ArrowUpFromLine class="h-3.5 w-3.5" />
                  {:else if selectedMode === "pull"}
                    <ArrowDownToLine class="h-3.5 w-3.5" />
                  {:else}
                    <RefreshCw class="h-3.5 w-3.5" />
                  {/if}
                  {t("sync.syncPlaylists")}
                </button>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </section>

  <!-- 3. DISPOSITIVOS DETECTADOS AUTOMÁTICAMENTE -->
  {#if unpairedDiscovered.length > 0}
    <section class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-[var(--sc-accent)]/30">
      <div>
        <h3 class="flex items-center gap-2 text-[15px] font-bold text-white">
          <Radar class="text-accent-soft h-4 w-4" />
          {t("sync.foundWifiTitle")}
        </h3>
        <p class="mt-0.5 text-[12px] text-zinc-400">
          {t("sync.foundWifiSubtitle")}
        </p>
      </div>

      <div class="mt-3.5 flex flex-col gap-2.5">
        {#each unpairedDiscovered as peer (peer.deviceId)}
          {@const isEnteringPin = pairingPeerId === peer.deviceId}
          <div class="rounded-xl bg-white/[0.035] p-3 ring-1 ring-white/[0.08]">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex min-w-0 items-center gap-3">
                <div class="accent-soft-bg text-accent-soft flex h-9 w-9 shrink-0 items-center justify-center rounded-xl">
                  {#if isMobileOs(peer.os)}
                    <Smartphone class="h-4.5 w-4.5" />
                  {:else}
                    <Laptop class="h-4.5 w-4.5" />
                  {/if}
                </div>
                <div class="min-w-0">
                  <p class="truncate text-[13.5px] font-bold text-white">
                    {peer.deviceName}
                  </p>
                  <p class="truncate text-[11.5px] text-zinc-400">
                    {peer.os} · {peer.ip} · {peer.playlistsCount} playlists{peer.nowPlayingTitle
                      ? ` · Sonando: ${peer.nowPlayingTitle}`
                      : ""}
                  </p>
                </div>
              </div>

              {#if !isEnteringPin}
                <button
                  type="button"
                  onclick={() => {
                    pairingPeerId = peer.deviceId;
                    pairingPin = "";
                  }}
                  class="bg-accent inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12px] font-bold text-white transition active:scale-95"
                >
                  <Link2 class="h-3.5 w-3.5" />
                  {t("sync.pair")}
                </button>
              {/if}
            </div>

            {#if isEnteringPin}
              <form
                onsubmit={(e) => {
                  e.preventDefault();
                  void handleQuickPairDiscovered(peer.ip, peer.port);
                }}
                class="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.07] pt-3"
              >
                <input
                  type="text"
                  inputmode="numeric"
                  maxlength={7}
                  use:autofocus
                  bind:value={pairingPin}
                  placeholder={t("sync.pinPlaceholder")}
                  class="bodo-input h-9 w-36 rounded-xl px-3 font-mono text-[13px] tracking-widest text-white placeholder-zinc-500 ring-1 ring-white/15 outline-none focus:ring-[var(--sc-accent)]/70"
                />
                <button
                  type="submit"
                  disabled={player.isSyncBusy}
                  class="bg-accent inline-flex h-9 items-center gap-1.5 rounded-xl px-4 text-[12px] font-bold text-white transition active:scale-95 disabled:opacity-50"
                >
                  {#if player.isSyncBusy}
                    <Loader2 class="h-3.5 w-3.5 animate-spin" />
                  {/if}
                  {t("sync.confirmAndSync")}
                </button>
                <button
                  type="button"
                  onclick={() => (pairingPeerId = null)}
                  class="h-9 rounded-xl px-2.5 text-[12px] text-zinc-400 hover:text-white"
                >
                  {t("common.cancel")}
                </button>
              </form>
            {/if}
          </div>
        {/each}
      </div>
    </section>
  {/if}

  <!-- 4. VINCULAR CON CÓDIGO QR O IP MANUAL -->
  <section class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <button
      type="button"
      onclick={() => (showManualPair = !showManualPair)}
      class="flex w-full items-center justify-between gap-3 text-left"
    >
      <div class="min-w-0">
        <h3 class="flex items-center gap-2 text-[15px] font-bold text-white">
          <QrCode class="text-accent-soft h-4 w-4" />
          {t("sync.manualTitle")}
        </h3>
        <p class="mt-0.5 text-[12px] text-zinc-400">
          {t("sync.manualSubtitle")}
        </p>
      </div>
      <ChevronDown
        class="h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-200 {showManualPair
          ? 'rotate-180'
          : ''}"
      />
    </button>

    {#if showManualPair}
      <div class="mt-4 border-t border-white/[0.06] pt-4">
        <div class="mb-4 flex w-fit gap-1 rounded-full bg-black/30 p-1 ring-1 ring-white/[0.06]">
          <button
            type="button"
            onclick={() => (manualTab = "show-qr")}
            class="rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition {manualTab ===
            'show-qr'
              ? 'bg-accent text-white'
              : 'text-zinc-400 hover:text-white'}"
          >
            {t("sync.showQrPin")}
          </button>
          <button
            type="button"
            onclick={() => (manualTab = "enter-code")}
            class="rounded-full px-3.5 py-1.5 text-[12px] font-semibold transition {manualTab ===
            'enter-code'
              ? 'bg-accent text-white'
              : 'text-zinc-400 hover:text-white'}"
          >
            {t("sync.scanOrIp")}
          </button>
        </div>

        {#if manualTab === "show-qr"}
          {#if player.syncServerInfo?.running}
            {@const srv = player.syncServerInfo}
            <div class="flex flex-col items-center gap-4 rounded-2xl bg-black/30 p-4 ring-1 ring-white/[0.08] sm:flex-row">
              <div class="flex h-[152px] w-[152px] shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white p-2 shadow-xl">
                {#if qrDataUrl}
                  <img
                    src={qrDataUrl}
                    alt="Código QR Bodo Connect"
                    class="h-full w-full object-contain"
                  />
                {:else}
                  <QrCode class="h-14 w-14 text-zinc-800" />
                {/if}
              </div>

              <div class="flex min-w-0 flex-1 flex-col gap-2.5 text-center sm:text-left">
                <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div class="rounded-xl bg-white/[0.04] px-3 py-2 ring-1 ring-white/[0.07]">
                    <p class="text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
                      {t("sync.ipPort")}
                    </p>
                    <p class="mt-0.5 font-mono text-[13.5px] font-bold text-white">
                      {srv.ip}:{srv.port}
                    </p>
                  </div>

                  <div class="rounded-xl bg-white/[0.04] px-3 py-2 ring-1 ring-white/[0.07]">
                    <p class="text-[10px] font-semibold tracking-wider text-zinc-400 uppercase">
                      {t("sync.pairPin")}
                    </p>
                    <p class="text-accent-soft mt-0.5 font-mono text-[16px] font-extrabold tracking-[0.2em]">
                      {srv.pin.slice(0, 3)} {srv.pin.slice(3)}
                    </p>
                  </div>
                </div>

                <div class="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                  <button
                    type="button"
                    onclick={() => void handleCopyPairCode()}
                    class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.15]"
                  >
                    {#if copied}
                      <Check class="h-3.5 w-3.5 text-emerald-400" />
                    {:else}
                      <Copy class="h-3.5 w-3.5" />
                    {/if}
                    {copied ? t("sync.copied") : t("sync.copyCode")}
                  </button>
                  <span class="text-[11px] text-zinc-500">
                    {t("sync.firewallHint")}
                  </span>
                </div>
              </div>
            </div>
          {:else}
            <div class="rounded-xl bg-black/25 p-4 text-center">
              <p class="text-[12.5px] text-zinc-300">
                {t("sync.enableFirst")}
              </p>
            </div>
          {/if}
        {:else}
          <div>
            <div class="mb-3 flex justify-end">
              <button
                type="button"
                onclick={() =>
                  isScanningQr ? stopQrScanner() : void handleStartQrScan()}
                class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-semibold text-zinc-100 transition hover:bg-white/[0.15]"
              >
                {#if isScanningQr}
                  <X class="h-3.5 w-3.5" />
                  {t("sync.closeCamera")}
                {:else}
                  <Camera class="h-3.5 w-3.5" />
                  {t("sync.scanQr")}
                {/if}
              </button>
            </div>

            {#if isScanningQr}
              <div class="relative mb-3.5 overflow-hidden rounded-2xl bg-black ring-1 ring-white/15">
                <video
                  bind:this={videoEl}
                  playsinline
                  muted
                  class="h-52 w-full object-cover"
                ></video>
                <div class="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div class="h-36 w-36 rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"></div>
                </div>
              </div>
            {/if}

            <form
              onsubmit={(e) => void handleManualPairSubmit(e)}
              class="flex flex-col gap-3"
            >
              <div>
                <label
                  for="bodo-pair-code"
                  class="mb-1 block text-[11.5px] font-medium text-zinc-400"
                >
                  {t("sync.quickCode")}
                </label>
                <input
                  id="bodo-pair-code"
                  type="text"
                  value={pairInput}
                  oninput={(e) =>
                    applyParsedCode((e.currentTarget as HTMLInputElement).value)}
                  placeholder="bodo://192.168.1.42:47821/482910"
                  class="bodo-input h-10 w-full rounded-xl px-3.5 font-mono text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none focus:ring-[var(--sc-accent)]/60"
                />
              </div>

              <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div class="col-span-2 sm:col-span-1">
                  <label
                    for="bodo-pair-ip"
                    class="mb-1 block text-[11.5px] font-medium text-zinc-400"
                  >
                    {t("sync.ipAddress")}
                  </label>
                  <input
                    id="bodo-pair-ip"
                    type="text"
                    bind:value={hostIp}
                    placeholder="192.168.1.42"
                    class="bodo-input h-10 w-full rounded-xl px-3 font-mono text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none focus:ring-[var(--sc-accent)]/60"
                  />
                </div>
                <div>
                  <label
                    for="bodo-pair-port"
                    class="mb-1 block text-[11.5px] font-medium text-zinc-400"
                  >
                    {t("sync.port")}
                  </label>
                  <input
                    id="bodo-pair-port"
                    type="number"
                    bind:value={hostPort}
                    placeholder="47821"
                    class="bodo-input h-10 w-full rounded-xl px-3 font-mono text-[12.5px] text-white placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none focus:ring-[var(--sc-accent)]/60"
                  />
                </div>
                <div>
                  <label
                    for="bodo-pair-pin"
                    class="mb-1 block text-[11.5px] font-medium text-zinc-400"
                  >
                    {t("sync.pin6")}
                  </label>
                  <input
                    id="bodo-pair-pin"
                    type="text"
                    inputmode="numeric"
                    maxlength={7}
                    bind:value={hostPin}
                    placeholder="482910"
                    class="bodo-input h-10 w-full rounded-xl px-3 font-mono text-[13px] tracking-widest text-white placeholder-zinc-500 ring-1 ring-white/[0.08] outline-none focus:ring-[var(--sc-accent)]/60"
                  />
                </div>
              </div>

              {#if connectError}
                <div class="rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2 text-[12px] text-red-200">
                  {connectError}
                </div>
              {/if}

              <div class="flex justify-end">
                <button
                  type="submit"
                  disabled={player.isSyncBusy}
                  class="bg-accent accent-shadow inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-full px-5 py-2.5 text-[12.5px] font-bold text-white transition active:scale-95 disabled:opacity-50"
                >
                  {#if player.isSyncBusy}
                    <Loader2 class="h-4 w-4 animate-spin" />
                  {:else}
                    <Link2 class="h-4 w-4" />
                  {/if}
                  {player.isSyncBusy ? t("sync.pairing") : t("sync.pairAndSync")}
                </button>
              </div>
            </form>
          </div>
        {/if}
      </div>
    {/if}
  </section>

  <!-- 5. OPCIONES DE SINCRONIZACIÓN -->
  <section class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <h3 class="text-[15px] font-bold text-white">
      {t("sync.optionsTitle")}
    </h3>
    <p class="mt-0.5 text-[12px] text-zinc-400">
      {t("sync.optionsSubtitle")}
    </p>

    <div class="mt-3 divide-y divide-white/[0.06]">
      {@render miniToggle(
        player.syncConfig.autoStartConnect,
        (v) => player.updateSyncConfig({ autoStartConnect: v }),
        t("sync.autoStartLabel"),
        t("sync.autoStartDesc"),
      )}
      {@render miniToggle(
        player.syncConfig.autoSyncLibrary,
        (v) => player.updateSyncConfig({ autoSyncLibrary: v }),
        t("sync.autoSyncLabel"),
        t("sync.autoSyncDesc"),
      )}
      {@render miniToggle(
        player.syncConfig.handoffPauseSource,
        (v) => player.updateSyncConfig({ handoffPauseSource: v }),
        t("sync.pauseSourceLabel"),
        t("sync.pauseSourceDesc"),
      )}
      {@render miniToggle(
        player.syncConfig.handoffAutoAccept,
        (v) => player.updateSyncConfig({ handoffAutoAccept: v }),
        t("sync.autoAcceptLabel"),
        t("sync.autoAcceptDesc"),
      )}
    </div>

    <div class="mt-4 border-t border-white/[0.06] pt-3.5">
      <p class="mb-2.5 text-[11.5px] font-semibold tracking-wider text-zinc-400 uppercase">
        {t("sync.whatToSync")}
      </p>
      <div class="flex flex-wrap gap-2">
        {#each [
          { key: "syncPlaylists" as const, label: t("sync.dataPlaylists") },
          { key: "syncLikes" as const, label: t("sync.dataLikes") },
          { key: "syncHistory" as const, label: t("sync.dataHistory") },
          { key: "syncPinnedVersions" as const, label: t("sync.dataPinned") },
          { key: "syncAppearance" as const, label: t("sync.dataAppearance") },
        ] as item (item.key)}
          {@const active = player.syncConfig[item.key]}
          <button
            type="button"
            onclick={() => player.updateSyncConfig({ [item.key]: !active })}
            class="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold ring-1 transition active:scale-95 {active
              ? 'accent-soft-bg text-white ring-[var(--sc-accent)]/55'
              : 'bg-white/[0.03] text-zinc-400 ring-white/[0.08] hover:text-zinc-200'}"
          >
            {#if active}
              <Check class="text-accent-soft h-3.5 w-3.5" strokeWidth={3} />
            {/if}
            {item.label}
          </button>
        {/each}
      </div>
    </div>
  </section>

  <!-- 6. RESPALDO PORTÁTIL -->
  <section class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
    <h3 class="text-[15px] font-bold text-white">
      {t("sync.backupTitle")}
    </h3>
    <p class="mt-0.5 text-[12px] text-zinc-400">
      {t("sync.backupSubtitle")}
    </p>

    <div class="mt-3.5 flex flex-wrap items-center gap-2.5">
      <button
        type="button"
        onclick={handleExportBackup}
        class="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95"
      >
        <Download class="h-4 w-4" />
        {t("sync.exportBackup")}
      </button>

      <button
        type="button"
        onclick={() => fileInputEl?.click()}
        class="inline-flex items-center gap-2 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] font-semibold text-white transition hover:bg-white/[0.15] active:scale-95"
      >
        <Upload class="h-4 w-4" />
        {t("sync.importBackup")}
      </button>

      <input
        bind:this={fileInputEl}
        type="file"
        accept=".json,.bodo,application/json"
        onchange={(e) => void handleImportFileChange(e)}
        class="hidden"
      />
    </div>
  </section>
</div>
