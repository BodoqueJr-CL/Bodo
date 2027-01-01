import { expect, test } from "bun:test";
import { createTabBarMotion } from "../src/vendor/liquid-glass/glass-tab-bar-motion";
import { PRESS, pressedLens, stepSpring } from "../src/vendor/liquid-glass/physics";

const bar = () => createTabBarMotion({
  w: 240, h: 40,
  slots: [{ x: 34, w: 60 }, { x: 112, w: 88 }, { x: 198, w: 76 }],
}, 0);

test("the selection stretches on drag, commits the nearest end and settles at different refresh rates", () => {
  for (const hz of [30, 60, 144]) {
    const motion = bar();
    expect(motion.press({ x: 34, y: 20 })).toBe(true);
    motion.move({ x: 340, y: 20 });
    for (let i = 0; i < hz / 4; i++) motion.step(1 / hz);
    const drag = motion.step(1 / hz);
    expect(drag.lens.grow).toBeGreaterThan(0);
    expect(drag.bar.sx).toBeGreaterThan(1);
    expect(motion.release(true)).toBe(2);
    for (let i = 0; i < hz * 3; i++) motion.step(1 / hz);
    const end = motion.step(1 / hz);
    expect(end.moving).toBe(false);
    expect(end.lens.x).toBeCloseTo(198);
    expect(end.lens.w).toBeCloseTo(76);
    expect(end.bar.sx).toBeCloseTo(1);
  }
});

test("cancel returns to the current tab and a keyboard choice can follow", () => {
  const motion = bar();
  motion.press({ x: 34, y: 18 });
  motion.move({ x: 209, y: 18 });
  expect(motion.release(false)).toBe(0);
  motion.select(1);
  for (let i = 0; i < 180; i++) motion.step(1 / 60);
  expect(motion.step(1 / 60).lens.x).toBeCloseTo(112);
});

test("holding and releasing a lens restores its opaque idle shape", () => {
  const press = { x: 0, v: 0 };
  const rest = { w: 18, h: 10 };
  const held = { w: 41, h: 21 };
  for (const target of [1, 0]) {
    for (let i = 0; i < 180; i++) stepSpring(press, target, PRESS.omega, PRESS.zeta, 1 / 60);
    const lens = pressedLens(press.x, rest, held, 1);
    expect(lens.frost).toBe(1 - target);
    expect(lens.hx * 2).toBe(target ? held.w : rest.w);
  }
});

test("changing tabs during a resize keeps the moving lens and settles on the final button", () => {
  const motion = bar();
  motion.select(2);
  for (let i = 0; i < 4; i++) motion.step(1 / 60);
  const before = motion.step(1 / 60).lens.x;
  motion.layout({ w: 210, h: 38, slots: [{ x: 30, w: 56 }, { x: 98, w: 72 }, { x: 174, w: 64 }] });
  expect(motion.step(0).lens.x).toBeCloseTo(before);
  motion.select(0);
  motion.step(1 / 60);
  motion.select(1);
  for (let i = 0; i < 150; i++) motion.step(1 / 60);
  const last = motion.step(1 / 60);
  expect(last.moving).toBe(false);
  expect(last.lens.x).toBeCloseTo(98);
  expect(last.lens.w).toBeCloseTo(72);
});
