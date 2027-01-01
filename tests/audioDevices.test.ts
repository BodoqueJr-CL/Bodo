import { afterEach, expect, test } from "bun:test";
import { discoverAudioOutput, isOutputMissing, listAudioOutputDevices } from "../src/services/audioDevices";

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

afterEach(() => {
  if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
  else Reflect.deleteProperty(globalThis, "navigator");
});

test("lists distinct available outputs and keeps the system default", async () => {
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    mediaDevices: { enumerateDevices: async () => [
      { kind: "audiooutput", deviceId: "default", label: "Default" },
      { kind: "audiooutput", deviceId: "speakers", label: "Default - Speakers" },
      { kind: "audiooutput", deviceId: "headphones", label: "Headphones" },
      { kind: "audioinput", deviceId: "microphone", label: "Microphone" },
    ] },
  } });
  expect(await listAudioOutputDevices()).toEqual([
    { deviceId: "default", label: "Default", isDefault: true },
    { deviceId: "speakers", label: "Speakers", isDefault: false },
    { deviceId: "headphones", label: "Headphones", isDefault: false },
  ]);
});

test("uses the output picker without requesting microphone access", async () => {
  let microphoneRequested = false;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    mediaDevices: {
      selectAudioOutput: async () => ({ deviceId: "headphones", label: "Headphones" }),
      getUserMedia: async () => { microphoneRequested = true; },
    },
  } });
  expect(await discoverAudioOutput()).toEqual({ deviceId: "headphones", label: "Headphones", isDefault: false });
  expect(microphoneRequested).toBe(false);
});

test("only falls back from a missing output when the system exposes concrete endpoints", async () => {
  let ids = ["default", "communications", ""];
  const mediaDevices = {
    enumerateDevices: async () => ids.map(deviceId => ({ kind: "audiooutput", deviceId })),
  };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices } });
  expect(await isOutputMissing("usb")).toBe(false);
  ids = ["default", "usb", "speakers"];
  expect(await isOutputMissing("usb")).toBe(false);
  ids = ["default", "speakers"];
  expect(await isOutputMissing("usb")).toBe(true);
  expect(await isOutputMissing("default")).toBe(false);
  mediaDevices.enumerateDevices = async () => { throw new Error("Access denied"); };
  expect(await isOutputMissing("usb")).toBe(false);
});

test("stops every microphone track immediately after requesting access", async () => {
  let stopped = 0;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [
      { stop: () => { stopped += 1; } },
      { stop: () => { stopped += 1; } },
    ] }) },
  } });
  expect(await discoverAudioOutput()).toBeNull();
  expect(stopped).toBe(2);
});
