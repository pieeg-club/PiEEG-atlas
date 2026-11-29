/**
 * Browser-native EEG signal processing pipeline:
 *   Hampel spike removal -> Butterworth bandpass -> IIR notch -> FFT band powers.
 *
 * Pure TypeScript with zero DOM or Three.js dependencies so it runs identically
 * in unit tests, main-thread streams, or Web Workers.
 */

export interface BandDefinition {
  readonly id: BandId;
  readonly label: string;
  readonly low: number;
  readonly high: number;
  readonly color: string;
}

export type BandId = 'delta' | 'theta' | 'alpha' | 'beta' | 'gamma';

export const FREQUENCY_BANDS: readonly BandDefinition[] = [
  { id: 'delta', label: 'Delta (0.5-4 Hz)', low: 0.5, high: 4, color: '#8b5cf6' },
  { id: 'theta', label: 'Theta (4-8 Hz)', low: 4, high: 8, color: '#3b82f6' },
  { id: 'alpha', label: 'Alpha (8-13 Hz)', low: 8, high: 13, color: '#22c55e' },
  { id: 'beta', label: 'Beta (13-30 Hz)', low: 13, high: 30, color: '#f59e0b' },
  { id: 'gamma', label: 'Gamma (30-100 Hz)', low: 30, high: 100, color: '#ef4444' },
] as const;

export type MetricId = BandId | 'focus_ratio' | 'rms';

export type BandPowers = Record<BandId, number>;

// ---------------------------------------------------------------------------
// Ring Buffer
// ---------------------------------------------------------------------------

export class RingBuffer {
  private readonly buffer: Float64Array;
  readonly size: number;
  private writeIndex = 0;
  private _count = 0;

  constructor(size: number) {
    this.size = size;
    this.buffer = new Float64Array(size);
  }

  get count(): number {
    return this._count;
  }

  push(value: number): void {
    this.buffer[this.writeIndex] = value;
    this.writeIndex = (this.writeIndex + 1) % this.size;
    if (this._count < this.size) this._count++;
  }

  isFull(): boolean {
    return this._count >= this.size;
  }

  toArray(out?: Float64Array): Float64Array {
    const dest = out ?? new Float64Array(this.size);
    const n = Math.min(this._count, dest.length);
    for (let i = 0; i < n; i++) {
      const idx = (this.writeIndex - this._count + i + this.size) % this.size;
      dest[i] = this.buffer[idx]!;
    }
    return dest;
  }

  clear(): void {
    this._count = 0;
    this.writeIndex = 0;
  }
}

// ---------------------------------------------------------------------------
// Hampel Spike Filter
// ---------------------------------------------------------------------------

export class HampelFilter {
  private readonly windowSize: number;
  private readonly k: number;
  private readonly buffers: Float64Array[];
  private readonly heads: Int32Array;
  private readonly counts: Int32Array;
  private readonly scratch: Float64Array;
  private readonly deviations: Float64Array;

  constructor(numChannels: number, windowSize = 7, k = 3.0) {
    this.windowSize = windowSize;
    this.k = k;
    this.buffers = Array.from({ length: numChannels }, () => new Float64Array(windowSize));
    this.heads = new Int32Array(numChannels);
    this.counts = new Int32Array(numChannels);
    this.scratch = new Float64Array(windowSize);
    this.deviations = new Float64Array(windowSize);
  }

  processSample(ch: number, x: number): number {
    const buf = this.buffers[ch]!;
    const head = this.heads[ch]!;
    buf[head] = x;
    this.heads[ch] = (head + 1) % this.windowSize;
    const count = Math.min(this.counts[ch]! + 1, this.windowSize);
    this.counts[ch] = count;

    if (count < 3) return x;

    for (let i = 0; i < count; i++) this.scratch[i] = buf[i]!;
    const sub = this.scratch.subarray(0, count);
    sub.sort();
    const median =
      count % 2 === 1
        ? sub[(count - 1) >> 1]!
        : 0.5 * (sub[count >> 1]! + sub[(count >> 1) - 1]!);

    for (let i = 0; i < count; i++) this.deviations[i] = Math.abs(buf[i]! - median);
    const devSub = this.deviations.subarray(0, count);
    devSub.sort();
    const mad =
      count % 2 === 1
        ? devSub[(count - 1) >> 1]!
        : 0.5 * (devSub[count >> 1]! + devSub[(count >> 1) - 1]!);

    const sigma = 1.4826 * mad;
    if (sigma > 0 && Math.abs(x - median) > this.k * sigma) {
      return median;
    }
    return x;
  }
}

