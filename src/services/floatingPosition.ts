/** Place a floating panel beside its trigger, allowing it to scroll when space is tight. */
export function positionFloatingMenu(menu: HTMLElement, trigger: HTMLElement, preferred: "top" | "bottom", align: "start" | "end" = "end") {
  const margin = 8;
  const gap = 10;
  const anchor = trigger.getBoundingClientRect();
  const above = Math.max(0, anchor.top - margin - gap);
  const below = Math.max(0, window.innerHeight - anchor.bottom - margin - gap);
  // scrollHeight and offsetWidth are unaffected by the opening transform animation.
  const naturalHeight = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
  const wanted = preferred === "top" ? above : below;
  const other = preferred === "top" ? below : above;
  const side = wanted >= naturalHeight || wanted >= other ? preferred : preferred === "top" ? "bottom" : "top";
  const available = side === "top" ? above : below;
  menu.style.maxHeight = `${available}px`;
  const height = Math.min(naturalHeight, available);
  const ideal = align === "start" ? anchor.left : anchor.right - menu.offsetWidth;
  const left = Math.max(margin, Math.min(ideal, window.innerWidth - menu.offsetWidth - margin));
  const top = side === "top" ? anchor.top - gap - height : anchor.bottom + gap;
  menu.style.left = `${left}px`;
  menu.style.top = `${Math.max(margin, top)}px`;
  const origin = align === "start" ? "left" : "right";
  menu.style.transformOrigin = (side === "top" ? "bottom " : "top ") + origin;
}

/** Keep the trigger clickable while the panel is in the top layer. */
export function mountFloatingMenu(
  menu: HTMLElement, trigger: HTMLElement, placement: "top" | "bottom", close: () => void,
) {
  if (!menu.matches(":popover-open")) menu.showPopover();
  const listbox = menu.getAttribute("role") === "listbox";
  const position = () => positionFloatingMenu(menu, trigger, placement, listbox ? "start" : "end");
  const dismissOutside = (event: Event) => {
    const path = event.composedPath();
    if (!path.includes(menu) && !path.includes(trigger)) close();
  };
  const keydown = (event: KeyboardEvent) => {
    if (listbox && ["ArrowDown","ArrowUp","Home","End"].includes(event.key)) {
      const choices = Array.from(menu.querySelectorAll<HTMLButtonElement>("button:enabled"));
      if (!choices.length) return;
      const at = choices.findIndex(option => option === document.activeElement);
      const index = event.key === "Home" ? 0 : event.key === "End" ? choices.length - 1
        : event.key === "ArrowDown" ? (at + 1) % choices.length : (at <= 0 ? choices.length : at) - 1;
      event.preventDefault();
      event.stopImmediatePropagation();
      choices[index].focus();
      return;
    }
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
    trigger.focus({ preventScroll: true });
  };
  position();
  const observer = new ResizeObserver(position);
  observer.observe(menu);
  observer.observe(trigger);
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  window.addEventListener("resize", position, options);
  window.addEventListener("scroll", position, options);
  window.addEventListener("pointerdown", dismissOutside, options);
  window.addEventListener("focusin", dismissOutside, options);
  window.addEventListener("keydown", keydown, options);
  if (trigger.matches(":focus-visible")) {
    const first = listbox ? "button[aria-selected=true]" : "button:enabled";
    menu.querySelector<HTMLButtonElement>(first)?.focus({ preventScroll: true });
  }
  const visible = new IntersectionObserver(([entry]) => { if (!entry.isIntersecting) close(); });
  visible.observe(trigger);
  return () => {
    events.abort();
    observer.disconnect();
    visible.disconnect();
    if (menu.matches(":popover-open")) menu.hidePopover();
  };
}
