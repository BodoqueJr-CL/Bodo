import { listen } from "@tauri-apps/api/event";
import { createStore } from "zustand/vanilla";
import {
  persist,
  type PersistStorage,
  type StorageValue,
} from "zustand/middleware";
import { audioEngine } from "../services/audioEngine";
import {
  APP_THEME_PRESETS,
  applyVisualTheme,
  isValidHex,
  normalizeHex,
} from "../services/colorUtils";
import {
  clearAudioCache as invokeClearAudioCache,
  detectUrlPlatform,
  getAppInfo,
  getAudioCacheInfo,
  getHomeFeed,
  getLaunchAtStartup,
  getStorageInfo,
  getTrackLyrics,
  getYtDlpStatus,
  importLocalAudio,
  installOrUpdateYtDlp as invokeInstallOrUpdateYtDlp,
  isImportableUrl,
  openStorageFolder,
  pickLrcFile,
  resolveSoundCloudUrl,
  resolveYouTubeAudioStream,
  searchSoundCloud,
  setCloseToTray,
  setLaunchAtStartup,
  setTrayLabels,
  setWindowDecorations,
} from "../services/soundcloud";
import {
  generateMcpToken,
  getMcpStatus,
  mcpCommandResult,
  startMcpServer,
  stopMcpServer,
  updateMcpSnapshot,
} from "../services/mcp";
import {
  ensureLanguageLoaded,
  LOCALE_TAGS,
  resolveLanguage,
  translate,
} from "../i18n";
import {
  applyPinnedToTrack,
  formatErrorMessage,
  isTauriRuntime,
  moveItem,
  pushBackStack,
  pushHistory,
  shuffleArray,
  type BackStackEntry,
  type SleepTimerState,
} from "./storeHelpers";
import {
  buildPlaybackSnapshot,
  buildSyncPayload,
  connectAndSync,
  createDefaultSyncConfig,
  discoverLanPeers,
  fetchPeerStatus,
  getSyncServerStatus,
  mergeSyncPayloads,
  normalizePlaylistSyncKey,
  pairWithPeer,
  pullPeerHandoff,
  sendPeerHandoff,
  sendPeerRemoteCommand,
  startSyncServer,
  stopSyncServer,
  updateSyncDeviceName,
  updateSyncPlayback,
  updateSyncSnapshot,
  updateSyncTrustedPeers,
} from "../services/sync";
import {
  downloadSingleTrack,
  getDefaultDownloadDir,
  listDownloadedTracks,
  loadLibraryStateFile,
  openDownloadFolder,
  pickDownloadDestination,
  saveLibraryStateFile,
  updateDiscordPresence,
  type DownloadedTrackEntry,
} from "../services/integrations";
import {
  checkForUpdates,
  downloadAndInstallUpdate,
  triggerAndroidApkInstall,
} from "../services/updater";
import {
  DEFAULT_SETTINGS,
  type ActiveView,
  type AppInfo,
  type AppSettings,
  type AppThemeId,
  type AudioCacheInfo,
  type AudioQuality,
  type AudioStatus,
  type DiscoveredPeer,
  type DownloadProgressState,
  type HandoffIncomingEvent,
  type HomePlaylistCard,
  type HomeSection,
  type ImportProgress,
  type LibraryTab,
  type LyricsResult,
  type McpCommandEvent,
  type McpConfig,
  type McpServerInfo,
  type PairedDevice,
  type PeerLiveState,
  type PeerPairedEvent,
  type PinnedYouTubeVersion,
  type PlaybackSnapshot,
  type Playlist,
  type PlaylistCreateMode,
  type QueueTab,
  type RemoteControlAction,
  type RemoteControlEvent,
  type RepeatMode,
  type SearchResults,
  type SettingsTab,
  type StorageInfo,
  type SyncConfig,
  type SyncIncomingEvent,
  type SyncMode,
  type SyncPayload,
  type SyncServerInfo,
  type ToastMessage,
  type Track,
  type UpdateCheckResult,
  type UpdateProgressEvent,
  type YtDlpEvent,
  type YtDlpStatus,
} from "../types/music";

export interface PlayerState {
  // Navigation & UI
  activeView: ActiveView;
  libraryTab: LibraryTab;
  settingsTab: SettingsTab;
  selectedPlaylistId: string | null;
  remotePreviewPlaylist: Playlist | null;
  isQueueOpen: boolean;
  queueTab: QueueTab;
  isCreateModalOpen: boolean;
  createModalMode: PlaylistCreateMode;
  sourcePickerTrack: Track | null;
  pinnedYouTubeVersions: Record<string, PinnedYouTubeVersion>;
  isExpandedPlayerOpen: boolean;
  toast: ToastMessage | null;
  matchEngineVersion: number;

  // Settings & App Info
  settings: AppSettings;
  dynamicAccentColor: string | null;
  appInfo: AppInfo | null;
  isYouTubeIframeActive: boolean;
  ytDlpStatus: YtDlpStatus | null;
  isUpdatingYtDlp: boolean;
  audioCacheInfo: AudioCacheInfo | null;
  isClearingCache: boolean;
  downloadProgress: DownloadProgressState | null;

  // Search
  searchQuery: string;
  searchResults: SearchResults | null;
  isSearching: boolean;
  searchError: string | null;

  // Home feed
  homeSections: HomeSection[];
  isLoadingHome: boolean;
  homeError: string | null;
  homeLoaded: boolean;

  // Import / Sync status
  isImporting: boolean;
  isImportingLocal: boolean;
  importError: string | null;
  importProgress: ImportProgress | null;
  isSyncingPlaylistId: string | null;
  isLoadingRemotePlaylist: boolean;

  // Playback
  currentTrack: Track | null;
  queue: Track[];
  queueIndex: number;
  manualQueueCount: number;
  currentTrackIsManual: boolean;
  unshuffledQueue: Track[] | null;
  playbackBackStack: BackStackEntry[];
  history: Track[];
  isPlaying: boolean;
  audioStatus: AudioStatus;
  volume: number;
  lastNonZeroVolume: number;
  progress: number;
  elapsedMs: number;
  durationMs: number;
  repeatMode: RepeatMode;
  isShuffled: boolean;

  // User Library
  playlists: Playlist[];
  localTracks: Track[];
  likedTracks: Track[];

  // Lyrics
  lyrics: LyricsResult | null;
  lyricsKey: string | null;
  isLoadingLyrics: boolean;
  pinnedLyrics: Record<string, number>;
  lyricOffsets: Record<string, number>;
  loadLyricsForCurrent: (forceRefresh?: boolean) => Promise<void>;
  pinTrackLyrics: (trackId: string, lrclibId: number) => Promise<void>;
  clearPinnedTrackLyrics: (trackId: string) => Promise<void>;
  setTrackLyricOffset: (trackId: string, offsetMs: number) => void;
  attachCustomLrc: () => Promise<void>;
  clearCustomLrc: () => Promise<void>;
  toggleLyricsPanel: () => void;

  // PC <-> Android Bodo Connect & Sync
  syncConfig: SyncConfig;
  pairedDevices: PairedDevice[];
  deletedPlaylists: Record<string, number>;
  deletedLikes: Record<string, number>;
  syncServerInfo: SyncServerInfo | null;
  discoveredPeers: DiscoveredPeer[];
  peerLiveStates: Record<string, PeerLiveState>;
  isScanningPeers: boolean;
  isSyncBusy: boolean;
  handoffBusyDeviceId: string | null;
  lastSyncSummary: string | null;
  isConnectModalOpen: boolean;
  setConnectModalOpen: (open: boolean) => void;
  updateSyncConfig: (partial: Partial<SyncConfig>) => void;
  refreshLanSyncStatus: () => Promise<void>;
  startLanSyncHost: (silent?: boolean) => Promise<SyncServerInfo | null>;
  stopLanSyncHost: () => Promise<void>;
  scanLanPeers: (silent?: boolean) => Promise<void>;
  pairWithDevice: (
    host: string,
    port: number,
    pin: string,
    autoInitialSync?: boolean,
  ) => Promise<PairedDevice | null>;
  unpairDevice: (deviceId: string) => Promise<void>;
  syncWithPairedDevice: (
    deviceId: string,
    mode?: SyncMode,
    silent?: boolean,
  ) => Promise<boolean>;
  handoffToDevice: (deviceId: string) => Promise<boolean>;
  continueFromDevice: (deviceId: string) => Promise<boolean>;
  controlRemoteDevice: (
    deviceId: string,
    action: RemoteControlAction,
    value?: number,
  ) => Promise<boolean>;
  applyPlaybackHandoff: (
    playback: PlaybackSnapshot,
    autoPlay?: boolean,
    sourceLabel?: string,
  ) => boolean;
  syncWithPeer: (
    host: string,
    port: number,
    pin: string,
    mode: SyncMode,
    includeSettings?: boolean,
  ) => Promise<boolean>;
  applyIncomingSyncPayload: (
    payload: SyncPayload,
    mode: SyncMode,
    includeSettings?: boolean,
    sourceLabel?: string,
  ) => { playlists: number; likes: number; pinned: number };
  exportSyncBackup: (includeSettings?: boolean) => SyncPayload;

  // App Auto-Updater
  updateInfo: UpdateCheckResult | null;
  updateProgress: UpdateProgressEvent | null;
  updateError: string | null;
  isCheckingUpdates: boolean;
  isInstallingUpdate: boolean;
  isUpdateModalOpen: boolean;
  updateNeedsAndroidPermission: boolean;
  downloadedUpdatePath: string | null;
  dismissedUpdateVersion: string | null;
  lastUpdateCheckAt: number | null;
  checkForAppUpdates: (silent?: boolean) => Promise<void>;
  openUpdateModal: () => void;
  closeUpdateModal: () => void;
  skipUpdateVersion: (version: string) => void;
  installAvailableUpdate: () => Promise<void>;
  retryAndroidApkInstall: () => void;

  // Storage & MCP Server
  storageInfo: StorageInfo | null;
  refreshStorageInfo: () => Promise<void>;
  openStorageDir: () => Promise<void>;
  mcpConfig: McpConfig;
  mcpServerInfo: McpServerInfo | null;
  isMcpBusy: boolean;
  mcpError: string | null;
  updateMcpConfig: (partial: Partial<McpConfig>) => void;
  startMcp: (override?: Partial<McpConfig>) => Promise<void>;
  stopMcp: () => Promise<void>;
  refreshMcpStatus: () => Promise<void>;
  regenerateMcpToken: () => Promise<void>;

  initAudioEngine: () => void;
  initAppData: () => Promise<void>;
  setActiveView: (view: ActiveView) => void;
  setLibraryTab: (tab: LibraryTab) => void;
  openSettings: (tab?: SettingsTab) => void;
  updateSettings: (partial: Partial<AppSettings>) => void;
  applyAppThemePreset: (themeId: AppThemeId) => void;
  setDynamicAccentColor: (hex: string | null) => void;
  toggleLaunchAtStartup: (enabled: boolean) => Promise<void>;
  resetSettings: () => void;
  clearHistory: () => void;
  refreshYtDlpStatus: () => Promise<void>;
  installOrUpdateYtDlp: () => Promise<void>;
  refreshAudioCacheInfo: () => Promise<void>;
  clearAudioCache: () => Promise<void>;
  hydrateLocalAudioMetadata: () => Promise<void>;
  cacheTrackYouTubeId: (trackId: string, videoId: string) => void;
  openPlaylist: (id: string) => void;
  setQueueOpen: (open: boolean) => void;
  setQueueTab: (tab: QueueTab) => void;
  openCreateModal: (mode?: PlaylistCreateMode) => void;
  setCreateModalOpen: (open: boolean) => void;
  openSourcePicker: (track: Track) => void;
  closeSourcePicker: () => void;
  selectTrackYouTubeVersion: (
    track: Track,
    candidate: { videoId: string; title?: string; channel?: string },
  ) => void;
  resetTrackYouTubeVersion: (trackId: string) => void;
  setExpandedPlayerOpen: (open: boolean) => void;
  showToast: (text: string, tone?: ToastMessage["tone"]) => void;
  clearToast: () => void;
  setSearchQuery: (query: string) => void;

  // SoundCloud & Local Music actions
  loadHomeFeed: (force?: boolean) => Promise<void>;
  runSearch: (query: string) => Promise<void>;
  importFromUrl: (url: string) => Promise<boolean>;
  importLocalFilesToLibrary: (
    paths: string[],
    targetPlaylistId?: string,
  ) => Promise<void>;
  removeLocalTrack: (trackId: string) => void;
  openRemotePlaylistCard: (card: HomePlaylistCard) => Promise<void>;
  playRemotePlaylistCard: (card: HomePlaylistCard) => Promise<void>;
  saveRemotePreviewToLibrary: () => void;
  syncPlaylist: (playlistId: string) => Promise<void>;
  createCustomPlaylist: (options: {
    name: string;
    description?: string;
    artworkUrl?: string | null;
    localPaths?: string[];
    localFolderPath?: string | null;
  }) => Promise<boolean>;
  deletePlaylist: (playlistId: string) => void;
  addTrackToPlaylist: (playlistId: string, track: Track) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  reorderPlaylistTracks: (
    playlistId: string,
    fromIndex: number,
    toIndex: number,
  ) => void;
  toggleLikeTrack: (track: Track) => void;

  // Downloads offline registry & Sleep Timer
  downloadedTracks: Record<string, DownloadedTrackEntry>;
  refreshDownloadedTracks: () => Promise<void>;
  sleepTimer: SleepTimerState;
  setSleepTimerMinutes: (minutes: number) => void;
  setSleepTimerEndOfTrack: () => void;
  clearSleepTimer: () => void;

  // Player actions
  playTrack: (
    track: Track,
    queue?: Track[],
    options?: { preserveOrder?: boolean },
  ) => void;
  playPlaylist: (playlist: Playlist, startIndex?: number, shuffle?: boolean) => void;
  togglePlay: () => void;
  playNext: (autoEnded?: boolean, crossfadeSec?: number) => void;
  playPrevious: () => void;
  jumpToQueueIndex: (index: number) => void;
  addToQueue: (track: Track) => void;
  playNextInQueue: (track: Track) => void;
  clearQueue: () => void;
  removeFromQueue: (index: number) => void;
  reorderQueue: (fromIndex: number, toIndex: number) => void;
  seekTo: (ratio: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  cycleRepeat: () => void;
  toggleShuffle: () => void;
  chooseDownloadFolder: () => Promise<string | null>;
  openConfiguredDownloadFolder: () => Promise<void>;
  downloadTrack: (track: Track, subfolder?: string | null) => Promise<void>;
  downloadPlaylist: (playlist: Playlist, promptFolder?: boolean) => Promise<void>;
  cancelActiveDownload: () => void;
  playFromAndroidAutoId: (mediaId: string) => void;
}

const REPEAT_CYCLE: Record<RepeatMode, RepeatMode> = {
  off: "all",
  all: "one",
  one: "off",
};

let toastSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let sleepTimerInterval: ReturnType<typeof setInterval> | null = null;
let audioInitialized = false;
let appDataInitialized = false;
let connectRuntimeSubscribed = false;
let suppressAutoSyncUntil = 0;
let snapshotPushTimer: ReturnType<typeof setTimeout> | null = null;
let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let downloadCancelRequested = false;
const prefetchInFlight = new Set<string>();

type PersistedPlayerState = Pick<
  PlayerState,
  | "playlists"
  | "localTracks"
  | "likedTracks"
  | "history"
  | "volume"
  | "repeatMode"
  | "isShuffled"
  | "isQueueOpen"
  | "settings"
  | "matchEngineVersion"
  | "pinnedYouTubeVersions"
  | "pinnedLyrics"
  | "lyricOffsets"
  | "syncConfig"
  | "pairedDevices"
  | "deletedPlaylists"
  | "deletedLikes"
  | "dismissedUpdateVersion"
  | "mcpConfig"
>;

function hasPersistedStateChanged(
  prev: Record<string, unknown> | null,
  next: Record<string, unknown>,
): boolean {
  if (prev === null) return true;
  const keys = Object.keys(next);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (!Object.is(prev[key], next[key])) {
      return true;
    }
  }
  return false;
}

function createSmartPersistStorage(): PersistStorage<PersistedPlayerState> {
  let lastState: Record<string, unknown> | null = null;
  let pending: {
    name: string;
    value: StorageValue<PersistedPlayerState>;
  } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let listenersAttached = false;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (!pending) return;
    const item = pending;
    pending = null;
    try {
      const serialized = JSON.stringify(item.value);
      if (isTauriRuntime()) {
        void saveLibraryStateFile(serialized).catch(() => {});
      } else {
        window.localStorage.setItem(item.name, serialized);
      }
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  };

  const ensureFlushListeners = () => {
    if (listenersAttached || typeof window === "undefined") return;
    listenersAttached = true;
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) flush();
    });
  };

  return {
    getItem: async (name) => {
      if (typeof window === "undefined") return null;
      try {
        let raw: string | null = null;
        if (isTauriRuntime()) {
          raw = await loadLibraryStateFile().catch(() => null);
          if (!raw) {
            // One-time transparent migration from legacy WebView2 localStorage
            const legacy = window.localStorage.getItem(name);
            if (legacy) {
              raw = legacy;
              await saveLibraryStateFile(legacy).catch(() => {});
              try {
                window.localStorage.removeItem(name);
              } catch {
                // Ignore cleanup failure.
              }
            }
          }
        } else {
          raw = window.localStorage.getItem(name);
        }
        if (!raw) return null;
        const parsed = JSON.parse(raw) as StorageValue<PersistedPlayerState>;
        if (parsed && parsed.state && typeof parsed.state === "object") {
          lastState = { ...(parsed.state as unknown as Record<string, unknown>) };
        }
        return parsed;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      if (typeof window === "undefined") return;
      ensureFlushListeners();
      const nextState = value.state as unknown as Record<string, unknown>;
      if (!hasPersistedStateChanged(lastState, nextState)) {
        return;
      }
      lastState = { ...nextState };
      pending = { name, value };
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(flush, 450);
    },
    removeItem: (name) => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending = null;
      lastState = null;
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(name);
      }
    },
  };
}

const smartPersistStorage = createSmartPersistStorage();

function prefetchUpcomingTrack(
  queue: Track[],
  currentIndex: number,
  audioQuality: AudioQuality,
  onResolvedVideoId: (trackId: string, videoId: string) => void,
) {
  const upcoming = queue[currentIndex + 1];
  if (
    !upcoming ||
    upcoming.isLocal ||
    !(
      upcoming.sourcePlatform === "spotify" ||
      upcoming.sourcePlatform === "youtube" ||
      Boolean(upcoming.youtubeVideoId)
    )
  ) {
    return;
  }
  const key = `${upcoming.id}:${audioQuality}`;
  if (prefetchInFlight.has(key)) return;
  prefetchInFlight.add(key);
  void resolveYouTubeAudioStream(
    upcoming.title,
    upcoming.artist,
    upcoming.durationMs,
    upcoming.youtubeVideoId ?? null,
    audioQuality,
    false,
  )
    .then((result) => {
      if (result.videoId) {
        onResolvedVideoId(upcoming.id, result.videoId);
      }
    })
    .catch(() => {})
    .finally(() => {
      prefetchInFlight.delete(key);
    });
}

