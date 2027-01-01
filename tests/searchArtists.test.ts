import { expect, test } from "bun:test";
import type { ArtistSummary, SearchResults } from "../src/types/music";
import type { YouTubeDiscovery } from "../src/services/homeDiscovery";
import { searchArtists } from "../src/utils/searchArtists";
import { selectRecommendations } from "../src/utils/musicDiscovery";

const profile = (username: string, extra: Partial<ArtistSummary> = {}): ArtistSummary => ({
  id: username, name: username, username, trackCount: 5, verified: false,
  permalinkUrl: "https://soundcloud.com/" + username, ...extra,
});
const sc = (...artists: ArtistSummary[]): SearchResults => ({ artists, tracks: [], playlists: [] });
const catalog: YouTubeDiscovery = {
  artists: [{ name: "DVRST", id: "channel" }, { name: "DVRST archive", id: "empty" }],
  songs: [{ title: "Fixture", channel: "DVRST, Artist B", videoId: "fixture0001", durationMs: 120000, sourceKind: "ytmusic_song" }],
};

test("one artist across catalogs, without empty accounts or partial and unrelated names", () => {
  const cloud = sc(profile("DVRST", { name: "Valera Zaitsev", followersCount: 64700 }),
    profile("dvrst", { verified: true, trackCount: 0 }), profile("DVRST archive"), profile("Your Obsession"));
  const hits = searchArtists("  dvRst ", catalog, cloud);
  expect(hits.map(hit => hit.artist.name)).toEqual(["DVRST"]);
  expect(hits[0].catalogTracks?.map(track => track.id)).toEqual(["yt-fixture0001"]);
  expect(searchArtists("DVRST", null, cloud).map(hit => hit.artist.name)).toEqual(["DVRST"]);
});

test("a missing track count requires a song owned by this particular profile", () => {
  const cloud = sc(profile("Nova", { trackCount: null }), profile("NovaTwo", { trackCount: null }));
  cloud.tracks.push({ id: "a", title: "Test", artist: "Nova", durationMs: 2000, permalinkUrl: "https://soundcloud.com/NovaTwo/song" });
  expect(searchArtists("nova", null, cloud).map(hit => hit.artist.name)).toEqual(["NovaTwo"]);
});

test("name matching handles accents and punctuation and favors verified artists with music", () => {
  const cloud = sc(profile("ISA SOL"), profile("Ísa-Sol", { verified: true }), profile("Solista"));
  expect(searchArtists("isa sol", null, cloud).map(hit => hit.artist.name)).toEqual(["Ísa-Sol"]);
  expect(searchArtists("   ", catalog, cloud)).toEqual([]);
  expect(searchArtists("dvrst", { songs: null, artists: catalog.artists }, null)).toEqual([]);
});

test("home only recommends credited artists and deduplicates equivalent releases", () => {
  expect(searchArtists("", catalog, null, true).map(hit => hit.artist.name)).toEqual(["DVRST"]);
  const song = catalog.songs![0];
  const alternate = { ...song, videoId: "fixture0002", title: "Fixture (Official Audio)" };
  expect(selectRecommendations([song, alternate], new Set())).toEqual([song]);
});
