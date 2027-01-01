import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createHeadroomMeter, eqGain, fadeLevel, finiteGain, scheduleFade } from "../src/services/audioDsp";

// Run the shipped worklet without opening an output device.
const processor = readFileSync(new URL("../public/bodo-peak.js", import.meta.url), "utf8");
function render(rate: number, left: Float32Array, right: Float32Array) {
  let node!: { process(input: Float32Array[][], output: Float32Array[][]): boolean };
  runInNewContext(processor, {
    sampleRate: rate, AudioWorkletProcessor: class {},
    registerProcessor(_name: string, ctor: new () => typeof node) { node = new ctor(); },
  });
  const delay = Math.round(rate * .004) - 1;
  const output = [new Float32Array(left.length + delay), new Float32Array(left.length + delay)];
  for (let offset = 0; offset < output[0].length; offset += 128) {
    const block = (samples: Float32Array) => samples.subarray(offset, offset + 128);
    node.process([[block(left), block(right)]], [output.map(block)]);
  }
  return output.map(channel => channel.subarray(delay));
}

test("quiet signals and silence pass unaltered, including across render blocks", () => {
  for (const rate of [44100, 48000, 96000]) {
    const tone = Float32Array.from({ length: rate }, (_, i) => .63 * Math.sin(2 * Math.PI * 997 * i / rate));
    const silence = new Float32Array(rate);
    const [l, r] = render(rate, tone, silence);
    expect(l).toEqual(tone);
    expect(r).toEqual(silence);
  }
});

test("overlapping peaks respect the -1 dBFS sample ceiling and preserve stereo balance", () => {
  for (const rate of [44100, 48000, 96000]) {
    const left = Float32Array.from({ length: rate }, (_, i) =>
      i === 127 ? 9 : i === 128 ? -7 : 2.8 * Math.sin(2 * Math.PI * 53 * i / rate) * Math.exp(-i / rate));
    const right = left.map(x => -.5 * x);
    const [l, r] = render(rate, left, right);
    const peak = l.reduce((max, value) => Math.max(Math.abs(value), max), 0);
    expect(peak).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-6);
    expect(peak).toBeGreaterThan(.86);
    expect(r.every((sample, index) => sample === -.5 * l[index])).toBe(true);
  }
});

test("limiter releases after a transient and invalid samples cannot poison later audio", () => {
  const tone = new Float32Array(60000).fill(.2);
  tone.set([NaN, Infinity, 4, -3], 100);
  const [out] = render(48000, tone, tone);
  expect(out.every(Number.isFinite)).toBe(true);
  expect(out[600]).toBeLessThan(.1);
  expect(out[59999]).toBeCloseTo(.2, 4);
});

test("EQ headroom includes overlapping boosts, with no attenuation for flat settings", () => {
  const meter = createHeadroomMeter({
    sampleRate: 48000,
    createBiquadFilter() {
      return {
        frequency: {}, Q: {}, gain: { value: 0 },
        getFrequencyResponse(_: Float32Array, magnitude: Float32Array) {
          magnitude.fill(1);
          magnitude[125] = 10 ** (this.gain.value / 20);
        },
      };
    },
  } as unknown as AudioContext);
  expect(meter([0, 0, 0, 0, 0])).toBe(1);
  expect(meter([6, 4, 0, 0, 0])).toBeCloseTo(10 ** (-10 / 20), 6);
  expect([eqGain(NaN), eqGain(99), eqGain(-99), finiteGain(Infinity)]).toEqual([0, 12, -12, 0]);
});

test("crossfade power is constant and reversing a pause starts at its current gain", () => {
  for (let i = 0; i <= 256; i++) {
    const a = fadeLevel(0, "in", i / 256);
    const b = fadeLevel(1, "out", i / 256);
    expect(a * a + b * b).toBeCloseTo(1, 10);
  }
  const points: number[][] = [];
  const param = {
    value: .36, cancelScheduledValues() {},
    setValueAtTime(v: number, t: number) { points.push([v, t]); },
    linearRampToValueAtTime(v: number, t: number) { points.push([v, t]); },
  };
  scheduleFade(param as unknown as AudioParam, 2, .25, "resume");
  expect(points[0]).toEqual([.36, 2]);
  expect(points[points.length - 1]).toEqual([1, 2.25]);
  expect(points.every(([value, time], i) => !i || value > points[i-1][0] && time > points[i-1][1])).toBe(true);
});
