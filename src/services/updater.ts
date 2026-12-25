import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { UpdateCheckResult, UpdateInstallResult } from "../types/music";

interface BodoNativeBridge {
  installApk?: (filePath: string) => string;
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  return invoke<UpdateCheckResult>("check_for_updates");
}

export async function downloadAndInstallUpdate(
  info: UpdateCheckResult,
): Promise<UpdateInstallResult> {
  if (!info.assetUrl || !info.assetName) {
    throw new Error("Este release no tiene un archivo instalable para tu sistema.");
  }
  return invoke<UpdateInstallResult>("download_and_install_update", {
    assetUrl: info.assetUrl,
    assetName: info.assetName,
    assetKind: info.assetKind,
    expectedSize: info.assetSize || 0,
  });
}

export function triggerAndroidApkInstall(filePath: string): string {
  const bridge = (window as unknown as { BodoNative?: BodoNativeBridge })
    .BodoNative;
  if (!bridge || typeof bridge.installApk !== "function") {
    return "unsupported";
  }
  return bridge.installApk(filePath);
}

export async function openExternalReleaseUrl(url: string): Promise<void> {
  try {
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export function formatUpdateBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
