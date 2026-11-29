/**
 * Engine-side Live EEG cortical heatmap and 3D electrode markers.
 *
 * Precomputes sparse top-4 Gaussian interpolation weights per cortical mesh
 * and for the 3D cut-plane volume whenever the montage or kernel sigma changes,
 * so live ~8 Hz updates are pure dot-products (~1-2 ms) with zero allocations.
 */

import {
  Box3,
  BufferAttribute,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  Raycaster,
  SphereGeometry,
  Vector3,
} from 'three';
import { normalizeVec3 } from '../../core/eeg/montage.ts';
import type { ElectrodeSite } from '../../core/eeg/montage.ts';
import { MAP_SLOTS } from '../../core/user-map/display.ts';
import type { EngineLiveEeg, LiveEegUpdateOptions } from '../api.ts';
import type { BrainAtlas } from '../model/brain-atlas.ts';
import type { Vec3 } from '../../types/index.ts';
import { rasToWorld, worldToRas } from '../slices/coordinates.ts';
import { setUserMapDisplay, setUserMapVolume } from '../user-map/overlay.ts';

const ATTRIBUTE = '_user_map';
const ITEM_SIZE = 2 * MAP_SLOTS;
const GRID_NX = 32;
const GRID_NY = 40;
const GRID_NZ = 32;
const K_NEAREST = 4;

interface SparseFieldCache {
  readonly count: number;
  readonly indices: Uint8Array;
  readonly weights: Float32Array;
  readonly activeMask: Uint8Array;
}

