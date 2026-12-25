import { useEffect, useRef, useState } from "react";
import { APP_THEME_PRESETS, normalizeHex } from "../services/colorUtils";
import {
  LiquidGlassEngine,
  type LiquidGlassPanelRect,
} from "../services/liquidGlassEngine";
import { fetchImageDataUrl, resolveThumbnailSrc } from "../services/soundcloud";
import { usePlayerStore } from "../stores/usePlayerStore";

const MAX_ART_CACHE = 3;
const artworkImageCache = new Map<string, HTMLImageElement | null>();

function rememberArtworkImage(key: string, img: HTMLImageElement | null) {
  if (artworkImageCache.size >= MAX_ART_CACHE && !artworkImageCache.has(key)) {
    const firstKey = artworkImageCache.keys().next().value;
    if (firstKey !== undefined) artworkImageCache.delete(firstKey);
  }
  artworkImageCache.set(key, img);
}

function decodeImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Artwork decode failed"));
    img.src = src;
  });
}

function measureLiquidPanels(): LiquidGlassPanelRect[] {
  const nodes = document.querySelectorAll<HTMLElement>("[data-liquid-panel]");
  const rects: LiquidGlassPanelRect[] = [];
  for (const el of nodes) {
    const r = el.getBoundingClientRect();
    if (r.width <= 12 || r.height <= 12) continue;
    const style = window.getComputedStyle(el);
    const parsedRadius = parseFloat(style.borderTopLeftRadius);
    const radius = Number.isFinite(parsedRadius) ? parsedRadius : 22;
    rects.push({
      x: r.left,
      y: r.top,
      width: r.width,
      height: r.height,
      radius,
    });
  }
  return rects;
}

