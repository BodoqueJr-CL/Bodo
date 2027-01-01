import type { StateCreator } from "zustand/vanilla";
import { resolveLanguage, translate, tRuntime } from "../../i18n";
import {
  detectUrlPlatform,
  getHomeFeed,
  importLocalAudio,
  isImportableUrl,
  resolveSoundCloudUrl,
  searchSoundCloud,
} from "../../services/soundcloud";
import { normalizePlaylistSyncKey } from "../../services/sync";
import type { Playlist, Track } from "../../types/music";
import {
  formatErrorMessage,
  moveItem,
  preserveCachedYouTubeIds,
} from "../storeHelpers";
import type { PlayerState } from "../usePlayerStore";

export type LibrarySlice = Pick<
  PlayerState,
  | "searchQuery"
  | "submittedSearchQuery"
  | "searchResults"
  | "isSearching"
  | "searchError"
  | "homeSections"
  | "isLoadingHome"
  | "homeError"
  | "homeLoaded"
  | "isImporting"
  | "isImportingLocal"
  | "importError"
  | "importProgress"
  | "isSyncingPlaylistId"
  | "isLoadingRemotePlaylist"
  | "remotePreviewPlaylist"
  | "playlists"
  | "localTracks"
  | "likedTracks"
  | "setSearchQuery"
  | "loadHomeFeed"
  | "runSearch"
  | "importFromUrl"
  | "importLocalFilesToLibrary"
  | "importDroppedAudioFiles"
  | "removeLocalTrack"
  | "openRemotePlaylistCard"
  | "playRemotePlaylistCard"
  | "saveRemotePreviewToLibrary"
  | "syncPlaylist"
  | "createCustomPlaylist"
  | "deletePlaylist"
  | "addTrackToPlaylist"
  | "removeTrackFromPlaylist"
  | "reorderPlaylistTracks"
  | "toggleLikeTrack"
>;

export const createLibrarySlice: StateCreator<
  PlayerState,
  [],
  [],
  LibrarySlice
