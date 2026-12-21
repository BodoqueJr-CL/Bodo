import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  PinnedYouTubeVersion,
  Playlist,
  SyncExchangeResponse,
  SyncMode,
  SyncPayload,
  SyncServerInfo,
  Track,
} from "../types/music";
import { APP_THEME_PRESETS } from "./colorUtils";

const SYNC_SCHEMA_VERSION = 1;

export interface LocalSyncSource {
  playlists: Playlist[];
  likedTracks: Track[];
  history: Track[];
  pinnedYouTubeVersions: Record<string, PinnedYouTubeVersion>;
  settings: AppSettings;
  os?: string;
}

export interface SyncMergeResult {
  playlists: Playlist[];
  likedTracks: Track[];
  history: Track[];
  pinnedYouTubeVersions: Record<string, PinnedYouTubeVersion>;
  settings: AppSettings;
  stats: {
    playlistsCount: number;
    likesCount: number;
    pinnedCount: number;
  };
}

export async function startSyncServer(
  snapshot: SyncPayload,
  deviceName?: string,
): Promise<SyncServerInfo> {
  return invoke<SyncServerInfo>("start_sync_server", {
    snapshot,
    deviceName: deviceName?.trim() || null,
  });
}

export async function stopSyncServer(): Promise<void> {
  return invoke<void>("stop_sync_server");
}

export async function getSyncServerStatus(): Promise<SyncServerInfo | null> {
  return invoke<SyncServerInfo | null>("get_sync_server_status");
}

export async function updateSyncSnapshot(snapshot: SyncPayload): Promise<void> {
  return invoke<void>("update_sync_snapshot", { snapshot });
}

export async function connectAndSync(params: {
  host: string;
  port: number;
  pin: string;
  mode: SyncMode;
  localPayload: SyncPayload | null;
  localDeviceName?: string;
}): Promise<SyncExchangeResponse> {
  return invoke<SyncExchangeResponse>("connect_and_sync", {
    host: params.host,
    port: params.port,
    pin: params.pin,
    mode: params.mode,
    localPayload: params.localPayload,
    localDeviceName: params.localDeviceName?.trim() || null,
  });
}

function isPortableTrack(track: Track | null | undefined): track is Track {
  return Boolean(track && track.id && !track.isLocal);
}

function sanitizePortableTrack(track: Track): Track {
  return {
    ...track,
    localPath: null,
    customLrcPath: null,
  };
}

function sanitizePortablePlaylist(playlist: Playlist): Playlist | null {
  if (playlist.isRemotePreview) return null;
  const portableTracks = playlist.tracks
    .filter(isPortableTrack)
    .map(sanitizePortableTrack);
  // Skip purely local-PC playlists that have zero streamable tracks
  if (playlist.sourcePlatform === "local" && portableTracks.length === 0) {
    return null;
  }
  const portableArtwork =
    playlist.artworkUrl && /^https?:\/\//i.test(playlist.artworkUrl)
      ? playlist.artworkUrl
      : null;
  return {
    ...playlist,
    artworkUrl: portableArtwork,
    localFolderPath: null,
    tracks: portableTracks,
    trackCount: portableTracks.length,
    updatedAt: playlist.updatedAt ?? Date.now(),
  };
}

function pickPortableSettings(settings: AppSettings): Partial<AppSettings> {
  return {
    audioQuality: settings.audioQuality,
    eqEnabled: settings.eqEnabled,
    eqPreset: settings.eqPreset,
    eqBands: [...settings.eqBands] as [number, number, number, number, number],
    normalizeVolume: settings.normalizeVolume,
    playbackRate: settings.playbackRate,
    appTheme: settings.appTheme,
    accentColor: settings.accentColor,
    dynamicAccent: settings.dynamicAccent,
    customBgColor: settings.customBgColor,
    customSurfaceColor: settings.customSurfaceColor,
    density: settings.density,
    motion: settings.motion,
    ambientGlow: settings.ambientGlow,
    showHeroBanner: settings.showHeroBanner,
    skipMusicIntros: settings.skipMusicIntros,
    glassBlur: settings.glassBlur,
    glassRefraction: settings.glassRefraction,
    glassDispersion: settings.glassDispersion,
    glassGlare: settings.glassGlare,
  };
}

