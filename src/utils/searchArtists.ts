import type { ArtistSummary, SearchResults, Track } from "../types/music";
import type { YouTubeDiscovery } from "../services/homeDiscovery";
import { createYouTubeDiscoveryTrack } from "./musicDiscovery";

export interface ArtistHit {
  artist: ArtistSummary;
  catalogTracks?: Track[];
  exact: boolean;
}

function key(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function creditMatches(credit: string, name: string) {
  const clean = credit.replace(/\s*-\s*topic$/i, "");
  return key(clean) === name || clean.split(/,|;|\s+(?:&|feat\.?|ft\.?|featuring|x)\s+/i)
    .some(part => key(part) === name);
}

// A username is the public stage name on SoundCloud. full_name can be the
// artist's legal name. A matching track owner is evidence when counts are absent.
export function searchArtists(query: string, youtube: YouTubeDiscovery | null, sc: SearchResults | null, browsing = false): ArtistHit[] {
  const q = key(query);
  if (!q && !browsing) return [];
  const rank = (value: string) => {
    const name = key(value);
    if (!name) return 0;
    if (browsing) return 1;
    if (name === q || name.replace(/ /g, "") === q.replace(/ /g, "")) return 4;
    if (name.startsWith(q)) return 3;
    return name.includes(" " + q) ? 2 : 0;
  };
  const hits: (ArtistHit & { score: number; match: number })[] = [];
  for (const channel of youtube?.artists ?? []) {
    const match = rank(channel.name);
    if (!match) continue;
    const name = key(channel.name);
    const catalogTracks = (youtube?.songs ?? []).filter(song => creditMatches(song.channel, name))
      .map(createYouTubeDiscoveryTrack);
    if (!catalogTracks.length) continue;
    hits.push({
      match, exact: match === 4, score: 3 + Math.log2(catalogTracks.length + 1), catalogTracks,
      artist: {
        id: "yt:" + channel.id, name: channel.name, username: channel.name,
        verified: false, avatarUrl: channel.thumbnailUrl,
        permalinkUrl: "https://music.youtube.com/channel/" + channel.id,
      },
    });
  }
  for (const profile of sc?.artists ?? []) {
    const username = rank(profile.username), fullName = rank(profile.name);
    const match = Math.max(username, fullName);
    if (!match || profile.trackCount === 0) continue;
    const path = profile.permalinkUrl.replace(/\/+$/, "") + "/";
    const owned = sc?.tracks.filter(track => track.permalinkUrl?.startsWith(path)).length ?? 0;
    if (!(profile.trackCount && profile.trackCount > 0) && !owned) continue;
    const name = username >= fullName ? profile.username : profile.name;
    hits.push({
      artist: { ...profile, name }, match, exact: match === 4,
      score: (profile.verified ? 8 : 0) + Math.log2(owned + 1) + Math.log10(1 + (profile.followersCount ?? 0)) * .5,
    });
  }
  hits.sort((a, b) => b.match - a.match || b.score - a.score);
  const seen = new Set<string>();
  return hits.filter(hit => {
    if (hits[0].exact && !hit.exact) return false;
    const id = key(hit.artist.name).replace(/ /g, "");
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
