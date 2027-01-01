import { getGlassEngine, SPRINGS, stepSpring, type GlassView } from "../vendor/liquid-glass/engine";
import { lensSize, paneSample } from "./glassGeometry";

// One lens per control group. Svelte owns the canvas and all foreground content.
export function mountLens(canvas: HTMLCanvasElement, panel = false) {
  const host = canvas.parentElement;
  const engine = getGlassEngine();
  const ctx = canvas.getContext("2d");
  if (!host || !engine || !ctx) return;
  const pane = panel ? host.closest(".bodo-main") : null;

  let panelRadius = 20;
  const spring = { x: 0, v: 0 };
  let highlighted = false;
  let sampleDirty = true;
  const view: GlassView = {
    canvas, ctx, dirty: true, visible: false, parts: [],
    step(dt, reduced) {
      const target = highlighted ? 1 : 0;
      if (reduced || document.documentElement.dataset.motion === "reduced") {
        spring.x = target;
        spring.v = 0;
        return false;
      }
      return stepSpring(spring, target, SPRINGS.slide, dt);
    },
    lens() {
      const width = host.clientWidth, height = host.clientHeight;
      const { w, h, scale } = lensSize(width, height, panel);
      if (w < 2 || h < 2) return null;
      const rect = host.getBoundingClientRect();
      const strength = spring.x;
      return {
        left: 0, top: 0, width: w, height: h, unit: panel ? .56 * scale : h / 120,
        cx: w / 2, cy: h / 2, hx: w / 2, hy: h / 2,
        radius: Math.min(w / 2, h / 2, panel ? panelRadius * scale : Infinity),
        bodyX: 0, bevel: panel ? 20 : 25 + strength * 7,
        shadow: 0, shadowSoftness: 16, shadowOffset: 0,
        strength: 0.7 + strength * 0.26, color: [0.26, 0.29, 0.38],
        surface: [0.10, 0.11, 0.16], edgeClear: 0.34, cursorLight: !panel,
        screenX: rect.left + rect.width / 2, screenY: rect.top + rect.height / 2,
        refraction: {
          front: false, refract: panel ? 48 : 32 + strength * 12, magnify: panel ? .09 : .04, dispersion: panel ? .22 : .12,
          blurCenter: 0.35, blurEdge: 2.2, frost: 0.24,
          paint(back, _front, kept) {
            // Reuse the uploaded crop while the pointer light and bevel move.
            if (kept && !sampleDirty) return false;
            sampleDirty = false;
            const source = document.querySelector<HTMLCanvasElement>("[data-glass-backdrop]");
            back.fillStyle = "#272a38";
            back.fillRect(0, 0, w, h);
            if (!source?.clientWidth || !source.clientHeight) return;
            const sx = source.width / source.clientWidth;
            const sy = source.height / source.clientHeight;
            const sample = pane ? paneSample(rect, pane.getBoundingClientRect()) : rect;
            if (sample.width && sample.height) {
              back.drawImage(source, sample.left * sx, sample.top * sy, sample.width * sx, sample.height * sy, 0, 0, w, h);
            }
          },
        },
      };
    },
    drawn() { if (!canvas.dataset.ready) canvas.dataset.ready = "true"; },
    lost() { delete canvas.dataset.ready; },
  };
  const refresh = () => {
    if (panel) panelRadius = parseFloat(getComputedStyle(host).borderTopLeftRadius) || 20;
    sampleDirty = view.repaint = view.dirty = true;
    engine.wake();
  };
  const highlight = () => {
    highlighted = host.matches(":hover, :focus-within");
    view.dirty = true;
    engine.wake();
  };
  const events = panel ? [] : ["pointerenter", "pointerleave", "focusin", "focusout"];
  for (const event of events) host.addEventListener(event, highlight);
  const scroll = (event: Event) => {
    if (view.visible && event.target instanceof Element && event.target.contains(host)) refresh();
  };
  if (panel) window.addEventListener("scrollend", scroll, true);
  const resize = new ResizeObserver(refresh);
  resize.observe(host);
  const visibility = new IntersectionObserver(([entry]) => {
    view.visible = entry.isIntersecting;
    if (view.visible) refresh();
  });
  visibility.observe(host);
  canvas.addEventListener("glass-rest", refresh);
  window.addEventListener("bodo:glass-sample", refresh);
  window.addEventListener("resize", refresh);
  engine.add(view);
  return () => {
    for (const event of events) host.removeEventListener(event, highlight);
    canvas.removeEventListener("glass-rest", refresh);
    window.removeEventListener("bodo:glass-sample", refresh);
    window.removeEventListener("resize", refresh);
    if (panel) window.removeEventListener("scrollend", scroll, true);
    resize.disconnect();
    visibility.disconnect();
    engine.remove(view);
  };
}
