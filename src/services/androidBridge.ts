export interface BodoNativeBridge {
  // Media notification / foreground service (audioEngine.ts)
  updateMediaState?: (
    title: string,
    artist: string,
    album: string,
    artworkUrl: string,
    isPlaying: boolean,
    isBuffering: boolean,
    positionMs: number,
    durationMs: number,
    playbackRate: number,
  ) => void;
  stopMediaNotification?: () => void;

  // Storage / SAF downloads (integrations.ts)
  pickDownloadFolder?: () => void;
  exportDownloadedAudio?: (
    srcPath: string,
    displayName: string,
    mimeType: string,
    treeUriStr: string,
  ) => string;

  // Local audio pickers (soundcloud.ts)
  pickLocalAudioFiles?: () => void;
  pickLocalAudioFolder?: () => void;

  // APK updater (updater.ts)
  installApk?: (filePath: string) => string;

  // Android Auto browse tree (runtimeObservers.ts)
  updateBrowseLibrary?: (json: string) => void;
}

export interface BodoWindow extends Window {
  BodoNative?: BodoNativeBridge;
  __bodoHandleBack?: () => boolean;
  __bodoMediaAction?: (action: string, arg?: number | string) => void;
  __bodoOnDownloadFolderPicked?: (json: string) => void;
  __bodoOnLocalAudioPicked?: (json: string) => void;
}

export function getBodoWindow(): BodoWindow | undefined {
  if (typeof window === "undefined") return undefined;
  return window as BodoWindow;
}

export function getBodoNative(): BodoNativeBridge | undefined {
  return getBodoWindow()?.BodoNative;
}
