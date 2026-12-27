import { audioEngine } from "../services/audioEngine";
import { isValidHex, normalizeHex } from "../services/colorUtils";
import { mcpCommandResult } from "../services/mcp";
import { isImportableUrl, searchSoundCloud } from "../services/soundcloud";
import type { AppSettings, McpCommandEvent } from "../types/music";
import { formatErrorMessage } from "./storeHelpers";
import type { PlayerState } from "./usePlayerStore";

export function buildMcpSnapshot(state: PlayerState) {
  return {
    playback: {
      track: state.currentTrack
        ? {
            id: state.currentTrack.id,
            title: state.currentTrack.title,
            artist: state.currentTrack.artist,
            durationMs: state.currentTrack.durationMs,
            sourcePlatform: state.currentTrack.sourcePlatform ?? "soundcloud",
            isLocal: Boolean(state.currentTrack.isLocal),
          }
        : null,
      isPlaying: state.isPlaying,
      audioStatus: state.audioStatus,
      positionMs:
        Math.round(audioEngine.getCurrentTimeSec() * 1000) || state.elapsedMs,
      durationMs: state.durationMs,
      volumePercent: Math.round(state.volume * 100),
      shuffle: state.isShuffled,
      repeat: state.repeatMode,
    },
    settings: {
      theme: state.settings.appTheme,
      accentColor: state.settings.accentColor,
      dynamicAccent: state.settings.dynamicAccent,
      language: state.settings.language,
      audioQuality: state.settings.audioQuality,
    },
    likesCount: state.likedTracks.length,
    playlists: state.playlists.map((p) => ({
      id: p.id,
      name: p.name,
      sourcePlatform: p.sourcePlatform ?? "local",
      trackCount: p.tracks.length,
    })),
    queue: state.queue.slice(0, 50).map((t, idx) => ({
      index: idx,
      id: t.id,
      title: t.title,
      artist: t.artist,
      durationMs: t.durationMs,
      active: idx === state.queueIndex,
    })),
    lyrics: state.lyrics
      ? {
          synced: state.lyrics.synced,
          source: state.lyrics.source,
          lines: state.lyrics.lines
            .map((l) => l.text)
            .filter(Boolean)
            .join("\n"),
        }
      : null,
  };
}

