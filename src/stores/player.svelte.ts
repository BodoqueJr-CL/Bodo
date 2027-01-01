import { usePlayerStore, type PlayerState } from "./usePlayerStore";

const init = usePlayerStore.getState();

/**
 * Fine-grained Svelte 5 reactive bridge over the vanilla Zustand store.
 * Every data field is a separate `$state.raw` signal so ticking `elapsedMs`
 * or `progress` never triggers updates in unrelated components like Sidebar,
 * TopBar, QueuePanel, MainView, or SettingsView.
 */
class PlayerReactiveBridge {
  // Navigation & UI
  activeView = $state.raw(init.activeView);
  libraryTab = $state.raw(init.libraryTab);
  settingsTab = $state.raw(init.settingsTab);
  selectedPlaylistId = $state.raw(init.selectedPlaylistId);
  remotePreviewPlaylist = $state.raw(init.remotePreviewPlaylist);
  isQueueOpen = $state.raw(init.isQueueOpen);
  queueTab = $state.raw(init.queueTab);
  isCreateModalOpen = $state.raw(init.isCreateModalOpen);
  createModalMode = $state.raw(init.createModalMode);
  sourcePickerTrack = $state.raw(init.sourcePickerTrack);
  pinnedYouTubeVersions = $state.raw(init.pinnedYouTubeVersions);
  isExpandedPlayerOpen = $state.raw(init.isExpandedPlayerOpen);
  toast = $state.raw(init.toast);
  matchEngineVersion = $state.raw(init.matchEngineVersion);

  // Settings & App Info
  settings = $state.raw(init.settings);
  dynamicAccentColor = $state.raw(init.dynamicAccentColor);
  appInfo = $state.raw(init.appInfo);
  isYouTubeIframeActive = $state.raw(init.isYouTubeIframeActive);
  ytDlpStatus = $state.raw(init.ytDlpStatus);
  isUpdatingYtDlp = $state.raw(init.isUpdatingYtDlp);
  audioCacheInfo = $state.raw(init.audioCacheInfo);
  isClearingCache = $state.raw(init.isClearingCache);
  downloadProgress = $state.raw(init.downloadProgress);

  // Search
  searchQuery = $state.raw(init.searchQuery);
  submittedSearchQuery = $state.raw(init.submittedSearchQuery);
  searchResults = $state.raw(init.searchResults);
  isSearching = $state.raw(init.isSearching);
  searchError = $state.raw(init.searchError);

  // Discovery & Artist profile
  activeArtistProfile = $state.raw(init.activeArtistProfile);
  isLoadingArtist = $state.raw(init.isLoadingArtist);
  artistError = $state.raw(init.artistError);
  selectedHomeGenre = $state.raw(init.selectedHomeGenre);
  homeGenreCache = $state.raw(init.homeGenreCache);
  isLoadingHomeGenre = $state.raw(init.isLoadingHomeGenre);
  personalizedSeedArtist = $state.raw(init.personalizedSeedArtist);
  personalizedResults = $state.raw(init.personalizedResults);
  isLoadingPersonalized = $state.raw(init.isLoadingPersonalized);

  // Listening Stats
  listeningStats = $state.raw(init.listeningStats);

  // Home feed
  homeSections = $state.raw(init.homeSections);
  isLoadingHome = $state.raw(init.isLoadingHome);
  homeError = $state.raw(init.homeError);
  homeLoaded = $state.raw(init.homeLoaded);

  // Import / Sync status
  isImporting = $state.raw(init.isImporting);
  isImportingLocal = $state.raw(init.isImportingLocal);
  importError = $state.raw(init.importError);
  importProgress = $state.raw(init.importProgress);
  isSyncingPlaylistId = $state.raw(init.isSyncingPlaylistId);
  isLoadingRemotePlaylist = $state.raw(init.isLoadingRemotePlaylist);

  // Playback
  currentTrack = $state.raw(init.currentTrack);
  queue = $state.raw(init.queue);
  queueIndex = $state.raw(init.queueIndex);
  manualQueueCount = $state.raw(init.manualQueueCount);
  currentTrackIsManual = $state.raw(init.currentTrackIsManual);
  unshuffledQueue = $state.raw(init.unshuffledQueue);
  playbackBackStack = $state.raw(init.playbackBackStack);
  history = $state.raw(init.history);
  isPlaying = $state.raw(init.isPlaying);
  audioStatus = $state.raw(init.audioStatus);
  volume = $state.raw(init.volume);
  lastNonZeroVolume = $state.raw(init.lastNonZeroVolume);
  progress = $state.raw(init.progress);
  elapsedMs = $state.raw(init.elapsedMs);
  durationMs = $state.raw(init.durationMs);
  repeatMode = $state.raw(init.repeatMode);
  isShuffled = $state.raw(init.isShuffled);

  // User Library
  playlists = $state.raw(init.playlists);
  localTracks = $state.raw(init.localTracks);
  likedTracks = $state.raw(init.likedTracks);