// ---------------------------------------------------------------------------
// Complex arithmetic & Biquad filters
// ---------------------------------------------------------------------------

interface Complex {
  re: number;
  im: number;
}

const cadd = (a: Complex, b: Complex): Complex => ({ re: a.re + b.re, im: a.im + b.im });
const csub = (a: Complex, b: Complex): Complex => ({ re: a.re - b.re, im: a.im - b.im });
const cmul = (a: Complex, b: Complex): Complex => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});
const cdiv = (a: Complex, b: Complex): Complex => {
  const d = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
};
const csqrt = (z: Complex): Complex => {
  const r = Math.hypot(z.re, z.im);
  const re = Math.sqrt((r + z.re) / 2);
  let im = Math.sqrt((r - z.re) / 2);
  if (z.im < 0) im = -im;
  return { re, im };
};

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function designBandpass(order: number, lowHz: number, highHz: number, fs: number): Biquad[] {
  const warp = (f: number) => 2 * fs * Math.tan((Math.PI * f) / fs);
  const w1 = warp(lowHz);
  const w2 = warp(highHz);
  const bw = w2 - w1;
  const w0sq = w1 * w2;

  const proto: Complex[] = [];
  for (let k = 0; k < order; k++) {
    const theta = (Math.PI * (2 * k + order + 1)) / (2 * order);
    proto.push({ re: Math.cos(theta), im: Math.sin(theta) });
  }

  const poles: Complex[] = [];
  for (const p of proto) {
    const b = { re: bw * p.re, im: bw * p.im };
    const disc = csub(cmul(b, b), { re: 4 * w0sq, im: 0 });
    const root = csqrt(disc);
    poles.push(cdiv(cadd(b, root), { re: 2, im: 0 }));
    poles.push(cdiv(csub(b, root), { re: 2, im: 0 }));
  }

  const twoFs = 2 * fs;
  const zPoles = poles.map((s) =>
    cdiv({ re: twoFs + s.re, im: s.im }, { re: twoFs - s.re, im: -s.im }),
  );

  const used = new Uint8Array(zPoles.length);
  const sections: Biquad[] = [];
  for (let i = 0; i < zPoles.length; i++) {
    if (used[i]) continue;
    const p1 = zPoles[i]!;
    if (Math.abs(p1.im) < 1e-10) {
      let partner = -1;
      for (let j = i + 1; j < zPoles.length; j++) {
        if (!used[j] && Math.abs(zPoles[j]!.im) < 1e-10) {
          partner = j;
          break;
        }
      }
      used[i] = 1;
      const p2 = partner >= 0 ? zPoles[partner]! : { re: 0, im: 0 };
      if (partner >= 0) used[partner] = 1;
      sections.push({
        b0: 1,
        b1: 0,
        b2: -1,
        a1: -(p1.re + p2.re),
        a2: p1.re * p2.re,
      });
    } else {
      let best = -1;
      let bestDist = Infinity;
      for (let j = i + 1; j < zPoles.length; j++) {
        if (used[j]) continue;
        const d = Math.hypot(zPoles[j]!.re - p1.re, zPoles[j]!.im + p1.im);
        if (d < bestDist) {
          bestDist = d;
          best = j;
        }
      }
      used[i] = 1;
      if (best >= 0) used[best] = 1;
      const p2 = best >= 0 ? zPoles[best]! : { re: p1.re, im: -p1.im };
      sections.push({
        b0: 1,
        b1: 0,
        b2: -1,
        a1: -(p1.re + p2.re),
        a2: p1.re * p2.re - p1.im * p2.im,
      });
    }
  }

  // Normalise passband gain to 1 at the geometric-mean centre frequency.
  const wc = (2 * Math.PI * Math.sqrt(lowHz * highHz)) / fs;
  const zinv: Complex = { re: Math.cos(-wc), im: Math.sin(-wc) };
  const zinv2 = cmul(zinv, zinv);
  let H: Complex = { re: 1, im: 0 };
  for (const s of sections) {
    const num = cadd(
      cadd({ re: s.b0, im: 0 }, cmul({ re: s.b1, im: 0 }, zinv)),
      cmul({ re: s.b2, im: 0 }, zinv2),
    );
    const den = cadd(
      cadd({ re: 1, im: 0 }, cmul({ re: s.a1, im: 0 }, zinv)),
      cmul({ re: s.a2, im: 0 }, zinv2),
    );
    H = cmul(H, cdiv(num, den));
  }
  const mag = Math.hypot(H.re, H.im);
  const gain = mag > 0 ? 1 / mag : 1;
  if (sections.length > 0) {
    sections[0]!.b0 *= gain;
    sections[0]!.b1 *= gain;
    sections[0]!.b2 *= gain;
  }
  return sections;
}

