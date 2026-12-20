import Hls from "hls.js";
import type { AppSettings, AudioQuality, Track } from "../types/music";
import { resolveTrackStream } from "./soundcloud";

export interface AudioCallbacks {
  onTimeUpdate: (currentTimeSec: number, durationSec: number) => void;
  onEnded: () => void;
  onPlaying: () => void;
  onPause: () => void;
  onBuffering: () => void;
  onError: (message: string) => void;
  onPrev: () => void;
  onNext: () => void;
}

type AudioSettingsSlice = Pick<
  AppSettings,
  | "audioQuality"
  | "eqEnabled"
  | "eqBands"
  | "normalizeVolume"
  | "playbackRate"
  | "lowRamBuffer"
>;

const EQ_FREQUENCIES: { freq: number; type: BiquadFilterType }[] = [
  { freq: 60, type: "lowshelf" },
  { freq: 230, type: "peaking" },
  { freq: 910, type: "peaking" },
  { freq: 3600, type: "peaking" },
  { freq: 14000, type: "highshelf" },
];

class AudioEngine {
  private audio: HTMLAudioElement;
  private hls: Hls | null = null;
  private loadToken = 0;
  private callbacks: AudioCallbacks | null = null;

  // Lazy Web Audio EQ / normalization graph
  private audioCtx: AudioContext | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private compressorNode: DynamicsCompressorNode | null = null;
  private graphFailed = false;

  // Cached audio preferences
  private audioQuality: AudioQuality = "high";
  private eqEnabled = false;
  private eqBands: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  private normalizeVolume = false;
  private lowRamBuffer = false;

  constructor() {
    this.audio = new Audio();
    this.audio.preload = "auto";
    this.audio.crossOrigin = "anonymous";
    this.bindAudioEvents();
  }

  public init(callbacks: AudioCallbacks, initialVolume: number) {
    this.callbacks = callbacks;
    this.setVolume(initialVolume);
    this.bindMediaSessionHandlers();
  }

  private ensureAudioGraph() {
    if (this.audioCtx || this.graphFailed) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) {
        this.graphFailed = true;
        return;
      }

      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(this.audio);
      const filters = EQ_FREQUENCIES.map(({ freq, type }) => {
        const node = ctx.createBiquadFilter();
        node.type = type;
        node.frequency.value = freq;
        node.Q.value = type === "peaking" ? 1.1 : 0.7;
        node.gain.value = 0;
        return node;
      });

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -24;
      compressor.knee.value = 30;
      compressor.ratio.value = 1;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.25;

      let prev: AudioNode = source;
      for (const filter of filters) {
        prev.connect(filter);
        prev = filter;
      }
      prev.connect(compressor);
      compressor.connect(ctx.destination);

