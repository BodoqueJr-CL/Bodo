<script lang="ts">
  import { untrack } from "svelte";
  import { APP_THEME_PRESETS, normalizeHex, safeCssUrl } from "../services/colorUtils";
  import {
    LiquidGlassEngine,
    type LiquidGlassPanelRect,
  } from "../services/liquidGlassEngine";
  import { fetchImageDataUrl, resolveMediaSrc } from "../services/soundcloud";
  import { player } from "../stores/player.svelte";

  function buildBackdropArtworkCandidates(rawUrl: string): string[] {
    const out: string[] = [];
    const push = (u: string) => {
      if (u && !out.includes(u)) out.push(u);
    };

    if (/^https?:\/\/i\.scdn\.co\/image\/ab67616d0000(1e02|4851)/i.test(rawUrl)) {
      push(rawUrl.replace(/ab67616d0000(1e02|4851)/i, "ab67616d0000b273"));
    } else if (/^https?:\/\/i[0-9]*\.sndcdn\.com\/.*-(large|t200x200|t300x300)\./i.test(rawUrl)) {
      push(rawUrl.replace(/-(large|t200x200|t300x300)\./i, "-t500x500."));
    } else if (/^https?:\/\/(lh3\.googleusercontent\.com|yt3\.ggpht\.com)\//i.test(rawUrl)) {
      if (/=w\d+-h\d+/i.test(rawUrl)) {
        push(rawUrl.replace(/=w\d+-h\d+/i, "=w1080-h1080"));
      } else if (/=s\d+/i.test(rawUrl)) {
        push(rawUrl.replace(/=s\d+/i, "=s1080"));
      }
    } else if (/^https?:\/\/i\.ytimg\.com\/vi\/([^/]+)\/(mqdefault|hqdefault)\.jpg/i.test(rawUrl)) {
      push(rawUrl.replace(/\/(mqdefault|hqdefault)\.jpg/i, "/maxresdefault.jpg"));
      push(rawUrl.replace(/\/(mqdefault|hqdefault)\.jpg/i, "/sddefault.jpg"));
    }
    push(rawUrl);
    return out;
  }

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
    const expandedRoot = document.querySelector<HTMLElement>(
      '[data-liquid-expanded="true"]',
    );
    const scopeRoot = expandedRoot ?? document;
    const nodes = scopeRoot.querySelectorAll<HTMLElement>("[data-liquid-panel]");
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

  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let engine: LiquidGlassEngine | null = null;
  let transitionRaf: number | null = null;
  let webglFailed = $state(false);
  let contextEpoch = $state(0);

  const preset = APP_THEME_PRESETS["liquid-glass"];
  const activeBg = $derived(
    player.settings.customBgColor
      ? normalizeHex(player.settings.customBgColor, preset.bg)
      : preset.bg,
  );
  const activeSurface = $derived(
    player.settings.customSurfaceColor
      ? normalizeHex(player.settings.customSurfaceColor, preset.surface)
      : preset.surface,
  );
  const activeAccent = $derived(
    player.settings.dynamicAccent && player.dynamicAccentColor
      ? normalizeHex(player.dynamicAccentColor, preset.accent)
      : normalizeHex(player.settings.accentColor, preset.accent),
  );
  let fallbackCurrArt = $state<string | undefined>(undefined);
  let fallbackPrevArt = $state<string | undefined>(undefined);
  let fallbackArtVisible = $state(false);
  const fallbackPrevCss = $derived(safeCssUrl(fallbackPrevArt));
  const fallbackCurrCss = $derived(safeCssUrl(fallbackCurrArt));
  const fallbackArt = $derived(
    webglFailed ? resolveMediaSrc(player.currentTrack?.artworkUrl) : undefined,
  );

  // Dual-layer smooth crossfade for CSS WebGL-fallback mode
  $effect(() => {
    const next = fallbackArt;
    const current = untrack(() => fallbackCurrArt);
    if (next === current) return;

    untrack(() => {
      if (!current) {
        fallbackPrevArt = undefined;
        fallbackCurrArt = next;
        fallbackArtVisible = Boolean(next);
        return;
      }
      fallbackPrevArt = current;
      fallbackCurrArt = next;
      fallbackArtVisible = false;
    });

    if (!next || !current) return;

    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        fallbackArtVisible = true;
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  });

  // Initialize WebGL2 engine once while mounted (re-run on context restore)
  $effect(() => {
    void contextEpoch;
    const canvas = canvasEl;
    if (!canvas) return;

    const instance = new LiquidGlassEngine(canvas);
    if (!instance.isReady()) {
      instance.destroy();
      webglFailed = true;
      delete document.documentElement.dataset.liquidWebgl;
      return;
    }

    engine = instance;
    webglFailed = false;
    document.documentElement.dataset.liquidWebgl = "on";

    let resizeRaf: number | null = null;
    const syncAll = () => {
      const mobileCap =
        window.innerWidth < 768 ? 1 : window.devicePixelRatio || 1;
      instance.resize(window.innerWidth, window.innerHeight, mobileCap);
      instance.setPanels(measureLiquidPanels());
      instance.renderNow();
    };
    const scheduleSyncAll = () => {
      if (resizeRaf !== null) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        syncAll();
      });
    };

    const handlePointerMove = (e: PointerEvent) => {
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      instance.setMouseTarget(e.clientX / w, e.clientY / h);
    };

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      delete document.documentElement.dataset.liquidWebgl;
      webglFailed = true;
    };

    const handleContextRestored = () => {
      contextEpoch += 1;
    };

    const handleVisibilityChange = () => {
      instance.setHidden(document.hidden);
    };

    instance.setHidden(document.hidden);

    const ro = new ResizeObserver(() => scheduleSyncAll());
    ro.observe(document.body);
    const workspace = document.querySelector<HTMLElement>(".bodo-workspace");
    if (workspace) ro.observe(workspace);
    document.querySelectorAll<HTMLElement>("[data-liquid-panel]").forEach((el) => {
      ro.observe(el);
    });

    syncAll();
    window.addEventListener("resize", scheduleSyncAll);
    window.addEventListener("bodo:liquid-remeasure", scheduleSyncAll);
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    document.addEventListener("visibilitychange", handleVisibilityChange);
    canvas.addEventListener("webglcontextlost", handleContextLost);
    canvas.addEventListener("webglcontextrestored", handleContextRestored);

    return () => {
      if (resizeRaf !== null) {
        cancelAnimationFrame(resizeRaf);
        resizeRaf = null;
      }
      if (transitionRaf !== null) {
        cancelAnimationFrame(transitionRaf);
        transitionRaf = null;
      }
      ro.disconnect();
      window.removeEventListener("resize", scheduleSyncAll);
      window.removeEventListener("bodo:liquid-remeasure", scheduleSyncAll);
      window.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
      delete document.documentElement.dataset.liquidWebgl;
      instance.destroy();
      engine = null;
    };
  });

  $effect(() => {
    void contextEpoch;
    engine?.setPalette({
      bg: activeBg,
      surface: activeSurface,
      accent: activeAccent,
    });
  });

  $effect(() => {
    void contextEpoch;
    engine?.setGlassParams({
      blur: player.settings.glassBlur,
      refraction: player.settings.glassRefraction,
      dispersion: player.settings.glassDispersion,
      glare: player.settings.glassGlare,
    });
  });

  $effect(() => {
    void contextEpoch;
    engine?.setReducedMotion(player.settings.motion === "reduced");
  });

  // Sample panel geometry across layout transitions (~380ms)
  $effect(() => {
    void player.isQueueOpen;
    void player.activeView;
    void player.isExpandedPlayerOpen;
    void player.settings.density;
    if (!engine || document.hidden) return;

    if (transitionRaf !== null) {
      cancelAnimationFrame(transitionRaf);
      transitionRaf = null;
    }

    const start = performance.now();
    const durationMs = 380;

    const sample = (now: number) => {
      engine?.setPanels(measureLiquidPanels());
      if (now - start < durationMs) {
        transitionRaf = requestAnimationFrame(sample);
      } else {
        transitionRaf = null;
      }
    };

    transitionRaf = requestAnimationFrame(sample);
    return () => {
      if (transitionRaf !== null) {
        cancelAnimationFrame(transitionRaf);
        transitionRaf = null;
      }
    };
  });

  // Load album artwork CORS-free via Rust command for WebGL2 texture upload
  $effect(() => {
    void contextEpoch;
    const rawUrl = player.currentTrack?.artworkUrl?.trim();
    if (!rawUrl) {
      engine?.setArtworkImage(null);
      return;
    }

    if (artworkImageCache.has(rawUrl)) {
      engine?.setArtworkImage(artworkImageCache.get(rawUrl) ?? null);
      return;
    }

    let cancelled = false;
    void (async () => {
      const candidates = rawUrl.startsWith("data:")
        ? [rawUrl]
        : buildBackdropArtworkCandidates(rawUrl);
      let loaded: HTMLImageElement | null = null;
      for (const candidate of candidates) {
        try {
          const dataUrl = candidate.startsWith("data:")
            ? candidate
            : await fetchImageDataUrl(candidate);
          loaded = await decodeImage(dataUrl);
          break;
        } catch {
          // Try next lower-res fallback candidate
        }
      }
      rememberArtworkImage(rawUrl, loaded);
      if (!cancelled) {
        engine?.setArtworkImage(loaded);
      }
    })();

    return () => {
      cancelled = true;
    };
  });
