import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  DownloadResult,
  IntegrationsStatus,
  Track,
} from "../types/music";

interface AndroidDownloadBridge {
  pickDownloadFolder?: () => void;
  exportDownloadedAudio?: (
    srcPath: string,
    displayName: string,
    mimeType: string,
    treeUriStr: string,
  ) => string;
}

function getAndroidBridge(): AndroidDownloadBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { BodoNative?: AndroidDownloadBridge }).BodoNative;
}

export async function getIntegrationsStatus(): Promise<IntegrationsStatus> {
  return invoke<IntegrationsStatus>("get_integrations_status");
}

export async function updateDiscordRpcConfig(
  enabled: boolean,
  clientId?: string | null,
): Promise<IntegrationsStatus> {
  return invoke<IntegrationsStatus>("update_discord_rpc_config", {
    enabled,
    clientId: clientId ?? null,
  });
}

export interface DiscordPresenceInput {
  title: string | null;
  artist: string | null;
  album?: string | null;
  artworkUrl?: string | null;
  durationMs: number;
  positionMs: number;
  isPlaying: boolean;
}

export async function updateDiscordPresence(
  payload: DiscordPresenceInput | null,
): Promise<void> {
  return invoke("update_discord_presence", { payload });
}

export async function getDefaultDownloadDir(): Promise<string> {
  return invoke<string>("get_default_download_dir");
}

export interface DownloadedTrackEntry {
  filePath: string;
  format: string;
  bitrateKbps: number;
  sizeBytes: number;
  downloadedAt: number;
}

export async function listDownloadedTracks(): Promise<
  Record<string, DownloadedTrackEntry>
> {
  return invoke<Record<string, DownloadedTrackEntry>>("list_downloaded_tracks");
}

export async function loadLibraryStateFile(): Promise<string | null> {
  return invoke<string | null>("load_library_state");
}

export async function saveLibraryStateFile(content: string): Promise<void> {
  return invoke("save_library_state", { content });
}

export async function openDownloadFolder(path: string): Promise<void> {
  return invoke("open_download_folder", { path });
}

export async function pickDownloadDestination(
  isAndroid: boolean,
): Promise<{ path: string; label: string } | null> {
  if (isAndroid) {
    const bridge = getAndroidBridge();
    if (!bridge?.pickDownloadFolder) return null;
    return new Promise((resolve) => {
      const win = window as unknown as {
        __bodoOnDownloadFolderPicked?: (json: string) => void;
      };
      win.__bodoOnDownloadFolderPicked = (json: string) => {
        delete win.__bodoOnDownloadFolderPicked;
        try {
          const parsed = JSON.parse(json) as {
            uri?: string | null;
            label?: string | null;
          };
          if (parsed?.uri) {
            resolve({
              path: parsed.uri,
              label: parsed.label || parsed.uri,
            });
          } else {
            resolve(null);
          }
        } catch {
          resolve(null);
        }
      };
      bridge.pickDownloadFolder?.();
    });
  }

  const selected = await open({
    multiple: false,
    directory: true,
    title: "Elegir carpeta de descargas",
  });
  if (!selected || Array.isArray(selected)) return null;
  return { path: selected, label: selected };
}

export async function downloadSingleTrack(
  track: Track,
  destinationDir: string | null,
  subfolder: string | null,
  mp3Bitrate: 192 | 256 | 320,
  isAndroid: boolean,
): Promise<DownloadResult> {
  const result = await invoke<DownloadResult>("download_track", {
    track: {
      id: track.id,
      title: track.title,
      artist: track.artist,
      album: track.album ?? null,
      artworkUrl: track.artworkUrl ?? null,
      playlistName: subfolder ?? null,
      durationMs: Math.round(track.durationMs || 0),
      sourcePlatform: track.sourcePlatform ?? null,
      youtubeVideoId: track.youtubeVideoId ?? null,
      transcodings: track.transcodings ?? [],
      trackAuthorization: track.trackAuthorization ?? null,
    },
    destinationDir: isAndroid ? null : destinationDir,
    subfolder: isAndroid ? null : subfolder,
    mp3Bitrate,
  });

  if (isAndroid && !result.skipped) {
    const bridge = getAndroidBridge();
    if (bridge?.exportDownloadedAudio) {
      const treeUri =
        destinationDir && destinationDir.startsWith("content://")
          ? destinationDir
          : "";
      const exported = bridge.exportDownloadedAudio(
        result.filePath,
        result.fileName,
        result.mimeType,
        treeUri,
      );
      if (exported.startsWith("error:")) {
        throw new Error(exported.slice(6));
      }
      if (exported.startsWith("music:")) {
        return { ...result, filePath: exported.slice(6) };
      }
    }
  }

  return result;
}
