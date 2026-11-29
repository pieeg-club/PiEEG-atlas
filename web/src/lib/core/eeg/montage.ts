/**
 * 10-20 / 10-10 electrode montage dictionary and 3D cortical projection.
 *
 * Directions are defined on a head-centered unit sphere in FreeSurfer RAS
 * orientation:
 *   +X = Right
 *   +Y = Anterior (nose)
 *   +Z = Superior (vertex / Cz)
 */

import type { Vec3 } from '../../types/index.ts';

export interface ElectrodeSite {
  readonly key: string;
  readonly label: string;
  /** Unit direction in FreeSurfer RAS (+X right, +Y anterior, +Z superior). */
  readonly dir: Vec3;
}

const DEG = Math.PI / 180;

/**
 * Build a unit direction in RAS from azimuth/elevation angles.
 * @param az azimuth in degrees: 0 = front (+Y), +90 = right (+X), 180 = back (-Y)
 * @param elev elevation in degrees: 0 = ear level, +90 = vertex (+Z)
 */
function sphRas(az: number, elev: number): Vec3 {
  const e = elev * DEG;
  const a = az * DEG;
  const r = Math.cos(e);
  const z = Math.sin(e);
  const y = r * Math.cos(a);
  const x = r * Math.sin(a);
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

export const POS_10_20_RAS: Readonly<Record<string, Vec3>> = {
  // Midline
  Fpz: sphRas(0, 27),
  AFz: sphRas(0, 40),
  Fz: sphRas(0, 55),
  FCz: sphRas(0, 73),
  Cz: sphRas(0, 90),
  CPz: sphRas(180, 73),
  Pz: sphRas(180, 55),
  POz: sphRas(180, 40),
  Oz: sphRas(180, 25),

  // Frontopolar / anterior-frontal
  Fp1: sphRas(-18, 27),
  Fp2: sphRas(18, 27),
  AF3: sphRas(-32, 42),
  AF4: sphRas(32, 42),
  AF7: sphRas(-52, 30),
  AF8: sphRas(52, 30),

  // Frontal
  F1: sphRas(-22, 55),
  F2: sphRas(22, 55),
  F3: sphRas(-40, 52),
  F4: sphRas(40, 52),
  F5: sphRas(-56, 42),
  F6: sphRas(56, 42),
  F7: sphRas(-72, 32),
  F8: sphRas(72, 32),

  // Fronto-central / fronto-temporal
  FC1: sphRas(-30, 70),
  FC2: sphRas(30, 70),
  FC3: sphRas(-46, 60),
  FC4: sphRas(46, 60),
  FC5: sphRas(-65, 45),
  FC6: sphRas(65, 45),
  FT7: sphRas(-84, 22),
  FT8: sphRas(84, 22),

  // Central / temporal
  C1: sphRas(-45, 76),
  C2: sphRas(45, 76),
  C3: sphRas(-90, 52),
  C4: sphRas(90, 52),
  C5: sphRas(-90, 35),
  C6: sphRas(90, 35),
  T7: sphRas(-90, 18),
  T8: sphRas(90, 18),
  T3: sphRas(-90, 18),
  T4: sphRas(90, 18),

  // Centro-parietal
  CP1: sphRas(-150, 70),
  CP2: sphRas(150, 70),
  CP3: sphRas(-134, 60),
  CP4: sphRas(134, 60),
  CP5: sphRas(-115, 45),
  CP6: sphRas(115, 45),
  TP7: sphRas(-96, 22),
  TP8: sphRas(96, 22),

  // Parietal
  P1: sphRas(-158, 55),
  P2: sphRas(158, 55),
  P3: sphRas(-140, 52),
  P4: sphRas(140, 52),
  P5: sphRas(-124, 42),
  P6: sphRas(124, 42),
  P7: sphRas(-108, 32),
  P8: sphRas(108, 32),
  T5: sphRas(-108, 32),
  T6: sphRas(108, 32),

  // Parieto-occipital / occipital
  PO3: sphRas(-148, 42),
  PO4: sphRas(148, 42),
  PO7: sphRas(-128, 30),
  PO8: sphRas(128, 30),
  O1: sphRas(-162, 25),
  O2: sphRas(162, 25),
};

export const ALL_SITE_KEYS = Object.keys(POS_10_20_RAS);

const DEFAULT_8CH = ['Fp1', 'Fp2', 'C3', 'C4', 'P3', 'P4', 'O1', 'O2'] as const;
const DEFAULT_16CH = [
  'Fp1', 'Fp2', 'F3', 'F4', 'C3', 'C4', 'P3', 'P4',
  'O1', 'O2', 'F7', 'F8', 'T7', 'T8', 'P7', 'P8',
] as const;
const DEFAULT_32CH = [
  'Fp1', 'Fp2', 'AF3', 'AF4', 'F7', 'F3', 'Fz', 'F4',
  'F8', 'FC5', 'FC1', 'FC2', 'FC6', 'T7', 'C3', 'Cz',
  'C4', 'T8', 'CP5', 'CP1', 'CP2', 'CP6', 'P7', 'P3',
  'Pz', 'P4', 'P8', 'PO3', 'PO4', 'O1', 'Oz', 'O2',
] as const;

export function defaultMontage(numChannels: number): ElectrodeSite[] {
  const keys =
    numChannels <= 8
      ? DEFAULT_8CH.slice(0, numChannels)
      : numChannels <= 16
        ? DEFAULT_16CH.slice(0, numChannels)
        : DEFAULT_32CH.slice(0, numChannels);

  const out: ElectrodeSite[] = [];
  for (let i = 0; i < numChannels; i++) {
    const key = keys[i] ?? ALL_SITE_KEYS[i % ALL_SITE_KEYS.length]!;
    out.push({
      key,
      label: key,
      dir: POS_10_20_RAS[key] ?? [0, 0, 1],
    });
  }
  return out;
}

export function siteForKey(key: string): ElectrodeSite {
  return {
    key,
    label: key,
    dir: POS_10_20_RAS[key] ?? [0, 0, 1],
  };
}

/**
 * Project a unit RAS direction onto an ellipsoid fitting the brain bounds
 * (in RAS mm) so electrodes sit right on the cortical envelope regardless
 * of whether CDMD or MNI152 is active.
 */
export function projectSiteToBrain(
  dir: Vec3,
  centerRas: Vec3,
  radiiRas: Vec3,
  outsetMm = 4,
): Vec3 {
  return [
    centerRas[0] + dir[0] * (radiiRas[0] + outsetMm),
    centerRas[1] + dir[1] * (radiiRas[1] + outsetMm),
    centerRas[2] + dir[2] * (radiiRas[2] + outsetMm),
  ];
}

/**
 * Evaluate a Gaussian-weighted inverse-distance field at a 3D RAS point
 * given electrode RAS positions and their scalar values.
 * Returns `[value, weight]` where `weight` is in [0, 1].
 */
export function interpolateFieldAt(
  x: number,
  y: number,
  z: number,
  positions: readonly Vec3[],
  values: readonly number[],
  sigmaMm = 38,
): [number, number] {
  const twoSigmaSq = 2 * sigmaMm * sigmaMm;
  let weightedSum = 0;
  let totalWeight = 0;
  let maxWeight = 0;

  for (let i = 0; i < positions.length; i++) {
    const p = positions[i]!;
    const dx = x - p[0];
    const dy = y - p[1];
    const dz = z - p[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    const w = Math.exp(-d2 / twoSigmaSq);
    if (w < 1e-4) continue;
    weightedSum += w * (values[i] ?? 0);
    totalWeight += w;
    if (w > maxWeight) maxWeight = w;
  }

  if (totalWeight <= 1e-6) return [0, 0];
  return [weightedSum / totalWeight, Math.min(1, maxWeight)];
}
