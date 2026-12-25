import { convertFileSrc } from "@tauri-apps/api/core";
import Hls from "hls.js";
import type { AppSettings, AudioQuality, SkipSegment, Track } from "../types/music";
import {
  getYouTubeSkipSegments,
  resolveMediaSrc,
  resolveTrackStream,
  resolveYouTubeAudioStream,
  syncWindowsAudioSession,
} from "./soundcloud";
import { youtubeEngine } from "./youtubeEngine";

export interface AudioCallbacks {
  onTimeUpdate: (currentTimeSec: number, durationSec: number) => void;
  onEnded: () => void;
  onPlaying: () => void;
  onPause: () => void;
  onBuffering: () => void;
  onError: (message: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onResolvedYouTubeId?: (trackId: string, videoId: string) => void;
  onBackendChange?: (backend: "html" | "youtube") => void;
  onSegmentSkipped?: (kind: "intro" | "outro" | "segment") => void;
}

type AudioSettingsSlice = Pick<
  AppSettings,
  | "audioQuality"
  | "eqEnabled"
  | "eqBands"
  | "normalizeVolume"
  | "playbackRate"
  | "lowRamBuffer"
  | "skipMusicIntros"
>;

const EQ_FREQUENCIES: { freq: number; type: BiquadFilterType }[] = [
  { freq: 60, type: "lowshelf" },
  { freq: 230, type: "peaking" },
  { freq: 910, type: "peaking" },
  { freq: 3600, type: "peaking" },
  { freq: 14000, type: "highshelf" },
];

export function toPerceptualGain(sliderValue: number): number {
  const clamped = Math.max(0, Math.min(1, sliderValue));
  if (clamped <= 0.002) return 0;
  return Math.pow(clamped, 2.8);
}

export function usesYouTubePlayback(track: Track | null | undefined): boolean {
  if (!track || track.isLocal) return false;
  return (
    Boolean(track.youtubeVideoId) ||
    track.sourcePlatform === "youtube" ||
    track.sourcePlatform === "spotify"
  );
}

class AudioEngine {
  private audio: HTMLAudioElement;
  private hls: Hls | null = null;
  private loadToken = 0;
  private callbacks: AudioCallbacks | null = null;
  private activeBackend: "html" | "youtube" = "html";
  private currentTrackId: string | null = null;
  private currentTrack: Track | null = null;
  private currentTrackViaYtDlp = false;
  private ytDlpRetryAttempted = false;
  private currentVolume = 0.72;
  private currentPlaybackRate = 1;

  // Lazy Web Audio EQ / normalization graph (for SoundCloud & local tracks)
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
  private skipMusicIntros = true;
  private skipSegments: SkipSegment[] = [];
  private skippedSegmentKeys = new Set<string>();
  private manualSeekUntil = 0;
  private pendingSeekSec: number | null = null;
  private pendingAutoPlay = true;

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

    youtubeEngine.init({
      onTimeUpdate: (cur, dur) => {
        if (this.activeBackend === "youtube") {
          this.callbacks?.onTimeUpdate(cur, dur);
        }
      },
      onEnded: () => {
        if (this.activeBackend === "youtube") {
          this.callbacks?.onEnded();
        }
      },
      onPlaying: () => {
        if (this.activeBackend === "youtube") {
          this.callbacks?.onPlaying();
        }
      },
      onPause: () => {
        if (this.activeBackend === "youtube") {
          this.callbacks?.onPause();
        }
      },
      onBuffering: () => {
        if (this.activeBackend === "youtube") {
          this.callbacks?.onBuffering();
        }
      },
      onError: (msg) => {
        if (this.activeBackend === "youtube") {
          this.callbacks?.onError(msg);
        }
      },
      onResolvedVideoId: (videoId) => {
        if (this.currentTrackId) {
          this.callbacks?.onResolvedYouTubeId?.(this.currentTrackId, videoId);
        }
      },
    });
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
    this.skipMusicIntros = settings.skipMusicIntros ?? true;
    const rate = Math.max(0.5, Math.min(2, settings.playbackRate || 1));
    this.currentPlaybackRate = rate;
    this.audio.playbackRate = rate;
    youtubeEngine.setPlaybackRate(rate);

