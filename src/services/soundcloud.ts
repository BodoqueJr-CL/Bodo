import { invoke } from "@tauri-apps/api/core";
import type {
  AppInfo,
  AudioQuality,
  HomeFeed,
  ResolvedResource,
  SearchResults,
  StreamResult,
  TranscodingInfo,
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

export function isSoundCloudUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return /^(https?:\/\/)?(www\.|m\.|on\.)?soundcloud\.com\/.+/i.test(trimmed);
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

export function formatPlayCount(count?: number | null): string {
  if (!count || count <= 0) return "";
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M reproducciones`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}K reproducciones`;
  }
  return `${count} reproducciones`;
}

export function formatTrackCount(count?: number | null): string {
  const safe = count ?? 0;
  return safe === 1 ? "1 canción" : `${safe} canciones`;
}
