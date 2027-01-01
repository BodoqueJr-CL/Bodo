type Box = Pick<DOMRect, "left" | "top" | "width" | "height">;

// Limit the render buffer, never the CSS footprint of the glass.
export function lensSize(width: number, height: number, panel: boolean) {
  const scale = panel ? Math.min(1, 640 / width, 460 / height) : 1;
  return { w: Math.round(width * scale), h: Math.round(height * scale), scale };
}

// The backdrop already contains the shell's lit borders. Keep the entire
// sample inside the pane, even when a large card is only partly on screen.
export function paneSample(rect: Box, pane: Box) {
  const inset = Math.min(12, pane.width / 4, pane.height / 4);
  const width = Math.min(rect.width, pane.width - inset * 2);
  const height = Math.min(rect.height, pane.height - inset * 2);
  const left = Math.max(pane.left + inset, Math.min(rect.left, pane.left + pane.width - inset - width));
  const top = Math.max(pane.top + inset, Math.min(rect.top, pane.top + pane.height - inset - height));
  return { left, top, width, height };
}
