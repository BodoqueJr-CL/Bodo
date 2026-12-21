export interface TranscodingInfo {
  url: string;
  protocol: string;
  mimeType: string;
  quality?: string | null;
  snipped: boolean;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  artistVerified?: boolean;
  artworkUrl?: string | null;
  durationMs: number;
  playbackCount?: number | null;
  permalinkUrl?: string | null;
  trackAuthorization?: string | null;
  transcodings?: TranscodingInfo[];
  isLocal?: boolean;
  localPath?: string | null;
  sourcePlatform?: PlaylistSourcePlatform | null;
  youtubeVideoId?: string | null;
  youtubeVideoPinned?: boolean;
  audioFormat?: string | null;
  bitrateKbps?: number | null;
  sampleRateHz?: number | null;
  bitDepth?: number | null;
  customLrcPath?: string | null;
}

export interface LyricLine {
  timeMs: number | null;
  text: string;
}

export interface LyricsResult {
  synced: boolean;
  source: "custom" | "sidecar" | "embedded" | "online";
  lines: LyricLine[];
  filePath?: string | null;
}

export type PlaylistSourcePlatform = "soundcloud" | "spotify" | "youtube" | "local";

export type PlaylistCreateMode = "menu" | "import" | "local" | "empty";

export interface ImportProgress {
  platform: string;
  stage: string;
  current: number;
  total: number;
  matched: number;
  title?: string | null;
}

export interface SpotifyCredentialsStatus {
  configured: boolean;
  clientIdPreview?: string | null;
}

export interface Playlist {
  id: string;
  name: string;
  description?: string | null;
  creator?: string;
  creatorVerified?: boolean;
  artworkUrl?: string | null;
  sourceUrl?: string | null;
  sourcePlatform?: PlaylistSourcePlatform | null;
  localFolderPath?: string | null;
  totalSourceTracks?: number | null;
  truncatedAtLimit?: boolean | null;
  isImported?: boolean;
  isRemotePreview?: boolean;
  trackCount?: number;
  tracks: Track[];
  updatedAt?: number;
}

export interface HomePlaylistCard {
  id: string;
  title: string;
  creator: string;
  creatorVerified: boolean;
  artworkUrl?: string | null;
  permalinkUrl: string;
  trackCount?: number | null;
  playbackCount?: number | null;
  kind: string;
}

export interface HomeSection {
  id: string;
  title: string;
  items: HomePlaylistCard[];
}

export interface HomeFeed {
  sections: HomeSection[];
}

export interface SearchResults {
  tracks: Track[];
  playlists: HomePlaylistCard[];
}

export interface ResolvedPlaylistPayload {
  id: string;
  title: string;
  description?: string | null;
  creator: string;
  creatorVerified: boolean;
  artworkUrl?: string | null;
  permalinkUrl: string;
  trackCount: number;
  tracks: Track[];
  sourcePlatform?: PlaylistSourcePlatform | null;
  totalSourceTracks?: number | null;
  truncatedAtLimit?: boolean | null;
}

export type ResolvedResource =
  | { kind: "playlist"; playlist: ResolvedPlaylistPayload }
  | { kind: "track"; track: Track };

export interface StreamResult {
  url: string;
  protocol: string;
  mimeType: string;
}

export interface YouTubeAudioResult {
  videoId: string;
  streamKey: string;
  url: string;
  protocol: string;
  mimeType: string;
  durationMs: number;
  abrKbps?: number | null;
}

export type YouTubeSourceKind =
  | "ytmusic_song"
  | "topic"
  | "official_audio"
  | "music_video"
  | "other";

export interface YouTubeCandidate {
  videoId: string;
  title: string;
  channel: string;
  album?: string | null;
  durationMs: number;
  thumbnailUrl?: string | null;
  sourceKind: YouTubeSourceKind;
}

export interface SkipSegment {
  startSec: number;
  endSec: number;
}

export interface PinnedYouTubeVersion {
  videoId: string;
  title?: string | null;
  channel?: string | null;
}

