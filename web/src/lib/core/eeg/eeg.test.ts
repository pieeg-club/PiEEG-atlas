import { describe, expect, it } from 'vitest';
import { EegSignalProcessor, FFTEngine } from './dsp.ts';
import {
  defaultMontage,
  interpolateFieldAt,
  projectSiteToBrain,
} from './montage.ts';

describe('EEG DSP', () => {
  it('detects a 10 Hz alpha sine wave in the alpha band', () => {
    const fs = 250;
    const fft = new FFTEngine(256, fs);
    const signal = new Float64Array(256);
    for (let i = 0; i < 256; i++) {
      signal[i] = 25 * Math.sin((2 * Math.PI * 10 * i) / fs);
    }
    const powers = fft.computeBandPowers(signal);
    expect(powers.alpha).toBeGreaterThan(powers.delta * 10);
    expect(powers.alpha).toBeGreaterThan(powers.beta * 10);
  });

  it('filters and computes per-channel metrics through EegSignalProcessor', () => {
    const fs = 250;
    const proc = new EegSignalProcessor({ numChannels: 2, sampleRate: fs });
    for (let i = 0; i < 300; i++) {
      const ch0 = 20 * Math.sin((2 * Math.PI * 10 * i) / fs);
      const ch1 = 20 * Math.sin((2 * Math.PI * 20 * i) / fs);
      proc.pushSample([ch0, ch1]);
    }
    expect(proc.ready()).toBe(true);
    const alpha = proc.computeMetrics('alpha');
    const beta = proc.computeMetrics('beta');
    expect(alpha[0]!).toBeGreaterThan(alpha[1]! * 3);
    expect(beta[1]!).toBeGreaterThan(beta[0]! * 3);
  });
});

describe('EEG Montage & Spatial Interpolation', () => {
  it('builds default 8, 16, and 32 channel montages', () => {
    expect(defaultMontage(8)).toHaveLength(8);
    expect(defaultMontage(16)).toHaveLength(16);
    expect(defaultMontage(32)).toHaveLength(32);
    expect(defaultMontage(8)[0]!.key).toBe('Fp1');
  });

  it('projects electrode directions onto brain RAS bounds and interpolates', () => {
    const m = defaultMontage(8);
    const positions = m.map((s) => projectSiteToBrain(s.dir, [0, 0, 0], [70, 88, 68], 4));
    const values = [100, 0, 0, 0, 0, 0, 0, 0];
    const nearFp1 = positions[0]!;
    const [valNear, wNear] = interpolateFieldAt(
      nearFp1[0],
      nearFp1[1],
      nearFp1[2],
      positions,
      values,
    );
    const nearO2 = positions[7]!;
    const [valFar] = interpolateFieldAt(nearO2[0], nearO2[1], nearO2[2], positions, values);
    expect(wNear).toBeCloseTo(1, 3);
    expect(valNear).toBeGreaterThan(valFar * 5);
  });
});
