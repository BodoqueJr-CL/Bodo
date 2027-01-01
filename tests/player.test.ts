import { describe, expect, it, mock } from "bun:test";
import { filterAndSortTracks } from "../src/components/playlistUtils";
import { formatCountdown, moveItem, pushBackStack, pushHistory } from "../src/stores/storeHelpers";
import type { Track } from "../src/types/music";
import { createYouTubeDiscoveryTrack } from "../src/utils/musicDiscovery";

// Minimal browser globals for zustand persist
const storageMap = new Map<string, string>();
(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => storageMap.get(k) ?? null,
    setItem: (k: string, v: string) => storageMap.set(k, v),
    removeItem: (k: string) => storageMap.delete(k),
  },
  addEventListener: () => {},
  removeEventListener: () => {},
};
(globalThis as any).document = {
  hidden: false,
  addEventListener: () => {},
  removeEventListener: () => {},
  documentElement: {
    setAttribute: () => {},
    style: { setProperty: () => {}, removeProperty: () => {} },
  },
};
(globalThis as any).Audio = class {
  preload = "none";
  volume = 1;
  currentTime = 0;
  duration = 180;
  paused = true;
  src = "";
  crossOrigin = "";
  addEventListener() {}
  removeEventListener() {}
  load() {}
  pause() { this.paused = true; }
  async play() { this.paused = false; }
  removeAttribute() {}
};

let emitPlaying: (() => void) | undefined;
mock.module("../src/services/audioEngine", () => ({
  audioEngine: {
    init: ({ onPlaying }: { onPlaying: () => void }) => { emitPlaying = onPlaying; },
    loadAndPlay: async () => {},
    crossfadeTo: async () => {},
    play: async () => {},
    pause: () => {},
    seekToRatio: () => {},
    setVolume: () => {},
    applyAudioSettings: () => {},
    getCurrentTimeSec: () => 0,
    getDurationSec: () => 180,
  },
}));

let searchHandler: (() => Promise<unknown>) | undefined;
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (command: string) => command === "search_soundcloud" ? searchHandler?.() : null,
  convertFileSrc: (p: string) => `file://${p}`,
}));
mock.module("@tauri-apps/api/event", () => ({
  listen: async () => () => {},
}));

const { usePlayerStore } = await import("../src/stores/usePlayerStore");

const makeTrack = (
  id: string,
  extra?: Partial<Track>,
): Track => ({
  id,
  title: `Track ${id}`,
  artist: `Artist ${id}`,
  durationMs: 180_000,
  artworkUrl: null,
  permalinkUrl: "",
  sourcePlatform: "soundcloud",
  ...extra,
});

it("opens a YouTube artist from credited tracks without looking up a SoundCloud account", async () => {
  const before = usePlayerStore.getState();
  try {
    const artist = { id: "yt:channel", name: "Isla", username: "Isla", verified: false, permalinkUrl: "" };
    const tracks = [makeTrack("yt:test", { sourcePlatform: "youtube" })];
    await before.openArtistProfile(artist, tracks);
    const state = usePlayerStore.getState();
    expect(state.activeView).toBe("artist");
    expect(state.activeArtistProfile?.tracks).toEqual(tracks);
    expect(state.artistError).toBeNull();
    expect(state.isLoadingArtist).toBe(false);
  } finally {
    usePlayerStore.setState(before);
  }
});

it("ignores stale responses even when a query is submitted twice", async () => {
  const state = usePlayerStore.getState;
  const before = state();
  const pending: Array<(value: unknown) => void> = [];
  searchHandler = () => new Promise(resolve => pending.push(resolve));
  try {
    const first = state().runSearch("bosque");
    const second = state().runSearch("bosque");
    pending[1]({ tracks: [makeTrack("new")], artists: [], playlists: [] });
    await second;
    pending[0]({ tracks: [makeTrack("old")], artists: [], playlists: [] });
    await first;
    expect(state().searchResults?.tracks[0].id).toBe("new");
    state().setSearchQuery("m");
    expect(state().submittedSearchQuery).toBe("bosque");
    expect(state().searchResults?.tracks[0].id).toBe("new");
    const third = state().runSearch("mar");
    state().setSearchQuery("");
    pending[2]({ tracks: [makeTrack("late")], artists: [], playlists: [] });
    await third;
    expect(state().searchResults).toBeNull();
    expect(state().isSearching).toBe(false);
  } finally {
    searchHandler = undefined;
    usePlayerStore.setState(before);
  }
});

