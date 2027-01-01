import { expect, test } from "bun:test";
import { applyListenProgress, createEmptyListeningStats, normalizeListeningStats } from "../src/stores/slices/statsSlice";
import type { Track, YouTubeCandidate } from "../src/types/music";
import {
  createYouTubeDiscoveryTrack, getPlayableLibrary, listeningPreferences,
  recommendLocalTracks, selectRecommendations,
} from "../src/utils/musicDiscovery";

const fixture: Track = {
  id: "library-one", title: "Luz azul", artist: "Isla Norte", genre: "Indie rock",
  isLocal: true, localPath: "library-one.wav", durationMs: 185_000,
};

const catalogSong: YouTubeCandidate = {
  videoId: "fixture0001", title: "Isla Norte - Luz azul (Official Audio)",
  channel: "Isla Norte - Topic", durationMs: 188_000, sourceKind: "ytmusic_song",
};

test("a discovery song becomes a playable YouTube track without a local match", () => {
  expect(createYouTubeDiscoveryTrack(catalogSong)).toMatchObject({
    id: `yt-${catalogSong.videoId}`,
    title: catalogSong.title,
    artist: catalogSong.channel,
    durationMs: catalogSong.durationMs,
    sourcePlatform: "youtube",
    youtubeVideoId: catalogSong.videoId,
    strictYouTubeVideoId: true,
  });
});

test("the playable library keeps local and downloaded audio", () => {
  const remote = createYouTubeDiscoveryTrack(catalogSong);
  expect(getPlayableLibrary([fixture, remote])).toEqual([fixture]);
  expect(getPlayableLibrary([fixture, remote], {
    [remote.id]: { filePath: "saved.wav", sizeBytes: 2000, format: "WAV", bitrateKbps: 1440, downloadedAt: 1 },
  })).toEqual([fixture, { ...remote, isLocal: true, localPath: "saved.wav", sourcePlatform: "local" }]);
});

test("prior listening suggests the favorite artist and genre while skipping listened tracks", () => {
  const stats = normalizeListeningStats(applyListenProgress(createEmptyListeningStats(), fixture, 175_000, true));
  expect(stats.tracks[fixture.id].genre).toBe("Indie rock");
  const nextTrack = { ...fixture, id: "library-two", title: "Otra luz" };
  const sameGenre = { ...fixture, id: "library-three", title: "Costa", artist: "Faro", genre: "Indie" };
  const preferences = listeningPreferences(stats, [fixture], [nextTrack, sameGenre]);
  expect(preferences.favoriteArtists[0].name).toBe(fixture.artist);
  expect(preferences.favoriteGenre).toBe("indie alternative songs");
  expect(recommendLocalTracks([fixture, sameGenre, nextTrack], preferences)).toEqual([nextTrack, sameGenre]);
  expect(selectRecommendations([catalogSong], preferences.heard)).toEqual([]);
});
