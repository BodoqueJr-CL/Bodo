<script lang="ts">
  import { untrack } from "svelte";
  import { t } from "../i18n/i18n.svelte";
  import { audioEngine } from "../services/audioEngine";
  import { player } from "../stores/player.svelte";
  import type { VisualizerStyle } from "../types/music";

  interface Props {
    playing: boolean;
    style?: VisualizerStyle;
    height?: number;
    barCount?: number;
    fill?: boolean;
    class?: string;
  }

  let {
    playing,
    style = "bars",
    height = 44,
    barCount = 36,
    fill = false,
    class: className = "",
  }: Props = $props();

  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let isYouTubeFallback = $state(false);

  $effect(() => {
    audioEngine.setVisualizerDemand(true);
    return () => {
      audioEngine.setVisualizerDemand(false);
    };
  });

  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    // Reactive props are read here so a paused animation restarts on resume.
    void playing;
    void style;
    void height;
    void fill;
    void player.settings.motion;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const barPath = typeof ctx.roundRect === "function"
      ? ctx.roundRect.bind(ctx)
      : ctx.rect.bind(ctx);

    const count = Math.max(12, Math.min(64, barCount));
    const bins = new Uint8Array(new ArrayBuffer(64));
    const values = new Float32Array(count);
    const peaks = new Float32Array(count);

    // Precompute logarithmic bin index mapping (zero per-frame allocations)
    const binIdx = new Int32Array(count);
    for (let i = 0; i < count; i += 1) {
      const ratio = i / Math.max(1, count - 1);
      binIdx[i] = Math.min(63, Math.floor(ratio * 63));
    }

    let rafId = 0;
    let accentHex = "#ff4b33";
    let accentRgb = "255, 75, 51";
    let lastColorReadAt = 0;
    let phase = 0;

    const readThemeColors = (now: number) => {
      if (now - lastColorReadAt < 500) return;
      lastColorReadAt = now;
      const cs = getComputedStyle(document.documentElement);
      const h = cs.getPropertyValue("--sc-accent").trim();
      const rgb = cs.getPropertyValue("--sc-accent-rgb").trim();
      if (h) accentHex = h;
      if (rgb) accentRgb = rgb;
    };

    const resizeCanvas = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, canvas.clientWidth);
      const h = Math.max(1, canvas.clientHeight);
      const pixelWidth = Math.max(1, Math.round(w * dpr));
      const pixelHeight = Math.max(1, Math.round(h * dpr));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { w, h };
    };

    const drawFrame = (now: number) => {
      rafId = 0;
      if (document.hidden) return;
      readThemeColors(now);

      const { w, h } = resizeCanvas();
      ctx.clearRect(0, 0, w, h);

      const reduced = player.settings.motion === "reduced";
      const hasLiveData = playing && audioEngine.getFrequencyData(bins);
      const ytActive =
        playing && !hasLiveData && audioEngine.getActiveBackend() === "youtube";
      if (untrack(() => isYouTubeFallback) !== ytActive) {
        isYouTubeFallback = ytActive;
      }

      let maxEnergy = 0;
      phase += 0.06;

      for (let i = 0; i < count; i += 1) {
        let target = 0;
        if (hasLiveData) {
          const idx = binIdx[i];
          const v0 = bins[idx] / 255;
          const v1 = bins[Math.min(63, idx + 1)] / 255;
          const raw = (v0 * 0.65 + v1 * 0.35);
          // Slight bass taming + treble lift for balanced musical shape
          const tilt = 0.8 + (i / count) * 0.38;
          target = Math.min(1, Math.pow(raw, 1.15) * tilt);
        } else if (ytActive && !reduced) {
          const norm = i / Math.max(1, count - 1);
          const env = Math.sin(norm * Math.PI);
          target =
            env *
            (0.24 +
              0.18 * Math.sin(phase * 1.1 + i * 0.42) +
              0.1 * Math.cos(phase * 0.7 - i * 0.25));
        }

        const cur = values[i];
        const next = target > cur ? cur + (target - cur) * 0.42 : cur * 0.84;
        values[i] = next < 0.004 ? 0 : next;
        if (values[i] > peaks[i]) {
          peaks[i] = values[i];
        } else {
          peaks[i] = Math.max(values[i], peaks[i] - 0.014);
        }
        if (values[i] > maxEnergy) maxEnergy = values[i];
      }

      const activeStyle = style;
      if (activeStyle === "wave") {
        const grad = ctx.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, `rgba(${accentRgb}, 0.45)`);
        grad.addColorStop(1, `rgba(${accentRgb}, 0.03)`);

        const stepX = w / Math.max(1, count - 1);
        const baseline = h - 3;

        ctx.beginPath();
        ctx.moveTo(0, baseline);
        for (let i = 0; i < count; i += 1) {
          const x = i * stepX;
          const y = baseline - Math.max(2, values[i] * (h - 8));
          if (i === 0) {
            ctx.lineTo(x, y);
          } else {
            const prevX = (i - 1) * stepX;
            const prevY = baseline - Math.max(2, values[i - 1] * (h - 8));
            const cx = (prevX + x) * 0.5;
            ctx.bezierCurveTo(cx, prevY, cx, y, x, y);
          }
        }
        ctx.lineTo(w, baseline);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.beginPath();
        for (let i = 0; i < count; i += 1) {
          const x = i * stepX;
          const y = baseline - Math.max(2, values[i] * (h - 8));
          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            const prevX = (i - 1) * stepX;
            const prevY = baseline - Math.max(2, values[i - 1] * (h - 8));
            const cx = (prevX + x) * 0.5;
            ctx.bezierCurveTo(cx, prevY, cx, y, x, y);
          }
        }
        ctx.strokeStyle = accentHex;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.stroke();
      } else {
        const gap = Math.max(2, Math.min(4, Math.floor(w / (count * 4))));
        const barW = Math.max(2, (w - gap * (count - 1)) / count);
        const totalW = barW * count + gap * (count - 1);
        const offsetX = Math.max(0, (w - totalW) * 0.5);
        const radius = Math.min(barW * 0.5, 3);

        const grad = ctx.createLinearGradient(0, h, 0, 0);
        grad.addColorStop(0, `rgba(${accentRgb}, 0.55)`);
        grad.addColorStop(0.65, accentHex);
        grad.addColorStop(1, "rgba(255, 255, 255, 0.92)");
        ctx.fillStyle = grad;

        for (let i = 0; i < count; i += 1) {
          const x = offsetX + i * (barW + gap);
          const norm = values[i];
          if (activeStyle === "mirror") {
            const halfH = Math.max(2, norm * (h * 0.46));
            const y = h * 0.5 - halfH;
            ctx.beginPath();
            barPath(x, y, barW, halfH * 2, radius);
            ctx.fill();
          } else {
            const barH = Math.max(2.5, norm * (h - 6));
            const y = h - barH;
            ctx.beginPath();
            barPath(x, y, barW, barH, radius);
            ctx.fill();

            if (peaks[i] > 0.08) {
              const peakY = Math.max(1, h - peaks[i] * (h - 6) - 2);
              ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
              ctx.fillRect(x, peakY, barW, 1.5);
              ctx.fillStyle = grad;
            }
          }
        }
      }

      if (playing || (!reduced && maxEnergy > 0.005)) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const startLoop = () => {
      if (rafId || document.hidden) return;
      rafId = requestAnimationFrame(drawFrame);
    };

    const onVisibility = () => {
      if (document.hidden && rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      } else if (!document.hidden) {
        startLoop();
      }
    };

    startLoop();
    const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(startLoop) : null;
    if (resizeObserver) resizeObserver.observe(canvas);
    else window.addEventListener("resize", startLoop);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      if (!resizeObserver) window.removeEventListener("resize", startLoop);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  });
</script>

<div
  class="relative w-full {className}"
  style:height={fill ? "100%" : `${height}px`}
  title={isYouTubeFallback ? t("visualizer.youtubeHint") : undefined}
  aria-hidden="true"
>
  <canvas
    bind:this={canvasEl}
    class="block h-full w-full"
  ></canvas>
</div>
