import assert from "node:assert/strict";
import { DEFAULT_SETTINGS } from "../../src/types/music";

// Deterministic fallback transport with no system output or network.
let now = 0;
let nextId = 0;
const timers = new Map<number, () => void>();
function schedule(fn: () => void, repeat = false) {
  const id = ++nextId;
  timers.set(id, () => {
    if (!repeat) timers.delete(id);
    fn();
  });
  return id;
}
function advance(ms: number) {
  now += ms;
  for (const fn of [...timers.values()]) fn();
}
Object.defineProperty(performance, "now", { value: () => now });

const elements: FakeAudio[] = [];
const notifications: { playing: boolean; buffering: boolean; position: number }[] = [];
class FakeAudio extends EventTarget {
  paused = true;
  ended = false;
  duration = 180;
  volume = 1;
  currentTime = 0;
  src = "";
  constructor() { super(); elements.push(this); }
  load() { this.currentTime = 0; }
  async play() {
    assert.ok(this.src);
    if (!this.paused) return;
    this.paused = false;
    this.dispatchEvent(new Event("playing"));
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }
  removeAttribute(name: string) { if (name === "src") this.src = ""; }
}
Object.assign(globalThis, {
  Audio: FakeAudio,
  window: {
    BodoNative: {
      updateMediaState(_title: string, _artist: string, _album: string, _art: string,
        playing: boolean, buffering: boolean, position: number) {
        notifications.push({ playing, buffering, position });
      },
    },
    setInterval: (fn: () => void) => schedule(fn, true),
    setTimeout: (fn: () => void) => schedule(fn),
    clearInterval: (id: number) => timers.delete(id),
    clearTimeout: (id: number) => timers.delete(id),
    __TAURI_INTERNALS__: {
      invoke: async (cmd: string, args: { filePath: string }) => cmd === "get_local_audio_url" ? args.filePath : null,
      convertFileSrc: (p: string) => p,
    },
  },
});
const { audioEngine: engine } = await import("../../src/services/audioEngine");
const settings = { ...DEFAULT_SETTINGS, fadeOnPlayPause: false };
engine.applyAudioSettings(settings);
engine.setVolume(1);
const local = (id: string) => ({ id, title: id, artist: "Test", durationMs: 180000, isLocal: true, localPath: id });
const [a, b] = elements;
await engine.loadAndPlay(local("a"), 37.5, false);
assert.deepEqual(notifications.at(-1), { playing: false, buffering: false, position: 37500 });
assert.equal(engine.getCurrentTimeSec(),37.5);
assert.ok(a.paused);
await engine.play();
assert.ok(!a.paused && a.volume === 1);
engine.pause();
assert.ok(a.paused);
const loading = engine.loadAndPlay(local("b"));
assert.equal(notifications.at(-1)?.buffering, true);
engine.pause();
await loading;
assert.ok(a.paused);
assert.deepEqual(notifications.at(-1), { playing: false, buffering: false, position: 0 });
await Promise.all([engine.loadAndPlay(local("c")), engine.loadAndPlay(local("d"))]);
assert.equal(a.src,"d");
assert.ok(!a.paused && a.volume === 1);

engine.applyAudioSettings({...settings, fadeOnPlayPause: true, pauseFadeDurationMs: 80});
engine.pause();
advance(25);
await engine.play();
await engine.play();
advance(150);
assert.ok(!a.paused && a.volume === 1);
assert.equal(notifications.at(-1)?.playing, true);
const mixing = engine.crossfadeTo(local("e"), .1);
engine.pause();
await mixing;
assert.ok(a.paused && b.paused);
await engine.play();
advance(160);
assert.ok(!b.paused && b.volume === 1);

await engine.crossfadeTo(local("f"), .15);
advance(50);
assert.ok(!a.paused && !b.paused);
assert.ok(a.volume > 0 && b.volume > 0);
engine.setVolume(.65);
engine.applyAudioSettings(settings);
advance(220);
assert.ok(b.paused && !a.paused && a.volume > 0 && a.volume < 1);

// The last track can end without a successor. The native service must drop its wake lock.
a.ended = true;
a.paused = true;
a.currentTime = 180;
a.dispatchEvent(new Event("ended"));
assert.deepEqual(notifications.at(-1), { playing: false, buffering: false, position: 180000 });
a.ended = false;
await engine.loadAndPlay(local("g"));
Object.assign(a, { error: { code: 3 } });
a.dispatchEvent(new Event("error"));
assert.deepEqual(notifications.at(-1), { playing: false, buffering: false, position: 0 });
