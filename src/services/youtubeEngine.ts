import { tRuntime } from "../i18n";

export interface YouTubeCallbacks {
  onTimeUpdate: (currentTimeSec: number, durationSec: number) => void;
  onEnded: () => void;
  onPlaying: () => void;
  onPause: () => void;
  onBuffering: () => void;
  onError: (message: string) => void;
  onResolvedVideoId?: (videoId: string) => void;
}

interface YTPlayerInstance {
  loadVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  setVolume: (volume: number) => void;
  setPlaybackRate: (rate: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
}

interface YTNamespace {
  Player: new (
    elementId: string,
    config: {
      width?: string | number;
      height?: string | number;
      videoId?: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
        onError?: (event: { data: number }) => void;
      };
    },
  ) => YTPlayerInstance;
  PlayerState: {
    UNSTARTED: number;
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<YTNamespace> | null = null;
const YOUTUBE_API_LOAD_TIMEOUT_MS = 12_000;

function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (apiPromise) return apiPromise;

  apiPromise = new Promise<YTNamespace>((resolve, reject) => {
    let settled = false;
    const prevCallback = window.onYouTubeIframeAPIReady;
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    );

    const cleanup = (timer: ReturnType<typeof setTimeout>) => {
      clearTimeout(timer);
      if (existing) {
        existing.removeEventListener("error", onScriptError);
      }
    };

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup(timeoutId);
      apiPromise = null;
      reject(new Error(message));
    };

    const onScriptError = () => {
      fail(tRuntime("youtube.loadFailed"));
    };

    const timeoutId = setTimeout(() => {
      fail(tRuntime("youtube.loadFailed"));
    }, YOUTUBE_API_LOAD_TIMEOUT_MS);

    window.onYouTubeIframeAPIReady = () => {
      if (settled) return;
      settled = true;
      cleanup(timeoutId);
      prevCallback?.();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        apiPromise = null;
        reject(new Error(tRuntime("youtube.apiUnavailable")));
      }
    };

    if (existing) {
      existing.addEventListener("error", onScriptError, { once: true });
    } else {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = onScriptError;
      document.head.appendChild(script);
    }
  });

  return apiPromise;
}

class YouTubeEngine {
  private player: YTPlayerInstance | null = null;
  private readyPromise: Promise<YTPlayerInstance> | null = null;
  private callbacks: YouTubeCallbacks | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private candidates: string[] = [];
  private candidateIndex = 0;
  private sessionToken = 0;
  private active = false;
  private targetGainPct = 50;
  private targetRate = 1;

  public init(callbacks: YouTubeCallbacks) {
    this.callbacks = callbacks;
  }

  private clearTimer() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private startTimer() {
    this.clearTimer();
    this.timer = setInterval(() => {
      if (!this.active || !this.player || !this.callbacks) return;
      try {
        const current = this.player.getCurrentTime() || 0;
        const duration = this.player.getDuration() || 0;
        this.callbacks.onTimeUpdate(current, duration);
      } catch {
        // Ignore transient player state reads.
      }
    }, 250);
  }

