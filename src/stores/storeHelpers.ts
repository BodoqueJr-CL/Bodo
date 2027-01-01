import { resolveYouTubeAudioStream } from "../services/soundcloud";
import type {
  AudioQuality,
  PinnedYouTubeVersion,
  Track,
} from "../types/music";

const prefetchInFlight = new Set<string>();

export interface BackStackEntry {
  track: Track;
  queueIndex: number;
  wasManual?: boolean;
}

export type SleepTimerMode = "off" | "duration" | "end_of_track";

export interface SleepTimerState {
  mode: SleepTimerMode;
  endsAtMs: number | null;
  remainingSec: number;
}

export function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function moveItem<T>(list: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length
  ) {
    return list;
  }
  const copy = [...list];
  const [moved] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, moved);
  return copy;
}

export function pushHistory(history: Track[], track: Track): Track[] {
  const deduped = history.filter((t) => t.id !== track.id);
  return [track, ...deduped].slice(0, 50);
}

export function pushBackStack(
  stack: BackStackEntry[],
  entry: BackStackEntry,
): BackStackEntry[] {
  return [...stack, entry].slice(-100);
}

export function applyPinnedToTrack(
  track: Track,
  pinnedMap: Record<string, PinnedYouTubeVersion>,
): Track {
  const pinned = pinnedMap[track.id];
  if (!pinned?.videoId) return track;
  if (track.youtubeVideoId === pinned.videoId && track.youtubeVideoPinned) {
    return track;
  }
  return {
    ...track,
    youtubeVideoId: pinned.videoId,
    youtubeVideoPinned: true,
  };
}

export function formatErrorMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function prefetchUpcomingTrack(
  queue: Track[],
  currentIndex: number,
  audioQuality: AudioQuality,
  onResolvedVideoId: (trackId: string, videoId: string) => void,
) {
  const upcoming = queue[currentIndex + 1];
  if (
    !upcoming ||
    upcoming.isLocal ||
    !(
      upcoming.sourcePlatform === "spotify" ||
      upcoming.sourcePlatform === "youtube" ||
      Boolean(upcoming.youtubeVideoId)
    )
  ) {
    return;
  }
  const key = `${upcoming.id}:${audioQuality}`;
  if (prefetchInFlight.has(key)) return;
  prefetchInFlight.add(key);
  void resolveYouTubeAudioStream(
    upcoming.title,
    upcoming.artist,
    upcoming.durationMs,
    upcoming.youtubeVideoId ?? null,
    audioQuality,
    false,
    upcoming.strictYouTubeVideoId,
  )
    .then((result) => {
      if (result.videoId) {
        onResolvedVideoId(upcoming.id, result.videoId);
      }
    })
    .catch(() => {})
    .finally(() => {
      prefetchInFlight.delete(key);
    });
}

export function preserveCachedYouTubeIds(
  incoming: Track[],
  existing?: Track[],
  pinnedMap?: Record<string, PinnedYouTubeVersion>,
): Track[] {
  const cached = new Map<string, { videoId: string; pinned?: boolean }>();
  if (existing) {
    for (const t of existing) {
      if (t.youtubeVideoId) {
        cached.set(t.id, {
          videoId: t.youtubeVideoId,
          pinned: t.youtubeVideoPinned,
        });
      }
    }
  }
  return incoming.map((t) => {
    const pinned = pinnedMap?.[t.id];
    if (pinned?.videoId) {
      return {
        ...t,
        youtubeVideoId: pinned.videoId,
        youtubeVideoPinned: true,
      };
    }
    if (t.youtubeVideoId) return t;
    const entry = cached.get(t.id);
    return entry
      ? {
          ...t,
          youtubeVideoId: entry.videoId,
          youtubeVideoPinned: entry.pinned,
        }
      : t;
  });
}
