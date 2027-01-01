import { createTabBarMotion } from "../vendor/liquid-glass/glass-tab-bar-motion";
import { mountLens } from "./liquidGlassControls";

// Keep the native buttons as the only interactive elements. A single travelling
// lens serves the entire group, including vertical rails and scrollable genres.
export function mountTabs(host: HTMLElement) {
  const events = new AbortController();
  const { signal } = events;
  const pill = document.createElement("span");
  const canvas = document.createElement("canvas");
  pill.className = "glass-selection";
  pill.setAttribute("aria-hidden", "true");
  pill.append(canvas);
  host.prepend(pill);
  host.classList.add("glass-tabs");
  if (getComputedStyle(host).position === "static") host.classList.add("glass-anchor");
  const detach = mountLens(canvas);
  let items: HTMLButtonElement[] = [];
  let motion: ReturnType<typeof createTabBarMotion> | undefined;
  let vertical = false;
  let extent = 0, clipped = false;
  let base = 1, cross = 1, middle = 0;
  let frame = 0, last = 0, drag = -1, origin = 0, moved = false;
  let blockClick = false;
  const active = () => items.findIndex(b => b.matches('[aria-current=page], [aria-pressed=true]'));
  function paint(time: number) {
    frame = 0;
    if (!motion) return;
    const dt = Math.min(0.04, (time - last) / 1000);
    last = time;
    const { lens, bar, moving, up } = motion.step(dt);
    // Compact rails have much less room for lift than a full-size tab bar.
    const width = Math.min(extent, Math.max(1, lens.w - lens.grow * .7));
    const center = Math.max(width / 2, Math.min(lens.x, extent - width / 2));
    const length = width / base;
    const breadth = Math.min(1.12, (1 + lens.grow * .25 / cross) * lens.sy);
    const x = vertical ? middle : center;
    const y = vertical ? center : middle;
    pill.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%) scale(${vertical ? breadth : length},${vertical ? length : breadth})`;
    pill.style.setProperty("--lift", String(up));
    if (!clipped && moving) host.style.setProperty("--tab-shape", vertical
      ? `translate(${bar.y * .4}px,${bar.x * .4}px) scale(${1 + (bar.sy - 1) * .25},${1 + (bar.sx - 1) * .25})`
      : `translate(${bar.x * .4}px,${bar.y * .4}px) scale(${1 + (bar.sx - 1) * .25},${1 + (bar.sy - 1) * .25})`);
    if (moving) frame = requestAnimationFrame(paint);
    else {
      host.style.removeProperty("--tab-shape");
      canvas.dispatchEvent(new Event("glass-rest"));
    }
  }
  function wake() {
    if (frame || !motion) return;
    last = performance.now();
    frame = requestAnimationFrame(paint);
  }
  function select() {
    const i = active();
    if (i < 0 || !motion) {
      host.classList.remove("glass-selected");
      return;
    }
    if (!host.classList.contains("glass-selected")) {
      motion.rest(i);
      cancelAnimationFrame(frame);
      last = performance.now();
      paint(last);
      host.classList.add("glass-selected");
    } else {
      motion.select(i);
      wake();
    }
  }
  function measure() {
    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>(":scope > button[aria-pressed], :scope > button[aria-current], :scope > button[data-glass-tab]"));
    const changed = buttons.length !== items.length || items.some((b,i) => b !== buttons[i]);
    if (changed) {
      for (const b of items) resize.unobserve(b);
      items = buttons;
      for (const b of items) resize.observe(b);
    }
    const style = getComputedStyle(host);
    const wasVertical = vertical;
    vertical = style.flexDirection.startsWith("column");
    clipped = style.overflowX !== "visible" || style.overflowY !== "visible";
    if (clipped) host.style.removeProperty("--tab-shape");
    const first = items[0];
    const offset = (b: HTMLElement) => vertical ? b.offsetLeft : b.offsetTop;
    // Wrapped groups keep their individual selected style.
    if (!first?.offsetWidth || !first.offsetHeight || items.some(b => Math.abs(offset(b) - offset(first)) > 2)) {
      motion = undefined;
      host.classList.remove("glass-selected");
      host.style.removeProperty("--tab-shape");
      return;
    }
    base = vertical ? first.offsetHeight : first.offsetWidth;
    cross = vertical ? first.offsetWidth : first.offsetHeight;
    middle = offset(first) + cross / 2;
    pill.style.width = first.offsetWidth + "px";
    pill.style.height = first.offsetHeight + "px";
    const slots = items.map(b => {
      const w = vertical ? b.offsetHeight : b.offsetWidth;
      return { w, x: (vertical ? b.offsetTop : b.offsetLeft) + w / 2, off: b.disabled };
    });
    const end = slots[slots.length - 1];
    extent = Math.max(vertical ? host.clientHeight : host.clientWidth, end.x + end.w / 2);
    const size = { slots, w: extent, h: cross + 8 };
    if (!motion || changed || wasVertical !== vertical) {
      motion = createTabBarMotion(size, Math.max(0, active()));
      host.classList.remove("glass-selected");
    } else {
      motion.layout(size);
    }
    select();
  }
  function point(e: PointerEvent) {
    const x = e.clientX - bounds.left - host.clientLeft + host.scrollLeft;
    const y = e.clientY - bounds.top - host.clientTop + host.scrollTop;
    return vertical ? { x: y, y: x } : { x, y };
  }
  let bounds: DOMRect;
  host.addEventListener("pointerdown", e => {
    blockClick = false;
    if (!motion || active() < 0 || !e.isPrimary || e.button || e.pointerType === "touch" && host.scrollWidth > host.clientWidth) return;
    const button = (e.target as Element).closest("button");
    if (!button || !items.includes(button)) return;
    bounds = host.getBoundingClientRect();
    const p = point(e);
    if (!motion.press(p)) return;
    origin = p.x;
    drag = e.pointerId;
    moved = false;
    button.setPointerCapture(drag);
    wake();
  }, { signal });
  host.addEventListener("pointermove", e => {
    if (drag !== e.pointerId || !motion) return;
    const p = point(e);
    moved ||= Math.abs(p.x - origin) > 5;
    if (moved) motion.move(p);
  }, { signal });
  const release = (e: PointerEvent) => {
    if (drag !== e.pointerId) return;
    drag = -1;
    if (!motion) return;
    const commit = e.type === "pointerup" && !items[motion.over]?.disabled;
    const index = motion.release(commit);
    if (moved && e.type === "pointerup") {
      if (commit) items[index]?.click();
      blockClick = true;
    }
    // Native clicks (including toggles) have the last word on selection.
    if (commit) requestAnimationFrame(() => { if (!signal.aborted) select(); });
    wake();
  };
  host.addEventListener("pointerup", release, { signal });
  host.addEventListener("pointercancel", release, { signal });
  host.addEventListener("lostpointercapture", release, { signal });
  host.addEventListener("click", e => {
    if (!blockClick || e.detail === 0) return;
    blockClick = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, { capture: true, signal });
  const resize = new ResizeObserver(measure);
  resize.observe(host);
  const changes = new MutationObserver(records => {
    if (records.some(r => (r.type === "childList" && r.target === host) || r.attributeName === "disabled")) measure();
    else select();
  });
  changes.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-current","aria-pressed","disabled"] });
  measure();
  return () => {
    cancelAnimationFrame(frame);
    events.abort();
    resize.disconnect();
    changes.disconnect();
    detach?.();
    pill.remove();
    host.classList.remove("glass-anchor", "glass-tabs", "glass-selected");
    host.style.removeProperty("--tab-shape");
  };
}