export function buildSyncPayload(
  source: LocalSyncSource,
  includeSettings = true,
): SyncPayload {
  const portablePlaylists = source.playlists
    .map(sanitizePortablePlaylist)
    .filter((p): p is Playlist => p !== null);

  const portableLikes = source.likedTracks
    .filter(isPortableTrack)
    .map(sanitizePortableTrack);

  const portableHistory = source.history
    .filter(isPortableTrack)
    .slice(0, 50)
    .map(sanitizePortableTrack);

  return {
    schemaVersion: SYNC_SCHEMA_VERSION,
    exportedAt: Date.now(),
    sourceOs: source.os,
    playlists: portablePlaylists,
    likedTracks: portableLikes,
    history: portableHistory,
    pinnedYouTubeVersions: { ...source.pinnedYouTubeVersions },
    settings: includeSettings ? pickPortableSettings(source.settings) : undefined,
  };
}

function normalizePlaylistKey(pl: Playlist): string {
  if (pl.sourceUrl && pl.sourceUrl.trim()) {
    return `url:${pl.sourceUrl.trim().toLowerCase().replace(/\/+$/, "")}`;
  }
  return `id:${pl.id}`;
}

function applyPinnedMap(
  track: Track,
  pinned: Record<string, PinnedYouTubeVersion>,
): Track {
  const p = pinned[track.id];
  if (!p?.videoId) return track;
  if (track.youtubeVideoId === p.videoId && track.youtubeVideoPinned) {
    return track;
  }
  return {
    ...track,
    youtubeVideoId: p.videoId,
    youtubeVideoPinned: true,
  };
}

function dedupeTracks(lists: Track[][]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const list of lists) {
    for (const track of list) {
      if (!track?.id || seen.has(track.id)) continue;
      seen.add(track.id);
      out.push(track);
    }
  }
  return out;
}

function mergeSinglePlaylist(local: Playlist, incoming: Playlist): Playlist {
  const localTs = local.updatedAt ?? 0;
  const incomingTs = incoming.updatedAt ?? 0;
  const incomingNewer = incomingTs >= localTs;

  // Preserve device's local-only tracks alongside unioned portable tracks
  const primary = incomingNewer ? incoming.tracks : local.tracks;
  const secondary = incomingNewer ? local.tracks : incoming.tracks;
  const mergedTracks = dedupeTracks([primary, secondary]);

  return {
    ...local,
    name: incomingNewer && incoming.name ? incoming.name : local.name,
    description: incomingNewer
      ? (incoming.description ?? local.description)
      : (local.description ?? incoming.description),
    artworkUrl: local.artworkUrl ?? incoming.artworkUrl,
    sourceUrl: local.sourceUrl ?? incoming.sourceUrl,
    sourcePlatform: local.sourcePlatform ?? incoming.sourcePlatform,
    tracks: mergedTracks,
    trackCount: mergedTracks.length,
    updatedAt: Math.max(localTs, incomingTs, Date.now()),
  };
}

