import type { TranslationKey } from "../i18n";
import type { DownloadedTrackEntry } from "../services/integrations";
import type { ListeningStats, Track, YouTubeCandidate } from "../types/music";
import { extractPrimaryArtistName } from "../stores/slices/statsSlice";

export const discoveryGenres: { label: TranslationKey; query: string; tags: string[] }[] = [
  { label: "home.genrePop", query: "pop songs", tags: ["pop"] },
  { label: "home.genreLatin", query: "canciones latinas reggaetón", tags: ["latin", "latino", "reggaeton", "dembow", "bachata", "salsa", "cumbia"] },
  { label: "home.genreHipHop", query: "hip hop rap songs", tags: ["hip hop", "hiphop", "rap", "trap"] },
  { label: "home.genreElectronic", query: "electronic music songs", tags: ["electronic", "electronica", "edm", "techno", "dance"] },
  { label: "home.genreRock", query: "rock songs", tags: ["rock", "metal", "punk"] },
  { label: "home.genreIndie", query: "indie alternative songs", tags: ["indie", "alternative", "alternativo"] },
  { label: "home.genreHouse", query: "deep house tracks", tags: ["house"] },
  { label: "home.genreRnb", query: "r&b soul songs", tags: ["r b", "rnb", "rhythm and blues", "soul"] },
  { label: "home.genreLofi", query: "lofi chill tracks", tags: ["lo fi", "lofi"] },
];

function normalize(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function cleanTitle(title: string) {
  return normalize(title.replace(/\s*[[\(](?:official\s+(?:music\s+)?(?:video|audio)|video oficial|audio oficial|lyrics?|letra|official visualizer)[\])]/gi, ""));
}

function musicKey(title: string, artist: string) {
  const performer = normalize(artist.replace(/\s*-\s*topic$/i, ""));
  const creditedTitle = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  const name = creditedTitle && normalize(creditedTitle[1]) === performer ? creditedTitle[2] : title;
  return JSON.stringify([cleanTitle(name), performer]);
}

export function getPlayableLibrary(tracks: Track[], downloads: Record<string, DownloadedTrackEntry> = {}): Track[] {
  const tracksByPath = new Map<string, Track>();
  for (const track of tracks) {
    const path = track.isLocal ? track.localPath : downloads[track.id]?.filePath;
    if (!path || tracksByPath.has(path)) continue;
    tracksByPath.set(path, track.isLocal ? track : { ...track, isLocal: true, localPath: path, sourcePlatform: "local" });
  }
  return Array.from(tracksByPath.values());
}

export function createYouTubeDiscoveryTrack(song: YouTubeCandidate): Track {
  return {
    id: `yt-${song.videoId}`,
    title: song.title,
    artist: song.channel,
    album: song.album,
    artworkUrl: song.thumbnailUrl,
    durationMs: song.durationMs,
    permalinkUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(song.videoId)}`,
    sourcePlatform: "youtube",
    youtubeVideoId: song.videoId,
    strictYouTubeVideoId: true,
  };
}

function genreFor(raw: string) {
  const genre = ` ${normalize(raw)} `;
  // Prefer the most specific tag when a label contains more than one genre.
  const hits = discoveryGenres.flatMap((entry) => entry.tags
    .filter((tag) => genre.includes(` ${tag} `))
    .map((tag) => ({ entry, length: tag.length })));
  return hits.sort((a, b) => b.length - a.length)[0]?.entry;
}

export function listeningPreferences(stats: ListeningStats, history: Track[], library: Track[]) {
  const tracksById = new Map([...history, ...library].map((track) => [track.id, track]));
  const artists = new Map<string, { name: string; weight: number }>();
  const genres = new Map<string, { name: string; weight: number }>();
  const heard = new Set(history.map((track) => musicKey(track.title, track.artist)));

  function addTrack(artist: string, genre: string | undefined | null, weight: number) {
    const name = extractPrimaryArtistName(artist);
    const key = normalize(name);
    if (key && key !== "archivo local" && key !== "unknown artist") {
      artists.set(key, { name, weight: (artists.get(key)?.weight ?? 0) + weight });
    }
    const tag = genre?.trim();
    if (!tag) return;
    const category = genreFor(tag)?.query ?? tag;
    const genreKey = normalize(category);
    if (!genreKey) return;
    genres.set(genreKey, { name: category, weight: (genres.get(genreKey)?.weight ?? 0) + weight });
  }

  for (const entry of Object.values(stats.tracks)) {
    if (entry.totalListenMs <= 0 && entry.playCount <= 0) continue;
    heard.add(musicKey(entry.title, entry.artist));
    addTrack(entry.artist, entry.genre ?? tracksById.get(entry.trackId)?.genre,
      1 + entry.playCount * 2 + entry.totalListenMs / 180_000);
  }
  for (const [index, track] of history.slice(0, 8).entries()) {
    addTrack(track.artist, track.genre ?? tracksById.get(track.id)?.genre, 1 / (1 + index));
  }

  const favoriteArtists = [...artists.values()].sort((a, b) => b.weight - a.weight);
  const favoriteGenre = [...genres.values()].sort((a, b) => b.weight - a.weight)[0]?.name;
  return { favoriteArtists, favoriteGenre, heard };
}

export function recommendLocalTracks(tracks: Track[], preferences: ReturnType<typeof listeningPreferences>) {
  const artistWeights = new Map(preferences.favoriteArtists.map((artist) => [normalize(artist.name), artist.weight]));
  return tracks.flatMap((track) => {
    if (preferences.heard.has(musicKey(track.title, track.artist))) return [];
    const artistWeight = artistWeights.get(normalize(extractPrimaryArtistName(track.artist))) ?? 0;
    const genre = track.genre && (genreFor(track.genre)?.query ?? track.genre);
    const genreMatches = genre && preferences.favoriteGenre && normalize(genre) === normalize(preferences.favoriteGenre);
    const score = artistWeight + (genreMatches ? 2 : 0);
    return score ? [{ track, score }] : [];
  }).sort((a, b) => b.score - a.score).slice(0, 8).map(({ track }) => track);
}

export function selectRecommendations(songs: YouTubeCandidate[], heard: Set<string>) {
  const seen = new Set(heard);
  return songs.filter(song => {
    const id = musicKey(song.title, song.channel);
    if (song.durationMs > 12 * 60_000 || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
