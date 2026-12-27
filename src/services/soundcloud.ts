import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { tRuntime } from "../i18n";
import { getBodoNative, getBodoWindow } from "./androidBridge";
import type {
  AppInfo,
  ArtistProfile,
  AudioCacheInfo,
  AudioQuality,
  HomeFeed,
  LyricsCandidate,
  LyricsResult,
  ResolvedResource,
  SearchResults,
  SkipSegment,
  StorageInfo,
  StreamResult,
  Track,
  TranscodingInfo,
  YouTubeAudioResult,
  YouTubeCandidate,
  YtDlpStatus,
} from "../types/music";

export async function getAppInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("get_app_info");
}

export async function getHomeFeed(): Promise<HomeFeed> {
  return invoke<HomeFeed>("get_home_feed");
}

export async function searchSoundCloud(
  query: string,
  limit = 20,
): Promise<SearchResults> {
  return invoke<SearchResults>("search_soundcloud", { query, limit });
}

export async function getArtistProfile(params: {
  artistId?: string | null;
  permalinkUrl?: string | null;
  queryName?: string | null;
}): Promise<ArtistProfile> {
  return invoke<ArtistProfile>("get_artist_profile", {
    artistId: params.artistId ?? null,
    permalinkUrl: params.permalinkUrl ?? null,
    queryName: params.queryName ?? null,
  });
}

export async function resolveSoundCloudUrl(
  url: string,
): Promise<ResolvedResource> {
  return invoke<ResolvedResource>("resolve_soundcloud_url", { url });
}

export async function resolveTrackStream(
  trackId: string,
  transcodings: TranscodingInfo[],
  trackAuthorization?: string | null,
  preferredQuality?: AudioQuality,
): Promise<StreamResult> {
  return invoke<StreamResult>("resolve_track_stream", {
    trackId,
    transcodings,
    trackAuthorization: trackAuthorization ?? null,
    preferredQuality: preferredQuality ?? "high",
  });
}

export async function resolveYouTubeMatch(
  title: string,
  artist: string,
  durationMs: number,
): Promise<string[]> {
  return invoke<string[]>("resolve_youtube_match", {
    title,
    artist,
    durationMs: Math.max(0, Math.round(durationMs)),
  });
}

export async function searchYouTubeVersions(
  title: string,
  artist: string,
  durationMs: number,
  customQuery?: string | null,
): Promise<YouTubeCandidate[]> {
  return invoke<YouTubeCandidate[]>("search_youtube_versions", {
    title,
    artist,
    durationMs: Math.max(0, Math.round(durationMs)),
    customQuery: customQuery?.trim() ? customQuery.trim() : null,
  });
}

export async function getYouTubeSkipSegments(videoId: string): Promise<SkipSegment[]> {
  return invoke<SkipSegment[]>("get_youtube_skip_segments", { videoId });
}

export async function fetchImageDataUrl(src: string): Promise<string> {
  return invoke<string>("fetch_image_data_url", { src });
}

export async function resolveYouTubeAudioStream(
  title: string,
  artist: string,
  durationMs: number,
  videoId?: string | null,
  preferredQuality?: AudioQuality,
  forceRefresh = false,
  strictVideoId = false,
): Promise<YouTubeAudioResult> {
  return invoke<YouTubeAudioResult>("resolve_youtube_audio_stream", {
    title,
    artist,
    durationMs: Math.max(0, Math.round(durationMs)),
    videoId: videoId ?? null,
    preferredQuality: preferredQuality ?? "high",
    forceRefresh,
    strictVideoId,
  });
}

export async function getYtDlpStatus(): Promise<YtDlpStatus> {
  return invoke<YtDlpStatus>("get_ytdlp_status");
}

export async function installOrUpdateYtDlp(): Promise<YtDlpStatus> {
  return invoke<YtDlpStatus>("install_or_update_ytdlp");
}

export async function getLocalAudioUrl(filePath: string): Promise<string> {
  return invoke<string>("get_local_audio_url", { filePath });
}

