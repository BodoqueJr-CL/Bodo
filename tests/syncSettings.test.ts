import { describe, expect, it } from "bun:test";
import { buildSyncPayload, mergeSyncPayloads } from "../src/services/sync";
import { DEFAULT_SETTINGS, type AppSettings } from "../src/types/music";

describe("sync appearance conflict resolution", () => {
  const baseSource = (settings: AppSettings) => ({
    playlists: [],
    likedTracks: [],
    history: [],
    pinnedYouTubeVersions: {},
    deletedPlaylists: {},
    deletedLikes: {},
    settings,
    os: "windows",
  });

  it("keeps newer local theme and custom colors when peer merge snapshot is stale", () => {
    const localSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      appTheme: "liquid-glass",
      accentColor: "#00d4ff",
      customBgColor: "#091018",
      glassBlur: 22,
      visualizerStyle: "wave",
      visualizerPlacement: "compact",
      appearanceUpdatedAt: 2000,
    };
    const stalePeerSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      appTheme: "bodo",
      accentColor: "#ff4b33",
      customBgColor: null,
      glassBlur: 15,
      appearanceUpdatedAt: 1000,
    };

    const incoming = buildSyncPayload(baseSource(stalePeerSettings), {
      syncAppearance: true,
    });
    const merged = mergeSyncPayloads(baseSource(localSettings), incoming, "merge", {
      syncAppearance: true,
    });

    expect(merged.settings.appTheme).toBe("liquid-glass");
    expect(merged.settings.accentColor).toBe("#00d4ff");
    expect(merged.settings.customBgColor).toBe("#091018");
    expect(merged.settings.glassBlur).toBe(22);
    expect(merged.settings.visualizerStyle).toBe("wave");
    expect(merged.settings.visualizerPlacement).toBe("compact");
    expect(merged.settings.appearanceUpdatedAt).toBe(2000);
  });

  it("applies newer incoming theme during merge and always applies on explicit pull", () => {
    const localSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      appTheme: "bodo",
      accentColor: "#ff4b33",
      appearanceUpdatedAt: 2000,
    };
    const newerPeerSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      appTheme: "greenify",
      accentColor: "#1db954",
      visualizerStyle: "mirror",
      visualizerPlacement: "compact",
      appearanceUpdatedAt: 3000,
    };

    const incomingNewer = buildSyncPayload(baseSource(newerPeerSettings), {
      syncAppearance: true,
    });
    const mergedNewer = mergeSyncPayloads(baseSource(localSettings), incomingNewer, "merge", {
      syncAppearance: true,
    });

    expect(mergedNewer.settings.appTheme).toBe("greenify");
    expect(mergedNewer.settings.accentColor).toBe("#1db954");
    expect(mergedNewer.settings.visualizerStyle).toBe("mirror");
    expect(mergedNewer.settings.visualizerPlacement).toBe("compact");
    expect(mergedNewer.settings.appearanceUpdatedAt).toBe(3000);

    const staleIncoming = buildSyncPayload(
      baseSource({ ...DEFAULT_SETTINGS, appTheme: "bodo", accentColor: "#ff4b33", appearanceUpdatedAt: 500 }),
      { syncAppearance: true },
    );
    const pulled = mergeSyncPayloads(baseSource(newerPeerSettings), staleIncoming, "pull", {
      syncAppearance: true,
    });

    expect(pulled.settings.appTheme).toBe("bodo");
    expect(pulled.settings.accentColor).toBe("#ff4b33");
  });
});
