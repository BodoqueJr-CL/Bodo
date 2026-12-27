export interface AudioOutputDevice {
  deviceId: string;
  label: string;
  isDefault: boolean;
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