function preserveCachedYouTubeIds(
  incoming: Track[],
  existing?: Track[],
  pinnedMap?: Record<string, PinnedYouTubeVersion>,
): Track[] {
  const cached = new Map<string, { videoId: string; pinned?: boolean }>();
  if (existing) {
    for (const t of existing) {
      if (t.youtubeVideoId) {
        cached.set(t.id, {
          videoId: t.youtubeVideoId,
          pinned: t.youtubeVideoPinned,
        });
      }
    }
  }
  return incoming.map((t) => {
    const pinned = pinnedMap?.[t.id];
    if (pinned?.videoId) {
      return {
        ...t,
        youtubeVideoId: pinned.videoId,
        youtubeVideoPinned: true,
      };
    }
    if (t.youtubeVideoId) return t;
    const entry = cached.get(t.id);
    return entry
      ? {
          ...t,
          youtubeVideoId: entry.videoId,
          youtubeVideoPinned: entry.pinned,
        }
      : t;
  });
}

function applyCustomLrc(
  set: (fn: (s: PlayerState) => Partial<PlayerState>) => void,
  trackId: string,
  path: string | null,
) {
  const patch = (t: Track): Track =>
    t.id === trackId ? { ...t, customLrcPath: path } : t;
  set((s) => ({
    currentTrack: s.currentTrack ? patch(s.currentTrack) : null,
    queue: s.queue.map(patch),
    localTracks: s.localTracks.map(patch),
    likedTracks: s.likedTracks.map(patch),
    history: s.history.map(patch),
    playlists: s.playlists.map((p) => ({ ...p, tracks: p.tracks.map(patch) })),
  }));
}

function applyThemeAttributes(
  settings: AppSettings,
  dynamicAccentColor: string | null = null,
) {
  applyVisualTheme(settings, dynamicAccentColor);
}