function designNotch(freqHz: number, q: number, fs: number): Biquad {
  const w0 = (2 * Math.PI * freqHz) / fs;
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: 1 / a0,
    b1: (-2 * Math.cos(w0)) / a0,
    b2: 1 / a0,
    a1: (-2 * Math.cos(w0)) / a0,
    a2: (1 - alpha) / a0,
  };
}

class BiquadCascade {
  private readonly sections: Biquad[];
  private readonly z1: Float64Array[];
  private readonly z2: Float64Array[];

  constructor(numChannels: number, sections: Biquad[]) {
    this.sections = sections;
    this.z1 = Array.from({ length: numChannels }, () => new Float64Array(sections.length));
    this.z2 = Array.from({ length: numChannels }, () => new Float64Array(sections.length));
  }

  processSample(ch: number, x: number): number {
    let y = x;
    const cz1 = this.z1[ch]!;
    const cz2 = this.z2[ch]!;
    for (let i = 0; i < this.sections.length; i++) {
      const s = this.sections[i]!;
      const out = s.b0 * y + cz1[i]!;
      cz1[i] = s.b1 * y - s.a1 * out + cz2[i]!;
      cz2[i] = s.b2 * y - s.a2 * out;
      y = out;
    }
    return y;
  }
}

// ---------------------------------------------------------------------------
// FFT Engine (Cooley-Tukey Radix-2)
// ---------------------------------------------------------------------------

export class FFTEngine {
  readonly size: number;
  readonly sampleRate: number;
  private readonly window: Float64Array;
  private readonly real: Float64Array;
  private readonly imag: Float64Array;
  private readonly magnitudes: Float64Array;

  constructor(size: number, sampleRate: number) {
    if ((size & (size - 1)) !== 0) {
      throw new Error('FFT size must be a power of 2');
    }
    this.size = size;
    this.sampleRate = sampleRate;
    this.window = new Float64Array(size);
    this.real = new Float64Array(size);
    this.imag = new Float64Array(size);
    this.magnitudes = new Float64Array(size >> 1);

    for (let i = 0; i < size; i++) {
      this.window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
    }
  }

  computeBandPowers(signal: Float64Array): BandPowers {
    const N = this.size;
    for (let i = 0; i < N; i++) {
      this.real[i] = signal[i]! * this.window[i]!;
      this.imag[i] = 0;
    }

    let j = 0;
    for (let i = 0; i < N; i++) {
      if (i < j) {
        [this.real[i], this.real[j]] = [this.real[j]!, this.real[i]!];
        [this.imag[i], this.imag[j]] = [this.imag[j]!, this.imag[i]!];
      }
      let m = N >> 1;
      while (m >= 1 && j >= m) {
        j -= m;
        m >>= 1;
      }
      j += m;
    }

    for (let len = 2; len <= N; len <<= 1) {
      const half = len >> 1;
      const angle = (-2 * Math.PI) / len;
      const wReal = Math.cos(angle);
      const wImag = Math.sin(angle);
      for (let start = 0; start < N; start += len) {
        let curReal = 1;
        let curImag = 0;
        for (let k = 0; k < half; k++) {
          const evenIdx = start + k;
          const oddIdx = evenIdx + half;
          const tReal = curReal * this.real[oddIdx]! - curImag * this.imag[oddIdx]!;
          const tImag = curReal * this.imag[oddIdx]! + curImag * this.real[oddIdx]!;
          this.real[oddIdx] = this.real[evenIdx]! - tReal;
          this.imag[oddIdx] = this.imag[evenIdx]! - tImag;
          this.real[evenIdx] = this.real[evenIdx]! + tReal;
          this.imag[evenIdx] = this.imag[evenIdx]! + tImag;
          const nextReal = curReal * wReal - curImag * wImag;
          curImag = curReal * wImag + curImag * wReal;
          curReal = nextReal;
        }
      }
    }

    const halfN = N >> 1;
    const scale = 2 / N;
    for (let k = 0; k < halfN; k++) {
      this.magnitudes[k] = Math.hypot(this.real[k]!, this.imag[k]!) * scale;
    }

    const freqRes = this.sampleRate / N;
    const powers: BandPowers = { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 };
    for (const band of FREQUENCY_BANDS) {
      const startBin = Math.max(1, Math.floor(band.low / freqRes));
      const endBin = Math.min(halfN - 1, Math.ceil(band.high / freqRes));
      let sumSq = 0;
      let count = 0;
      for (let bin = startBin; bin <= endBin; bin++) {
        const mag = this.magnitudes[bin]!;
        sumSq += mag * mag;
        count++;
      }
      powers[band.id] = count > 0 ? sumSq / count : 0;
    }
    return powers;
  }