  // Lyrics
  lyrics = $state.raw(init.lyrics);
  lyricsKey = $state.raw(init.lyricsKey);
  isLoadingLyrics = $state.raw(init.isLoadingLyrics);
  pinnedLyrics = $state.raw(init.pinnedLyrics);
  lyricOffsets = $state.raw(init.lyricOffsets);

  // Sync
  syncConfig = $state.raw(init.syncConfig);
  pairedDevices = $state.raw(init.pairedDevices);
  deletedPlaylists = $state.raw(init.deletedPlaylists);
  deletedLikes = $state.raw(init.deletedLikes);
  syncServerInfo = $state.raw(init.syncServerInfo);
  discoveredPeers = $state.raw(init.discoveredPeers);
  peerLiveStates = $state.raw(init.peerLiveStates);
  isScanningPeers = $state.raw(init.isScanningPeers);
  isSyncBusy = $state.raw(init.isSyncBusy);
  handoffBusyDeviceId = $state.raw(init.handoffBusyDeviceId);
  lastSyncSummary = $state.raw(init.lastSyncSummary);
  isConnectModalOpen = $state.raw(init.isConnectModalOpen);

  // Updater
  updateInfo = $state.raw(init.updateInfo);
  updateProgress = $state.raw(init.updateProgress);
  updateError = $state.raw(init.updateError);
  isCheckingUpdates = $state.raw(init.isCheckingUpdates);
  isInstallingUpdate = $state.raw(init.isInstallingUpdate);
  isUpdateModalOpen = $state.raw(init.isUpdateModalOpen);
  updateNeedsAndroidPermission = $state.raw(init.updateNeedsAndroidPermission);
  downloadedUpdatePath = $state.raw(init.downloadedUpdatePath);
  dismissedUpdateVersion = $state.raw(init.dismissedUpdateVersion);
  lastUpdateCheckAt = $state.raw(init.lastUpdateCheckAt);

  // Storage & MCP
  storageInfo = $state.raw(init.storageInfo);
  mcpConfig = $state.raw(init.mcpConfig);
  mcpServerInfo = $state.raw(init.mcpServerInfo);
  isMcpBusy = $state.raw(init.isMcpBusy);
  mcpError = $state.raw(init.mcpError);

  // Downloads & Sleep Timer
  downloadedTracks = $state.raw(init.downloadedTracks);
  sleepTimer = $state.raw(init.sleepTimer);