function mergeSettingsSafely(
  local: AppSettings,
  incoming?: Partial<AppSettings>,
): AppSettings {
  if (!incoming || typeof incoming !== "object") return local;
  const next: AppSettings = { ...local };
  if (incoming.audioQuality) next.audioQuality = incoming.audioQuality;
  if (typeof incoming.eqEnabled === "boolean") next.eqEnabled = incoming.eqEnabled;
  if (incoming.eqPreset) next.eqPreset = incoming.eqPreset;
  if (Array.isArray(incoming.eqBands) && incoming.eqBands.length === 5) {
    next.eqBands = [
      Number(incoming.eqBands[0]) || 0,
      Number(incoming.eqBands[1]) || 0,
      Number(incoming.eqBands[2]) || 0,
      Number(incoming.eqBands[3]) || 0,
      Number(incoming.eqBands[4]) || 0,
    ];
  }
  if (typeof incoming.normalizeVolume === "boolean") {
    next.normalizeVolume = incoming.normalizeVolume;
  }
  if (
    typeof incoming.playbackRate === "number" &&
    Number.isFinite(incoming.playbackRate)
  ) {
    next.playbackRate = Math.max(0.5, Math.min(2, incoming.playbackRate));
  }
  if (incoming.appTheme && incoming.appTheme in APP_THEME_PRESETS) {
    next.appTheme = incoming.appTheme;
  }
  if (typeof incoming.accentColor === "string" && incoming.accentColor.trim()) {
    next.accentColor = incoming.accentColor;
  }
  if (typeof incoming.dynamicAccent === "boolean") {
    next.dynamicAccent = incoming.dynamicAccent;
  }
  if (incoming.customBgColor !== undefined) {
    next.customBgColor = incoming.customBgColor;
  }
  if (incoming.customSurfaceColor !== undefined) {
    next.customSurfaceColor = incoming.customSurfaceColor;
  }
  if (incoming.density === "comfortable" || incoming.density === "compact") {
    next.density = incoming.density;
  }
  if (incoming.motion === "smooth" || incoming.motion === "reduced") {
    next.motion = incoming.motion;
  }
  if (typeof incoming.ambientGlow === "boolean") {
    next.ambientGlow = incoming.ambientGlow;
  }
  if (typeof incoming.showHeroBanner === "boolean") {
    next.showHeroBanner = incoming.showHeroBanner;
  }
  if (typeof incoming.skipMusicIntros === "boolean") {
    next.skipMusicIntros = incoming.skipMusicIntros;
  }
  if (typeof incoming.glassBlur === "number" && Number.isFinite(incoming.glassBlur)) {
    next.glassBlur = Math.max(0, Math.min(32, incoming.glassBlur));
  }
  if (
    typeof incoming.glassRefraction === "number" &&
    Number.isFinite(incoming.glassRefraction)
  ) {
    next.glassRefraction = Math.max(0, Math.min(100, incoming.glassRefraction));
  }
  if (
    typeof incoming.glassDispersion === "number" &&
    Number.isFinite(incoming.glassDispersion)
  ) {
    next.glassDispersion = Math.max(0, Math.min(100, incoming.glassDispersion));
  }
  if (typeof incoming.glassGlare === "number" && Number.isFinite(incoming.glassGlare)) {
    next.glassGlare = Math.max(0, Math.min(100, incoming.glassGlare));
  }
  return next;
}

export function mergeSyncPayloads(
  local: LocalSyncSource,
  incoming: SyncPayload,
  mode: SyncMode,
  includeSettings = true,
): SyncMergeResult {
  const incomingPlaylists = Array.isArray(incoming.playlists)
    ? incoming.playlists
    : [];
  const incomingLikes = Array.isArray(incoming.likedTracks)
    ? incoming.likedTracks.filter(isPortableTrack)
    : [];
  const incomingHistory = Array.isArray(incoming.history)
    ? incoming.history.filter(isPortableTrack)
    : [];
  const incomingPinned =
    incoming.pinnedYouTubeVersions &&
    typeof incoming.pinnedYouTubeVersions === "object"
      ? incoming.pinnedYouTubeVersions
      : {};

  // Merge pinned YouTube versions (incoming overrides on conflict in pull/merge)
  const mergedPinned: Record<string, PinnedYouTubeVersion> =
    mode === "pull"
      ? { ...local.pinnedYouTubeVersions, ...incomingPinned }
      : { ...local.pinnedYouTubeVersions, ...incomingPinned };

  // Merge playlists while preserving device's local-only folders
  const byKey = new Map<string, Playlist>();
  const order: string[] = [];

  if (mode === "pull") {
    // Keep local-only playlists, replace/update portable playlists with incoming
    for (const pl of local.playlists) {
      if (pl.sourcePlatform === "local" || pl.tracks.some((t) => t.isLocal)) {
        const key = normalizePlaylistKey(pl);
        byKey.set(key, pl);
        order.push(key);
      }
    }
    for (const pl of incomingPlaylists) {
      const key = normalizePlaylistKey(pl);
      const existing = byKey.get(key);
      if (existing) {
        byKey.set(key, mergeSinglePlaylist(existing, pl));
      } else {
        byKey.set(key, pl);
        order.push(key);
      }
    }
  } else {
    // Bidirectional smart merge
    for (const pl of local.playlists) {
      const key = normalizePlaylistKey(pl);
      byKey.set(key, pl);
      order.push(key);
    }
    for (const pl of incomingPlaylists) {
      const key = normalizePlaylistKey(pl);
      const existing = byKey.get(key);
      if (existing) {
        byKey.set(key, mergeSinglePlaylist(existing, pl));
      } else {
        byKey.set(key, pl);
        order.unshift(key);
      }
    }
  }

  const mergedPlaylists = order
    .map((k) => byKey.get(k))
    .filter((p): p is Playlist => Boolean(p))
    .map((pl) => ({
      ...pl,
      tracks: pl.tracks.map((t) => applyPinnedMap(t, mergedPinned)),
    }));

  const localOnlyLikes = local.likedTracks.filter((t) => t.isLocal);
  const mergedLikes =
    mode === "pull"
      ? dedupeTracks([incomingLikes, localOnlyLikes]).map((t) =>
          applyPinnedMap(t, mergedPinned),
        )
      : dedupeTracks([local.likedTracks, incomingLikes]).map((t) =>
          applyPinnedMap(t, mergedPinned),
        );

  const mergedHistory = dedupeTracks([incomingHistory, local.history])
    .slice(0, 50)
    .map((t) => applyPinnedMap(t, mergedPinned));

  const mergedSettings = includeSettings
    ? mergeSettingsSafely(local.settings, incoming.settings)
    : local.settings;

  return {
    playlists: mergedPlaylists,
    likedTracks: mergedLikes,
    history: mergedHistory,
    pinnedYouTubeVersions: mergedPinned,
    settings: mergedSettings,
    stats: {
      playlistsCount: mergedPlaylists.length,
      likesCount: mergedLikes.length,
      pinnedCount: Object.keys(mergedPinned).length,
    },
  };
}