  /**
   * Compute full PSD magnitudes (µV²/bin) and band powers for a windowed signal.
   */
  computeSpectrum(signal: Float64Array, outPsd?: Float64Array): {
    powers: BandPowers;
    psd: Float64Array;
    freqRes: number;
    dominantFreq: number;
  } {
    const powers = this.computeBandPowers(signal);
    const halfN = this.size >> 1;
    const psd = outPsd ?? new Float64Array(halfN);
    let maxVal = 0;
    let maxBin = 1;
    for (let k = 0; k < halfN; k++) {
      const mag = this.magnitudes[k]!;
      const p = mag * mag;
      psd[k] = p;
      if (k >= 1 && p > maxVal) {
        maxVal = p;
        maxBin = k;
      }
    }
    const freqRes = this.sampleRate / this.size;
    return {
      powers,
      psd,
      freqRes,
      dominantFreq: maxBin * freqRes,
    };
  }
}

// ---------------------------------------------------------------------------
// Multi-channel Signal Processor
// ---------------------------------------------------------------------------

export type ChannelQuality = 'good' | 'noisy' | 'flat' | 'railed';

export interface SignalProcessorOptions {
  numChannels: number;
  sampleRate: number;
  filterEnabled?: boolean;
  hampelEnabled?: boolean;
  lowcut?: number;
  highcut?: number;
  notchHz?: number | null;
  fftSize?: number;
  waveformSeconds?: number;
}

export interface ChannelAnalysis {
  metricValues: number[];
  rmsValues: number[];
  bandPowers: BandPowers[];
  dominantFreqs: number[];
  quality: ChannelQuality[];
  meanPsd: Float64Array;
  freqRes: number;
}

export class EegSignalProcessor {
  readonly numChannels: number;
  readonly sampleRate: number;
  readonly fftSize: number;
  private hampelEnabled: boolean;
  private hampel: HampelFilter;
  private bandpass: BiquadCascade | null = null;
  private notch: BiquadCascade | null = null;
  private readonly rings: RingBuffer[];
  private readonly waveRings: RingBuffer[];
  private readonly fft: FFTEngine;
  private readonly scratch: Float64Array;
  private readonly psdScratch: Float64Array;
  private readonly meanPsd: Float64Array;

  constructor(options: SignalProcessorOptions) {
    this.numChannels = options.numChannels;
    this.sampleRate = options.sampleRate;
    this.fftSize = options.fftSize ?? 256;
    const waveSamples = Math.max(this.fftSize, Math.round((options.waveformSeconds ?? 4) * options.sampleRate));

    this.hampelEnabled = options.hampelEnabled ?? true;
    this.hampel = new HampelFilter(options.numChannels);
    this.rings = Array.from({ length: options.numChannels }, () => new RingBuffer(this.fftSize));
    this.waveRings = Array.from({ length: options.numChannels }, () => new RingBuffer(waveSamples));
    this.fft = new FFTEngine(this.fftSize, options.sampleRate);
    this.scratch = new Float64Array(this.fftSize);
    this.psdScratch = new Float64Array(this.fftSize >> 1);
    this.meanPsd = new Float64Array(this.fftSize >> 1);

    this.configureFilters({
      filterEnabled: options.filterEnabled ?? true,
      hampelEnabled: this.hampelEnabled,
      lowcut: options.lowcut ?? 1.0,
      highcut: options.highcut ?? 40.0,
      notchHz: options.notchHz === undefined ? 60.0 : options.notchHz,
    });
  }

  configureFilters(cfg: {
    filterEnabled: boolean;
    hampelEnabled: boolean;
    lowcut: number;
    highcut: number;
    notchHz: number | null;
  }): void {
    this.hampelEnabled = cfg.hampelEnabled;
    const nyquist = this.sampleRate / 2;
    const lowcut = Math.max(0.5, cfg.lowcut);
    const highcut = Math.min(nyquist - 1, cfg.highcut);

    this.bandpass =
      cfg.filterEnabled && lowcut < highcut
        ? new BiquadCascade(this.numChannels, designBandpass(4, lowcut, highcut, this.sampleRate))
        : null;
    this.notch =
      cfg.filterEnabled && cfg.notchHz && cfg.notchHz < nyquist
        ? new BiquadCascade(this.numChannels, [designNotch(cfg.notchHz, 30, this.sampleRate)])
        : null;
  }