export const usePlayerStore = createStore<PlayerState>()(
  persist(
    (set, get) => ({
      activeView: "home",
      libraryTab: "playlists",
      settingsTab: "audio",
      selectedPlaylistId: null,
      remotePreviewPlaylist: null,
      isQueueOpen: true,
      queueTab: "queue",
      isCreateModalOpen: false,
      createModalMode: "menu",
      sourcePickerTrack: null,
      pinnedYouTubeVersions: {},
      isExpandedPlayerOpen: false,
      toast: null,
      matchEngineVersion: 3,

      settings: { ...DEFAULT_SETTINGS },
      dynamicAccentColor: null,
      appInfo: null,
      isYouTubeIframeActive: false,
      ytDlpStatus: null,
      isUpdatingYtDlp: false,
      audioCacheInfo: null,
      isClearingCache: false,
      downloadProgress: null,

      searchQuery: "",
      searchResults: null,
      isSearching: false,
      searchError: null,

      homeSections: [],
      isLoadingHome: false,
      homeError: null,
      homeLoaded: false,

      isImporting: false,
      isImportingLocal: false,
      importError: null,
      importProgress: null,
      isSyncingPlaylistId: null,
      isLoadingRemotePlaylist: false,

      currentTrack: null,
      queue: [],
      queueIndex: -1,
      manualQueueCount: 0,
      currentTrackIsManual: false,
      unshuffledQueue: null,
      playbackBackStack: [],
      history: [],
      isPlaying: false,
      audioStatus: "idle",
      volume: 0.72,
      lastNonZeroVolume: 0.72,
      progress: 0,
      elapsedMs: 0,
      durationMs: 0,
      repeatMode: "off",
      isShuffled: false,

      playlists: [],
      localTracks: [],
      likedTracks: [],
      downloadedTracks: {},
      sleepTimer: { mode: "off", endsAtMs: null, remainingSec: 0 },

      lyrics: null,
      lyricsKey: null,
      isLoadingLyrics: false,
      pinnedLyrics: {},
      lyricOffsets: {},

      syncConfig: createDefaultSyncConfig(),
      pairedDevices: [],
      deletedPlaylists: {},
      deletedLikes: {},
      syncServerInfo: null,
      discoveredPeers: [],
      peerLiveStates: {},
      isScanningPeers: false,
      isSyncBusy: false,
      handoffBusyDeviceId: null,
      lastSyncSummary: null,
      isConnectModalOpen: false,

      updateInfo: null,
      updateProgress: null,
      updateError: null,
      isCheckingUpdates: false,
      isInstallingUpdate: false,
      isUpdateModalOpen: false,
      updateNeedsAndroidPermission: false,
      downloadedUpdatePath: null,
      dismissedUpdateVersion: null,
      lastUpdateCheckAt: null,

      storageInfo: null,
      refreshStorageInfo: async () => {
        try {
          const info = await getStorageInfo();
          set({ storageInfo: info });
        } catch {
          // ignore outside Tauri
        }
      },
      openStorageDir: async () => {
        try {
          await openStorageFolder();
        } catch (err) {
          get().showToast(
            formatErrorMessage(err, "No se pudo abrir la carpeta."),
            "error",
          );
        }
      },

      mcpConfig: {
        autoStart: false,
        port: 47825,
        requireAuth: true,
        token: "",
      },
      mcpServerInfo: null,
      isMcpBusy: false,
      mcpError: null,
      updateMcpConfig: (partial) =>
        set((state) => ({
          mcpConfig: { ...state.mcpConfig, ...partial },
        })),
      refreshMcpStatus: async () => {
        try {
          const info = await getMcpStatus();
          set({ mcpServerInfo: info });
        } catch {
          // ignore outside Tauri
        }
      },
      regenerateMcpToken: async () => {
        try {
          const token = await generateMcpToken();
          set((state) => ({
            mcpConfig: { ...state.mcpConfig, token },
          }));
          if (get().mcpServerInfo?.running) {
            await get().startMcp({ token, requireAuth: get().mcpConfig.requireAuth });
          }
        } catch {
          // ignore
        }
      },
      startMcp: async (override) => {
        if (get().isMcpBusy) return;
        const cfg = { ...get().mcpConfig, ...(override ?? {}) };
        set({ isMcpBusy: true, mcpError: null });
        try {
          let token = cfg.token;
          if (cfg.requireAuth && !token) {
            token = await generateMcpToken();
            set((state) => ({ mcpConfig: { ...state.mcpConfig, token } }));
          }
          const info = await startMcpServer(
            cfg.port || 47825,
            cfg.requireAuth,
            token || null,
          );
          set({ mcpServerInfo: info, isMcpBusy: false });
          void updateMcpSnapshot(buildMcpSnapshot(get())).catch(() => {});
        } catch (err) {
          set({
            isMcpBusy: false,
            mcpError: formatErrorMessage(err, "No se pudo iniciar el servidor MCP."),
          });
        }
      },
      stopMcp: async () => {
        if (get().isMcpBusy) return;
        set({ isMcpBusy: true, mcpError: null });
        try {
          const info = await stopMcpServer();
          set({ mcpServerInfo: info, isMcpBusy: false });
        } catch (err) {
          set({
            isMcpBusy: false,
            mcpError: formatErrorMessage(err, "No se pudo detener el servidor MCP."),
          });
        }
      },

      checkForAppUpdates: async (silent = false) => {
        if (get().isCheckingUpdates) return;
        set({ isCheckingUpdates: true, updateError: null });
        const lang = resolveLanguage(get().settings.language);
        try {
          const result = await checkForUpdates();
          set({
            updateInfo: result,
            isCheckingUpdates: false,
            lastUpdateCheckAt: Date.now(),
          });

          if (result.hasUpdate) {
            const dismissed = get().dismissedUpdateVersion;
            if (!silent || dismissed !== result.latestVersion) {
              set({ isUpdateModalOpen: true });
              if (
                get().settings.autoInstallUpdates &&
                result.assetUrl &&
                result.assetName
              ) {
                get().showToast(
                  translate(lang, "update.autoInstallToast", {
                    version: result.latestVersion,
                  }),
                  "info",
                );
                void get().installAvailableUpdate();
              }
            }
          } else if (!silent) {
            get().showToast(
              translate(lang, "update.upToDateToast", {
                version: result.currentVersion,
              }),
              "success",
            );
          }
        } catch (err) {
          const msg = formatErrorMessage(
            err,
            translate(lang, "update.checkError"),
          );
          set({ isCheckingUpdates: false, updateError: msg });
          if (!silent) {
            get().showToast(msg, "error");
          }
        }
      },

      openUpdateModal: () =>
        set({
          isUpdateModalOpen: true,
          updateError: null,
        }),

      closeUpdateModal: () => {
        if (get().isInstallingUpdate) return;
        set({ isUpdateModalOpen: false });
      },

      skipUpdateVersion: (version) =>
        set({
          dismissedUpdateVersion: version,
          isUpdateModalOpen: false,
        }),

      retryAndroidApkInstall: () => {
        const path = get().downloadedUpdatePath;
        if (!path) return;
        const lang = resolveLanguage(get().settings.language);
        const status = triggerAndroidApkInstall(path);
        if (status === "started") {
          set({ updateNeedsAndroidPermission: false });
        } else if (status === "needs_permission") {
          set({ updateNeedsAndroidPermission: true });
          get().showToast(translate(lang, "update.androidPermissionToast"), "info");
        } else {
          set({
            updateError: translate(lang, "update.androidLaunchError"),
          });
        }
      },

      installAvailableUpdate: async () => {
        const info = get().updateInfo;
        if (!info || !info.hasUpdate || get().isInstallingUpdate) return;
        const lang = resolveLanguage(get().settings.language);
        if (!info.assetUrl || !info.assetName) {
          set({
            updateError: translate(lang, "update.noAssetError"),
          });
          return;
        }

        set({
          isInstallingUpdate: true,
          updateError: null,
          updateNeedsAndroidPermission: false,
          updateProgress: {
            stage: "downloading",
            downloadedBytes: 0,
            totalBytes: info.assetSize || 0,
            percent: 0,
            message: translate(lang, "update.stagePreparing"),
          },
        });

        try {
          const res = await downloadAndInstallUpdate(info);
          set({ downloadedUpdatePath: res.filePath });

          if (res.action === "android_install") {
            const installStatus = triggerAndroidApkInstall(res.filePath);
            if (installStatus === "needs_permission") {
              set({
                isInstallingUpdate: false,
                updateNeedsAndroidPermission: true,
                updateProgress: null,
              });
              get().showToast(translate(lang, "update.androidPermissionToast"), "info");
              return;
            }
            if (installStatus === "started") {
              set({ isInstallingUpdate: false, updateProgress: null });
              return;
            }
            set({
              isInstallingUpdate: false,
              updateProgress: null,
              updateError: translate(lang, "update.androidLaunchError"),
            });
            return;
          }

          // Windows: Rust launches passive Setup (/P /R /UPDATE) or exe replacer and exits cleanly
          set({
            updateProgress: {
              stage: "installing",
              downloadedBytes: info.assetSize || 0,
              totalBytes: info.assetSize || 0,
              percent: 100,
              message: translate(lang, "update.stageInstalling"),
            },
          });
        } catch (err) {
          set({
            isInstallingUpdate: false,
            updateProgress: null,
            updateError: formatErrorMessage(
              err,
              translate(lang, "update.checkError"),
            ),
          });
        }
      },

      setConnectModalOpen: (open) => {
        set({ isConnectModalOpen: open });
        if (open) {
          void get().scanLanPeers(true);
        }
      },

      updateSyncConfig: (partial) => {
        const prev = get().syncConfig;
        const next: SyncConfig = { ...prev, ...partial };
        set({ syncConfig: next });

        if (
          partial.deviceName !== undefined &&
          partial.deviceName.trim() &&
          get().syncServerInfo?.running
        ) {
          void updateSyncDeviceName(partial.deviceName.trim())
            .then((info) => {
              if (info) set({ syncServerInfo: info });
            })
            .catch(() => {});
        }
        if (partial.autoStartConnect === true && !get().syncServerInfo?.running) {
          void get().startLanSyncHost(true);
        }
      },

      refreshLanSyncStatus: async () => {
        try {
          const status = await getSyncServerStatus();
          set({ syncServerInfo: status });
          if (status?.running) {
            const s = get();
            const payload = buildSyncPayload(
              {
                playlists: s.playlists,
                likedTracks: s.likedTracks,
                history: s.history,
                pinnedYouTubeVersions: s.pinnedYouTubeVersions,
                deletedPlaylists: s.deletedPlaylists,
                deletedLikes: s.deletedLikes,
                settings: s.settings,
                os: s.appInfo?.os,
              },
              s.syncConfig,
            );
            const playback = buildPlaybackSnapshot({
              currentTrack: s.currentTrack,
              queue: s.queue,
              queueIndex: s.queueIndex,
              positionMs: Math.round(audioEngine.getCurrentTimeSec() * 1000) || s.elapsedMs,
              durationMs: s.durationMs,
              isPlaying: s.isPlaying,
              repeatMode: s.repeatMode,
              isShuffled: s.isShuffled,
              volume: s.volume,
            });
            await Promise.all([
              updateSyncSnapshot(payload),
              updateSyncPlayback(playback),
              updateSyncTrustedPeers(s.pairedDevices),
            ]);
          }
        } catch {
          // Ignore outside Tauri runtime.
        }
      },

      exportSyncBackup: (includeSettings) => {
        const s = get();
        const cfg = s.syncConfig;
        return buildSyncPayload(
          {
            playlists: s.playlists,
            likedTracks: s.likedTracks,
            history: s.history,
            pinnedYouTubeVersions: s.pinnedYouTubeVersions,
            deletedPlaylists: s.deletedPlaylists,
            deletedLikes: s.deletedLikes,
            settings: s.settings,
            os: s.appInfo?.os,
          },
          includeSettings === undefined
            ? cfg
            : {
                syncPlaylists: cfg.syncPlaylists,
                syncLikes: cfg.syncLikes,
                syncHistory: cfg.syncHistory,
                syncPinnedVersions: cfg.syncPinnedVersions,
                syncAppearance: includeSettings,
              },
        );
      },

      applyIncomingSyncPayload: (
        payload,
        mode,
        includeSettings,
        sourceLabel = "otro dispositivo",
      ) => {
        const s = get();
        const cfg = s.syncConfig;
        const scope =
          includeSettings === undefined
            ? cfg
            : {
                syncPlaylists: cfg.syncPlaylists,
                syncLikes: cfg.syncLikes,
                syncHistory: cfg.syncHistory,
                syncPinnedVersions: cfg.syncPinnedVersions,
                syncAppearance: includeSettings,
              };

        suppressAutoSyncUntil = Date.now() + 5000;
        const merged = mergeSyncPayloads(
          {
            playlists: s.playlists,
            likedTracks: s.likedTracks,
            history: s.history,
            pinnedYouTubeVersions: s.pinnedYouTubeVersions,
            deletedPlaylists: s.deletedPlaylists,
            deletedLikes: s.deletedLikes,
            settings: s.settings,
            os: s.appInfo?.os,
          },
          payload,
          mode,
          scope,
        );

        const timeLabel = new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        });
        const summary = `Sincronizado con ${sourceLabel} (${timeLabel}) · ${merged.stats.playlistsCount} playlists · ${merged.stats.likesCount} Me gusta`;
        set({
          playlists: merged.playlists,
          likedTracks: merged.likedTracks,
          history: merged.history,
          pinnedYouTubeVersions: merged.pinnedYouTubeVersions,
          deletedPlaylists: merged.deletedPlaylists,
          deletedLikes: merged.deletedLikes,
          settings: merged.settings,
          lastSyncSummary: summary,
        });

        applyThemeAttributes(merged.settings, get().dynamicAccentColor);
        audioEngine.applyAudioSettings(merged.settings);

        // Keep host snapshot updated if hosting is active
        if (get().syncServerInfo?.running) {
          const nextSnap = get().exportSyncBackup();
          void updateSyncSnapshot(nextSnap).catch(() => {});
        }

        return {
          playlists: merged.stats.playlistsCount,
          likes: merged.stats.likesCount,
          pinned: merged.stats.pinnedCount,
        };
      },

      startLanSyncHost: async (silent = false) => {
        set({ isSyncBusy: true });
        try {
          const s = get();
          const snapshot = s.exportSyncBackup();
          const playback = buildPlaybackSnapshot({
            currentTrack: s.currentTrack,
            queue: s.queue,
            queueIndex: s.queueIndex,
            positionMs: Math.round(audioEngine.getCurrentTimeSec() * 1000) || s.elapsedMs,
            durationMs: s.durationMs,
            isPlaying: s.isPlaying,
            repeatMode: s.repeatMode,
            isShuffled: s.isShuffled,
            volume: s.volume,
          });
          const info = await startSyncServer({
            snapshot,
            playback,
            deviceId: s.syncConfig.deviceId,
            deviceName: s.syncConfig.deviceName,
            trustedPeers: s.pairedDevices,
          });
          set({ syncServerInfo: info, isSyncBusy: false });
          if (!silent) {
            get().showToast(
              `Bodo Connect activo en ${info.ip}:${info.port}`,
              "success",
            );
          }
          void get().scanLanPeers(true);
          return info;
        } catch (error) {
          set({ isSyncBusy: false });
          if (!silent) {
            get().showToast(
              formatErrorMessage(
                error,
                "No se pudo iniciar Bodo Connect en esta red Wi-Fi.",
              ),
              "error",
            );
          }
          return null;
        }
      },

      stopLanSyncHost: async () => {
        set({ isSyncBusy: true });
        try {
          await stopSyncServer();
          set({
            syncServerInfo: null,
            discoveredPeers: [],
            isSyncBusy: false,
          });
          get().showToast("Bodo Connect detenido", "info");
        } catch {
          set({ isSyncBusy: false });
        }
      },

      scanLanPeers: async (silent = false) => {
        if (!silent) set({ isScanningPeers: true });
        try {
          const discovered = await discoverLanPeers();
          const currentState = get();

          // Update cached DHCP IP/port for any paired device spotted on LAN
          let pairedUpdated = false;
          const nextPaired = currentState.pairedDevices.map((dev) => {
            const found = discovered.find((d) => d.deviceId === dev.deviceId);
            if (!found) return dev;
            if (
              found.ip !== dev.lastIp ||
              found.port !== dev.port ||
              found.deviceName !== dev.deviceName
            ) {
              pairedUpdated = true;
              return {
                ...dev,
                lastIp: found.ip,
                port: found.port,
                deviceName: found.deviceName || dev.deviceName,
                os: found.os || dev.os,
              };
            }
            return dev;
          });

          const updates: Partial<PlayerState> = {
            discoveredPeers: discovered,
          };
          if (pairedUpdated) {
            updates.pairedDevices = nextPaired;
          }
          set(updates);

          // Probe live status of every paired device in parallel
          const liveEntries = await Promise.all(
            nextPaired.map(async (dev): Promise<[string, PeerLiveState]> => {
              try {
                const status = await fetchPeerStatus({
                  host: dev.lastIp,
                  port: dev.port,
                  token: dev.token,
                });
                return [
                  dev.deviceId,
                  {
                    deviceId: dev.deviceId,
                    online: true,
                    ip: dev.lastIp,
                    port: dev.port,
                    deviceName: status.deviceName || dev.deviceName,
                    os: status.os || dev.os,
                    playlistsCount: status.playlistsCount ?? 0,
                    likesCount: status.likesCount ?? 0,
                    playback: status.playback ?? null,
                    lastCheckedAt: Date.now(),
                  },
                ];
              } catch {
                return [
                  dev.deviceId,
                  {
                    deviceId: dev.deviceId,
                    online: false,
                    ip: dev.lastIp,
                    port: dev.port,
                    deviceName: dev.deviceName,
                    os: dev.os,
                    playlistsCount: 0,
                    likesCount: 0,
                    playback: null,
                    lastCheckedAt: Date.now(),
                  },
                ];
              }
            }),
          );

          const liveMap: Record<string, PeerLiveState> = {};
          for (const [id, entry] of liveEntries) {
            liveMap[id] = entry;
          }
          set({ peerLiveStates: liveMap, isScanningPeers: false });
        } catch {
          set({ isScanningPeers: false });
        }
      },

      pairWithDevice: async (host, port, pin, autoInitialSync = true) => {
        set({ isSyncBusy: true });
        try {
          let server = get().syncServerInfo;
          if (!server?.running) {
            server = await get().startLanSyncHost(true);
          }
          const cfg = get().syncConfig;
          const res = await pairWithPeer({
            host,
            port,
            pin,
            localDeviceId: cfg.deviceId,
            localDeviceName: cfg.deviceName,
            localPort: server?.port ?? 47821,
          });

          const paired: PairedDevice = {
            deviceId: res.deviceId,
            deviceName: res.deviceName || res.os || host,
            os: res.os || "Bodo",
            lastIp: res.ip || host,
            port: res.port || port,
            token: res.token,
            pairedAt: Date.now(),
            lastSyncAt: null,
          };

          const existing = get().pairedDevices.filter(
            (d) => d.deviceId !== paired.deviceId,
          );
          const nextPaired = [paired, ...existing];
          set({ pairedDevices: nextPaired, isSyncBusy: false });
          void updateSyncTrustedPeers(nextPaired).catch(() => {});

          get().showToast(
            `Dispositivo vinculado: ${paired.deviceName}`,
            "success",
          );

          if (autoInitialSync) {
            await get().syncWithPairedDevice(paired.deviceId, "merge", false);
          }
          void get().scanLanPeers(true);
          return paired;
        } catch (error) {
          set({ isSyncBusy: false });
          get().showToast(
            formatErrorMessage(error, "No se pudo vincular el dispositivo."),
            "error",
          );
          return null;
        }
      },

      unpairDevice: async (deviceId) => {
        const target = get().pairedDevices.find((d) => d.deviceId === deviceId);
        const nextPaired = get().pairedDevices.filter(
          (d) => d.deviceId !== deviceId,
        );
        const nextLive = { ...get().peerLiveStates };
        delete nextLive[deviceId];
        set({ pairedDevices: nextPaired, peerLiveStates: nextLive });
        void updateSyncTrustedPeers(nextPaired).catch(() => {});
        if (target) {
          get().showToast(
            `Desvinculado: ${target.deviceName}`,
            "info",
          );
        }
      },

      syncWithPairedDevice: async (
        deviceId,
        mode = "merge",
        silent = false,
      ) => {
        const dev = get().pairedDevices.find((d) => d.deviceId === deviceId);
        if (!dev) return false;

        if (!silent) set({ isSyncBusy: true });
        try {
          const s = get();
          const localPayload =
            mode === "pull" ? null : s.exportSyncBackup();
          const res = await connectAndSync({
            host: dev.lastIp,
            port: dev.port,
            token: dev.token,
            mode,
            localPayload,
            localDeviceId: s.syncConfig.deviceId,
            localDeviceName: s.syncConfig.deviceName,
          });
          const peerLabel = res.deviceName || dev.deviceName || dev.os;

          if (mode !== "push" && res.payload) {
            const stats = get().applyIncomingSyncPayload(
              res.payload,
              mode,
              undefined,
              peerLabel,
            );
            if (!silent) {
              get().showToast(
                `Sincronizado con ${peerLabel}: ${stats.playlists} playlists · ${stats.likes} Me gusta`,
                "success",
              );
            }
          } else {
            const timeLabel = new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            });
            const summary = `Biblioteca enviada a ${peerLabel} (${timeLabel})`;
            set({ lastSyncSummary: summary });
            if (!silent) {
              get().showToast(summary, "success");
            }
          }

          set((state) => ({
            pairedDevices: state.pairedDevices.map((d) =>
              d.deviceId === deviceId
                ? {
                    ...d,
                    deviceName: res.deviceName || d.deviceName,
                    os: res.os || d.os,
                    lastSyncAt: Date.now(),
                  }
                : d,
            ),
            isSyncBusy: false,
          }));
          return true;
        } catch (error) {
          set({ isSyncBusy: false });
          if (!silent) {
            get().showToast(
              formatErrorMessage(
                error,
                `No se pudo sincronizar con ${dev.deviceName}.`,
              ),
              "error",
            );
          }
          return false;
        }
      },

      applyPlaybackHandoff: (
        playback,
        autoPlay = true,
        sourceLabel = "otro dispositivo",
      ) => {
        if (!playback?.track) {
          get().showToast(
            `${sourceLabel} no tiene una canción compatible reproduciéndose.`,
            "info",
          );
          return false;
        }
        if (playback.track.isLocal) {
          get().showToast(
            "Las canciones locales solo están en el dispositivo de origen.",
            "info",
          );
          return false;
        }

        get().initAudioEngine();
        const pinnedMap = get().pinnedYouTubeVersions;
        const resolvedTrack = applyPinnedToTrack(playback.track, pinnedMap);
        const incomingQueue =
          Array.isArray(playback.queue) && playback.queue.length > 0
            ? playback.queue
                .filter((t) => t && !t.isLocal)
                .map((t) => applyPinnedToTrack(t, pinnedMap))
            : [resolvedTrack];
        let foundIndex = incomingQueue.findIndex(
          (t) => t.id === resolvedTrack.id,
        );
        const finalQueue =
          foundIndex >= 0 ? incomingQueue : [resolvedTrack, ...incomingQueue];
        if (foundIndex < 0) foundIndex = 0;

        // Compensate network transit latency when source was actively playing
        const elapsedSinceSnapshot = playback.isPlaying
          ? Math.max(0, Math.min(4000, Date.now() - (playback.updatedAt || Date.now())))
          : 0;
        const targetMs = Math.max(
          0,
          (playback.positionMs || 0) + elapsedSinceSnapshot,
        );
        const durMs = playback.durationMs || resolvedTrack.durationMs || 0;
        const clampedMs = durMs > 0 ? Math.min(targetMs, Math.max(0, durMs - 1000)) : targetMs;
        const startAtSec = clampedMs / 1000;
        const shouldPlay = autoPlay && (playback.isPlaying ?? true);

        set((state) => ({
          currentTrack: resolvedTrack,
          queue: finalQueue,
          queueIndex: foundIndex,
          manualQueueCount: 0,
          currentTrackIsManual: false,
          unshuffledQueue: null,
          playbackBackStack:
            state.currentTrack && state.currentTrack.id !== resolvedTrack.id
              ? pushBackStack(state.playbackBackStack, {
                  track: state.currentTrack,
                  queueIndex: state.queueIndex,
                  wasManual: state.currentTrackIsManual,
                })
              : state.playbackBackStack,
          history: pushHistory(state.history, resolvedTrack),
          repeatMode: playback.repeatMode ?? state.repeatMode,
          isShuffled: playback.isShuffled ?? state.isShuffled,
          isPlaying: shouldPlay,
          audioStatus: "loading",
          elapsedMs: clampedMs,
          durationMs: durMs,
          progress: durMs > 0 ? Math.max(0, Math.min(1, clampedMs / durMs)) : 0,
        }));

        void audioEngine.loadAndPlay(resolvedTrack, startAtSec, shouldPlay);
        prefetchUpcomingTrack(
          finalQueue,
          foundIndex,
          get().settings.audioQuality,
          (id, videoId) => get().cacheTrackYouTubeId(id, videoId),
        );

        get().showToast(
          `Continuando "${resolvedTrack.title}" desde ${sourceLabel}`,
          "success",
        );
        return true;
      },

      handoffToDevice: async (deviceId) => {
        const dev = get().pairedDevices.find((d) => d.deviceId === deviceId);
        if (!dev) return false;
        const s = get();
        if (!s.currentTrack) {
          get().showToast("No hay ninguna canción activa para enviar.", "info");
          return false;
        }
        if (s.currentTrack.isLocal) {
          get().showToast(
            "Las canciones locales solo existen en este dispositivo; elige una de Spotify, SoundCloud o YouTube.",
            "info",
          );
          return false;
        }

        set({ handoffBusyDeviceId: deviceId });
        try {
          const livePosMs =
            Math.round(audioEngine.getCurrentTimeSec() * 1000) || s.elapsedMs;
          const playback = buildPlaybackSnapshot({
            currentTrack: s.currentTrack,
            queue: s.queue,
            queueIndex: s.queueIndex,
            positionMs: livePosMs,
            durationMs: s.durationMs,
            isPlaying: true,
            repeatMode: s.repeatMode,
            isShuffled: s.isShuffled,
            volume: s.volume,
          });

          await sendPeerHandoff({
            host: dev.lastIp,
            port: dev.port,
            token: dev.token,
            playback,
            localDeviceId: s.syncConfig.deviceId,
            localDeviceName: s.syncConfig.deviceName,
            autoPlay: true,
          });

          if (s.syncConfig.handoffPauseSource && s.isPlaying) {
            audioEngine.pause();
            set({ isPlaying: false, audioStatus: "paused" });
          }

          set({ handoffBusyDeviceId: null });
          get().showToast(
            `Reproduciendo ahora en ${dev.deviceName}`,
            "success",
          );
          setTimeout(() => void get().scanLanPeers(true), 700);
          return true;
        } catch (error) {
          set({ handoffBusyDeviceId: null });
          get().showToast(
            formatErrorMessage(
              error,
              `No se pudo pasar la música a ${dev.deviceName}.`,
            ),
            "error",
          );
          return false;
        }
      },

      continueFromDevice: async (deviceId) => {
        const dev = get().pairedDevices.find((d) => d.deviceId === deviceId);
        if (!dev) return false;
        set({ handoffBusyDeviceId: deviceId });
        try {
          const s = get();
          const res = await pullPeerHandoff({
            host: dev.lastIp,
            port: dev.port,
            token: dev.token,
            localDeviceId: s.syncConfig.deviceId,
            localDeviceName: s.syncConfig.deviceName,
            pauseSource: s.syncConfig.handoffPauseSource,
          });
          set({ handoffBusyDeviceId: null });

          if (!res.playback?.track) {
            get().showToast(
              `${res.deviceName || dev.deviceName} no tiene música reproduciéndose ahora.`,
              "info",
            );
            return false;
          }

          const ok = get().applyPlaybackHandoff(
            res.playback,
            true,
            res.deviceName || dev.deviceName,
          );
          setTimeout(() => void get().scanLanPeers(true), 700);
          return ok;
        } catch (error) {
          set({ handoffBusyDeviceId: null });
          get().showToast(
            formatErrorMessage(
              error,
              `No se pudo continuar la música desde ${dev.deviceName}.`,
            ),
            "error",
          );
          return false;
        }
      },

      controlRemoteDevice: async (deviceId, action, value) => {
        const dev = get().pairedDevices.find((d) => d.deviceId === deviceId);
        if (!dev) return false;
        try {
          const cfg = get().syncConfig;
          await sendPeerRemoteCommand({
            host: dev.lastIp,
            port: dev.port,
            token: dev.token,
            localDeviceId: cfg.deviceId,
            localDeviceName: cfg.deviceName,
            action,
            value: value ?? null,
          });
          setTimeout(() => void get().scanLanPeers(true), 350);
          return true;
        } catch (error) {
          get().showToast(
            formatErrorMessage(
              error,
              `No se pudo controlar ${dev.deviceName}.`,
            ),
            "error",
          );
          return false;
        }
      },

      syncWithPeer: async (
        host,
        port,
        pin,
        mode,
        includeSettings = true,
      ) => {
        set({ isSyncBusy: true });
        try {
          const cfg = get().syncConfig;
          const localPayload =
            mode === "pull" ? null : get().exportSyncBackup(includeSettings);
          const res = await connectAndSync({
            host,
            port,
            pin,
            mode,
            localPayload,
            localDeviceId: cfg.deviceId,
            localDeviceName: cfg.deviceName,
          });
          const peerLabel = res.deviceName || res.os || host;

          if (mode !== "push" && res.payload) {
            const stats = get().applyIncomingSyncPayload(
              res.payload,
              mode,
              includeSettings,
              peerLabel,
            );
            get().showToast(
              `Sincronizado con ${peerLabel}: ${stats.playlists} playlists · ${stats.likes} Me gusta`,
              "success",
            );
          } else {
            const summary = `Biblioteca enviada a ${peerLabel}`;
            set({ lastSyncSummary: summary });
            get().showToast(summary, "success");
          }

          set({ isSyncBusy: false });
          return true;
        } catch (error) {
          set({ isSyncBusy: false });
          get().showToast(
            formatErrorMessage(
              error,
              "No se pudo conectar con el otro dispositivo.",
            ),
            "error",
          );
          return false;
        }
      },

      loadLyricsForCurrent: async (forceRefresh = false) => {
        const track = get().currentTrack;
        if (!track) {
          set({ lyrics: null, lyricsKey: null, isLoadingLyrics: false });
          return;
        }
        const pinnedId = get().pinnedLyrics[track.id] ?? null;
        const key = `${track.id}|${track.customLrcPath ?? ""}|${pinnedId ?? ""}`;
        if (!forceRefresh && get().lyricsKey === key) return;
        set({ lyricsKey: key, lyrics: null, isLoadingLyrics: true });
        try {
          const result = await getTrackLyrics(track, {
            pinnedLrclibId: pinnedId,
            forceRefresh,
          });
          if (get().lyricsKey === key) {
            set({ lyrics: result, isLoadingLyrics: false });
          }
        } catch {
          if (get().lyricsKey === key) {
            set({ lyrics: null, isLoadingLyrics: false });
          }
        }
      },

      pinTrackLyrics: async (trackId, lrclibId) => {
        set((s) => ({
          pinnedLyrics: { ...s.pinnedLyrics, [trackId]: lrclibId },
          lyricsKey: null,
        }));
        if (get().currentTrack?.id === trackId) {
          await get().loadLyricsForCurrent(true);
        }
        get().showToast("Letra guardada para esta canción", "success");
      },

      clearPinnedTrackLyrics: async (trackId) => {
        set((s) => {
          const next = { ...s.pinnedLyrics };
          delete next[trackId];
          return { pinnedLyrics: next, lyricsKey: null };
        });
        if (get().currentTrack?.id === trackId) {
          await get().loadLyricsForCurrent(true);
        }
      },

      setTrackLyricOffset: (trackId, offsetMs) => {
        const clamped = Math.max(-15000, Math.min(15000, Math.round(offsetMs)));
        set((s) => {
          const next = { ...s.lyricOffsets };
          if (clamped === 0) {
            delete next[trackId];
          } else {
            next[trackId] = clamped;
          }
          return { lyricOffsets: next };
        });
      },

      attachCustomLrc: async () => {
        const track = get().currentTrack;
        if (!track) return;
        let path: string | null = null;
        try {
          path = await pickLrcFile();
        } catch (err) {
          get().showToast(
            formatErrorMessage(err, "No se pudo abrir el selector de archivos .lrc."),
            "error",
          );
          return;
        }
        if (!path) return;
        applyCustomLrc(set, track.id, path);
        set({ lyricsKey: null });
        await get().loadLyricsForCurrent(true);
        const loaded = get().lyrics;
        if (loaded && loaded.source === "custom") {
          get().showToast(
            loaded.wordSynced
              ? "Letra palabra por palabra cargada"
              : loaded.synced
                ? "Letra sincronizada cargada"
                : "Letra cargada (sin tiempos)",
            "success",
          );
        } else {
          get().showToast(
            "El archivo .lrc está vacío o no pudo leerse.",
            "error",
          );
        }
      },

      clearCustomLrc: async () => {
        const track = get().currentTrack;
        if (!track) return;
        applyCustomLrc(set, track.id, null);
        set({ lyricsKey: null });
        await get().loadLyricsForCurrent(true);
      },

      toggleLyricsPanel: () => {
        const { isQueueOpen, queueTab } = get();
        if (isQueueOpen && queueTab === "lyrics") {
          set({ isQueueOpen: false });
        } else {
          set({ isQueueOpen: true, queueTab: "lyrics" });
        }
      },

      initAudioEngine: () => {
        if (audioInitialized) return;
        audioInitialized = true;
        audioEngine.init(
          {
            onTimeUpdate: (currentTimeSec, durationSec) => {
              // En segundo plano no hace falta re-renderizar la UI
              if (typeof document !== "undefined" && document.hidden) return;
              const currentTrack = get().currentTrack;
              const effectiveDurationMs =
                durationSec > 0
                  ? durationSec * 1000
                  : currentTrack?.durationMs ?? 0;
              const elapsedMs = currentTimeSec * 1000;
              const progress =
                effectiveDurationMs > 0
                  ? Math.max(0, Math.min(1, elapsedMs / effectiveDurationMs))
                  : 0;
              set({
                elapsedMs,
                durationMs: effectiveDurationMs,
                progress,
              });
            },
            onEnded: () => {
              get().playNext(true);
            },
            onPlaying: () => {
              set({ isPlaying: true, audioStatus: "playing" });
            },
            onPause: () => {
              const status = get().audioStatus;
              if (status !== "loading" && status !== "error") {
                set({ isPlaying: false, audioStatus: "paused" });
              }
            },
            onBuffering: () => {
              set({ audioStatus: "loading" });
            },
            onError: (message) => {
              set({ isPlaying: false, audioStatus: "error" });
              get().showToast(message, "error");
            },
            onPrev: () => get().playPrevious(),
            onNext: () => get().playNext(false),
            onSeekTo: (timeSec) => {
              const durMs = get().durationMs || audioEngine.getDurationSec() * 1000;
              if (durMs > 0) {
                get().seekTo(Math.max(0, Math.min(1, (timeSec * 1000) / durMs)));
              }
            },
            onCrossfadeNext: (crossfadeSec) => {
              const { queue, queueIndex, repeatMode, sleepTimer } = get();
              if (
                queue.length === 0 ||
                repeatMode === "one" ||
                sleepTimer.mode === "end_of_track"
              ) {
                return false;
              }
              const hasNext =
                queueIndex + 1 < queue.length ||
                repeatMode === "all";
              if (!hasNext) return false;
              get().playNext(true, crossfadeSec);
              return true;
            },
            onResolvedYouTubeId: (trackId, videoId) => {
              get().cacheTrackYouTubeId(trackId, videoId);
            },
            onBackendChange: (backend) => {
              set({ isYouTubeIframeActive: backend === "youtube" });
            },
            onSegmentSkipped: (kind) => {
              const text =
                kind === "intro"
                  ? "Intro sin música saltada"
                  : kind === "outro"
                    ? "Outro sin música saltado"
                    : "Sección sin música saltada";
              get().showToast(text, "info");
            },
            getDownloadedFilePath: (trackId) =>
              get().downloadedTracks[trackId]?.filePath ?? null,
          },
          get().volume,
        );
        audioEngine.applyAudioSettings(get().settings);
      },

      initAppData: async () => {
        const settings = get().settings;
        applyThemeAttributes(settings, get().dynamicAccentColor);
        audioEngine.applyAudioSettings(settings);
        setCloseToTray(settings.closeToTray);
        setWindowDecorations(!settings.customTitleBar);
        const resolvedLang = resolveLanguage(settings.language);
        await ensureLanguageLoaded(resolvedLang);
        document.documentElement.lang = LOCALE_TAGS[resolvedLang];
        setTrayLabels(
          translate(resolvedLang, "app.trayShow"),
          translate(resolvedLang, "app.trayQuit"),
        );
        void get().refreshDownloadedTracks();
        if (!settings.openQueueOnStart) {
          set({ isQueueOpen: false });
        }

        if (appDataInitialized) return;
        appDataInitialized = true;

        try {
          await listen<ImportProgress>("import-progress", (event) => {
            set({ importProgress: event.payload });
          });
          await listen<YtDlpEvent>("ytdlp-status", (event) => {
            const payload = event.payload;
            if (payload.status) {
              set({ ytDlpStatus: payload.status });
            }
            if (payload.state === "downloading") {
              get().showToast(payload.message, "info");
            } else if (payload.state === "ready") {
              get().showToast(payload.message, "success");
            } else if (payload.state === "error") {
              get().showToast(payload.message, "error");
            }
          });
          await listen<McpCommandEvent>("bodo-mcp-command", (event) => {
            void handleIncomingMcpCommand(event.payload);
          });
          await listen<SyncIncomingEvent>("bodo-sync-received", (event) => {
            const ev = event.payload;
            if (!ev?.payload) return;
            const incomingMode: SyncMode =
              ev.mode === "push" ? "pull" : "merge";
            const stats = get().applyIncomingSyncPayload(
              ev.payload,
              incomingMode,
              undefined,
              ev.fromDevice || ev.fromOs || "otro dispositivo",
            );
            if (ev.fromDeviceId) {
              set((state) => ({
                pairedDevices: state.pairedDevices.map((d) =>
                  d.deviceId === ev.fromDeviceId
                    ? { ...d, lastSyncAt: Date.now() }
                    : d,
                ),
              }));
            }
            get().showToast(
              `Recibido de ${ev.fromDevice || "otro dispositivo"}: ${stats.playlists} playlists · ${stats.likes} Me gusta`,
              "success",
            );
          });
          await listen<PeerPairedEvent>("bodo-peer-paired", (event) => {
            const ev = event.payload;
            if (!ev?.deviceId || !ev?.token) return;
            const paired: PairedDevice = {
              deviceId: ev.deviceId,
              deviceName: ev.deviceName || ev.os || ev.ip,
              os: ev.os || "Bodo",
              lastIp: ev.ip,
              port: ev.port || 47821,
              token: ev.token,
              pairedAt: Date.now(),
              lastSyncAt: null,
            };
            const nextPaired = [
              paired,
              ...get().pairedDevices.filter((d) => d.deviceId !== paired.deviceId),
            ];
            set({ pairedDevices: nextPaired });
            void updateSyncTrustedPeers(nextPaired).catch(() => {});
            get().showToast(
              `Dispositivo vinculado: ${paired.deviceName}`,
              "success",
            );
            setTimeout(() => void get().scanLanPeers(true), 400);
          });
          await listen<HandoffIncomingEvent>("bodo-handoff-received", (event) => {
            const ev = event.payload;
            if (!ev?.playback) return;
            if (!get().syncConfig.handoffAutoAccept) {
              get().showToast(
                `${ev.fromDevice} intentó transferir música (desactivado en Ajustes)`,
                "info",
              );
              return;
            }
            get().applyPlaybackHandoff(
              ev.playback,
              ev.autoPlay,
              ev.fromDevice || ev.fromOs || "otro dispositivo",
            );
          });
          await listen<UpdateProgressEvent>("update-progress", (event) => {
            set({ updateProgress: event.payload });
          });
          await listen<RemoteControlEvent>("bodo-remote-control", (event) => {
            const ev = event.payload;
            if (!ev?.action) return;
            const store = get();
            switch (ev.action) {
              case "play":
                if (!store.isPlaying && store.currentTrack) store.togglePlay();
                break;
              case "pause":
                if (store.isPlaying) store.togglePlay();
                break;
              case "toggle":
                store.togglePlay();
                break;
              case "next":
                store.playNext(false);
                break;
              case "prev":
                store.playPrevious();
                break;
              case "seek":
                if (typeof ev.value === "number" && Number.isFinite(ev.value)) {
                  store.seekTo(ev.value);
                }
                break;
              case "volume":
                if (typeof ev.value === "number" && Number.isFinite(ev.value)) {
                  store.setVolume(ev.value);
                }
                break;
              default:
                break;
            }
            // Push updated playback immediately so controller sees new state right away
            if (get().syncServerInfo?.running) {
              const s = get();
              void updateSyncPlayback(
                buildPlaybackSnapshot({
                  currentTrack: s.currentTrack,
                  queue: s.queue,
                  queueIndex: s.queueIndex,
                  positionMs:
                    Math.round(audioEngine.getCurrentTimeSec() * 1000) ||
                    s.elapsedMs,
                  durationMs: s.durationMs,
                  isPlaying: s.isPlaying,
                  repeatMode: s.repeatMode,
                  isShuffled: s.isShuffled,
                  volume: s.volume,
                }),
              ).catch(() => {});
            }
          });
        } catch {
          // Ignore outside Tauri runtime.
        }

        void getAppInfo()
          .then((info) => {
            set({ appInfo: info });
            if ((info.os || "").toLowerCase() === "windows") {
              setWindowDecorations(!get().settings.customTitleBar);
              void get().refreshStorageInfo();
              if (get().mcpConfig.autoStart) {
                void get().startMcp();
              }
              void getLaunchAtStartup()
                .then((enabled) => {
                  if (get().settings.launchAtStartup !== enabled) {
                    set((state) => ({
                      settings: { ...state.settings, launchAtStartup: enabled },
                    }));
                  }
                })
                .catch(() => {});
            }
            // Auto-start Bodo Connect in background if enabled
            if (get().syncConfig.autoStartConnect) {
              void get().startLanSyncHost(true);
            }
            // Silent update check 2.8s after startup so launch stays instant
            if (get().settings.autoCheckUpdates || get().settings.autoInstallUpdates) {
              setTimeout(() => {
                if (get().settings.autoCheckUpdates || get().settings.autoInstallUpdates) {
                  void get().checkForAppUpdates(true);
                }
              }, 2800);
            }
          })
          .catch(() => {});

        if (!connectRuntimeSubscribed) {
          connectRuntimeSubscribed = true;

          // Keep Rust snapshot + live playback synced and auto-sync paired devices
          usePlayerStore.subscribe((state, prev) => {
            const libChanged =
              state.playlists !== prev.playlists ||
              state.likedTracks !== prev.likedTracks ||
              state.history !== prev.history ||
              state.pinnedYouTubeVersions !== prev.pinnedYouTubeVersions ||
              state.deletedPlaylists !== prev.deletedPlaylists ||
              state.deletedLikes !== prev.deletedLikes ||
              (state.syncConfig.syncAppearance && state.settings !== prev.settings);

            if (libChanged) {
              if (state.syncServerInfo?.running) {
                if (snapshotPushTimer) clearTimeout(snapshotPushTimer);
                snapshotPushTimer = setTimeout(() => {
                  const s = usePlayerStore.getState();
                  if (s.syncServerInfo?.running) {
                    void updateSyncSnapshot(s.exportSyncBackup()).catch(() => {});
                  }
                }, 650);
              }

              if (
                state.syncConfig.autoSyncLibrary &&
                state.pairedDevices.length > 0 &&
                Date.now() > suppressAutoSyncUntil
              ) {
                if (autoSyncTimer) clearTimeout(autoSyncTimer);
                autoSyncTimer = setTimeout(() => {
                  const s = usePlayerStore.getState();
                  if (!s.syncConfig.autoSyncLibrary || Date.now() <= suppressAutoSyncUntil) {
                    return;
                  }
                  const onlineTargets = s.pairedDevices.filter(
                    (d) => s.peerLiveStates[d.deviceId]?.online,
                  );
                  for (const dev of onlineTargets) {
                    void s.syncWithPairedDevice(dev.deviceId, "merge", true);
                  }
                }, 2400);
              }
            }

            const playbackChanged =
              state.currentTrack !== prev.currentTrack ||
              state.isPlaying !== prev.isPlaying ||
              state.queue !== prev.queue ||
              state.queueIndex !== prev.queueIndex ||
              state.repeatMode !== prev.repeatMode ||
              state.isShuffled !== prev.isShuffled ||
              state.volume !== prev.volume;

            if (playbackChanged && state.syncServerInfo?.running) {
              void updateSyncPlayback(
                buildPlaybackSnapshot({
                  currentTrack: state.currentTrack,
                  queue: state.queue,
                  queueIndex: state.queueIndex,
                  positionMs:
                    Math.round(audioEngine.getCurrentTimeSec() * 1000) ||
                    state.elapsedMs,
                  durationMs: state.durationMs,
                  isPlaying: state.isPlaying,
                  repeatMode: state.repeatMode,
                  isShuffled: state.isShuffled,
                  volume: state.volume,
                }),
              ).catch(() => {});
            }

            if (
              state.mcpServerInfo?.running &&
              (playbackChanged ||
                libChanged ||
                state.lyrics !== prev.lyrics ||
                state.settings !== prev.settings)
            ) {
              void updateMcpSnapshot(buildMcpSnapshot(state)).catch(() => {});
            }
          });

          // Gentle 6s heartbeat: refreshes playback position in Rust + polls paired peers when visible
          setInterval(() => {
            const s = usePlayerStore.getState();
            if (s.syncServerInfo?.running && s.currentTrack && s.isPlaying) {
              void updateSyncPlayback(
                buildPlaybackSnapshot({
                  currentTrack: s.currentTrack,
                  queue: s.queue,
                  queueIndex: s.queueIndex,
                  positionMs:
                    Math.round(audioEngine.getCurrentTimeSec() * 1000) ||
                    s.elapsedMs,
                  durationMs: s.durationMs,
                  isPlaying: s.isPlaying,
                  repeatMode: s.repeatMode,
                  isShuffled: s.isShuffled,
                  volume: s.volume,
                }),
              ).catch(() => {});
            }
            if (
              typeof document !== "undefined" &&
              !document.hidden &&
              s.syncServerInfo?.running &&
              (s.pairedDevices.length > 0 ||
                (s.activeView === "settings" && s.settingsTab === "sync") ||
                s.isConnectModalOpen)
            ) {
              void s.scanLanPeers(true);
            }
          }, 6000);
        }

        void getYtDlpStatus()
          .then((status) => set({ ytDlpStatus: status }))
          .catch(() => {});

        void getAudioCacheInfo()
          .then((info) => set({ audioCacheInfo: info }))
          .catch(() => {});

        void get().hydrateLocalAudioMetadata();
      },

      setActiveView: (activeView) => set({ activeView }),

      setLibraryTab: (libraryTab) => set({ libraryTab }),

      openSettings: (tab = "audio") =>
        set({ activeView: "settings", settingsTab: tab }),

      updateSettings: (partial) => {
        const APPEARANCE_KEYS: (keyof AppSettings)[] = [
          "appTheme",
          "accentColor",
          "dynamicAccent",
          "customBgColor",
          "customSurfaceColor",
          "density",
          "motion",
          "ambientGlow",
          "showHeroBanner",
          "glassBlur",
          "glassRefraction",
          "glassDispersion",
          "glassGlare",
        ];
        const touchedAppearance = APPEARANCE_KEYS.some(
          (k) => partial[k] !== undefined,
        );
        const next: AppSettings = { ...get().settings, ...partial };
        if (touchedAppearance && partial.appearanceUpdatedAt === undefined) {
          next.appearanceUpdatedAt = Date.now();
        }
        if (partial.autoInstallUpdates === true) {
          next.autoCheckUpdates = true;
        }
        set({ settings: next });
        applyThemeAttributes(next, get().dynamicAccentColor);
        audioEngine.applyAudioSettings(next);
        if (partial.closeToTray !== undefined) {
          setCloseToTray(next.closeToTray);
        }
        if (partial.customTitleBar !== undefined) {
          setWindowDecorations(!next.customTitleBar);
        }
        if (partial.language !== undefined) {
          const resolvedLang = resolveLanguage(next.language);
          document.documentElement.lang = LOCALE_TAGS[resolvedLang];
          void ensureLanguageLoaded(resolvedLang).then(() => {
            setTrayLabels(
              translate(resolvedLang, "app.trayShow"),
              translate(resolvedLang, "app.trayQuit"),
            );
          });
        }
      },

      toggleLaunchAtStartup: async (enabled) => {
        const lang = resolveLanguage(get().settings.language);
        try {
          const applied = await setLaunchAtStartup(enabled);
          set((state) => ({
            settings: { ...state.settings, launchAtStartup: applied },
          }));
          get().showToast(
            translate(
              lang,
              applied ? "toast.startupEnabled" : "toast.startupDisabled",
            ),
            "success",
          );
        } catch (err) {
          get().showToast(
            formatErrorMessage(err, translate(lang, "toast.startupError")),
            "error",
          );
        }
      },

      applyAppThemePreset: (themeId) => {
        const preset = APP_THEME_PRESETS[themeId] ?? APP_THEME_PRESETS.bodo;
        get().updateSettings({
          appTheme: themeId,
          accentColor: preset.accent,
          customBgColor: null,
          customSurfaceColor: null,
        });
      },

      setDynamicAccentColor: (hex) => {
        if (get().dynamicAccentColor === hex) return;
        set({ dynamicAccentColor: hex });
        applyThemeAttributes(get().settings, hex);
      },

      resetSettings: () => {
        const defaults = { ...DEFAULT_SETTINGS, appearanceUpdatedAt: Date.now() };
        const lang = resolveLanguage(defaults.language);
        set({ settings: defaults, dynamicAccentColor: null });
        applyThemeAttributes(defaults, null);
        audioEngine.applyAudioSettings(defaults);
        setCloseToTray(defaults.closeToTray);
        document.documentElement.lang = LOCALE_TAGS[lang];
        setTrayLabels(
          translate(lang, "app.trayShow"),
          translate(lang, "app.trayQuit"),
        );
        if ((get().appInfo?.os ?? "").toLowerCase() === "windows") {
          void setLaunchAtStartup(false).catch(() => {});
        }
        get().showToast(translate(lang, "toast.settingsReset"), "info");
      },

      clearHistory: () => {
        const lang = resolveLanguage(get().settings.language);
        set({ history: [], playbackBackStack: [] });
        get().showToast(translate(lang, "toast.historyCleared"), "info");
      },

      refreshYtDlpStatus: async () => {
        try {
          const status = await getYtDlpStatus();
          set({ ytDlpStatus: status });
        } catch {
          // Ignore.
        }
      },

      installOrUpdateYtDlp: async () => {
        if (get().isUpdatingYtDlp) return;
        set({ isUpdatingYtDlp: true });
        try {
          const status = await invokeInstallOrUpdateYtDlp();
          set({ ytDlpStatus: status, isUpdatingYtDlp: false });
        } catch (error) {
          set({ isUpdatingYtDlp: false });
          get().showToast(
            formatErrorMessage(error, "No se pudo instalar o actualizar yt-dlp."),
            "error",
          );
        }
      },

      cancelActiveDownload: () => {
        downloadCancelRequested = true;
        set((state) =>
          state.downloadProgress
            ? { downloadProgress: { ...state.downloadProgress, cancelled: true } }
            : state,
        );
      },

      chooseDownloadFolder: async () => {
        const isAndroid = get().appInfo?.os?.toLowerCase() === "android";
        const picked = await pickDownloadDestination(isAndroid);
        if (!picked) return null;
        get().updateSettings({
          downloadFolder: picked.path,
          downloadFolderLabel: picked.label,
        });
        get().showToast(`Carpeta de descargas: ${picked.label}`, "success");
        return picked.path;
      },

      openConfiguredDownloadFolder: async () => {
        const custom = get().settings.downloadFolder;
        const target = custom || (await getDefaultDownloadDir());
        try {
          await openDownloadFolder(target);
        } catch (err) {
          get().showToast(formatErrorMessage(err, "No se pudo abrir la carpeta."), "error");
        }
      },

      downloadTrack: async (track, subfolder = null) => {
        if (track.isLocal) {
          get().showToast("Esta canción ya está guardada localmente.", "info");
          return;
        }
        const state = get();
        const lang = resolveLanguage(state.settings.language);
        const isAndroid = state.appInfo?.os?.toLowerCase() === "android";
        if (state.downloadProgress?.active) {
          state.showToast(translate(lang, "toast.downloadBusy"), "info");
          return;
        }
        downloadCancelRequested = false;
        set({
          downloadProgress: {
            active: true,
            label: track.title,
            current: 0,
            total: 1,
            completed: 0,
            skipped: 0,
            failed: 0,
            currentTrackTitle: `${track.artist} — ${track.title}`,
            cancelled: false,
          },
        });
        try {
          const res = await downloadSingleTrack(
            track,
            state.settings.downloadFolder,
            subfolder,
            state.settings.downloadMp3Bitrate ?? 320,
            isAndroid,
          );
          set((s) => ({
            downloadProgress: null,
            downloadedTracks: {
              ...s.downloadedTracks,
              [track.id]: {
                filePath: res.filePath,
                format: res.format,
                bitrateKbps: res.bitrateKbps,
                sizeBytes: res.sizeBytes,
                downloadedAt: Date.now(),
              },
            },
          }));
          const fmtLabel = `${res.format.toUpperCase()} ${res.bitrateKbps} kbps`;
          get().showToast(
            res.skipped
              ? translate(lang, "toast.downloadExists", { name: res.fileName })
              : translate(lang, "toast.downloadComplete", {
                  format: fmtLabel,
                  name: res.fileName,
                }),
            res.skipped ? "info" : "success",
          );
        } catch (err) {
          set({ downloadProgress: null });
          get().showToast(
            formatErrorMessage(err, translate(lang, "toast.downloadFailed")),
            "error",
          );
        }
      },

      downloadPlaylist: async (playlist, promptFolder = false) => {
        const lang = resolveLanguage(get().settings.language);
        const downloadable = playlist.tracks.filter((t) => !t.isLocal);
        if (downloadable.length === 0) {
          get().showToast(translate(lang, "toast.downloadNoTracks"), "info");
          return;
        }
        const state = get();
        if (state.downloadProgress?.active) {
          state.showToast(translate(lang, "toast.downloadBusy"), "info");
          return;
        }
        const isAndroid = state.appInfo?.os?.toLowerCase() === "android";
        let dest = state.settings.downloadFolder;
        if (promptFolder) {
          const picked = await pickDownloadDestination(isAndroid);
          if (!picked) return;
          dest = picked.path;
          get().updateSettings({
            downloadFolder: picked.path,
            downloadFolderLabel: picked.label,
          });
        }

        downloadCancelRequested = false;
        let completed = 0;
        let skipped = 0;
        let failed = 0;
        let nextIdx = 0;
        let finishedCount = 0;
        const total = downloadable.length;
        const mp3Bitrate = get().settings.downloadMp3Bitrate ?? 320;
        const concurrency = Math.min(3, total);

        set({
          downloadProgress: {
            active: true,
            label: playlist.name,
            current: 0,
            total,
            completed: 0,
            skipped: 0,
            failed: 0,
            currentTrackTitle: `${downloadable[0].artist} — ${downloadable[0].title}`,
            cancelled: false,
          },
        });

        const worker = async () => {
          while (!downloadCancelRequested) {
            const i = nextIdx;
            if (i >= total) return;
            nextIdx += 1;
            const tr = downloadable[i];
            set((s) =>
              s.downloadProgress
                ? {
                    downloadProgress: {
                      ...s.downloadProgress,
                      currentTrackTitle: `${tr.artist} — ${tr.title}`,
                    },
                  }
                : s,
            );
            try {
              const res = await downloadSingleTrack(
                tr,
                dest,
                playlist.name,
                mp3Bitrate,
                isAndroid,
              );
              set((s) => ({
                downloadedTracks: {
                  ...s.downloadedTracks,
                  [tr.id]: {
                    filePath: res.filePath,
                    format: res.format,
                    bitrateKbps: res.bitrateKbps,
                    sizeBytes: res.sizeBytes,
                    downloadedAt: Date.now(),
                  },
                },
              }));
              if (res.skipped) skipped += 1;
              else completed += 1;
            } catch {
              failed += 1;
            }
            finishedCount += 1;
            set({
              downloadProgress: {
                active: true,
                label: playlist.name,
                current: finishedCount,
                total,
                completed,
                skipped,
                failed,
                currentTrackTitle: `${tr.artist} — ${tr.title}`,
                cancelled: downloadCancelRequested,
              },
            });
          }
        };

        await Promise.all(Array.from({ length: concurrency }, () => worker()));

        const wasCancelled = downloadCancelRequested;
        set({ downloadProgress: null });
        if (wasCancelled) {
          get().showToast(
            `Descarga cancelada (${completed} guardadas, ${skipped} ya existían).`,
            "info",
          );
        } else {
          const failedSuffix =
            failed > 0
              ? translate(lang, "toast.downloadFailedSuffix", { count: failed })
              : "";
          get().showToast(
            translate(lang, "toast.downloadPlaylistDone", {
              completed,
              skipped,
              failed: failedSuffix,
            }),
            failed > 0 && completed === 0 ? "error" : "success",
          );
        }
      },

      refreshDownloadedTracks: async () => {
        if (!isTauriRuntime()) return;
        try {
          const map = await listDownloadedTracks();
          set({ downloadedTracks: map ?? {} });
        } catch {
          // Ignore on unsupported runtime.
        }
      },

      setSleepTimerMinutes: (minutes) => {
        if (sleepTimerInterval !== null) {
          clearInterval(sleepTimerInterval);
          sleepTimerInterval = null;
        }
        const clamped = Math.max(1, Math.round(minutes));
        const endsAtMs = Date.now() + clamped * 60_000;
        const lang = resolveLanguage(get().settings.language);
        set({
          sleepTimer: {
            mode: "duration",
            endsAtMs,
            remainingSec: clamped * 60,
          },
        });
        sleepTimerInterval = setInterval(() => {
          const timerState = get().sleepTimer;
          if (timerState.mode !== "duration" || !timerState.endsAtMs) {
            if (sleepTimerInterval !== null) {
              clearInterval(sleepTimerInterval);
              sleepTimerInterval = null;
            }
            return;
          }
          const remainingMs = timerState.endsAtMs - Date.now();
          if (remainingMs <= 0) {
            if (sleepTimerInterval !== null) {
              clearInterval(sleepTimerInterval);
              sleepTimerInterval = null;
            }
            audioEngine.pause();
            const curLang = resolveLanguage(get().settings.language);
            set({
              isPlaying: false,
              audioStatus: "paused",
              sleepTimer: { mode: "off", endsAtMs: null, remainingSec: 0 },
            });
            get().showToast(translate(curLang, "toast.sleepTimerDone"), "info");
            return;
          }
          set({
            sleepTimer: {
              ...timerState,
              remainingSec: Math.ceil(remainingMs / 1000),
            },
          });
        }, 1000);
        get().showToast(
          translate(lang, "toast.sleepTimerSet", { minutes: clamped }),
          "info",
        );
      },

      setSleepTimerEndOfTrack: () => {
        if (sleepTimerInterval !== null) {
          clearInterval(sleepTimerInterval);
          sleepTimerInterval = null;
        }
        const lang = resolveLanguage(get().settings.language);
        set({
          sleepTimer: {
            mode: "end_of_track",
            endsAtMs: null,
            remainingSec: 0,
          },
        });
        get().showToast(translate(lang, "toast.sleepTimerTrackEnd"), "info");
      },

      clearSleepTimer: () => {
        if (sleepTimerInterval !== null) {
          clearInterval(sleepTimerInterval);
          sleepTimerInterval = null;
        }
        const lang = resolveLanguage(get().settings.language);
        set({
          sleepTimer: { mode: "off", endsAtMs: null, remainingSec: 0 },
        });
        get().showToast(translate(lang, "toast.sleepTimerOff"), "info");
      },

      playFromAndroidAutoId: (mediaId) => {
        const s = get();
        if (mediaId.startsWith("playlist:")) {
          const id = mediaId.slice("playlist:".length);
          const pl = s.playlists.find((p) => p.id === id);
          if (pl) s.playPlaylist(pl, 0, false);
          return;
        }
        if (mediaId.startsWith("pltrack:")) {
          const rest = mediaId.slice("pltrack:".length);
          const sep = rest.indexOf(":");
          if (sep > 0) {
            const plId = rest.slice(0, sep);
            const trId = rest.slice(sep + 1);
            const pl = s.playlists.find((p) => p.id === plId);
            if (pl) {
              const idx = pl.tracks.findIndex((t) => t.id === trId);
              if (idx >= 0) s.playPlaylist(pl, idx, false);
            }
          }
          return;
        }
        if (mediaId.startsWith("like:")) {
          const id = mediaId.slice("like:".length);
          const tr = s.likedTracks.find((t) => t.id === id);
          if (tr) s.playTrack(tr, s.likedTracks);
          return;
        }
        if (mediaId.startsWith("recent:")) {
          const id = mediaId.slice("recent:".length);
          const tr = s.history.find((t) => t.id === id);
          if (tr) s.playTrack(tr, s.history);
          return;
        }
        if (mediaId.startsWith("queue:")) {
          const id = mediaId.slice("queue:".length);
          const idx = s.queue.findIndex((t) => t.id === id);
          if (idx >= 0) s.jumpToQueueIndex(idx);
        }
      },

      refreshAudioCacheInfo: async () => {
        try {
          const info = await getAudioCacheInfo();
          set({ audioCacheInfo: info });
        } catch {
          // Ignore.
        }
      },

      clearAudioCache: async () => {
        if (get().isClearingCache) return;
        const lang = resolveLanguage(get().settings.language);
        set({ isClearingCache: true });
        try {
          const info = await invokeClearAudioCache();
          set({ audioCacheInfo: info, isClearingCache: false });
          get().showToast(translate(lang, "toast.cacheCleared"), "success");
        } catch (error) {
          set({ isClearingCache: false });
          get().showToast(
            formatErrorMessage(error, "No se pudo limpiar la caché de audio."),
            "error",
          );
        }
      },

      hydrateLocalAudioMetadata: async () => {
        const state = get();
        const missingPaths = new Set<string>();
        const inspect = (t: Track | null | undefined) => {
          if (
            t?.isLocal &&
            t.localPath &&
            (!t.audioFormat || (!t.bitrateKbps && !t.sampleRateHz))
          ) {
            missingPaths.add(t.localPath);
          }
        };

        inspect(state.currentTrack);
        state.localTracks.forEach(inspect);
        state.likedTracks.forEach(inspect);
        state.playlists.forEach((p) => p.tracks.forEach(inspect));

        if (missingPaths.size === 0) return;

        try {
          const refreshed = await importLocalAudio(Array.from(missingPaths));
          if (refreshed.length === 0) return;
          const byId = new Map(refreshed.map((t) => [t.id, t]));
          const mergeTrack = (t: Track): Track => {
            const fresh = byId.get(t.id);
            if (!fresh) return t;
            return {
              ...t,
              audioFormat: fresh.audioFormat ?? t.audioFormat,
              bitrateKbps: fresh.bitrateKbps ?? t.bitrateKbps,
              sampleRateHz: fresh.sampleRateHz ?? t.sampleRateHz,
              bitDepth: fresh.bitDepth ?? t.bitDepth,
              durationMs: t.durationMs > 0 ? t.durationMs : fresh.durationMs,
              artworkUrl: t.artworkUrl ?? fresh.artworkUrl,
            };
          };

          set((s) => ({
            currentTrack: s.currentTrack ? mergeTrack(s.currentTrack) : null,
            queue: s.queue.map(mergeTrack),
            localTracks: s.localTracks.map(mergeTrack),
            likedTracks: s.likedTracks.map(mergeTrack),
            playlists: s.playlists.map((p) => ({
              ...p,
              tracks: p.tracks.map(mergeTrack),
            })),
          }));
        } catch {
          // Ignore hydration failures for moved/offline files.
        }
      },

      cacheTrackYouTubeId: (trackId, videoId) => {
        set((state) => {
          const pinned = state.pinnedYouTubeVersions[trackId];
          if (pinned?.videoId && pinned.videoId !== videoId) {
            return {};
          }
          const patch = (t: Track): Track =>
            t.id === trackId && !t.youtubeVideoPinned
              ? { ...t, youtubeVideoId: videoId }
              : t;
          return {
            currentTrack: state.currentTrack ? patch(state.currentTrack) : null,
            queue: state.queue.map(patch),
            playlists: state.playlists.map((p) =>
              p.tracks.some((t) => t.id === trackId && t.youtubeVideoId !== videoId && !t.youtubeVideoPinned)
                ? { ...p, tracks: p.tracks.map(patch) }
                : p,
            ),
            likedTracks: state.likedTracks.map(patch),
          };
        });
      },

      openPlaylist: (id) =>
        set({
          activeView: "playlist",
          selectedPlaylistId: id,
        }),

      setQueueOpen: (isQueueOpen) => set({ isQueueOpen }),
      setQueueTab: (queueTab) => set({ queueTab }),
      openCreateModal: (mode = "menu") =>
        set({
          isCreateModalOpen: true,
          createModalMode: mode,
          importError: null,
        }),
      setCreateModalOpen: (isCreateModalOpen) =>
        set({ isCreateModalOpen, importError: null }),
      openSourcePicker: (track) =>
        set({
          sourcePickerTrack: applyPinnedToTrack(track, get().pinnedYouTubeVersions),
        }),
      closeSourcePicker: () => set({ sourcePickerTrack: null }),
      selectTrackYouTubeVersion: (track, candidate) => {
        const pinnedEntry: PinnedYouTubeVersion = {
          videoId: candidate.videoId,
          title: candidate.title ?? null,
          channel: candidate.channel ?? null,
        };
        const patch = (t: Track): Track =>
          t.id === track.id
            ? { ...t, youtubeVideoId: candidate.videoId, youtubeVideoPinned: true }
            : t;

        const updatedTrack = patch(track);
        const isCurrent = get().currentTrack?.id === track.id;

        set((state) => ({
          pinnedYouTubeVersions: {
            ...state.pinnedYouTubeVersions,
            [track.id]: pinnedEntry,
          },
          currentTrack: state.currentTrack ? patch(state.currentTrack) : null,
          queue: state.queue.map(patch),
          likedTracks: state.likedTracks.map(patch),
          history: state.history.map(patch),
          playlists: state.playlists.map((p) =>
            p.tracks.some((t) => t.id === track.id)
              ? { ...p, tracks: p.tracks.map(patch) }
              : p,
          ),
          sourcePickerTrack: null,
          ...(isCurrent
            ? {
                isPlaying: true,
                audioStatus: "loading" as AudioStatus,
                progress: 0,
                elapsedMs: 0,
              }
            : {}),
        }));

        if (isCurrent) {
          get().initAudioEngine();
          void audioEngine.loadAndPlay(updatedTrack);
        } else {
          get().playTrack(updatedTrack);
        }
        const lang = resolveLanguage(get().settings.language);
        get().showToast(
          translate(lang, "toast.versionSaved", { title: track.title }),
          "success",
        );
      },
      resetTrackYouTubeVersion: (trackId) => {
        const unpatch = (t: Track): Track => {
          if (t.id !== trackId) return t;
          if (t.sourcePlatform === "spotify") {
            return { ...t, youtubeVideoId: null, youtubeVideoPinned: false };
          }
          return { ...t, youtubeVideoPinned: false };
        };
        const prevCurrent = get().currentTrack;
        const isCurrent = prevCurrent?.id === trackId;
        const updatedCurrent =
          isCurrent && prevCurrent ? unpatch(prevCurrent) : prevCurrent;

        set((state) => {
          const nextPinned = { ...state.pinnedYouTubeVersions };
          delete nextPinned[trackId];
          return {
            pinnedYouTubeVersions: nextPinned,
            currentTrack: state.currentTrack ? unpatch(state.currentTrack) : null,
            queue: state.queue.map(unpatch),
            likedTracks: state.likedTracks.map(unpatch),
            history: state.history.map(unpatch),
            playlists: state.playlists.map((p) =>
              p.tracks.some((t) => t.id === trackId)
                ? { ...p, tracks: p.tracks.map(unpatch) }
                : p,
            ),
            sourcePickerTrack: null,
            ...(isCurrent
              ? {
                  isPlaying: true,
                  audioStatus: "loading" as AudioStatus,
                  progress: 0,
                  elapsedMs: 0,
                }
              : {}),
          };
        });

        if (isCurrent && updatedCurrent) {
          get().initAudioEngine();
          void audioEngine.loadAndPlay(updatedCurrent);
        }
        get().showToast("Selección automática restablecida", "info");
      },
      setExpandedPlayerOpen: (isExpandedPlayerOpen) =>
        set({ isExpandedPlayerOpen }),

      showToast: (text, tone = "info") => {
        if (toastTimer) clearTimeout(toastTimer);
        const id = ++toastSeq;
        set({ toast: { id, text, tone } });
        toastTimer = setTimeout(() => {
          if (get().toast?.id === id) {
            set({ toast: null });
          }
        }, 3600);
      },

      clearToast: () => {
        if (toastTimer) clearTimeout(toastTimer);
        set({ toast: null });
      },

      setSearchQuery: (searchQuery) => set({ searchQuery }),

      loadHomeFeed: async (force = false) => {
        if (get().homeLoaded && !force) return;
        set({ isLoadingHome: true, homeError: null });
        try {
          const feed = await getHomeFeed();
          set({
            homeSections: feed.sections,
            isLoadingHome: false,
            homeLoaded: true,
          });
        } catch (error) {
          set({
            isLoadingHome: false,
            homeError: formatErrorMessage(
              error,
              "No se pudieron cargar las recomendaciones de SoundCloud.",
            ),
          });
        }
      },

      runSearch: async (query) => {
        const trimmed = query.trim();
        set({ searchQuery: query });
        if (!trimmed) {
          set({ searchResults: null, searchError: null, isSearching: false });
          return;
        }

        if (isImportableUrl(trimmed)) {
          await get().importFromUrl(trimmed);
          return;
        }

        set({ activeView: "search", isSearching: true, searchError: null });
        try {
          const results = await searchSoundCloud(trimmed, 24);
          if (get().searchQuery.trim() !== trimmed) return;
          set({ searchResults: results, isSearching: false });
        } catch (error) {
          if (get().searchQuery.trim() !== trimmed) return;
          set({
            isSearching: false,
            searchError: formatErrorMessage(
              error,
              "Error al buscar en SoundCloud.",
            ),
          });
        }
      },

      importFromUrl: async (url) => {
        const trimmed = url.trim();
        if (!trimmed) {
          set({
            importError: "Pega un link de SoundCloud, Spotify o YouTube.",
          });
          return false;
        }

        set({ isImporting: true, importError: null, importProgress: null });
        try {
          const resolved = await resolveSoundCloudUrl(trimmed);
          if (resolved.kind === "track") {
            set({
              isImporting: false,
              isCreateModalOpen: false,
              importError: null,
              importProgress: null,
            });
            get().playTrack(resolved.track, [resolved.track]);
            get().showToast(`Reproduciendo "${resolved.track.title}"`, "success");
            return true;
          }

          const payload = resolved.playlist;
          const platform =
            payload.sourcePlatform ?? detectUrlPlatform(trimmed) ?? "soundcloud";
          const prefix =
            platform === "spotify"
              ? "sp"
              : platform === "youtube"
                ? "yt"
                : "sc";
          const existing = get().playlists.find(
            (p) =>
              p.sourceUrl === payload.permalinkUrl ||
              p.id === `${prefix}-${payload.id}`,
          );

          const mergedTracks = preserveCachedYouTubeIds(
            payload.tracks,
            existing?.tracks,
            get().pinnedYouTubeVersions,
          );

          const savedPlaylist: Playlist = {
            id: existing?.id ?? `${prefix}-${payload.id}`,
            name: payload.title,
            description: payload.description,
            creator: payload.creator,
            creatorVerified: payload.creatorVerified,
            artworkUrl: payload.artworkUrl,
            sourceUrl: payload.permalinkUrl,
            sourcePlatform: platform,
            totalSourceTracks: payload.totalSourceTracks ?? mergedTracks.length,
            truncatedAtLimit: payload.truncatedAtLimit ?? false,
            isImported: true,
            isRemotePreview: false,
            trackCount: mergedTracks.length,
            tracks: mergedTracks,
            updatedAt: Date.now(),
          };

          set((state) => ({
            playlists: existing
              ? state.playlists.map((p) =>
                  p.id === existing.id ? savedPlaylist : p,
                )
              : [savedPlaylist, ...state.playlists],
            isImporting: false,
            isCreateModalOpen: false,
            importError: null,
            importProgress: null,
            activeView: "playlist",
            selectedPlaylistId: savedPlaylist.id,
          }));

          const platformLabel =
            platform === "spotify"
              ? "Spotify"
              : platform === "youtube"
                ? "YouTube"
                : "SoundCloud";
          const count = savedPlaylist.tracks.length;
          const extraNote =
            platform === "spotify" && payload.truncatedAtLimit
              ? " · pulsa Sincronizar si faltan canciones"
              : "";

          get().showToast(
            existing
              ? `Playlist de ${platformLabel} actualizada (${count} canciones${extraNote})`
              : `Playlist de ${platformLabel} importada (${count} canciones${extraNote})`,
            "success",
          );
          return true;
        } catch (error) {
          const message = formatErrorMessage(
            error,
            "No se pudo importar ese enlace.",
          );
          set({ isImporting: false, importError: message, importProgress: null });
          get().showToast(message, "error");
          return false;
        }
      },

      importLocalFilesToLibrary: async (paths, targetPlaylistId) => {
        if (paths.length === 0) return;
        set({ isImportingLocal: true });
        try {
          const imported = await importLocalAudio(paths);
          set((state) => {
            const existingLocalIds = new Set(state.localTracks.map((t) => t.id));
            const newLocalTracks = imported.filter((t) => !existingLocalIds.has(t.id));
            const nextLocalTracks = [...newLocalTracks, ...state.localTracks];

            let nextPlaylists = state.playlists;
            if (targetPlaylistId) {
              nextPlaylists = state.playlists.map((p) => {
                if (p.id !== targetPlaylistId) return p;
                const existingIds = new Set(p.tracks.map((t) => t.id));
                const toAdd = imported.filter((t) => !existingIds.has(t.id));
                if (toAdd.length === 0) return p;
                const nextTracks = [...p.tracks, ...toAdd];
                return {
                  ...p,
                  tracks: nextTracks,
                  trackCount: nextTracks.length,
                  artworkUrl: p.artworkUrl ?? toAdd.find((t) => t.artworkUrl)?.artworkUrl,
                  updatedAt: Date.now(),
                };
              });
            }

            return {
              localTracks: nextLocalTracks,
              playlists: nextPlaylists,
              isImportingLocal: false,
            };
          });

          const count = imported.length;
          get().showToast(
            count === 1
              ? `Se agregó "${imported[0].title}"`
              : `Se agregaron ${count} canciones locales`,
            "success",
          );
        } catch (error) {
          set({ isImportingLocal: false });
          get().showToast(
            formatErrorMessage(error, "No se pudieron importar los archivos de audio."),
            "error",
          );
        }
      },

      removeLocalTrack: (trackId) => {
        set((state) => ({
          localTracks: state.localTracks.filter((t) => t.id !== trackId),
        }));
        get().showToast("Canción quitada de Música local", "info");
      },

      openRemotePlaylistCard: async (card) => {
        const existing = get().playlists.find(
          (p) => p.sourceUrl === card.permalinkUrl || p.id === `sc-${card.id}`,
        );
        if (existing) {
          set({
            activeView: "playlist",
            selectedPlaylistId: existing.id,
            remotePreviewPlaylist: null,
          });
          return;
        }

        const placeholder: Playlist = {
          id: `remote-${card.id}`,
          name: card.title,
          creator: card.creator,
          creatorVerified: card.creatorVerified,
          artworkUrl: card.artworkUrl,
          sourceUrl: card.permalinkUrl,
          isRemotePreview: true,
          trackCount: card.trackCount ?? 0,
          tracks: [],
        };

        set({
          activeView: "playlist",
          selectedPlaylistId: placeholder.id,
          remotePreviewPlaylist: placeholder,
          isLoadingRemotePlaylist: true,
        });

        try {
          const resolved = await resolveSoundCloudUrl(card.permalinkUrl);
          if (resolved.kind === "playlist") {
            const p = resolved.playlist;
            set({
              remotePreviewPlaylist: {
                id: `remote-${p.id}`,
                name: p.title,
                description: p.description,
                creator: p.creator,
                creatorVerified: p.creatorVerified,
                artworkUrl: p.artworkUrl ?? card.artworkUrl,
                sourceUrl: p.permalinkUrl,
                isRemotePreview: true,
                trackCount: p.tracks.length,
                tracks: p.tracks,
              },
              selectedPlaylistId: `remote-${p.id}`,
              isLoadingRemotePlaylist: false,
            });
          } else {
            set({ isLoadingRemotePlaylist: false });
          }
        } catch (error) {
          set({ isLoadingRemotePlaylist: false });
          get().showToast(
            formatErrorMessage(error, "No se pudo abrir esta playlist."),
            "error",
          );
        }
      },

      playRemotePlaylistCard: async (card) => {
        const existing = get().playlists.find(
          (p) => p.sourceUrl === card.permalinkUrl || p.id === `sc-${card.id}`,
        );
        if (existing && existing.tracks.length > 0) {
          get().playPlaylist(existing, 0, false);
          return;
        }

        get().showToast(`Cargando "${card.title}"...`, "info");
        try {
          const resolved = await resolveSoundCloudUrl(card.permalinkUrl);
          if (resolved.kind === "playlist" && resolved.playlist.tracks.length > 0) {
            const tracks = resolved.playlist.tracks;
            get().playTrack(tracks[0], tracks);
          } else if (resolved.kind === "track") {
            get().playTrack(resolved.track, [resolved.track]);
          } else {
            get().showToast("Esta playlist no contiene canciones reproducibles.", "error");
          }
        } catch (error) {
          get().showToast(
            formatErrorMessage(error, "No se pudo reproducir la playlist."),
            "error",
          );
        }
      },

      saveRemotePreviewToLibrary: () => {
        const preview = get().remotePreviewPlaylist;
        if (!preview) return;
        const cleanId = preview.id.startsWith("remote-")
          ? `sc-${preview.id.slice("remote-".length)}`
          : `sc-${preview.id}`;
        const existing = get().playlists.find(
          (p) => p.id === cleanId || (preview.sourceUrl && p.sourceUrl === preview.sourceUrl),
        );
        const saved: Playlist = {
          ...preview,
          id: existing?.id ?? cleanId,
          isImported: true,
          isRemotePreview: false,
          trackCount: preview.tracks.length,
          updatedAt: Date.now(),
        };
        set((state) => ({
          playlists: existing
            ? state.playlists.map((p) => (p.id === existing.id ? saved : p))
            : [saved, ...state.playlists],
          remotePreviewPlaylist: null,
          selectedPlaylistId: saved.id,
        }));
        get().showToast(`"${saved.name}" guardada en tu biblioteca`, "success");
      },

      syncPlaylist: async (playlistId) => {
        const playlist = get().playlists.find((p) => p.id === playlistId);
        if (!playlist) return;

        // Re-scan local folder playlist
        if (!playlist.sourceUrl && playlist.localFolderPath) {
          set({ isSyncingPlaylistId: playlistId, isImportingLocal: true });
          try {
            const imported = await importLocalAudio([playlist.localFolderPath]);
            const freshById = new Map(imported.map((t) => [t.id, t]));
            let addedCount = 0;
            set((state) => {
              const mergeLocal = (t: Track): Track => {
                const fresh = freshById.get(t.id);
                if (!fresh) return t;
                return {
                  ...t,
                  audioFormat: fresh.audioFormat ?? t.audioFormat,
                  bitrateKbps: fresh.bitrateKbps ?? t.bitrateKbps,
                  sampleRateHz: fresh.sampleRateHz ?? t.sampleRateHz,
                  bitDepth: fresh.bitDepth ?? t.bitDepth,
                  durationMs: t.durationMs > 0 ? t.durationMs : fresh.durationMs,
                  artworkUrl: t.artworkUrl ?? fresh.artworkUrl,
                };
              };
              const existingLocalIds = new Set(state.localTracks.map((t) => t.id));
              const newLocalTracks = imported.filter((t) => !existingLocalIds.has(t.id));
              return {
                localTracks: [
                  ...newLocalTracks,
                  ...state.localTracks.map(mergeLocal),
                ],
                playlists: state.playlists.map((item) => {
                  if (item.id !== playlistId) return item;
                  const existingIds = new Set(item.tracks.map((t) => t.id));
                  const updatedExisting = item.tracks.map(mergeLocal);
                  const toAdd = imported.filter((t) => !existingIds.has(t.id));
                  addedCount = toAdd.length;
                  const nextTracks = [...updatedExisting, ...toAdd];
                  return {
                    ...item,
                    tracks: nextTracks,
                    trackCount: nextTracks.length,
                    artworkUrl:
                      item.artworkUrl ?? imported.find((t) => t.artworkUrl)?.artworkUrl,
                    updatedAt: Date.now(),
                  };
                }),
                isSyncingPlaylistId: null,
                isImportingLocal: false,
              };
            });
            get().showToast(
              addedCount > 0
                ? `Carpeta sincronizada · ${addedCount} ${addedCount === 1 ? "canción nueva" : "canciones nuevas"}`
                : "Carpeta al día",
              "success",
            );
          } catch (error) {
            set({ isSyncingPlaylistId: null, isImportingLocal: false });
            get().showToast(
              formatErrorMessage(error, "No se pudo sincronizar la carpeta local."),
              "error",
            );
          }
          return;
        }

        if (!playlist.sourceUrl) return;
        set({ isSyncingPlaylistId: playlistId, importProgress: null });
        try {
          const resolved = await resolveSoundCloudUrl(playlist.sourceUrl);
          if (resolved.kind === "playlist") {
            const p = resolved.playlist;
            set((state) => ({
              playlists: state.playlists.map((item) => {
                if (item.id !== playlistId) return item;
                const localExtras = item.tracks.filter((t) => t.isLocal);
                const mergedIncoming = preserveCachedYouTubeIds(
                  p.tracks,
                  item.tracks,
                  state.pinnedYouTubeVersions,
                );
                const mergedTracks = [...mergedIncoming, ...localExtras];
                return {
                  ...item,
                  name: p.title,
                  description: p.description,
                  creator: p.creator,
                  creatorVerified: p.creatorVerified,
                  artworkUrl: p.artworkUrl ?? item.artworkUrl,
                  sourcePlatform: p.sourcePlatform ?? item.sourcePlatform,
                  totalSourceTracks: p.totalSourceTracks ?? p.tracks.length,
                  truncatedAtLimit: p.truncatedAtLimit ?? false,
                  tracks: mergedTracks,
                  trackCount: mergedTracks.length,
                  updatedAt: Date.now(),
                };
              }),
              isSyncingPlaylistId: null,
              importProgress: null,
            }));
            get().showToast(
              `Sincronizada: ${p.tracks.length} canciones`,
              "success",
            );
          } else {
            set({ isSyncingPlaylistId: null, importProgress: null });
          }
        } catch (error) {
          set({ isSyncingPlaylistId: null, importProgress: null });
          get().showToast(
            formatErrorMessage(error, "No se pudo sincronizar la playlist."),
            "error",
          );
        }
      },

      createCustomPlaylist: async ({
        name,
        description,
        artworkUrl,
        localPaths,
        localFolderPath,
      }) => {
        const trimmed = name.trim();
        if (!trimmed) return false;
        const cleanDesc = description?.trim() || null;

        let tracks: Track[] = [];
        if (localPaths && localPaths.length > 0) {
          set({ isImportingLocal: true });
          try {
            tracks = await importLocalAudio(localPaths);
          } catch (error) {
            set({ isImportingLocal: false });
            get().showToast(
              formatErrorMessage(error, "No se pudieron importar los archivos de audio."),
              "error",
            );
            return false;
          }
        }

        const resolvedArtwork =
          artworkUrl ?? tracks.find((t) => t.artworkUrl)?.artworkUrl ?? null;

        const playlist: Playlist = {
          id: `local-${Date.now()}`,
          name: trimmed,
          description: cleanDesc,
          creator: localFolderPath ? "Carpeta local" : "Local",
          artworkUrl: resolvedArtwork,
          sourcePlatform: "local",
          localFolderPath: localFolderPath ?? null,
          isImported: false,
          tracks,
          trackCount: tracks.length,
          updatedAt: Date.now(),
        };

        set((state) => {
          const existingLocalIds = new Set(state.localTracks.map((t) => t.id));
          const newLocalTracks = tracks.filter((t) => !existingLocalIds.has(t.id));
          return {
            localTracks:
              newLocalTracks.length > 0
                ? [...newLocalTracks, ...state.localTracks]
                : state.localTracks,
            playlists: [playlist, ...state.playlists],
            isImportingLocal: false,
            isCreateModalOpen: false,
            activeView: "playlist",
            selectedPlaylistId: playlist.id,
          };
        });

        get().showToast(
          tracks.length > 0
            ? `Playlist "${trimmed}" creada (${tracks.length} ${tracks.length === 1 ? "canción" : "canciones"})`
            : `Playlist "${trimmed}" creada`,
          "success",
        );
        return true;
      },

      deletePlaylist: (playlistId) => {
        const target = get().playlists.find((p) => p.id === playlistId);
        set((state) => {
          const nextDeleted = { ...state.deletedPlaylists };
          if (target && !target.isRemotePreview && target.sourcePlatform !== "local") {
            const now = Date.now();
            nextDeleted[normalizePlaylistSyncKey(target)] = now;
            nextDeleted[`id:${target.id}`] = now;
          }
          return {
            playlists: state.playlists.filter((p) => p.id !== playlistId),
            deletedPlaylists: nextDeleted,
            activeView:
              state.selectedPlaylistId === playlistId ? "library" : state.activeView,
            selectedPlaylistId:
              state.selectedPlaylistId === playlistId ? null : state.selectedPlaylistId,
          };
        });
        get().showToast("Playlist eliminada", "info");
      },

      addTrackToPlaylist: (playlistId, track) => {
        const pl = get().playlists.find((p) => p.id === playlistId);
        if (!pl) return;
        if (pl.tracks.some((t) => t.id === track.id)) {
          get().showToast(`Ya está en "${pl.name}"`, "info");
          return;
        }
        set((state) => ({
          playlists: state.playlists.map((p) => {
            if (p.id !== playlistId) return p;
            const nextTracks = [...p.tracks, track];
            return {
              ...p,
              tracks: nextTracks,
              trackCount: nextTracks.length,
              artworkUrl: p.artworkUrl ?? track.artworkUrl,
              updatedAt: Date.now(),
            };
          }),
        }));
        get().showToast(`Añadida a "${pl.name}"`, "success");
      },

      removeTrackFromPlaylist: (playlistId, trackId) => {
        set((state) => ({
          playlists: state.playlists.map((p) => {
            if (p.id !== playlistId) return p;
            const nextTracks = p.tracks.filter((t) => t.id !== trackId);
            return {
              ...p,
              tracks: nextTracks,
              trackCount: nextTracks.length,
              updatedAt: Date.now(),
            };
          }),
        }));
      },

      reorderPlaylistTracks: (playlistId, fromIndex, toIndex) => {
        set((state) => ({
          playlists: state.playlists.map((p) => {
            if (p.id !== playlistId) return p;
            const nextTracks = moveItem(p.tracks, fromIndex, toIndex);
            if (nextTracks === p.tracks) return p;
            return {
              ...p,
              tracks: nextTracks,
              updatedAt: Date.now(),
            };
          }),
        }));
      },

      toggleLikeTrack: (track) => {
        const exists = get().likedTracks.some((t) => t.id === track.id);
        set((state) => {
          const nextDeletedLikes = { ...state.deletedLikes };
          if (!track.isLocal) {
            if (exists) {
              nextDeletedLikes[track.id] = Date.now();
            } else {
              delete nextDeletedLikes[track.id];
            }
          }
          return {
            likedTracks: exists
              ? state.likedTracks.filter((t) => t.id !== track.id)
              : [track, ...state.likedTracks],
            deletedLikes: nextDeletedLikes,
          };
        });
        const lang = resolveLanguage(get().settings.language);
        get().showToast(
          translate(lang, exists ? "toast.likedRemoved" : "toast.likedAdded"),
          "info",
        );
      },

      playTrack: (track, queue, options) => {
        get().initAudioEngine();
        const stateSnapshot = get();
        const pinnedMap = stateSnapshot.pinnedYouTubeVersions;
        const resolvedTrack = applyPinnedToTrack(track, pinnedMap);
        const suppliedQueue = Boolean(queue && queue.length > 0);
        const nextQueueRaw = suppliedQueue ? queue! : stateSnapshot.queue;
        const nextQueue = nextQueueRaw.map((t) => applyPinnedToTrack(t, pinnedMap));
        const foundIndex = nextQueue.findIndex((t) => t.id === resolvedTrack.id);

        let finalQueue: Track[];
        let finalIndex: number;
        let nextManualCount = stateSnapshot.manualQueueCount;
        let nextCurrentIsManual = stateSnapshot.currentTrackIsManual;
        let nextUnshuffledQueue = stateSnapshot.unshuffledQueue;

        if (suppliedQueue && !options?.preserveOrder && stateSnapshot.isShuffled) {
          const rest =
            foundIndex >= 0
              ? nextQueue.filter((_, idx) => idx !== foundIndex)
              : nextQueue;
          finalQueue = [resolvedTrack, ...shuffleArray(rest)];
          finalIndex = 0;
          nextManualCount = 0;
          nextCurrentIsManual = false;
          nextUnshuffledQueue =
            foundIndex >= 0 ? nextQueue : [resolvedTrack, ...nextQueue];
        } else {
          finalQueue =
            foundIndex >= 0 ? nextQueue : [resolvedTrack, ...nextQueue];
          finalIndex = foundIndex >= 0 ? foundIndex : 0;

          if (suppliedQueue) {
            if (!options?.preserveOrder) {
              nextManualCount = 0;
              nextCurrentIsManual = false;
              nextUnshuffledQueue = null;
            }
          } else if (foundIndex < 0) {
            // Single track outside current queue inserted at index 0
            if (stateSnapshot.queueIndex >= 0) {
              nextManualCount = 0;
              nextCurrentIsManual = false;
            }
          } else {
            const manualStart =
              stateSnapshot.queueIndex >= 0 ? stateSnapshot.queueIndex + 1 : 0;
            const manualEnd = manualStart + stateSnapshot.manualQueueCount;
            if (foundIndex >= manualStart && foundIndex < manualEnd) {
              nextManualCount = manualEnd - foundIndex - 1;
              nextCurrentIsManual = true;
            } else if (foundIndex !== stateSnapshot.queueIndex) {
              nextManualCount = 0;
              nextCurrentIsManual = false;
            }
          }
        }

        set((state) => ({
          currentTrack: resolvedTrack,
          queue: finalQueue,
          queueIndex: finalIndex,
          manualQueueCount: nextManualCount,
          currentTrackIsManual: nextCurrentIsManual,
          unshuffledQueue: nextUnshuffledQueue,
          playbackBackStack:
            state.currentTrack && state.currentTrack.id !== resolvedTrack.id
              ? pushBackStack(state.playbackBackStack, {
                  track: state.currentTrack,
                  queueIndex: state.queueIndex,
                  wasManual: state.currentTrackIsManual,
                })
              : state.playbackBackStack,
          history: pushHistory(state.history, resolvedTrack),
          isPlaying: true,
          audioStatus: "loading",
          progress: 0,
          elapsedMs: 0,
          durationMs: resolvedTrack.durationMs,
        }));

        void audioEngine.loadAndPlay(resolvedTrack);

        // Pre-resolve the next Spotify/YouTube track audio stream in the background
        prefetchUpcomingTrack(
          finalQueue,
          finalIndex,
          get().settings.audioQuality,
          (id, videoId) => get().cacheTrackYouTubeId(id, videoId),
        );
      },

      playPlaylist: (playlist, startIndex, shuffle = false) => {
        if (playlist.tracks.length === 0) return;
        const pinnedMap = get().pinnedYouTubeVersions;
        const originalTracks = playlist.tracks.map((t) =>
          applyPinnedToTrack(t, pinnedMap),
        );
        let nextQueue: Track[];
        let chosen: Track;

        if (shuffle && (startIndex === undefined || startIndex < 0)) {
          // Aleatoriza toda la playlist incluyendo la primera canción
          nextQueue = shuffleArray(originalTracks);
          chosen = nextQueue[0];
        } else {
          const clampedStart = Math.max(
            0,
            Math.min(originalTracks.length - 1, startIndex ?? 0),
          );
          chosen = originalTracks[clampedStart];
          nextQueue = shuffle
            ? [
                chosen,
                ...shuffleArray(
                  originalTracks.filter((_, idx) => idx !== clampedStart),
                ),
              ]
            : originalTracks;
        }
        set({
          isShuffled: shuffle,
          manualQueueCount: 0,
          currentTrackIsManual: false,
          unshuffledQueue: shuffle ? originalTracks : null,
        });
        get().playTrack(chosen, nextQueue, { preserveOrder: true });
      },

      togglePlay: () => {
        const state = get();
        if (!state.currentTrack) return;
        get().initAudioEngine();
        if (state.isPlaying) {
          audioEngine.pause();
          set({ isPlaying: false, audioStatus: "paused" });
        } else if (state.audioStatus === "idle" || state.audioStatus === "error") {
          void audioEngine.loadAndPlay(state.currentTrack);
        } else {
          void audioEngine.play();
          set({ isPlaying: true, audioStatus: "playing" });
        }
      },

      playNext: (autoEnded = false, crossfadeSec) => {
        const {
          queue,
          queueIndex,
          repeatMode,
          isShuffled,
          currentTrack,
          manualQueueCount,
          currentTrackIsManual,
          pinnedYouTubeVersions,
        } = get();
        if (queue.length === 0) return;

        if (autoEnded && get().sleepTimer.mode === "end_of_track") {
          const lang = resolveLanguage(get().settings.language);
          set({
            isPlaying: false,
            audioStatus: "paused",
            sleepTimer: { mode: "off", endsAtMs: null, remainingSec: 0 },
          });
          get().showToast(translate(lang, "toast.sleepTimerDone"), "info");
          return;
        }

        if (autoEnded && repeatMode === "one" && currentTrack) {
          get().seekTo(0);
          void audioEngine.play();
          return;
        }

        let nextQueue = queue;
        let nextIndex = queueIndex + 1;
        let nextManualCount = manualQueueCount;
        let nextCurrentIsManual = false;
        let wrappedShuffled = false;

        if (nextIndex >= queue.length) {
          if (repeatMode === "all" || !autoEnded) {
            if (isShuffled && queue.length > 1) {
              const reshuffled = shuffleArray(queue);
              if (currentTrack && reshuffled[0]?.id === currentTrack.id) {
                const swapIdx =
                  1 + Math.floor(Math.random() * (reshuffled.length - 1));
                [reshuffled[0], reshuffled[swapIdx]] = [
                  reshuffled[swapIdx],
                  reshuffled[0],
                ];
              }
              nextQueue = reshuffled;
              wrappedShuffled = true;
            }
            nextIndex = 0;
            nextManualCount = 0;
          } else {
            set({ isPlaying: false, audioStatus: "paused", progress: 0, elapsedMs: 0 });
            return;
          }
        } else if (nextManualCount > 0) {
          nextManualCount -= 1;
          nextCurrentIsManual = true;
        }

        const nextTrack = applyPinnedToTrack(
          nextQueue[nextIndex],
          pinnedYouTubeVersions,
        );
        set((state) => ({
          currentTrack: nextTrack,
          queue: wrappedShuffled ? nextQueue : state.queue,
          queueIndex: nextIndex,
          manualQueueCount: nextManualCount,
          currentTrackIsManual: nextCurrentIsManual,
          playbackBackStack: currentTrack
            ? pushBackStack(state.playbackBackStack, {
                track: currentTrack,
                queueIndex,
                wasManual: currentTrackIsManual,
              })
            : state.playbackBackStack,
          history: pushHistory(state.history, nextTrack),
          isPlaying: true,
          audioStatus: "loading",
          progress: 0,
          elapsedMs: 0,
          durationMs: nextTrack.durationMs,
        }));
        if (crossfadeSec && crossfadeSec > 0) {
          void audioEngine.crossfadeTo(nextTrack, crossfadeSec);
        } else {
          void audioEngine.loadAndPlay(nextTrack);
        }

        prefetchUpcomingTrack(
          nextQueue,
          nextIndex,
          get().settings.audioQuality,
          (id, videoId) => get().cacheTrackYouTubeId(id, videoId),
        );
      },

      playPrevious: () => {
        const {
          queue,
          queueIndex,
          elapsedMs,
          playbackBackStack,
          manualQueueCount,
          currentTrackIsManual,
          pinnedYouTubeVersions,
        } = get();
        if (queue.length === 0 && playbackBackStack.length === 0) return;

        if (elapsedMs > 4000) {
          get().seekTo(0);
          return;
        }

        if (playbackBackStack.length > 0) {
          const prevEntry = playbackBackStack[playbackBackStack.length - 1];
          const nextBackStack = playbackBackStack.slice(0, -1);
          const prevTrack = applyPinnedToTrack(
            prevEntry.track,
            pinnedYouTubeVersions,
          );
          let prevIndex = queueIndex;
          if (
            prevEntry.queueIndex >= 0 &&
            prevEntry.queueIndex < queue.length &&
            queue[prevEntry.queueIndex]?.id === prevTrack.id
          ) {
            prevIndex = prevEntry.queueIndex;
          } else {
            const foundIdx = queue.findIndex((t) => t.id === prevTrack.id);
            if (foundIdx >= 0) prevIndex = foundIdx;
          }
          const nextManualCount =
            currentTrackIsManual && prevIndex === queueIndex - 1
              ? Math.min(
                  Math.max(0, queue.length - (prevIndex + 1)),
                  manualQueueCount + 1,
                )
              : manualQueueCount;

          set((state) => ({
            currentTrack: prevTrack,
            queueIndex: prevIndex,
            manualQueueCount: nextManualCount,
            currentTrackIsManual: Boolean(prevEntry.wasManual),
            playbackBackStack: nextBackStack,
            history: pushHistory(state.history, prevTrack),
            isPlaying: true,
            audioStatus: "loading",
            progress: 0,
            elapsedMs: 0,
            durationMs: prevTrack.durationMs,
          }));
          void audioEngine.loadAndPlay(prevTrack);
          prefetchUpcomingTrack(
            queue,
            prevIndex,
            get().settings.audioQuality,
            (id, videoId) => get().cacheTrackYouTubeId(id, videoId),
          );
          return;
        }

        if (queue.length === 0) return;
        // Respaldo determinista cuando aún no hay historial de navegación (nunca aleatorio)
        const prevIndex = queueIndex <= 0 ? queue.length - 1 : queueIndex - 1;
        const prevTrack = applyPinnedToTrack(
          queue[prevIndex],
          pinnedYouTubeVersions,
        );
        set((state) => ({
          currentTrack: prevTrack,
          queueIndex: prevIndex,
          currentTrackIsManual: false,
          history: pushHistory(state.history, prevTrack),
          isPlaying: true,
          audioStatus: "loading",
          progress: 0,
          elapsedMs: 0,
          durationMs: prevTrack.durationMs,
        }));
        void audioEngine.loadAndPlay(prevTrack);
      },

      jumpToQueueIndex: (index) => {
        const {
          queue,
          queueIndex,
          currentTrack,
          manualQueueCount,
          currentTrackIsManual,
          pinnedYouTubeVersions,
        } = get();
        const rawTrack = queue[index];
        if (!rawTrack) return;
        const track = applyPinnedToTrack(rawTrack, pinnedYouTubeVersions);
        const manualStart = queueIndex >= 0 ? queueIndex + 1 : 0;
        const manualEnd = manualStart + manualQueueCount;
        let nextManualCount = manualQueueCount;
        let nextCurrentIsManual = currentTrackIsManual;
        if (index >= manualStart && index < manualEnd) {
          nextManualCount = manualEnd - index - 1;
          nextCurrentIsManual = true;
        } else if (index !== queueIndex) {
          nextManualCount = 0;
          nextCurrentIsManual = false;
        }

        get().initAudioEngine();
        set((state) => ({
          currentTrack: track,
          queueIndex: index,
          manualQueueCount: nextManualCount,
          currentTrackIsManual: nextCurrentIsManual,
          playbackBackStack:
            currentTrack && index !== queueIndex
              ? pushBackStack(state.playbackBackStack, {
                  track: currentTrack,
                  queueIndex,
                  wasManual: currentTrackIsManual,
                })
              : state.playbackBackStack,
          history: pushHistory(state.history, track),
          isPlaying: true,
          audioStatus: "loading",
          progress: 0,
          elapsedMs: 0,
          durationMs: track.durationMs,
        }));
        void audioEngine.loadAndPlay(track);

        // Pre-resolve the next Spotify/YouTube track audio stream in the background
        prefetchUpcomingTrack(
          queue,
          index,
          get().settings.audioQuality,
          (id, videoId) => get().cacheTrackYouTubeId(id, videoId),
        );
      },

      addToQueue: (track) => {
        const pinnedTrack = applyPinnedToTrack(
          track,
          get().pinnedYouTubeVersions,
        );
        let shouldPrefetch = false;
        set((state) => {
          const manualStart =
            state.queueIndex >= 0 ? state.queueIndex + 1 : 0;
          const insertAt = Math.max(
            0,
            Math.min(state.queue.length, manualStart + state.manualQueueCount),
          );
          if (state.manualQueueCount === 0) {
            shouldPrefetch = true;
          }
          const nextQueue = [
            ...state.queue.slice(0, insertAt),
            pinnedTrack,
            ...state.queue.slice(insertAt),
          ];
          return {
            queue: nextQueue,
            manualQueueCount: state.manualQueueCount + 1,
          };
        });
        if (shouldPrefetch) {
          const s = get();
          prefetchUpcomingTrack(
            s.queue,
            s.queueIndex,
            s.settings.audioQuality,
            (id, videoId) => get().cacheTrackYouTubeId(id, videoId),
          );
        }
        const lang = resolveLanguage(get().settings.language);
        get().showToast(
          translate(lang, "toast.addedToQueue", { title: track.title }),
          "info",
        );
      },

      playNextInQueue: (track) => {
        const pinnedTrack = applyPinnedToTrack(
          track,
          get().pinnedYouTubeVersions,
        );
        set((state) => {
          const insertAt = Math.max(
            0,
            Math.min(
              state.queue.length,
              state.queueIndex >= 0 ? state.queueIndex + 1 : 0,
            ),
          );
          const nextQueue = [
            ...state.queue.slice(0, insertAt),
            pinnedTrack,
            ...state.queue.slice(insertAt),
          ];
          return {
            queue: nextQueue,
            manualQueueCount: state.manualQueueCount + 1,
          };
        });
        const s = get();
        prefetchUpcomingTrack(
          s.queue,
          s.queueIndex,
          s.settings.audioQuality,
          (id, videoId) => get().cacheTrackYouTubeId(id, videoId),
        );
        const lang = resolveLanguage(s.settings.language);
        get().showToast(
          translate(lang, "toast.playingNext", { title: track.title }),
          "info",
        );
      },

      clearQueue: () => {
        const lang = resolveLanguage(get().settings.language);
        set((state) => {
          if (state.currentTrack) {
            return {
              queue: [state.currentTrack],
              queueIndex: 0,
              manualQueueCount: 0,
              currentTrackIsManual: false,
              unshuffledQueue: null,
            };
          }
          return {
            queue: [],
            queueIndex: -1,
            manualQueueCount: 0,
            currentTrackIsManual: false,
            unshuffledQueue: null,
          };
        });
        get().showToast(translate(lang, "toast.queueCleared"), "info");
      },

      removeFromQueue: (index) => {
        set((state) => {
          const removed = state.queue[index];
          if (!removed) return state;
          const manualStart =
            state.queueIndex >= 0 ? state.queueIndex + 1 : 0;
          const manualEnd = manualStart + state.manualQueueCount;
          const isManual = index >= manualStart && index < manualEnd;

          const nextQueue = state.queue.filter((_, i) => i !== index);
          let nextIndex = state.queueIndex;
          if (index < state.queueIndex) {
            nextIndex -= 1;
          } else if (index === state.queueIndex) {
            nextIndex = Math.min(nextIndex, nextQueue.length - 1);
          }

          const nextManualStart = nextIndex >= 0 ? nextIndex + 1 : 0;
          const maxManual = Math.max(0, nextQueue.length - nextManualStart);
          const nextManualCount = Math.min(
            maxManual,
            isManual
              ? Math.max(0, state.manualQueueCount - 1)
              : state.manualQueueCount,
          );

          let nextUnshuffledQueue = state.unshuffledQueue;
          if (!isManual && state.unshuffledQueue) {
            const ri = state.unshuffledQueue.findIndex(
              (t) => t.id === removed.id,
            );
            if (ri >= 0) {
              nextUnshuffledQueue = state.unshuffledQueue.filter(
                (_, i) => i !== ri,
              );
            }
          }

          return {
            queue: nextQueue,
            queueIndex: nextIndex,
            manualQueueCount: nextManualCount,
            unshuffledQueue: nextUnshuffledQueue,
          };
        });
      },

      reorderQueue: (fromIndex, toIndex) => {
        set((state) => {
          const nextQueue = moveItem(state.queue, fromIndex, toIndex);
          if (nextQueue === state.queue) return state;

          const manualStart =
            state.queueIndex >= 0 ? state.queueIndex + 1 : 0;
          const manualEnd = manualStart + state.manualQueueCount;
          const fromInManual =
            fromIndex >= manualStart && fromIndex < manualEnd;
          const toInManual = toIndex >= manualStart && toIndex < manualEnd;

          let nextQueueIndex = state.queueIndex;
          if (state.queueIndex === fromIndex) {
            nextQueueIndex = toIndex;
          } else if (fromIndex < state.queueIndex && toIndex >= state.queueIndex) {
            nextQueueIndex -= 1;
          } else if (fromIndex > state.queueIndex && toIndex <= state.queueIndex) {
            nextQueueIndex += 1;
          }

          let nextManualCount = state.manualQueueCount;
          if (fromInManual && !toInManual) {
            nextManualCount = Math.max(0, nextManualCount - 1);
          } else if (!fromInManual && toInManual) {
            nextManualCount += 1;
          }
          const nextManualStart = nextQueueIndex >= 0 ? nextQueueIndex + 1 : 0;
          const maxManual = Math.max(0, nextQueue.length - nextManualStart);
          nextManualCount = Math.min(maxManual, nextManualCount);

          return {
            queue: nextQueue,
            queueIndex: nextQueueIndex,
            manualQueueCount: nextManualCount,
          };
        });
      },

      seekTo: (ratio) => {
        const clamped = Math.max(0, Math.min(1, ratio));
        audioEngine.seekToRatio(clamped);
        set((state) => ({
          progress: clamped,
          elapsedMs: state.durationMs * clamped,
        }));
        const s = get();
        if (s.syncServerInfo?.running && s.currentTrack) {
          void updateSyncPlayback(
            buildPlaybackSnapshot({
              currentTrack: s.currentTrack,
              queue: s.queue,
              queueIndex: s.queueIndex,
              positionMs: Math.round(s.durationMs * clamped),
              durationMs: s.durationMs,
              isPlaying: s.isPlaying,
              repeatMode: s.repeatMode,
              isShuffled: s.isShuffled,
              volume: s.volume,
            }),
          ).catch(() => {});
        }
      },

      setVolume: (volume) => {
        const clamped = Math.max(0, Math.min(1, volume));
        audioEngine.setVolume(clamped);
        set((state) => ({
          volume: clamped,
          lastNonZeroVolume:
            clamped > 0.005 ? clamped : state.lastNonZeroVolume || 0.72,
        }));
      },

      toggleMute: () => {
        const { volume, lastNonZeroVolume } = get();
        if (volume > 0) {
          audioEngine.setVolume(0);
          set({ volume: 0, lastNonZeroVolume: volume });
        } else {
          const restored = lastNonZeroVolume > 0.005 ? lastNonZeroVolume : 0.72;
          audioEngine.setVolume(restored);
          set({ volume: restored });
        }
      },

      cycleRepeat: () =>
        set((state) => ({ repeatMode: REPEAT_CYCLE[state.repeatMode] })),

      toggleShuffle: () => {
        let shouldPrefetch = false;
        set((state) => {
          if (!state.isShuffled) {
            // Activar aleatorio: preserva intacta la cola manual y mezcla solo lo que sigue
            if (state.queue.length <= 1) {
              return { isShuffled: true };
            }
            const activeIdx = state.queueIndex;
            const manualStart = activeIdx >= 0 ? activeIdx + 1 : 0;
            const manualEnd = Math.min(
              state.queue.length,
              manualStart + state.manualQueueCount,
            );
            const prefix = activeIdx >= 0 ? state.queue.slice(0, activeIdx + 1) : [];
            const manualSlice = state.queue.slice(manualStart, manualEnd);
            const tail = state.queue.slice(manualEnd);
            if (manualSlice.length === 0 && tail.length > 0) {
              shouldPrefetch = true;
            }
            return {
              isShuffled: true,
              queue: [...prefix, ...manualSlice, ...shuffleArray(tail)],
              unshuffledQueue: [...prefix, ...tail],
            };
          }

          // Desactivar aleatorio: restaura el orden original conservando la cola manual
          if (!state.unshuffledQueue || state.unshuffledQueue.length === 0) {
            return { isShuffled: false, unshuffledQueue: null };
          }
          const manualStart = state.queueIndex >= 0 ? state.queueIndex + 1 : 0;
          const manualEnd = Math.min(
            state.queue.length,
            manualStart + state.manualQueueCount,
          );
          const manualSlice = state.queue.slice(manualStart, manualEnd);
          let nextQueue: Track[];
          let nextIndex = state.queueIndex;

          if (state.currentTrack && !state.currentTrackIsManual) {
            const origIdx = state.unshuffledQueue.findIndex(
              (t) => t.id === state.currentTrack!.id,
            );
            if (origIdx >= 0) {
              nextQueue = [
                ...state.unshuffledQueue.slice(0, origIdx + 1),
                ...manualSlice,
                ...state.unshuffledQueue.slice(origIdx + 1),
              ];
              nextIndex = origIdx;
            } else {
              nextQueue = [
                state.currentTrack,
                ...manualSlice,
                ...state.unshuffledQueue,
              ];
              nextIndex = 0;
            }
          } else if (state.currentTrack) {
            nextQueue = [
              state.currentTrack,
              ...manualSlice,
              ...state.unshuffledQueue,
            ];
            nextIndex = 0;
          } else {
            nextQueue = [...manualSlice, ...state.unshuffledQueue];
            nextIndex = -1;
          }

          if (manualSlice.length === 0) {
            shouldPrefetch = true;
          }
          return {
            isShuffled: false,
            queue: nextQueue,
            queueIndex: nextIndex,
            manualQueueCount: manualSlice.length,
            unshuffledQueue: null,
          };
        });
        if (shouldPrefetch) {
          const s = get();
          prefetchUpcomingTrack(
            s.queue,
            s.queueIndex,
            s.settings.audioQuality,
            (id, videoId) => get().cacheTrackYouTubeId(id, videoId),
          );
        }
      },
    }),
    {
      name: "bodo-storage-v1",
      storage: smartPersistStorage,
      partialize: (state): PersistedPlayerState => ({
        playlists: state.playlists,
        localTracks: state.localTracks,
        likedTracks: state.likedTracks,
        history: state.history,
        volume: state.volume,
        repeatMode: state.repeatMode,
        isShuffled: state.isShuffled,
        isQueueOpen: state.isQueueOpen,
        settings: state.settings,
        matchEngineVersion: state.matchEngineVersion,
        pinnedYouTubeVersions: state.pinnedYouTubeVersions,
        pinnedLyrics: state.pinnedLyrics,
        lyricOffsets: state.lyricOffsets,
        syncConfig: state.syncConfig,
        pairedDevices: state.pairedDevices,
        deletedPlaylists: state.deletedPlaylists,
        deletedLikes: state.deletedLikes,
        dismissedUpdateVersion: state.dismissedUpdateVersion,
        mcpConfig: state.mcpConfig,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<PlayerState>;
        const pinnedMap = persisted.pinnedYouTubeVersions ?? {};
        const needsMatchReset = (persisted.matchEngineVersion ?? 1) < 3;
        const hydrateYt = (t: Track): Track => {
          const pinned = pinnedMap[t.id];
          if (pinned?.videoId) {
            return {
              ...t,
              youtubeVideoId: pinned.videoId,
              youtubeVideoPinned: true,
            };
          }
          if (
            needsMatchReset &&
            t.sourcePlatform === "spotify" &&
            !t.youtubeVideoPinned &&
            t.youtubeVideoId
          ) {
            return { ...t, youtubeVideoId: null };
          }
          return t;
        };

        const rawTheme = (persisted.settings as { appTheme?: string } | undefined)
          ?.appTheme;
        const migratedTheme: AppThemeId =
          rawTheme === "spotify"
            ? "greenify"
            : rawTheme && rawTheme in APP_THEME_PRESETS
              ? (rawTheme as AppThemeId)
              : DEFAULT_SETTINGS.appTheme;

        const persistedAppearanceTs =
          typeof persisted.settings?.appearanceUpdatedAt === "number" &&
          Number.isFinite(persisted.settings.appearanceUpdatedAt)
            ? persisted.settings.appearanceUpdatedAt
            : 0;
        const liveAppearanceTs =
          typeof currentState.settings?.appearanceUpdatedAt === "number" &&
          Number.isFinite(currentState.settings.appearanceUpdatedAt)
            ? currentState.settings.appearanceUpdatedAt
            : 0;
        const keepLiveAppearance =
          liveAppearanceTs > 0 && liveAppearanceTs > persistedAppearanceTs;

        const isOldGlassDefaults =
          persistedAppearanceTs === 0 &&
          persisted.settings?.glassBlur === 14 &&
          persisted.settings?.glassRefraction === 55 &&
          persisted.settings?.glassDispersion === 35 &&
          persisted.settings?.glassGlare === 70;

        return {
          ...currentState,
          ...persisted,
          syncConfig: {
            ...createDefaultSyncConfig(),
            ...(persisted.syncConfig ?? {}),
          },
          pairedDevices: Array.isArray(persisted.pairedDevices)
            ? persisted.pairedDevices
            : [],
          deletedPlaylists:
            persisted.deletedPlaylists && typeof persisted.deletedPlaylists === "object"
              ? persisted.deletedPlaylists
              : {},
          deletedLikes:
            persisted.deletedLikes && typeof persisted.deletedLikes === "object"
              ? persisted.deletedLikes
              : {},
          pinnedLyrics:
            persisted.pinnedLyrics && typeof persisted.pinnedLyrics === "object"
              ? persisted.pinnedLyrics
              : {},
          lyricOffsets:
            persisted.lyricOffsets && typeof persisted.lyricOffsets === "object"
              ? persisted.lyricOffsets
              : {},
          dismissedUpdateVersion:
            typeof persisted.dismissedUpdateVersion === "string"
              ? persisted.dismissedUpdateVersion
              : null,
          mcpConfig: {
            autoStart: Boolean(persisted.mcpConfig?.autoStart),
            port:
              typeof persisted.mcpConfig?.port === "number" &&
              persisted.mcpConfig.port >= 1024 &&
              persisted.mcpConfig.port <= 65535
                ? persisted.mcpConfig.port
                : 47825,
            requireAuth:
              typeof persisted.mcpConfig?.requireAuth === "boolean"
                ? persisted.mcpConfig.requireAuth
                : true,
            token:
              typeof persisted.mcpConfig?.token === "string"
                ? persisted.mcpConfig.token
                : "",
          },
          pinnedYouTubeVersions: pinnedMap,
          playlists: (persisted.playlists ?? currentState.playlists).map((p) => ({
            ...p,
            tracks: p.tracks.map(hydrateYt),
          })),
          likedTracks: (persisted.likedTracks ?? currentState.likedTracks).map(
            hydrateYt,
          ),
          history: (persisted.history ?? currentState.history).map(hydrateYt),
          localTracks: persisted.localTracks ?? [],
          matchEngineVersion: 3,
          settings: keepLiveAppearance
            ? {
                ...DEFAULT_SETTINGS,
                ...(persisted.settings ?? {}),
                appTheme: currentState.settings.appTheme,
                accentColor: currentState.settings.accentColor,
                dynamicAccent: currentState.settings.dynamicAccent,
                customBgColor: currentState.settings.customBgColor,
                customSurfaceColor: currentState.settings.customSurfaceColor,
                density: currentState.settings.density,
                motion: currentState.settings.motion,
                ambientGlow: currentState.settings.ambientGlow,
                showHeroBanner: currentState.settings.showHeroBanner,
                glassBlur: currentState.settings.glassBlur,
                glassRefraction: currentState.settings.glassRefraction,
                glassDispersion: currentState.settings.glassDispersion,
                glassGlare: currentState.settings.glassGlare,
                appearanceUpdatedAt: liveAppearanceTs,
              }
            : {
                ...DEFAULT_SETTINGS,
                ...(persisted.settings ?? {}),
                appTheme: migratedTheme,
                accentColor:
                  typeof persisted.settings?.accentColor === "string" &&
                  persisted.settings.accentColor.trim()
                    ? persisted.settings.accentColor
                    : DEFAULT_SETTINGS.accentColor,
                dynamicAccent: persisted.settings?.dynamicAccent ?? false,
                customBgColor: persisted.settings?.customBgColor ?? null,
                customSurfaceColor: persisted.settings?.customSurfaceColor ?? null,
                glassBlur: isOldGlassDefaults
                  ? DEFAULT_SETTINGS.glassBlur
                  : typeof persisted.settings?.glassBlur === "number" &&
                      Number.isFinite(persisted.settings.glassBlur)
                    ? persisted.settings.glassBlur
                    : DEFAULT_SETTINGS.glassBlur,
                glassRefraction: isOldGlassDefaults
                  ? DEFAULT_SETTINGS.glassRefraction
                  : typeof persisted.settings?.glassRefraction === "number" &&
                      Number.isFinite(persisted.settings.glassRefraction)
                    ? persisted.settings.glassRefraction
                    : DEFAULT_SETTINGS.glassRefraction,
                glassDispersion: isOldGlassDefaults
                  ? DEFAULT_SETTINGS.glassDispersion
                  : typeof persisted.settings?.glassDispersion === "number" &&
                      Number.isFinite(persisted.settings.glassDispersion)
                    ? persisted.settings.glassDispersion
                    : DEFAULT_SETTINGS.glassDispersion,
                glassGlare: isOldGlassDefaults
                  ? DEFAULT_SETTINGS.glassGlare
                  : typeof persisted.settings?.glassGlare === "number" &&
                      Number.isFinite(persisted.settings.glassGlare)
                    ? persisted.settings.glassGlare
                    : DEFAULT_SETTINGS.glassGlare,
                appearanceUpdatedAt: persistedAppearanceTs,
              },
        };
      },
    },
  ),
);

