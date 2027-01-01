import type { StateCreator } from "zustand/vanilla";
import { tRuntime } from "../../i18n";
import type { ListeningStats, Track, TrackListenStat } from "../../types/music";
import type { PlayerState } from "../usePlayerStore";

const MAX_TRACK_STATS = 300;
const MAX_DAILY_BUCKETS = 90;

export function createEmptyListeningStats(): ListeningStats {
  return {
    totalListenMs: 0,
    totalPlays: 0,
    tracks: {},
    dailyMs: {},
    hourlyPlays: Array.from({ length: 24 }, () => 0),
    firstRecordedAt: null,
  };
}

export function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function normalizeListeningStats(raw: unknown): ListeningStats {
  const empty = createEmptyListeningStats();
  if (!raw || typeof raw !== "object") return empty;
  const obj = raw as Partial<ListeningStats>;

  const hourly = Array.from({ length: 24 }, (_, idx) => {
    const val = Array.isArray(obj.hourlyPlays) ? Number(obj.hourlyPlays[idx]) : 0;
    return Number.isFinite(val) && val > 0 ? Math.floor(val) : 0;
  });

  const tracks: Record<string, TrackListenStat> = {};
  if (obj.tracks && typeof obj.tracks === "object") {
    for (const [id, entry] of Object.entries(obj.tracks)) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Partial<TrackListenStat>;
      if (!e.title || typeof e.title !== "string") continue;
      tracks[id] = {
        trackId: e.trackId || id,
        title: e.title,
        artist: typeof e.artist === "string" && e.artist.trim() ? e.artist : "—",
        artworkUrl: e.artworkUrl ?? null,
        genre: typeof e.genre === "string" ? e.genre : null,
        sourcePlatform: e.sourcePlatform ?? null,
        playCount: Number.isFinite(Number(e.playCount)) ? Math.max(0, Math.floor(Number(e.playCount))) : 0,
        totalListenMs: Number.isFinite(Number(e.totalListenMs)) ? Math.max(0, Math.floor(Number(e.totalListenMs))) : 0,
        lastPlayedAt: Number.isFinite(Number(e.lastPlayedAt)) ? Number(e.lastPlayedAt) : 0,
      };
    }
  }

  const dailyMs: Record<string, number> = {};
  if (obj.dailyMs && typeof obj.dailyMs === "object") {
    for (const [k, v] of Object.entries(obj.dailyMs)) {
      const n = Number(v);
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(n) && n > 0) {
        dailyMs[k] = Math.floor(n);
      }
    }
  }

  return {
    totalListenMs: Number.isFinite(Number(obj.totalListenMs))
      ? Math.max(0, Math.floor(Number(obj.totalListenMs)))
      : 0,
    totalPlays: Number.isFinite(Number(obj.totalPlays))
      ? Math.max(0, Math.floor(Number(obj.totalPlays)))
      : 0,
    tracks,
    dailyMs,
    hourlyPlays: hourly,
    firstRecordedAt:
      typeof obj.firstRecordedAt === "number" && Number.isFinite(obj.firstRecordedAt)
        ? obj.firstRecordedAt
        : null,
  };
}

export function applyListenProgress(
  stats: ListeningStats,
  track: Track,
  deltaMs: number,
  countPlay: boolean,
  now = new Date(),
): ListeningStats {
  const safeDelta = Number.isFinite(deltaMs) && deltaMs > 0 ? Math.floor(deltaMs) : 0;
  if (safeDelta === 0 && !countPlay) return stats;

  const nowMs = now.getTime();
  const dateKey = getLocalDateKey(now);
  const hour = now.getHours();

  const prevEntry = stats.tracks[track.id];
  const nextEntry: TrackListenStat = {
    trackId: track.id,
    title: track.title,
    artist: track.artist,
    artworkUrl: track.artworkUrl ?? prevEntry?.artworkUrl ?? null,
    genre: track.genre ?? prevEntry?.genre ?? null,
    sourcePlatform:
      track.sourcePlatform ?? (track.isLocal ? "local" : prevEntry?.sourcePlatform ?? "soundcloud"),
    playCount: (prevEntry?.playCount ?? 0) + (countPlay ? 1 : 0),
    totalListenMs: (prevEntry?.totalListenMs ?? 0) + safeDelta,
    lastPlayedAt: nowMs,
  };

  const nextTracks: Record<string, TrackListenStat> = {
    ...stats.tracks,
    [track.id]: nextEntry,
  };

  const trackEntries = Object.entries(nextTracks);
  if (trackEntries.length > MAX_TRACK_STATS) {
    trackEntries.sort(
      (a, b) =>
        b[1].playCount - a[1].playCount ||
        b[1].totalListenMs - a[1].totalListenMs ||
        b[1].lastPlayedAt - a[1].lastPlayedAt,
    );
    const trimmed: Record<string, TrackListenStat> = {};
    for (const [k, v] of trackEntries.slice(0, MAX_TRACK_STATS)) {
      trimmed[k] = v;
    }
    for (const k of Object.keys(nextTracks)) {
      if (!(k in trimmed)) delete nextTracks[k];
    }
  }

  const nextDailyMs: Record<string, number> = {
    ...stats.dailyMs,
    [dateKey]: (stats.dailyMs[dateKey] ?? 0) + safeDelta,
  };
  const dailyKeys = Object.keys(nextDailyMs).sort();
  if (dailyKeys.length > MAX_DAILY_BUCKETS) {
    for (const oldKey of dailyKeys.slice(0, dailyKeys.length - MAX_DAILY_BUCKETS)) {
      delete nextDailyMs[oldKey];
    }
  }

  const nextHourly =
    stats.hourlyPlays.length === 24
      ? [...stats.hourlyPlays]
      : Array.from({ length: 24 }, (_, i) => stats.hourlyPlays[i] ?? 0);
  if (countPlay && hour >= 0 && hour < 24) {
    nextHourly[hour] = (nextHourly[hour] ?? 0) + 1;
  }

  return {
    totalListenMs: stats.totalListenMs + safeDelta,
    totalPlays: stats.totalPlays + (countPlay ? 1 : 0),
    tracks: nextTracks,
    dailyMs: nextDailyMs,
    hourlyPlays: nextHourly,
    firstRecordedAt: stats.firstRecordedAt ?? nowMs,
  };
}

