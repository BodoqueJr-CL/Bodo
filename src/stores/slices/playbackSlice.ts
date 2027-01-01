import type { StateCreator } from "zustand/vanilla";
import { resolveLanguage, translate } from "../../i18n";
import { audioEngine } from "../../services/audioEngine";
import {
  buildPlaybackSnapshot,
  updateSyncPlayback,
} from "../../services/sync";
import type { RepeatMode, Track } from "../../types/music";
import {
  applyPinnedToTrack,
  moveItem,
  prefetchUpcomingTrack,
  pushBackStack,
  shuffleArray,
} from "../storeHelpers";
import type { PlayerState } from "../usePlayerStore";

const REPEAT_CYCLE: Record<RepeatMode, RepeatMode> = {
  off: "all",
  all: "one",
  one: "off",
};

export type PlaybackSlice = Pick<
  PlayerState,
  | "currentTrack"
  | "queue"
  | "queueIndex"
  | "manualQueueCount"
  | "currentTrackIsManual"
  | "unshuffledQueue"
  | "playbackBackStack"
  | "history"
  | "isPlaying"
  | "audioStatus"
  | "volume"
  | "lastNonZeroVolume"
  | "progress"
  | "elapsedMs"
  | "durationMs"
  | "repeatMode"
  | "isShuffled"
  | "playTrack"
  | "playPlaylist"
  | "togglePlay"
  | "playNext"
  | "playPrevious"
  | "jumpToQueueIndex"
  | "addToQueue"
  | "playNextInQueue"
  | "clearQueue"
  | "removeFromQueue"
  | "reorderQueue"
  | "seekTo"
  | "setVolume"
  | "toggleMute"
  | "cycleRepeat"
  | "toggleShuffle"
>;

export const createPlaybackSlice: StateCreator<
  PlayerState,
  [],
  [],
  PlaybackSlice
> = (set, get) => ({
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
          let prevIndex = -1;
          let restoredQueue = queue;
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
          // A new playlist can replace the entire queue while Back still holds
          // the last song. Restore it before the current song so Next returns here.
          const missing = prevIndex < 0;
          if (missing) {
            prevIndex = Math.max(0, Math.min(queueIndex, queue.length));
            restoredQueue = [...queue.slice(0, prevIndex), prevTrack, ...queue.slice(prevIndex)];
          }
          const adjacent = missing || prevIndex === queueIndex - 1;
          const nextManualCount = adjacent && currentTrackIsManual
            ? Math.min(restoredQueue.length - prevIndex - 1, manualQueueCount + 1)
            : 0;

          set({
            currentTrack: prevTrack,
            queue: restoredQueue,
            queueIndex: prevIndex,
            manualQueueCount: nextManualCount,
            currentTrackIsManual: Boolean(prevEntry.wasManual),
            playbackBackStack: nextBackStack,
            isPlaying: true,
            audioStatus: "loading",
            progress: 0,
            elapsedMs: 0,
            durationMs: prevTrack.durationMs,
          });
          void audioEngine.loadAndPlay(prevTrack);
          prefetchUpcomingTrack(
            restoredQueue,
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
        set({
          currentTrack: prevTrack,
          queueIndex: prevIndex,
          currentTrackIsManual: false,
          isPlaying: true,
          audioStatus: "loading",
          progress: 0,
          elapsedMs: 0,
          durationMs: prevTrack.durationMs,
        });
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
});
