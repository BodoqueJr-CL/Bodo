import { glassMotionEnabled, glassThemeEnabled } from "../stores/player.svelte";

// Large surfaces share the controls' renderer. Offscreen cards release their
// backing store, and scrolling only resamples the backdrop once it has stopped.
export function glassSurface(host: HTMLElement) {
  if (!glassThemeEnabled()) return;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.className = "glass-optics";
  host.dataset.optical = "";
  host.append(canvas);
  // Scrollable dialogs keep their native inset shadow fixed to the viewport.
  const checkScroll = () => host.toggleAttribute("data-glass-scroll", host.scrollHeight > host.clientHeight + 1);
  const scrollSize = host.matches(".bodo-modal, .bodo-floating-menu") ? new ResizeObserver(checkScroll) : null;
  if (scrollSize) {
    scrollSize.observe(host);
    host.addEventListener("scroll", checkScroll, { passive: true });
  }
  let dispose: (() => void) | undefined;
  let visible = false;
  let epoch = 0;
  const visibility = new IntersectionObserver(([entry]) => {
    if (!host.isConnected) return;
    if (entry.isIntersecting === visible) return;
    visible = entry.isIntersecting;
    const id = ++epoch;
    if (!visible) {
      dispose?.();
      dispose = undefined;
      delete canvas.dataset.ready;
      canvas.width = canvas.height = 0;
      return;
    }
    void import("./liquidGlassControls").then(({ mountLens }) => {
      if (id === epoch) dispose = mountLens(canvas, true);
    }).catch(error => console.warn("Glass surface unavailable", error));
  });
  visibility.observe(host);
  return () => {
    epoch++;
    visibility.disconnect();
    scrollSize?.disconnect();
    host.removeEventListener("scroll", checkScroll);
    delete host.dataset.glassScroll;
    dispose?.();
    canvas.remove();
    delete host.dataset.optical;
  };
}

// One pointer sample per frame for the nearest material, including popovers.
// No per-song canvas or repeated scan of the library is needed.
export function glassLight() {
  if (!glassMotionEnabled()) return;
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  let active: HTMLElement | null = null;
  let frame = 0;
  let x = 0, y = 0;
  const clear = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    active?.style.removeProperty("--spec-x");
    active?.style.removeProperty("--spec-y");
    active = null;
  };
  const move = (event: PointerEvent) => {
    if (media.matches || event.pointerType === "touch" || !(event.target instanceof Element)) return;
    const next = event.target.closest<HTMLElement>("[data-optical], .bodo-playlist-card, .bodo-surface-card, .glass-tile, .glass-rail");
    if (active !== next) clear();
    if (!next) return;
    active = next;
    x = event.clientX;
    y = event.clientY;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!active?.isConnected) return clear();
      const r = active.getBoundingClientRect();
      active.style.setProperty("--spec-x", Math.round(x - r.left + active.scrollLeft) + "px");
      active.style.setProperty("--spec-y", Math.round(y - r.top + active.scrollTop) + "px");
    });
  };
  const events = new AbortController();
  const options = { signal: events.signal, passive: true, capture: true };
  document.addEventListener("pointermove", move, options);
  document.documentElement.addEventListener("pointerleave", clear, { signal: events.signal });
  window.addEventListener("blur", clear, options);
  window.addEventListener("scroll", clear, options);
  media.addEventListener("change", clear, options);
  return () => { clear(); events.abort(); };
}

// A single specular highlight travels between the rows of a menu or track list.
// Position is visual only; row heights and drag hit targets never change.
export function glassRows(host: HTMLElement) {
  if (!glassMotionEnabled() || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const light = document.createElement("span");
  light.className = "glass-current";
  light.setAttribute("aria-hidden", "true");
  host.append(light);
  host.dataset.glassRows = "";
  let row: HTMLElement | null = null;
  const reset = () => {
    if (row) return;
    light.style.transform = "";
    light.style.width = light.style.height = "0px";
  };
  const hide = () => {
    row = null;
    light.removeAttribute("data-lit");
  };
  const show = (event: Event) => {
    if (!(event.target instanceof Element)) return;
    const target = event.target;
    if (target.closest("[data-glass-rows]") !== host) return hide();
    const next = host.matches(".track-list") ? target.closest<HTMLElement>("[data-track-idx]")
      : target.closest<HTMLElement>("[data-queue-idx], [data-exp-queue-idx]") ?? target.closest<HTMLElement>("button:enabled, [role=option]");
    if (!next || next === host || !host.contains(next)) return hide();
    const list = next.closest("ul");
    if (list && list !== host && list.scrollHeight > list.clientHeight + 1) return hide();
    if (row === next) return;
    row = next;
    const rect = next.getBoundingClientRect();
    const outer = host.getBoundingClientRect();
    const sx = outer.width / host.offsetWidth || 1;
    const sy = outer.height / host.offsetHeight || 1;
    const left = (rect.left - outer.left) / sx - host.clientLeft + host.scrollLeft;
    const top = (rect.top - outer.top) / sy - host.clientTop + host.scrollTop;
    light.style.width = next.offsetWidth + "px";
    light.style.height = next.offsetHeight + "px";
    light.style.transform = `translate3d(${left}px,${top}px,0)`;
    if (!light.hasAttribute("data-lit")) {
      // Start at the first hovered row, even deep inside a virtualised list.
      light.getBoundingClientRect();
      light.dataset.lit = "";
    }
  };
  const events = new AbortController();
  const { signal } = events;
  light.addEventListener("transitionend", reset, { signal });
  const resize = new ResizeObserver(() => { hide(); reset(); });
  resize.observe(host);
  host.addEventListener("pointerover", show, { signal });
  host.addEventListener("focusin", show, { signal });
  host.addEventListener("pointerleave", hide, { signal });
  host.addEventListener("focusout", event => {
    if (!(event.relatedTarget instanceof Node && host.contains(event.relatedTarget))) hide();
  }, { signal });
  window.addEventListener("scroll", event => {
    if (event.target instanceof Element && (event.target.contains(host) || host.contains(event.target))) hide();
  }, { capture: true, passive: true, signal });
  window.addEventListener("resize", hide, { signal });
  return () => {
    events.abort();
    resize.disconnect();
    light.remove();
    delete host.dataset.glassRows;
  };
}