export function setCloseToTray(enabled: boolean): void {
  void invoke("set_close_to_tray", { enabled }).catch(() => {});
}

export async function getLaunchAtStartup(): Promise<boolean> {
  return invoke<boolean>("get_launch_at_startup");
}

export async function setLaunchAtStartup(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_launch_at_startup", { enabled });
}

export function setTrayLabels(showLabel: string, quitLabel: string): void {
  void invoke("set_tray_labels", { showLabel, quitLabel }).catch(() => {});
}

export async function getStorageInfo(): Promise<StorageInfo> {
  return invoke<StorageInfo>("get_storage_info");
}

export async function openStorageFolder(): Promise<void> {
  return invoke<void>("open_storage_folder");
}

export async function windowMinimize(): Promise<void> {
  return invoke<void>("window_minimize").catch(() => {});
}

export async function windowToggleMaximize(): Promise<boolean> {
  return invoke<boolean>("window_toggle_maximize").catch(() => false);
}

export async function windowIsMaximized(): Promise<boolean> {
  return invoke<boolean>("window_is_maximized").catch(() => false);
}

export async function windowClose(): Promise<void> {
  return invoke<void>("window_close").catch(() => {});
}

export async function windowStartDragging(): Promise<void> {
  return invoke<void>("window_start_dragging").catch(() => {});
}

export function setWindowDecorations(native: boolean): void {
  void invoke("set_window_decorations", { native }).catch(() => {});
}

export function syncWindowsAudioSession(): void {
  void invoke("sync_windows_audio_session").catch(() => {});
}

export async function getAudioCacheInfo(): Promise<AudioCacheInfo> {
  return invoke<AudioCacheInfo>("get_audio_cache_info");
}

export async function clearAudioCache(): Promise<AudioCacheInfo> {
  return invoke<AudioCacheInfo>("clear_audio_cache");
}

export async function importLocalAudio(paths: string[]): Promise<Track[]> {
  return invoke<Track[]>("import_local_audio", { paths });
}

export async function getTrackLyrics(
  track: Track,
  options?: { pinnedLrclibId?: number | null; forceRefresh?: boolean },
): Promise<LyricsResult | null> {
  return invoke<LyricsResult | null>("get_track_lyrics", {
    title: track.title,
    artist: track.artist,
    durationMs: Math.max(0, Math.round(track.durationMs)),
    localPath: track.isLocal ? (track.localPath ?? null) : null,
    customLrcPath: track.customLrcPath ?? null,
    pinnedLrclibId: options?.pinnedLrclibId ?? null,
    forceRefresh: options?.forceRefresh ?? false,
  });
}

export async function searchLyricsCandidates(
  title: string,
  artist: string,
  durationMs: number,
  customQuery?: string | null,
): Promise<LyricsCandidate[]> {
  return invoke<LyricsCandidate[]>("search_lyrics_candidates", {
    title,
    artist,
    durationMs: Math.max(0, Math.round(durationMs)),
    customQuery: customQuery?.trim() ? customQuery.trim() : null,
  });
}

export async function pickLrcFile(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    title: tRuntime("dialog.pickLrc"),
    filters: [{ name: "LRC (.lrc)", extensions: ["lrc", "txt"] }],
  });
  if (!selected) return null;
  return Array.isArray(selected) ? (selected[0] ?? null) : selected;
}

const LOCAL_AUDIO_EXTENSIONS = [
  "mp3",
  "wav",
  "flac",
  "ogg",
  "m4a",
  "aac",
  "opus",
  "webm",
];

function pickLocalAudioOnAndroid(kind: "files" | "folder"): Promise<string[]> | null {
  const bridge = getBodoNative();
  const win = getBodoWindow();
  const fn =
    kind === "files" ? bridge?.pickLocalAudioFiles : bridge?.pickLocalAudioFolder;
  if (!fn || !win) return null;

  return new Promise((resolve) => {
    win.__bodoOnLocalAudioPicked = (json: string) => {
      delete win.__bodoOnLocalAudioPicked;
      try {
        const arr = JSON.parse(json);
        resolve(Array.isArray(arr) ? arr.filter((p) => typeof p === "string") : []);
      } catch {
        resolve([]);
      }
    };
    fn.call(bridge);
  });
}