  // Actions delegated straight to the vanilla store
  loadLyricsForCurrent = init.loadLyricsForCurrent;
  pinTrackLyrics = init.pinTrackLyrics;
  clearPinnedTrackLyrics = init.clearPinnedTrackLyrics;
  setTrackLyricOffset = init.setTrackLyricOffset;
  attachCustomLrc = init.attachCustomLrc;
  clearCustomLrc = init.clearCustomLrc;
  applyDroppedLrcFile = init.applyDroppedLrcFile;
  toggleLyricsPanel = init.toggleLyricsPanel;
  setConnectModalOpen = init.setConnectModalOpen;
  updateSyncConfig = init.updateSyncConfig;
  refreshLanSyncStatus = init.refreshLanSyncStatus;
  startLanSyncHost = init.startLanSyncHost;
  stopLanSyncHost = init.stopLanSyncHost;
  scanLanPeers = init.scanLanPeers;
  pairWithDevice = init.pairWithDevice;
  unpairDevice = init.unpairDevice;
  syncWithPairedDevice = init.syncWithPairedDevice;
  handoffToDevice = init.handoffToDevice;
  continueFromDevice = init.continueFromDevice;
  controlRemoteDevice = init.controlRemoteDevice;
  applyPlaybackHandoff = init.applyPlaybackHandoff;
  syncWithPeer = init.syncWithPeer;
  applyIncomingSyncPayload = init.applyIncomingSyncPayload;
  exportSyncBackup = init.exportSyncBackup;
  checkForAppUpdates = init.checkForAppUpdates;
  openUpdateModal = init.openUpdateModal;
  closeUpdateModal = init.closeUpdateModal;
  skipUpdateVersion = init.skipUpdateVersion;
  installAvailableUpdate = init.installAvailableUpdate;
  retryAndroidApkInstall = init.retryAndroidApkInstall;
  refreshStorageInfo = init.refreshStorageInfo;
  openStorageDir = init.openStorageDir;
  updateMcpConfig = init.updateMcpConfig;
  startMcp = init.startMcp;
  stopMcp = init.stopMcp;
  refreshMcpStatus = init.refreshMcpStatus;
  regenerateMcpToken = init.regenerateMcpToken;
  initAudioEngine = init.initAudioEngine;
  initAppData = init.initAppData;
  setActiveView = init.setActiveView;
  setLibraryTab = init.setLibraryTab;
  openSettings = init.openSettings;
  updateSettings = init.updateSettings;
  applyAppThemePreset = init.applyAppThemePreset;
  setDynamicAccentColor = init.setDynamicAccentColor;
  toggleLaunchAtStartup = init.toggleLaunchAtStartup;
  resetSettings = init.resetSettings;
  clearHistory = init.clearHistory;
  refreshYtDlpStatus = init.refreshYtDlpStatus;
  installOrUpdateYtDlp = init.installOrUpdateYtDlp;
  refreshAudioCacheInfo = init.refreshAudioCacheInfo;
  clearAudioCache = init.clearAudioCache;
  hydrateLocalAudioMetadata = init.hydrateLocalAudioMetadata;
  cacheTrackYouTubeId = init.cacheTrackYouTubeId;
  openPlaylist = init.openPlaylist;
  setQueueOpen = init.setQueueOpen;
  setQueueTab = init.setQueueTab;
  openCreateModal = init.openCreateModal;
  setCreateModalOpen = init.setCreateModalOpen;
  openSourcePicker = init.openSourcePicker;
  closeSourcePicker = init.closeSourcePicker;
  selectTrackYouTubeVersion = init.selectTrackYouTubeVersion;
  resetTrackYouTubeVersion = init.resetTrackYouTubeVersion;
  setExpandedPlayerOpen = init.setExpandedPlayerOpen;
  showToast = init.showToast;
  clearToast = init.clearToast;
  setSearchQuery = init.setSearchQuery;
  loadHomeFeed = init.loadHomeFeed;
  runSearch = init.runSearch;
  importFromUrl = init.importFromUrl;
  importLocalFilesToLibrary = init.importLocalFilesToLibrary;
  importDroppedAudioFiles = init.importDroppedAudioFiles;
  openArtistProfile = init.openArtistProfile;
  openArtistByName = init.openArtistByName;
  selectHomeGenre = init.selectHomeGenre;
  loadPersonalizedDiscovery = init.loadPersonalizedDiscovery;
  recordListenProgress = init.recordListenProgress;
  resetListeningStats = init.resetListeningStats;
  removeLocalTrack = init.removeLocalTrack;
  openRemotePlaylistCard = init.openRemotePlaylistCard;
  playRemotePlaylistCard = init.playRemotePlaylistCard;
  saveRemotePreviewToLibrary = init.saveRemotePreviewToLibrary;
  syncPlaylist = init.syncPlaylist;
  createCustomPlaylist = init.createCustomPlaylist;
  deletePlaylist = init.deletePlaylist;
  addTrackToPlaylist = init.addTrackToPlaylist;
  removeTrackFromPlaylist = init.removeTrackFromPlaylist;
  reorderPlaylistTracks = init.reorderPlaylistTracks;
  toggleLikeTrack = init.toggleLikeTrack;
  refreshDownloadedTracks = init.refreshDownloadedTracks;
  setSleepTimerMinutes = init.setSleepTimerMinutes;
  setSleepTimerEndOfTrack = init.setSleepTimerEndOfTrack;
  clearSleepTimer = init.clearSleepTimer;
  playTrack = init.playTrack;
  playPlaylist = init.playPlaylist;
  togglePlay = init.togglePlay;
  playNext = init.playNext;
  playPrevious = init.playPrevious;
  jumpToQueueIndex = init.jumpToQueueIndex;
  addToQueue = init.addToQueue;
  playNextInQueue = init.playNextInQueue;
  clearQueue = init.clearQueue;
  removeFromQueue = init.removeFromQueue;
  reorderQueue = init.reorderQueue;
  seekTo = init.seekTo;
  setVolume = init.setVolume;
  toggleMute = init.toggleMute;
  cycleRepeat = init.cycleRepeat;
  toggleShuffle = init.toggleShuffle;
  chooseDownloadFolder = init.chooseDownloadFolder;
  openConfiguredDownloadFolder = init.openConfiguredDownloadFolder;
  downloadTrack = init.downloadTrack;
  downloadPlaylist = init.downloadPlaylist;
  cancelActiveDownload = init.cancelActiveDownload;
  playFromAndroidAutoId = init.playFromAndroidAutoId;
}

export const player: PlayerState = new PlayerReactiveBridge();

const glassTheme = $derived(player.settings.appTheme === "liquid-glass");
export const glassThemeEnabled = () => glassTheme;
const glassMotion = $derived(glassTheme && player.settings.motion !== "reduced");
export const glassMotionEnabled = () => glassMotion;

const DATA_KEYS = Object.keys(init).filter(
  (k) => typeof (init as unknown as Record<string, unknown>)[k] !== "function",
) as (keyof PlayerState)[];

usePlayerStore.subscribe((next, prev) => {
  const target = player as unknown as Record<string, unknown>;
  for (let i = 0; i < DATA_KEYS.length; i += 1) {
    const k = DATA_KEYS[i];
    if (!Object.is(next[k], prev[k])) {
      target[k] = next[k];
    }
  }
});
