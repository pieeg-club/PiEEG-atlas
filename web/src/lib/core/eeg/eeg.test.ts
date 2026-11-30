import { describe, expect, it } from 'vitest';
import { EegSignalProcessor, FFTEngine } from './dsp.ts';
import {
  buildOctopusSites,
  defaultMontage,
  defaultOctopusPatch,
  interpolateFieldAt,
  nearestNamedSite,
  projectSiteToBrain,
} from './montage.ts';
import {
  decodeSerialFrame,
  detectSerialFrameSize,
  parseIronBciSamples,
  parseOctopusSamples,
} from '../../eeg/transports.ts';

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

  it('preserves passband amplitude through Butterworth bandpass + notch', () => {
    const fs = 250;
    const proc = new EegSignalProcessor({ numChannels: 2, sampleRate: fs });
    for (let i = 0; i < 400; i++) {
      const ch0 = 20 * Math.sin((2 * Math.PI * 10 * i) / fs);
      const ch1 = 20 * Math.sin((2 * Math.PI * 20 * i) / fs);
      proc.pushSample([ch0, ch1]);
    }
    expect(proc.ready()).toBe(true);
    const analysis = proc.analyze('alpha');
    expect(analysis.rmsValues[0]!).toBeGreaterThan(10);
    expect(analysis.rmsValues[0]!).toBeLessThan(20);
    expect(analysis.metricValues[0]!).toBeGreaterThan(analysis.metricValues[1]! * 3);
    expect(analysis.dominantFreqs[0]!).toBeCloseTo(10, 0);
    expect(analysis.quality[0]).toBe('good');

    const beta = proc.computeMetrics('beta');
    expect(beta[1]!).toBeGreaterThan(beta[0]! * 3);
  });
});

describe('EEG Montage & Spatial Interpolation', () => {
  it('builds scalp, octopus-16, xr, and xr16 montages', () => {
    expect(defaultMontage(8, 'scalp')).toHaveLength(8);
    expect(defaultMontage(16, 'scalp')).toHaveLength(16);
    expect(defaultMontage(32, 'scalp')).toHaveLength(32);
    expect(defaultMontage(8, 'scalp')[0]!.key).toBe('Fp1');

    const oct = defaultMontage(16, 'octopus');
    expect(oct).toHaveLength(16);
    expect(oct[0]!.key).toBe('OCT-1-0');
    expect(oct[0]!.pad?.adc).toBe(1);

    const xr = defaultMontage(8, 'xr');
    expect(xr.map((s) => s.key)).toEqual([
      'XR-TL2',
      'XR-TL1',
      'XR-FL2',
      'XR-FL1',
      'XR-FR1',
      'XR-FR2',
      'XR-TR1',
      'XR-TR2',
    ]);

    const xr16 = defaultMontage(16, 'xr16');
    expect(xr16[8]!.key).toBe('XR-B1');
  });

  it('rotates and spreads Octopus-16 honeycomb pads around any cortex anchor', () => {
    const patch = { ...defaultOctopusPatch(), rotationDeg: 90, radiusDeg: 18 };
    const sites = buildOctopusSites(16, patch);
    expect(sites).toHaveLength(16);
    for (const s of sites) {
      const len = Math.hypot(s.dir[0], s.dir[1], s.dir[2]);
      expect(len).toBeCloseTo(1, 5);
    }
    const nearest = nearestNamedSite(patch.centerDir);
    expect(nearest.key).toBe('POz');
  });

  it('projects electrode directions onto brain RAS bounds and interpolates', () => {
    const m = defaultMontage(8, 'scalp');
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

describe('EEG Hardware Packet Parsers', () => {
  it('decodes 51-byte Octopus-16 ADS131M08 BLE packets', () => {
    const pkt = new Uint8Array(51);
    pkt[0] = 0xa0;
    pkt[50] = 0xc0;
    // ch0 = +1000 counts
    pkt[2] = 0x00;
    pkt[3] = 0x03;
    pkt[4] = 0xe8;
    const samples = parseOctopusSamples(pkt);
    expect(samples).toHaveLength(1);
    expect(samples[0]!).toHaveLength(16);
    expect(samples[0]![0]!).toBeCloseTo(35.76, 1);
  });

  it('decodes IronBCI-8 ADS1299 BLE packets', () => {
    const buf = new Uint8Array(24);
    buf[2] = 0x10;
    const samples = parseIronBciSamples(buf, 8);
    expect(samples).toHaveLength(1);
    expect(samples[0]![0]!).toBeGreaterThan(0);
  });

  it('auto-detects IronBCI-32 serial frame size with trailer', () => {
    const frameLen = 107;
    const stream: number[] = [];
    for (let f = 0; f < 4; f++) {
      const frame = new Array<number>(frameLen).fill(0);
      frame[0] = 0xa0;
      frame[1] = f;
      frame[frameLen - 1] = 0xc0;
      stream.push(...frame);
    }
    expect(detectSerialFrameSize(stream)).toBe(frameLen);
    const decoded = decodeSerialFrame(stream.slice(0, frameLen));
    expect(decoded).toHaveLength(32);
  });
});