export async function pickLocalAudioFiles(): Promise<string[]> {
  const androidPick = pickLocalAudioOnAndroid("files");
  if (androidPick) return androidPick;

  const selected = await open({
    multiple: true,
    directory: false,
    title: tRuntime("dialog.pickAudioFiles"),
    filters: [{ name: tRuntime("dialog.audioFilesFilter"), extensions: LOCAL_AUDIO_EXTENSIONS }],
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickLocalAudioFolder(): Promise<string[]> {
  const androidPick = pickLocalAudioOnAndroid("folder");
  if (androidPick) return androidPick;

  const selected = await open({
    multiple: false,
    directory: true,
    title: tRuntime("dialog.pickMusicFolder"),
  });
  if (!selected) return [];
  return Array.isArray(selected) ? selected : [selected];
}

export async function pickLocalImageFile(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    title: tRuntime("dialog.pickCoverImage"),
    filters: [{ name: tRuntime("dialog.imagesFilter"), extensions: ["png", "jpg", "jpeg", "webp"] }],
  });
  if (!selected) return null;
  return Array.isArray(selected) ? (selected[0] ?? null) : selected;
}

export function resolveMediaSrc(src?: string | null): string | undefined {
  if (!src) return undefined;
  if (/^(https?:|data:|blob:|asset:)/i.test(src)) {
    return src;
  }
  return convertFileSrc(src);
}

/**
 * Devuelve una variante ligera (64-120 px) de la portada para miniaturas en listas y sidebar,
 * reduciendo drásticamente el consumo de RAM y texturas de GPU frente a imágenes 640x640.
 */
export function resolveThumbnailSrc(src?: string | null): string | undefined {
  if (!src) return undefined;
  if (/^https?:\/\/i\.scdn\.co\/image\/ab67616d0000b273/i.test(src)) {
    return src.replace(/ab67616d0000b273/i, "ab67616d00004851");
  }
  if (/^https?:\/\/i[0-9]*\.sndcdn\.com\/.*-t500x500\./i.test(src)) {
    return src.replace(/-t500x500\./i, "-large.");
  }
  if (/^https?:\/\/(lh3\.googleusercontent\.com|yt3\.ggpht\.com)\//i.test(src)) {
    if (/=w\d+-h\d+/i.test(src)) {
      return src.replace(/=w\d+-h\d+/i, "=w120-h120");
    }
    if (/=s\d+/i.test(src)) {
      return src.replace(/=s\d+/i, "=s120");
    }
  }
  return resolveMediaSrc(src);
}

export type DetectedUrlPlatform = "soundcloud" | "spotify" | "youtube";

export function detectUrlPlatform(value: string): DetectedUrlPlatform | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^(https?:\/\/)?(www\.|m\.|on\.)?soundcloud\.com\/.+/i.test(trimmed)) {
    return "soundcloud";
  }
  if (
    /^(https?:\/\/)?(open\.spotify\.com\/(intl-[a-z-]+\/)?(playlist|album|track)\/|spotify\.link\/).+/i.test(
      trimmed,
    )
  ) {
    return "spotify";
  }
  if (
    /^(https?:\/\/)?((www\.|m\.|music\.)?youtube\.com\/(watch\?|playlist\?|shorts\/|embed\/)|youtu\.be\/).+/i.test(
      trimmed,
    )
  ) {
    return "youtube";
  }
  return null;
}

export function isImportableUrl(value: string): boolean {
  return detectUrlPlatform(value) !== null;
}

