/**
 * Electrode montage families, Octopus-16 honeycomb patch geometry, PiEEG XR
 * face/occipital clusters, 10-20 / 10-10 scalp dictionary, and 3D cortical
 * placement persistence.
 *
 * Directions are unit vectors on a head-centered sphere in FreeSurfer RAS:
 *   +X = Right
 *   +Y = Anterior (nose)
 *   +Z = Superior (vertex / Cz)
 */

import type { Vec3 } from '../../types/index.ts';

export type MontageKind = 'scalp' | 'octopus' | 'xr' | 'xr16';

export interface ElectrodeSite {
  readonly key: string;
  readonly label: string;
  /** Unit direction in FreeSurfer RAS (+X right, +Y anterior, +Z superior). */
  readonly dir: Vec3;
  /** Whether this channel is enabled in heatmap interpolation and scaling. */
  readonly enabled: boolean;
  /** Optional physical pin metadata for Octopus-16 honeycomb pads. */
  readonly pad?: {
    readonly adc: 1 | 2;
    readonly pin: number;
    readonly x: number;
    readonly y: number;
  };
}

const DEG = Math.PI / 180;

export function normalizeVec3(x: number, y: number, z: number): Vec3 {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

/**
 * Build a unit direction in RAS from azimuth/elevation angles.
 * @param az azimuth in degrees: 0 = front (+Y), +90 = right (+X), 180 = back (-Y)
 * @param elev elevation in degrees: 0 = ear level, +90 = vertex (+Z), negative = inferior/face
 */
export function sphRas(az: number, elev: number): Vec3 {
  const e = elev * DEG;
  const a = az * DEG;
  const r = Math.cos(e);
  const z = Math.sin(e);
  const y = r * Math.cos(a);
  const x = r * Math.sin(a);
  return normalizeVec3(x, y, z);
}

// ---------------------------------------------------------------------------
// 1. International 10-20 / 10-10 Scalp Dictionary
// ---------------------------------------------------------------------------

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
  Iz: sphRas(180, 10),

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
  FT9: sphRas(-96, 6),
  FT10: sphRas(96, 6),

  // Central / temporal
  C1: sphRas(-90, 67),
  C2: sphRas(90, 67),
  C3: sphRas(-90, 46),
  C4: sphRas(90, 46),
  C5: sphRas(-90, 26),
  C6: sphRas(90, 26),
  T7: sphRas(-90, 10),
  T8: sphRas(90, 10),
  T3: sphRas(-90, 10),
  T4: sphRas(90, 10),

  // Centro-parietal
  CP1: sphRas(-150, 70),
  CP2: sphRas(150, 70),
  CP3: sphRas(-130, 58),
  CP4: sphRas(130, 58),
  CP5: sphRas(-110, 40),
  CP6: sphRas(110, 40),
  TP7: sphRas(-96, 22),
  TP8: sphRas(96, 22),
  TP9: sphRas(-102, 6),
  TP10: sphRas(102, 6),

  // Parietal
  P1: sphRas(-158, 55),
  P2: sphRas(158, 55),
  P3: sphRas(-140, 50),
  P4: sphRas(140, 50),
  P5: sphRas(-124, 40),
  P6: sphRas(124, 40),
  P7: sphRas(-114, 28),
  P8: sphRas(114, 28),
  T5: sphRas(-114, 28),
  T6: sphRas(114, 28),

  // Parieto-occipital / occipital
  PO3: sphRas(-154, 40),
  PO4: sphRas(154, 40),
  PO7: sphRas(-144, 30),
  PO8: sphRas(144, 30),
  O1: sphRas(-164, 25),
  O2: sphRas(164, 25),
};

export const ALL_SITE_KEYS = Object.keys(POS_10_20_RAS);

const SCALP_ORDER = [
  // PiEEG-8 default
  'Fp1', 'Fp2', 'C3', 'C4', 'P7', 'P8', 'O1', 'O2',
  // PiEEG-16 extension
  'F3', 'F4', 'F7', 'F8', 'P3', 'P4', 'Fz', 'Cz',
  // IronBCI-32 extension
  'Pz', 'T7', 'T8', 'FC1', 'FC2', 'CP1', 'CP2', 'PO3',
  'PO4', 'FC5', 'FC6', 'CP5', 'CP6', 'AF3', 'AF4', 'Oz',
] as const;

