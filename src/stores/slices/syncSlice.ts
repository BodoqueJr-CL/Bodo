import type { StateCreator } from "zustand/vanilla";
import { tRuntime } from "../../i18n";
import { audioEngine } from "../../services/audioEngine";
import { applyVisualTheme } from "../../services/colorUtils";
import {
  buildPlaybackSnapshot,
  buildSyncPayload,
  connectAndSync,
  createDefaultSyncConfig,
  discoverLanPeers,
  fetchPeerStatus,
  getSyncServerStatus,
  mergeSyncPayloads,
  pairWithPeer,
  pullPeerHandoff,
  sendPeerHandoff,
  sendPeerRemoteCommand,
  startSyncServer,
  stopSyncServer,
  updateSyncDeviceName,
  updateSyncPlayback,
  updateSyncSnapshot,
  updateSyncTrustedPeers,
} from "../../services/sync";
import type {
  PairedDevice,
  PeerLiveState,
  SyncConfig,
} from "../../types/music";
import {
  applyPinnedToTrack,
  formatErrorMessage,
  prefetchUpcomingTrack,
  pushBackStack,
  pushHistory,
} from "../storeHelpers";
import type { PlayerState } from "../usePlayerStore";

let suppressAutoSyncUntil = 0;
let lanRefreshTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleLanPeerRefresh(
  scan: () => Promise<void>,
  delayMs: number,
): void {
  if (lanRefreshTimer !== null) {
    clearTimeout(lanRefreshTimer);
  }
  lanRefreshTimer = setTimeout(() => {
    lanRefreshTimer = null;
    void scan();
  }, delayMs);
}

export function markAutoSyncSuppressed(durationMs: number): void {
  suppressAutoSyncUntil = Date.now() + durationMs;
}

export function isAutoSyncSuppressed(): boolean {
  return Date.now() <= suppressAutoSyncUntil;
}

export type SyncSlice = Pick<
  PlayerState,
  | "syncConfig"
  | "pairedDevices"
  | "deletedPlaylists"
  | "deletedLikes"
  | "syncServerInfo"
  | "discoveredPeers"
  | "peerLiveStates"
  | "isScanningPeers"
  | "isSyncBusy"
  | "handoffBusyDeviceId"
  | "lastSyncSummary"
  | "isConnectModalOpen"
  | "setConnectModalOpen"
  | "updateSyncConfig"
  | "refreshLanSyncStatus"
  | "exportSyncBackup"
  | "applyIncomingSyncPayload"
  | "startLanSyncHost"
  | "stopLanSyncHost"
  | "scanLanPeers"
  | "pairWithDevice"
  | "unpairDevice"
  | "syncWithPairedDevice"
  | "applyPlaybackHandoff"
  | "handoffToDevice"
  | "continueFromDevice"
  | "controlRemoteDevice"
  | "syncWithPeer"
>;

export const createSyncSlice: StateCreator<
  PlayerState,
  [],
  [],
  SyncSlice
