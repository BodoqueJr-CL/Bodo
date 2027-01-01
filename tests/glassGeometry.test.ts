import { expect, test } from "bun:test";
import { lensSize, paneSample } from "../src/services/glassGeometry";

test("large glass cards cap only the render buffer, including after resizing", async () => {
  const css = await Bun.file(new URL("../src/glass-surfaces.css", import.meta.url)).text();
  // The engine writes its buffer size as inline pixel styles.
  const optics = css.match(/\.glass-optics\s*\{([^}]+)\}/)?.[1] ?? "";
  expect(optics).toMatch(/width:\s*100%\s*!important/);
  expect(optics).toMatch(/height:\s*100%\s*!important/);
  for (const [width, height] of [[1018, 204], [1008, 96], [1008, 222], [494, 592], [322, 1200], [320, 96]]) {
    const { w, h, scale } = lensSize(width, height, true);
    expect(w).toBeLessThanOrEqual(640);
    expect(h).toBeLessThanOrEqual(460);
    expect(Math.abs(w - width * scale)).toBeLessThanOrEqual(.5);
    expect(Math.abs(h - height * scale)).toBeLessThanOrEqual(.5);
  }
  expect(lensSize(183, 40, false)).toEqual({ w: 183, h: 40, scale: 1 });
});

test("cards near a scroll boundary cannot sample the player, sidebar or search bar", () => {
  const pane = { left: 248, top: 104, width: 1060, height: 620 };
  const heading = { left: 269, top: 122, width: 1018, height: 204 };
  expect(paneSample(heading, pane)).toEqual(heading);
  for (const top of [-200, 98, 610, 700]) {
    for (const height of [96, 540, 1200]) {
      const sample = paneSample({ ...heading, top, height }, pane);
      expect(sample.top).toBeGreaterThan(pane.top);
      expect(sample.top + sample.height).toBeLessThan(pane.top + pane.height);
      expect(sample.width).toBe(heading.width);
      expect(sample.height).toBeGreaterThan(0);
    }
  }
});