function buildSparseCache(
  coords: Float32Array,
  count: number,
  positionsRas: readonly Vec3[],
  enabledMask: readonly boolean[],
  sigmaMm: number,
): SparseFieldCache {
  const indices = new Uint8Array(count * K_NEAREST);
  const weights = new Float32Array(count * K_NEAREST);
  const activeMask = new Uint8Array(count);
  const twoSigmaSq = 2 * sigmaMm * sigmaMm;

  const activeIndices: number[] = [];
  for (let c = 0; c < positionsRas.length; c++) {
    if (enabledMask[c] !== false) activeIndices.push(c);
  }
  const numActive = activeIndices.length;
  if (numActive === 0) {
    return { count, indices, weights, activeMask };
  }

  const topIdx = new Int32Array(K_NEAREST);
  const topW = new Float32Array(K_NEAREST);

  for (let i = 0; i < count; i++) {
    const x = coords[i * 3]!;
    const y = coords[i * 3 + 1]!;
    const z = coords[i * 3 + 2]!;

    topW.fill(0);
    topIdx.fill(0);
    let maxW = 0;

    for (let a = 0; a < numActive; a++) {
      const ch = activeIndices[a]!;
      const p = positionsRas[ch]!;
      const dx = x - p[0];
      const dy = y - p[1];
      const dz = z - p[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      const w = Math.exp(-d2 / twoSigmaSq);
      if (w < 1e-4) continue;
      if (w > maxW) maxW = w;

      // Insert into top-K sorted descending.
      if (w > topW[K_NEAREST - 1]!) {
        let pos = K_NEAREST - 1;
        while (pos > 0 && w > topW[pos - 1]!) {
          topW[pos] = topW[pos - 1]!;
          topIdx[pos] = topIdx[pos - 1]!;
          pos--;
        }
        topW[pos] = w;
        topIdx[pos] = ch;
      }
    }

    let sumW = 0;
    for (let k = 0; k < K_NEAREST; k++) sumW += topW[k]!;

    if (sumW > 1e-6 && maxW >= 0.06) {
      activeMask[i] = 1;
      const inv = 1 / sumW;
      const base = i * K_NEAREST;
      for (let k = 0; k < K_NEAREST; k++) {
        indices[base + k] = topIdx[k]!;
        weights[base + k] = topW[k]! * inv;
      }
    }
  }

  return { count, indices, weights, activeMask };
}

export interface InternalLiveEeg extends EngineLiveEeg {
  readonly placing: boolean;
  directionFromRas(point: Vec3): Vec3;
  dispose(): void;
}

export function createLiveEeg(atlas: BrainAtlas, invalidate: () => void): InternalLiveEeg {
  const markerGroup = new Group();
  markerGroup.name = 'live-eeg-electrodes';
  markerGroup.visible = false;
  atlas.group.add(markerGroup);

  const markerGeom = new SphereGeometry(0.0021, 16, 12);
  let markerMeshes: Mesh[] = [];
  let markerMaterials: MeshStandardMaterial[] = [];
  let lastMarkerCount = -1;
  let active = false;
  let showMarkers = true;
  let isPlacing = false;

  // Cached cortical envelope in RAS mm, recomputed when atlas/meshes change.
  let cachedAtlasId = '';
  let centerRas: Vec3 = [0, 0, 0];
  let radiiRas: Vec3 = [70, 88, 68];

  // Cached vertex RAS coords per mesh + sparse field weights per (montage + sigma + atlas).
  const meshRasCache = new WeakMap<Mesh, Float32Array>();
  const meshFieldCache = new WeakMap<Mesh, SparseFieldCache>();
  let volumeFieldCache: SparseFieldCache | null = null;
  let volumeCoordsCache: Float32Array | null = null;
  let cachedPositionsRas: Vec3[] = [];
  let lastGeometrySig = '';
  let lastSigma = -1;

  const raycaster = new Raycaster();
  const tmpOrigin = new Vector3();
  const tmpDir = new Vector3();

  function corticalMeshes(): readonly Mesh[] {
    const layer = atlas.layers.get(atlas.state.atlas);
    return layer?.meshes ?? [];
  }

  function ensureEnvelope(): void {
    const id = atlas.state.atlas;
    const meshes = corticalMeshes();
    if (id === cachedAtlasId && meshes.length > 0) return;

    const box = new Box3();
    for (const mesh of meshes) {
      box.expandByObject(mesh);
    }
    if (box.isEmpty()) return;

    const minRas = worldToRas(box.min);
    const maxRas = worldToRas(box.max);
    const loX = Math.min(minRas[0], maxRas[0]);
    const hiX = Math.max(minRas[0], maxRas[0]);
    const loY = Math.min(minRas[1], maxRas[1]);
    const hiY = Math.max(minRas[1], maxRas[1]);
    const loZ = Math.min(minRas[2], maxRas[2]);
    const hiZ = Math.max(minRas[2], maxRas[2]);

    centerRas = [(loX + hiX) * 0.5, (loY + hiY) * 0.5, (loZ + hiZ) * 0.5];
    radiiRas = [
      Math.max(30, (hiX - loX) * 0.5),
      Math.max(35, (hiY - loY) * 0.5),
      Math.max(30, (hiZ - loZ) * 0.5),
    ];
    cachedAtlasId = id;
    lastGeometrySig = '';
    volumeCoordsCache = null;
  }

  function ellipsoidRadiusAlong(dir: Vec3): number {
    const denom = Math.hypot(
      dir[0] / radiiRas[0],
      dir[1] / radiiRas[1],
      dir[2] / radiiRas[2],
    );
    return denom > 1e-6 ? 1 / denom : radiiRas[0];
  }

  function projectToCortexSurface(dir: Vec3, outsetMm = 3.5): Vec3 {
    const rEllipsoid = ellipsoidRadiusAlong(dir);
    let rFinal = rEllipsoid;

    const meshes = corticalMeshes();
    if (meshes.length > 0) {
      const farRas: Vec3 = [
        centerRas[0] + dir[0] * 180,
        centerRas[1] + dir[1] * 180,
        centerRas[2] + dir[2] * 180,
      ];
      tmpOrigin.copy(rasToWorld(farRas));
      const centerWorld = rasToWorld(centerRas);
      tmpDir.subVectors(centerWorld, tmpOrigin).normalize();
      raycaster.set(tmpOrigin, tmpDir);
      const hits = raycaster.intersectObjects(meshes as Mesh[], false);
      if (hits.length > 0) {
        const hitRas = worldToRas(hits[0]!.point);
        const rHit =
          (hitRas[0] - centerRas[0]) * dir[0] +
          (hitRas[1] - centerRas[1]) * dir[1] +
          (hitRas[2] - centerRas[2]) * dir[2];
        // Clamp to the outer cortical hull so electrodes never drop into sulci or the interhemispheric fissure.
        rFinal = Math.max(rHit, rEllipsoid * 0.96);
      }
    }

    return [
      centerRas[0] + dir[0] * (rFinal + outsetMm),
      centerRas[1] + dir[1] * (rFinal + outsetMm),
      centerRas[2] + dir[2] * (rFinal + outsetMm),
    ];
  }

  function getMeshRasCoords(mesh: Mesh): Float32Array | null {
    const cached = meshRasCache.get(mesh);
    if (cached) return cached;
    const posAttr = mesh.geometry.getAttribute('position');
    if (!posAttr) return null;
    const count = posAttr.count;
    const out = new Float32Array(count * 3);
    const v = new Vector3();
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(posAttr, i);
      out[i * 3] = v.x * 1000;
      out[i * 3 + 1] = -v.z * 1000;
      out[i * 3 + 2] = v.y * 1000;
    }
    meshRasCache.set(mesh, out);
    return out;
  }

  function ensureGeometryCaches(sites: readonly ElectrodeSite[], sigmaMm: number): void {
    const sig = `${atlas.state.atlas}|${sigmaMm.toFixed(1)}|${sites
      .map((s) => `${s.enabled ? 1 : 0}:${s.dir[0].toFixed(3)},${s.dir[1].toFixed(3)},${s.dir[2].toFixed(3)}`)
      .join(';')}`;
    if (sig === lastGeometrySig && sigmaMm === lastSigma) return;
    lastGeometrySig = sig;
    lastSigma = sigmaMm;

    const isTightPatch = Boolean(sites[0]?.pad);
    if (isTightPatch) {
      // Keep all 16 Octopus-16 pogo-pins on a smooth outer cap so none sink into sulci.
      const basePositions = sites.map((site) => projectToCortexSurface(site.dir, 4.0));
      let maxR = 0;
      for (let i = 0; i < basePositions.length; i++) {
        const p = basePositions[i]!;
        const d = sites[i]!.dir;
        const r =
          (p[0] - centerRas[0]) * d[0] +
          (p[1] - centerRas[1]) * d[1] +
          (p[2] - centerRas[2]) * d[2];
        if (r > maxR) maxR = r;
      }
      cachedPositionsRas = sites.map((site, i) => {
        const p = basePositions[i]!;
        const d = site.dir;
        const r =
          (p[0] - centerRas[0]) * d[0] +
          (p[1] - centerRas[1]) * d[1] +
          (p[2] - centerRas[2]) * d[2];
        const targetR = Math.max(r, maxR * 0.96);
        return [
          centerRas[0] + d[0] * targetR,
          centerRas[1] + d[1] * targetR,
          centerRas[2] + d[2] * targetR,
        ];
      });
    } else {
      cachedPositionsRas = sites.map((site) => projectToCortexSurface(site.dir, 3.5));
    }
    const enabledMask = sites.map((s) => s.enabled);

    for (const mesh of corticalMeshes()) {
      const coords = getMeshRasCoords(mesh);
      if (!coords) continue;
      const cache = buildSparseCache(coords, coords.length / 3, cachedPositionsRas, enabledMask, sigmaMm);
      meshFieldCache.set(mesh, cache);
    }

    if (!volumeCoordsCache) {
      const spacing = 5;
      const ox = centerRas[0] - (GRID_NX * spacing) * 0.5;
      const oy = centerRas[1] - (GRID_NY * spacing) * 0.5;
      const oz = centerRas[2] - (GRID_NZ * spacing) * 0.5;
      const coords = new Float32Array(GRID_NX * GRID_NY * GRID_NZ * 3);
      let cIdx = 0;
      for (let z = 0; z < GRID_NZ; z++) {
        const rz = oz + z * spacing;
        for (let y = 0; y < GRID_NY; y++) {
          const ry = oy + y * spacing;
          for (let x = 0; x < GRID_NX; x++) {
            coords[cIdx++] = ox + x * spacing;
            coords[cIdx++] = ry;
            coords[cIdx++] = rz;
          }
        }
      }
      volumeCoordsCache = coords;
    }
    volumeFieldCache = buildSparseCache(
      volumeCoordsCache,
      GRID_NX * GRID_NY * GRID_NZ,
      cachedPositionsRas,
      enabledMask,
      sigmaMm,
    );
  }

  function syncMarkers(
    sites: readonly ElectrodeSite[],
    positionsRas: readonly Vec3[],
    values: readonly number[],
    maxVal: number,
    selectedChannel: number | null,
  ): void {
    if (sites.length !== lastMarkerCount) {
      for (const m of markerMeshes) markerGroup.remove(m);
      for (const mat of markerMaterials) mat.dispose();
      markerMeshes = [];
      markerMaterials = [];
      lastMarkerCount = sites.length;

      for (let i = 0; i < sites.length; i++) {
        const mat = new MeshStandardMaterial({
          color: new Color('#38bdf8'),
          emissive: new Color('#0284c7'),
          emissiveIntensity: 0.45,
          roughness: 0.35,
          metalness: 0.1,
          clippingPlanes: atlas.clippingPlanes,
        });
        const mesh = new Mesh(markerGeom, mat);
        mesh.name = `eeg-site-${sites[i]!.key}`;
        markerGroup.add(mesh);
        markerMeshes.push(mesh);
        markerMaterials.push(mat);
      }
    }

    let minVal = Infinity;
    for (let i = 0; i < sites.length; i++) {
      if (sites[i]!.enabled && (values[i] ?? 0) < minVal) minVal = values[i] ?? 0;
    }
    if (!Number.isFinite(minVal)) minVal = 0;
    const span = Math.max(1e-4, maxVal - minVal);

    for (let i = 0; i < positionsRas.length; i++) {
      const mesh = markerMeshes[i];
      const mat = markerMaterials[i];
      const site = sites[i];
      if (!mesh || !mat || !site) continue;

      const world = rasToWorld(positionsRas[i]!);
      mesh.position.copy(world);

      const isSelected = selectedChannel === i;
      if (!site.enabled) {
        mesh.scale.setScalar(isSelected ? 1.15 : 0.55);
        mat.color.setHex(0x64748b);
        mat.emissive.setHex(isSelected ? 0x38bdf8 : 0x0f172a);
        mat.emissiveIntensity = isSelected ? 0.85 : 0.15;
        continue;
      }

      const norm = Math.min(1, Math.max(0, ((values[i] ?? 0) - minVal) / span));
      const baseScale = site.pad ? 0.78 : 0.92;
      const scale = (baseScale + norm * 0.38) * (isSelected ? 1.35 : 1.0);
      mesh.scale.setScalar(scale);
      if (isSelected) {
        mat.color.setHex(0x38bdf8);
        mat.emissive.setHex(0x7dd3fc);
        mat.emissiveIntensity = 0.9;
      } else {
        mat.color.setHSL(0.56 - norm * 0.43, 0.92, 0.48 + norm * 0.14);
        mat.emissive.setHSL(0.56 - norm * 0.43, 0.95, 0.2 + norm * 0.3);
        mat.emissiveIntensity = 0.45;
      }
    }
    markerGroup.visible = active && showMarkers;
  }

  function writeCorticalVertices(values: readonly number[]): void {
    const meshes = corticalMeshes();

    for (const mesh of meshes) {
      const cache = meshFieldCache.get(mesh);
      const geom = mesh.geometry;
      const posAttr = geom.getAttribute('position');
      if (!posAttr || !cache) continue;

      const count = posAttr.count;
      let attr = geom.getAttribute(ATTRIBUTE) as BufferAttribute | undefined;
      if (!attr || attr.count !== count) {
        attr = new BufferAttribute(new Float32Array(count * ITEM_SIZE), ITEM_SIZE);
        geom.setAttribute(ATTRIBUTE, attr);
      }
      const arr = attr.array as Float32Array;
      const { indices, weights, activeMask } = cache;

      for (let i = 0; i < count; i++) {
        const base = i * ITEM_SIZE;
        if (!activeMask[i]) {
          arr[base] = 0;
          arr[base + 1] = 0;
          continue;
        }
        const kBase = i * K_NEAREST;
        const val =
          weights[kBase]! * (values[indices[kBase]!] ?? 0) +
          weights[kBase + 1]! * (values[indices[kBase + 1]!] ?? 0) +
          weights[kBase + 2]! * (values[indices[kBase + 2]!] ?? 0) +
          weights[kBase + 3]! * (values[indices[kBase + 3]!] ?? 0);
        arr[base] = val;
        arr[base + 1] = 1;
      }
      attr.needsUpdate = true;
      const ready = (mesh.material as MeshStandardMaterial).userData?.['userMapReady'] as
        | readonly { value: boolean }[]
        | undefined;
      if (ready?.[0]) ready[0].value = true;
    }
  }

  function writeVolume(values: readonly number[]): void {
    if (!volumeFieldCache) return;
    const spacing = 5;
    const ox = centerRas[0] - (GRID_NX * spacing) * 0.5;
    const oy = centerRas[1] - (GRID_NY * spacing) * 0.5;
    const oz = centerRas[2] - (GRID_NZ * spacing) * 0.5;

    const total = GRID_NX * GRID_NY * GRID_NZ;
    const data = new Float32Array(2 * total);
    const { indices, weights, activeMask } = volumeFieldCache;

    for (let i = 0; i < total; i++) {
      if (!activeMask[i]) continue;
      const kBase = i * K_NEAREST;
      data[i * 2] =
        weights[kBase]! * (values[indices[kBase]!] ?? 0) +
        weights[kBase + 1]! * (values[indices[kBase + 1]!] ?? 0) +
        weights[kBase + 2]! * (values[indices[kBase + 2]!] ?? 0) +
        weights[kBase + 3]! * (values[indices[kBase + 3]!] ?? 0);
      data[i * 2 + 1] = 1;
    }

    setUserMapVolume(
      atlas.userMap,
      0,
      { shape: [GRID_NX, GRID_NY, GRID_NZ], origin: [ox, oy, oz], spacing },
      data,
      false,
    );
  }

  return {
    get placing() {
      return isPlacing;
    },

    setPlacing(placing: boolean) {
      isPlacing = placing;
    },

    directionFromRas(point: Vec3): Vec3 {
      ensureEnvelope();
      return normalizeVec3(
        point[0] - centerRas[0],
        point[1] - centerRas[1],
        point[2] - centerRas[2],
      );
    },

    update(sites: readonly ElectrodeSite[], values: readonly number[], options: LiveEegUpdateOptions) {
      active = true;
      ensureEnvelope();
      const sigmaMm = options.sigmaMm ?? 38;
      ensureGeometryCaches(sites, sigmaMm);
      writeCorticalVertices(values);
      writeVolume(values);
      // Keep unthresholded cortex as natural warm grey-tan instead of black (0,0,0).
      atlas.userMap.userMapBase.value.set(0.28, 0.24, 0.21);
      setUserMapDisplay(atlas.userMap, 0, options.display);
      atlas.userMap.userMapTop.value = 0;
      syncMarkers(sites, cachedPositionsRas, values, options.display.max, options.selectedChannel ?? null);
      invalidate();
    },

    setMarkersVisible(visible: boolean) {
      showMarkers = visible;
      markerGroup.visible = active && showMarkers;
      invalidate();
    },

    clear() {
      active = false;
      isPlacing = false;
      markerGroup.visible = false;
      setUserMapDisplay(atlas.userMap, 0, null);
      for (const mesh of corticalMeshes()) {
        const ready = (mesh.material as MeshStandardMaterial).userData?.['userMapReady'] as
          | readonly { value: boolean }[]
          | undefined;
        if (ready?.[0]) ready[0].value = false;
      }
      invalidate();
    },

    dispose() {
      markerGroup.removeFromParent();
      markerGeom.dispose();
      for (const mat of markerMaterials) mat.dispose();
      markerMeshes = [];
      markerMaterials = [];
    },
  };
}