function buildMcpSnapshot(state: PlayerState) {
  return {
    playback: {
      track: state.currentTrack
        ? {
            id: state.currentTrack.id,
            title: state.currentTrack.title,
            artist: state.currentTrack.artist,
            durationMs: state.currentTrack.durationMs,
            sourcePlatform: state.currentTrack.sourcePlatform ?? "soundcloud",
            isLocal: Boolean(state.currentTrack.isLocal),
          }
        : null,
      isPlaying: state.isPlaying,
      audioStatus: state.audioStatus,
      positionMs:
        Math.round(audioEngine.getCurrentTimeSec() * 1000) || state.elapsedMs,
      durationMs: state.durationMs,
      volumePercent: Math.round(state.volume * 100),
      shuffle: state.isShuffled,
      repeat: state.repeatMode,
    },
    settings: {
      theme: state.settings.appTheme,
      accentColor: state.settings.accentColor,
      dynamicAccent: state.settings.dynamicAccent,
      language: state.settings.language,
      audioQuality: state.settings.audioQuality,
    },
    likesCount: state.likedTracks.length,
    playlists: state.playlists.map((p) => ({
      id: p.id,
      name: p.name,
      sourcePlatform: p.sourcePlatform ?? "local",
      trackCount: p.tracks.length,
    })),
    queue: state.queue.slice(0, 50).map((t, idx) => ({
      index: idx,
      id: t.id,
      title: t.title,
      artist: t.artist,
      durationMs: t.durationMs,
      active: idx === state.queueIndex,
    })),
    lyrics: state.lyrics
      ? {
          synced: state.lyrics.synced,
          source: state.lyrics.source,
          lines: state.lyrics.lines
            .map((l) => l.text)
            .filter(Boolean)
            .join("\n"),
        }
      : null,
  };
}

