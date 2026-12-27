import { describe, expect, test } from "bun:test";
import {
  applyListenProgress,
  computeDailyActivity,
  computeSourceBreakdown,
  computeTopArtists,
  computeTopTracks,
  createEmptyListeningStats,
  extractPrimaryArtistName,
  formatListenDuration,
  getLocalDateKey,
  normalizeListeningStats,
} from "../src/stores/slices/statsSlice";
import type { Track } from "../src/types/music";

const sampleTrackA: Track = {
  id: "sc-1",
  title: "leavemealone",
  artist: "Fred again.., Baby Keem",
  artworkUrl: "https://example.com/a.jpg",
  durationMs: 222_000,
  sourcePlatform: "soundcloud",
};

const sampleTrackB: Track = {
  id: "sp-2",
  title: "Delilah",
  artist: "Fred again..",
  artworkUrl: "https://example.com/b.jpg",
  durationMs: 250_000,
  sourcePlatform: "spotify",
};

describe("listeningStats helpers", () => {
  test("accumulates listen time, daily bucket, and counts plays only when flagged", () => {
    const day = new Date(2026, 11, 27, 21, 15, 0);
    let stats = createEmptyListeningStats();

    stats = applyListenProgress(stats, sampleTrackA, 10_000, false, day);
    expect(stats.totalListenMs).toBe(10_000);
    expect(stats.totalPlays).toBe(0);
    expect(stats.hourlyPlays[21]).toBe(0);
    expect(stats.dailyMs[getLocalDateKey(day)]).toBe(10_000);

    stats = applyListenProgress(stats, sampleTrackA, 6_000, true, day);
    expect(stats.totalListenMs).toBe(16_000);
    expect(stats.totalPlays).toBe(1);
    expect(stats.hourlyPlays[21]).toBe(1);
    expect(stats.tracks["sc-1"].playCount).toBe(1);
    expect(stats.tracks["sc-1"].totalListenMs).toBe(16_000);
  });

  test("groups top artists by primary artist name and sorts top tracks and sources", () => {
    const day = new Date(2026, 11, 27, 14, 0, 0);
    let stats = createEmptyListeningStats();
    stats = applyListenProgress(stats, sampleTrackA, 120_000, true, day);
    stats = applyListenProgress(stats, sampleTrackB, 180_000, true, day);
    stats = applyListenProgress(stats, sampleTrackB, 180_000, true, day);

    expect(extractPrimaryArtistName("Fred again.., Baby Keem")).toBe("Fred again..");
    expect(extractPrimaryArtistName("Daft Punk feat. Pharrell")).toBe("Daft Punk");

    const topArtists = computeTopArtists(stats, 5);
    expect(topArtists.length).toBe(1);
    expect(topArtists[0].artist).toBe("Fred again..");
    expect(topArtists[0].playCount).toBe(3);
    expect(topArtists[0].totalListenMs).toBe(480_000);

    const topTracks = computeTopTracks(stats, 5);
    expect(topTracks[0].trackId).toBe("sp-2");
    expect(topTracks[1].trackId).toBe("sc-1");

    const sources = computeSourceBreakdown(stats);
    expect(sources[0].platform).toBe("spotify");
    expect(sources[0].totalListenMs).toBe(360_000);
    expect(sources[1].platform).toBe("soundcloud");
    expect(sources[1].totalListenMs).toBe(120_000);

    const daily = computeDailyActivity(stats, 14, day);
    expect(daily.length).toBe(14);
    expect(daily[13].ms).toBe(480_000);
    expect(daily[0].ms).toBe(0);
  });

  test("normalizes corrupt persisted data and formats listen durations", () => {
    const normalized = normalizeListeningStats({
      totalListenMs: -5,
      totalPlays: "abc",
      tracks: { bad: { artist: "no title" } },
      hourlyPlays: [2, -1],
    });
    expect(normalized.totalListenMs).toBe(0);
    expect(normalized.totalPlays).toBe(0);
    expect(Object.keys(normalized.tracks).length).toBe(0);
    expect(normalized.hourlyPlays.length).toBe(24);
    expect(normalized.hourlyPlays[0]).toBe(2);
    expect(normalized.hourlyPlays[1]).toBe(0);

    expect(formatListenDuration(0)).toBe("0 min");
    expect(formatListenDuration(25_000)).toBe("< 1 min");
    expect(formatListenDuration(15 * 60_000)).toBe("15 min");
    expect(formatListenDuration(2 * 3_600_000)).toBe("2h");
    expect(formatListenDuration((2 * 60 + 34) * 60_000)).toBe("2h 34m");
  });
});