> = (set, get) => ({
      syncConfig: createDefaultSyncConfig(),
      pairedDevices: [],
      deletedPlaylists: {},
      deletedLikes: {},
      syncServerInfo: null,
      discoveredPeers: [],
      peerLiveStates: {},
      isScanningPeers: false,
      isSyncBusy: false,
      handoffBusyDeviceId: null,
      lastSyncSummary: null,
      isConnectModalOpen: false,
      setConnectModalOpen: (open) => {
        set({ isConnectModalOpen: open });
        if (open) {
          void get().scanLanPeers(true);
        }
      },

      updateSyncConfig: (partial) => {
        const prev = get().syncConfig;
        const next: SyncConfig = { ...prev, ...partial };
        set({ syncConfig: next });

        if (
          partial.deviceName !== undefined &&
          partial.deviceName.trim() &&
          get().syncServerInfo?.running
        ) {
          void updateSyncDeviceName(partial.deviceName.trim())
            .then((info) => {
              if (info) set({ syncServerInfo: info });
            })
            .catch(() => {});
        }
        if (partial.autoStartConnect === true && !get().syncServerInfo?.running) {
          void get().startLanSyncHost(true);
        }
      },

      refreshLanSyncStatus: async () => {
        try {
          const status = await getSyncServerStatus();
          set({ syncServerInfo: status });
          if (status?.running) {
            const s = get();
            const payload = buildSyncPayload(
              {
                playlists: s.playlists,
                likedTracks: s.likedTracks,
                history: s.history,
                pinnedYouTubeVersions: s.pinnedYouTubeVersions,
                deletedPlaylists: s.deletedPlaylists,
                deletedLikes: s.deletedLikes,
                settings: s.settings,
                os: s.appInfo?.os,
              },
              s.syncConfig,
            );
            const playback = buildPlaybackSnapshot({
              currentTrack: s.currentTrack,
              queue: s.queue,
              queueIndex: s.queueIndex,
              positionMs: Math.round(audioEngine.getCurrentTimeSec() * 1000) || s.elapsedMs,
              durationMs: s.durationMs,
              isPlaying: s.isPlaying,
              repeatMode: s.repeatMode,
              isShuffled: s.isShuffled,
              volume: s.volume,
            });
            await Promise.all([
              updateSyncSnapshot(payload),
              updateSyncPlayback(playback),
              updateSyncTrustedPeers(s.pairedDevices),
            ]);
          }
        } catch {
          // Ignore outside Tauri runtime.
        }
      },

      exportSyncBackup: (includeSettings) => {
        const s = get();
        const cfg = s.syncConfig;
        return buildSyncPayload(
          {
            playlists: s.playlists,
            likedTracks: s.likedTracks,
            history: s.history,
            pinnedYouTubeVersions: s.pinnedYouTubeVersions,
            deletedPlaylists: s.deletedPlaylists,
            deletedLikes: s.deletedLikes,
            settings: s.settings,
            os: s.appInfo?.os,
          },
          includeSettings === undefined
            ? cfg
            : {
                syncPlaylists: cfg.syncPlaylists,
                syncLikes: cfg.syncLikes,
                syncHistory: cfg.syncHistory,
                syncPinnedVersions: cfg.syncPinnedVersions,
                syncAppearance: includeSettings,
              },
        );
      },

      applyIncomingSyncPayload: (
        payload,
        mode,
        includeSettings,
        sourceLabel,
      ) => {
        const effectiveSource = sourceLabel || tRuntime("sync.otherDevice");
        const s = get();
        const cfg = s.syncConfig;
        const scope =
          includeSettings === undefined
            ? cfg
            : {
                syncPlaylists: cfg.syncPlaylists,
                syncLikes: cfg.syncLikes,
                syncHistory: cfg.syncHistory,
                syncPinnedVersions: cfg.syncPinnedVersions,
                syncAppearance: includeSettings,
              };

        markAutoSyncSuppressed(5000);
        const merged = mergeSyncPayloads(
          {
            playlists: s.playlists,
            likedTracks: s.likedTracks,
            history: s.history,
            pinnedYouTubeVersions: s.pinnedYouTubeVersions,
            deletedPlaylists: s.deletedPlaylists,
            deletedLikes: s.deletedLikes,
            settings: s.settings,
            os: s.appInfo?.os,
          },
          payload,
          mode,
          scope,
        );

        const timeLabel = new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        });
        const summary = tRuntime("sync.summarySyncedWith", {
          name: effectiveSource,
          time: timeLabel,
          playlists: merged.stats.playlistsCount,
          likes: merged.stats.likesCount,
        });
        set({
          playlists: merged.playlists,
          likedTracks: merged.likedTracks,
          history: merged.history,
          pinnedYouTubeVersions: merged.pinnedYouTubeVersions,
          deletedPlaylists: merged.deletedPlaylists,
          deletedLikes: merged.deletedLikes,
          settings: merged.settings,
          lastSyncSummary: summary,
        });

        applyVisualTheme(merged.settings, get().dynamicAccentColor);
        audioEngine.applyAudioSettings(merged.settings);

        // Keep host snapshot updated if hosting is active
        if (get().syncServerInfo?.running) {
          const nextSnap = get().exportSyncBackup();
          void updateSyncSnapshot(nextSnap).catch(() => {});
        }

        return {
          playlists: merged.stats.playlistsCount,
          likes: merged.stats.likesCount,
          pinned: merged.stats.pinnedCount,
        };
      },

      startLanSyncHost: async (silent = false) => {
        set({ isSyncBusy: true });
        try {
          const s = get();
          const snapshot = s.exportSyncBackup();
          const playback = buildPlaybackSnapshot({
            currentTrack: s.currentTrack,
            queue: s.queue,
            queueIndex: s.queueIndex,
            positionMs: Math.round(audioEngine.getCurrentTimeSec() * 1000) || s.elapsedMs,
            durationMs: s.durationMs,
            isPlaying: s.isPlaying,
            repeatMode: s.repeatMode,
            isShuffled: s.isShuffled,
            volume: s.volume,
          });
          const info = await startSyncServer({
            snapshot,
            playback,
            deviceId: s.syncConfig.deviceId,
            deviceName: s.syncConfig.deviceName,
            trustedPeers: s.pairedDevices,
          });
          set({ syncServerInfo: info, isSyncBusy: false });
          if (!silent) {
            get().showToast(
              tRuntime("toast.connectActiveAt", {
                ip: info.ip,
                port: info.port,
              }),
              "success",
            );
          }
          void get().scanLanPeers(true);
          return info;
        } catch (error) {
          set({ isSyncBusy: false });
          if (!silent) {
            get().showToast(
              formatErrorMessage(
                error,
                tRuntime("toast.connectStartError"),
              ),
              "error",
            );
          }
          return null;
        }
      },

      stopLanSyncHost: async () => {
        set({ isSyncBusy: true });
        try {
          await stopSyncServer();
          set({
            syncServerInfo: null,
            discoveredPeers: [],
            isSyncBusy: false,
          });
          get().showToast(tRuntime("toast.connectStopped"), "info");
        } catch {
          set({ isSyncBusy: false });
        }
      },

      scanLanPeers: async (silent = false) => {
        if (!silent) set({ isScanningPeers: true });
        try {
          const discovered = await discoverLanPeers();
          const currentState = get();

          // Update cached DHCP IP/port for any paired device spotted on LAN
          let pairedUpdated = false;
          const nextPaired = currentState.pairedDevices.map((dev) => {
            const found = discovered.find((d) => d.deviceId === dev.deviceId);
            if (!found) return dev;
            if (
              found.ip !== dev.lastIp ||
              found.port !== dev.port ||
              found.deviceName !== dev.deviceName
            ) {
              pairedUpdated = true;
              return {
                ...dev,
                lastIp: found.ip,
                port: found.port,
                deviceName: found.deviceName || dev.deviceName,
                os: found.os || dev.os,
              };
            }
            return dev;
          });

          const updates: Partial<PlayerState> = {
            discoveredPeers: discovered,
          };
          if (pairedUpdated) {
            updates.pairedDevices = nextPaired;
          }
          set(updates);

          // Probe live status of every paired device in parallel
          const liveEntries = await Promise.all(
            nextPaired.map(async (dev): Promise<[string, PeerLiveState]> => {
              try {
                const status = await fetchPeerStatus({
                  host: dev.lastIp,
                  port: dev.port,
                  token: dev.token,
                });
                return [
                  dev.deviceId,
                  {
                    deviceId: dev.deviceId,
                    online: true,
                    ip: dev.lastIp,
                    port: dev.port,
                    deviceName: status.deviceName || dev.deviceName,
                    os: status.os || dev.os,
                    playlistsCount: status.playlistsCount ?? 0,
                    likesCount: status.likesCount ?? 0,
                    playback: status.playback ?? null,
                    lastCheckedAt: Date.now(),
                  },
                ];
              } catch {
                return [
                  dev.deviceId,
                  {
                    deviceId: dev.deviceId,
                    online: false,
                    ip: dev.lastIp,
                    port: dev.port,
                    deviceName: dev.deviceName,
                    os: dev.os,
                    playlistsCount: 0,
                    likesCount: 0,
                    playback: null,
                    lastCheckedAt: Date.now(),
                  },
                ];
              }
            }),
          );

          const liveMap: Record<string, PeerLiveState> = {};
          for (const [id, entry] of liveEntries) {
            liveMap[id] = entry;
          }
          set({ peerLiveStates: liveMap, isScanningPeers: false });
        } catch {
          set({ isScanningPeers: false });
        }
      },

      pairWithDevice: async (host, port, pin, autoInitialSync = true) => {
        set({ isSyncBusy: true });
        try {
          let server = get().syncServerInfo;
          if (!server?.running) {
            server = await get().startLanSyncHost(true);
          }
          const cfg = get().syncConfig;
          const res = await pairWithPeer({
            host,
            port,
            pin,
            localDeviceId: cfg.deviceId,
            localDeviceName: cfg.deviceName,
            localPort: server?.port ?? 47821,
          });

          const paired: PairedDevice = {
            deviceId: res.deviceId,
            deviceName: res.deviceName || res.os || host,
            os: res.os || "Bodo",
            lastIp: res.ip || host,
            port: res.port || port,
            token: res.token,
            pairedAt: Date.now(),
            lastSyncAt: null,
          };

          const existing = get().pairedDevices.filter(
            (d) => d.deviceId !== paired.deviceId,
          );
          const nextPaired = [paired, ...existing];
          set({ pairedDevices: nextPaired, isSyncBusy: false });
          void updateSyncTrustedPeers(nextPaired).catch(() => {});

          get().showToast(
            tRuntime("toast.devicePaired", { name: paired.deviceName }),
            "success",
          );

          if (autoInitialSync) {
            await get().syncWithPairedDevice(paired.deviceId, "merge", false);
          }
          void get().scanLanPeers(true);
          return paired;
        } catch (error) {
          set({ isSyncBusy: false });
          get().showToast(
            formatErrorMessage(error, tRuntime("toast.pairError")),
            "error",
          );
          return null;
        }
      },

      unpairDevice: async (deviceId) => {
        const target = get().pairedDevices.find((d) => d.deviceId === deviceId);
        const nextPaired = get().pairedDevices.filter(
          (d) => d.deviceId !== deviceId,
        );
        const nextLive = { ...get().peerLiveStates };
        delete nextLive[deviceId];
        set({ pairedDevices: nextPaired, peerLiveStates: nextLive });
        void updateSyncTrustedPeers(nextPaired).catch(() => {});
        if (target) {
          get().showToast(
            tRuntime("toast.deviceUnpaired", { name: target.deviceName }),
            "info",
          );
        }
      },

      syncWithPairedDevice: async (
        deviceId,
        mode = "merge",
        silent = false,
      ) => {
        const dev = get().pairedDevices.find((d) => d.deviceId === deviceId);
        if (!dev) return false;

        if (!silent) set({ isSyncBusy: true });
        try {
          const s = get();
          const localPayload =
            mode === "pull" ? null : s.exportSyncBackup();
          const res = await connectAndSync({
            host: dev.lastIp,
            port: dev.port,
            token: dev.token,
            mode,
            localPayload,
            localDeviceId: s.syncConfig.deviceId,
            localDeviceName: s.syncConfig.deviceName,
          });
          const peerLabel = res.deviceName || dev.deviceName || dev.os;

          if (mode !== "push" && res.payload) {
            const stats = get().applyIncomingSyncPayload(
              res.payload,
              mode,
              undefined,
              peerLabel,
            );
            if (!silent) {
              get().showToast(
                tRuntime("toast.syncedWithPeer", {
                  name: peerLabel,
                  playlists: stats.playlists,
                  likes: stats.likes,
                }),
                "success",
              );
            }
          } else {
            const timeLabel = new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            });
            const summary = tRuntime("sync.summaryLibrarySentTime", {
              name: peerLabel,
              time: timeLabel,
            });
            set({ lastSyncSummary: summary });
            if (!silent) {
              get().showToast(summary, "success");
            }
          }

          set((state) => ({
            pairedDevices: state.pairedDevices.map((d) =>
              d.deviceId === deviceId
                ? {
                    ...d,
                    deviceName: res.deviceName || d.deviceName,
                    os: res.os || d.os,
                    lastSyncAt: Date.now(),
                  }
                : d,
            ),
            isSyncBusy: false,
          }));
          return true;
        } catch (error) {
          set({ isSyncBusy: false });
          if (!silent) {
            get().showToast(
              formatErrorMessage(
                error,
                tRuntime("toast.syncWithError", { name: dev.deviceName }),
              ),
              "error",
            );
          }
          return false;
        }
      },

      applyPlaybackHandoff: (
        playback,
        autoPlay = true,
        sourceLabel,
      ) => {
        const effectiveSource = sourceLabel || tRuntime("sync.otherDevice");
        if (!playback?.track) {
          get().showToast(
            tRuntime("toast.remoteNoCompatibleTrack", { name: effectiveSource }),
            "info",
          );
          return false;
        }
        if (playback.track.isLocal) {
          get().showToast(
            tRuntime("toast.localTracksSourceOnly"),
            "info",
          );
          return false;
        }

        get().initAudioEngine();
        const pinnedMap = get().pinnedYouTubeVersions;
        const resolvedTrack = applyPinnedToTrack(playback.track, pinnedMap);
        const incomingQueue =
          Array.isArray(playback.queue) && playback.queue.length > 0
            ? playback.queue
                .filter((t) => t && !t.isLocal)
                .map((t) => applyPinnedToTrack(t, pinnedMap))
            : [resolvedTrack];
        let foundIndex = incomingQueue.findIndex(
          (t) => t.id === resolvedTrack.id,
        );
        const finalQueue =
          foundIndex >= 0 ? incomingQueue : [resolvedTrack, ...incomingQueue];
        if (foundIndex < 0) foundIndex = 0;

        // Compensate network transit latency when source was actively playing
        const elapsedSinceSnapshot = playback.isPlaying
          ? Math.max(0, Math.min(4000, Date.now() - (playback.updatedAt || Date.now())))
          : 0;
        const targetMs = Math.max(
          0,
          (playback.positionMs || 0) + elapsedSinceSnapshot,
        );
        const durMs = playback.durationMs || resolvedTrack.durationMs || 0;
        const clampedMs = durMs > 0 ? Math.min(targetMs, Math.max(0, durMs - 1000)) : targetMs;
        const startAtSec = clampedMs / 1000;
        const shouldPlay = autoPlay && (playback.isPlaying ?? true);

        set((state) => ({
          currentTrack: resolvedTrack,
          queue: finalQueue,
          queueIndex: foundIndex,
          manualQueueCount: 0,
          currentTrackIsManual: false,
          unshuffledQueue: null,
          playbackBackStack:
            state.currentTrack && state.currentTrack.id !== resolvedTrack.id
              ? pushBackStack(state.playbackBackStack, {
                  track: state.currentTrack,
                  queueIndex: state.queueIndex,
                  wasManual: state.currentTrackIsManual,
                })
              : state.playbackBackStack,
          history: pushHistory(state.history, resolvedTrack),
          repeatMode: playback.repeatMode ?? state.repeatMode,
          isShuffled: playback.isShuffled ?? state.isShuffled,
          isPlaying: shouldPlay,
          audioStatus: "loading",
          elapsedMs: clampedMs,
          durationMs: durMs,
          progress: durMs > 0 ? Math.max(0, Math.min(1, clampedMs / durMs)) : 0,
        }));

        void audioEngine.loadAndPlay(resolvedTrack, startAtSec, shouldPlay);
        prefetchUpcomingTrack(
          finalQueue,
          foundIndex,
          get().settings.audioQuality,
          (id, videoId) => get().cacheTrackYouTubeId(id, videoId),
        );

        get().showToast(
          tRuntime("toast.handoffContinuing", {
            title: resolvedTrack.title,
            name: effectiveSource,
          }),
          "success",
        );
        return true;
      },

      handoffToDevice: async (deviceId) => {
        const dev = get().pairedDevices.find((d) => d.deviceId === deviceId);
        if (!dev) return false;
        const s = get();
        if (!s.currentTrack) {
          get().showToast(tRuntime("toast.noActiveTrackToSend"), "info");
          return false;
        }
        if (s.currentTrack.isLocal) {
          get().showToast(
            tRuntime("toast.localTrackSendUnavailable"),
            "info",
          );
          return false;
        }

        set({ handoffBusyDeviceId: deviceId });
        try {
          const livePosMs =
            Math.round(audioEngine.getCurrentTimeSec() * 1000) || s.elapsedMs;
          const playback = buildPlaybackSnapshot({
            currentTrack: s.currentTrack,
            queue: s.queue,
            queueIndex: s.queueIndex,
            positionMs: livePosMs,
            durationMs: s.durationMs,
            isPlaying: true,
            repeatMode: s.repeatMode,
            isShuffled: s.isShuffled,
            volume: s.volume,
          });

          await sendPeerHandoff({
            host: dev.lastIp,
            port: dev.port,
            token: dev.token,
            playback,
            localDeviceId: s.syncConfig.deviceId,
            localDeviceName: s.syncConfig.deviceName,
            autoPlay: true,
          });

          if (s.syncConfig.handoffPauseSource && s.isPlaying) {
            audioEngine.pause();
            set({ isPlaying: false, audioStatus: "paused" });
          }

          set({ handoffBusyDeviceId: null });
          get().showToast(
            tRuntime("toast.handoffPlayingOn", { name: dev.deviceName }),
            "success",
          );
          scheduleLanPeerRefresh(() => get().scanLanPeers(true), 700);
          return true;
        } catch (error) {
          set({ handoffBusyDeviceId: null });
          get().showToast(
            formatErrorMessage(
              error,
              tRuntime("toast.handoffSendError", { name: dev.deviceName }),
            ),
            "error",
          );
          return false;
        }
      },

      continueFromDevice: async (deviceId) => {
        const dev = get().pairedDevices.find((d) => d.deviceId === deviceId);
        if (!dev) return false;
        set({ handoffBusyDeviceId: deviceId });
        try {
          const s = get();
          const res = await pullPeerHandoff({
            host: dev.lastIp,
            port: dev.port,
            token: dev.token,
            localDeviceId: s.syncConfig.deviceId,
            localDeviceName: s.syncConfig.deviceName,
            pauseSource: s.syncConfig.handoffPauseSource,
          });
          set({ handoffBusyDeviceId: null });

          if (!res.playback?.track) {
            get().showToast(
              tRuntime("toast.remoteNothingPlaying", { name: res.deviceName || dev.deviceName }),
              "info",
            );
            return false;
          }

          const ok = get().applyPlaybackHandoff(
            res.playback,
            true,
            res.deviceName || dev.deviceName,
          );
          scheduleLanPeerRefresh(() => get().scanLanPeers(true), 700);
          return ok;
        } catch (error) {
          set({ handoffBusyDeviceId: null });
          get().showToast(
            formatErrorMessage(
              error,
              tRuntime("toast.handoffPullError", { name: dev.deviceName }),
            ),
            "error",
          );
          return false;
        }
      },

      controlRemoteDevice: async (deviceId, action, value) => {
        const dev = get().pairedDevices.find((d) => d.deviceId === deviceId);
        if (!dev) return false;
        try {
          const cfg = get().syncConfig;
          await sendPeerRemoteCommand({
            host: dev.lastIp,
            port: dev.port,
            token: dev.token,
            localDeviceId: cfg.deviceId,
            localDeviceName: cfg.deviceName,
            action,
            value: value ?? null,
          });
          scheduleLanPeerRefresh(() => get().scanLanPeers(true), 350);
          return true;
        } catch (error) {
          get().showToast(
            formatErrorMessage(
              error,
              tRuntime("toast.remoteControlError", { name: dev.deviceName }),
            ),
            "error",
          );
          return false;
        }
      },

      syncWithPeer: async (
        host,
        port,
        pin,
        mode,
        includeSettings = true,
      ) => {
        set({ isSyncBusy: true });
        try {
          const cfg = get().syncConfig;
          const localPayload =
            mode === "pull" ? null : get().exportSyncBackup(includeSettings);
          const res = await connectAndSync({
            host,
            port,
            pin,
            mode,
            localPayload,
            localDeviceId: cfg.deviceId,
            localDeviceName: cfg.deviceName,
          });
          const peerLabel = res.deviceName || res.os || host;

          if (mode !== "push" && res.payload) {
            const stats = get().applyIncomingSyncPayload(
              res.payload,
              mode,
              includeSettings,
              peerLabel,
            );
            get().showToast(
              tRuntime("toast.syncedWithPeer", {
                name: peerLabel,
                playlists: stats.playlists,
                likes: stats.likes,
              }),
              "success",
            );
          } else {
            const summary = tRuntime("sync.summaryLibrarySent", {
              name: peerLabel,
            });
            set({ lastSyncSummary: summary });
            get().showToast(summary, "success");
          }

          set({ isSyncBusy: false });
          return true;
        } catch (error) {
          set({ isSyncBusy: false });
          get().showToast(
            formatErrorMessage(
              error,
              tRuntime("toast.connectPeerError"),
            ),
            "error",
          );
          return false;
        }
      },
});
