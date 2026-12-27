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

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (!pending) return;
    const item = pending;
    pending = null;
    try {
      const serialized = JSON.stringify(item.value);
      if (isTauriRuntime()) {
        void saveLibraryStateFile(serialized).catch(() => {});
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
      try {
        let raw: string | null = null;
        if (isTauriRuntime()) {
          raw = await loadLibraryStateFile().catch(() => null);
          if (!raw) {
            // One-time transparent migration from legacy WebView2 localStorage
            const legacy = window.localStorage.getItem(name);
            if (legacy) {
              raw = legacy;
              await saveLibraryStateFile(legacy).catch(() => {});
              try {
                window.localStorage.removeItem(name);
              } catch {
                // Ignore cleanup failure.
              }
            }
          }
        } else {
          raw = window.localStorage.getItem(name);
        }
        if (!raw) return null;
        const parsed = JSON.parse(raw) as StorageValue<PersistedPlayerState>;
        if (parsed && parsed.state && typeof parsed.state === "object") {
          lastState = { ...(parsed.state as unknown as Record<string, unknown>) };
        }
        return parsed;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      if (typeof window === "undefined") return;
      ensureFlushListeners();
      const nextState = value.state as unknown as Record<string, unknown>;
      if (!hasPersistedStateChanged(lastState, nextState)) {
        return;
      }
      lastState = { ...nextState };
      pending = { name, value };
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(flush, 450);
    },
    removeItem: (name) => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending = null;
      lastState = null;
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(name);
      }
    },
  };
}
