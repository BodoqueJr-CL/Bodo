import type { StateCreator } from "zustand/vanilla";
import { resolveLanguage, translate, tRuntime } from "../../i18n";
import { audioEngine } from "../../services/audioEngine";
import {
  downloadSingleTrack,
  getDefaultDownloadDir,
  listDownloadedTracks,
  openDownloadFolder,
  pickDownloadDestination,
} from "../../services/integrations";
import { formatErrorMessage, isTauriRuntime } from "../storeHelpers";
import type { PlayerState } from "../usePlayerStore";

let downloadCancelRequested = false;
let sleepTimerInterval: ReturnType<typeof setInterval> | null = null;

export type DownloadsSlice = Pick<
  PlayerState,
  | "downloadProgress"
  | "downloadedTracks"
  | "sleepTimer"
  | "cancelActiveDownload"
  | "chooseDownloadFolder"
  | "openConfiguredDownloadFolder"
  | "downloadTrack"
  | "downloadPlaylist"
  | "refreshDownloadedTracks"
  | "setSleepTimerMinutes"
  | "setSleepTimerEndOfTrack"
  | "clearSleepTimer"
>;

export const createDownloadsSlice: StateCreator<
  PlayerState,
  [],
  [],
  DownloadsSlice
> = (set, get) => ({
      downloadProgress: null,
      downloadedTracks: {},
      sleepTimer: { mode: "off", endsAtMs: null, remainingSec: 0 },
      cancelActiveDownload: () => {
        downloadCancelRequested = true;
        set((state) =>
          state.downloadProgress
            ? { downloadProgress: { ...state.downloadProgress, cancelled: true } }
            : state,
        );
      },

      chooseDownloadFolder: async () => {
        const isAndroid = get().appInfo?.os?.toLowerCase() === "android";
        const picked = await pickDownloadDestination(isAndroid);
        if (!picked) return null;
        get().updateSettings({
          downloadFolder: picked.path,
          downloadFolderLabel: picked.label,
        });
        get().showToast(
          tRuntime("toast.downloadFolderSet", { label: picked.label }),
          "success",
        );
        return picked.path;
      },

      openConfiguredDownloadFolder: async () => {
        const custom = get().settings.downloadFolder;
        const target = custom || (await getDefaultDownloadDir());
        try {
          await openDownloadFolder(target);
        } catch (err) {
          get().showToast(formatErrorMessage(err, tRuntime("toast.openFolderError")), "error");
        }
      },

      downloadTrack: async (track, subfolder = null) => {
        if (track.isLocal) {
          get().showToast(tRuntime("toast.trackAlreadyLocal"), "info");
          return;
        }
        const state = get();
        const lang = resolveLanguage(state.settings.language);
        const isAndroid = state.appInfo?.os?.toLowerCase() === "android";
        if (state.downloadProgress?.active) {
          state.showToast(translate(lang, "toast.downloadBusy"), "info");
          return;
        }
        downloadCancelRequested = false;
        set({
          downloadProgress: {
            active: true,
            label: track.title,
            current: 0,
            total: 1,
            completed: 0,
            skipped: 0,
            failed: 0,
            currentTrackTitle: `${track.artist} — ${track.title}`,
            cancelled: false,
          },
        });
        try {
          const res = await downloadSingleTrack(
            track,
            state.settings.downloadFolder,
            subfolder,
            state.settings.downloadMp3Bitrate ?? 320,
            isAndroid,
          );
          set((s) => ({
            downloadProgress: null,
            downloadedTracks: {
              ...s.downloadedTracks,
              [track.id]: {
                filePath: res.filePath,
                format: res.format,
                bitrateKbps: res.bitrateKbps,
                sizeBytes: res.sizeBytes,
                downloadedAt: Date.now(),
              },
            },
          }));
          const fmtLabel = `${res.format.toUpperCase()} ${res.bitrateKbps} kbps`;
          get().showToast(
            res.skipped
              ? translate(lang, "toast.downloadExists", { name: res.fileName })
              : translate(lang, "toast.downloadComplete", {
                  format: fmtLabel,
                  name: res.fileName,
                }),
            res.skipped ? "info" : "success",
          );
        } catch (err) {
          set({ downloadProgress: null });
          get().showToast(
            formatErrorMessage(err, translate(lang, "toast.downloadFailed")),
            "error",
          );
        }
      },

      downloadPlaylist: async (playlist, promptFolder = false) => {
        const lang = resolveLanguage(get().settings.language);
        const downloadable = playlist.tracks.filter((t) => !t.isLocal);
        if (downloadable.length === 0) {
          get().showToast(translate(lang, "toast.downloadNoTracks"), "info");
          return;
        }
        const state = get();
        if (state.downloadProgress?.active) {
          state.showToast(translate(lang, "toast.downloadBusy"), "info");
          return;
        }
        const isAndroid = state.appInfo?.os?.toLowerCase() === "android";
        let dest = state.settings.downloadFolder;
        if (promptFolder) {
          const picked = await pickDownloadDestination(isAndroid);
          if (!picked) return;
          dest = picked.path;
          get().updateSettings({
            downloadFolder: picked.path,
            downloadFolderLabel: picked.label,
          });
        }

        downloadCancelRequested = false;
        let completed = 0;
        let skipped = 0;
        let failed = 0;
        let nextIdx = 0;
        let finishedCount = 0;
        const total = downloadable.length;
        const mp3Bitrate = get().settings.downloadMp3Bitrate ?? 320;
        const concurrency = Math.min(3, total);

        set({
          downloadProgress: {
            active: true,
            label: playlist.name,
            current: 0,
            total,
            completed: 0,
            skipped: 0,
            failed: 0,
            currentTrackTitle: `${downloadable[0].artist} — ${downloadable[0].title}`,
            cancelled: false,
          },
        });

        const worker = async () => {
          while (!downloadCancelRequested) {
            const i = nextIdx;
            if (i >= total) return;
            nextIdx += 1;
            const tr = downloadable[i];
            set((s) =>
              s.downloadProgress
                ? {
                    downloadProgress: {
                      ...s.downloadProgress,
                      currentTrackTitle: `${tr.artist} — ${tr.title}`,
                    },
                  }
                : s,
            );
            try {
              const res = await downloadSingleTrack(
                tr,
                dest,
                playlist.name,
                mp3Bitrate,
                isAndroid,
              );
              set((s) => ({
                downloadedTracks: {
                  ...s.downloadedTracks,
                  [tr.id]: {
                    filePath: res.filePath,
                    format: res.format,
                    bitrateKbps: res.bitrateKbps,
                    sizeBytes: res.sizeBytes,
                    downloadedAt: Date.now(),
                  },
                },
              }));
              if (res.skipped) skipped += 1;
              else completed += 1;
            } catch {
              failed += 1;
            }
            finishedCount += 1;
            set({
              downloadProgress: {
                active: true,
                label: playlist.name,
                current: finishedCount,
                total,
                completed,
                skipped,
                failed,
                currentTrackTitle: `${tr.artist} — ${tr.title}`,
                cancelled: downloadCancelRequested,
              },
            });
          }
        };

        await Promise.all(Array.from({ length: concurrency }, () => worker()));

        const wasCancelled = downloadCancelRequested;
        set({ downloadProgress: null });
        if (wasCancelled) {
          get().showToast(
            tRuntime("toast.downloadCancelled", { completed, skipped }),
            "info",
          );
        } else {
          const failedSuffix =
            failed > 0
              ? translate(lang, "toast.downloadFailedSuffix", { count: failed })
              : "";
          get().showToast(
            translate(lang, "toast.downloadPlaylistDone", {
              completed,
              skipped,
              failed: failedSuffix,
            }),
            failed > 0 && completed === 0 ? "error" : "success",
          );
        }
      },

      refreshDownloadedTracks: async () => {
        if (!isTauriRuntime()) return;
        try {
          const map = await listDownloadedTracks();
          set({ downloadedTracks: map ?? {} });
        } catch {
          // Ignore on unsupported runtime.
        }
      },

      setSleepTimerMinutes: (minutes) => {
        if (sleepTimerInterval !== null) {
          clearInterval(sleepTimerInterval);
          sleepTimerInterval = null;
        }
        const clamped = Math.max(1, Math.round(minutes));
        const endsAtMs = Date.now() + clamped * 60_000;
        const lang = resolveLanguage(get().settings.language);
        set({
          sleepTimer: {
            mode: "duration",
            endsAtMs,
            remainingSec: clamped * 60,
          },
        });
        sleepTimerInterval = setInterval(() => {
          const timerState = get().sleepTimer;
          if (timerState.mode !== "duration" || !timerState.endsAtMs) {
            if (sleepTimerInterval !== null) {
              clearInterval(sleepTimerInterval);
              sleepTimerInterval = null;
            }
            return;
          }
          const remainingMs = timerState.endsAtMs - Date.now();
          if (remainingMs <= 0) {
            if (sleepTimerInterval !== null) {
              clearInterval(sleepTimerInterval);
              sleepTimerInterval = null;
            }
            audioEngine.pause();
            const curLang = resolveLanguage(get().settings.language);
            set({
              isPlaying: false,
              audioStatus: "paused",
              sleepTimer: { mode: "off", endsAtMs: null, remainingSec: 0 },
            });
            get().showToast(translate(curLang, "toast.sleepTimerDone"), "info");
            return;
          }
          set({
            sleepTimer: {
              ...timerState,
              remainingSec: Math.ceil(remainingMs / 1000),
            },
          });
        }, 1000);
        get().showToast(
          translate(lang, "toast.sleepTimerSet", { minutes: clamped }),
          "info",
        );
      },

      setSleepTimerEndOfTrack: () => {
        if (sleepTimerInterval !== null) {
          clearInterval(sleepTimerInterval);
          sleepTimerInterval = null;
        }
        const lang = resolveLanguage(get().settings.language);
        set({
          sleepTimer: {
            mode: "end_of_track",
            endsAtMs: null,
            remainingSec: 0,
          },
        });
        get().showToast(translate(lang, "toast.sleepTimerTrackEnd"), "info");
      },

      clearSleepTimer: () => {
        if (sleepTimerInterval !== null) {
          clearInterval(sleepTimerInterval);
          sleepTimerInterval = null;
        }
        const lang = resolveLanguage(get().settings.language);
        set({
          sleepTimer: { mode: "off", endsAtMs: null, remainingSec: 0 },
        });
        get().showToast(translate(lang, "toast.sleepTimerOff"), "info");
      },
});