export interface TopArtistStat {
  artist: string;
  playCount: number;
  totalListenMs: number;
  artworkUrl: string | null;
  trackCount: number;
}

export function extractPrimaryArtistName(raw: string): string {
  return raw
    .split(/,|&|\b(?:feat\.?|ft\.?|featuring|with|vs\.?|x)\b/i)[0]
    .trim() || raw.trim();
}

export function computeTopArtists(stats: ListeningStats, limit = 8): TopArtistStat[] {
  const map = new Map<string, TopArtistStat>();
  for (const entry of Object.values(stats.tracks)) {
    const primary = extractPrimaryArtistName(entry.artist);
    if (!primary || primary === "—") continue;
    const key = primary.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.playCount += entry.playCount;
      existing.totalListenMs += entry.totalListenMs;
      existing.trackCount += 1;
      if (!existing.artworkUrl && entry.artworkUrl) {
        existing.artworkUrl = entry.artworkUrl;
      }
    } else {
      map.set(key, {
        artist: primary,
        playCount: entry.playCount,
        totalListenMs: entry.totalListenMs,
        artworkUrl: entry.artworkUrl ?? null,
        trackCount: 1,
      });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.totalListenMs - a.totalListenMs || b.playCount - a.playCount)
    .slice(0, limit);
}

export function computeTopTracks(stats: ListeningStats, limit = 10): TrackListenStat[] {
  return Object.values(stats.tracks)
    .filter((tr) => tr.playCount > 0 || tr.totalListenMs > 5000)
    .sort((a, b) => b.playCount - a.playCount || b.totalListenMs - a.totalListenMs)
    .slice(0, limit);
}

export function computeDailyActivity(
  stats: ListeningStats,
  days = 14,
  now = new Date(),
): { dateKey: string; label: string; ms: number }[] {
  const out: { dateKey: string; label: string; ms: number }[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = getLocalDateKey(d);
    const label = `${d.getDate()}/${d.getMonth() + 1}`;
    out.push({
      dateKey: key,
      label,
      ms: stats.dailyMs[key] ?? 0,
    });
  }
  return out;
}

export function computeSourceBreakdown(
  stats: ListeningStats,
): { platform: string; playCount: number; totalListenMs: number }[] {
  const map = new Map<string, { platform: string; playCount: number; totalListenMs: number }>();
  for (const entry of Object.values(stats.tracks)) {
    const platform = entry.sourcePlatform || "soundcloud";
    const cur = map.get(platform);
    if (cur) {
      cur.playCount += entry.playCount;
      cur.totalListenMs += entry.totalListenMs;
    } else {
      map.set(platform, {
        platform,
        playCount: entry.playCount,
        totalListenMs: entry.totalListenMs,
      });
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => b.totalListenMs - a.totalListenMs || b.playCount - a.playCount,
  );
}

export function formatListenDuration(ms: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  if (safeMs > 0 && safeMs < 60_000) return "< 1 min";
  const totalMinutes = Math.floor(safeMs / 60_000);
  if (totalMinutes === 0) return "0 min";
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours === 0) return `${mins} min`;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export type StatsSlice = Pick<
  PlayerState,
  "listeningStats" | "recordListenProgress" | "resetListeningStats"
>;

export const createStatsSlice: StateCreator<
  PlayerState,
  [],
  [],
  StatsSlice
> = (set, get) => ({
  listeningStats: createEmptyListeningStats(),

  recordListenProgress: (track, deltaMs, countPlay) => {
    set((state) => ({
      listeningStats: applyListenProgress(
        state.listeningStats,
        track,
        deltaMs,
        countPlay,
      ),
    }));
  },

  resetListeningStats: () => {
    set({ listeningStats: createEmptyListeningStats() });
    get().showToast(tRuntime("stats.resetDone"), "info");
  },
});
