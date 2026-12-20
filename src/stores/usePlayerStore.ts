import { create } from "zustand";
import type { ActiveView, Playlist, RepeatMode, Track } from "../types/music";

interface PlayerState {
  activeView: ActiveView;
  searchQuery: string;
  currentTrack: Track | null;
  queue: Track[];
  playlists: Playlist[];
  isPlaying: boolean;
  volume: number;
  progress: number;
  repeatMode: RepeatMode;
  isShuffled: boolean;
  setActiveView: (view: ActiveView) => void;
  setSearchQuery: (query: string) => void;
  playTrack: (track: Track, queue?: Track[]) => void;
  togglePlay: () => void;
  setVolume: (volume: number) => void;
  setProgress: (progress: number) => void;
  cycleRepeat: () => void;
  toggleShuffle: () => void;
}

const REPEAT_CYCLE: Record<RepeatMode, RepeatMode> = {
  off: "all",
  all: "one",
  one: "off",
};

export const usePlayerStore = create<PlayerState>((set) => ({
  activeView: "home",
  searchQuery: "",
  currentTrack: null,
  queue: [],
  playlists: [],
  isPlaying: false,
  volume: 0.75,
  progress: 0,
  repeatMode: "off",
  isShuffled: false,

  setActiveView: (activeView) => set({ activeView }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  playTrack: (track, queue) =>
    set((state) => ({
      currentTrack: track,
      queue: queue ?? state.queue,
      isPlaying: true,
      progress: 0,
    })),
  togglePlay: () =>
    set((state) =>
      state.currentTrack ? { isPlaying: !state.isPlaying } : state,
    ),
  setVolume: (volume) =>
    set({ volume: Math.max(0, Math.min(1, volume)) }),
  setProgress: (progress) =>
    set({ progress: Math.max(0, Math.min(1, progress)) }),
  cycleRepeat: () =>
    set((state) => ({ repeatMode: REPEAT_CYCLE[state.repeatMode] })),
  toggleShuffle: () =>
    set((state) => ({ isShuffled: !state.isShuffled })),
}));
