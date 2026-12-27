import type { StateCreator } from "zustand/vanilla";
import { tRuntime } from "../../i18n";
import {
  generateMcpToken,
  getMcpStatus,
  startMcpServer,
  stopMcpServer,
  updateMcpSnapshot,
} from "../../services/mcp";
import { getStorageInfo, openStorageFolder } from "../../services/soundcloud";
import { buildMcpSnapshot } from "../mcpBridge";
import { formatErrorMessage } from "../storeHelpers";
import type { PlayerState } from "../usePlayerStore";

export type StorageMcpSlice = Pick<
  PlayerState,
  | "storageInfo"
  | "refreshStorageInfo"
  | "openStorageDir"
  | "mcpConfig"
  | "mcpServerInfo"
  | "isMcpBusy"
  | "mcpError"
  | "updateMcpConfig"
  | "refreshMcpStatus"
  | "regenerateMcpToken"
  | "startMcp"
  | "stopMcp"
>;

export const createStorageMcpSlice: StateCreator<
  PlayerState,
  [],
  [],
  StorageMcpSlice
> = (set, get) => ({
      storageInfo: null,
      refreshStorageInfo: async () => {
        try {
          const info = await getStorageInfo();
          set({ storageInfo: info });
        } catch {
          // ignore outside Tauri
        }
      },
      openStorageDir: async () => {
        try {
          await openStorageFolder();
        } catch (err) {
          get().showToast(
            formatErrorMessage(err, tRuntime("toast.openFolderError")),
            "error",
          );
        }
      },

      mcpConfig: {
        autoStart: false,
        port: 47825,
        requireAuth: true,
        token: "",
      },
      mcpServerInfo: null,
      isMcpBusy: false,
      mcpError: null,
      updateMcpConfig: (partial) =>
        set((state) => ({
          mcpConfig: { ...state.mcpConfig, ...partial },
        })),
      refreshMcpStatus: async () => {
        try {
          const info = await getMcpStatus();
          set({ mcpServerInfo: info });
        } catch {
          // ignore outside Tauri
        }
      },
      regenerateMcpToken: async () => {
        try {
          const token = await generateMcpToken();
          set((state) => ({
            mcpConfig: { ...state.mcpConfig, token },
          }));
          if (get().mcpServerInfo?.running) {
            await get().startMcp({ token, requireAuth: get().mcpConfig.requireAuth });
          }
        } catch {
          // ignore
        }
      },
      startMcp: async (override) => {
        if (get().isMcpBusy) return;
        const cfg = { ...get().mcpConfig, ...(override ?? {}) };
        set({ isMcpBusy: true, mcpError: null });
        try {
          let token = cfg.token;
          if (cfg.requireAuth && !token) {
            token = await generateMcpToken();
            set((state) => ({ mcpConfig: { ...state.mcpConfig, token } }));
          }
          const info = await startMcpServer(
            cfg.port || 47825,
            cfg.requireAuth,
            token || null,
          );
          set({ mcpServerInfo: info, isMcpBusy: false });
          void updateMcpSnapshot(buildMcpSnapshot(get())).catch(() => {});
        } catch (err) {
          set({
            isMcpBusy: false,
            mcpError: formatErrorMessage(err, tRuntime("toast.mcpStartError")),
          });
        }
      },
      stopMcp: async () => {
        if (get().isMcpBusy) return;
        set({ isMcpBusy: true, mcpError: null });
        try {
          const info = await stopMcpServer();
          set({ mcpServerInfo: info, isMcpBusy: false });
        } catch (err) {
          set({
            isMcpBusy: false,
            mcpError: formatErrorMessage(err, tRuntime("toast.mcpStopError")),
          });
        }
      },
});