async function handleIncomingMcpCommand(event: McpCommandEvent): Promise<void> {
  const { requestId, tool, args } = event;
  const store = usePlayerStore.getState();

  try {
    switch (tool) {
      case "bodo_play_pause": {
        const action = String(args?.action ?? "toggle");
        if (action === "play" && !store.isPlaying) {
          store.togglePlay();
        } else if (action === "pause" && store.isPlaying) {
          store.togglePlay();
        } else if (action === "toggle") {
          store.togglePlay();
        }
        await mcpCommandResult(
          requestId,
          true,
          `Playback action '${action}' executed.`,
          buildMcpSnapshot(usePlayerStore.getState()).playback,
        );
        return;
      }
      case "bodo_next": {
        store.playNext(false);
        await mcpCommandResult(requestId, true, "Skipped to next track.");
        return;
      }
      case "bodo_previous": {
        store.playPrevious();
        await mcpCommandResult(requestId, true, "Went to previous track.");
        return;
      }
      case "bodo_seek": {
        const durMs = store.durationMs || store.currentTrack?.durationMs || 0;
        let ratio: number | null = null;
        if (typeof args?.progress === "number" && Number.isFinite(args.progress)) {
          ratio = Math.max(0, Math.min(1, args.progress));
        } else if (
          typeof args?.position_sec === "number" &&
          Number.isFinite(args.position_sec) &&
          durMs > 0
        ) {
          ratio = Math.max(0, Math.min(1, (args.position_sec * 1000) / durMs));
        }
        if (ratio === null) {
          await mcpCommandResult(
            requestId,
            false,
            "Provide position_sec (with active track) or progress (0..1).",
          );
          return;
        }
        store.seekTo(ratio);
        await mcpCommandResult(
          requestId,
          true,
          `Seeked to ${Math.round(ratio * 100)}%.`,
        );
        return;
      }
      case "bodo_set_volume": {
        const vol = Number(args?.volume);
        if (!Number.isFinite(vol)) {
          await mcpCommandResult(requestId, false, "Invalid volume (0-100).");
          return;
        }
        const clamped = Math.max(0, Math.min(100, vol));
        store.setVolume(clamped / 100);
        await mcpCommandResult(requestId, true, `Volume set to ${Math.round(clamped)}%.`);
        return;
      }
      case "bodo_set_modes": {
        if (typeof args?.shuffle === "boolean" && args.shuffle !== store.isShuffled) {
          store.toggleShuffle();
        }
        const rep = args?.repeat;
        if (rep === "off" || rep === "all" || rep === "one") {
          for (let i = 0; i < 3; i += 1) {
            if (usePlayerStore.getState().repeatMode === rep) break;
            usePlayerStore.getState().cycleRepeat();
          }
        }
        const after = usePlayerStore.getState();
        await mcpCommandResult(
          requestId,
          true,
          `Modes updated: shuffle=${after.isShuffled}, repeat=${after.repeatMode}.`,
        );
        return;
      }
      case "bodo_play_query": {
        const query = String(args?.query ?? "").trim();
        if (!query) {
          await mcpCommandResult(requestId, false, "Missing query.");
          return;
        }
        if (isImportableUrl(query)) {
          const ok = await store.importFromUrl(query);
          await mcpCommandResult(
            requestId,
            ok,
            ok ? "Imported and opened URL." : "Failed to import URL.",
          );
          return;
        }
        const res = await searchSoundCloud(query, 8);
        if (res.tracks.length === 0) {
          await mcpCommandResult(requestId, false, `No tracks found for "${query}".`);
          return;
        }
        const first = res.tracks[0];
        store.playTrack(first, res.tracks);
        await mcpCommandResult(requestId, true, `Now playing: ${first.title} — ${first.artist}`, {
          id: first.id,
          title: first.title,
          artist: first.artist,
        });
        return;
      }
      case "bodo_add_to_queue": {
        const query = String(args?.query ?? "").trim();
        if (!query) {
          await mcpCommandResult(requestId, false, "Missing query.");
          return;
        }
        const res = await searchSoundCloud(query, 5);
        if (res.tracks.length === 0) {
          await mcpCommandResult(requestId, false, `No tracks found for "${query}".`);
          return;
        }
        const first = res.tracks[0];
        store.addToQueue(first);
        await mcpCommandResult(requestId, true, `Added to queue: ${first.title} — ${first.artist}`);
        return;
      }
      case "bodo_play_playlist": {
        const target = String(args?.id_or_name ?? "").trim().toLowerCase();
        const shuffle = Boolean(args?.shuffle);
        const found = store.playlists.find(
          (p) => p.id.toLowerCase() === target || p.name.toLowerCase().includes(target),
        );
        if (!found) {
          await mcpCommandResult(requestId, false, `Playlist "${target}" not found.`);
          return;
        }
        store.playPlaylist(found, shuffle ? undefined : 0, shuffle);
        await mcpCommandResult(
          requestId,
          true,
          `Playing playlist "${found.name}" (${found.tracks.length} tracks, shuffle=${shuffle}).`,
        );
        return;
      }
      case "bodo_toggle_like": {
        if (!store.currentTrack) {
          await mcpCommandResult(requestId, false, "No track is currently playing.");
          return;
        }
        store.toggleLikeTrack(store.currentTrack);
        const likedNow = usePlayerStore
          .getState()
          .likedTracks.some((t) => t.id === store.currentTrack!.id);
        await mcpCommandResult(
          requestId,
          true,
          likedNow
            ? `Liked "${store.currentTrack.title}".`
            : `Removed like from "${store.currentTrack.title}".`,
        );
        return;
      }
      case "bodo_import_url": {
        const url = String(args?.url ?? "").trim();
        if (!url) {
          await mcpCommandResult(requestId, false, "Missing URL.");
          return;
        }
        const ok = await store.importFromUrl(url);
        await mcpCommandResult(
          requestId,
          ok,
          ok ? "URL imported into Bodo." : "Could not import URL.",
        );
        return;
      }
      case "bodo_set_theme": {
        const theme = args?.theme;
        if (theme === "bodo" || theme === "liquid-glass" || theme === "greenify") {
          store.applyAppThemePreset(theme);
        }
        const patch: Partial<AppSettings> = {};
        if (typeof args?.accent_color === "string" && isValidHex(args.accent_color)) {
          patch.accentColor = normalizeHex(args.accent_color);
        }
        if (typeof args?.dynamic_accent === "boolean") {
          patch.dynamicAccent = args.dynamic_accent;
        }
        if (Object.keys(patch).length > 0) {
          usePlayerStore.getState().updateSettings(patch);
        }
        const after = usePlayerStore.getState().settings;
        await mcpCommandResult(
          requestId,
          true,
          `Theme updated: theme=${after.appTheme}, accent=${after.accentColor}, dynamic=${after.dynamicAccent}.`,
        );
        return;
      }
      default:
        await mcpCommandResult(requestId, false, `Unsupported tool: ${tool}`);
    }
  } catch (err) {
    await mcpCommandResult(
      requestId,
      false,
      formatErrorMessage(err, `Error executing ${tool}.`),
    );
  }
}

