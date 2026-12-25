import type { Track } from "../types/music";

export type PlaylistSortMode =
  | "original"
  | "title"
  | "artist"
  | "duration"
  | "plays";

export function filterAndSortTracks(
  tracks: Track[],
  options: {
    query: string;
    sortMode: PlaylistSortMode;
    onlyDownloaded: boolean;
    downloadedIds: Record<string, unknown>;
  },
): Track[] {
  const q = options.query.trim().toLowerCase();
  let result = tracks;

  if (options.onlyDownloaded) {
    result = result.filter(
      (t) => t.isLocal || Boolean(options.downloadedIds[t.id]),
    );
  }

  if (q.length > 0) {
    result = result.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q),
    );
  }

  if (options.sortMode === "original") {
    return result;
  }

  const sorted = [...result];
  switch (options.sortMode) {
    case "title":
      sorted.sort((a, b) => a.title.localeCompare(b.title));
      break;
    case "artist":
      sorted.sort((a, b) => a.artist.localeCompare(b.artist));
      break;
    case "duration":
      sorted.sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0));
      break;
    case "plays":
      sorted.sort((a, b) => (b.playbackCount || 0) - (a.playbackCount || 0));
      break;
  }
  return sorted;
}
