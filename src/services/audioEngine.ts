import { convertFileSrc } from "@tauri-apps/api/core";
import type Hls from "hls.js";
import { tRuntime } from "../i18n";
import type { AppSettings, AudioQuality, SkipSegment, Track } from "../types/music";
import { getBodoNative as getAndroidBridge } from "./androidBridge";
import {
  getLocalAudioUrl,
  getYouTubeSkipSegments,
  resolveMediaSrc,
  resolveTrackStream,
  resolveYouTubeAudioStream,
  syncWindowsAudioSession,
} from "./soundcloud";
import { youtubeEngine } from "./youtubeEngine";

let hlsCtorPromise: Promise<typeof Hls> | null = null;
function loadHlsConstructor(): Promise<typeof Hls> {
  if (!hlsCtorPromise) {
    hlsCtorPromise = import("hls.js/light")
      .then((mod) => mod.default)
      .catch((err) => {
        hlsCtorPromise = null;
        throw err;
      });
  }
  return hlsCtorPromise;
}

export interface AudioCallbacks {
  onTimeUpdate: (currentTimeSec: number, durationSec: number) => void;
  onEnded: () => void;
  onPlaying: () => void;
  onPause: () => void;
  onBuffering: () => void;
  onError: (message: string) => void;
  onPrev: () => void;
  onNext: () => void;
  onSeekTo?: (timeSec: number) => void;
  onCrossfadeNext?: (crossfadeSec: number) => boolean;
  onResolvedYouTubeId?: (trackId: string, videoId: string) => void;
  onBackendChange?: (backend: "html" | "youtube") => void;
  onSegmentSkipped?: (kind: "intro" | "outro" | "segment") => void;
  getDownloadedFilePath?: (trackId: string) => string | null;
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
  | "crossfadeEnabled"
  | "crossfadeDurationSec"
  | "fadeOnPlayPause"
  | "pauseFadeDurationMs"
  | "audioOutputDeviceId"
>;

interface Deck {
  id: "A" | "B";
  audio: HTMLAudioElement;
  hls: Hls | null;
  sourceNode: MediaElementAudioSourceNode | null;
  fadeGainNode: GainNode | null;
  fadeGain: number;
  trackId: string | null;
  track: Track | null;
  viaYtDlp: boolean;
  isDownloadedFile: boolean;
  downloadedFallbackAttempted: boolean;
  retryAttempted: boolean;
  skipSegments: SkipSegment[];
  skippedSegmentKeys: Set<string>;
  pendingSeekSec: number | null;
  pendingAutoPlay: boolean;
  manualSeekUntil: number;
}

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

function inferImageMimeType(src: string): string {
  const lower = src.toLowerCase();
  if (lower.startsWith("data:image/png") || lower.includes(".png")) return "image/png";
  if (lower.startsWith("data:image/webp") || lower.includes(".webp")) return "image/webp";
  return "image/jpeg";
}

function createDeck(id: "A" | "B"): Deck {
  const audio = new Audio();
  audio.preload = id === "A" ? "auto" : "none";
  audio.crossOrigin = "anonymous";
  return {
    id,
    audio,
    hls: null,
    sourceNode: null,
    fadeGainNode: null,
    fadeGain: 1,
    trackId: null,
    track: null,
    viaYtDlp: false,
    isDownloadedFile: false,
    downloadedFallbackAttempted: false,
    retryAttempted: false,
    skipSegments: [],
    skippedSegmentKeys: new Set<string>(),
    pendingSeekSec: null,
    pendingAutoPlay: true,
    manualSeekUntil: 0,
  };
}

class AudioEngine {
  private decks: [Deck, Deck] = [createDeck("A"), createDeck("B")];
  private activeDeck: Deck = this.decks[0];
  private standbyDeck: Deck = this.decks[1];

  private loadToken = 0;
  private crossfadeTriggeredForToken = -1;
  private isCrossfading = false;
  private crossfadeTimer: number | null = null;
  private pauseFadeTimer: number | null = null;
  private resumeFadeTimer: number | null = null;
  private pendingPauseStop = false;
  private lastMediaPositionPushAt = 0;
  private lastMediaStateKey = "";
  private isBufferingState = false;

  private callbacks: AudioCallbacks | null = null;
  private activeBackend: "html" | "youtube" = "html";
  private currentVolume = 0.72;
  private currentPlaybackRate = 1;