// ---------------------------------------------------------------------------
// 2. PiEEG XR-8 & XR-16 Face + Occipital Montages
// ---------------------------------------------------------------------------
// Mask layout (Ch1-Ch8 -> IronBCI-16 E1-E8; Ref & Bias sit at centre forehead):
//   Ch1, Ch2: Left temple (lower, upper)
//   Ch3, Ch4: Left forehead (outer, inner)
//   Ch5, Ch6: Right forehead (inner, outer)
//   Ch7, Ch8: Right temple (upper, lower)

export const XR_POS_RAS: Readonly<Record<string, Vec3>> = {
  'XR-TL2': sphRas(-56, 8),
  'XR-TL1': sphRas(-54, 19),
  'XR-FL2': sphRas(-35, 30),
  'XR-FL1': sphRas(-18, 32),
  'XR-FR1': sphRas(18, 32),
  'XR-FR2': sphRas(35, 30),
  'XR-TR1': sphRas(54, 19),
  'XR-TR2': sphRas(56, 8),
};

export const XR_LABELS: Readonly<Record<string, string>> = {
  'XR-TL2': 'T·L2',
  'XR-TL1': 'T·L1',
  'XR-FL2': 'F·L2',
  'XR-FL1': 'F·L1',
  'XR-FR1': 'F·R1',
  'XR-FR2': 'F·R2',
  'XR-TR1': 'T·R1',
  'XR-TR2': 'T·R2',
};

export const XR16_BACK_POS_RAS: Readonly<Record<string, Vec3>> = {
  'XR-B1': sphRas(158, 40),
  'XR-B2': sphRas(172, 40),
  'XR-B3': sphRas(188, 40),
  'XR-B4': sphRas(202, 40),
  'XR-B5': sphRas(158, 18),
  'XR-B6': sphRas(172, 18),
  'XR-B7': sphRas(188, 18),
  'XR-B8': sphRas(202, 18),
};

export const XR16_LABELS: Readonly<Record<string, string>> = {
  ...XR_LABELS,
  'XR-B1': 'B·1',
  'XR-B2': 'B·2',
  'XR-B3': 'B·3',
  'XR-B4': 'B·4',
  'XR-B5': 'B·5',
  'XR-B6': 'B·6',
  'XR-B7': 'B·7',
  'XR-B8': 'B·8',
};

const XR_ORDER_8 = [
  'XR-TL2',
  'XR-TL1',
  'XR-FL2',
  'XR-FL1',
  'XR-FR1',
  'XR-FR2',
  'XR-TR1',
  'XR-TR2',
] as const;

const XR16_ORDER = [
  ...XR_ORDER_8,
  'XR-B1', 'XR-B2', 'XR-B3', 'XR-B4', 'XR-B5', 'XR-B6', 'XR-B7', 'XR-B8',
] as const;

// ---------------------------------------------------------------------------
// 3. Octopus-16 Honeycomb Coin Patch (Dual ADS131M08, 16 Pogo-Pins)
// ---------------------------------------------------------------------------

export interface OctopusPadDef {
  readonly index: number;
  readonly key: string;
  readonly label: string;
  readonly adc: 1 | 2;
  readonly pin: number;
  /** Unit-disc coordinate (+x = board right, +y = board bottom). */
  readonly x: number;
  readonly y: number;
}

