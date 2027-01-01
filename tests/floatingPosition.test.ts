import { describe, expect, test } from "bun:test";
import { positionFloatingMenu } from "../src/services/floatingPosition";

describe("floating menu positioning", () => {
  test("stays above its trigger while the opening animation scales the menu", () => {
    const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: { innerWidth: 900, innerHeight: 600 } });
    try {
      const style: Record<string, string> = {};
      const menu = { style, scrollHeight: 240, offsetHeight: 242, clientHeight: 240, offsetWidth: 224 } as unknown as HTMLElement;
      const trigger = { getBoundingClientRect: () => ({ top: 540, bottom: 570, right: 840 }) } as unknown as HTMLElement;
      positionFloatingMenu(menu, trigger, "top");
      expect(style.top).toBe("288px");
      expect(style.maxHeight).toBe("522px");
      expect(style.left).toBe("616px");
    } finally { if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else Reflect.deleteProperty(globalThis, "window"); }
  });

  test("aligns the playlist sort panel with the left edge and clamps near the right border", () => {
    const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: { innerWidth: 540, innerHeight: 480 } });
    try {
      const style: Record<string, string> = {};
      const menu = { style, scrollHeight: 180, offsetHeight: 182, clientHeight: 180, offsetWidth: 192 } as unknown as HTMLElement;
      let left = 120;
      const trigger = { getBoundingClientRect: () => ({ left, top: 80, bottom: 116, right: left + 100 }) } as unknown as HTMLElement;
      positionFloatingMenu(menu, trigger, "bottom", "start");
      expect(style.top).toBe("126px");
      expect(style.left).toBe("120px");
      expect(style.transformOrigin).toBe("top left");
      left = 435;
      positionFloatingMenu(menu, trigger, "bottom", "start");
      expect(style.left).toBe("340px");
    } finally { if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else Reflect.deleteProperty(globalThis, "window"); }
  });

  test("constrains a tall menu to the available side without covering its trigger", () => {
    const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: { innerWidth: 500, innerHeight: 300 } });
    try {
      const style: Record<string, string> = {};
      const menu = { style, scrollHeight: 500, offsetHeight: 280, clientHeight: 278, offsetWidth: 200 } as unknown as HTMLElement;
      const trigger = { getBoundingClientRect: () => ({ top: 250, bottom: 280, right: 480 }) } as unknown as HTMLElement;
      positionFloatingMenu(menu, trigger, "top");
      expect(style.top).toBe("8px");
      expect(style.maxHeight).toBe("232px");
    } finally { if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else Reflect.deleteProperty(globalThis, "window"); }
  });
});
