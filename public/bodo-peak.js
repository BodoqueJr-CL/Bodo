// Stereo-linked sample peak limiter. No allocations or messages in process().
// Hold each gain reduction for a full lookahead window, then average that
// window. By the time a peak reaches the output every term of the average
// already protects it. Both channels use exactly the same gain.
class BodoPeak extends AudioWorkletProcessor {
  constructor() {
    super();
    const size = Math.max(2, Math.round(sampleRate * 0.004));
    this.left = new Float32Array(size);
    this.right = new Float32Array(size);
    this.gains = new Float64Array(size).fill(1);
    this.sum = size;
    this.index = 0;
    this.gain = 1;
    this.peaks = new Float64Array(size);
    this.times = new Float64Array(size);
    this.head = this.tail = this.frame = 0;
    this.ceiling = 10 ** (-1 / 20);
    this.release = 1 - Math.exp(-1 / (sampleRate * 0.12));
  }

  process(inputs, outputs) {
    const src = inputs[0];
    const dst = outputs[0];
    const size = this.gains.length;
    if (!dst.length) return true;
    for (let i = 0; i < dst[0].length; i++) {
      const l = src[0]?.[i] ?? 0;
      const r = src[1]?.[i] ?? l;
      const left = Number.isFinite(l) ? l : 0;
      const right = Number.isFinite(r) ? r : 0;
      const peak = Math.max(Math.abs(left), Math.abs(right));
      // Sliding maximum, including smaller peaks following a large transient.
      if (this.head < this.tail && this.times[this.head % size] <= this.frame - size) this.head++;
      while (this.tail > this.head && this.peaks[(this.tail - 1) % size] <= peak) this.tail--;
      this.times[this.tail % size] = this.frame++;
      this.peaks[this.tail++ % size] = peak;
      const max = this.peaks[this.head % size];
      const target = max > this.ceiling ? this.ceiling / max : 1;
      this.gain = Math.min(target, this.gain + (1 - this.gain) * this.release);
      const at = this.index;
      this.left[at] = left;
      this.right[at] = right;
      this.sum += this.gain - this.gains[at];
      this.gains[at] = this.gain;
      this.index = (at + 1) % size;
      const gain = this.sum / size;
      dst[0][i] = this.left[this.index] * gain;
      if (dst[1]) dst[1][i] = this.right[this.index] * gain;
    }
    return true;
  }
}

registerProcessor("bodo-peak", BodoPeak);
