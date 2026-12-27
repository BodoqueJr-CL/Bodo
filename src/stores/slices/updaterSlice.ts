import type { StateCreator } from "zustand/vanilla";
import { resolveLanguage, translate } from "../../i18n";
import {
  checkForUpdates,
  downloadAndInstallUpdate,
  triggerAndroidApkInstall,
} from "../../services/updater";
import { formatErrorMessage } from "../storeHelpers";
import type { PlayerState } from "../usePlayerStore";

export type UpdaterSlice = Pick<
  PlayerState,
  | "updateInfo"
  | "updateProgress"
  | "updateError"
  | "isCheckingUpdates"
  | "isInstallingUpdate"
  | "isUpdateModalOpen"
  | "updateNeedsAndroidPermission"
  | "downloadedUpdatePath"
  | "dismissedUpdateVersion"
  | "lastUpdateCheckAt"
  | "checkForAppUpdates"
  | "openUpdateModal"
  | "closeUpdateModal"
  | "skipUpdateVersion"
  | "retryAndroidApkInstall"
  | "installAvailableUpdate"
>;

export const createUpdaterSlice: StateCreator<
  PlayerState,
  [],
  [],
  UpdaterSlice
> = (set, get) => ({
      updateInfo: null,
      updateProgress: null,
      updateError: null,
      isCheckingUpdates: false,
      isInstallingUpdate: false,
      isUpdateModalOpen: false,
      updateNeedsAndroidPermission: false,
      downloadedUpdatePath: null,
      dismissedUpdateVersion: null,
      lastUpdateCheckAt: null,
      checkForAppUpdates: async (silent = false) => {
        if (get().isCheckingUpdates) return;
        set({ isCheckingUpdates: true, updateError: null });
        const lang = resolveLanguage(get().settings.language);
        try {
          const result = await checkForUpdates();
          set({
            updateInfo: result,
            isCheckingUpdates: false,
            lastUpdateCheckAt: Date.now(),
          });

          if (result.hasUpdate) {
            const dismissed = get().dismissedUpdateVersion;
            if (!silent || dismissed !== result.latestVersion) {
              set({ isUpdateModalOpen: true });
              if (
                get().settings.autoInstallUpdates &&
                result.assetUrl &&
                result.assetName
              ) {
                get().showToast(
                  translate(lang, "update.autoInstallToast", {
                    version: result.latestVersion,
                  }),
                  "info",
                );
                void get().installAvailableUpdate();
              }
            }
          } else if (!silent) {
            get().showToast(
              translate(lang, "update.upToDateToast", {
                version: result.currentVersion,
              }),
              "success",
            );
          }
        } catch (err) {
          const msg = formatErrorMessage(
            err,
            translate(lang, "update.checkError"),
          );
          set({ isCheckingUpdates: false, updateError: msg });
          if (!silent) {
            get().showToast(msg, "error");
          }
        }
      },

      openUpdateModal: () =>
        set({
          isUpdateModalOpen: true,
          updateError: null,
        }),

      closeUpdateModal: () => {
        if (get().isInstallingUpdate) return;
        set({ isUpdateModalOpen: false });
      },

      skipUpdateVersion: (version) =>
        set({
          dismissedUpdateVersion: version,
          isUpdateModalOpen: false,
        }),

      retryAndroidApkInstall: () => {
        const path = get().downloadedUpdatePath;
        if (!path) return;
        const lang = resolveLanguage(get().settings.language);
        const status = triggerAndroidApkInstall(path);
        if (status === "started") {
          set({ updateNeedsAndroidPermission: false });
        } else if (status === "needs_permission") {
          set({ updateNeedsAndroidPermission: true });
          get().showToast(translate(lang, "update.androidPermissionToast"), "info");
        } else {
          set({
            updateError: translate(lang, "update.androidLaunchError"),
          });
        }
      },

      installAvailableUpdate: async () => {
        const info = get().updateInfo;
        if (!info || !info.hasUpdate || get().isInstallingUpdate) return;
        const lang = resolveLanguage(get().settings.language);
        if (!info.assetUrl || !info.assetName) {
          set({
            updateError: translate(lang, "update.noAssetError"),
          });
          return;
        }

        set({
          isInstallingUpdate: true,
          updateError: null,
          updateNeedsAndroidPermission: false,
          updateProgress: {
            stage: "downloading",
            downloadedBytes: 0,
            totalBytes: info.assetSize || 0,
            percent: 0,
            message: translate(lang, "update.stagePreparing"),
          },
        });

        try {
          const res = await downloadAndInstallUpdate(info);
          set({ downloadedUpdatePath: res.filePath });

          if (res.action === "android_install") {
            const installStatus = triggerAndroidApkInstall(res.filePath);
            if (installStatus === "needs_permission") {
              set({
                isInstallingUpdate: false,
                updateNeedsAndroidPermission: true,
                updateProgress: null,
              });
              get().showToast(translate(lang, "update.androidPermissionToast"), "info");
              return;
            }
            if (installStatus === "started") {
              set({ isInstallingUpdate: false, updateProgress: null });
              return;
            }
            set({
              isInstallingUpdate: false,
              updateProgress: null,
              updateError: translate(lang, "update.androidLaunchError"),
            });
            return;
          }

          // Windows: Rust launches passive Setup (/P /R /UPDATE) or exe replacer and exits cleanly
          set({
            updateProgress: {
              stage: "installing",
              downloadedBytes: info.assetSize || 0,
              totalBytes: info.assetSize || 0,
              percent: 100,
              message: translate(lang, "update.stageInstalling"),
            },
          });
        } catch (err) {
          set({
            isInstallingUpdate: false,
            updateProgress: null,
            updateError: formatErrorMessage(
              err,
              translate(lang, "update.checkError"),
            ),
          });
        }
      },
});
