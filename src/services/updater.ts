import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { tRuntime } from "../i18n";
import type { UpdateCheckResult, UpdateInstallResult } from "../types/music";

import { getBodoNative } from "./androidBridge";

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  return invoke<UpdateCheckResult>("check_for_updates");
}

export async function downloadAndInstallUpdate(
  info: UpdateCheckResult,
): Promise<UpdateInstallResult> {
  if (!info.assetUrl || !info.assetName) {
    throw new Error(tRuntime("update.noInstallableAsset"));
  }
  return invoke<UpdateInstallResult>("download_and_install_update", {
    assetUrl: info.assetUrl,
    assetName: info.assetName,
    assetKind: info.assetKind,
    expectedSize: info.assetSize || 0,
  });
}

export function triggerAndroidApkInstall(filePath: string): string {
  const bridge = getBodoNative();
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