  private ensurePlayer(): Promise<YTPlayerInstance> {
    if (this.player) return Promise.resolve(this.player);
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = loadYouTubeApi()
      .then((YT) => {
        return new Promise<YTPlayerInstance>((resolve, reject) => {
          const host = document.getElementById("yt-player-host");
          if (!host) {
            this.readyPromise = null;
            reject(new Error(tRuntime("youtube.hostMissing")));
            return;
          }

          const playerVars: Record<string, string | number> = {
            autoplay: 1,
            controls: 1,
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
          };
          if (window.location.origin.startsWith("http")) {
            playerVars.origin = window.location.origin;
          }

          const instance = new YT.Player("yt-player-host", {
            width: "100%",
            height: "100%",
            playerVars,
            events: {
              onReady: () => {
                this.player = instance;
                try {
                  instance.setVolume(this.targetGainPct);
                  instance.setPlaybackRate(this.targetRate);
                } catch {
                  // Ignore early setter calls.
                }
                resolve(instance);
              },
              onStateChange: (event) => {
                if (!this.active || !this.callbacks) return;
                const state = event.data;
                if (state === YT.PlayerState.PLAYING) {
                  this.startTimer();
                  this.callbacks.onPlaying();
                  const currentId = this.candidates[this.candidateIndex];
                  if (currentId) {
                    this.callbacks.onResolvedVideoId?.(currentId);
                  }
                } else if (state === YT.PlayerState.PAUSED) {
                  this.clearTimer();
                  this.callbacks.onPause();
                } else if (state === YT.PlayerState.BUFFERING) {
                  this.callbacks.onBuffering();
                } else if (state === YT.PlayerState.ENDED) {
                  this.clearTimer();
                  this.callbacks.onEnded();
                }
              },
              onError: () => {
                if (!this.active) return;
                const nextIdx = this.candidateIndex + 1;
                if (nextIdx < this.candidates.length) {
                  this.candidateIndex = nextIdx;
                  try {
                    instance.loadVideoById({ videoId: this.candidates[nextIdx] });
                    return;
                  } catch {
                    // Fall through to error callback.
                  }
                }
                this.clearTimer();
                this.callbacks?.onError(tRuntime("youtube.restrictedError"));
              },
            },
          });
        });
      })
      .catch((err) => {
        this.readyPromise = null;
        throw err;
      });

    return this.readyPromise;
  }

  public async loadCandidates(
    videoIds: string[],
    gainPct: number,
    playbackRate: number,
  ) {
    const token = ++this.sessionToken;
    this.active = true;
    this.candidates = videoIds.filter(Boolean);
    this.candidateIndex = 0;
    this.targetGainPct = Math.max(0, Math.min(100, Math.round(gainPct)));
    this.targetRate = playbackRate;

    if (this.candidates.length === 0) {
      this.callbacks?.onError(tRuntime("youtube.noMatchError"));
      return;
    }

    this.callbacks?.onBuffering();
    try {
      const player = await this.ensurePlayer();
      if (token !== this.sessionToken || !this.active) return;
      player.setVolume(this.targetGainPct);
      player.setPlaybackRate(this.targetRate);
      player.loadVideoById({ videoId: this.candidates[0] });
    } catch (error) {
      if (token !== this.sessionToken || !this.active) return;
      const msg =
        error instanceof Error
          ? error.message
          : tRuntime("youtube.initError");
      this.callbacks?.onError(msg);
    }
  }

  public getCurrentTimeSec(): number {
    if (!this.player) return 0;
    try {
      const cur = this.player.getCurrentTime();
      return Number.isFinite(cur) && cur >= 0 ? cur : 0;
    } catch {
      return 0;
    }
  }

  public getDurationSec(): number {
    if (!this.player) return 0;
    try {
      const dur = this.player.getDuration();
      return Number.isFinite(dur) && dur > 0 ? dur : 0;
    } catch {
      return 0;
    }
  }

  public play() {
    if (!this.active || !this.player) return;
    try {
      this.player.playVideo();
    } catch {
      // Ignore.
    }
  }

  public pause() {
    this.clearTimer();
    if (!this.player) return;
    try {
      this.player.pauseVideo();
    } catch {
      // Ignore.
    }
  }

  public stop() {
    this.sessionToken += 1;
    this.active = false;
    this.clearTimer();
    if (!this.player) return;
    try {
      this.player.stopVideo();
    } catch {
      // Ignore.
    }
  }

  public seekToRatio(ratio: number) {
    if (!this.active || !this.player) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    try {
      const duration = this.player.getDuration();
      if (Number.isFinite(duration) && duration > 0) {
        this.player.seekTo(duration * clamped, true);
      }
    } catch {
      // Ignore.
    }
  }

  public setGainPct(gainPct: number) {
    this.targetGainPct = Math.max(0, Math.min(100, Math.round(gainPct)));
    if (!this.player) return;
    try {
      this.player.setVolume(this.targetGainPct);
    } catch {
      // Ignore.
    }
  }

  public setPlaybackRate(rate: number) {
    this.targetRate = rate;
    if (!this.player) return;
    try {
      this.player.setPlaybackRate(rate);
    } catch {
      // Ignore.
    }
  }
}

export const youtubeEngine = new YouTubeEngine();