// ===== Runtime observers: Discord RPC & Android Auto library =====
let lastDiscordKey = "";
let androidBrowseSyncTimer: ReturnType<typeof setTimeout> | null = null;
let lastBrowseSignature = "";

usePlayerStore.subscribe((state) => {
  const tr = state.currentTrack;
  const isAndroid = state.appInfo?.os?.toLowerCase() === "android";

  // 1. Discord Rich Presence (desktop only)
  if (!isAndroid && state.appInfo) {
    const posBucket = state.isPlaying ? Math.floor((state.elapsedMs || 0) / 10_000) : 0;
    const dKey = tr
      ? `${tr.id}|${state.isPlaying ? 1 : 0}|${posBucket}|${Math.round(state.durationMs || 0)}`
      : "idle";
    if (dKey !== lastDiscordKey) {
      lastDiscordKey = dKey;
      void updateDiscordPresence(
        tr
          ? {
              title: tr.title,
              artist: tr.artist,
              album: null,
              artworkUrl: tr.artworkUrl ?? null,
              durationMs: Math.round(state.durationMs || tr.durationMs || 0),
              positionMs: Math.round(state.elapsedMs || 0),
              isPlaying: state.isPlaying,
            }
          : null,
      ).catch(() => {});
    }
  }

  // 2. Android Auto MediaBrowserService browse tree sync
  if (isAndroid) {
    const bridge = (
      window as unknown as {
        BodoNative?: { updateBrowseLibrary?: (json: string) => void };
      }
    ).BodoNative;
    if (bridge?.updateBrowseLibrary) {
      const sig = `${state.playlists.length}:${state.playlists.map((p) => `${p.id}=${p.tracks.length}`).join(",")}|${state.likedTracks.length}|${state.history.length}|${state.queue.length}`;
      if (sig !== lastBrowseSignature) {
        lastBrowseSignature = sig;
        if (androidBrowseSyncTimer) clearTimeout(androidBrowseSyncTimer);
        androidBrowseSyncTimer = setTimeout(() => {
          const cur = usePlayerStore.getState();
          const mapTrack = (t: Track) => ({
            id: t.id,
            title: t.title,
            artist: t.artist,
            artworkUrl: t.artworkUrl ?? "",
          });
          const payload = {
            playlists: cur.playlists.slice(0, 40).map((p) => ({
              id: p.id,
              name: p.name,
              count: p.tracks.length,
              artworkUrl: p.artworkUrl ?? "",
              tracks: p.tracks.slice(0, 80).map(mapTrack),
            })),
            likes: cur.likedTracks.slice(0, 80).map(mapTrack),
            recent: cur.history.slice(0, 50).map(mapTrack),
            queue: cur.queue.slice(0, 50).map(mapTrack),
          };
          try {
            bridge.updateBrowseLibrary?.(JSON.stringify(payload));
          } catch {
            // ignore
          }
        }, 600);
      }
    }
  }
});
