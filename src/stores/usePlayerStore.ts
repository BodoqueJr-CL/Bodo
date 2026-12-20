import { create } from "zustand";
import { persist } from "zustand/middleware";
import { audioEngine } from "../services/audioEngine";
import {
  getAppInfo,
  getHomeFeed,
  isSoundCloudUrl,
  resolveSoundCloudUrl,
  searchSoundCloud,
} from "../services/soundcloud";
import {
  DEFAULT_SETTINGS,
  type ActiveView,
  type AppInfo,
  type AppSettings,
  type AudioStatus,
  type HomePlaylistCard,
  type HomeSection,
  type Playlist,
  type QueueTab,
  type RepeatMode,
  type SearchResults,
  type SettingsTab,
  type ToastMessage,
  type Track,
} from "../types/music";

interface PlayerState {
  // Navigation & UI
  activeView: ActiveView;
  settingsTab: SettingsTab;
  selectedPlaylistId: string | null;
  remotePreviewPlaylist: Playlist | null;
  isQueueOpen: boolean;
  queueTab: QueueTab;
  isImportModalOpen: boolean;
  isCreateModalOpen: boolean;
  isExpandedPlayerOpen: boolean;
  toast: ToastMessage | null;

  // Settings & App Info
  settings: AppSettings;
  appInfo: AppInfo | null;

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
  importError: string | null;
  isSyncingPlaylistId: string | null;
  isLoadingRemotePlaylist: boolean;

  // Playback
  currentTrack: Track | null;
  queue: Track[];
  queueIndex: number;
  history: Track[];
  isPlaying: boolean;
  audioStatus: AudioStatus;
  volume: number;
  progress: number;
  elapsedMs: number;
  durationMs: number;
  repeatMode: RepeatMode;
  isShuffled: boolean;

  // User Library
  playlists: Playlist[];
  likedTracks: Track[];

  // Actions
  initAudioEngine: () => void;
  initAppData: () => Promise<void>;
  setActiveView: (view: ActiveView) => void;
  openSettings: (tab?: SettingsTab) => void;
  updateSettings: (partial: Partial<AppSettings>) => void;
  resetSettings: () => void;
  clearHistory: () => void;
  openPlaylist: (id: string) => void;
  setQueueOpen: (open: boolean) => void;
  setQueueTab: (tab: QueueTab) => void;
  setImportModalOpen: (open: boolean) => void;
  setCreateModalOpen: (open: boolean) => void;
  setExpandedPlayerOpen: (open: boolean) => void;
  showToast: (text: string, tone?: ToastMessage["tone"]) => void;
  clearToast: () => void;
  setSearchQuery: (query: string) => void;

  // SoundCloud actions
  loadHomeFeed: (force?: boolean) => Promise<void>;
  runSearch: (query: string) => Promise<void>;
  importFromUrl: (url: string) => Promise<boolean>;
  openRemotePlaylistCard: (card: HomePlaylistCard) => Promise<void>;
  playRemotePlaylistCard: (card: HomePlaylistCard) => Promise<void>;
  saveRemotePreviewToLibrary: () => void;
  syncPlaylist: (playlistId: string) => Promise<void>;
  createCustomPlaylist: (name: string) => void;
  deletePlaylist: (playlistId: string) => void;
  addTrackToPlaylist: (playlistId: string, track: Track) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  toggleLikeTrack: (track: Track) => void;

  // Player actions
  playTrack: (track: Track, queue?: Track[]) => void;
  playPlaylist: (playlist: Playlist, startIndex?: number, shuffle?: boolean) => void;
  togglePlay: () => void;
  playNext: (autoEnded?: boolean) => void;
  playPrevious: () => void;
  jumpToQueueIndex: (index: number) => void;
  addToQueue: (track: Track) => void;
  removeFromQueue: (index: number) => void;
  seekTo: (ratio: number) => void;
  setVolume: (volume: number) => void;
  cycleRepeat: () => void;
  toggleShuffle: () => void;
}

const REPEAT_CYCLE: Record<RepeatMode, RepeatMode> = {
  off: "all",
  all: "one",
  one: "off",
};

let toastSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let audioInitialized = false;
let appDataInitialized = false;

function formatErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

