import { listen } from "@tauri-apps/api/event";
import { createStore } from "zustand/vanilla";
import { persist } from "zustand/middleware";
import { audioEngine } from "../services/audioEngine";
import {
  APP_THEME_PRESETS,
  applyVisualTheme,
} from "../services/colorUtils";
import {
  clearAudioCache as invokeClearAudioCache,
  getAppInfo,
  getAudioCacheInfo,
  getLaunchAtStartup,
  getYtDlpStatus,
  importLocalAudio,
  installOrUpdateYtDlp as invokeInstallOrUpdateYtDlp,
  setCloseToTray,
  setLaunchAtStartup,
  setTrayLabels,
  setWindowDecorations,
} from "../services/soundcloud";
import { updateMcpSnapshot } from "../services/mcp";
import {
  ensureLanguageLoaded,
  LOCALE_TAGS,
  resolveLanguage,
  setRuntimeLanguage,
  tRuntime,
  translate,
} from "../i18n";
import {
  applyPinnedToTrack,
  formatErrorMessage,
  pushHistory,
  type BackStackEntry,
  type SleepTimerState,
} from "./storeHelpers";
import { buildMcpSnapshot, handleIncomingMcpCommand } from "./mcpBridge";
import {
  createSmartPersistStorage,
  type PersistedPlayerState,
} from "./persistStorage";
import { attachRuntimeObservers } from "./runtimeObservers";
import { createDownloadsSlice } from "./slices/downloadsSlice";
import { createLibrarySlice } from "./slices/librarySlice";
import { createDiscoverySlice } from "./slices/discoverySlice";
import { createLyricsSlice } from "./slices/lyricsSlice";
import { createPlaybackSlice } from "./slices/playbackSlice";
import {
  createStatsSlice,
  normalizeListeningStats,
} from "./slices/statsSlice";
import { createStorageMcpSlice } from "./slices/storageMcpSlice";
import {
  createSyncSlice,
  isAutoSyncSuppressed,
} from "./slices/syncSlice";
import { createUpdaterSlice } from "./slices/updaterSlice";
import {
  buildPlaybackSnapshot,
  createDefaultSyncConfig,
  updateSyncPlayback,
  updateSyncSnapshot,
  updateSyncTrustedPeers,
} from "../services/sync";
import { type DownloadedTrackEntry } from "../services/integrations";
import {
  DEFAULT_SETTINGS,
  type ActiveView,
  type AppInfo,
  type AppSettings,
  type AppThemeId,
  type ArtistProfile,
  type ArtistSummary,
  type AudioCacheInfo,
  type AudioStatus,
  type DiscoveredPeer,
  type DownloadProgressState,
  type HandoffIncomingEvent,
  type HomePlaylistCard,
  type HomeSection,
  type ImportProgress,
  type LibraryTab,
  type ListeningStats,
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
  submittedSearchQuery: string;
  searchResults: SearchResults | null;
  isSearching: boolean;
  searchError: string | null;

  // Discovery & Artist profile
  activeArtistProfile: ArtistProfile | null;
  isLoadingArtist: boolean;
  artistError: string | null;
  selectedHomeGenre: string;
  homeGenreCache: Record<string, SearchResults>;
  isLoadingHomeGenre: boolean;
  personalizedSeedArtist: string | null;
  personalizedResults: SearchResults | null;
  isLoadingPersonalized: boolean;

  // Listening Stats
  listeningStats: ListeningStats;
  recordListenProgress: (track: Track, deltaMs: number, countPlay: boolean) => void;
  resetListeningStats: () => void;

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
  importDroppedAudioFiles: (
    paths: string[],
    targetPlaylistId?: string | null,
  ) => Promise<void>;
  applyDroppedLrcFile: (path: string) => Promise<void>;
  openArtistProfile: (artist: ArtistSummary, catalogTracks?: Track[]) => Promise<void>;
  openArtistByName: (artistName: string) => Promise<void>;
  selectHomeGenre: (genreId: string, query: string) => Promise<void>;
  loadPersonalizedDiscovery: (force?: boolean) => Promise<void>;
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


let toastSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let audioInitialized = false;
let statTrackId: string | null = null;
let statTrackRef: Track | null = null;
let statLastTimeSec = 0;
let statPendingMs = 0;
let statSessionListenedMs = 0;
let statPlayCounted = false;
let appDataInitialized = false;
let connectRuntimeSubscribed = false;
let snapshotPushTimer: ReturnType<typeof setTimeout> | null = null;
let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;

const smartPersistStorage = createSmartPersistStorage();

function applyThemeAttributes(
  settings: AppSettings,
  dynamicAccentColor: string | null = null,
) {
  applyVisualTheme(settings, dynamicAccentColor);
}

export const usePlayerStore = createStore<PlayerState>()(
  persist(
    (set, get, api) => ({
      activeView: "home",
      libraryTab: "playlists",
      settingsTab: "audio",
      selectedPlaylistId: null,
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

      ...createStorageMcpSlice(set, get, api),
      ...createUpdaterSlice(set, get, api),
      ...createSyncSlice(set, get, api),
      ...createLyricsSlice(set, get, api),
      ...createDownloadsSlice(set, get, api),
      ...createLibrarySlice(set, get, api),
      ...createPlaybackSlice(set, get, api),
      ...createStatsSlice(set, get, api),
      ...createDiscoverySlice(set, get, api),

      initAudioEngine: () => {
        if (audioInitialized) return;
        audioInitialized = true;
        const flushStats = (countPlay: boolean) => {
          if (statTrackRef && (statPendingMs > 0 || countPlay)) {
            const delta = statPendingMs;
            statPendingMs = 0;
            get().recordListenProgress(statTrackRef, delta, countPlay);
          }
        };
        audioEngine.init(
          {
            onTimeUpdate: (currentTimeSec, durationSec) => {
              const currentTrack = get().currentTrack;
              if (currentTrack && get().isPlaying) {
                if (currentTrack.id !== statTrackId) {
                  flushStats(false);
                  statTrackId = currentTrack.id;
                  statTrackRef = currentTrack;
                  statLastTimeSec = currentTimeSec;
                  statPendingMs = 0;
                  statSessionListenedMs = 0;
                  statPlayCounted = false;
                } else {
                  const deltaSec = currentTimeSec - statLastTimeSec;
                  if (deltaSec > 0 && deltaSec <= 2.5) {
                    const deltaMs = Math.round(deltaSec * 1000);
                    statPendingMs += deltaMs;
                    statSessionListenedMs += deltaMs;
                  }
                  statLastTimeSec = currentTimeSec;
                  const thresholdMs =
                    durationSec > 0 && durationSec < 30
                      ? durationSec * 500
                      : 15_000;
                  if (!statPlayCounted && statSessionListenedMs >= thresholdMs) {
                    statPlayCounted = true;
                    flushStats(true);
                  } else if (statPendingMs >= 10_000) {
                    flushStats(false);
                  }
                }
              }
              // En segundo plano no hace falta re-renderizar la UI
              if (typeof document !== "undefined" && document.hidden) return;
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
              flushStats(false);
              statTrackId = null;
              statTrackRef = null;
              statSessionListenedMs = 0;
              statPlayCounted = false;
              get().playNext(true);
            },
            onPlaying: () => {
              set(({ currentTrack, history }) => ({
                isPlaying: true,
                audioStatus: "playing",
                history: currentTrack && history[0] !== currentTrack
                  ? pushHistory(history, currentTrack)
                  : history,
              }));
            },
            onPause: () => {
              flushStats(false);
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
            onOutputFallback: (id) => {
              if (get().settings.audioOutputDeviceId !== id) return;
              get().updateSettings({ audioOutputDeviceId: "default" });
              get().showToast(tRuntime("audio.outputFallback"), "info");
            },
            onSegmentSkipped: (kind) => {
              const text =
                kind === "intro"
                  ? tRuntime("toast.skippedIntro")
                  : kind === "outro"
                    ? tRuntime("toast.skippedOutro")
                    : tRuntime("toast.skippedSegment");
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
        setCloseToTray(settings.closeToTray);
        setWindowDecorations(!settings.customTitleBar);
        const resolvedLang = resolveLanguage(settings.language);
        setRuntimeLanguage(resolvedLang);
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
            void handleIncomingMcpCommand(get, event.payload);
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
              ev.fromDevice || ev.fromOs || tRuntime("sync.otherDevice"),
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
              tRuntime("toast.syncReceivedFrom", {
                name: ev.fromDevice || tRuntime("sync.otherDevice"),
                playlists: stats.playlists,
                likes: stats.likes,
              }),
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
              tRuntime("toast.devicePaired", { name: paired.deviceName }),
              "success",
            );
            setTimeout(() => void get().scanLanPeers(true), 400);
          });
          await listen<HandoffIncomingEvent>("bodo-handoff-received", (event) => {
            const ev = event.payload;
            if (!ev?.playback) return;
            if (!get().syncConfig.handoffAutoAccept) {
              get().showToast(
                tRuntime("toast.handoffDisabledNotice", { name: ev.fromDevice }),
                "info",
              );
              return;
            }
            get().applyPlaybackHandoff(
              ev.playback,
              ev.autoPlay,
              ev.fromDevice || ev.fromOs || tRuntime("sync.otherDevice"),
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
                !isAutoSyncSuppressed()
              ) {
                if (autoSyncTimer) clearTimeout(autoSyncTimer);
                autoSyncTimer = setTimeout(() => {
                  const s = usePlayerStore.getState();
                  if (!s.syncConfig.autoSyncLibrary || isAutoSyncSuppressed()) {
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
          "visualizerEnabled",
          "visualizerStyle",
          "visualizerPlacement",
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
          setRuntimeLanguage(resolvedLang);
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
        setRuntimeLanguage(lang);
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
            formatErrorMessage(error, tRuntime("toast.ytDlpInstallError")),
            "error",
          );
        }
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
            formatErrorMessage(error, tRuntime("toast.cacheClearError")),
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
        get().showToast(tRuntime("toast.autoMatchReset"), "info");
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
    }),
    {
      name: "bodo-storage-v1",
      storage: smartPersistStorage,
      skipHydration: true,
      partialize: (state): PersistedPlayerState => ({
        playlists: state.playlists,
        localTracks: state.localTracks,
        likedTracks: state.likedTracks,
        history: state.history,
        volume: state.volume,
        lastNonZeroVolume: state.lastNonZeroVolume,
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
        listeningStats: state.listeningStats,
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
          lastNonZeroVolume: persisted.lastNonZeroVolume ??
            (persisted.volume && persisted.volume > 0.005 ? persisted.volume : currentState.lastNonZeroVolume),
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
          listeningStats: normalizeListeningStats(persisted.listeningStats),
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
                visualizerEnabled: currentState.settings.visualizerEnabled,
                visualizerStyle: currentState.settings.visualizerStyle,
                visualizerPlacement: currentState.settings.visualizerPlacement,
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

attachRuntimeObservers(usePlayerStore);

export async function restorePlayer() {
  await usePlayerStore.persist.rehydrate();
  usePlayerStore.getState().initAudioEngine();
}
