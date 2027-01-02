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
import { createFilters, createHeadroomMeter, eqGain, fadeLevel, finiteGain, scheduleFade } from "./audioDsp";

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
  onOutputFallback?: (deviceId: string) => void;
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
  cancelHlsLoad?: () => void;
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

export function toPerceptualGain(sliderValue: number): number {
  const clamped = finiteGain(sliderValue);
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
  private transportTimer: number | null = null;
  private transport: GainNode | null = null;
  private transportLevel = 1;
  private pendingPauseStop = false;
  private lastMediaPositionPushAt = 0;
  private lastSessionPositionAt = 0;
  private lastMediaStateKey = "";
  private isBufferingState = false;

  private callbacks: AudioCallbacks | null = null;
  private activeBackend: "html" | "youtube" = "html";
  private currentVolume = 0.72;
  private currentPlaybackRate = 1;

  // Shared lazy Web Audio EQ / normalization / analyser / fade graph
  private audioCtx: AudioContext | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private preamp: GainNode | null = null;
  private headroom: ReturnType<typeof createHeadroomMeter> | null = null;
  private previousBands = "";
  private previousNormalization: boolean | null = null;
  private limiter: AudioWorkletNode | null = null;
  private limiterReady = false;
  private limiterLoading: Promise<void> | null = null;
  private transportRevision = 0;
  private compressorNode: DynamicsCompressorNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private masterGainNode: GainNode | null = null;
  private graphFailed = false;
  private visualizerDemandCount = 0;
  private outputDeviceId = "default";
  private outputStream: MediaStreamAudioDestinationNode | null = null;
  private outputElement: HTMLAudioElement | null = null;
  private outputChange: Promise<boolean> = Promise.resolve(true);
  private bassBins: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));
  private frequencyBins: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(1024));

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
      typeof AudioWorkletNode !== "undefined" ||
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

        const ctx = new AudioCtx({ latencyHint: "playback" });
        const filters = createFilters(ctx);
        this.headroom = createHeadroomMeter(ctx);
        this.preamp = ctx.createGain();
        this.preamp.connect(filters[0]);
        this.transport = ctx.createGain();
        this.transport.gain.value = this.transportLevel;
        this.transport.connect(this.preamp);

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = 0;
        compressor.knee.value = 10;
        compressor.ratio.value = 1;
        compressor.attack.value = 0.012;
        compressor.release.value = 0.24;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.72;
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
        // Local module only. Never change the path under a playing deck.
        if (ctx.audioWorklet && typeof AudioWorkletNode !== "undefined") {
          this.limiterLoading = ctx.audioWorklet.addModule("/bodo-peak.js").then(() => {
            this.limiterReady = true;
            this.attachLimiter();
          }).catch(() => { /* Older webviews keep the compensated EQ path. */ })
            .finally(() => { this.limiterLoading = null; });
        }
      }

      for (const deck of this.decks) {
        if (!deck.sourceNode) {
          const source = this.audioCtx.createMediaElementSource(deck.audio);
          const fadeGain = this.audioCtx.createGain();
          fadeGain.gain.value = deck.fadeGain;
          source.connect(fadeGain);
          fadeGain.connect(this.transport!);
          deck.sourceNode = source;
          deck.fadeGainNode = fadeGain;
          deck.audio.volume = 1;
        }
      }

      this.syncGraphParams();
      if (!this.activeDeck.audio.paused) this.resumeContextIfNeeded();
    } catch {
      this.graphFailed = true;
    }
  }

  private attachLimiter() {
    const compressor = this.compressorNode, analyser = this.analyserNode;
    if (!this.limiterReady || this.limiter || !this.audioCtx || !compressor || !analyser ||
        this.decks.some(deck => !deck.audio.paused)) return;
    this.limiterReady = false;
    try {
      const limiter = new AudioWorkletNode(this.audioCtx, "bodo-peak", {
        channelCount: 2, channelCountMode: "explicit", outputChannelCount: [2],
      });
      limiter.onprocessorerror = () => {
        if (this.limiter !== limiter) return;
        compressor.connect(analyser);
        compressor.disconnect(limiter);
        limiter.disconnect();
        this.limiter = null;
      };
      limiter.connect(analyser);
      compressor.connect(limiter);
      compressor.disconnect(analyser);
      this.limiter = limiter;
    } catch {
      // No worklet support: the original connection remains intact.
    }
  }

  private syncGraphParams() {
    if (!this.audioCtx || !this.compressorNode || this.eqFilters.length === 0) {
      return;
    }
    const now = this.audioCtx.currentTime;
    const bands = this.eqFilters.map((_, idx) => this.eqEnabled ? eqGain(this.eqBands[idx]) : 0);
    const key = bands.join(",");
    if (key !== this.previousBands && this.headroom && this.preamp) {
      const trim = this.headroom(bands);
      const gain = this.preamp.gain;
      gain.setTargetAtTime(trim, now, trim < gain.value ? .008 : .05);
      this.eqFilters.forEach((filter, i) => filter.gain.setTargetAtTime(bands[i], now, .024));
      this.previousBands = key;
    }
    if (this.previousNormalization !== this.normalizeVolume) {
      this.compressorNode.ratio.setTargetAtTime(this.normalizeVolume ? 2.5 : 1, now, .04);
      this.compressorNode.threshold.setTargetAtTime(this.normalizeVolume ? -16 : 0, now, .04);
      this.previousNormalization = this.normalizeVolume;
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
      deck.audio.volume = toPerceptualGain(this.currentVolume) * clamped * this.transportLevel;
    }
  }

  private resumeContextIfNeeded() {
    if (this.audioCtx && this.audioCtx.state !== "running" && this.audioCtx.state !== "closed") {
      void this.audioCtx.resume().catch(() => {});
    }
  }

  public resumeActiveContext() {
    // Returning from sleep must never undo a pause or restart a finished track.
    const deck = this.activeDeck;
    if (this.activeBackend === "html" && deck.pendingAutoPlay && !deck.audio.paused && !deck.audio.ended) {
      this.resumeContextIfNeeded();
    }
  }

  private clearFadeTimers(cancelCrossfade = false) {
    if (this.transportTimer !== null) {
      window.clearTimeout(this.transportTimer);
      this.transportTimer = null;
    }
    this.pendingPauseStop = false;

    if (cancelCrossfade) this.clearFadeTimersForMix();
  }

  private async applySinkToContext(sinkId: string): Promise<void> {
    if (!this.audioCtx) return;
    const sinkCtx = this.audioCtx as AudioContext & {
      setSinkId?: (id: string) => Promise<void>;
    };
    if (typeof sinkCtx.setSinkId === "function") {
      await sinkCtx.setSinkId(sinkId);
      return;
    }
    if (!this.masterGainNode) throw new Error("Audio graph is unavailable");
    if (!sinkId) {
      if (this.outputStream) {
        this.masterGainNode.disconnect(this.outputStream);
        this.masterGainNode.connect(this.audioCtx.destination);
        this.outputStream = null;
        this.outputElement?.pause();
        if (this.outputElement) this.outputElement.srcObject = null;
        this.outputElement = null;
      }
      return;
    }
    const element = this.outputElement ?? new Audio();
    const media = element as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
    if (typeof media.setSinkId !== "function") throw new Error("Output selection is unavailable");
    const stream = this.outputStream ?? this.audioCtx.createMediaStreamDestination();
    await media.setSinkId(sinkId);
    if (!this.outputStream) {
      element.srcObject = stream.stream;
      try {
        if (this.audioCtx.state === "suspended") await this.audioCtx.resume();
        await element.play();
      } catch (error) {
        element.srcObject = null;
        throw error;
      }
      this.masterGainNode.connect(stream);
      this.masterGainNode.disconnect(this.audioCtx.destination);
      this.outputStream = stream;
      this.outputElement = element;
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
    this.analyserNode.getByteFrequencyData(this.frequencyBins);
    const sampleRate = this.audioCtx?.sampleRate ?? 48_000;
    const minFrequency = 35;
    const maxFrequency = Math.min(18_000, sampleRate / 2);
    const binWidth = sampleRate / this.analyserNode.fftSize;
    for (let index = 0; index < target.length; index += 1) {
      const firstHz = minFrequency * Math.pow(maxFrequency / minFrequency, index / target.length);
      const lastHz = minFrequency * Math.pow(maxFrequency / minFrequency, (index + 1) / target.length);
      const first = Math.min(this.frequencyBins.length - 1, Math.floor(firstHz / binWidth));
      const last = Math.min(this.frequencyBins.length, Math.max(first + 1, Math.ceil(lastHz / binWidth)));
      let sum = 0;
      for (let bin = first; bin < last; bin += 1) sum += this.frequencyBins[bin];
      target[index] = Math.round(sum / (last - first));
    }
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
    const pending = this.outputChange.catch(() => false).then(() => this.changeOutputDevice(deviceId));
    this.outputChange = pending;
    return pending;
  }

  private async changeOutputDevice(deviceId: string): Promise<boolean> {
    const normalized = deviceId?.trim() || "default";
    const sinkArg = normalized === "default" ? "" : normalized;
    if (normalized !== "default") this.ensureAudioGraph();
    try {
      if (this.audioCtx) {
        await this.applySinkToContext(sinkArg);
      } else {
        for (const deck of this.decks) {
          const media = deck.audio as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
          if (typeof media.setSinkId !== "function") {
            if (normalized !== "default") throw new Error("Output selection is unavailable");
          } else {
            await media.setSinkId(sinkArg);
          }
        }
      }
      this.outputDeviceId = normalized;
      return true;
    } catch {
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
  }

  public applyAudioSettings(settings: AudioSettingsSlice) {
    this.audioQuality = settings.audioQuality;
    this.eqEnabled = settings.eqEnabled;
    const bands = Array.isArray(settings.eqBands) ? settings.eqBands : [];
    this.eqBands = [eqGain(bands[0]), eqGain(bands[1]), eqGain(bands[2]), eqGain(bands[3]), eqGain(bands[4])];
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
      const id = settings.audioOutputDeviceId;
      void this.setOutputDevice(id).then(ok => {
        if (!ok && id !== "default") this.callbacks?.onOutputFallback?.(id);
      });
    }
    if (this.needsWebAudioGraph()) this.ensureAudioGraph();
    else this.syncGraphParams();
  }

  private checkSkipSegments(deck: Deck) {
    if (
      deck !== this.activeDeck ||
      this.activeBackend !== "html" ||
      !deck.pendingAutoPlay ||
      deck.audio.seeking ||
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
      !deck.pendingAutoPlay ||
      deck.audio.seeking ||
      this.pendingPauseStop ||
      deck.audio.paused ||
      this.crossfadeTriggeredForToken === this.loadToken ||
      !Number.isFinite(duration) ||
      duration < 12 ||
      currentTime < 3
    ) {
      return;
    }

    const effectiveSec = Math.min(this.crossfadeDurationSec, Math.max(1, duration * 0.4 / this.currentPlaybackRate));
    const remaining = (duration - currentTime) / this.currentPlaybackRate;
    if (remaining > 0.2 && remaining <= effectiveSec) {
      const token = this.loadToken;
      this.crossfadeTriggeredForToken = token;
      // A track may still be queued or repeat-one disabled during this window.
      if (!this.callbacks?.onCrossfadeNext?.(effectiveSec) && this.loadToken === token) {
        this.crossfadeTriggeredForToken = -1;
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
      if (deck !== this.activeDeck) return;
      const cur = deck.audio.currentTime || 0;
      const duration = Number.isFinite(deck.audio.duration) ? deck.audio.duration : 0;
      this.maybeTriggerCrossfade(deck, cur, duration);
      if (deck !== this.activeDeck) return;
      this.syncMediaPosition(cur, duration, !deck.audio.paused && !this.pendingPauseStop, false);
      this.callbacks.onTimeUpdate(cur, duration);
    });

    deck.audio.addEventListener("ended", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html" || !deck.audio.ended || !deck.pendingAutoPlay) return;
      this.publishPausedState();
      this.callbacks?.onEnded();
    });

    deck.audio.addEventListener("playing", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html" || deck.audio.paused || !deck.pendingAutoPlay) return;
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
      if (deck.audio.paused && !deck.audio.ended && !this.pendingPauseStop && deck.audio.src) {
        this.isBufferingState = false;
        this.setMediaPlaybackState("paused");
        const dur = Number.isFinite(deck.audio.duration) ? deck.audio.duration : 0;
        this.syncMediaPosition(deck.audio.currentTime || 0, dur, false, true);
        this.callbacks?.onPause();
      }
    });

    deck.audio.addEventListener("waiting", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html" || !deck.pendingAutoPlay) return;
      this.isBufferingState = true;
      const dur = Number.isFinite(deck.audio.duration) ? deck.audio.duration : 0;
      this.syncMediaPosition(deck.audio.currentTime || 0, dur, true, true);
      this.callbacks?.onBuffering();
    });

    deck.audio.addEventListener("error", () => {
      if (deck !== this.activeDeck || this.activeBackend !== "html" || !deck.audio.src || !deck.audio.error || deck.hls) {
        return;
      }
      if (this.isCrossfading) this.clearFadeTimersForMix();
      this.rememberPosition(deck);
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
      this.reportPlaybackError(tRuntime("audio.streamError"));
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

  private publishPausedState() {
    this.isBufferingState = false;
    this.setMediaPlaybackState("paused");
    this.syncMediaPosition(this.getCurrentTimeSec(), this.getDurationSec(), false, true);
  }

  private reportPlaybackError(message: string) {
    this.activeDeck.pendingAutoPlay = false;
    this.publishPausedState();
    this.callbacks?.onError(message);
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
    const { pendingAutoPlay, pendingSeekSec } = this.activeDeck;
    this.pushAndroidMediaState(track, pendingAutoPlay, pendingAutoPlay && this.isBufferingState,
      pendingSeekSec ?? 0, (track.durationMs || 0) / 1000, true);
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
    const shouldPush = force || now - this.lastSessionPositionAt >= 1000;
    if (!shouldPush) return;
    this.lastSessionPositionAt = now;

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
      isPlaying && this.activeDeck.pendingAutoPlay,
      isPlaying && this.activeDeck.pendingAutoPlay && this.isBufferingState,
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
    deck.manualSeekUntil = Date.now() + 2500;
    try {
      deck.audio.currentTime = target;
      deck.pendingSeekSec = null;
    } catch {
      // Ignore if media element isn't seekable yet.
    }
  }

  private rememberPosition(deck: Deck) {
    const time = deck.audio.currentTime;
    if (Number.isFinite(time) && time > 0) deck.pendingSeekSec = time;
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
      deck.cancelHlsLoad?.();
      deck.cancelHlsLoad = undefined;
      deck.hls.destroy();
      deck.hls = null;
    }
  }

  private stopDeck(deck: Deck) {
    deck.pendingAutoPlay = false;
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
      this.reportPlaybackError(message);
    }
  }

  private async retryYtDlpFresh(deck: Deck, track: Track, token: number) {
    if (token !== this.loadToken || deck !== this.activeDeck) return;
    try {
      const resolved = await resolveYouTubeAudioStream(
        track.title,
        track.artist,
        track.durationMs,
        track.strictYouTubeVideoId ? track.youtubeVideoId : null,
        this.audioQuality,
        true,
        track.strictYouTubeVideoId,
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
      this.reportPlaybackError(message);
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
    // On a cold start allow the local module to finish before the first sample.
    // A missing or stalled worklet must never block playback.
    if (this.limiterLoading && !this.isCrossfading) {
      await Promise.race([this.limiterLoading, new Promise<void>(resolve => setTimeout(resolve, 60))]);
      if (token !== this.loadToken || deck !== this.activeDeck) return false;
    }
    this.attachLimiter();

    // A pause can cancel the mix while the incoming URL is still resolving.
    deck.fadeGain = isCrossfadeIncoming && this.isCrossfading ? 0 : 1;
    this.applyDeckOutputGain(deck);

    if (isHls) {
      const HlsCtor = await loadHlsConstructor();
      if (token !== this.loadToken || deck !== this.activeDeck) return false;
      if (HlsCtor.isSupported()) {
        const hls = new HlsCtor({
          enableWorker: true,
          lowLatencyMode: false,
          maxBufferLength: this.lowRamBuffer ? 15 : 45,
          maxMaxBufferLength: this.lowRamBuffer ? 15 : 60,
          backBufferLength: this.lowRamBuffer ? 4 : 12,
        });
        deck.hls = hls;

        return await new Promise<boolean>((resolve) => {
          let settled = false;
          let networkRetries = 0;
          let mediaRetries = 0;
          const finish = (ok: boolean) => {
            if (!settled) {
              settled = true;
              if (deck.hls === hls) deck.cancelHlsLoad = undefined;
              resolve(ok);
            }
          };
          deck.cancelHlsLoad = () => finish(false);

          hls.on(HlsCtor.Events.ERROR, (_event, data) => {
            if (token !== this.loadToken || deck !== this.activeDeck || deck.hls !== hls) {
              finish(false);
              return;
            }
            if (data.fatal) {
              if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR && networkRetries++ < 2) {
                if (data.details === HlsCtor.ErrorDetails.MANIFEST_LOAD_ERROR ||
                    data.details === HlsCtor.ErrorDetails.MANIFEST_LOAD_TIMEOUT) {
                  hls.loadSource(url);
                } else {
                  hls.startLoad(deck.audio.currentTime || -1);
                }
              } else if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && mediaRetries++ < 1) {
                this.rememberPosition(deck);
                hls.recoverMediaError();
              } else {
                this.destroyDeckHls(deck);
                if (deck.viaYtDlp && !deck.retryAttempted && deck.track) {
                  deck.retryAttempted = true;
                  void this.retryYtDlpFresh(deck, deck.track, token);
                  finish(false);
                  return;
                }
                this.reportPlaybackError(tRuntime("audio.decodeError"));
                finish(false);
              }
            }
          });

          hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
            if (token !== this.loadToken || deck !== this.activeDeck || deck.hls !== hls) {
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
                  if (token === this.loadToken && deck === this.activeDeck && deck.hls === hls && deck.pendingAutoPlay) {
                    this.publishPausedState();
                    this.callbacks?.onPause();
                  }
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
      try {
        await deck.audio.play();
        return token === this.loadToken && deck.pendingAutoPlay;
      } catch (error) {
        // The media error event owns recovery; never start two replacements.
        if (deck.audio.error || !deck.pendingAutoPlay || token !== this.loadToken) return false;
        throw error;
      }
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
        } catch (error) {
          if (token !== this.loadToken || deck !== this.activeDeck) return false;
          if (!deck.pendingAutoPlay || deck.downloadedFallbackAttempted) return false;
          if (error instanceof DOMException && error.name === "AbortError") return false;
          this.rememberPosition(deck);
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
        track.strictYouTubeVideoId,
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
    const remaining = (outgoing.audio.duration - outgoing.audio.currentTime) / this.currentPlaybackRate;
    const available = Number.isFinite(remaining) ? remaining : targetDurationSec;
    const seconds = outgoing.audio.paused || outgoing.audio.ended
      ? .012 : Math.max(.012, Math.min(targetDurationSec, available));
    const finish = () => {
      if (token !== this.loadToken || incoming !== this.activeDeck) return;
      this.clearFadeTimersForMix();
    };

    if (this.audioCtx && incoming.fadeGainNode && outgoing.fadeGainNode) {
      const now = this.audioCtx.currentTime;
      scheduleFade(incoming.fadeGainNode.gain, now, seconds, "in");
      scheduleFade(outgoing.fadeGainNode.gain, now, seconds, "out");
      // Only cleanup depends on the UI thread. Both ramps share the audio clock.
      this.crossfadeTimer = window.setTimeout(finish, seconds * 1000 + 20);
      return;
    }

    const start = performance.now();
    this.crossfadeTimer = window.setInterval(() => {
      const t = finiteGain((performance.now() - start) / (seconds * 1000));
      incoming.fadeGain = fadeLevel(0, "in", t);
      outgoing.fadeGain = fadeLevel(1, "out", t);
      this.applyDeckOutputGain(incoming);
      this.applyDeckOutputGain(outgoing);
      if (t >= 1 || outgoing.audio.ended) finish();
    }, 16);
  }

  private clearFadeTimersForMix() {
    if (this.crossfadeTimer !== null) window.clearInterval(this.crossfadeTimer);
    this.crossfadeTimer = null;
    if (!this.isCrossfading) return;
    this.isCrossfading = false;
    this.stopDeck(this.standbyDeck);
    for (const deck of this.decks) {
      deck.fadeGain = 1;
      this.applyDeckOutputGain(deck);
    }
  }

  public async crossfadeTo(track: Track, durationSec: number) {
    this.transportRevision++;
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
      if (!this.isCrossfading) return;
      if (started && incoming.pendingAutoPlay) {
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
      this.reportPlaybackError(message);
    }
  }

  public async loadAndPlay(track: Track, startAtSec = 0, autoPlay = true) {
    this.clearFadeTimers(true);
    const token = ++this.loadToken;
    this.crossfadeTriggeredForToken = -1;
    this.isBufferingState = autoPlay;

    this.transportRevision++;
    const deck = this.activeDeck;
    this.stopDeck(this.standbyDeck);
    this.stopDeck(deck);
    this.setTransportLevel(1);
    deck.trackId = track.id;
    deck.track = track;
    deck.viaYtDlp = false;
    deck.retryAttempted = false;
    deck.skipSegments = [];
    deck.skippedSegmentKeys.clear();
    deck.manualSeekUntil = startAtSec > 0 ? Date.now() + 3500 : 0;
    deck.pendingSeekSec = Number.isFinite(startAtSec) && startAtSec > 0 ? startAtSec : null;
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

    if (autoPlay) this.callbacks?.onBuffering();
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
      this.reportPlaybackError(message);
    }
  }

  // Transport and deck gains are independent: pausing during a mix fades both
  // tracks together, without restoring the incoming song to full volume.
  private setTransportLevel(value: number) {
    this.transportLevel = finiteGain(value);
    if (this.transport && this.audioCtx) {
      const now = this.audioCtx.currentTime;
      this.transport.gain.cancelScheduledValues(now);
      this.transport.gain.setValueAtTime(this.transportLevel, now);
    } else {
      for (const deck of this.decks) this.applyDeckOutputGain(deck);
    }
  }

  private fadeTransport(shape: "pause" | "resume", done?: () => void) {
    const duration = this.pauseFadeDurationMs;
    const target = shape === "pause" ? 0 : 1;
    const revision = this.transportRevision;
    if (!this.fadeOnPlayPause) {
      this.setTransportLevel(target);
      done?.();
      return;
    }
    if (this.transport && this.audioCtx) {
      scheduleFade(this.transport.gain, this.audioCtx.currentTime, duration / 1000, shape);
      this.transportLevel = target;
      if (done) {
        this.transportTimer = window.setTimeout(() => {
          if (revision !== this.transportRevision) return;
          this.transportTimer = null;
          done();
        }, duration + 15);
      }
      return;
    }
    const from = this.transportLevel;
    const start = performance.now();
    const tick = () => {
      if (revision !== this.transportRevision) return;
      const t = finiteGain((performance.now() - start) / duration);
      this.setTransportLevel(fadeLevel(from, shape, t));
      this.transportTimer = t < 1 ? window.setTimeout(tick, 16) : null;
      if (t === 1) done?.();
    };
    tick();
  }

  public async play() {
    if (this.activeBackend === "youtube") {
      youtubeEngine.play();
      return;
    }
    const deck = this.activeDeck;
    if (!deck.audio.paused && deck.pendingAutoPlay && !this.pendingPauseStop) {
      this.resumeContextIfNeeded();
      return;
    }
    const revision = ++this.transportRevision;
    deck.pendingAutoPlay = true;
    const reversing = this.pendingPauseStop;
    this.clearFadeTimers();
    if (this.needsWebAudioGraph()) this.ensureAudioGraph();
    this.resumeContextIfNeeded();
    if (!deck.audio.src && !deck.hls) {
      this.setTransportLevel(1);
      return;
    }
    const paused = deck.audio.paused;
    if (paused) this.attachLimiter();
    if (paused && this.fadeOnPlayPause) this.setTransportLevel(0);
    try {
      await deck.audio.play();
      if (revision !== this.transportRevision || deck !== this.activeDeck) return;
      if (paused || reversing) this.fadeTransport("resume");
      // Reversing a fade before pause() runs emits no new "playing" event.
      if (reversing && !paused) {
        this.setMediaPlaybackState("playing");
        this.syncMediaPosition(this.getCurrentTimeSec(), this.getDurationSec(), true, true);
        this.callbacks?.onPlaying();
      }
    } catch {
      if (revision === this.transportRevision) {
        this.publishPausedState();
        this.callbacks?.onPause();
      }
    }
  }

  public pause() {
    if (this.activeBackend === "youtube") {
      youtubeEngine.pause();
      return;
    }
    if (this.pendingPauseStop) return;
    this.transportRevision++;
    const deck = this.activeDeck;
    deck.pendingAutoPlay = false;
    this.clearFadeTimers();
    const wasBuffering = this.isBufferingState;
    this.publishPausedState();
    const stop = () => {
      this.pendingPauseStop = false;
      this.isBufferingState = false;
      deck.audio.pause();
      this.clearFadeTimersForMix();
    };
    if (deck.audio.paused || deck.audio.ended || wasBuffering) {
      stop();
      return;
    }
    this.pendingPauseStop = true;
    this.fadeTransport("pause", stop);
  }

  public seekToRatio(ratio: number) {
    if (this.activeBackend === "youtube") {
      youtubeEngine.seekToRatio(ratio);
      return;
    }
    const deck = this.activeDeck;
    if (!Number.isFinite(ratio)) return;
    const clamped = finiteGain(ratio);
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
    this.currentVolume = finiteGain(volume);
    const gain = toPerceptualGain(this.currentVolume);
    if (this.masterGainNode && this.audioCtx) {
      try {
        this.masterGainNode.gain.setTargetAtTime(gain, this.audioCtx.currentTime, 0.015);
      } catch {
        this.masterGainNode.gain.value = gain;
      }
      for (const deck of this.decks) {
        if (!deck.fadeGainNode) this.applyDeckOutputGain(deck);
      }
    } else {
      for (const deck of this.decks) this.applyDeckOutputGain(deck);
    }
    youtubeEngine.setGainPct(gain * 100);
  }
}

export const audioEngine = new AudioEngine();