export function isSoundCloudUrl(value: string): boolean {
  return detectUrlPlatform(value) === "soundcloud";
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0:00";
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${seconds
      .toString()
      .padStart(2, "0")}`;
  }
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function formatTotalDuration(totalMs: number): string {
  if (!Number.isFinite(totalMs) || totalMs <= 0) return "0 min";
  const totalMinutes = Math.floor(totalMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return `${hours} h ${minutes} min`;
  }
  return `${Math.max(1, totalMinutes)} min`;
}

export function formatCompactNumber(count?: number | null): string {
  if (!count || count <= 0) return "";
  if (count >= 1_000_000_000) {
    return `${(count / 1_000_000_000).toFixed(2).replace(/\.?0+$/, "")}B`;
  }
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  }
  return String(count);
}

export function formatPlayCount(count?: number | null): string {
  const compact = formatCompactNumber(count);
  return compact ? `${compact}${tRuntime("main.playsSuffix")}` : "";
}

export function formatTrackCount(count?: number | null): string {
  const safe = count ?? 0;
  return safe === 1
    ? tRuntime("common.trackSingular")
    : tRuntime("common.trackPlural", { count: safe });
}

const LOSSLESS_FORMATS = new Set(["FLAC", "WAV", "ALAC", "AIFF"]);

export function getTrackAudioFormat(track: Track | null | undefined): string | null {
  if (!track) return null;
  if (track.audioFormat && track.audioFormat.trim()) {
    return track.audioFormat.trim().toUpperCase();
  }
  if (track.localPath) {
    const match = /\.([a-zA-Z0-9]+)$/.exec(track.localPath.trim());
    if (match) return match[1].toUpperCase();
  }
  return null;
}

export function isLosslessTrack(track: Track | null | undefined): boolean {
  const fmt = getTrackAudioFormat(track);
  return fmt !== null && LOSSLESS_FORMATS.has(fmt);
}

export function isHiResTrack(track: Track | null | undefined): boolean {
  if (!isLosslessTrack(track) || !track) return false;
  return (track.bitDepth ?? 0) >= 24 || (track.sampleRateHz ?? 0) > 48_000;
}

export function formatSampleRate(hz?: number | null): string {
  if (!hz || hz <= 0) return "";
  const khz = hz / 1000;
  const formatted = Number.isInteger(khz)
    ? String(khz)
    : khz.toFixed(1).replace(/\.0$/, "");
  return `${formatted} kHz`;
}

export function formatLocalAudioQuality(track: Track | null | undefined): string {
  if (!track) return "";
  const sampleRate = formatSampleRate(track.sampleRateHz);
  const lossless = isLosslessTrack(track);

  if (lossless && track.bitDepth && track.bitDepth > 0 && sampleRate) {
    return `${track.bitDepth}-bit · ${sampleRate}`;
  }
  if (track.bitrateKbps && track.bitrateKbps > 0 && sampleRate) {
    return `${track.bitrateKbps} kbps · ${sampleRate}`;
  }
  if (track.bitrateKbps && track.bitrateKbps > 0) {
    return `${track.bitrateKbps} kbps`;
  }
  if (sampleRate) {
    return sampleRate;
  }
  return "";
}

export function formatLocalAudioTooltip(track: Track | null | undefined): string {
  if (!track) return "";
  const fmt = getTrackAudioFormat(track) ?? "LOCAL";
  const parts: string[] = [isHiResTrack(track) ? `${fmt} Hi-Res` : fmt];
  if (track.bitDepth && track.bitDepth > 0) {
    parts.push(`${track.bitDepth}-bit`);
  }
  const sr = formatSampleRate(track.sampleRateHz);
  if (sr) parts.push(sr);
  if (track.bitrateKbps && track.bitrateKbps > 0) {
    parts.push(`${track.bitrateKbps} kbps`);
  }
  return parts.join(" · ");
}

export function getAudioBadgeClasses(track: Track | null | undefined): string {
  if (isHiResTrack(track)) {
    return "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30";
  }
  if (isLosslessTrack(track)) {
    return "bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/25";
  }
  return "bg-white/[0.08] text-zinc-300";
}
