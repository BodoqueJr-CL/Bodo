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
  album?: string | null;
  genre?: string | null;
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
  strictYouTubeVideoId?: boolean;
  audioFormat?: string | null;
  bitrateKbps?: number | null;
  sampleRateHz?: number | null;
  bitDepth?: number | null;
  customLrcPath?: string | null;
}

export interface LyricWord {
  timeMs: number;
  endMs?: number;
  text: string;
}

export interface LyricLine {
  timeMs: number | null;
  text: string;
  words?: LyricWord[];
}

export interface LyricsResult {
  synced: boolean;
  wordSynced?: boolean;
  source: "custom" | "sidecar" | "embedded" | "online";
  lines: LyricLine[];
  filePath?: string | null;
  lrclibId?: number | null;
  trackName?: string | null;
  artistName?: string | null;
}

export interface LyricsCandidate {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string | null;
  durationMs: number;
  synced: boolean;
  instrumental: boolean;
  preview: string;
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

export interface ArtistSummary {
  id: string;
  name: string;
  username: string;
  verified: boolean;
  avatarUrl?: string | null;
  permalinkUrl: string;
  followersCount?: number | null;
  trackCount?: number | null;
  city?: string | null;
  country?: string | null;
}

export interface ArtistProfile {
  artist: ArtistSummary;
  description?: string | null;
  bannerUrl?: string | null;
  topTracks: Track[];
  tracks: Track[];
  playlists: HomePlaylistCard[];
}

export type VisualizerStyle = "bars" | "mirror" | "wave";
export type VisualizerPlacement = "background" | "compact";

export interface TrackListenStat {
  trackId: string;
  title: string;
  artist: string;
  artworkUrl?: string | null;
  genre?: string | null;
  sourcePlatform?: PlaylistSourcePlatform | null;
  playCount: number;
  totalListenMs: number;
  lastPlayedAt: number;
}

export interface ListeningStats {
  totalListenMs: number;
  totalPlays: number;
  tracks: Record<string, TrackListenStat>;
  dailyMs: Record<string, number>;
  hourlyPlays: number[];
  firstRecordedAt: number | null;
}

export interface SearchResults {
  tracks: Track[];
  playlists: HomePlaylistCard[];
  artists?: ArtistSummary[];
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

export interface StorageInfo {
  path: string;
  isInstallDir: boolean;
}

export interface McpConfig {
  autoStart: boolean;
  port: number;
  requireAuth: boolean;
  token: string;
}

export interface McpServerInfo {
  running: boolean;
  host: string;
  port: number;
  url: string;
  requireAuth: boolean;
  token?: string | null;
  protocolVersion: string;
  lastClient?: string | null;
  requestCount: number;
}

export interface McpCommandEvent {
  requestId: string;
  tool: string;
  args: Record<string, unknown>;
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
export type AppLanguage = "auto" | "es" | "en" | "pt" | "fr" | "de";
export type ResolvedLanguage = Exclude<AppLanguage, "auto">;

export interface AppSettings {
  audioQuality: AudioQuality;
  eqEnabled: boolean;
  eqPreset: EqPreset;
  eqBands: [number, number, number, number, number];
  normalizeVolume: boolean;
  playbackRate: number;
  lowRamBuffer: boolean;
  crossfadeEnabled: boolean;
  crossfadeDurationSec: number;
  fadeOnPlayPause: boolean;
  pauseFadeDurationMs: number;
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
  launchAtStartup: boolean;
  customTitleBar: boolean;
  language: AppLanguage;
  autoCheckUpdates: boolean;
  autoInstallUpdates: boolean;
  downloadFolder: string | null;
  downloadFolderLabel: string | null;
  downloadMp3Bitrate: 192 | 256 | 320;
  audioOutputDeviceId: string;
  visualizerEnabled: boolean;
  visualizerStyle: VisualizerStyle;
  visualizerPlacement: VisualizerPlacement;
  glassBlur: number;
  glassRefraction: number;
  glassDispersion: number;
  glassGlare: number;
  appearanceUpdatedAt?: number;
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
  crossfadeEnabled: false,
  crossfadeDurationSec: 4,
  fadeOnPlayPause: true,
  pauseFadeDurationMs: 220,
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
  launchAtStartup: false,
  customTitleBar: true,
  language: "auto",
  autoCheckUpdates: true,
  autoInstallUpdates: false,
  downloadFolder: null,
  downloadFolderLabel: null,
  downloadMp3Bitrate: 320,
  audioOutputDeviceId: "default",
  visualizerEnabled: true,
  visualizerStyle: "bars",
  visualizerPlacement: "background",
  glassBlur: 15,
  glassRefraction: 100,
  glassDispersion: 50,
  glassGlare: 50,
  appearanceUpdatedAt: 0,
};

export type RepeatMode = "off" | "all" | "one";

export type ActiveView =
  | "home"
  | "search"
  | "library"
  | "liked"
  | "playlist"
  | "settings"
  | "stats"
  | "artist";

export type LibraryTab = "playlists" | "local";

export type SettingsTab =
  | "audio"
  | "appearance"
  | "sync"
  | "integrations"
  | "mcp"
  | "app"
  | "about";

export interface IntegrationsStatus {
  discordEnabled: boolean;
  discordState:
    | "disabled"
    | "waiting_discord"
    | "connected"
    | "error"
    | string;
  discordMessage?: string | null;
}

export interface DownloadResult {
  filePath: string;
  fileName: string;
  mimeType: string;
  format: string;
  bitrateKbps: number;
  skipped: boolean;
  sizeBytes: number;
}

export interface DownloadProgressState {
  active: boolean;
  label: string;
  current: number;
  total: number;
  completed: number;
  skipped: number;
  failed: number;
  currentTrackTitle: string;
  cancelled: boolean;
}

export type QueueTab = "queue" | "history" | "lyrics";

export type AudioStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface ToastMessage {
  id: number;
  text: string;
  tone: "info" | "success" | "error";
}

export type SyncMode = "merge" | "push" | "pull";

export interface SyncConfig {
  deviceId: string;
  deviceName: string;
  autoStartConnect: boolean;
  autoSyncLibrary: boolean;
  syncPlaylists: boolean;
  syncLikes: boolean;
  syncHistory: boolean;
  syncPinnedVersions: boolean;
  syncAppearance: boolean;
  handoffPauseSource: boolean;
  handoffAutoAccept: boolean;
}

export interface PairedDevice {
  deviceId: string;
  deviceName: string;
  os: string;
  lastIp: string;
  port: number;
  token: string;
  pairedAt: number;
  lastSyncAt?: number | null;
}

export interface PlaybackSnapshot {
  track: Track | null;
  queue: Track[];
  queueIndex: number;
  positionMs: number;
  durationMs: number;
  isPlaying: boolean;
  repeatMode: RepeatMode;
  isShuffled: boolean;
  volume: number;
  updatedAt: number;
}

export interface DiscoveredPeer {
  deviceId: string;
  deviceName: string;
  os: string;
  ip: string;
  port: number;
  nowPlayingTitle?: string | null;
  nowPlayingArtist?: string | null;
  isPlaying: boolean;
  playlistsCount: number;
  likesCount: number;
  lastSeenMs: number;
}

export interface PeerStatusResponse {
  ok: boolean;
  deviceId: string;
  deviceName: string;
  os: string;
  version: string;
  playlistsCount: number;
  likesCount: number;
  playback?: PlaybackSnapshot | null;
}

export interface PeerLiveState {
  deviceId: string;
  online: boolean;
  ip: string;
  port: number;
  deviceName: string;
  os: string;
  playlistsCount: number;
  likesCount: number;
  playback: PlaybackSnapshot | null;
  lastCheckedAt: number;
}

export interface PairResponse {
  deviceId: string;
  deviceName: string;
  os: string;
  ip: string;
  port: number;
  token: string;
}

export interface PeerPairedEvent {
  deviceId: string;
  deviceName: string;
  os: string;
  ip: string;
  port: number;
  token: string;
}

export interface HandoffIncomingEvent {
  fromDeviceId: string;
  fromDevice: string;
  fromOs: string;
  playback: PlaybackSnapshot;
  autoPlay: boolean;
}

export interface HandoffPullResponse {
  deviceId: string;
  deviceName: string;
  os: string;
  playback?: PlaybackSnapshot | null;
}

export type RemoteControlAction =
  | "play"
  | "pause"
  | "toggle"
  | "next"
  | "prev"
  | "seek"
  | "volume";

export interface RemoteControlEvent {
  fromDeviceId: string;
  fromDevice: string;
  action: RemoteControlAction | string;
  value?: number | null;
}

export interface SyncServerInfo {
  running: boolean;
  deviceId: string;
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
  deletedPlaylists?: Record<string, number>;
  deletedLikes?: Record<string, number>;
  settings?: Partial<AppSettings>;
}

export interface SyncIncomingEvent {
  mode: SyncMode;
  fromDeviceId: string;
  fromDevice: string;
  fromOs: string;
  payload: SyncPayload;
}

export interface SyncExchangeResponse {
  deviceId: string;
  deviceName: string;
  os: string;
  payload?: SyncPayload | null;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  publishedAt?: string | null;
  assetName?: string | null;
  assetUrl?: string | null;
  assetSize: number;
  assetKind: "apk" | "exe" | "installer" | "other" | string;
  platform: string;
}

export interface UpdateProgressEvent {
  stage: "downloading" | "verifying" | "installing" | "ready" | "error" | string;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  message: string;
}

export interface UpdateInstallResult {
  action: "restart_required" | "android_install" | "installer_launched" | "manual" | string;
  filePath: string;
}
