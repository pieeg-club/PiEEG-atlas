/**
 * Browser-native simulated EEG source (no hardware, no server).
 *
 * Generates multi-channel EEG in microvolts with selectable brain-state
 * presets and spatial weighting driven by each channel's 3D RAS direction,
 * so moving an Octopus-16 patch or reassigning 10-20 sites changes the
 * live spatial topography on the cortex.
 */

import type { Vec3 } from '../../types/index.ts';

export type MockPreset = 'balanced' | 'alpha' | 'focus' | 'drowsy';

export interface MockSourceOptions {
  numChannels: number;
  sampleRate?: number;
  preset?: MockPreset;
  siteKeys?: readonly string[];
  siteDirs?: readonly Vec3[];
}

export interface MockEegSource {
  readonly channels: number;
  readonly sampleRate: number;
  setPreset(preset: MockPreset): void;
  setSites(siteKeys: readonly string[], siteDirs: readonly Vec3[]): void;
  start(onSample: (channels: number[], t: number) => void): void;
  stop(): void;
}

const PRESET_AMPS: Record<MockPreset, readonly [number, number, number, number, number]> = {
  // [delta(2Hz), theta(6Hz), alpha(10Hz), beta(20Hz), gamma(40Hz)]
  balanced: [10, 8, 16, 8, 2.5],
  alpha: [8, 6, 32, 5, 2.0],
  focus: [6, 5, 8, 22, 6.0],
  drowsy: [22, 20, 9, 4, 1.5],
};

const BAND_FREQS = [2, 6, 10, 20, 40] as const;
const TICK_MS = 25;

export function createMockEegSource(options: MockSourceOptions): MockEegSource {
  const numChannels = options.numChannels;
  const sampleRate = options.sampleRate ?? 250;
  let preset: MockPreset = options.preset ?? 'balanced';

  const params = Array.from({ length: numChannels }, (_, ch) => ({
    phase: BAND_FREQS.map(() => Math.random() * Math.PI * 2),
    detune: BAND_FREQS.map(() => 0.94 + Math.random() * 0.12),
    gain: 0.85 + Math.random() * 0.3,
    driftPhase: Math.random() * Math.PI * 2,
    posteriorWeight: 1,
    frontalWeight: 1,
    centralWeight: 1,
    isFrontal: false,
  }));

  function updateSpatialWeights(siteKeys?: readonly string[], siteDirs?: readonly Vec3[]): void {
    for (let ch = 0; ch < numChannels; ch++) {
      const dir = siteDirs?.[ch];
      const key = siteKeys?.[ch] ?? '';
      const p = params[ch]!;
      if (dir) {
        // RAS: +Y anterior, -Y posterior, +Z superior
        const ant = dir[1];
        const sup = dir[2];
        p.posteriorWeight = 0.55 + 1.05 * Math.max(0, -ant);
        p.frontalWeight = 0.55 + 1.05 * Math.max(0, ant);
        p.centralWeight = 0.7 + 0.7 * Math.max(0, sup);
        p.isFrontal = ant > 0.35;
      } else {
        const posterior = /^(P|PO|O|XR-B)/.test(key) || ch >= Math.floor(numChannels * 0.6);
        const frontal = /^(Fp|AF|F[^C]|XR-F)/.test(key) || ch < Math.max(2, Math.round(numChannels / 8));
        p.posteriorWeight = posterior ? 1.45 : 0.75;
        p.frontalWeight = frontal ? 1.45 : 0.75;
        p.centralWeight = 1.0;
        p.isFrontal = frontal;
      }
    }
  }

  updateSpatialWeights(options.siteKeys, options.siteDirs);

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
    const blinkUv = blinkRemaining > 0 ? Math.sin(blinkFrac * Math.PI) * 95 : 0;
    if (blinkRemaining > 0) blinkRemaining--;

    for (let ch = 0; ch < numChannels; ch++) {
      const p = params[ch]!;
      let v = 0;
      for (let b = 0; b < BAND_FREQS.length; b++) {
        let amp = amps[b]!;
        if (b === 2 && preset === 'alpha') amp *= p.posteriorWeight;
        if (b === 3 && preset === 'focus') amp *= p.frontalWeight;
        if ((b === 0 || b === 1) && preset === 'drowsy') amp *= p.centralWeight;
        const freq = BAND_FREQS[b]! * p.detune[b]!;
        v += amp * Math.sin(2 * Math.PI * freq * tSec + p.phase[b]!);
      }

      const white = (Math.random() - 0.5) * 12;
      noiseState[ch] = 0.85 * noiseState[ch]! + 0.15 * white;
      v += noiseState[ch]!;
      v += 14 * Math.sin(2 * Math.PI * 0.12 * tSec + p.driftPhase);
      if (p.isFrontal) v += blinkUv;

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
    setSites(siteKeys: readonly string[], siteDirs: readonly Vec3[]) {
      updateSpatialWeights(siteKeys, siteDirs);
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