it("keeps the queue aligned after going back to a different playlist", () => {
  const state = usePlayerStore.getState;
  const before = state();
  try {
    const a = makeTrack("old-list");
    const b = makeTrack("new-list");
    const c = makeTrack("new-list-next");
    state().playTrack(a, [a]);
    state().playTrack(b, [b, c]);
    state().playPrevious();
    expect(state().currentTrack?.id).toBe(a.id);
    expect(state().queue[state().queueIndex]?.id).toBe(a.id);
    state().playNext(false);
    expect(state().currentTrack?.id).toBe(b.id);
    state().playNext(false);
    expect(state().currentTrack?.id).toBe(c.id);
  } finally {
    usePlayerStore.setState(before);
  }
});

it("records recent tracks only after playback starts", () => {
  const state = usePlayerStore.getState;
  const track = makeTrack("local-history", { isLocal: true, localPath: "history.wav" });
  const before = state().history;
  state().playTrack(track, [track]);
  expect(state().history).toBe(before);
  expect(emitPlaying).toBeDefined();
  emitPlaying?.();
  expect(state().history[0]?.id).toBe(track.id);
  const after = state().history;
  emitPlaying?.();
  expect(state().history).toBe(after);
});

it("keeps the exact YouTube result when playing, liking, and saving it", async () => {
  const state = usePlayerStore.getState;
  const before = state();
  const track = createYouTubeDiscoveryTrack({
    videoId: "fixture0001",
    title: "Luz azul",
    channel: "Isla Norte",
    durationMs: 188_000,
    sourceKind: "ytmusic_song",
  });

  try {
    expect(await state().createCustomPlaylist({ name: "Discovery fixture" })).toBe(true);
    const playlistId = state().playlists[0].id;
    state().playTrack(track, [track]);
    state().toggleLikeTrack(track);
    state().addTrackToPlaylist(playlistId, track);
    state().addTrackToPlaylist(playlistId, track);

    expect(state().currentTrack).toEqual(track);
    expect(state().likedTracks[0]).toEqual(track);
    expect(state().playlists.find((playlist) => playlist.id === playlistId)?.tracks).toEqual([track]);
  } finally {
    usePlayerStore.setState(before);
  }
});

describe("storeHelpers", () => {
  it("formats countdown durations cleanly", () => {
    expect(formatCountdown(0)).toBe("0:00");
    expect(formatCountdown(65)).toBe("1:05");
    expect(formatCountdown(3661)).toBe("1:01:01");
  });

  it("moves items without mutating original array", () => {
    const src = ["a", "b", "c", "d"];
    expect(moveItem(src, 3, 1)).toEqual(["a", "d", "b", "c"]);
    expect(src).toEqual(["a", "b", "c", "d"]);
  });

  it("dedupes history and keeps non-deduped back stack bounded", () => {
    const a = makeTrack("a");
    const b = makeTrack("b");
    expect(pushHistory([a, b], b).map((t) => t.id)).toEqual(["b", "a"]);

    let stack = pushBackStack([], { track: a, queueIndex: 0 });
    for (let i = 0; i < 120; i += 1) {
      stack = pushBackStack(stack, { track: makeTrack(`${i}`), queueIndex: i });
    }
    expect(stack.length).toBe(100);
  });
});

