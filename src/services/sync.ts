import { invoke } from "@tauri-apps/api/core";
import { tRuntime } from "../i18n";
import type {
  AppSettings,
  DiscoveredPeer,
  HandoffPullResponse,
  PairedDevice,
  PairResponse,
  PeerStatusResponse,
  PinnedYouTubeVersion,
  PlaybackSnapshot,
  Playlist,
  RemoteControlAction,
  RepeatMode,
  SyncConfig,
  SyncExchangeResponse,
  SyncMode,
  SyncPayload,
  SyncServerInfo,
  Track,
} from "../types/music";
import { APP_THEME_PRESETS, isValidHex, normalizeHex } from "./colorUtils";

const SYNC_SCHEMA_VERSION = 2;
const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface SyncScopeOptions {
  syncPlaylists?: boolean;
  syncLikes?: boolean;
  syncHistory?: boolean;
  syncPinnedVersions?: boolean;
  syncAppearance?: boolean;
}

export interface LocalSyncSource {
  playlists: Playlist[];
  likedTracks: Track[];
  history: Track[];
  pinnedYouTubeVersions: Record<string, PinnedYouTubeVersion>;
  deletedPlaylists?: Record<string, number>;
  deletedLikes?: Record<string, number>;
  settings: AppSettings;
  os?: string;
}

export interface SyncMergeResult {
  playlists: Playlist[];
  likedTracks: Track[];
  history: Track[];
  pinnedYouTubeVersions: Record<string, PinnedYouTubeVersion>;
  deletedPlaylists: Record<string, number>;
  deletedLikes: Record<string, number>;
  settings: AppSettings;
  stats: {
    playlistsCount: number;
    likesCount: number;
    pinnedCount: number;
  };
}

export function generateDeviceId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const rand = () => Math.random().toString(36).slice(2, 10);
  return `bodo-${Date.now().toString(36)}-${rand()}-${rand()}`;
}

export function createDefaultSyncConfig(os?: string): SyncConfig {
  const isAndroid =
    os?.toLowerCase() === "android" ||
    (typeof navigator !== "undefined" && /android/i.test(navigator.userAgent));
  return {
    deviceId: generateDeviceId(),
    deviceName: isAndroid ? "Mi Android" : "Mi PC",
    autoStartConnect: true,
    autoSyncLibrary: true,
    syncPlaylists: true,
    syncLikes: true,
    syncHistory: true,
    syncPinnedVersions: true,
    syncAppearance: false,
    handoffPauseSource: true,
    handoffAutoAccept: true,
  };
}