export const OCTOPUS_PADS: readonly OctopusPadDef[] = [
  // ADC1 -> channels 0..7
  { index: 0, key: 'OCT-1-0', label: '1·0', adc: 1, pin: 0, x: 0.78, y: -0.05 },
  { index: 1, key: 'OCT-1-1', label: '1·1', adc: 1, pin: 1, x: 0.58, y: -0.50 },
  { index: 2, key: 'OCT-1-2', label: '1·2', adc: 1, pin: 2, x: 0.42, y: -0.28 },
  { index: 3, key: 'OCT-1-3', label: '1·3', adc: 1, pin: 3, x: 0.28, y: -0.78 },
  { index: 4, key: 'OCT-1-4', label: '1·4', adc: 1, pin: 4, x: -0.28, y: -0.78 },
  { index: 5, key: 'OCT-1-5', label: '1·5', adc: 1, pin: 5, x: -0.50, y: -0.28 },
  { index: 6, key: 'OCT-1-6', label: '1·6', adc: 1, pin: 6, x: -0.62, y: -0.50 },
  { index: 7, key: 'OCT-1-7', label: '1·7', adc: 1, pin: 7, x: -0.82, y: -0.05 },
  // ADC2 -> channels 8..15
  { index: 8, key: 'OCT-2-0', label: '2·0', adc: 2, pin: 0, x: -0.75, y: 0.28 },
  { index: 9, key: 'OCT-2-1', label: '2·1', adc: 2, pin: 1, x: -0.62, y: 0.52 },
  { index: 10, key: 'OCT-2-2', label: '2·2', adc: 2, pin: 2, x: -0.32, y: 0.32 },
  { index: 11, key: 'OCT-2-3', label: '2·3', adc: 2, pin: 3, x: -0.28, y: 0.72 },
  { index: 12, key: 'OCT-2-4', label: '2·4', adc: 2, pin: 4, x: 0.28, y: 0.72 },
  { index: 13, key: 'OCT-2-5', label: '2·5', adc: 2, pin: 5, x: 0.18, y: 0.32 },
  { index: 14, key: 'OCT-2-6', label: '2·6', adc: 2, pin: 6, x: 0.58, y: 0.52 },
  { index: 15, key: 'OCT-2-7', label: '2·7', adc: 2, pin: 7, x: 0.72, y: 0.28 },
];

export type OctopusAnchorId =
  | 'occipital'
  | 'forehead'
  | 'vertex'
  | 'motor-left'
  | 'motor-right'
  | 'frontal-left'
  | 'frontal-right'
  | 'temporal-left'
  | 'temporal-right'
  | 'parietal'
  | 'custom';

export interface OctopusAnchorPreset {
  readonly id: Exclude<OctopusAnchorId, 'custom'>;
  readonly labelEn: string;
  readonly labelFr: string;
  readonly siteKey: string;
  readonly dir: Vec3;
}

export const OCTOPUS_ANCHORS: readonly OctopusAnchorPreset[] = [
  { id: 'occipital', labelEn: 'Occipital (Oz / Visual Alpha)', labelFr: 'Occipital (Oz / Alpha visuel)', siteKey: 'POz', dir: POS_10_20_RAS['POz']! },
  { id: 'forehead', labelEn: 'Forehead (AFz / Prefrontal)', labelFr: 'Front (AFz / Préfrontal)', siteKey: 'AFz', dir: POS_10_20_RAS['AFz']! },
  { id: 'vertex', labelEn: 'Vertex (Cz / Central)', labelFr: 'Vertex (Cz / Central)', siteKey: 'Cz', dir: POS_10_20_RAS['Cz']! },
  { id: 'motor-left', labelEn: 'Left Motor (C3)', labelFr: 'Moteur gauche (C3)', siteKey: 'C3', dir: POS_10_20_RAS['C3']! },
  { id: 'motor-right', labelEn: 'Right Motor (C4)', labelFr: 'Moteur droit (C4)', siteKey: 'C4', dir: POS_10_20_RAS['C4']! },
  { id: 'frontal-left', labelEn: 'Left Frontal (F3)', labelFr: 'Frontal gauche (F3)', siteKey: 'F3', dir: POS_10_20_RAS['F3']! },
  { id: 'frontal-right', labelEn: 'Right Frontal (F4)', labelFr: 'Frontal droit (F4)', siteKey: 'F4', dir: POS_10_20_RAS['F4']! },
  { id: 'temporal-left', labelEn: 'Left Temporal (T7)', labelFr: 'Temporal gauche (T7)', siteKey: 'T7', dir: POS_10_20_RAS['T7']! },
  { id: 'temporal-right', labelEn: 'Right Temporal (T8)', labelFr: 'Temporal droit (T8)', siteKey: 'T8', dir: POS_10_20_RAS['T8']! },
  { id: 'parietal', labelEn: 'Parietal Midline (Pz)', labelFr: 'Pariétal médian (Pz)', siteKey: 'Pz', dir: POS_10_20_RAS['Pz']! },
];

export interface OctopusPatchConfig {
  anchor: OctopusAnchorId;
  centerDir: Vec3;
  /** Patch rotation in degrees (-180..180) around the surface normal. */
  rotationDeg: number;
  /** Angular radius of the unit coin disc on the head sphere in degrees (default 14). */
  radiusDeg: number;
}

