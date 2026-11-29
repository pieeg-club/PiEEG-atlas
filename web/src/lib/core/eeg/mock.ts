/**
 * Browser-native simulated EEG source (no hardware, no server).
 *
 * Generates multi-channel EEG in microvolts with selectable brain-state
 * presets so the 3D cortical heatmap and spectral pipeline can be exercised
 * immediately in any browser.
 */

export type MockPreset = 'balanced' | 'alpha' | 'focus' | 'drowsy';

export interface MockSourceOptions {
  numChannels: number;
  sampleRate?: number;
  preset?: MockPreset;
  siteKeys?: readonly string[];
}

export interface MockEegSource {
  readonly channels: number;
  readonly sampleRate: number;
  setPreset(preset: MockPreset): void;
  start(onSample: (channels: number[], t: number) => void): void;
  stop(): void;
}

const PRESET_AMPS: Record<MockPreset, readonly [number, number, number, number, number]> = {
  // [delta(2Hz), theta(6Hz), alpha(10Hz), beta(20Hz), gamma(40Hz)]
  balanced: [10, 8, 16, 7, 2.5],
  alpha: [8, 6, 30, 5, 2.0],
  focus: [6, 5, 8, 20, 6.0],
  drowsy: [22, 20, 9, 4, 1.5],
};

const BAND_FREQS = [2, 6, 10, 20, 40] as const;
const TICK_MS = 25;

export function createMockEegSource(options: MockSourceOptions): MockEegSource {
  const numChannels = options.numChannels;
  const sampleRate = options.sampleRate ?? 250;
  let preset: MockPreset = options.preset ?? 'balanced';

  const params = Array.from({ length: numChannels }, (_, ch) => {
    const key = options.siteKeys?.[ch] ?? '';
    const posterior = /^(P|PO|O)/.test(key) || ch >= Math.floor(numChannels * 0.6);
    const frontal = /^(Fp|AF|F[^C])/.test(key) || ch < Math.max(2, Math.round(numChannels / 8));
    return {
      phase: BAND_FREQS.map(() => Math.random() * Math.PI * 2),
      detune: BAND_FREQS.map(() => 0.92 + Math.random() * 0.16),
      gain: 0.75 + Math.random() * 0.5,
      driftPhase: Math.random() * Math.PI * 2,
      posterior,
      frontal,
    };
  });

  const noiseState = new Float64Array(numChannels);
  let timer: ReturnType<typeof setInterval> | null = null;
  let startPerf = 0;
  let sampleIdx = 0;
  let blinkRemaining = 0;
  let nextBlinkAt = sampleRate * (2 + Math.random() * 4);

  function generateSample(sampleN: number): number[] {
    const tSec = sampleN / sampleRate;
    const amps = PRESET_AMPS[preset];
    const out = new Array<number>(numChannels);

    if (sampleN >= nextBlinkAt && blinkRemaining <= 0) {
      blinkRemaining = Math.round(sampleRate * 0.25);
      nextBlinkAt = sampleN + sampleRate * (3 + Math.random() * 5);
    }
    const blinkFrac = blinkRemaining > 0 ? blinkRemaining / (sampleRate * 0.25) : 0;
    const blinkUv = blinkRemaining > 0 ? Math.sin(blinkFrac * Math.PI) * 110 : 0;
    if (blinkRemaining > 0) blinkRemaining--;

    for (let ch = 0; ch < numChannels; ch++) {
      const p = params[ch]!;
      let v = 0;
      for (let b = 0; b < BAND_FREQS.length; b++) {
        let amp = amps[b]!;
        if (b === 2 && preset === 'alpha' && p.posterior) amp *= 1.35;
        if (b === 3 && preset === 'focus' && p.frontal) amp *= 1.35;
        const freq = BAND_FREQS[b]! * p.detune[b]!;
        v += amp * Math.sin(2 * Math.PI * freq * tSec + p.phase[b]!);
      }

      const white = (Math.random() - 0.5) * 14;
      noiseState[ch] = 0.85 * noiseState[ch]! + 0.15 * white;
      v += noiseState[ch]!;
      v += 18 * Math.sin(2 * Math.PI * 0.12 * tSec + p.driftPhase);
      if (p.frontal) v += blinkUv;

      out[ch] = v * p.gain;
    }
    return out;
  }

  return {
    channels: numChannels,
    sampleRate,
    setPreset(next: MockPreset) {
      preset = next;
    },
    start(onSample) {
      if (timer !== null) return;
      startPerf = performance.now();
      sampleIdx = 0;
      timer = setInterval(() => {
        const elapsedMs = performance.now() - startPerf;
        const targetSample = Math.floor((elapsedMs * sampleRate) / 1000);
        const cap = Math.min(targetSample - sampleIdx, Math.ceil(sampleRate * 0.1));
        for (let i = 0; i < cap; i++) {
          const sample = generateSample(sampleIdx++);
          onSample(sample, Date.now() / 1000);
        }
      }, TICK_MS);
    },
    stop() {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}
