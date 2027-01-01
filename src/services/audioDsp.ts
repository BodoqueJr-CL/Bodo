export const EQ_FREQUENCIES: { freq: number; type: BiquadFilterType }[] = [
  { freq: 60, type: "lowshelf" },
  { freq: 230, type: "peaking" },
  { freq: 910, type: "peaking" },
  { freq: 3600, type: "peaking" },
  { freq: 14000, type: "highshelf" },
];

export function finiteGain(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function eqGain(value: number) {
  return Number.isFinite(value) ? Math.max(-12, Math.min(12, value)) : 0;
}

export function createFilters(ctx: AudioContext) {
  return EQ_FREQUENCIES.map(({ freq, type }) => {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = Math.min(freq, ctx.sampleRate * .49);
    node.Q.value = type === "peaking" ? 1.1 : .7;
    node.gain.value = 0;
    return node;
  });
}

// Measure the cascade with disconnected copies, not the audible filters which
// are still ramping toward the target. Overlapping boosts add in dB.
export function createHeadroomMeter(ctx: AudioContext) {
  const probes = createFilters(ctx);
  const bins = new Float32Array(256);
  const nyquist = ctx.sampleRate / 2;
  for (let i = 0; i < bins.length; i++) bins[i] = 10 * (nyquist / 10) ** (i / (bins.length - 1));
  bins[0] = 0;
  bins[bins.length - 1] = nyquist;
  const response = new Float32Array(bins.length);
  const magnitude = new Float32Array(bins.length);
  const phase = new Float32Array(bins.length);
  return (bands: number[]) => {
    if (!bands.some(db => db > 0)) return 1;
    response.fill(1);
    probes.forEach((probe, i) => {
      probe.gain.value = bands[i];
      probe.getFrequencyResponse(bins, magnitude, phase);
      for (let j = 0; j < response.length; j++) response[j] *= magnitude[j];
    });
    const peak = Math.max(1, ...response);
    return Number.isFinite(peak) ? 1 / peak : 10 ** (-Math.max(...bands) / 20);
  };
}

export type FadeShape = "in" | "out" | "pause" | "resume";

export function fadeLevel(start: number, shape: FadeShape, progress: number) {
  const t = finiteGain(progress);
  if (shape === "in") return Math.sin(t * Math.PI / 2);
  if (shape === "out") return start * Math.cos(t * Math.PI / 2);
  const target = shape === "pause" ? 0 : 1;
  return target + (start - target) * (1 - t) ** 2;
}

// Use ramps rather than setValueCurveAtTime, so a second gesture can cancel
// the envelope at any sample without overlapping a still-active curve.
export function scheduleFade(param: AudioParam, now: number, seconds: number, shape: FadeShape) {
  const start = shape === "in" ? 0 : finiteGain(param.value);
  param.cancelScheduledValues(now);
  param.setValueAtTime(start, now);
  const steps = shape === "in" || shape === "out" ? 64 : 24;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    param.linearRampToValueAtTime(fadeLevel(start, shape, t), now + seconds * t);
  }
}