      this.audioCtx = ctx;
      this.eqFilters = filters;
      this.compressorNode = compressor;
      this.syncGraphParams();
    } catch {
      this.graphFailed = true;
    }
  }

  private syncGraphParams() {
    if (!this.audioCtx || !this.compressorNode || this.eqFilters.length === 0) {
      return;
    }
    const now = this.audioCtx.currentTime;
    this.eqFilters.forEach((filter, idx) => {
      const targetGain = this.eqEnabled ? this.eqBands[idx] ?? 0 : 0;
      filter.gain.setTargetAtTime(targetGain, now, 0.03);
    });

    const targetRatio = this.normalizeVolume ? 6 : 1;
    const targetThreshold = this.normalizeVolume ? -18 : 0;
    this.compressorNode.ratio.setTargetAtTime(targetRatio, now, 0.04);
    this.compressorNode.threshold.setTargetAtTime(targetThreshold, now, 0.04);
  }

  private resumeContextIfNeeded() {
    if (this.audioCtx && this.audioCtx.state === "suspended") {
      void this.audioCtx.resume().catch(() => {});
    }
  }

  public applyAudioSettings(settings: AudioSettingsSlice) {
    this.audioQuality = settings.audioQuality;
    this.eqEnabled = settings.eqEnabled;
    this.eqBands = [...settings.eqBands] as [number, number, number, number, number];
    this.normalizeVolume = settings.normalizeVolume;
    this.lowRamBuffer = settings.lowRamBuffer;
    this.audio.playbackRate = Math.max(0.5, Math.min(2, settings.playbackRate || 1));

    if (settings.eqEnabled || settings.normalizeVolume) {
      this.ensureAudioGraph();
    }
    this.syncGraphParams();
  }

  private bindAudioEvents() {
    this.audio.addEventListener("timeupdate", () => {
      if (!this.callbacks) return;
      const duration = Number.isFinite(this.audio.duration)
        ? this.audio.duration
        : 0;
      this.callbacks.onTimeUpdate(this.audio.currentTime || 0, duration);
    });

    this.audio.addEventListener("ended", () => {
      this.callbacks?.onEnded();
    });

    this.audio.addEventListener("playing", () => {
      this.callbacks?.onPlaying();
    });

    this.audio.addEventListener("pause", () => {
      if (!this.audio.ended) {
        this.callbacks?.onPause();
      }
    });

    this.audio.addEventListener("waiting", () => {
      this.callbacks?.onBuffering();
    });

    this.audio.addEventListener("error", () => {
      if (this.audio.src) {
        this.callbacks?.onError("Error al reproducir el stream de audio.");
      }
    });
  }

  private bindMediaSessionHandlers() {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler("play", () => {
        void this.play();
      });
      navigator.mediaSession.setActionHandler("pause", () => {
        this.pause();
      });
      navigator.mediaSession.setActionHandler("previoustrack", () => {
        this.callbacks?.onPrev();
      });
      navigator.mediaSession.setActionHandler("nexttrack", () => {
        this.callbacks?.onNext();
      });
      navigator.mediaSession.setActionHandler("seekto", (details) => {
        if (
          typeof details.seekTime === "number" &&
          Number.isFinite(this.audio.duration) &&
          this.audio.duration > 0
        ) {
          this.audio.currentTime = Math.max(
            0,
            Math.min(this.audio.duration, details.seekTime),
          );
        }
      });
    } catch {
      // Some WebView implementations omit specific mediaSession actions.
    }
  }

  private updateMediaMetadata(track: Track) {
    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") {
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        artwork: track.artworkUrl
          ? [{ src: track.artworkUrl, sizes: "500x500", type: "image/jpeg" }]
          : [],
      });
    } catch {
      // Ignore metadata failures.
    }
  }

  private destroyHls() {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
  }

  public async loadAndPlay(track: Track) {
    const token = ++this.loadToken;
    this.callbacks?.onBuffering();
    this.updateMediaMetadata(track);

    if (this.eqEnabled || this.normalizeVolume) {
      this.ensureAudioGraph();
    }
    this.resumeContextIfNeeded();

    this.destroyHls();
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();

    try {
      const stream = await resolveTrackStream(
        track.id,
        track.transcodings ?? [],
        track.trackAuthorization ?? null,
        this.audioQuality,
      );

      if (token !== this.loadToken) return;

      const isHls =
        stream.protocol === "hls" ||
        stream.url.includes(".m3u8") ||
        stream.mimeType.includes("mpegurl");

      if (isHls && Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          maxBufferLength: this.lowRamBuffer ? 15 : 30,
          maxMaxBufferLength: this.lowRamBuffer ? 30 : 60,
          backBufferLength: this.lowRamBuffer ? 8 : 15,
        });
        this.hls = hls;

        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (token !== this.loadToken) return;
          if (data.fatal) {
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              hls.startLoad();
            } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
            } else {
              this.destroyHls();
              this.callbacks?.onError(
                "No se pudo decodificar esta canción de SoundCloud.",
              );
            }
          }
        });

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (token !== this.loadToken) return;
          this.resumeContextIfNeeded();
          void this.audio.play().catch(() => {
            this.callbacks?.onPause();
          });
        });

        hls.loadSource(stream.url);
        hls.attachMedia(this.audio);
      } else {
        this.audio.src = stream.url;
        this.audio.load();
        this.resumeContextIfNeeded();
        await this.audio.play();
      }
    } catch (error) {
      if (token !== this.loadToken) return;
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : "No se pudo reproducir esta canción.";
      this.callbacks?.onError(message);
    }
  }

  public async play() {
    if (!this.audio.src && !this.hls) return;
    this.resumeContextIfNeeded();
    try {
      await this.audio.play();
    } catch {
      this.callbacks?.onPause();
    }
  }

  public pause() {
    this.audio.pause();
  }

  public seekToRatio(ratio: number) {
    const clamped = Math.max(0, Math.min(1, ratio));
    if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
      this.audio.currentTime = this.audio.duration * clamped;
    }
  }

  public setVolume(volume: number) {
    this.audio.volume = Math.max(0, Math.min(1, volume));
  }
}

export const audioEngine = new AudioEngine();