export function defaultOctopusPatch(): OctopusPatchConfig {
  return {
    anchor: 'occipital',
    centerDir: POS_10_20_RAS['POz']!,
    rotationDeg: 0,
    radiusDeg: 14,
  };
}

/**
 * Project the 16 honeycomb pads onto a tangent spherical cap centered at `patch.centerDir`
 * with tangent-plane rotation `patch.rotationDeg` and angular radius `patch.radiusDeg`.
 */
export function buildOctopusSites(numChannels: number, patch: OctopusPatchConfig): ElectrodeSite[] {
  const n = normalizeVec3(patch.centerDir[0], patch.centerDir[1], patch.centerDir[2]);
  // Reference up vector: +Z (superior), falling back to -Y (posterior) near the vertex (Cz).
  const ref: Vec3 = Math.abs(n[2]) > 0.92 ? [0, -1, 0] : [0, 0, 1];
  // tangentEast = normalize(ref x n) or right-handed tangent basis looking from outside inward:
  // When facing the head from outside along -n, "right" on the patch is n x ref? Let's check at Forehead (n=[0,1,0], ref=[0,0,1]):
  // ref x n = [0,0,1] x [0,1,0] = [-1,0,0] (Left), whereas n x ref = [+1,0,0] (Right/+X).
  const ux = n[1] * ref[2] - n[2] * ref[1];
  const uy = n[2] * ref[0] - n[0] * ref[2];
  const uz = n[0] * ref[1] - n[1] * ref[0];
  const east = normalizeVec3(ux, uy, uz);
  // north = n x east: at Forehead n=[0,1,0], east=[1,0,0] -> [0,1,0]x[1,0,0] = [0,0,-1], so east x n = [0,0,+1] (Superior)!
  const vx = east[1] * n[2] - east[2] * n[1];
  const vy = east[2] * n[0] - east[0] * n[2];
  const vz = east[0] * n[1] - east[1] * n[0];
  const north = normalizeVec3(vx, vy, vz);

  const rot = patch.rotationDeg * DEG;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const radScale = Math.max(4, Math.min(35, patch.radiusDeg)) * DEG;

  const out: ElectrodeSite[] = [];
  for (let i = 0; i < numChannels; i++) {
    const pad = OCTOPUS_PADS[i % OCTOPUS_PADS.length]!;
    // Pad +x = right (`east`), pad -y = top (`north`).
    const px = pad.x;
    const py = -pad.y;
    const rx = px * cosR - py * sinR;
    const ry = px * sinR + py * cosR;
    const r = Math.hypot(rx, ry);
    let dir: Vec3;
    if (r < 1e-6) {
      dir = n;
    } else {
      const theta = r * radScale;
      const sinT = Math.sin(theta) / r;
      const cosT = Math.cos(theta);
      const tx = east[0] * rx + north[0] * ry;
      const ty = east[1] * rx + north[1] * ry;
      const tz = east[2] * rx + north[2] * ry;
      dir = normalizeVec3(
        n[0] * cosT + tx * sinT,
        n[1] * cosT + ty * sinT,
        n[2] * cosT + tz * sinT,
      );
    }
    out.push({
      key: pad.key,
      label: pad.label,
      dir,
      enabled: true,
      pad: { adc: pad.adc, pin: pad.pin, x: pad.x, y: pad.y },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 4. Unified Site Lookup & Placement Overrides
// ---------------------------------------------------------------------------

export interface ChannelOverride {
  key?: string;
  label?: string;
  dir?: Vec3;
  enabled?: boolean;
}

export type ChannelOverrides = Record<number, ChannelOverride>;

export function positionForKey(key: string): Vec3 | null {
  return POS_10_20_RAS[key] ?? XR_POS_RAS[key] ?? XR16_BACK_POS_RAS[key] ?? null;
}

export function siteOptionKeysForKind(kind: MontageKind): string[] {
  if (kind === 'xr') return [...Object.keys(XR_POS_RAS), ...ALL_SITE_KEYS];
  if (kind === 'xr16') {
    return [...Object.keys(XR_POS_RAS), ...Object.keys(XR16_BACK_POS_RAS), ...ALL_SITE_KEYS];
  }
  return ALL_SITE_KEYS;
}

export function defaultSigmaForMontage(kind: MontageKind, numChannels: number): number {
  if (kind === 'octopus') return 15;
  if (kind === 'xr' || kind === 'xr16') return 26;
  if (numChannels >= 32) return 30;
  return 38;
}

export function defaultMontage(
  numChannels: number,
  kind: MontageKind = 'scalp',
  octopusPatch: OctopusPatchConfig = defaultOctopusPatch(),
): ElectrodeSite[] {
  if (kind === 'octopus') {
    return buildOctopusSites(numChannels, octopusPatch);
  }
  if (kind === 'xr') {
    const out: ElectrodeSite[] = [];
    for (let i = 0; i < numChannels; i++) {
      const key = XR_ORDER_8[i % XR_ORDER_8.length]!;
      out.push({
        key,
        label: XR_LABELS[key] ?? key,
        dir: XR_POS_RAS[key] ?? [0, 1, 0],
        enabled: true,
      });
    }
    return out;
  }
  if (kind === 'xr16') {
    const out: ElectrodeSite[] = [];
    for (let i = 0; i < numChannels; i++) {
      const key = XR16_ORDER[i % XR16_ORDER.length]!;
      out.push({
        key,
        label: XR16_LABELS[key] ?? key,
        dir: XR_POS_RAS[key] ?? XR16_BACK_POS_RAS[key] ?? [0, 1, 0],
        enabled: true,
      });
    }
    return out;
  }

  const out: ElectrodeSite[] = [];
  for (let i = 0; i < numChannels; i++) {
    if (i < SCALP_ORDER.length) {
      const key = SCALP_ORDER[i]!;
      out.push({
        key,
        label: key,
        dir: POS_10_20_RAS[key] ?? [0, 0, 1],
        enabled: true,
      });
    } else {
      const key = ALL_SITE_KEYS[i % ALL_SITE_KEYS.length]!;
      out.push({
        key,
        label: key,
        dir: POS_10_20_RAS[key] ?? [0, 0, 1],
        enabled: true,
      });
    }
  }
  return out;
}

export function resolveMontage(
  numChannels: number,
  kind: MontageKind,
  octopusPatch: OctopusPatchConfig,
  overrides: ChannelOverrides,
): ElectrodeSite[] {
  const base = defaultMontage(numChannels, kind, octopusPatch);
  return base.map((slot, idx) => {
    const ov = overrides[idx];
    if (!ov) return slot;
    const key = ov.key || slot.key;
    const dictDir = ov.key ? positionForKey(ov.key) : null;
    const dir = ov.dir ?? dictDir ?? slot.dir;
    const label =
      ov.label !== undefined && ov.label.trim() !== ''
        ? ov.label.trim()
        : ov.key
          ? (XR16_LABELS[ov.key] ?? ov.key)
          : slot.label;
    return {
      key,
      label,
      dir,
      enabled: ov.enabled ?? slot.enabled,
      ...(slot.pad && !ov.dir && !ov.key ? { pad: slot.pad } : {}),
    };
  });
}

export function siteForKey(key: string): ElectrodeSite {
  return {
    key,
    label: XR16_LABELS[key] ?? key,
    dir: positionForKey(key) ?? [0, 0, 1],
    enabled: true,
  };
}

/** Find the nearest named 10-10 site for an arbitrary unit RAS direction. */
export function nearestNamedSite(dir: Vec3): { key: string; angleDeg: number } {
  let bestKey = 'Cz';
  let bestDot = -2;
  const n = normalizeVec3(dir[0], dir[1], dir[2]);
  for (const [key, sDir] of Object.entries(POS_10_20_RAS)) {
    // Skip legacy aliases T3/T4/T5/T6 in favor of T7/T8/P7/P8.
    if (key === 'T3' || key === 'T4' || key === 'T5' || key === 'T6') continue;
    const dot = n[0] * sDir[0] + n[1] * sDir[1] + n[2] * sDir[2];
    if (dot > bestDot) {
      bestDot = dot;
      bestKey = key;
    }
  }
  const clamped = Math.max(-1, Math.min(1, bestDot));
  return { key: bestKey, angleDeg: Math.acos(clamped) / DEG };
}

/**
 * Project a unit RAS direction onto an ellipsoid fitting the brain bounds
 * (in RAS mm) as fallback when cortical mesh raycasting misses.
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