> = (set, get) => {
  let searchRevision = 0;
  return {
      searchQuery: "",
      submittedSearchQuery: "",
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
      remotePreviewPlaylist: null,
      playlists: [],
      localTracks: [],
      likedTracks: [],
      setSearchQuery: (searchQuery) => {
        // Keep both catalogs on the last submitted query during the debounce.
        // Dropping just SoundCloud made the artist card change on each key.
        if (searchQuery.trim() !== get().searchQuery.trim()) {
          searchRevision++;
          if (!searchQuery.trim() || isImportableUrl(searchQuery)) {
            set({ searchQuery, submittedSearchQuery: "", isSearching: false, searchResults: null, searchError: null });
          } else {
            set({ searchQuery, isSearching: false });
          }
        } else {
          set({ searchQuery });
        }
      },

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
        const revision = ++searchRevision;
        const trimmed = query.trim();
        set({ searchQuery: query });
        if (!trimmed) {
          set({ submittedSearchQuery: "", searchResults: null, searchError: null, isSearching: false });
          return;
        }

        if (isImportableUrl(trimmed)) {
          set({ submittedSearchQuery: "", searchResults: null, searchError: null, isSearching: false });
          await get().importFromUrl(trimmed);
          return;
        }

        set({ activeView: "search", submittedSearchQuery: trimmed, isSearching: true, searchResults: null, searchError: null });
        try {
          const results = await searchSoundCloud(trimmed, 24);
          if (revision !== searchRevision) return;
          set({ searchResults: results, isSearching: false });
        } catch (error) {
          if (revision !== searchRevision) return;
          set({
            isSearching: false,
            searchError: formatErrorMessage(
              error,
              tRuntime("toast.searchError"),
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
            get().showToast(
              tRuntime("toast.playingTrack", { title: resolved.track.title }),
              "success",
            );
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
              ? tRuntime("toast.playlistMissingHint")
              : "";

          get().showToast(
            existing
              ? tRuntime("toast.playlistUpdated", { platform: platformLabel, count, hint: extraNote })
              : tRuntime("toast.playlistImported", { platform: platformLabel, count, hint: extraNote }),
            "success",
          );
          return true;
        } catch (error) {
          const message = formatErrorMessage(
            error,
            tRuntime("toast.importUrlError"),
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
              ? tRuntime("toast.localAddedSingle", { title: imported[0].title })
              : tRuntime("toast.localAddedMulti", { count }),
            "success",
          );
        } catch (error) {
          set({ isImportingLocal: false });
          get().showToast(
            formatErrorMessage(error, tRuntime("toast.localImportError")),
            "error",
          );
        }
      },

      importDroppedAudioFiles: async (paths, targetPlaylistId) => {
        if (paths.length === 0) return;
        set({ isImportingLocal: true });
        try {
          const imported = await importLocalAudio(paths);
          const targetPl = targetPlaylistId
            ? get().playlists.find((p) => p.id === targetPlaylistId && !p.isImported)
            : null;
          let addedToPlaylistCount = 0;

          set((state) => {
            const existingLocalIds = new Set(state.localTracks.map((t) => t.id));
            const newLocalTracks = imported.filter((t) => !existingLocalIds.has(t.id));
            const nextLocalTracks = [...newLocalTracks, ...state.localTracks];

            let nextPlaylists = state.playlists;
            if (targetPl) {
              nextPlaylists = state.playlists.map((p) => {
                if (p.id !== targetPl.id) return p;
                const existingIds = new Set(p.tracks.map((t) => t.id));
                const toAdd = imported.filter((t) => !existingIds.has(t.id));
                addedToPlaylistCount = toAdd.length;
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
              ...(targetPl
                ? {}
                : { activeView: "library" as const, libraryTab: "local" as const }),
            };
          });

          if (targetPl) {
            get().showToast(
              tRuntime("dnd.dropAddedToPlaylist", {
                count: addedToPlaylistCount || imported.length,
                name: targetPl.name,
              }),
              "success",
            );
          } else {
            const count = imported.length;
            get().showToast(
              count === 1
                ? tRuntime("toast.localAddedSingle", { title: imported[0].title })
                : tRuntime("toast.localAddedMulti", { count }),
              "success",
            );
          }
        } catch (error) {
          set({ isImportingLocal: false });
          get().showToast(
            formatErrorMessage(error, tRuntime("toast.localImportError")),
            "error",
          );
        }
      },

      removeLocalTrack: (trackId) => {
        set((state) => ({
          localTracks: state.localTracks.filter((t) => t.id !== trackId),
        }));
        get().showToast(tRuntime("toast.localRemoved"), "info");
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
            formatErrorMessage(error, tRuntime("toast.openPlaylistError")),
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

        get().showToast(tRuntime("toast.loadingItem", { title: card.title }), "info");
        try {
          const resolved = await resolveSoundCloudUrl(card.permalinkUrl);
          if (resolved.kind === "playlist" && resolved.playlist.tracks.length > 0) {
            const tracks = resolved.playlist.tracks;
            get().playTrack(tracks[0], tracks);
          } else if (resolved.kind === "track") {
            get().playTrack(resolved.track, [resolved.track]);
          } else {
            get().showToast(tRuntime("toast.playlistNoPlayableTracks"), "error");
          }
        } catch (error) {
          get().showToast(
            formatErrorMessage(error, tRuntime("toast.playPlaylistError")),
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
        get().showToast(
          tRuntime("toast.playlistSaved", { name: saved.name }),
          "success",
        );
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
                ? addedCount === 1 ? tRuntime("toast.localSyncAddedSingle") : tRuntime("toast.localSyncAddedMulti", { count: addedCount })
                : tRuntime("toast.folderUpToDate"),
              "success",
            );
          } catch (error) {
            set({ isSyncingPlaylistId: null, isImportingLocal: false });
            get().showToast(
              formatErrorMessage(error, tRuntime("toast.localFolderSyncError")),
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
              tRuntime("toast.playlistSynced", { count: p.tracks.length }),
              "success",
            );
          } else {
            set({ isSyncingPlaylistId: null, importProgress: null });
          }
        } catch (error) {
          set({ isSyncingPlaylistId: null, importProgress: null });
          get().showToast(
            formatErrorMessage(error, tRuntime("toast.playlistSyncError")),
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
              formatErrorMessage(error, tRuntime("toast.localImportError")),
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
          creator: localFolderPath
            ? tRuntime("library.localFolderCreator")
            : "Local",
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
            ? tRuntime("toast.playlistCreatedWithTracks", { name: trimmed, tracks: tracks.length === 1 ? tRuntime("common.trackSingular") : tRuntime("common.trackPlural", { count: tracks.length }) })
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
        get().showToast(tRuntime("toast.playlistDeleted"), "info");
      },

      addTrackToPlaylist: (playlistId, track) => {
        const pl = get().playlists.find((p) => p.id === playlistId);
        if (!pl) return;
        if (pl.tracks.some((t) => t.id === track.id)) {
          get().showToast(tRuntime("toast.alreadyInPlaylist", { name: pl.name }), "info");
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
        get().showToast(tRuntime("toast.addedToPlaylist", { name: pl.name }), "success");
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
  };
};