    if (settings.eqEnabled || settings.normalizeVolume) {
      this.ensureAudioGraph();
    }
    this.syncGraphParams();
  }

  private checkSkipSegments() {
    if (
      this.activeBackend !== "html" ||
      !this.skipMusicIntros ||
      this.skipSegments.length === 0 ||
      Date.now() < this.manualSeekUntil ||
      this.audio.paused
    ) {
      return;
    }
    const cur = this.audio.currentTime || 0;
    const dur = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;

    for (const seg of this.skipSegments) {
      if (cur >= seg.startSec - 0.15 && cur < seg.endSec - 0.35) {
        const key = `${seg.startSec.toFixed(1)}-${seg.endSec.toFixed(1)}`;
        if (this.skippedSegmentKeys.has(key)) continue;
        this.skippedSegmentKeys.add(key);

        if (dur > 0 && seg.endSec >= dur - 1.5) {
          this.callbacks?.onSegmentSkipped?.("outro");
          this.callbacks?.onEnded();
        } else {
          this.audio.currentTime = seg.endSec;
          this.callbacks?.onSegmentSkipped?.(seg.startSec <= 5 ? "intro" : "segment");
        }
        return;
      }
    }
  }

  private fetchSkipSegmentsForVideo(videoId: string, token: number) {
    if (!this.skipMusicIntros || !videoId) return;
    void getYouTubeSkipSegments(videoId)
      .then((segments) => {
        if (token !== this.loadToken || !Array.isArray(segments) || segments.length === 0) {
          return;
        }
        this.skipSegments = segments;
        this.checkSkipSegments();
      })
      .catch(() => {});
  }