function pushHistory(history: Track[], track: Track): Track[] {
  const deduped = history.filter((t) => t.id !== track.id);
  return [track, ...deduped].slice(0, 50);
}

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function applyThemeAttributes(settings: AppSettings) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.accent = settings.accentTheme;
  root.dataset.density = settings.density;
  root.dataset.motion = settings.motion;
}

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set, get) => ({
      activeView: "home",
      settingsTab: "audio",
      selectedPlaylistId: null,
      remotePreviewPlaylist: null,
      isQueueOpen: true,
      queueTab: "queue",
      isImportModalOpen: false,
      isCreateModalOpen: false,
      isExpandedPlayerOpen: false,
      toast: null,

      settings: { ...DEFAULT_SETTINGS },
      appInfo: null,

      searchQuery: "",
      searchResults: null,
      isSearching: false,
      searchError: null,

      homeSections: [],
      isLoadingHome: false,
      homeError: null,
      homeLoaded: false,

      isImporting: false,
      importError: null,
      isSyncingPlaylistId: null,
      isLoadingRemotePlaylist: false,

      currentTrack: null,
      queue: [],
      queueIndex: -1,
      history: [],
      isPlaying: false,
      audioStatus: "idle",
      volume: 0.78,
      progress: 0,
      elapsedMs: 0,
      durationMs: 0,
      repeatMode: "off",
      isShuffled: false,

      playlists: [],
      likedTracks: [],

      initAudioEngine: () => {
        if (audioInitialized) return;
        audioInitialized = true;
        audioEngine.init(
          {
            onTimeUpdate: (currentTimeSec, durationSec) => {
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
          },
          get().volume,
        );
        audioEngine.applyAudioSettings(get().settings);
      },

      initAppData: async () => {
        const settings = get().settings;
        applyThemeAttributes(settings);
        audioEngine.applyAudioSettings(settings);
        if (!settings.openQueueOnStart) {
          set({ isQueueOpen: false });
        }

        if (appDataInitialized) return;
        appDataInitialized = true;

        void getAppInfo()
          .then((info) => set({ appInfo: info }))
          .catch(() => {});
      },

      setActiveView: (activeView) => set({ activeView }),

      openSettings: (tab = "audio") =>
        set({ activeView: "settings", settingsTab: tab }),

      updateSettings: (partial) => {
        const next: AppSettings = { ...get().settings, ...partial };
        set({ settings: next });
        applyThemeAttributes(next);
        audioEngine.applyAudioSettings(next);
      },

      resetSettings: () => {
        const defaults = { ...DEFAULT_SETTINGS };
        set({ settings: defaults });
        applyThemeAttributes(defaults);
        audioEngine.applyAudioSettings(defaults);
        get().showToast("Ajustes restablecidos a valores por defecto", "info");
      },

      clearHistory: () => {
        set({ history: [] });
        get().showToast("Historial de reproducción limpio", "info");
      },

      openPlaylist: (id) =>
        set({
          activeView: "playlist",
          selectedPlaylistId: id,
        }),

      setQueueOpen: (isQueueOpen) => set({ isQueueOpen }),
      setQueueTab: (queueTab) => set({ queueTab }),
      setImportModalOpen: (isImportModalOpen) =>
        set({ isImportModalOpen, importError: null }),
      setCreateModalOpen: (isCreateModalOpen) => set({ isCreateModalOpen }),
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

        if (isSoundCloudUrl(trimmed)) {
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
          set({ importError: "Pega un link de playlist o canción de SoundCloud." });
          return false;
        }

        set({ isImporting: true, importError: null });
        try {
          const resolved = await resolveSoundCloudUrl(trimmed);
          if (resolved.kind === "track") {
            set({ isImporting: false, isImportModalOpen: false, importError: null });
            get().playTrack(resolved.track, [resolved.track]);
            get().showToast(`Reproduciendo "${resolved.track.title}"`, "success");
            return true;
          }

          const payload = resolved.playlist;
          const existing = get().playlists.find(
            (p) =>
              p.sourceUrl === payload.permalinkUrl ||
              p.id === `sc-${payload.id}`,
          );

          const savedPlaylist: Playlist = {
            id: existing?.id ?? `sc-${payload.id}`,
            name: payload.title,
            description: payload.description,
            creator: payload.creator,
            creatorVerified: payload.creatorVerified,
            artworkUrl: payload.artworkUrl,
            sourceUrl: payload.permalinkUrl,
            isImported: true,
            isRemotePreview: false,
            trackCount: payload.tracks.length,
            tracks: payload.tracks,
            updatedAt: Date.now(),
          };

          set((state) => ({
            playlists: existing
              ? state.playlists.map((p) =>
                  p.id === existing.id ? savedPlaylist : p,
                )
              : [savedPlaylist, ...state.playlists],
            isImporting: false,
            isImportModalOpen: false,
            importError: null,
            activeView: "playlist",
            selectedPlaylistId: savedPlaylist.id,
          }));

          get().showToast(
            existing
              ? `Playlist actualizada (${savedPlaylist.tracks.length} canciones)`
              : `Playlist importada (${savedPlaylist.tracks.length} canciones)`,
            "success",
          );
          return true;
        } catch (error) {
          const message = formatErrorMessage(
            error,
            "No se pudo importar ese enlace de SoundCloud.",
          );
          set({ isImporting: false, importError: message });
          get().showToast(message, "error");
          return false;
        }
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
        if (!playlist?.sourceUrl) return;
        set({ isSyncingPlaylistId: playlistId });
        try {
          const resolved = await resolveSoundCloudUrl(playlist.sourceUrl);
          if (resolved.kind === "playlist") {
            const p = resolved.playlist;
            set((state) => ({
              playlists: state.playlists.map((item) =>
                item.id === playlistId
                  ? {
                      ...item,
                      name: p.title,
                      description: p.description,
                      creator: p.creator,
                      creatorVerified: p.creatorVerified,
                      artworkUrl: p.artworkUrl ?? item.artworkUrl,
                      tracks: p.tracks,
                      trackCount: p.tracks.length,
                      updatedAt: Date.now(),
                    }
                  : item,
              ),
              isSyncingPlaylistId: null,
            }));
            get().showToast(
              `Sincronizada: ${p.tracks.length} canciones`,
              "success",
            );
          } else {
            set({ isSyncingPlaylistId: null });
          }
        } catch (error) {
          set({ isSyncingPlaylistId: null });
          get().showToast(
            formatErrorMessage(error, "No se pudo sincronizar la playlist."),
            "error",
          );
        }
      },

      createCustomPlaylist: (name) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        const playlist: Playlist = {
          id: `local-${Date.now()}`,
          name: trimmed,
          creator: "Local",
          isImported: false,
          tracks: [],
          trackCount: 0,
          updatedAt: Date.now(),
        };
        set((state) => ({
          playlists: [playlist, ...state.playlists],
          isCreateModalOpen: false,
          activeView: "playlist",
          selectedPlaylistId: playlist.id,
        }));
        get().showToast(`Playlist "${trimmed}" creada`, "success");
      },

      deletePlaylist: (playlistId) => {
        set((state) => ({
          playlists: state.playlists.filter((p) => p.id !== playlistId),
          activeView:
            state.selectedPlaylistId === playlistId ? "library" : state.activeView,
          selectedPlaylistId:
            state.selectedPlaylistId === playlistId ? null : state.selectedPlaylistId,
        }));
        get().showToast("Playlist eliminada", "info");
      },

      addTrackToPlaylist: (playlistId, track) => {
        set((state) => ({
          playlists: state.playlists.map((p) => {
            if (p.id !== playlistId) return p;
            if (p.tracks.some((t) => t.id === track.id)) return p;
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
        get().showToast("Añadida a la playlist", "success");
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

      toggleLikeTrack: (track) => {
        const exists = get().likedTracks.some((t) => t.id === track.id);
        set((state) => ({
          likedTracks: exists
            ? state.likedTracks.filter((t) => t.id !== track.id)
            : [track, ...state.likedTracks],
        }));
        get().showToast(
          exists ? "Quitada de Me gusta" : "Añadida a Me gusta",
          "info",
        );
      },

      playTrack: (track, queue) => {
        get().initAudioEngine();
        const nextQueue = queue && queue.length > 0 ? queue : get().queue;
        const foundIndex = nextQueue.findIndex((t) => t.id === track.id);
        const finalQueue = foundIndex >= 0 ? nextQueue : [track, ...nextQueue];
        const finalIndex = foundIndex >= 0 ? foundIndex : 0;

        set((state) => ({
          currentTrack: track,
          queue: finalQueue,
          queueIndex: finalIndex,
          history: pushHistory(state.history, track),
          isPlaying: true,
          audioStatus: "loading",
          progress: 0,
          elapsedMs: 0,
          durationMs: track.durationMs,
        }));

        void audioEngine.loadAndPlay(track);
      },

      playPlaylist: (playlist, startIndex = 0, shuffle = false) => {
        if (playlist.tracks.length === 0) return;
        const clampedStart = Math.max(
          0,
          Math.min(playlist.tracks.length - 1, startIndex),
        );
        const chosen = playlist.tracks[clampedStart];
        const nextQueue = shuffle
          ? [chosen, ...shuffleArray(playlist.tracks.filter((t) => t.id !== chosen.id))]
          : playlist.tracks;
        set({ isShuffled: shuffle });
        get().playTrack(chosen, nextQueue);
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

      playNext: (autoEnded = false) => {
        const { queue, queueIndex, repeatMode, isShuffled, currentTrack } = get();
        if (queue.length === 0) return;

        if (autoEnded && repeatMode === "one" && currentTrack) {
          get().seekTo(0);
          void audioEngine.play();
          return;
        }

        let nextIndex = queueIndex + 1;
        if (isShuffled && queue.length > 1) {
          do {
            nextIndex = Math.floor(Math.random() * queue.length);
          } while (nextIndex === queueIndex);
        } else if (nextIndex >= queue.length) {
          if (repeatMode === "all" || !autoEnded) {
            nextIndex = 0;
          } else {
            set({ isPlaying: false, audioStatus: "paused", progress: 0, elapsedMs: 0 });
            return;
          }
        }

        const nextTrack = queue[nextIndex];
        set((state) => ({
          currentTrack: nextTrack,
          queueIndex: nextIndex,
          history: pushHistory(state.history, nextTrack),
          isPlaying: true,
          audioStatus: "loading",
          progress: 0,
          elapsedMs: 0,
          durationMs: nextTrack.durationMs,
        }));
        void audioEngine.loadAndPlay(nextTrack);
      },

      playPrevious: () => {
        const { queue, queueIndex, elapsedMs } = get();
        if (queue.length === 0) return;

        if (elapsedMs > 4000) {
          get().seekTo(0);
          return;
        }

        const prevIndex = queueIndex <= 0 ? queue.length - 1 : queueIndex - 1;
        const prevTrack = queue[prevIndex];
        set((state) => ({
          currentTrack: prevTrack,
          queueIndex: prevIndex,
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
        const { queue } = get();
        const track = queue[index];
        if (!track) return;
        get().initAudioEngine();
        set((state) => ({
          currentTrack: track,
          queueIndex: index,
          history: pushHistory(state.history, track),
          isPlaying: true,
          audioStatus: "loading",
          progress: 0,
          elapsedMs: 0,
          durationMs: track.durationMs,
        }));
        void audioEngine.loadAndPlay(track);
      },

      addToQueue: (track) => {
        set((state) => ({ queue: [...state.queue, track] }));
        get().showToast(`Añadida a la cola: "${track.title}"`, "info");
      },

      removeFromQueue: (index) => {
        set((state) => {
          const nextQueue = state.queue.filter((_, i) => i !== index);
          let nextIndex = state.queueIndex;
          if (index < state.queueIndex) {
            nextIndex -= 1;
          } else if (index === state.queueIndex) {
            nextIndex = Math.min(nextIndex, nextQueue.length - 1);
          }
          return { queue: nextQueue, queueIndex: nextIndex };
        });
      },

      seekTo: (ratio) => {
        const clamped = Math.max(0, Math.min(1, ratio));
        audioEngine.seekToRatio(clamped);
        set((state) => ({
          progress: clamped,
          elapsedMs: state.durationMs * clamped,
        }));
      },

      setVolume: (volume) => {
        const clamped = Math.max(0, Math.min(1, volume));
        audioEngine.setVolume(clamped);
        set({ volume: clamped });
      },

      cycleRepeat: () =>
        set((state) => ({ repeatMode: REPEAT_CYCLE[state.repeatMode] })),

      toggleShuffle: () =>
        set((state) => ({ isShuffled: !state.isShuffled })),
    }),
    {
      name: "bodo-soundcloud-storage-v1",
      partialize: (state) => ({
        playlists: state.playlists,
        likedTracks: state.likedTracks,
        history: state.history,
        volume: state.volume,
        repeatMode: state.repeatMode,
        isShuffled: state.isShuffled,
        isQueueOpen: state.isQueueOpen,
        settings: state.settings,
      }),
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<PlayerState>;
        return {
          ...currentState,
          ...persisted,
          settings: {
            ...DEFAULT_SETTINGS,
            ...(persisted.settings ?? {}),
          },
        };
      },
    },
  ),
);
