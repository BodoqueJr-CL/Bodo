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
}

export interface Playlist {
  id: string;
  name: string;
  description?: string | null;
  creator?: string;
  creatorVerified?: boolean;
  artworkUrl?: string | null;
  sourceUrl?: string | null;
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
}

export type ResolvedResource =
  | { kind: "playlist"; playlist: ResolvedPlaylistPayload }
  | { kind: "track"; track: Track };

export interface StreamResult {
  url: string;
  protocol: string;
  mimeType: string;
}

export interface AppInfo {
  name: string;
  version: string;
  os: string;
}

export type AudioQuality = "high" | "standard" | "auto";
export type AccentTheme = "orange" | "amber" | "emerald" | "violet" | "pink" | "cyan";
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
  accentTheme: AccentTheme;
  density: InterfaceDensity;
  motion: MotionMode;
  ambientGlow: boolean;
  showHeroBanner: boolean;
  openQueueOnStart: boolean;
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
  accentTheme: "orange",
  density: "comfortable",
  motion: "smooth",
  ambientGlow: true,
  showHeroBanner: true,
  openQueueOnStart: true,
};

export type RepeatMode = "off" | "all" | "one";

export type ActiveView = "home" | "search" | "library" | "liked" | "playlist" | "settings";

export type SettingsTab = "audio" | "appearance" | "app" | "about";

export type QueueTab = "queue" | "history";

export type AudioStatus = "idle" | "loading" | "playing" | "paused" | "error";

export interface ToastMessage {
  id: number;
  text: string;
  tone: "info" | "success" | "error";
}