export function LiquidGlassBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<LiquidGlassEngine | null>(null);
  const transitionRafRef = useRef<number | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [contextEpoch, setContextEpoch] = useState(0);

  const settings = usePlayerStore((state) => state.settings);
  const dynamicAccentColor = usePlayerStore((state) => state.dynamicAccentColor);
  const currentTrack = usePlayerStore((state) => state.currentTrack);
  const isQueueOpen = usePlayerStore((state) => state.isQueueOpen);
  const activeView = usePlayerStore((state) => state.activeView);

  const preset = APP_THEME_PRESETS["liquid-glass"];
  const activeBg = settings.customBgColor
    ? normalizeHex(settings.customBgColor, preset.bg)
    : preset.bg;
  const activeSurface = settings.customSurfaceColor
    ? normalizeHex(settings.customSurfaceColor, preset.surface)
    : preset.surface;
  const activeAccent =
    settings.dynamicAccent && dynamicAccentColor
      ? normalizeHex(dynamicAccentColor, preset.accent)
      : normalizeHex(settings.accentColor, preset.accent);

  // Initialize WebGL2 engine once while mounted
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new LiquidGlassEngine(canvas);
    if (!engine.isReady()) {
      engine.destroy();
      setWebglFailed(true);
      delete document.documentElement.dataset.liquidWebgl;
      return;
    }

    engineRef.current = engine;
    setWebglFailed(false);
    document.documentElement.dataset.liquidWebgl = "on";

    const syncAll = () => {
      const mobileCap = window.innerWidth < 768 ? 1 : (window.devicePixelRatio || 1);
      engine.resize(window.innerWidth, window.innerHeight, mobileCap);
      engine.setPanels(measureLiquidPanels());
    };

    const handleResize = () => {
      syncAll();
    };

    const handlePointerMove = (e: PointerEvent) => {
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      engine.setMouseTarget(e.clientX / w, e.clientY / h);
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      delete document.documentElement.dataset.liquidWebgl;
      setWebglFailed(true);
    };

    const handleContextRestored = () => {
      setContextEpoch((prev) => prev + 1);
    };

    const handleVisibilityChange = () => {
      engine.setHidden(document.hidden);
    };

    engine.setHidden(document.hidden);

    const ro = new ResizeObserver(() => {
      syncAll();
    });
    ro.observe(document.body);
    const workspace = document.querySelector<HTMLElement>(".bodo-workspace");
    if (workspace) ro.observe(workspace);
    document.querySelectorAll<HTMLElement>("[data-liquid-panel]").forEach((el) => {
      ro.observe(el);
    });

    syncAll();
    window.addEventListener("resize", handleResize);
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    document.addEventListener("visibilitychange", handleVisibilityChange);
    canvas.addEventListener("webglcontextlost", handleContextLost);
    canvas.addEventListener("webglcontextrestored", handleContextRestored);

    return () => {
      if (transitionRafRef.current !== null) {
        cancelAnimationFrame(transitionRafRef.current);
        transitionRafRef.current = null;
      }
      ro.disconnect();
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
      delete document.documentElement.dataset.liquidWebgl;
      engine.destroy();
      engineRef.current = null;
    };
  }, [contextEpoch]);

  // Keep palette synchronized
  useEffect(() => {
    engineRef.current?.setPalette({
      bg: activeBg,
      surface: activeSurface,
      accent: activeAccent,
    });
  }, [activeBg, activeSurface, activeAccent, contextEpoch]);

  // Keep Liquid Glass optical tuning parameters synchronized
  useEffect(() => {
    engineRef.current?.setGlassParams({
      blur: settings.glassBlur,
      refraction: settings.glassRefraction,
      dispersion: settings.glassDispersion,
      glare: settings.glassGlare,
    });
  }, [
    settings.glassBlur,
    settings.glassRefraction,
    settings.glassDispersion,
    settings.glassGlare,
    contextEpoch,
  ]);

  // Keep reduced motion synced
  useEffect(() => {
    engineRef.current?.setReducedMotion(settings.motion === "reduced");
  }, [settings.motion, contextEpoch]);

  // Sample panel geometry across layout transitions (~380ms)
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    if (transitionRafRef.current !== null) {
      cancelAnimationFrame(transitionRafRef.current);
      transitionRafRef.current = null;
    }

    const start = performance.now();
    const durationMs = 380;

    const sample = (now: number) => {
      engineRef.current?.setPanels(measureLiquidPanels());
      if (now - start < durationMs) {
        transitionRafRef.current = requestAnimationFrame(sample);
      } else {
        transitionRafRef.current = null;
      }
    };

    transitionRafRef.current = requestAnimationFrame(sample);
  }, [isQueueOpen, activeView, settings.density, settings.showHeroBanner]);

  // Load album artwork CORS-free via Rust command for WebGL2 texture upload
  useEffect(() => {
    const rawUrl = currentTrack?.artworkUrl?.trim();
    if (!rawUrl) {
      engineRef.current?.setArtworkImage(null);
      return;
    }

    if (artworkImageCache.has(rawUrl)) {
      engineRef.current?.setArtworkImage(artworkImageCache.get(rawUrl) ?? null);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const dataUrl = rawUrl.startsWith("data:")
          ? rawUrl
          : await fetchImageDataUrl(rawUrl);
        const img = await decodeImage(dataUrl);
        rememberArtworkImage(rawUrl, img);
        if (!cancelled) {
          engineRef.current?.setArtworkImage(img);
        }
      } catch {
        rememberArtworkImage(rawUrl, null);
        if (!cancelled) {
          engineRef.current?.setArtworkImage(null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [currentTrack?.artworkUrl, contextEpoch]);

  const fallbackArt = webglFailed ? resolveThumbnailSrc(currentTrack?.artworkUrl) : undefined;

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-0 h-full w-full ${
          webglFailed ? "hidden" : ""
        }`}
      />
      {webglFailed && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
        >
          {fallbackArt && (
            <div
              className="absolute -inset-16 scale-110 bg-cover bg-center opacity-35 blur-3xl transition-all duration-700"
              style={{ backgroundImage: `url("${fallbackArt}")` }}
            />
          )}
          <div
            className="absolute -top-32 -left-24 h-[520px] w-[520px] rounded-full opacity-40 blur-[120px] transition-colors duration-700"
            style={{ backgroundColor: "rgba(var(--sc-accent-rgb), 0.72)" }}
          />
          <div
            className="absolute right-[-10%] bottom-[-15%] h-[560px] w-[560px] rounded-full opacity-30 blur-[130px] transition-colors duration-700"
            style={{ backgroundColor: "rgba(var(--sc-accent-rgb), 0.55)" }}
          />
          <div
            className="absolute top-[30%] left-[42%] h-[420px] w-[420px] rounded-full opacity-20 blur-[120px]"
            style={{ backgroundColor: "#38bdf8" }}
          />
          <div className="absolute inset-0 bg-black/35" />
        </div>
      )}
    </>
  );
}
