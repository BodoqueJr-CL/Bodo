export interface AudioOutputDevice {
  deviceId: string;
  label: string;
  isDefault: boolean;
}

type OutputPicker = MediaDevices & {
  selectAudioOutput?: () => Promise<MediaDeviceInfo>;
};

export function hasOutputPicker(): boolean {
  return typeof navigator !== "undefined" &&
    typeof (navigator.mediaDevices as OutputPicker | undefined)?.selectAudioOutput === "function";
}

export function canRequestAudioDeviceAccess(): boolean {
  return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

export async function discoverAudioOutput(): Promise<AudioOutputDevice | null> {
  const mediaDevices = navigator.mediaDevices as OutputPicker;
  if (mediaDevices.selectAudioOutput) {
    const device = await mediaDevices.selectAudioOutput();
    return { deviceId: device.deviceId, label: cleanDeviceLabel(device.label) || device.deviceId, isDefault: false };
  }
  const stream = await mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach((track) => track.stop());
  return null;
}

export function isOutputSelectionSupported(): boolean {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
    return false;
  }
  const hasMediaSink =
    typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
  const hasCtxSink =
    typeof AudioContext !== "undefined" && "setSinkId" in AudioContext.prototype;
  return hasMediaSink || hasCtxSink;
}

function cleanDeviceLabel(raw: string): string {
  return raw
    .replace(/^(Default|Predeterminado|Communications|Comunicaciones)\s*-\s*/i, "")
    .trim();
}

export async function listAudioOutputDevices(
  defaultLabel = "Default",
  fallbackPrefix = "Output",
): Promise<AudioOutputDevice[]> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) {
    return [{ deviceId: "default", label: defaultLabel, isDefault: true }];
  }

  let devices: MediaDeviceInfo[] = [];
  try {
    devices = await navigator.mediaDevices.enumerateDevices();
  } catch {
    return [{ deviceId: "default", label: defaultLabel, isDefault: true }];
  }

  const seen = new Set<string>(["default"]);
  const result: AudioOutputDevice[] = [
    { deviceId: "default", label: defaultLabel, isDefault: true },
  ];

  let count = 1;
  for (const d of devices) {
    if (d.kind !== "audiooutput") continue;
    const id = d.deviceId?.trim();
    if (!id || seen.has(id) || id === "communications") continue;
    seen.add(id);
    const cleaned = cleanDeviceLabel(d.label || "");
    result.push({
      deviceId: id,
      label: cleaned || `${fallbackPrefix} ${count}`,
      isDefault: false,
    });
    count += 1;
  }

  return result;
}

export function subscribeAudioDeviceChanges(cb: () => void): () => void {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.addEventListener) {
    return () => {};
  }
  navigator.mediaDevices.addEventListener("devicechange", cb);
  return () => {
    navigator.mediaDevices.removeEventListener("devicechange", cb);
  };
}

// A privacy-filtered list can contain only "default" or blank device IDs.
// It cannot establish that the selected output was disconnected.
export async function isOutputMissing(id: string): Promise<boolean> {
  if (!id || id === "default" || typeof navigator === "undefined") return false;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputs = devices.filter(d => d.kind === "audiooutput" && d.deviceId &&
      d.deviceId !== "default" && d.deviceId !== "communications");
    return outputs.length > 0 && !outputs.some(d => d.deviceId === id);
  } catch {
    return false;
  }
}

export function watchSelectedOutput(id: string, onLost: () => void) {
  if (!id || id === "default" || !isOutputSelectionSupported()) return;
  let timer: number | undefined;
  let revision = 0;
  const recheck = () => {
    const current = ++revision;
    window.clearTimeout(timer);
    // USB/Bluetooth changes can arrive in bursts while endpoints are renamed.
    timer = window.setTimeout(async () => {
      if (await isOutputMissing(id) && revision === current) onLost();
    }, 700);
  };
  const unsubscribe = subscribeAudioDeviceChanges(recheck);
  window.addEventListener("focus", recheck);
  return () => {
    revision++;
    window.clearTimeout(timer);
    window.removeEventListener("focus", recheck);
    unsubscribe();
  };
}
