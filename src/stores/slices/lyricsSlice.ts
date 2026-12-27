import type { StateCreator } from "zustand/vanilla";
import { tRuntime } from "../../i18n";
import { getTrackLyrics, pickLrcFile } from "../../services/soundcloud";
import type { Track } from "../../types/music";
import { formatErrorMessage } from "../storeHelpers";
import type { PlayerState } from "../usePlayerStore";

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

export type LyricsSlice = Pick<
  PlayerState,
  | "lyrics"
  | "lyricsKey"
  | "isLoadingLyrics"
  | "pinnedLyrics"
  | "lyricOffsets"
  | "loadLyricsForCurrent"
  | "pinTrackLyrics"
  | "clearPinnedTrackLyrics"
  | "setTrackLyricOffset"
  | "attachCustomLrc"
  | "clearCustomLrc"
  | "applyDroppedLrcFile"
  | "toggleLyricsPanel"
>;

export const createLyricsSlice: StateCreator<
  PlayerState,
  [],
  [],
  LyricsSlice
> = (set, get) => ({
      lyrics: null,
      lyricsKey: null,
      isLoadingLyrics: false,
      pinnedLyrics: {},
      lyricOffsets: {},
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
        get().showToast(tRuntime("toast.lyricsSaved"), "success");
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
            formatErrorMessage(err, tRuntime("toast.lrcPickerError")),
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
              ? tRuntime("toast.lyricsLoadedWordSynced")
              : loaded.synced
                ? tRuntime("toast.lyricsLoadedSynced")
                : tRuntime("toast.lyricsLoadedPlain"),
            "success",
          );
        } else {
          get().showToast(
            tRuntime("toast.lrcEmpty"),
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

      applyDroppedLrcFile: async (path: string) => {
        const track = get().currentTrack;
        if (!track || !path.trim()) return;
        applyCustomLrc(set, track.id, path);
        set({ lyricsKey: null });
        await get().loadLyricsForCurrent(true);
        const loaded = get().lyrics;
        if (loaded && loaded.source === "custom") {
          get().showToast(tRuntime("dnd.dropLrcLoaded"), "success");
        } else {
          get().showToast(tRuntime("toast.lrcEmpty"), "error");
        }
      },

      toggleLyricsPanel: () => {
        const { isQueueOpen, queueTab } = get();
        if (isQueueOpen && queueTab === "lyrics") {
          set({ isQueueOpen: false });
        } else {
          set({ isQueueOpen: true, queueTab: "lyrics" });
        }
      },
});
