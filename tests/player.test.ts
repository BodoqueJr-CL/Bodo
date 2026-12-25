import { describe, expect, it, mock } from "bun:test";
import { filterAndSortTracks } from "../src/components/playlistUtils";
import { formatCountdown, moveItem, pushBackStack, pushHistory } from "../src/stores/storeHelpers";
import type { Track } from "../src/types/music";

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

mock.module("../src/services/audioEngine", () => ({
  audioEngine: {
    init: () => {},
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

mock.module("@tauri-apps/api/core", () => ({
  invoke: async () => null,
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