export async function handleIncomingMcpCommand(
  getState: () => PlayerState,
  event: McpCommandEvent,
): Promise<void> {
  const { requestId, tool, args } = event;
  const store = getState();

  try {
    switch (tool) {
      case "bodo_play_pause": {
        const action = String(args?.action ?? "toggle");
        if (action === "play" && !store.isPlaying) {
          store.togglePlay();
        } else if (action === "pause" && store.isPlaying) {
          store.togglePlay();
        } else if (action === "toggle") {
          store.togglePlay();
        }
        await mcpCommandResult(
          requestId,
          true,
          `Playback action '${action}' executed.`,
          buildMcpSnapshot(getState()).playback,
        );
        return;
      }
      case "bodo_next": {
        store.playNext(false);
        await mcpCommandResult(requestId, true, "Skipped to next track.");
        return;
      }
      case "bodo_previous": {
        store.playPrevious();
        await mcpCommandResult(requestId, true, "Went to previous track.");
        return;
      }
      case "bodo_seek": {
        const durMs = store.durationMs || store.currentTrack?.durationMs || 0;
        let ratio: number | null = null;
        if (typeof args?.progress === "number" && Number.isFinite(args.progress)) {
          ratio = Math.max(0, Math.min(1, args.progress));
        } else if (
          typeof args?.position_sec === "number" &&
          Number.isFinite(args.position_sec) &&
          durMs > 0
        ) {
          ratio = Math.max(0, Math.min(1, (args.position_sec * 1000) / durMs));
        }
        if (ratio === null) {
          await mcpCommandResult(
            requestId,
            false,
            "Provide position_sec (with active track) or progress (0..1).",
          );
          return;
        }
        store.seekTo(ratio);
        await mcpCommandResult(
          requestId,
          true,
          `Seeked to ${Math.round(ratio * 100)}%.`,
        );
        return;
      }
      case "bodo_set_volume": {
        const vol = Number(args?.volume);
        if (!Number.isFinite(vol)) {
          await mcpCommandResult(requestId, false, "Invalid volume (0-100).");
          return;
        }
        const clamped = Math.max(0, Math.min(100, vol));
        store.setVolume(clamped / 100);
        await mcpCommandResult(requestId, true, `Volume set to ${Math.round(clamped)}%.`);
        return;
      }
      case "bodo_set_modes": {
        if (typeof args?.shuffle === "boolean" && args.shuffle !== store.isShuffled) {
          store.toggleShuffle();
        }
        const rep = args?.repeat;
        if (rep === "off" || rep === "all" || rep === "one") {
          for (let i = 0; i < 3; i += 1) {
            if (getState().repeatMode === rep) break;
            getState().cycleRepeat();
          }
        }
        const after = getState();
        await mcpCommandResult(
          requestId,
          true,
          `Modes updated: shuffle=${after.isShuffled}, repeat=${after.repeatMode}.`,
        );
        return;
      }
      case "bodo_play_query": {
        const query = String(args?.query ?? "").trim();
        if (!query) {
          await mcpCommandResult(requestId, false, "Missing query.");
          return;
        }
        if (isImportableUrl(query)) {
          const ok = await store.importFromUrl(query);
          await mcpCommandResult(
            requestId,
            ok,
            ok ? "Imported and opened URL." : "Failed to import URL.",
          );
          return;
        }
        const res = await searchSoundCloud(query, 8);
        if (res.tracks.length === 0) {
          await mcpCommandResult(requestId, false, `No tracks found for "${query}".`);
          return;
        }
        const first = res.tracks[0];
        store.playTrack(first, res.tracks);
        await mcpCommandResult(requestId, true, `Now playing: ${first.title} — ${first.artist}`, {
          id: first.id,
          title: first.title,
          artist: first.artist,
        });
        return;
      }
      case "bodo_add_to_queue": {
        const query = String(args?.query ?? "").trim();
        if (!query) {
          await mcpCommandResult(requestId, false, "Missing query.");
          return;
        }
        const res = await searchSoundCloud(query, 5);
        if (res.tracks.length === 0) {
          await mcpCommandResult(requestId, false, `No tracks found for "${query}".`);
          return;
        }
        const first = res.tracks[0];
        store.addToQueue(first);
        await mcpCommandResult(requestId, true, `Added to queue: ${first.title} — ${first.artist}`);
        return;
      }
      case "bodo_play_playlist": {
        const target = String(args?.id_or_name ?? "").trim().toLowerCase();
        const shuffle = Boolean(args?.shuffle);
        const found = store.playlists.find(
          (p) => p.id.toLowerCase() === target || p.name.toLowerCase().includes(target),
        );
        if (!found) {
          await mcpCommandResult(requestId, false, `Playlist "${target}" not found.`);
          return;
        }
        store.playPlaylist(found, shuffle ? undefined : 0, shuffle);
        await mcpCommandResult(
          requestId,
          true,
          `Playing playlist "${found.name}" (${found.tracks.length} tracks, shuffle=${shuffle}).`,
        );
        return;
      }
      case "bodo_toggle_like": {
        if (!store.currentTrack) {
          await mcpCommandResult(requestId, false, "No track is currently playing.");
          return;
        }
        store.toggleLikeTrack(store.currentTrack);
        const likedNow = getState().likedTracks.some(
          (t) => t.id === store.currentTrack!.id,
        );
        await mcpCommandResult(
          requestId,
          true,
          likedNow
            ? `Liked "${store.currentTrack.title}".`
            : `Removed like from "${store.currentTrack.title}".`,
        );
        return;
      }
      case "bodo_import_url": {
        const url = String(args?.url ?? "").trim();
        if (!url) {
          await mcpCommandResult(requestId, false, "Missing URL.");
          return;
        }
        const ok = await store.importFromUrl(url);
        await mcpCommandResult(
          requestId,
          ok,
          ok ? "URL imported into Bodo." : "Could not import URL.",
        );
        return;
      }
      case "bodo_set_theme": {
        const theme = args?.theme;
        if (theme === "bodo" || theme === "liquid-glass" || theme === "greenify") {
          store.applyAppThemePreset(theme);
        }
        const patch: Partial<AppSettings> = {};
        if (typeof args?.accent_color === "string" && isValidHex(args.accent_color)) {
          patch.accentColor = normalizeHex(args.accent_color);
        }
        if (typeof args?.dynamic_accent === "boolean") {
          patch.dynamicAccent = args.dynamic_accent;
        }
        if (Object.keys(patch).length > 0) {
          getState().updateSettings(patch);
        }
        const after = getState().settings;
        await mcpCommandResult(
          requestId,
          true,
          `Theme updated: theme=${after.appTheme}, accent=${after.accentColor}, dynamic=${after.dynamicAccent}.`,
        );
        return;
      }
      default:
        await mcpCommandResult(requestId, false, `Unsupported tool: ${tool}`);
    }
  } catch (err) {
    await mcpCommandResult(
      requestId,
      false,
      formatErrorMessage(err, `Error executing ${tool}.`),
    );
  }
}
