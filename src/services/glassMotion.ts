import { glassMotionEnabled } from "../stores/player.svelte";
import { PRESS, stepSpring, pressedLens } from "../vendor/liquid-glass/physics";

// Pre-sample springs so the compositor can play them without JS per frame.
export function springCurve(omega: number, zeta: number, duration: number) {
  const s = { x: 0, v: 0 };
  const samples = Array.from({ length: 32 }, () => {
    stepSpring(s, 1, omega, zeta, duration / 32);
    return s.x.toFixed(4);
  });
  samples[31] = "1";
  return "linear(0," + samples.join(",") + ")";
}

// Svelte attachments are torn down on theme changes. Only a touched control
// requests animation frames, and the OS motion preference can change at runtime.
function inGlass(setup: () => () => void) {
  if (!glassMotionEnabled()) return;
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  let cleanup: (() => void) | undefined;
  const update = () => {
    cleanup?.();
    cleanup = media.matches ? undefined : setup();
  };
  update();
  media.addEventListener("change", update);
  return () => { cleanup?.(); media.removeEventListener("change", update); };
}

export function glassTabs(node: HTMLElement) {
  return inGlass(() => {
    let disposed = false;
    let remove: (() => void) | undefined;
    void import("./glassTabs").then(({ mountTabs }) => {
      if (!disposed) remove = mountTabs(node);
    }).catch(error => console.warn("Glass tabs unavailable", error));
    return () => { disposed = true; remove?.(); };
  });
}

export function glassThumb(node: HTMLElement) {
  return inGlass(() => {
    const toggle = node.matches('[role="switch"]');
    const thumb = node.querySelector<HTMLElement>(".bodo-slider-thumb, .bodo-switch-thumb")!;
    const read = () => toggle ? Number(node.getAttribute("aria-checked") === "true") : Number(node.dataset.fraction) || 0;
    const pos = { x: read(), v: 0 };
    const press = { x: 0, v: 0 };
    const rest = toggle ? { w: 26, h: 21 } : { w: 18, h: 10 };
    const open = toggle ? { w: 35, h: 30 } : { w: 41, h: 21 };
    let frame = 0, last = 0, stretch = 0, holding = false;
    function paint(time: number) {
      frame = 0;
      const dt = Math.min(.05, (time - last) / 1000);
      last = time;
      const target = read();
      const held = holding || thumb.dataset.dragging === "true";
      const travelling = toggle && Math.abs(target - pos.x) > .08;
      const moving = stepSpring(pos, target, toggle ? 15 : 30, toggle ? .7 : 1, dt);
      const lifting = stepSpring(press, held || travelling ? 1 : 0, PRESS.omega, PRESS.zeta, dt);
      const speed = Math.abs(pos.v) * node.clientWidth;
      stretch += (Math.min(.04, speed * .00009) - stretch) * Math.min(1, dt * 18);
      const lens = pressedLens(press.x, rest, open, 1);
      const x = toggle ? 15 + pos.x * 18 + "px" : pos.x * 100 + "%";
      thumb.style.setProperty("--knob-x", x);
      thumb.style.setProperty("--knob-w", 2 * lens.hx * (1 + stretch) + "px");
      thumb.style.setProperty("--knob-h", 2 * lens.hy * (1 - stretch * .45) + "px");
      thumb.style.setProperty("--frost", String(lens.frost));
      thumb.style.setProperty("--zoom", String(1 + (1 - lens.frost) * .65));
      if (moving || lifting || stretch > .0001 || travelling) frame = requestAnimationFrame(paint);
      else if (!toggle && !held) thumb.style.removeProperty("--knob-x");
    }
    const wake = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(paint);
    };
    const down = (event: PointerEvent) => {
      if (event.button || !event.isPrimary || node.matches(":disabled")) return;
      holding = true;
      wake();
    };
    const up = () => { if (holding) { holding = false; wake(); } };
    const events = new AbortController();
    const options = { signal: events.signal };
    if (toggle) {
      node.addEventListener("pointerdown", down, options);
      window.addEventListener("pointerup", up, options);
      window.addEventListener("pointercancel", up, options);
      window.addEventListener("blur", up, options);
    }
    const observer = new MutationObserver(() => {
      // Playback ticks already have a linear track. Only chase an interactive seek.
      if (!toggle && !frame && press.x === 0 && thumb.dataset.dragging !== "true") { pos.x = read(); return; }
      wake();
    });
    observer.observe(node, { attributes: true, subtree: !toggle, attributeFilter: ["aria-checked","data-dragging","data-fraction"] });
    node.dataset.glassTrack = "";
    paint(performance.now());
    return () => {
      events.abort();
      observer.disconnect();
      cancelAnimationFrame(frame);
      delete node.dataset.glassTrack;
      for (const key of ["--knob-x","--knob-w","--knob-h","--frost","--zoom"]) thumb.style.removeProperty(key);
    };
  });
}

// Sample the upstream press spring once for compositor animations. Delegate to
// the document so recycled track rows and top-layer dialogs behave identically.
export function glassPress() {
  return inGlass(() => {
    const root = document.documentElement.style;
    root.setProperty("--glass-cross", springCurve(16, .58, .56));
    root.setProperty("--glass-settle", springCurve(2 * Math.PI / .4, .85, .45));
    const responses = new WeakMap<Element, Animation>();
    const spring = { x: 0, v: 0 };
    const curve = Array.from({ length: 48 }, () => {
      stepSpring(spring, 1, PRESS.omega, PRESS.zeta, 1 / 60);
      return spring.x;
    });
    const press = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? (event.repeat || !["Enter"," "].includes(event.key)) : (!event.isPrimary || event.button !== 0)) return;
      const el = event.target instanceof Element ? event.target.closest<HTMLElement>("button, [role=button], a[href], summary") : null;
      if (!el || el.matches(":disabled, [aria-disabled=true], .glass-tabs > button, .bodo-switch, .song-play, .cursor-grab, [data-tauri-drag-region]")) return;
      const bounds = el.getBoundingClientRect();
      if (bounds.width < 2 || bounds.height < 2) return;
      const depth = Math.min(.06, 3 / bounds.width);
      const light = event instanceof PointerEvent ? (event.clientX - bounds.left) / Math.max(bounds.width, 1) : .5;
      responses.get(el)?.cancel();
      const frames: Keyframe[] = [{ scale: "1", offset: 0 }, ...curve.map((v, i) => ({
        scale: `${1 - depth * (1-v)} ${1 - .055 * (1-v)}`,
        offset: .08 + .92 * i / (curve.length - 1),
      }))];
      responses.set(el, el.animate(frames, { duration: 420, composite: "replace" }));
      el.querySelector(":scope > .glass-flash")?.remove();
      const flash = document.createElement("span");
      flash.className = "glass-flash";
      flash.setAttribute("aria-hidden","true");
      flash.style.setProperty("--light-x", (light * 100) + "%");
      if (getComputedStyle(el).position === "static") el.classList.add("glass-anchor");
      el.append(flash);
      flash.animate([{ opacity: .8 }, { opacity: 0 }], { duration: 280, easing: "ease-out" })
        .finished.finally(() => {
          flash.remove();
          if (!el.querySelector(".glass-flash")) el.classList.remove("glass-anchor");
        });
    };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("keydown", press, true);
    return () => {
      for (const name of ["--glass-cross","--glass-settle"]) root.removeProperty(name);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("keydown", press, true);
    };
  });
}