</script>

<canvas
  bind:this={canvasEl}
  data-glass-backdrop
  aria-hidden="true"
  class="pointer-events-none fixed inset-0 z-0 h-full w-full {webglFailed
    ? 'hidden'
    : ''}"
></canvas>

{#if webglFailed}
  <div
    aria-hidden="true"
    class="pointer-events-none fixed inset-0 z-0 overflow-hidden"
  >
    {#if fallbackPrevCss}
      <div
        class="lg-fallback-drift absolute -inset-16 bg-cover bg-center blur-3xl transition-opacity duration-[950ms] ease-out"
        style="background-image: {fallbackPrevCss}; opacity: {fallbackArtVisible || !fallbackCurrCss ? 0 : 0.35};"
      ></div>
    {/if}
    {#if fallbackCurrCss}
      {#key fallbackCurrCss}
        <div
          class="lg-fallback-drift absolute -inset-16 bg-cover bg-center blur-3xl transition-opacity duration-[950ms] ease-out"
          style="background-image: {fallbackCurrCss}; opacity: {fallbackArtVisible ? 0.35 : 0};"
        ></div>
      {/key}
    {/if}
    <div
      class="absolute -top-32 -left-24 h-[520px] w-[520px] rounded-full opacity-40 blur-[120px] transition-colors duration-700"
      style="background-color: rgba(var(--sc-accent-rgb), 0.72);"
    ></div>
    <div
      class="absolute right-[-10%] bottom-[-15%] h-[560px] w-[560px] rounded-full opacity-30 blur-[130px] transition-colors duration-700"
      style="background-color: rgba(var(--sc-accent-rgb), 0.55);"
    ></div>
    <div
      class="absolute top-[30%] left-[42%] h-[420px] w-[420px] rounded-full opacity-20 blur-[120px]"
      style="background-color: #38bdf8;"
    ></div>
    <div class="absolute inset-0 bg-black/35"></div>
  </div>
{/if}