  pushSample(channels: readonly number[]): number[] {
    const n = Math.min(channels.length, this.numChannels);
    const filtered = new Array<number>(this.numChannels);
    for (let ch = 0; ch < n; ch++) {
      let v = channels[ch]!;
      if (!Number.isFinite(v)) v = 0;
      if (this.hampelEnabled) v = this.hampel.processSample(ch, v);
      if (this.bandpass) v = this.bandpass.processSample(ch, v);
      if (this.notch) v = this.notch.processSample(ch, v);
      this.rings[ch]!.push(v);
      this.waveRings[ch]!.push(v);
      filtered[ch] = v;
    }
    for (let ch = n; ch < this.numChannels; ch++) filtered[ch] = 0;
    return filtered;
  }

  ready(): boolean {
    return this.rings[0]?.isFull() ?? false;
  }

  getWaveform(ch: number, out?: Float64Array): Float64Array {
    const ring = this.waveRings[ch];
    if (!ring) return out ?? new Float64Array(0);
    return ring.toArray(out);
  }

  get waveformCapacity(): number {
    return this.waveRings[0]?.size ?? 0;
  }

  computeMetrics(metric: MetricId): number[] {
    return this.analyze(metric).metricValues;
  }

  analyze(metric: MetricId, enabledMask?: readonly boolean[]): ChannelAnalysis {
    const metricValues = new Array<number>(this.numChannels);
    const rmsValues = new Array<number>(this.numChannels);
    const bandPowers = new Array<BandPowers>(this.numChannels);
    const dominantFreqs = new Array<number>(this.numChannels);
    const quality = new Array<ChannelQuality>(this.numChannels);
    this.meanPsd.fill(0);

    let activeCount = 0;
    let freqRes = this.sampleRate / this.fftSize;

    for (let ch = 0; ch < this.numChannels; ch++) {
      const ring = this.rings[ch]!;
      if (ring.count === 0) {
        metricValues[ch] = 0;
        rmsValues[ch] = 0;
        bandPowers[ch] = { delta: 0, theta: 0, alpha: 0, beta: 0, gamma: 0 };
        dominantFreqs[ch] = 0;
        quality[ch] = 'flat';
        continue;
      }

      ring.toArray(this.scratch);
      let sumSq = 0;
      let maxAbs = 0;
      const count = ring.count;
      for (let i = 0; i < count; i++) {
        const v = this.scratch[i]!;
        sumSq += v * v;
        const av = Math.abs(v);
        if (av > maxAbs) maxAbs = av;
      }
      const rms = Math.sqrt(sumSq / count);
      rmsValues[ch] = rms;

      // Zero-pad tail if ring isn't full yet so FFT behaves cleanly.
      for (let i = count; i < this.fftSize; i++) this.scratch[i] = 0;

      const spec = this.fft.computeSpectrum(this.scratch, this.psdScratch);
      bandPowers[ch] = spec.powers;
      dominantFreqs[ch] = spec.dominantFreq;
      freqRes = spec.freqRes;

      if (rms < 0.25) quality[ch] = 'flat';
      else if (maxAbs > 450 || rms > 160) quality[ch] = 'railed';
      else if (rms > 75) quality[ch] = 'noisy';
      else quality[ch] = 'good';

      if (!enabledMask || enabledMask[ch] !== false) {
        activeCount++;
        for (let k = 0; k < this.meanPsd.length; k++) {
          this.meanPsd[k] += this.psdScratch[k]!;
        }
      }

      if (metric === 'rms') {
        metricValues[ch] = rms;
      } else if (metric === 'focus_ratio') {
        metricValues[ch] = spec.powers.beta / Math.max(0.05, spec.powers.alpha + spec.powers.theta);
      } else {
        metricValues[ch] = spec.powers[metric];
      }
    }

    if (activeCount > 0) {
      for (let k = 0; k < this.meanPsd.length; k++) {
        this.meanPsd[k] /= activeCount;
      }
    }

    return {
      metricValues,
      rmsValues,
      bandPowers,
      dominantFreqs,
      quality,
      meanPsd: this.meanPsd,
      freqRes,
    };
  }
}