  // Shared lazy Web Audio EQ / normalization / analyser / fade graph
  private audioCtx: AudioContext | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private compressorNode: DynamicsCompressorNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private masterGainNode: GainNode | null = null;
  private graphFailed = false;
  private visualizerDemandCount = 0;
  private outputDeviceId = "default";
  private bassBins: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));

  // Cached audio preferences
  private audioQuality: AudioQuality = "high";
  private eqEnabled = false;
  private eqBands: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  private normalizeVolume = false;
  private lowRamBuffer = false;
  private skipMusicIntros = true;
  private crossfadeEnabled = false;
  private crossfadeDurationSec = 4;
  private fadeOnPlayPause = true;
  private pauseFadeDurationMs = 220;

  constructor() {
    this.bindDeckEvents(this.decks[0]);
    this.bindDeckEvents(this.decks[1]);
  }

  public init(callbacks: AudioCallbacks, initialVolume: number) {
    this.callbacks = callbacks;
    this.setVolume(initialVolume);
    this.bindMediaSessionHandlers();

    youtubeEngine.init({
      onTimeUpdate: (cur, dur) => {
        if (this.activeBackend === "youtube") {
          this.callbacks?.onTimeUpdate(cur, dur);
          this.syncMediaPosition(cur, dur, true, false);
        }
      },
      onEnded: () => {
        if (this.activeBackend === "youtube") {
          this.callbacks?.onEnded();
        }
      },
      onPlaying: () => {
        if (this.activeBackend === "youtube") {
          this.isBufferingState = false;
          this.callbacks?.onPlaying();
        }
      },
      onPause: () => {
        if (this.activeBackend === "youtube") {
          this.isBufferingState = false;
          this.callbacks?.onPause();
        }
      },
      onBuffering: () => {
        if (this.activeBackend === "youtube") {
          this.isBufferingState = true;
          this.callbacks?.onBuffering();
        }
      },
      onError: (msg) => {
        if (this.activeBackend === "youtube") {
          this.isBufferingState = false;
          this.callbacks?.onError(msg);
        }
      },
      onResolvedVideoId: (videoId) => {
        if (this.activeDeck.trackId) {
          this.callbacks?.onResolvedYouTubeId?.(this.activeDeck.trackId, videoId);
        }
      },
    });
  }

  private needsWebAudioGraph(): boolean {
    return (
      this.visualizerDemandCount > 0 ||
      this.eqEnabled ||
      this.normalizeVolume ||
      this.crossfadeEnabled ||
      this.fadeOnPlayPause ||
      this.outputDeviceId !== "default"
    );
  }

  private ensureAudioGraph() {
    if (this.graphFailed) return;
    try {
      if (!this.audioCtx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) {
          this.graphFailed = true;
          return;
        }

        const ctx = new AudioCtx();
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

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.78;
        analyser.minDecibels = -85;
        analyser.maxDecibels = -18;

        const masterGain = ctx.createGain();
        masterGain.gain.value = toPerceptualGain(this.currentVolume);

        let prev: AudioNode = filters[0];
        for (let i = 1; i < filters.length; i++) {
          prev.connect(filters[i]);
          prev = filters[i];
        }
        prev.connect(compressor);
        compressor.connect(analyser);
        analyser.connect(masterGain);
        masterGain.connect(ctx.destination);

        this.audioCtx = ctx;
        this.eqFilters = filters;
        this.compressorNode = compressor;
        this.analyserNode = analyser;
        this.masterGainNode = masterGain;

        if (this.outputDeviceId && this.outputDeviceId !== "default") {
          void this.applySinkToContext(this.outputDeviceId);
        }
      }

      for (const deck of this.decks) {
        if (!deck.sourceNode) {
          const source = this.audioCtx.createMediaElementSource(deck.audio);
          const fadeGain = this.audioCtx.createGain();
          fadeGain.gain.value = deck.fadeGain;
          source.connect(fadeGain);
          fadeGain.connect(this.eqFilters[0]);
          deck.sourceNode = source;
          deck.fadeGainNode = fadeGain;
          deck.audio.volume = 1;
        }
      }

      this.syncGraphParams();
      this.applyDeckOutputGain(this.activeDeck);
      this.applyDeckOutputGain(this.standbyDeck);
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

    if (this.masterGainNode) {
      this.masterGainNode.gain.setTargetAtTime(
        toPerceptualGain(this.currentVolume),
        now,
        0.015,
      );
    }
  }

  private applyDeckOutputGain(deck: Deck) {
    const clamped = Math.max(0, Math.min(1, deck.fadeGain));
    deck.fadeGain = clamped;
    if (deck.fadeGainNode && this.audioCtx) {
      try {
        deck.fadeGainNode.gain.cancelScheduledValues(this.audioCtx.currentTime);
        deck.fadeGainNode.gain.setValueAtTime(clamped, this.audioCtx.currentTime);
      } catch {
        deck.fadeGainNode.gain.value = clamped;
      }
      deck.audio.volume = 1;
    } else {
      deck.audio.volume = toPerceptualGain(this.currentVolume) * clamped;
    }
  }

  private resumeContextIfNeeded() {
    if (this.audioCtx && this.audioCtx.state === "suspended") {
      void this.audioCtx.resume().catch(() => {});
    }
  }

  private clearFadeTimers(cancelCrossfade = false) {
    if (this.pauseFadeTimer !== null) {
      window.clearInterval(this.pauseFadeTimer);
      this.pauseFadeTimer = null;
    }
    if (this.resumeFadeTimer !== null) {
      window.clearInterval(this.resumeFadeTimer);
      this.resumeFadeTimer = null;
    }
    this.pendingPauseStop = false;

    if (cancelCrossfade) {
      if (this.crossfadeTimer !== null) {
        window.clearInterval(this.crossfadeTimer);
        this.crossfadeTimer = null;
      }
      if (this.isCrossfading) {
        this.isCrossfading = false;
        this.stopDeck(this.standbyDeck);
        this.standbyDeck.fadeGain = 1;
        this.applyDeckOutputGain(this.standbyDeck);
        this.activeDeck.fadeGain = 1;
        this.applyDeckOutputGain(this.activeDeck);
      }
    }
  }

  private async applySinkToContext(sinkId: string): Promise<void> {
    if (!this.audioCtx) return;
    const sinkCtx = this.audioCtx as AudioContext & {
      setSinkId?: (id: string) => Promise<void>;
    };
    if (typeof sinkCtx.setSinkId === "function") {
      await sinkCtx.setSinkId(sinkId);
    }
  }

  public setVisualizerDemand(active: boolean) {
    this.visualizerDemandCount = Math.max(
      0,
      this.visualizerDemandCount + (active ? 1 : -1),
    );
    if (this.visualizerDemandCount > 0) {
      this.ensureAudioGraph();
    }
  }

  public getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (
      !this.analyserNode ||
      this.activeBackend !== "html" ||
      this.activeDeck.audio.paused
    ) {
      return false;
    }
    this.analyserNode.getByteFrequencyData(target);
    return true;
  }

  public getBassEnergy(): number {
    if (!this.getFrequencyData(this.bassBins)) return 0;
    let sum = 0;
    for (let i = 0; i < 5; i += 1) {
      sum += this.bassBins[i];
    }
    return sum / (5 * 255);
  }

  public getActiveBackend(): "html" | "youtube" {
    return this.activeBackend;
  }

  public async setOutputDevice(deviceId: string): Promise<boolean> {
    const normalized = deviceId?.trim() || "default";
    this.outputDeviceId = normalized;
    const sinkArg = normalized === "default" ? "" : normalized;

    let ok = true;
    try {
      await this.applySinkToContext(sinkArg);
    } catch {
      ok = false;
    }

    for (const deck of this.decks) {
      const media = deck.audio as HTMLAudioElement & {
        setSinkId?: (id: string) => Promise<void>;
      };
      if (typeof media.setSinkId === "function") {
        try {
          await media.setSinkId(sinkArg);
        } catch {
          ok = false;
        }
      }
    }

    if (!ok && normalized !== "default") {
      this.outputDeviceId = "default";
      try {
        await this.applySinkToContext("");
      } catch {
        // Ignore fallback error
      }
      for (const deck of this.decks) {
        const media = deck.audio as HTMLAudioElement & {
          setSinkId?: (id: string) => Promise<void>;
        };
        if (typeof media.setSinkId === "function") {
          try {
            await media.setSinkId("");
          } catch {
            // Ignore fallback error
          }
        }
      }
      return false;
    }
    return true;
  }

  public applyAudioSettings(settings: AudioSettingsSlice) {
    this.audioQuality = settings.audioQuality;
    this.eqEnabled = settings.eqEnabled;
    this.eqBands = [...settings.eqBands] as [number, number, number, number, number];
    this.normalizeVolume = settings.normalizeVolume;
    this.lowRamBuffer = settings.lowRamBuffer;
    this.skipMusicIntros = settings.skipMusicIntros ?? true;
    this.crossfadeEnabled = Boolean(settings.crossfadeEnabled);
    this.crossfadeDurationSec = Math.max(
      1,
      Math.min(12, Number(settings.crossfadeDurationSec) || 4),
    );
    this.fadeOnPlayPause = settings.fadeOnPlayPause ?? true;
    this.pauseFadeDurationMs = Math.max(
      80,
      Math.min(1000, Number(settings.pauseFadeDurationMs) || 220),
    );

    const rate = Math.max(0.5, Math.min(2, settings.playbackRate || 1));
    this.currentPlaybackRate = rate;
    this.decks[0].audio.playbackRate = rate;
    this.decks[1].audio.playbackRate = rate;
    youtubeEngine.setPlaybackRate(rate);

    if (
      settings.audioOutputDeviceId !== undefined &&
      settings.audioOutputDeviceId !== this.outputDeviceId
    ) {
      void this.setOutputDevice(settings.audioOutputDeviceId);
    }
    if (this.needsWebAudioGraph()) {
      this.ensureAudioGraph();
    }
    this.syncGraphParams();
    this.applyDeckOutputGain(this.activeDeck);
  }

  private checkSkipSegments(deck: Deck) {
    if (
      deck !== this.activeDeck ||
      this.activeBackend !== "html" ||
      !this.skipMusicIntros ||
      deck.skipSegments.length === 0 ||
      Date.now() < deck.manualSeekUntil ||
      deck.audio.paused
    ) {
      return;
    }
    const cur = deck.audio.currentTime || 0;
    const dur = Number.isFinite(deck.audio.duration) ? deck.audio.duration : 0;

    for (const seg of deck.skipSegments) {
      if (cur >= seg.startSec - 0.15 && cur < seg.endSec - 0.35) {
        const key = `${seg.startSec.toFixed(1)}-${seg.endSec.toFixed(1)}`;
        if (deck.skippedSegmentKeys.has(key)) continue;
        deck.skippedSegmentKeys.add(key);

        if (dur > 0 && seg.endSec >= dur - 1.5) {
          this.callbacks?.onSegmentSkipped?.("outro");
          this.callbacks?.onEnded();
        } else {
          deck.audio.currentTime = seg.endSec;
          this.callbacks?.onSegmentSkipped?.(seg.startSec <= 5 ? "intro" : "segment");
        }
        return;
      }
    }
  }

  private maybeTriggerCrossfade(deck: Deck, currentTime: number, duration: number) {
    if (
      !this.crossfadeEnabled ||
      deck !== this.activeDeck ||
      this.activeBackend !== "html" ||
      this.isCrossfading ||
      this.pendingPauseStop ||
      deck.audio.paused ||
      this.crossfadeTriggeredForToken === this.loadToken ||
      !Number.isFinite(duration) ||
      duration < 12 ||
      currentTime < 3
    ) {
      return;
    }

    const effectiveSec = Math.min(this.crossfadeDurationSec, Math.max(1, duration * 0.4));
    const remaining = duration - currentTime;
    if (remaining > 0.2 && remaining <= effectiveSec) {
      this.crossfadeTriggeredForToken = this.loadToken;
      const started = this.callbacks?.onCrossfadeNext?.(effectiveSec) ?? false;
      if (!started) {
        // Keep token marked so we don't spam on every timeupdate when repeat=one or queue empty
      }
    }
  }

  private fetchSkipSegmentsForVideo(deck: Deck, videoId: string, token: number) {
    if (!this.skipMusicIntros || !videoId) return;
    void getYouTubeSkipSegments(videoId)
      .then((segments) => {
        if (token !== this.loadToken || !Array.isArray(segments) || segments.length === 0) {
          return;
        }
        deck.skipSegments = segments;
        this.checkSkipSegments(deck);
      })
      .catch(() => {});
  }

  private bindDeckEvents(deck: Deck) {
    deck.audio.addEventListener("loadedmetadata", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html") return;
      this.applyPendingSeekIfReady(deck);
      const dur = Number.isFinite(deck.audio.duration) ? deck.audio.duration : 0;
      this.syncMediaPosition(deck.audio.currentTime || 0, dur, !deck.audio.paused, true);
    });

    deck.audio.addEventListener("canplay", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html") return;
      this.applyPendingSeekIfReady(deck);
    });

    deck.audio.addEventListener("timeupdate", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html" || !this.callbacks) {
        return;
      }
      this.checkSkipSegments(deck);
      const cur = deck.audio.currentTime || 0;
      const duration = Number.isFinite(deck.audio.duration) ? deck.audio.duration : 0;
      this.maybeTriggerCrossfade(deck, cur, duration);
      this.syncMediaPosition(cur, duration, !deck.audio.paused && !this.pendingPauseStop, false);
      this.callbacks.onTimeUpdate(cur, duration);
    });

    deck.audio.addEventListener("ended", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html") return;
      // If crossfade already switched active deck, this won't fire on the outgoing deck.
      this.callbacks?.onEnded();
    });

    deck.audio.addEventListener("playing", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html") return;
      this.isBufferingState = false;
      this.checkSkipSegments(deck);
      this.callbacks?.onPlaying();
      this.setMediaPlaybackState("playing");
      const dur = Number.isFinite(deck.audio.duration) ? deck.audio.duration : 0;
      this.syncMediaPosition(deck.audio.currentTime || 0, dur, true, true);
      syncWindowsAudioSession();
      setTimeout(() => syncWindowsAudioSession(), 400);
    });

    deck.audio.addEventListener("pause", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html") return;
      if (!deck.audio.ended) {
        this.isBufferingState = false;
        this.setMediaPlaybackState("paused");
        const dur = Number.isFinite(deck.audio.duration) ? deck.audio.duration : 0;
        this.syncMediaPosition(deck.audio.currentTime || 0, dur, false, true);
        this.callbacks?.onPause();
      }
    });

    deck.audio.addEventListener("waiting", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html") return;
      this.isBufferingState = true;
      const dur = Number.isFinite(deck.audio.duration) ? deck.audio.duration : 0;
      this.syncMediaPosition(deck.audio.currentTime || 0, dur, true, true);
      this.callbacks?.onBuffering();
    });

    deck.audio.addEventListener("error", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html" || !deck.audio.src) {
        return;
      }
      if (deck.isDownloadedFile && !deck.downloadedFallbackAttempted && deck.track) {
        deck.downloadedFallbackAttempted = true;
        deck.isDownloadedFile = false;
        void this.fallbackFromDownloadedFile(deck, deck.track, this.loadToken);
        return;
      }
      if (deck.viaYtDlp && !deck.retryAttempted && deck.track) {
        deck.retryAttempted = true;
        void this.retryYtDlpFresh(deck, deck.track, this.loadToken);
        return;
      }
      this.isBufferingState = false;
      if (this.isCrossfading) {
        this.clearFadeTimers(true);
      }
      this.callbacks?.onError(tRuntime("audio.streamError"));
    });
  }

  private setMediaPlaybackState(state: MediaSessionPlaybackState) {
    if ("mediaSession" in navigator) {
      try {
        navigator.mediaSession.playbackState = state;
      } catch {
        // Ignore unsupported MediaSession state
      }
    }
  }

  private bindMediaSessionHandlers() {
    if (!("mediaSession" in navigator)) return;
    const safeBind = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler,
    ) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch {
        // Some WebView implementations omit specific mediaSession actions.
      }
    };

    safeBind("play", () => {
      void this.play();
    });
    safeBind("pause", () => {
      this.pause();
    });
    safeBind("stop", () => {
      this.pause();
    });
    safeBind("previoustrack", () => {
      this.callbacks?.onPrev();
    });
    safeBind("nexttrack", () => {
      this.callbacks?.onNext();
    });
    safeBind("seekto", (details) => {
      if (typeof details.seekTime !== "number" || !Number.isFinite(details.seekTime)) {
        return;
      }
      if (this.callbacks?.onSeekTo) {
        this.callbacks.onSeekTo(details.seekTime);
      } else {
        const dur = this.getDurationSec();
        if (dur > 0) this.seekToRatio(details.seekTime / dur);
      }
    });
    safeBind("seekbackward", (details) => {
      const offset = typeof details.seekOffset === "number" ? details.seekOffset : 10;
      const target = Math.max(0, this.getCurrentTimeSec() - offset);
      if (this.callbacks?.onSeekTo) {
        this.callbacks.onSeekTo(target);
      } else {
        const dur = this.getDurationSec();
        if (dur > 0) this.seekToRatio(target / dur);
      }
    });
    safeBind("seekforward", (details) => {
      const offset = typeof details.seekOffset === "number" ? details.seekOffset : 10;
      const dur = this.getDurationSec();
      const target = dur > 0 ? Math.min(dur, this.getCurrentTimeSec() + offset) : this.getCurrentTimeSec() + offset;
      if (this.callbacks?.onSeekTo) {
        this.callbacks.onSeekTo(target);
      } else if (dur > 0) {
        this.seekToRatio(target / dur);
      }
    });
  }

  private updateMediaMetadata(track: Track) {
    const art = resolveMediaSrc(track.artworkUrl) ?? "";
    const albumLabel = track.album?.trim() || "Bodo";
    if ("mediaSession" in navigator && typeof MediaMetadata !== "undefined") {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist,
          album: albumLabel,
          artwork: art
            ? [
                { src: art, sizes: "512x512", type: inferImageMimeType(art) },
                { src: art, sizes: "256x256", type: inferImageMimeType(art) },
              ]
            : [],
        });
      } catch {
        // Ignore metadata failures.
      }
    }
    this.lastMediaStateKey = "";
    this.pushAndroidMediaState(track, true, true, 0, (track.durationMs || 0) / 1000, true);
  }

  private pushAndroidMediaState(
    track: Track | null,
    isPlaying: boolean,
    isBuffering: boolean,
    positionSec: number,
    durationSec: number,
    force: boolean,
  ) {
    const bridge = getAndroidBridge();
    if (!bridge?.updateMediaState || !track) return;

    const posMs = Math.max(0, Math.round((Number.isFinite(positionSec) ? positionSec : 0) * 1000));
    const effectiveDurSec =
      Number.isFinite(durationSec) && durationSec > 0
        ? durationSec
        : (track.durationMs || 0) / 1000;
    const durMs = Math.max(0, Math.round(effectiveDurSec * 1000));
    const art = resolveMediaSrc(track.artworkUrl) ?? "";
    const stateKey = `${track.id}|${isPlaying ? 1 : 0}|${isBuffering ? 1 : 0}|${durMs}|${this.currentPlaybackRate}`;
    const now = Date.now();
    if (!force && stateKey === this.lastMediaStateKey && now - this.lastMediaPositionPushAt < 1000) {
      return;
    }
    this.lastMediaStateKey = stateKey;
    this.lastMediaPositionPushAt = now;

    try {
      bridge.updateMediaState(
        track.title,
        track.artist,
        track.album?.trim() || "Bodo",
        art,
        isPlaying,
        isBuffering,
        posMs,
        durMs,
        this.currentPlaybackRate,
      );
    } catch {
      // Ignore bridge error
    }
  }

  private syncMediaPosition(
    currentTimeSec: number,
    durationSec: number,
    isPlaying: boolean,
    force: boolean,
  ) {
    const now = Date.now();
    const shouldPush = force || now - this.lastMediaPositionPushAt >= 1000;
    if (!shouldPush) return;

    if (
      "mediaSession" in navigator &&
      typeof navigator.mediaSession.setPositionState === "function" &&
      Number.isFinite(durationSec) &&
      durationSec > 0 &&
      Number.isFinite(currentTimeSec) &&
      currentTimeSec >= 0
    ) {
      try {
        navigator.mediaSession.setPositionState({
          duration: durationSec,
          playbackRate: this.currentPlaybackRate,
          position: Math.min(durationSec, Math.max(0, currentTimeSec)),
        });
      } catch {
        // Ignore invalid position state on older WebViews
      }
    }

    this.pushAndroidMediaState(
      this.activeDeck.track,
      isPlaying,
      this.isBufferingState,
      currentTimeSec,
      durationSec,
      force,
    );
  }

  private applyPendingSeekIfReady(deck: Deck) {
    if (deck.pendingSeekSec === null) return;
    const dur = deck.audio.duration;
    if (!Number.isFinite(dur) || dur <= 0) return;
    const target = Math.max(0, Math.min(dur - 0.35, deck.pendingSeekSec));
    deck.pendingSeekSec = null;
    deck.manualSeekUntil = Date.now() + 2500;
    try {
      deck.audio.currentTime = target;
    } catch {
      // Ignore if media element isn't seekable yet.
    }
  }

  public getCurrentTimeSec(): number {
    if (this.activeBackend === "youtube") {
      return youtubeEngine.getCurrentTimeSec();
    }
    if (this.activeBackend === "html") {
      return Number.isFinite(this.activeDeck.audio.currentTime)
        ? this.activeDeck.audio.currentTime
        : 0;
    }
    return 0;
  }

  public getDurationSec(): number {
    if (this.activeBackend === "youtube") {
      return youtubeEngine.getDurationSec();
    }
    if (this.activeBackend === "html") {
      return Number.isFinite(this.activeDeck.audio.duration)
        ? this.activeDeck.audio.duration
        : 0;
    }
    return 0;
  }

  private destroyDeckHls(deck: Deck) {
    if (deck.hls) {
      deck.hls.destroy();
      deck.hls = null;
    }
  }

  private stopDeck(deck: Deck) {
    this.destroyDeckHls(deck);
    deck.audio.pause();
    deck.audio.preload = "none";
    deck.audio.removeAttribute("src");
    deck.audio.load();
    deck.skipSegments = [];
    deck.skippedSegmentKeys.clear();
    deck.viaYtDlp = false;
    deck.isDownloadedFile = false;
    deck.downloadedFallbackAttempted = false;
    deck.retryAttempted = false;
    deck.pendingSeekSec = null;
  }

  private async fallbackFromDownloadedFile(deck: Deck, track: Track, token: number) {
    if (token !== this.loadToken || deck !== this.activeDeck) return;
    try {
      await this.resolveAndStartOnDeck(deck, track, token, false, true);
    } catch (error) {
      if (token !== this.loadToken || deck !== this.activeDeck) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : tRuntime("audio.playError");
      this.callbacks?.onError(message);
    }
  }

  private async retryYtDlpFresh(deck: Deck, track: Track, token: number) {
    if (token !== this.loadToken || deck !== this.activeDeck) return;
    try {
      const resolved = await resolveYouTubeAudioStream(
        track.title,
        track.artist,
        track.durationMs,
        null,
        this.audioQuality,
        true,
      );
      if (token !== this.loadToken || deck !== this.activeDeck) return;
      this.callbacks?.onResolvedYouTubeId?.(track.id, resolved.videoId);
      deck.track = { ...track, youtubeVideoId: resolved.videoId };
      const baseUrl =
        resolved.url && resolved.url.trim().length > 0
          ? resolved.url
          : convertFileSrc(resolved.streamKey, "ytaudio");
      const sep = baseUrl.includes("?") ? "&" : "?";
      const playUrl = `${baseUrl}${sep}v=${token}-retry`;
      deck.skipSegments = [];
      deck.skippedSegmentKeys.clear();
      this.fetchSkipSegmentsForVideo(deck, resolved.videoId, token);
      await this.playHtmlStreamOnDeck(deck, playUrl, false, token, false);
    } catch (error) {
      if (token !== this.loadToken || deck !== this.activeDeck) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : tRuntime("audio.ytDlpError");
      this.callbacks?.onError(message);
    }
  }

  private async playHtmlStreamOnDeck(
    deck: Deck,
    url: string,
    isHls: boolean,
    token: number,
    isCrossfadeIncoming: boolean,
  ): Promise<boolean> {
    if (token !== this.loadToken || deck !== this.activeDeck) return false;

    if (isCrossfadeIncoming) {
      deck.fadeGain = 0;
      this.applyDeckOutputGain(deck);
    } else {
      deck.fadeGain = 1;
      this.applyDeckOutputGain(deck);
    }

    if (isHls) {
      const HlsCtor = await loadHlsConstructor();
      if (token !== this.loadToken || deck !== this.activeDeck) return false;
      if (HlsCtor.isSupported()) {
        const hls = new HlsCtor({
          enableWorker: true,
          lowLatencyMode: false,
          maxBufferLength: this.lowRamBuffer ? 10 : 20,
          maxMaxBufferLength: this.lowRamBuffer ? 20 : 40,
          backBufferLength: this.lowRamBuffer ? 4 : 8,
        });
        deck.hls = hls;

        return await new Promise<boolean>((resolve) => {
          let settled = false;
          const finish = (ok: boolean) => {
            if (!settled) {
              settled = true;
              resolve(ok);
            }
          };

          hls.on(HlsCtor.Events.ERROR, (_event, data) => {
            if (token !== this.loadToken || deck !== this.activeDeck) {
              finish(false);
              return;
            }
            if (data.fatal) {
              if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR) {
                hls.startLoad();
              } else if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR) {
                hls.recoverMediaError();
              } else {
                this.destroyDeckHls(deck);
                if (deck.viaYtDlp && !deck.retryAttempted && deck.track) {
                  deck.retryAttempted = true;
                  void this.retryYtDlpFresh(deck, deck.track, token);
                  finish(false);
                  return;
                }
                this.callbacks?.onError(tRuntime("audio.decodeError"));
                finish(false);
              }
            }
          });

          hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
            if (token !== this.loadToken || deck !== this.activeDeck) {
              finish(false);
              return;
            }
            deck.audio.playbackRate = this.currentPlaybackRate;
            this.applyPendingSeekIfReady(deck);
            this.resumeContextIfNeeded();
            if (deck.pendingAutoPlay) {
              void deck.audio
                .play()
                .then(() => finish(true))
                .catch(() => {
                  this.callbacks?.onPause();
                  finish(false);
                });
            } else {
              this.callbacks?.onPause();
              finish(false);
            }
          });

          hls.loadSource(url);
          hls.attachMedia(deck.audio);
        });
      }
    }

    deck.audio.preload = "auto";
    deck.audio.src = url;
    deck.audio.load();
    deck.audio.playbackRate = this.currentPlaybackRate;
    this.applyPendingSeekIfReady(deck);
    this.resumeContextIfNeeded();
    if (deck.pendingAutoPlay) {
      await deck.audio.play();
      return true;
    } else {
      this.callbacks?.onPause();
      return false;
    }
  }

  private async resolveLocalAudioPlaybackUrl(filePath: string): Promise<string> {
    try {
      return await getLocalAudioUrl(filePath);
    } catch {
      return convertFileSrc(filePath);
    }
  }

  private async resolveAndStartOnDeck(
    deck: Deck,
    track: Track,
    token: number,
    isCrossfadeIncoming: boolean,
    skipDownloaded = false,
  ): Promise<boolean> {
    if (!track.isLocal && !skipDownloaded) {
      const downloadedPath = this.callbacks?.getDownloadedFilePath?.(track.id);
      if (downloadedPath) {
        const localUrl = await this.resolveLocalAudioPlaybackUrl(downloadedPath);
        if (token !== this.loadToken || deck !== this.activeDeck) return false;
        deck.viaYtDlp = false;
        deck.isDownloadedFile = true;
        deck.downloadedFallbackAttempted = false;
        deck.retryAttempted = false;
        try {
          return await this.playHtmlStreamOnDeck(
            deck,
            localUrl,
            false,
            token,
            isCrossfadeIncoming,
          );
        } catch {
          if (token !== this.loadToken || deck !== this.activeDeck) return false;
          deck.isDownloadedFile = false;
          deck.downloadedFallbackAttempted = true;
          return await this.resolveAndStartOnDeck(
            deck,
            track,
            token,
            isCrossfadeIncoming,
            true,
          );
        }
      }
    }

    if (usesYouTubePlayback(track)) {
      const resolved = await resolveYouTubeAudioStream(
        track.title,
        track.artist,
        track.durationMs,
        track.youtubeVideoId ?? null,
        this.audioQuality,
        false,
      );
      if (token !== this.loadToken || deck !== this.activeDeck) return false;

      this.callbacks?.onResolvedYouTubeId?.(track.id, resolved.videoId);
      if (!track.youtubeVideoId) {
        deck.track = { ...track, youtubeVideoId: resolved.videoId };
      }

      const baseUrl =
        resolved.url && resolved.url.trim().length > 0
          ? resolved.url
          : convertFileSrc(resolved.streamKey, "ytaudio");
      const sep = baseUrl.includes("?") ? "&" : "?";
      const playUrl = `${baseUrl}${sep}v=${token}`;
      deck.viaYtDlp = true;
      deck.isDownloadedFile = false;
      deck.retryAttempted = false;
      this.fetchSkipSegmentsForVideo(deck, resolved.videoId, token);
      return await this.playHtmlStreamOnDeck(
        deck,
        playUrl,
        false,
        token,
        isCrossfadeIncoming,
      );
    }

    if (track.isLocal && track.localPath) {
      const localUrl = await this.resolveLocalAudioPlaybackUrl(track.localPath);
      if (token !== this.loadToken || deck !== this.activeDeck) return false;
      deck.isDownloadedFile = false;
      return await this.playHtmlStreamOnDeck(
        deck,
        localUrl,
        false,
        token,
        isCrossfadeIncoming,
      );
    }

    const stream = await resolveTrackStream(
      track.id,
      track.transcodings ?? [],
      track.trackAuthorization ?? null,
      this.audioQuality,
    );
    if (token !== this.loadToken || deck !== this.activeDeck) return false;
    const isHls =
      stream.protocol === "hls" ||
      stream.url.includes(".m3u8") ||
      stream.mimeType.includes("mpegurl");

    return await this.playHtmlStreamOnDeck(
      deck,
      stream.url,
      isHls,
      token,
      isCrossfadeIncoming,
    );
  }

  private startEqualPowerCrossfade(
    outgoing: Deck,
    incoming: Deck,
    targetDurationSec: number,
    token: number,
  ) {
    if (token !== this.loadToken || incoming !== this.activeDeck) {
      this.stopDeck(outgoing);
      return;
    }
    const outDur = Number.isFinite(outgoing.audio.duration) ? outgoing.audio.duration : 0;
    const outCur = Number.isFinite(outgoing.audio.currentTime) ? outgoing.audio.currentTime : 0;
    const outRemainMs = outDur > 0 ? Math.max(300, (outDur - outCur) * 1000) : targetDurationSec * 1000;
    const fadeMs = Math.max(400, Math.min(targetDurationSec * 1000, outRemainMs));
    const startOutGain = Math.max(0, Math.min(1, outgoing.fadeGain));
    const startedAt = Date.now();

    if (this.crossfadeTimer !== null) {
      window.clearInterval(this.crossfadeTimer);
    }

    this.crossfadeTimer = window.setInterval(() => {
      if (token !== this.loadToken || incoming !== this.activeDeck) {
        if (this.crossfadeTimer !== null) {
          window.clearInterval(this.crossfadeTimer);
          this.crossfadeTimer = null;
        }
        return;
      }

      const elapsed = Date.now() - startedAt;
      const t = Math.max(0, Math.min(1, elapsed / fadeMs));
      const inGain = Math.sin(t * (Math.PI / 2));
      const outGain = Math.cos(t * (Math.PI / 2)) * startOutGain;

      incoming.fadeGain = inGain;
      outgoing.fadeGain = outGain;
      this.applyDeckOutputGain(incoming);
      this.applyDeckOutputGain(outgoing);

      if (t >= 1 || outgoing.audio.paused || outgoing.audio.ended) {
        if (this.crossfadeTimer !== null) {
          window.clearInterval(this.crossfadeTimer);
          this.crossfadeTimer = null;
        }
        this.isCrossfading = false;
        this.stopDeck(outgoing);
        outgoing.fadeGain = 1;
        this.applyDeckOutputGain(outgoing);
        incoming.fadeGain = 1;
        this.applyDeckOutputGain(incoming);
      }
    }, 25);
  }

  public async crossfadeTo(track: Track, durationSec: number) {
    this.clearFadeTimers(true);
    const outgoing = this.activeDeck;
    const incoming = this.standbyDeck;

    // If outgoing isn't actually playing, fall back to a regular clean switch
    if (this.activeBackend !== "html" || outgoing.audio.paused || outgoing.audio.ended) {
      await this.loadAndPlay(track, 0, true);
      return;
    }

    if (this.needsWebAudioGraph()) {
      this.ensureAudioGraph();
    }
    this.resumeContextIfNeeded();

    const token = ++this.loadToken;
    this.crossfadeTriggeredForToken = -1;
    this.isCrossfading = true;
    this.isBufferingState = true;

    this.activeDeck = incoming;
    this.standbyDeck = outgoing;

    this.stopDeck(incoming);
    incoming.trackId = track.id;
    incoming.track = track;
    incoming.viaYtDlp = false;
    incoming.retryAttempted = false;
    incoming.skipSegments = [];
    incoming.skippedSegmentKeys.clear();
    incoming.manualSeekUntil = 0;
    incoming.pendingSeekSec = null;
    incoming.pendingAutoPlay = true;
    incoming.fadeGain = 0;
    this.applyDeckOutputGain(incoming);

    this.callbacks?.onBuffering();
    this.updateMediaMetadata(track);

    try {
      const started = await this.resolveAndStartOnDeck(incoming, track, token, true);
      if (token !== this.loadToken || incoming !== this.activeDeck) return;
      if (started) {
        this.startEqualPowerCrossfade(outgoing, incoming, durationSec, token);
      } else {
        this.clearFadeTimers(true);
      }
    } catch (error) {
      if (token !== this.loadToken || incoming !== this.activeDeck) return;
      this.clearFadeTimers(true);
      if (error instanceof DOMException && error.name === "AbortError") return;
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : tRuntime("audio.nextError");
      this.callbacks?.onError(message);
    }
  }

  public async loadAndPlay(track: Track, startAtSec = 0, autoPlay = true) {
    this.clearFadeTimers(true);
    const token = ++this.loadToken;
    this.crossfadeTriggeredForToken = -1;
    this.isBufferingState = true;

    const deck = this.activeDeck;
    deck.trackId = track.id;
    deck.track = track;
    deck.viaYtDlp = false;
    deck.retryAttempted = false;
    deck.skipSegments = [];
    deck.skippedSegmentKeys.clear();
    deck.manualSeekUntil = startAtSec > 0 ? Date.now() + 3500 : 0;
    deck.pendingSeekSec = startAtSec > 0.25 ? startAtSec : null;
    deck.pendingAutoPlay = autoPlay;
    deck.fadeGain = 1;
    this.applyDeckOutputGain(deck);

    this.activeBackend = "html";
    this.callbacks?.onBackendChange?.("html");
    youtubeEngine.stop();

    if (this.needsWebAudioGraph()) {
      this.ensureAudioGraph();
    }
    this.resumeContextIfNeeded();
    this.stopDeck(this.standbyDeck);
    this.stopDeck(deck);

    this.callbacks?.onBuffering();
    this.updateMediaMetadata(track);

    try {
      await this.resolveAndStartOnDeck(deck, track, token, false);
    } catch (error) {
      if (token !== this.loadToken || deck !== this.activeDeck) return;
      if (error instanceof DOMException && error.name === "AbortError") return;
      const message =
        error instanceof Error
          ? error.message
          : typeof error === "string"
            ? error
            : track.isLocal
              ? tRuntime("audio.localError")
              : tRuntime("audio.playError");
      this.callbacks?.onError(message);
    }
  }

  private rampDeckGain(
    deck: Deck,
    toGain: number,
    durationMs: number,
    onDone?: () => void,
    kind: "pause" | "resume" = "resume",
  ) {
    const startGain = deck.fadeGain;
    const target = Math.max(0, Math.min(1, toGain));
    if (durationMs <= 20 || Math.abs(target - startGain) < 0.01) {
      deck.fadeGain = target;
      this.applyDeckOutputGain(deck);
      onDone?.();
      return;
    }

    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (deck !== this.activeDeck) {
        window.clearInterval(timer);
        if (kind === "pause" && this.pauseFadeTimer === timer) this.pauseFadeTimer = null;
        if (kind === "resume" && this.resumeFadeTimer === timer) this.resumeFadeTimer = null;
        return;
      }
      const t = Math.max(0, Math.min(1, (Date.now() - startedAt) / durationMs));
      // Smooth ease-out curve so human ear perceives uniform fade
      const eased = 1 - Math.pow(1 - t, 2);
      deck.fadeGain = startGain + (target - startGain) * eased;
      this.applyDeckOutputGain(deck);
      if (t >= 1) {
        window.clearInterval(timer);
        if (kind === "pause" && this.pauseFadeTimer === timer) this.pauseFadeTimer = null;
        if (kind === "resume" && this.resumeFadeTimer === timer) this.resumeFadeTimer = null;
        onDone?.();
      }
    }, 16);

    if (kind === "pause") {
      this.pauseFadeTimer = timer;
    } else {
      this.resumeFadeTimer = timer;
    }
  }

  public async play() {
    if (this.activeBackend === "youtube") {
      youtubeEngine.play();
      return;
    }
    const deck = this.activeDeck;
    if (!deck.audio.src && !deck.hls) return;

    const wasMidPauseFade = this.pendingPauseStop;
    this.clearFadeTimers(false);
    if (this.needsWebAudioGraph()) {
      this.ensureAudioGraph();
    }
    this.resumeContextIfNeeded();

    if (this.fadeOnPlayPause && !this.isCrossfading) {
      if (!wasMidPauseFade && deck.audio.paused) {
        deck.fadeGain = 0;
        this.applyDeckOutputGain(deck);
      }
      try {
        await deck.audio.play();
        this.rampDeckGain(deck, 1, this.pauseFadeDurationMs, undefined, "resume");
      } catch {
        deck.fadeGain = 1;
        this.applyDeckOutputGain(deck);
        this.callbacks?.onPause();
      }
    } else {
      if (!this.isCrossfading) {
        deck.fadeGain = 1;
        this.applyDeckOutputGain(deck);
      }
      try {
        await deck.audio.play();
      } catch {
        this.callbacks?.onPause();
      }
    }
  }

  public pause() {
    if (this.activeBackend === "youtube") {
      youtubeEngine.pause();
      return;
    }
    const deck = this.activeDeck;
    if (this.resumeFadeTimer !== null) {
      window.clearInterval(this.resumeFadeTimer);
      this.resumeFadeTimer = null;
    }
    if (this.isCrossfading) {
      this.clearFadeTimers(true);
    }

    if (this.fadeOnPlayPause && !deck.audio.paused && !deck.audio.ended) {
      if (this.pendingPauseStop) return;
      this.pendingPauseStop = true;
      this.setMediaPlaybackState("paused");
      const dur = Number.isFinite(deck.audio.duration) ? deck.audio.duration : 0;
      this.syncMediaPosition(deck.audio.currentTime || 0, dur, false, true);

      this.rampDeckGain(
        deck,
        0,
        this.pauseFadeDurationMs,
        () => {
          this.pendingPauseStop = false;
          deck.audio.pause();
          deck.fadeGain = 1;
          this.applyDeckOutputGain(deck);
        },
        "pause",
      );
      return;
    }

    this.pendingPauseStop = false;
    deck.audio.pause();
    deck.fadeGain = 1;
    this.applyDeckOutputGain(deck);
  }

  public seekToRatio(ratio: number) {
    if (this.activeBackend === "youtube") {
      youtubeEngine.seekToRatio(ratio);
      return;
    }
    const deck = this.activeDeck;
    const clamped = Math.max(0, Math.min(1, ratio));
    if (Number.isFinite(deck.audio.duration) && deck.audio.duration > 0) {
      const targetTime = deck.audio.duration * clamped;
      deck.manualSeekUntil = Date.now() + 2500;
      for (const seg of deck.skipSegments) {
        if (targetTime >= seg.startSec - 0.15 && targetTime < seg.endSec) {
          deck.skippedSegmentKeys.add(`${seg.startSec.toFixed(1)}-${seg.endSec.toFixed(1)}`);
        }
      }
      deck.audio.currentTime = targetTime;
      // Allow crossfade to re-arm if user seeks back well before the end
      if (deck.audio.duration - targetTime > this.crossfadeDurationSec + 2) {
        this.crossfadeTriggeredForToken = -1;
      }
      this.syncMediaPosition(targetTime, deck.audio.duration, !deck.audio.paused, true);
    }
  }

  public setVolume(volume: number) {
    this.currentVolume = Math.max(0, Math.min(1, volume));
    const gain = toPerceptualGain(this.currentVolume);
    if (this.masterGainNode && this.audioCtx) {
      try {
        this.masterGainNode.gain.setTargetAtTime(gain, this.audioCtx.currentTime, 0.015);
      } catch {
        this.masterGainNode.gain.value = gain;
      }
      this.decks[0].audio.volume = 1;
      this.decks[1].audio.volume = 1;
    } else {
      this.decks[0].audio.volume = gain * this.decks[0].fadeGain;
      this.decks[1].audio.volume = gain * this.decks[1].fadeGain;
    }
    youtubeEngine.setGainPct(gain * 100);
  }
}

export const audioEngine = new AudioEngine();