export function parsePairCode(raw: string): {
  host: string;
  port: number;
  pin: string;
} | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Format: bodo://192.168.1.42:47821/482910
  const uriMatch =
    /^bodo:\/\/([^:/\s]+):(\d{2,5})\/(\d{6})$/i.exec(trimmed);
  if (uriMatch) {
    return {
      host: uriMatch[1],
      port: Number(uriMatch[2]),
      pin: uriMatch[3],
    };
  }

  // Format: 192.168.1.42:47821 482910  or  192.168.1.42:47821:482910
  const colonMatch =
    /^([^:\s]+):(\d{2,5})[\s:/·-]+(\d{6})$/.exec(trimmed);
  if (colonMatch) {
    return {
      host: colonMatch[1],
      port: Number(colonMatch[2]),
      pin: colonMatch[3],
    };
  }

  // Format: 192.168.1.42 482910 (default port 47821)
  const simpleMatch = /^(\d{1,3}(?:\.\d{1,3}){3})[\s·-]+(\d{6})$/.exec(trimmed);
  if (simpleMatch) {
    return {
      host: simpleMatch[1],
      port: 47821,
      pin: simpleMatch[2],
    };
  }

  return null;
}

export function parseBackupJson(rawText: string): SyncPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("El archivo no es un respaldo válido de Bodo (.bodo.json).");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Formato de respaldo inválido.");
  }
  const obj = parsed as Partial<SyncPayload>;
  if (!Array.isArray(obj.playlists) && !Array.isArray(obj.likedTracks)) {
    throw new Error("El archivo no contiene playlists ni canciones de Bodo.");
  }
  return {
    schemaVersion: obj.schemaVersion ?? 1,
    exportedAt: obj.exportedAt ?? Date.now(),
    sourceOs: obj.sourceOs,
    playlists: Array.isArray(obj.playlists) ? obj.playlists : [],
    likedTracks: Array.isArray(obj.likedTracks) ? obj.likedTracks : [],
    history: Array.isArray(obj.history) ? obj.history : [],
    pinnedYouTubeVersions:
      obj.pinnedYouTubeVersions && typeof obj.pinnedYouTubeVersions === "object"
        ? obj.pinnedYouTubeVersions
        : {},
    settings: obj.settings,
  };
}

export function triggerBackupDownload(payload: SyncPayload) {
  const stamp = new Date().toISOString().slice(0, 10);
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `bodo-backup-${stamp}.bodo.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
