import type { PersistStorage, StorageValue } from "zustand/middleware";
import {
  loadLibraryStateFile,
  saveLibraryStateFile,
} from "../services/integrations";
import { isTauriRuntime } from "./storeHelpers";
import type { PlayerState } from "./usePlayerStore";

export type PersistedPlayerState = Pick<
  PlayerState,
  | "playlists"
  | "localTracks"
  | "likedTracks"
  | "history"
  | "volume"
  | "lastNonZeroVolume"
  | "repeatMode"
  | "isShuffled"
  | "isQueueOpen"
  | "settings"
  | "matchEngineVersion"
  | "pinnedYouTubeVersions"
  | "pinnedLyrics"
  | "lyricOffsets"
  | "syncConfig"
  | "pairedDevices"
  | "deletedPlaylists"
  | "deletedLikes"
  | "dismissedUpdateVersion"
  | "mcpConfig"
  | "listeningStats"
>;

// Keep only these preferences in a short-lived recovery record. The library
// and connection credentials stay in the native file.
const preferenceKeys = ["settings", "volume", "lastNonZeroVolume", "repeatMode", "isShuffled", "isQueueOpen"] as const;

function preferences(state: Partial<PersistedPlayerState>) {
  return Object.fromEntries(preferenceKeys.filter(k => state[k] !== undefined).map(k => [k, state[k]]));
}

function hasPersistedStateChanged(
  prev: Record<string, unknown> | null,
  next: Record<string, unknown>,
): boolean {
  if (prev === null) return true;
  const keys = Object.keys(next);
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (!Object.is(prev[key], next[key])) {
      return true;
    }
  }
  return false;
}

export function createSmartPersistStorage(): PersistStorage<PersistedPlayerState> {
  let lastState: Record<string, unknown> | null = null;
  let pending: {
    name: string;
    value: StorageValue<PersistedPlayerState>;
  } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let listenersAttached = false;
  let saving = false;
  let revision = 0;
  let readFailed = false;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (saving || !pending || readFailed) return;
    const item = pending;
    const current = revision;
    pending = null;
    try {
      const serialized = JSON.stringify(item.value);
      if (isTauriRuntime()) {
        saving = true;
        void saveLibraryStateFile(serialized).then(() => {
          if (revision === current) window.localStorage.removeItem(item.name + ":pending");
        }).catch(() => {
          // Leave the recovery record for the next launch.
        }).finally(() => {
          saving = false;
          if (pending && timer === null) flush();
        });
      } else {
        window.localStorage.setItem(item.name, serialized);
      }
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  };

  const ensureFlushListeners = () => {
    if (listenersAttached || typeof window === "undefined") return;
    listenersAttached = true;
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) flush();
    });
  };

  return {
    getItem: async (name) => {
      if (typeof window === "undefined") return null;
      readFailed = false;
      try {
        let raw: string | null = null;
        let migrateLegacy = false;
        if (isTauriRuntime()) {
          raw = await loadLibraryStateFile();
          if (!raw) {
            // One-time transparent migration from legacy WebView2 localStorage
            raw = window.localStorage.getItem(name);
            migrateLegacy = Boolean(raw);
          }
        } else {
          raw = window.localStorage.getItem(name);
        }
        let saved: Record<string, unknown> | null = null;
        if (isTauriRuntime()) {
          try {
            const recovery = window.localStorage.getItem(name + ":pending");
            if (recovery) saved = preferences(JSON.parse(recovery));
          } catch { /* Invalid recovery data must not hide a valid library. */ }
        }
        if (!raw && !saved) return null;
        const parsed = (raw ? JSON.parse(raw) : { state: {}, version: 0 }) as StorageValue<PersistedPlayerState>;
        if (!parsed?.state || typeof parsed.state !== "object" || Array.isArray(parsed.state)) {
          throw new Error("Invalid library state");
        }
        if (saved) Object.assign(parsed.state, saved);
        lastState = { ...parsed.state };
        if (migrateLegacy || saved) {
          try {
            await saveLibraryStateFile(JSON.stringify(parsed));
            if (migrateLegacy) window.localStorage.removeItem(name);
            if (saved) window.localStorage.removeItem(name + ":pending");
          } catch { /* Keep the original record until a native save succeeds. */ }
        }
        return parsed;
      } catch {
        // Do not overwrite an unreadable library with a new, empty one.
        readFailed = true;
        return null;
      }
    },
    setItem: (name, value) => {
      if (typeof window === "undefined" || readFailed) return;
      ensureFlushListeners();
      const nextState = value.state as unknown as Record<string, unknown>;
      if (!hasPersistedStateChanged(lastState, nextState)) {
        return;
      }
      revision++;
      if (isTauriRuntime() && preferenceKeys.some(key => !Object.is(lastState?.[key], nextState[key]))) {
        try {
          window.localStorage.setItem(name + ":pending", JSON.stringify(preferences(value.state)));
        } catch { /* The normal native save still works without Web Storage. */ }
      }
      lastState = { ...nextState };
      pending = { name, value };
      // Bound the wait even while a slider or playback statistics keep changing.
      if (timer === null) timer = setTimeout(flush, 450);
    },
    removeItem: (name) => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending = null;
      revision++;
      lastState = null;
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(name);
        window.localStorage.removeItem(name + ":pending");
      }
    },
  };
}
