import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AudioQuality,
  DownloadResult,
  IntegrationsStatus,
  LastFmAuthStart,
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
  clientId: string,
): Promise<IntegrationsStatus> {
  return invoke<IntegrationsStatus>("update_discord_rpc_config", {
    enabled,
    clientId,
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

export async function configureListenBrainz(
  enabled: boolean,
  token: string,
): Promise<IntegrationsStatus> {
  return invoke<IntegrationsStatus>("configure_listenbrainz", {
    enabled,
    token,
  });
}

export async function disconnectListenBrainz(): Promise<IntegrationsStatus> {
  return invoke<IntegrationsStatus>("disconnect_listenbrainz");
}

export async function lastFmStartAuth(
  apiKey: string,
  apiSecret: string,
): Promise<LastFmAuthStart> {
  return invoke<LastFmAuthStart>("lastfm_start_auth", {
    apiKey,
    apiSecret,
  });
}

export async function lastFmCompleteAuth(
  token: string,
): Promise<IntegrationsStatus> {
  return invoke<IntegrationsStatus>("lastfm_complete_auth", { token });
}

export async function disconnectLastFm(): Promise<IntegrationsStatus> {
  return invoke<IntegrationsStatus>("disconnect_lastfm");
}

export async function reportNowPlaying(track: Track): Promise<void> {
  return invoke("report_now_playing", {
    title: track.title,
    artist: track.artist,
    album: null,
    durationMs: Math.round(track.durationMs || 0),
  });
}

export async function reportScrobble(track: Track): Promise<number> {
  return invoke<number>("report_scrobble", {
    title: track.title,
    artist: track.artist,
    album: null,
    durationMs: Math.round(track.durationMs || 0),
  });
}

export async function flushScrobbleQueue(): Promise<number> {
  return invoke<number>("flush_scrobble_queue");
}

export async function getDefaultDownloadDir(): Promise<string> {
  return invoke<string>("get_default_download_dir");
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
  preferredQuality: AudioQuality,
  isAndroid: boolean,
): Promise<DownloadResult> {
  const result = await invoke<DownloadResult>("download_track", {
    track: {
      id: track.id,
      title: track.title,
      artist: track.artist,
      album: subfolder,
      durationMs: Math.round(track.durationMs || 0),
      sourcePlatform: track.sourcePlatform ?? null,
      youtubeVideoId: track.youtubeVideoId ?? null,
      transcodings: track.transcodings ?? [],
      trackAuthorization: track.trackAuthorization ?? null,
    },
    destinationDir: isAndroid ? null : destinationDir,
    subfolder: isAndroid ? null : subfolder,
    preferredQuality,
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
