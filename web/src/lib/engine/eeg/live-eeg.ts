/**
 * Engine-side Live EEG cortical heatmap and 3D electrode markers.
 *
 * Writes per-vertex interpolated scalp activity directly into the cortical
 * meshes' `_user_map` attribute (slot 0) and updates a compact `Data3DTexture`
 * for cut planes, reusing `UserMapUniforms` from `user-map/overlay.ts`.
 */

import {
  Box3,
  BufferAttribute,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { interpolateFieldAt, projectSiteToBrain } from '../../core/eeg/montage.ts';
import type { ElectrodeSite } from '../../core/eeg/montage.ts';
import { MAP_SLOTS } from '../../core/user-map/display.ts';
import type { MapDisplay } from '../../core/user-map/display.ts';
import type { Vec3 } from '../../types/index.ts';
import type { EngineLiveEeg } from '../api.ts';
import type { BrainAtlas } from '../model/brain-atlas.ts';
import { rasToWorld, worldToRas } from '../slices/coordinates.ts';
import { setUserMapDisplay, setUserMapVolume } from '../user-map/overlay.ts';

const ATTRIBUTE = '_user_map';
const ITEM_SIZE = 2 * MAP_SLOTS;
const GRID_NX = 32;
const GRID_NY = 40;
const GRID_NZ = 32;

export function createLiveEeg(atlas: BrainAtlas, invalidate: () => void): EngineLiveEeg {
  const markerGroup = new Group();
  markerGroup.name = 'live-eeg-electrodes';
  markerGroup.visible = false;
  atlas.group.add(markerGroup);

  const markerGeom = new SphereGeometry(0.0038, 16, 12);
  let markerMeshes: Mesh[] = [];
  let markerMaterials: MeshStandardMaterial[] = [];
  let lastSiteKey = '';
  let active = false;
  let showMarkers = true;

  // Cached cortical envelope in RAS mm, recomputed when atlas/meshes change.
  let cachedAtlasId = '';
  let centerRas: Vec3 = [0, 0, 0];
  let radiiRas: Vec3 = [70, 88, 68];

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
    // Note: worldToRas flips z -> -anterior, so min/max can invert on Y.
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
  }

  function syncMarkers(sites: readonly ElectrodeSite[], positionsRas: readonly Vec3[], values: readonly number[], maxVal: number): void {
    const key = sites.map((s) => s.key).join(',');
    if (key !== lastSiteKey) {
      for (const m of markerMeshes) markerGroup.remove(m);
      for (const mat of markerMaterials) mat.dispose();
      markerMeshes = [];
      markerMaterials = [];
      lastSiteKey = key;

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

    const minVal = Math.min(...values);
    const span = Math.max(1e-4, maxVal - minVal);
    for (let i = 0; i < positionsRas.length; i++) {
      const mesh = markerMeshes[i];
      const mat = markerMaterials[i];
      if (!mesh || !mat) continue;
      const world = rasToWorld(positionsRas[i]!);
      mesh.position.copy(world);
      const norm = Math.min(1, Math.max(0, ((values[i] ?? 0) - minVal) / span));
      const scale = 0.75 + norm * 0.65;
      mesh.scale.setScalar(scale);
      // Cool blue-teal (0) -> orange (0.6) -> bright yellow (1.0)
      mat.color.setHSL(0.56 - norm * 0.43, 0.92, 0.48 + norm * 0.14);
      mat.emissive.setHSL(0.56 - norm * 0.43, 0.95, 0.2 + norm * 0.3);
    }
    markerGroup.visible = active && showMarkers;
  }

  function writeCorticalVertices(positionsRas: readonly Vec3[], values: readonly number[]): void {
    const meshes = corticalMeshes();
    const pos = new Vector3();

    for (const mesh of meshes) {
      const geom = mesh.geometry;
      const posAttr = geom.getAttribute('position');
      if (!posAttr) continue;
      const count = posAttr.count;
      let attr = geom.getAttribute(ATTRIBUTE) as BufferAttribute | undefined;
      if (!attr || attr.count !== count) {
        attr = new BufferAttribute(new Float32Array(count * ITEM_SIZE), ITEM_SIZE);
        geom.setAttribute(ATTRIBUTE, attr);
      }
      const arr = attr.array as Float32Array;
      for (let i = 0; i < count; i++) {
        pos.fromBufferAttribute(posAttr, i);
        const rx = pos.x * 1000;
        const ry = -pos.z * 1000;
        const rz = pos.y * 1000;
        const [val, weight] = interpolateFieldAt(rx, ry, rz, positionsRas, values, 38);
        const base = i * ITEM_SIZE;
        arr[base] = val;
        arr[base + 1] = weight >= 0.12 ? 1 : 0;
      }
      attr.needsUpdate = true;
      const ready = (mesh.material as MeshStandardMaterial).userData?.['userMapReady'] as
        | readonly { value: boolean }[]
        | undefined;
      if (ready?.[0]) ready[0].value = true;
    }
  }

  function writeVolume(positionsRas: readonly Vec3[], values: readonly number[]): void {
    const spacing = 5;
    const ox = centerRas[0] - (GRID_NX * spacing) * 0.5;
    const oy = centerRas[1] - (GRID_NY * spacing) * 0.5;
    const oz = centerRas[2] - (GRID_NZ * spacing) * 0.5;

    const data = new Float32Array(2 * GRID_NX * GRID_NY * GRID_NZ);
    let idx = 0;
    for (let z = 0; z < GRID_NZ; z++) {
      const rz = oz + z * spacing;
      for (let y = 0; y < GRID_NY; y++) {
        const ry = oy + y * spacing;
        for (let x = 0; x < GRID_NX; x++) {
          const rx = ox + x * spacing;
          const [val, weight] = interpolateFieldAt(rx, ry, rz, positionsRas, values, 38);
          data[idx++] = val;
          data[idx++] = weight >= 0.12 ? 1 : 0;
        }
      }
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
    update(sites, values, display) {
      active = true;
      ensureEnvelope();
      const positionsRas = sites.map((site) => projectSiteToBrain(site.dir, centerRas, radiiRas, 3));
      writeCorticalVertices(positionsRas, values);
      writeVolume(positionsRas, values);
      // Keep unthresholded cortex as natural warm grey-tan instead of black (0,0,0).
      atlas.userMap.userMapBase.value.set(0.28, 0.24, 0.21);
      setUserMapDisplay(atlas.userMap, 0, display);
      atlas.userMap.userMapTop.value = 0;
      syncMarkers(sites, positionsRas, values, display.max);
      invalidate();
    },

    setMarkersVisible(visible: boolean) {
      showMarkers = visible;
      markerGroup.visible = active && showMarkers;
      invalidate();
    },

    clear() {
      active = false;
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