  private bindAudioEvents() {
    this.audio.addEventListener("loadedmetadata", () => {
      if (this.activeBackend !== "html") return;
      this.applyPendingSeekIfReady();
    });

    this.audio.addEventListener("canplay", () => {
      if (this.activeBackend !== "html") return;
      this.applyPendingSeekIfReady();
    });

    this.audio.addEventListener("timeupdate", () => {
      if (this.activeBackend !== "html" || !this.callbacks) return;
      this.checkSkipSegments();
      const duration = Number.isFinite(this.audio.duration)
        ? this.audio.duration
        : 0;
      this.callbacks.onTimeUpdate(this.audio.currentTime || 0, duration);
    });

    this.audio.addEventListener("ended", () => {
      if (this.activeBackend === "html") this.callbacks?.onEnded();
    });

    this.audio.addEventListener("playing", () => {
      if (this.activeBackend === "html") {
        this.checkSkipSegments();
        this.callbacks?.onPlaying();
        if ("mediaSession" in navigator) {
          try {
            navigator.mediaSession.playbackState = "playing";
          } catch {
            // Ignore unsupported MediaSession state
          }
        }
        syncWindowsAudioSession();
        setTimeout(() => syncWindowsAudioSession(), 400);
      }
    });

    this.audio.addEventListener("pause", () => {
      if (this.activeBackend === "html" && !this.audio.ended) {
        if ("mediaSession" in navigator) {
          try {
            navigator.mediaSession.playbackState = "paused";
          } catch {
            // Ignore unsupported MediaSession state
          }
        }
        this.callbacks?.onPause();
      }
    });

    this.audio.addEventListener("waiting", () => {
      if (this.activeBackend === "html") this.callbacks?.onBuffering();
    });

    this.audio.addEventListener("error", () => {
      if (this.activeBackend === "html" && this.audio.src) {
        if (
          this.currentTrackViaYtDlp &&
          !this.ytDlpRetryAttempted &&
          this.currentTrack
        ) {
          this.ytDlpRetryAttempted = true;
          void this.retryYtDlpFresh(this.currentTrack, this.loadToken);
          return;
        }
        this.callbacks?.onError("Error al reproducir el archivo o stream de audio.");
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
    } catch {
      // Some WebView implementations omit specific mediaSession actions.
    }
  }

  private updateMediaMetadata(track: Track) {
    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") {
      return;
    }
    try {
      const art = resolveMediaSrc(track.artworkUrl);
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        artwork: art ? [{ src: art, sizes: "500x500", type: "image/jpeg" }] : [],
      });
    } catch {
      // Ignore metadata failures.
    }
  }

  private applyPendingSeekIfReady() {
    if (this.pendingSeekSec === null) return;
    const dur = this.audio.duration;
    if (!Number.isFinite(dur) || dur <= 0) return;
    const target = Math.max(0, Math.min(dur - 0.35, this.pendingSeekSec));
    this.pendingSeekSec = null;
    this.manualSeekUntil = Date.now() + 2500;
    try {
      this.audio.currentTime = target;
    } catch {
      // Ignore if media element isn't seekable yet.
    }
  }

  public getCurrentTimeSec(): number {
    if (this.activeBackend === "html") {
      return Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
    }
    return 0;
  }

  private destroyHls() {
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
  }

  private stopHtmlAudio() {
    this.destroyHls();
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
  }

  private async retryYtDlpFresh(track: Track, token: number) {
    if (token !== this.loadToken) return;
    try {
      const resolved = await resolveYouTubeAudioStream(
        track.title,
        track.artist,
        track.durationMs,
        null,
        this.audioQuality,
        true,
      );
      if (token !== this.loadToken) return;
      this.callbacks?.onResolvedYouTubeId?.(track.id, resolved.videoId);
      this.currentTrack = { ...track, youtubeVideoId: resolved.videoId };
      const baseUrl =
        resolved.url && resolved.url.trim().length > 0
          ? resolved.url
          : convertFileSrc(resolved.streamKey, "ytaudio");
      const sep = baseUrl.includes("?") ? "&" : "?";
      const playUrl = `${baseUrl}${sep}v=${token}-retry`;
      this.skipSegments = [];
      this.skippedSegmentKeys.clear();
      this.fetchSkipSegmentsForVideo(resolved.videoId, token);
      await this.playHtmlStream(playUrl, false, token);
    } catch (error) {
      if (token !== this.loadToken) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : "No se pudo reproducir el audio con yt-dlp.";
      this.callbacks?.onError(message);
    }
  }

  private async playHtmlStream(url: string, isHls: boolean, token: number) {
    if (token !== this.loadToken) return;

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
            if (
              this.currentTrackViaYtDlp &&
              !this.ytDlpRetryAttempted &&
              this.currentTrack
            ) {
              this.ytDlpRetryAttempted = true;
              void this.retryYtDlpFresh(this.currentTrack, token);
              return;
            }
            this.callbacks?.onError(
              "No se pudo decodificar este stream de audio.",
            );
          }
        }
      });

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (token !== this.loadToken) return;
        this.audio.playbackRate = this.currentPlaybackRate;
        this.applyPendingSeekIfReady();
        this.resumeContextIfNeeded();
        if (this.pendingAutoPlay) {
          void this.audio.play().catch(() => {
            this.callbacks?.onPause();
          });
        } else {
          this.callbacks?.onPause();
        }
      });

      hls.loadSource(url);
      hls.attachMedia(this.audio);
    } else {
      this.audio.src = url;
      this.audio.load();
      this.audio.playbackRate = this.currentPlaybackRate;
      this.applyPendingSeekIfReady();
      this.resumeContextIfNeeded();
      if (this.pendingAutoPlay) {
        await this.audio.play();
      } else {
        this.callbacks?.onPause();
      }
    }
  }

  public async loadAndPlay(track: Track, startAtSec = 0, autoPlay = true) {
    const token = ++this.loadToken;
    this.currentTrackId = track.id;
    this.currentTrack = track;
    this.currentTrackViaYtDlp = false;
    this.ytDlpRetryAttempted = false;
    this.skipSegments = [];
    this.skippedSegmentKeys.clear();
    this.manualSeekUntil = startAtSec > 0 ? Date.now() + 3500 : 0;
    this.pendingSeekSec = startAtSec > 0.25 ? startAtSec : null;
    this.pendingAutoPlay = autoPlay;
    this.callbacks?.onBuffering();
    this.updateMediaMetadata(track);

    // 1. Spotify & YouTube tracks -> always yt-dlp pure audio via local disk cache + HTMLAudio
    //    (with Web Audio EQ & normalization). Never opens YouTube video IFrame.
    if (usesYouTubePlayback(track)) {
      this.activeBackend = "html";
      this.callbacks?.onBackendChange?.("html");
      youtubeEngine.stop();

      if (this.eqEnabled || this.normalizeVolume) {
        this.ensureAudioGraph();
      }
      this.resumeContextIfNeeded();
      this.stopHtmlAudio();

      try {
        const resolved = await resolveYouTubeAudioStream(
          track.title,
          track.artist,
          track.durationMs,
          track.youtubeVideoId ?? null,
          this.audioQuality,
          false,
        );
        if (token !== this.loadToken) return;

        this.callbacks?.onResolvedYouTubeId?.(track.id, resolved.videoId);
        if (!track.youtubeVideoId) {
          this.currentTrack = { ...track, youtubeVideoId: resolved.videoId };
        }

        const baseUrl =
          resolved.url && resolved.url.trim().length > 0
            ? resolved.url
            : convertFileSrc(resolved.streamKey, "ytaudio");
        const sep = baseUrl.includes("?") ? "&" : "?";
        const playUrl = `${baseUrl}${sep}v=${token}`;
        this.currentTrackViaYtDlp = true;
        this.ytDlpRetryAttempted = false;
        this.fetchSkipSegmentsForVideo(resolved.videoId, token);
        await this.playHtmlStream(playUrl, false, token);
      } catch (error) {
        if (token !== this.loadToken) return;
        if (error instanceof DOMException && error.name === "AbortError") return;
        const message =
          error instanceof Error
            ? error.message
            : typeof error === "string"
              ? error
              : "No se pudo reproducir el audio con yt-dlp.";
        this.callbacks?.onError(message);
      }
      return;
    }

    // 2. SoundCloud & Local tracks -> HTMLAudio (+ optional HLS & Web Audio EQ)
    this.activeBackend = "html";
    this.callbacks?.onBackendChange?.("html");
    youtubeEngine.stop();

    if (this.eqEnabled || this.normalizeVolume) {
      this.ensureAudioGraph();
    }
    this.resumeContextIfNeeded();
    this.stopHtmlAudio();

    if (track.isLocal && track.localPath) {
      try {
        const localUrl = convertFileSrc(track.localPath);
        if (token !== this.loadToken) return;
        this.audio.src = localUrl;
        this.audio.load();
        this.audio.playbackRate = this.currentPlaybackRate;
        this.applyPendingSeekIfReady();
        this.resumeContextIfNeeded();
        if (this.pendingAutoPlay) {
          await this.audio.play();
        } else {
          this.callbacks?.onPause();
        }
      } catch (error) {
        if (token !== this.loadToken) return;
        const message =
          error instanceof Error
            ? error.message
            : "No se pudo reproducir el archivo local.";
        this.callbacks?.onError(message);
      }
      return;
    }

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

      await this.playHtmlStream(stream.url, isHls, token);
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
    if (this.activeBackend === "youtube") {
      youtubeEngine.play();
      return;
    }
    if (!this.audio.src && !this.hls) return;
    this.resumeContextIfNeeded();
    try {
      await this.audio.play();
    } catch {
      this.callbacks?.onPause();
    }
  }

  public pause() {
    if (this.activeBackend === "youtube") {
      youtubeEngine.pause();
      return;
    }
    this.audio.pause();
  }

  public seekToRatio(ratio: number) {
    if (this.activeBackend === "youtube") {
      youtubeEngine.seekToRatio(ratio);
      return;
    }
    const clamped = Math.max(0, Math.min(1, ratio));
    if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
      const targetTime = this.audio.duration * clamped;
      this.manualSeekUntil = Date.now() + 2500;
      for (const seg of this.skipSegments) {
        if (targetTime >= seg.startSec - 0.15 && targetTime < seg.endSec) {
          this.skippedSegmentKeys.add(`${seg.startSec.toFixed(1)}-${seg.endSec.toFixed(1)}`);
        }
      }
      this.audio.currentTime = targetTime;
    }
  }

  public setVolume(volume: number) {
    this.currentVolume = Math.max(0, Math.min(1, volume));
    const gain = toPerceptualGain(this.currentVolume);
    this.audio.volume = gain;
    youtubeEngine.setGainPct(gain * 100);
  }
}

export const audioEngine = new AudioEngine();
