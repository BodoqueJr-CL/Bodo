import type { StoreApi } from "zustand/vanilla";
import { getBodoNative } from "../services/androidBridge";
import { updateDiscordPresence } from "../services/integrations";
import type { Track } from "../types/music";
import type { PlayerState } from "./usePlayerStore";

/** Subscribes runtime side-effect observers (Discord RPC & Android Auto browse tree). */
export function attachRuntimeObservers(store: StoreApi<PlayerState>): () => void {
  let lastDiscordKey = "";
  let androidBrowseSyncTimer: ReturnType<typeof setTimeout> | null = null;
  let lastBrowseSignature = "";

  const unsubscribe = store.subscribe((state) => {
    const tr = state.currentTrack;
    const isAndroid = state.appInfo?.os?.toLowerCase() === "android";

    // 1. Discord Rich Presence (desktop only)
    if (!isAndroid && state.appInfo) {
      const posBucket = state.isPlaying
        ? Math.floor((state.elapsedMs || 0) / 10_000)
        : 0;
      const dKey = tr
        ? `${tr.id}|${state.isPlaying ? 1 : 0}|${posBucket}|${Math.round(state.durationMs || 0)}`
        : "idle";
      if (dKey !== lastDiscordKey) {
        lastDiscordKey = dKey;
        void updateDiscordPresence(
          tr
            ? {
                title: tr.title,
                artist: tr.artist,
                album: tr.album ?? null,
                artworkUrl: tr.artworkUrl ?? null,
                durationMs: Math.round(state.durationMs || tr.durationMs || 0),
                positionMs: Math.round(state.elapsedMs || 0),
                isPlaying: state.isPlaying,
              }
            : null,
        ).catch(() => {});
      }
    }

    // 2. Android Auto MediaBrowserService browse tree sync
    if (isAndroid) {
      const bridge = getBodoNative();
      if (bridge?.updateBrowseLibrary) {
        const sig = `${state.playlists.length}:${state.playlists.map((p) => `${p.id}=${p.tracks.length}`).join(",")}|${state.likedTracks.length}|${state.history.length}|${state.queue.length}`;
        if (sig !== lastBrowseSignature) {
          lastBrowseSignature = sig;
          if (androidBrowseSyncTimer) clearTimeout(androidBrowseSyncTimer);
          androidBrowseSyncTimer = setTimeout(() => {
            const cur = store.getState();
            const mapTrack = (t: Track) => ({
              id: t.id,
              title: t.title,
              artist: t.artist,
              artworkUrl: t.artworkUrl ?? "",
            });
            const payload = {
              playlists: cur.playlists.slice(0, 40).map((p) => ({
                id: p.id,
                name: p.name,
                count: p.tracks.length,
                artworkUrl: p.artworkUrl ?? "",
                tracks: p.tracks.slice(0, 80).map(mapTrack),
              })),
              likes: cur.likedTracks.slice(0, 80).map(mapTrack),
              recent: cur.history.slice(0, 50).map(mapTrack),
              queue: cur.queue.slice(0, 50).map(mapTrack),
            };
            try {
              bridge.updateBrowseLibrary?.(JSON.stringify(payload));
            } catch {
              // ignore
            }
          }, 600);
        }
      }
    }
  });

  return () => {
    unsubscribe();
    if (androidBrowseSyncTimer) {
      clearTimeout(androidBrowseSyncTimer);
      androidBrowseSyncTimer = null;
    }
  };
}
