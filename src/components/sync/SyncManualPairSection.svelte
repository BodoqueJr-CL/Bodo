<script lang="ts">
  import { glassSurface } from "../../services/glassSurfaces";
  import { untrack } from "svelte";
  import {
    Camera,
    Check,
    ChevronDown,
    Copy,
    Link2,
    Loader2,
    QrCode,
    X,
  } from "@lucide/svelte";
  import QRCode from "qrcode";
  import { t } from "../../i18n/i18n.svelte";
  import { parsePairCode } from "../../services/sync";
  import { player } from "../../stores/player.svelte";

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

  let showManualPair = $state(untrack(() => player.pairedDevices.length === 0));
  let manualTab = $state<"show-qr" | "enter-code">("show-qr");
  let qrDataUrl = $state<string | null>(null);
  let copied = $state(false);
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  let pairInput = $state("");
  let hostIp = $state("");
  let hostPort = $state("47821");
  let hostPin = $state("");
  let connectError = $state<string | null>(null);

  let isScanningQr = $state(false);
  let videoEl = $state<HTMLVideoElement | null>(null);
  let mediaStream: MediaStream | null = null;
  let scanTimer: ReturnType<typeof setInterval> | null = null;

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

  $effect(() => () => {
    stopQrScanner();
    if (copyResetTimer) clearTimeout(copyResetTimer);
  });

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
      player.showToast(t("sync.qrUnavailable"), "info");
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
            player.showToast(t("sync.qrDetected"), "success");
          }
        } catch {
          // Keep scanning frames.
        }
      }, 320);
    } catch {
      stopQrScanner();
      player.showToast(t("sync.cameraError"), "error");
    }
  }

  async function handleCopyPairCode() {
    const code = player.syncServerInfo?.pairCode;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
      if (copyResetTimer) clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(() => {
        copied = false;
        copyResetTimer = null;
      }, 1800);
      player.showToast(t("sync.codeCopied"), "success");
    } catch {
      player.showToast(t("sync.copyFailed"), "error");
    }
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
      connectError = t("sync.enterHostOrCode");
      return;
    }
    if (targetPin.length !== 6 || !/^\d{6}$/.test(targetPin)) {
      connectError = t("sync.pinMustBe6");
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
      connectError = t("sync.pairFailedHint");
    }
  }
</script>

<section {@attach glassSurface} class="bodo-surface-card rounded-2xl p-4 sm:p-5 ring-1 ring-white/[0.06]">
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
          {const srv = $derived(player.syncServerInfo)}
          <div class="flex flex-col items-center gap-4 rounded-2xl bg-black/30 p-4 ring-1 ring-white/[0.08] sm:flex-row">
            <div class="flex h-[152px] w-[152px] shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white p-2 shadow-xl">
              {#if qrDataUrl}
                <img
                  src={qrDataUrl}
                  alt={t("sync.qrAlt")}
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