export async function startSyncServer(params: {
  snapshot: SyncPayload;
  playback?: PlaybackSnapshot | null;
  deviceId: string;
  deviceName?: string;
  trustedPeers: PairedDevice[];
}): Promise<SyncServerInfo> {
  return invoke<SyncServerInfo>("start_sync_server", {
    snapshot: params.snapshot,
    playback: params.playback ?? null,
    deviceId: params.deviceId,
    deviceName: params.deviceName?.trim() || null,
    trustedPeers: params.trustedPeers.map((p) => ({
      deviceId: p.deviceId,
      deviceName: p.deviceName,
      os: p.os,
      token: p.token,
      lastIp: p.lastIp,
      port: p.port,
    })),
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

export async function updateSyncPlayback(
  playback: PlaybackSnapshot,
): Promise<void> {
  return invoke<void>("update_sync_playback", { playback });
}

export async function updateSyncTrustedPeers(
  peers: PairedDevice[],
): Promise<void> {
  return invoke<void>("update_sync_trusted_peers", {
    peers: peers.map((p) => ({
      deviceId: p.deviceId,
      deviceName: p.deviceName,
      os: p.os,
      token: p.token,
      lastIp: p.lastIp,
      port: p.port,
    })),
  });
}

export async function updateSyncDeviceName(
  deviceName: string,
): Promise<SyncServerInfo | null> {
  return invoke<SyncServerInfo | null>("update_sync_device_name", {
    deviceName,
  });
}

export async function discoverLanPeers(): Promise<DiscoveredPeer[]> {
  return invoke<DiscoveredPeer[]>("discover_lan_peers");
}

export async function pairWithPeer(params: {
  host: string;
  port: number;
  pin: string;
  localDeviceId: string;
  localDeviceName: string;
  localPort: number;
}): Promise<PairResponse> {
  return invoke<PairResponse>("pair_with_peer", {
    host: params.host,
    port: params.port,
    pin: params.pin,
    localDeviceId: params.localDeviceId,
    localDeviceName: params.localDeviceName,
    localPort: params.localPort,
  });
}

export async function fetchPeerStatus(params: {
  host: string;
  port: number;
  token?: string | null;
  pin?: string | null;
}): Promise<PeerStatusResponse> {
  return invoke<PeerStatusResponse>("fetch_peer_status", {
    host: params.host,
    port: params.port,
    token: params.token ?? null,
    pin: params.pin ?? null,
  });
}

export async function connectAndSync(params: {
  host: string;
  port: number;
  pin?: string | null;
  token?: string | null;
  mode: SyncMode;
  localPayload: SyncPayload | null;
  localDeviceId?: string;
  localDeviceName?: string;
}): Promise<SyncExchangeResponse> {
  return invoke<SyncExchangeResponse>("connect_and_sync", {
    host: params.host,
    port: params.port,
    pin: params.pin?.trim() || null,
    token: params.token?.trim() || null,
    mode: params.mode,
    localPayload: params.localPayload,
    localDeviceId: params.localDeviceId?.trim() || null,
    localDeviceName: params.localDeviceName?.trim() || null,
  });
}

export async function sendPeerHandoff(params: {
  host: string;
  port: number;
  token: string;
  playback: PlaybackSnapshot;
  localDeviceId: string;
  localDeviceName: string;
  autoPlay?: boolean;
}): Promise<void> {
  return invoke<void>("send_peer_handoff", {
    host: params.host,
    port: params.port,
    token: params.token,
    playback: params.playback,
    localDeviceId: params.localDeviceId,
    localDeviceName: params.localDeviceName,
    autoPlay: params.autoPlay ?? true,
  });
}

export async function pullPeerHandoff(params: {
  host: string;
  port: number;
  token: string;
  localDeviceId: string;
  localDeviceName: string;
  pauseSource?: boolean;
}): Promise<HandoffPullResponse> {
  return invoke<HandoffPullResponse>("pull_peer_handoff", {
    host: params.host,
    port: params.port,
    token: params.token,
    localDeviceId: params.localDeviceId,
    localDeviceName: params.localDeviceName,
    pauseSource: params.pauseSource ?? true,
  });
}

export async function sendPeerRemoteCommand(params: {
  host: string;
  port: number;
  token: string;
  localDeviceId: string;
  localDeviceName: string;
  action: RemoteControlAction;
  value?: number | null;
}): Promise<void> {
  return invoke<void>("send_peer_remote_command", {
    host: params.host,
    port: params.port,
    token: params.token,
    localDeviceId: params.localDeviceId,
    localDeviceName: params.localDeviceName,
    action: params.action,
    value: params.value ?? null,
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
    visualizerEnabled: settings.visualizerEnabled,
    visualizerStyle: settings.visualizerStyle,
    visualizerPlacement: settings.visualizerPlacement,
    skipMusicIntros: settings.skipMusicIntros,
    glassBlur: settings.glassBlur,
    glassRefraction: settings.glassRefraction,
    glassDispersion: settings.glassDispersion,
    glassGlare: settings.glassGlare,
    appearanceUpdatedAt: settings.appearanceUpdatedAt ?? 0,
  };
}

function pruneTombstones(
  map?: Record<string, number>,
): Record<string, number> {
  if (!map || typeof map !== "object") return {};
  const cutoff = Date.now() - TOMBSTONE_TTL_MS;
  const out: Record<string, number> = {};
  for (const [k, ts] of Object.entries(map)) {
    if (typeof ts === "number" && Number.isFinite(ts) && ts >= cutoff) {
      out[k] = ts;
    }
  }
  return out;
}

export function buildPlaybackSnapshot(params: {
  currentTrack: Track | null;
  queue: Track[];
  queueIndex: number;
  positionMs: number;
  durationMs: number;
  isPlaying: boolean;
  repeatMode: RepeatMode;
  isShuffled: boolean;
  volume: number;
}): PlaybackSnapshot {
  const portableCurrent = isPortableTrack(params.currentTrack)
    ? sanitizePortableTrack(params.currentTrack)
    : null;

  // Keep up to 150 portable tracks centered around active track for fast handoff
  const indexedPortable = params.queue
    .map((track, idx) => ({ track, idx }))
    .filter((entry): entry is { track: Track; idx: number } =>
      isPortableTrack(entry.track),
    );

  let start = 0;
  if (indexedPortable.length > 150 && params.queueIndex >= 0) {
    const pos = indexedPortable.findIndex((e) => e.idx === params.queueIndex);
    if (pos >= 0) {
      start = Math.max(0, Math.min(pos - 20, indexedPortable.length - 150));
    }
  }
  const sliced = indexedPortable
    .slice(start, start + 150)
    .map((e) => sanitizePortableTrack(e.track));

  let mappedIndex = portableCurrent
    ? sliced.findIndex((t) => t.id === portableCurrent.id)
    : -1;
  if (portableCurrent && mappedIndex < 0) {
    sliced.unshift(portableCurrent);
    mappedIndex = 0;
  }

  return {
    track: portableCurrent,
    queue: sliced,
    queueIndex: mappedIndex,
    positionMs: Math.max(0, Math.round(params.positionMs || 0)),
    durationMs: Math.max(
      0,
      Math.round(params.durationMs || portableCurrent?.durationMs || 0),
    ),
    isPlaying: Boolean(params.isPlaying && portableCurrent),
    repeatMode: params.repeatMode,
    isShuffled: params.isShuffled,
    volume: Math.max(0, Math.min(1, params.volume)),
    updatedAt: Date.now(),
  };
}

export function buildSyncPayload(
  source: LocalSyncSource,
  options: boolean | SyncScopeOptions = true,
): SyncPayload {
  const scope: Required<SyncScopeOptions> =
    typeof options === "boolean"
      ? {
          syncPlaylists: true,
          syncLikes: true,
          syncHistory: true,
          syncPinnedVersions: true,
          syncAppearance: options,
        }
      : {
          syncPlaylists: options.syncPlaylists ?? true,
          syncLikes: options.syncLikes ?? true,
          syncHistory: options.syncHistory ?? true,
          syncPinnedVersions: options.syncPinnedVersions ?? true,
          syncAppearance: options.syncAppearance ?? false,
        };

  const portablePlaylists = scope.syncPlaylists
    ? source.playlists
        .map(sanitizePortablePlaylist)
        .filter((p): p is Playlist => p !== null)
    : [];

  const portableLikes = scope.syncLikes
    ? source.likedTracks.filter(isPortableTrack).map(sanitizePortableTrack)
    : [];

  const portableHistory = scope.syncHistory
    ? source.history
        .filter(isPortableTrack)
        .slice(0, 50)
        .map(sanitizePortableTrack)
    : [];

  return {
    schemaVersion: SYNC_SCHEMA_VERSION,
    exportedAt: Date.now(),
    sourceOs: source.os,
    playlists: portablePlaylists,
    likedTracks: portableLikes,
    history: portableHistory,
    pinnedYouTubeVersions: scope.syncPinnedVersions
      ? { ...source.pinnedYouTubeVersions }
      : {},
    deletedPlaylists: scope.syncPlaylists
      ? pruneTombstones(source.deletedPlaylists)
      : undefined,
    deletedLikes: scope.syncLikes
      ? pruneTombstones(source.deletedLikes)
      : undefined,
    settings: scope.syncAppearance
      ? pickPortableSettings(source.settings)
      : undefined,
  };
}

export function normalizePlaylistSyncKey(pl: Playlist): string {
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

function mergeTombstoneMaps(
  local?: Record<string, number>,
  incoming?: Record<string, number>,
): Record<string, number> {
  const a = pruneTombstones(local);
  const b = pruneTombstones(incoming);
  const out: Record<string, number> = { ...a };
  for (const [k, ts] of Object.entries(b)) {
    if (!out[k] || ts > out[k]) {
      out[k] = ts;
    }
  }
  return out;
}

function mergeSettingsSafely(
  local: AppSettings,
  incoming?: Partial<AppSettings>,
  mode: SyncMode = "merge",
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
  if (typeof incoming.skipMusicIntros === "boolean") {
    next.skipMusicIntros = incoming.skipMusicIntros;
  }

  // Last-write-wins for appearance fields during merge so a stale peer snapshot
  // never reverts freshly chosen themes, custom colors, or Liquid Glass sliders.
  const localTs =
    typeof local.appearanceUpdatedAt === "number" &&
    Number.isFinite(local.appearanceUpdatedAt)
      ? local.appearanceUpdatedAt
      : 0;
  const incomingTs =
    typeof incoming.appearanceUpdatedAt === "number" &&
    Number.isFinite(incoming.appearanceUpdatedAt)
      ? incoming.appearanceUpdatedAt
      : 0;
  const applyIncomingAppearance = mode === "pull" || incomingTs >= localTs;
  if (!applyIncomingAppearance) {
    return next;
  }

  if (incoming.appTheme && incoming.appTheme in APP_THEME_PRESETS) {
    next.appTheme = incoming.appTheme;
  }
  if (typeof incoming.accentColor === "string" && isValidHex(incoming.accentColor)) {
    next.accentColor = normalizeHex(incoming.accentColor);
  }
  if (typeof incoming.dynamicAccent === "boolean") {
    next.dynamicAccent = incoming.dynamicAccent;
  }
  if (incoming.customBgColor === null) {
    next.customBgColor = null;
  } else if (
    typeof incoming.customBgColor === "string" &&
    isValidHex(incoming.customBgColor)
  ) {
    next.customBgColor = normalizeHex(incoming.customBgColor);
  }
  if (incoming.customSurfaceColor === null) {
    next.customSurfaceColor = null;
  } else if (
    typeof incoming.customSurfaceColor === "string" &&
    isValidHex(incoming.customSurfaceColor)
  ) {
    next.customSurfaceColor = normalizeHex(incoming.customSurfaceColor);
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
  if (typeof incoming.visualizerEnabled === "boolean") {
    next.visualizerEnabled = incoming.visualizerEnabled;
  }
  if (incoming.visualizerStyle === "bars" || incoming.visualizerStyle === "mirror" || incoming.visualizerStyle === "wave") {
    next.visualizerStyle = incoming.visualizerStyle;
  }
  if (incoming.visualizerPlacement === "background" || incoming.visualizerPlacement === "compact") {
    next.visualizerPlacement = incoming.visualizerPlacement;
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
  if (incomingTs > 0 || mode === "pull") {
    next.appearanceUpdatedAt = incomingTs;
  }
  return next;
}

export function mergeSyncPayloads(
  local: LocalSyncSource,
  incoming: SyncPayload,
  mode: SyncMode,
  options: boolean | SyncScopeOptions = true,
): SyncMergeResult {
  const scope: Required<SyncScopeOptions> =
    typeof options === "boolean"
      ? {
          syncPlaylists: true,
          syncLikes: true,
          syncHistory: true,
          syncPinnedVersions: true,
          syncAppearance: options,
        }
      : {
          syncPlaylists: options.syncPlaylists ?? true,
          syncLikes: options.syncLikes ?? true,
          syncHistory: options.syncHistory ?? true,
          syncPinnedVersions: options.syncPinnedVersions ?? true,
          syncAppearance: options.syncAppearance ?? false,
        };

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

  const mergedDeletedPlaylists = scope.syncPlaylists
    ? mergeTombstoneMaps(local.deletedPlaylists, incoming.deletedPlaylists)
    : pruneTombstones(local.deletedPlaylists);
  const mergedDeletedLikes = scope.syncLikes
    ? mergeTombstoneMaps(local.deletedLikes, incoming.deletedLikes)
    : pruneTombstones(local.deletedLikes);

  const mergedPinned: Record<string, PinnedYouTubeVersion> =
    scope.syncPinnedVersions
      ? { ...local.pinnedYouTubeVersions, ...incomingPinned }
      : { ...local.pinnedYouTubeVersions };

  // Merge playlists while preserving device's local-only folders & respecting tombstones
  let mergedPlaylists = local.playlists;
  if (scope.syncPlaylists) {
    const byKey = new Map<string, Playlist>();
    const order: string[] = [];

    const isDeleted = (pl: Playlist) => {
      if (pl.sourcePlatform === "local" || pl.tracks.some((t) => t.isLocal)) {
        return false;
      }
      const key = normalizePlaylistSyncKey(pl);
      const delTs = mergedDeletedPlaylists[key] ?? mergedDeletedPlaylists[`id:${pl.id}`];
      if (!delTs) return false;
      const plTs = pl.updatedAt ?? 0;
      return delTs > plTs;
    };

    if (mode === "pull") {
      for (const pl of local.playlists) {
        if (pl.sourcePlatform === "local" || pl.tracks.some((t) => t.isLocal)) {
          const key = normalizePlaylistSyncKey(pl);
          byKey.set(key, pl);
          order.push(key);
        }
      }
      for (const pl of incomingPlaylists) {
        const key = normalizePlaylistSyncKey(pl);
        const existing = byKey.get(key);
        if (existing) {
          byKey.set(key, mergeSinglePlaylist(existing, pl));
        } else {
          byKey.set(key, pl);
          order.push(key);
        }
      }
    } else {
      for (const pl of local.playlists) {
        if (isDeleted(pl)) continue;
        const key = normalizePlaylistSyncKey(pl);
        byKey.set(key, pl);
        order.push(key);
      }
      for (const pl of incomingPlaylists) {
        if (isDeleted(pl)) continue;
        const key = normalizePlaylistSyncKey(pl);
        const existing = byKey.get(key);
        if (existing) {
          byKey.set(key, mergeSinglePlaylist(existing, pl));
        } else {
          byKey.set(key, pl);
          order.unshift(key);
        }
      }
    }

    mergedPlaylists = order
      .map((k) => byKey.get(k))
      .filter((p): p is Playlist => Boolean(p))
      .map((pl) => ({
        ...pl,
        tracks: pl.tracks.map((t) => applyPinnedMap(t, mergedPinned)),
      }));
  } else if (scope.syncPinnedVersions) {
    mergedPlaylists = local.playlists.map((pl) => ({
      ...pl,
      tracks: pl.tracks.map((t) => applyPinnedMap(t, mergedPinned)),
    }));
  }

  let mergedLikes = local.likedTracks;
  if (scope.syncLikes) {
    const localOnlyLikes = local.likedTracks.filter((t) => t.isLocal);
    if (mode === "pull") {
      mergedLikes = dedupeTracks([incomingLikes, localOnlyLikes]).map((t) =>
        applyPinnedMap(t, mergedPinned),
      );
    } else {
      const remoteDeletedSet = new Set(Object.keys(incoming.deletedLikes ?? {}));
      const localDeletedSet = new Set(Object.keys(local.deletedLikes ?? {}));
      const keptLocal = local.likedTracks.filter(
        (t) => t.isLocal || !remoteDeletedSet.has(t.id),
      );
      const keptIncoming = incomingLikes.filter(
        (t) => !localDeletedSet.has(t.id),
      );
      mergedLikes = dedupeTracks([keptLocal, keptIncoming]).map((t) =>
        applyPinnedMap(t, mergedPinned),
      );
    }
  } else if (scope.syncPinnedVersions) {
    mergedLikes = local.likedTracks.map((t) => applyPinnedMap(t, mergedPinned));
  }

  const mergedHistory = scope.syncHistory
    ? dedupeTracks([incomingHistory, local.history])
        .slice(0, 50)
        .map((t) => applyPinnedMap(t, mergedPinned))
    : local.history;

  const mergedSettings = scope.syncAppearance
    ? mergeSettingsSafely(local.settings, incoming.settings, mode)
    : local.settings;

  return {
    playlists: mergedPlaylists,
    likedTracks: mergedLikes,
    history: mergedHistory,
    pinnedYouTubeVersions: mergedPinned,
    deletedPlaylists: mergedDeletedPlaylists,
    deletedLikes: mergedDeletedLikes,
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
    throw new Error(tRuntime("sync.backupInvalidFile"));
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error(tRuntime("sync.backupInvalidFormat"));
  }
  const obj = parsed as Partial<SyncPayload>;
  if (!Array.isArray(obj.playlists) && !Array.isArray(obj.likedTracks)) {
    throw new Error(tRuntime("sync.backupEmpty"));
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
    deletedPlaylists:
      obj.deletedPlaylists && typeof obj.deletedPlaylists === "object"
        ? obj.deletedPlaylists
        : undefined,
    deletedLikes:
      obj.deletedLikes && typeof obj.deletedLikes === "object"
        ? obj.deletedLikes
        : undefined,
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