describe("playlistUtils filterAndSortTracks", () => {
  const sample = [
    makeTrack("1", { title: "Zebra", artist: "Beta", durationMs: 240_000, playbackCount: 100 }),
    makeTrack("2", { title: "Alpha", artist: "Gamma", durationMs: 120_000, playbackCount: 500 }),
    makeTrack("3", { title: "Middle", artist: "Alpha", durationMs: 300_000, playbackCount: 50, isLocal: true }),
  ];

  it("filters by query and onlyDownloaded", () => {
    expect(
      filterAndSortTracks(sample, {
        query: "alp",
        sortMode: "original",
        onlyDownloaded: false,
        downloadedIds: {},
      }).map((t) => t.id),
    ).toEqual(["2", "3"]);

    expect(
      filterAndSortTracks(sample, {
        query: "",
        sortMode: "original",
        onlyDownloaded: true,
        downloadedIds: { "1": true },
      }).map((t) => t.id),
    ).toEqual(["1", "3"]);
  });

  it("sorts by title, artist, duration, and plays", () => {
    expect(
      filterAndSortTracks(sample, { query: "", sortMode: "title", onlyDownloaded: false, downloadedIds: {} }).map((t) => t.id),
    ).toEqual(["2", "3", "1"]);
    expect(
      filterAndSortTracks(sample, { query: "", sortMode: "artist", onlyDownloaded: false, downloadedIds: {} }).map((t) => t.id),
    ).toEqual(["3", "1", "2"]);
    expect(
      filterAndSortTracks(sample, { query: "", sortMode: "duration", onlyDownloaded: false, downloadedIds: {} }).map((t) => t.id),
    ).toEqual(["3", "1", "2"]);
    expect(
      filterAndSortTracks(sample, { query: "", sortMode: "plays", onlyDownloaded: false, downloadedIds: {} }).map((t) => t.id),
    ).toEqual(["2", "1", "3"]);
  });
});

describe("usePlayerStore shuffle, queue, playNextInQueue, clearQueue, and sleep timer", () => {
  const playlist = {
    id: "pl-1",
    name: "Test",
    tracks: ["1", "2", "3", "4", "5"].map((id) => makeTrack(id)),
    trackCount: 5,
    artworkUrl: null,
    createdAt: Date.now(),
  };
  const s = () => usePlayerStore.getState();

  it("keeps shuffle sequential, previous non-random, and manual queue FIFO", () => {
    s().playPlaylist(playlist, undefined, true);
    const order = s().queue.map((t) => t.id);
    expect(new Set(order).size).toBe(5);

    s().addToQueue(makeTrack("X"));
    s().addToQueue(makeTrack("Y"));
    s().playNextInQueue(makeTrack("Z"));
    expect(s().manualQueueCount).toBe(3);
    expect(s().queue.slice(1, 4).map((t) => t.id)).toEqual(["Z", "X", "Y"]);

    s().playNext(false);
    expect(s().currentTrack?.id).toBe("Z");
    s().playNext(false);
    expect(s().currentTrack?.id).toBe("X");
    s().playNext(false);
    expect(s().currentTrack?.id).toBe("Y");
    s().playNext(false);
    expect(s().currentTrack?.id).toBe(order[1]);

    s().playPrevious();
    expect(s().currentTrack?.id).toBe("Y");
    s().playPrevious();
    expect(s().currentTrack?.id).toBe("X");
    s().playPrevious();
    expect(s().currentTrack?.id).toBe("Z");
    s().playPrevious();
    expect(s().currentTrack?.id).toBe(order[0]);
    expect(s().manualQueueCount).toBe(3);

    s().toggleShuffle();
    expect(s().isShuffled).toBe(false);
    expect(s().queue.slice(s().queueIndex + 1, s().queueIndex + 4).map((t) => t.id)).toEqual([
      "Z",
      "X",
      "Y",
    ]);

    s().clearQueue();
    expect(s().queue.length).toBe(1);
    expect(s().manualQueueCount).toBe(0);
  });

  it("pauses cleanly on sleep timer end_of_track", () => {
    s().playPlaylist(playlist, 0, false);
    s().setSleepTimerEndOfTrack();
    expect(s().sleepTimer.mode).toBe("end_of_track");
    s().playNext(true);
    expect(s().isPlaying).toBe(false);
    expect(s().sleepTimer.mode).toBe("off");
    expect(s().currentTrack?.id).toBe("1");
  });
});