export interface YtDlpStatus {
  available: boolean;
  version?: string | null;
  source?: string | null;
  path?: string | null;
}

export interface YtDlpEvent {
  state: string;
  message: string;
  status?: YtDlpStatus | null;
}

export interface AudioCacheInfo {
  fileCount: number;
  totalBytes: number;
}

export interface AppInfo {
  name: string;
  version: string;
  os: string;
}

export type AudioQuality = "high" | "standard" | "auto";
export type AppThemeId = "bodo" | "liquid-glass" | "greenify";
export type InterfaceDensity = "comfortable" | "compact";
export type MotionMode = "smooth" | "reduced";
export type EqPreset = "flat" | "bass" | "electronic" | "vocal" | "lofi" | "custom";

export interface AppSettings {
  audioQuality: AudioQuality;
  eqEnabled: boolean;
  eqPreset: EqPreset;
  eqBands: [number, number, number, number, number];
  normalizeVolume: boolean;
  playbackRate: number;
  lowRamBuffer: boolean;
  appTheme: AppThemeId;
  accentColor: string;
  dynamicAccent: boolean;
  customBgColor: string | null;
  customSurfaceColor: string | null;
  density: InterfaceDensity;
  motion: MotionMode;
  ambientGlow: boolean;
  showHeroBanner: boolean;
  openQueueOnStart: boolean;
  skipMusicIntros: boolean;
  closeToTray: boolean;
  glassBlur: number;
  glassRefraction: number;
  glassDispersion: number;
  glassGlare: number;
}

export const EQ_PRESETS: Record<Exclude<EqPreset, "custom">, [number, number, number, number, number]> = {
  flat: [0, 0, 0, 0, 0],
  bass: [7, 4, 0, 1, 2],
  electronic: [5, 2, -1, 3, 5],
  vocal: [-2, 1, 5, 4, 1],
  lofi: [3, 2, 0, -2, -5],
};

export const DEFAULT_SETTINGS: AppSettings = {
  audioQuality: "high",
  eqEnabled: false,
  eqPreset: "flat",
  eqBands: [0, 0, 0, 0, 0],
  normalizeVolume: false,
  playbackRate: 1,
  lowRamBuffer: false,
  appTheme: "bodo",
  accentColor: "#ff4b33",
  dynamicAccent: false,
  customBgColor: null,
  customSurfaceColor: null,
  density: "comfortable",
  motion: "smooth",
  ambientGlow: true,
  showHeroBanner: true,
  openQueueOnStart: true,
  skipMusicIntros: true,
  closeToTray: true,
  glassBlur: 15,
  glassRefraction: 100,
  glassDispersion: 50,
  glassGlare: 50,
};

export type RepeatMode = "off" | "all" | "one";

export type ActiveView = "home" | "search" | "library" | "liked" | "playlist" | "settings";

export type LibraryTab = "playlists" | "local";

export type SettingsTab = "audio" | "appearance" | "sync" | "app" | "about";

export type QueueTab = "queue" | "history" | "lyrics";

export type AudioStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface ToastMessage {
  id: number;
  text: string;
  tone: "info" | "success" | "error";
}

export type SyncMode = "merge" | "push" | "pull";

export interface SyncServerInfo {
  running: boolean;
  ip: string;
  port: number;
  pin: string;
  deviceName: string;
  os: string;
  pairCode: string;
}

export interface SyncPayload {
  schemaVersion: number;
  exportedAt: number;
  sourceOs?: string;
  playlists: Playlist[];
  likedTracks: Track[];
  history: Track[];
  pinnedYouTubeVersions: Record<string, PinnedYouTubeVersion>;
  settings?: Partial<AppSettings>;
}

export interface SyncIncomingEvent {
  mode: SyncMode;
  fromDevice: string;
  fromOs: string;
  payload: SyncPayload;
}

export interface SyncExchangeResponse {
  deviceName: string;
  os: string;
  payload?: SyncPayload | null;
}
