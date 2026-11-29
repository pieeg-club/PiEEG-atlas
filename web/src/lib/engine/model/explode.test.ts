import assert from 'node:assert/strict';
import { afterAll, afterEach, beforeAll, test, vi } from 'vitest';
import {
  Box3,
  BoxGeometry,
  DoubleSide,
  Matrix4,
  Mesh,
  Ray,
  Raycaster,
  TorusGeometry,
  Vector3,
} from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { labelOf } from '../../core/catalog/labels.ts';
import { regionAt } from '../slices/region-at.ts';
import { rasToWorld, worldToRas } from '../slices/coordinates.ts';
import { solidSource } from '../tissues/solid-assets.ts';
import { BrainAtlas } from './brain-atlas.ts';
import {
  DEEP_SPREAD,
  HEMISPHERE_GAP,
  PIECE_GAP,
  PIECE_REACH,
  anatomicalPoint,
  deepShifts,
  leftRightAxis,
  restBox,
} from './explode.ts';
import { modelDirectory, publishedLoader, readManifest } from './test-support.ts';

const ATLAS = 'destrieux';
/** One model on the published anatomy, assembled again after each case. */
let model: BrainAtlas;

beforeAll(async () => {
  model = new BrainAtlas(readManifest('cdmd'), publishedLoader(modelDirectory('cdmd')));
  await model.initialize(ATLAS);
}, 120_000);

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  model.setCutState({ atlas: null, active: false });
  model.setExploded(false);
  model.stepExplode(Number.MAX_SAFE_INTEGER);
  await model.setDetail('learning');
});

afterAll(() => model.dispose());

/** `performance.now()` as the model reads it, in milliseconds. */
function at(now: number) {
  vi.spyOn(performance, 'now').mockReturnValue(now);
}

const meshes = (layer: string) => model.layers.get(layer)!.meshes;
const meshOf = (id: string) =>
  meshes(model.settings.detail).find((m) => m.userData['region_id'] === id)!;

/** Where a mesh is drawn, less where the anatomy has it: the published nodes are identities. */
function drawnShift(mesh: Mesh): Vector3 {
  mesh.updateWorldMatrix(true, false);
  return new Vector3().setFromMatrixPosition(mesh.matrixWorld);
}

function drawnBox(mesh: Mesh): Box3 {
  mesh.updateWorldMatrix(true, false);
  return mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld);
}

/**
 * Whether `inner`'s first vertex, where it is drawn, lies inside `outer`'s closed surface: most of five
 * rays from it meet the surface an odd number of times.
 */
function drawnInside(outer: Mesh, inner: Mesh): boolean {
  const vertex = new Vector3()
    .fromBufferAttribute(inner.geometry.getAttribute('position'), 0)
    .applyMatrix4(inner.matrixWorld)
    .applyMatrix4(outer.matrixWorld.clone().invert());
  const ways = [
    [0.3, 0.9, 0.1],
    [-0.8, 0.2, 0.5],
    [0.1, -0.4, -0.9],
    [0.7, -0.6, 0.3],
    [-0.2, -0.3, 0.9],
  ].map(([x, y, z]) => new Vector3(x, y, z).normalize());
  const odd = ways.filter(
    (way) =>
      (outer.geometry.boundsTree as MeshBVH).raycast(new Ray(vertex, way), DoubleSide).length %
        2 ===
      1,
  ).length;
  return odd >= 3;
}

/** Independently moving pieces must neither cross surfaces nor lie inside one another. */
function assertDeepPiecesClear(list: readonly Mesh[]) {
  const bounds = list.map(drawnBox);
  const shifts = list.map(drawnShift);
  const relative = new Matrix4();
  for (let i = 0; i < list.length; i++) {
    const a = list[i]!;
    for (let j = i + 1; j < list.length; j++) {
      if (shifts[i]!.distanceTo(shifts[j]!) < 1e-12 || !bounds[i]!.intersectsBox(bounds[j]!))
        continue;
      const b = list[j]!;
      relative.copy(a.matrixWorld).invert().multiply(b.matrixWorld);
      assert.ok(
        !(a.geometry.boundsTree as MeshBVH).intersectsGeometry(b.geometry, relative) &&
          !(bounds[i]!.containsBox(bounds[j]!) && drawnInside(a, b)) &&
          !(bounds[j]!.containsBox(bounds[i]!) && drawnInside(b, a)),
        `${a.userData['region_id']} clips into ${b.userData['region_id']}`,
      );
    }
  }
}

/** Every moved hemisphere clears the internal anatomy, including a loaded spinal cord. */
function assertHemispheresClear() {
  const axis = new Vector3(1, 0, 0).applyQuaternion(model.anatomicalFrame);
  const deep = new Box3();
  const internal = [
    ...meshes(model.settings.detail),
    ...(model.manifest.supplemental_layers ?? []).flatMap(
      (layer) => model.layers.get(layer.id)?.meshes ?? [],
    ),
  ];
  for (const mesh of internal) deep.union(drawnBox(mesh));
  const [deepMin, deepMax] = along(deep, axis);
  for (const side of ['left', 'right']) {
    const half = meshes(ATLAS)
      .filter((mesh) => mesh.userData['hemisphere'] === side)
      .reduce((box, mesh) => box.union(drawnBox(mesh)), new Box3());
    const [min, max] = along(half, axis);
    const gap = side === 'left' ? deepMin - max : min - deepMax;
    assert.ok(Math.abs(gap - HEMISPHERE_GAP) < 1e-12, `${side}: ${gap} m clearance`);
  }
}

/** Explode and let it arrive. */
function explodeNow() {
  at(1000);
  model.setExploded(true);
  model.stepExplode(Number.MAX_SAFE_INTEGER);
}

const close = (a: Vector3, b: Vector3, what: string, tolerance = 1e-12) =>
  assert.ok(a.distanceTo(b) <= tolerance, `${what}: ${a.toArray()} is not ${b.toArray()}`);

/** A box's least and greatest projections onto a unit axis, over its corners. */
function along(box: Box3, axis: Vector3): [number, number] {
  const projections = [box.min.x, box.max.x].flatMap((x) =>
    [box.min.y, box.max.y].flatMap((y) =>
      [box.min.z, box.max.z].map((z) => new Vector3(x, y, z).dot(axis)),
    ),
  );
  return [Math.min(...projections), Math.max(...projections)];
}

const degrees = (radians: number) => (radians * 180) / Math.PI;

// Pieces measured on CDMD: aseg 23, NextBrain 74, learning 60. One common radial factor left 9, 25 and 18.
test.each([
  ['aseg', 20],
  ['nextbrain', 70],
  ['learning', 55],
])(
  'the internal anatomy parts piece by piece along its own directions at %s detail',
  async (detail, least) => {
    await model.setDetail(detail);
    explodeNow();
    const pieces = new Map<string, { shift: Vector3; box: Box3 }>();
    for (const mesh of meshes(detail)) {
      const shift = drawnShift(mesh);
      const key = shift.toArray().join();
      const piece = pieces.get(key) ?? { shift, box: new Box3() };
      piece.box.union(restBox(mesh));
      pieces.set(key, piece);
    }
    assert.ok(pieces.size >= least, `${pieces.size} independently moving pieces`);
    const centre = [...pieces.values()]
      .reduce((box, piece) => box.union(piece.box), new Box3())
      .getCenter(new Vector3());
    for (const { shift, box } of pieces.values()) {
      const radial = box.getCenter(new Vector3()).sub(centre);
      const r = radial.length();
      assert.ok(shift.clone().cross(radial).length() <= 1e-12 * r, 'along its own direction');
      const out = shift.dot(radial) / r;
      assert.ok(
        out >= DEEP_SPREAD * r - 1e-12 && out <= DEEP_SPREAD * r + PIECE_REACH + 1e-12,
        `${out * 1000} mm out from ${r * 1000} mm`,
      );
    }
    assertDeepPiecesClear(meshes(detail));
    assertHemispheresClear();
  },
);

/** A cube of `size` metres centred at `x`, as the layout reads a structure. */
function box(size: number, x: number): Mesh {
  const geometry = new BoxGeometry(size, size, size);
  geometry.boundsTree = new MeshBVH(geometry);
  const mesh = new Mesh(geometry);
  mesh.position.x = x;
  return mesh;
}

function disposeBoxes(list: readonly Mesh[]) {
  for (const mesh of list) {
    mesh.geometry.dispose();
    (mesh.material as import('three').Material).dispose();
  }
}

/** The pieces' shifts, each group its own piece and its own mirror image. */
const alone = (list: readonly Mesh[]) =>
  deepShifts(
    list.map((mesh) => [mesh]),
    list.map((_, index) => index),
  );

test('a blocked piece travels further along its own direction, to stand PIECE_GAP clear', () => {
  const inner = box(0.02, 0);
  const outer = box(0.02, 0.008);
  const far = box(0.01, -0.06);
  const shifts = alone([inner, outer, far]);
  // The pieces span x from −65 to 18 mm, so the deep centre is at −23.5 mm.
  const centre = -0.0235;
  close(shifts.get(inner)!, new Vector3(-centre * DEEP_SPREAD, 0, 0), 'the innermost piece', 1e-9);
  close(shifts.get(far)!, new Vector3((-0.06 - centre) * DEEP_SPREAD, 0, 0), 'a free piece', 1e-9);
  const out = shifts.get(outer)!;
  assert.ok(out.y === 0 && out.z === 0, 'it stays on its own direction');
  assert.ok(out.x > (0.008 - centre) * DEEP_SPREAD, 'it goes further than its share');
  const gap = 0.008 - 0.01 + out.x - (0.01 + shifts.get(inner)!.x);
  assert.ok(gap >= PIECE_GAP && gap < PIECE_GAP + 0.001, `${gap * 1000} mm clear`);
  disposeBoxes([inner, outer, far]);
});

test('a piece still blocked PIECE_REACH further joins what blocks it', () => {
  const a = box(0.08, 0);
  const b = box(0.08, 0.01);
  const far = box(0.01, -0.15);
  const shifts = alone([a, b, far]);
  close(shifts.get(a)!, shifts.get(b)!, 'they move as one');
  assert.ok(shifts.get(a)!.x > 0 && shifts.get(far)!.x < 0, 'the pieces still part');
  disposeBoxes([a, b, far]);
});

test('a piece in the hollow of another moves on its own, though their boxes nest', () => {
  const ring = new Mesh(new TorusGeometry(0.02, 0.005, 16, 48));
  ring.geometry.boundsTree = new MeshBVH(ring.geometry);
  const core = box(0.004, 0.003);
  const far = box(0.01, -0.1);
  assert.ok(restBox(ring).containsBox(restBox(core)));
  const shifts = alone([ring, core, far]);
  // The pieces span x from −105 to 25 mm, so the deep centre is at −40 mm.
  close(shifts.get(core)!, new Vector3(0.043 * DEEP_SPREAD, 0, 0), 'it moves its own share', 1e-9);
  close(shifts.get(ring)!, new Vector3(0.04 * DEEP_SPREAD, 0, 0), 'the ring moves its own', 1e-9);
  disposeBoxes([ring, core, far]);
});

test('a piece inside another leaves it along its own direction', () => {
  const outer = box(0.03, 0);
  const inner = box(0.004, 0.002);
  const far = box(0.01, -0.1);
  const shifts = alone([outer, inner, far]);
  // At rest the inner box's near face is at x = 0 and the outer box's far face at 15 mm.
  const clear = shifts.get(inner)!.x - shifts.get(outer)!.x - 0.015;
  assert.ok(clear >= PIECE_GAP, `${clear * 1000} mm clear`);
  assert.ok(shifts.get(inner)!.y === 0 && shifts.get(inner)!.z === 0, 'on its own direction');
  disposeBoxes([outer, inner, far]);
});

test('a structure one side alone has holds nothing to the other side', () => {
  const left = box(0.08, -0.06);
  const right = box(0.08, 0.06);
  // Too deep in the left one to clear it within PIECE_REACH.
  const lone = box(0.08, -0.07);
  const shifts = deepShifts([[left], [right], [lone]], [1, 0, null]);
  close(shifts.get(lone)!, shifts.get(left)!, 'it travels with the neighbour it interlocks');
  assert.ok(shifts.get(left)!.x < 0 && shifts.get(right)!.x > 0, 'the sides still part');
  disposeBoxes([left, right, lone]);
});

test.each(['cdmd', 'mni152'])(
  'on %s, a structure drawn in parts moves whole, and the two sides part',
  async (anatomy) => {
    const brain = new BrainAtlas(readManifest(anatomy), publishedLoader(modelDirectory(anatomy)));
    await brain.initialize(ATLAS);
    for (const detail of ['aseg', 'nextbrain', 'learning']) {
      await brain.setDetail(detail);
      at(1000);
      brain.setExploded(true);
      brain.stepExplode(Number.MAX_SAFE_INTEGER);
      const drawn = new Map(
        brain.layers.get(detail)!.meshes.map((mesh) => [mesh.userData['region_id'], mesh]),
      );
      /** Where a unit is drawn: its own surface, or the parts this level draws it in. */
      const shiftsOf = (unit: string) =>
        [unit, ...(brain.regions.get(unit)!.constituent_regions ?? [])].flatMap((id) => {
          const mesh = drawn.get(id);
          return mesh ? [drawnShift(mesh)] : [];
        });
      let inParts = 0;
      for (const unit of brain.regions.values()) {
        const [first, ...rest] = shiftsOf(unit.id);
        for (const shift of rest) close(shift, first!, `${detail}: a part of ${unit.id}`);
        if (rest.length) inParts += 1;
      }
      const least = { aseg: 3, nextbrain: 25, learning: 0 }[detail]!;
      assert.ok(inParts >= least, `${detail}: ${inParts} units drawn in parts`);
      const [left] = shiftsOf('learning:left:thalamus');
      const [right] = shiftsOf('learning:right:thalamus');
      if (left && right) {
        assert.ok(
          left.x < -0.005 && right.x > 0.005,
          `${detail}: thalami at ${left.x}, ${right.x}`,
        );
      }
      brain.setExploded(false);
      brain.stepExplode(Number.MAX_SAFE_INTEGER);
    }
    brain.dispose();
  },
  120_000,
);

test.each(['cdmd', 'mni152'])(
  'on %s, what travels together on one side travels together on the other',
  async (anatomy) => {
    const brain = new BrainAtlas(readManifest(anatomy), publishedLoader(modelDirectory(anatomy)));
    await brain.initialize(ATLAS);
    for (const detail of ['aseg', 'nextbrain', 'learning']) {
      await brain.setDetail(detail);
      at(1000);
      brain.setExploded(true);
      brain.stepExplode(Number.MAX_SAFE_INTEGER);
      const lateral = new Map<string, Mesh>();
      for (const mesh of brain.layers.get(detail)!.meshes) {
        const region = brain.regions.get(mesh.userData['region_id'] as string)!;
        if (region.hemisphere !== 'left' && region.hemisphere !== 'right') continue;
        lateral.set(`${labelOf(region)!.name}|${region.hemisphere}`, mesh);
      }
      const pairs = [...lateral].flatMap(([key, mesh]) => {
        const [name, side] = key.split('|');
        const mirror = lateral.get(`${name}|${side === 'left' ? 'right' : 'left'}`);
        return mirror ? [[mesh, mirror] as const] : [];
      });
      assert.ok(pairs.length >= 20, `${detail}: ${pairs.length} paired structures`);
      const together = (a: Mesh, b: Mesh) => drawnShift(a).distanceTo(drawnShift(b)) < 1e-12;
      for (const [a, mirrorA] of pairs) {
        for (const [b, mirrorB] of pairs) {
          assert.equal(
            together(a, b),
            together(mirrorA, mirrorB),
            `${detail}: ${a.userData['region_id']} and ${b.userData['region_id']}`,
          );
        }
      }
      brain.setExploded(false);
      brain.stepExplode(Number.MAX_SAFE_INTEGER);
    }
    brain.dispose();
  },
  120_000,
);

test('the brain’s left–right axis is the scan’s x turned as the head lay, and the frame turns x onto it', () => {
  const cortex = meshes(ATLAS);
  const side = (hemisphere: string) =>
    cortex.filter((mesh) => mesh.userData['hemisphere'] === hemisphere);
  const axis = leftRightAxis(side('left'), side('right'));
  // World y is superior and z posterior: the right hemisphere lies lower and further back.
  assert.ok(Math.abs(degrees(Math.atan2(-axis.y, axis.x)) - 2.61) < 0.05, 'roll');
  assert.ok(Math.abs(degrees(Math.atan2(axis.z, axis.x)) - 1.87) < 0.05, 'yaw');
  close(new Vector3(1, 0, 0).applyQuaternion(model.anatomicalFrame), axis, 'the frame', 1e-12);
});

test('each hemisphere slides whole along the brain’s own axis, only far enough to clear the internal anatomy', () => {
  explodeNow();
  const axis = new Vector3(1, 0, 0).applyQuaternion(model.anatomicalFrame);
  for (const side of ['left', 'right'] as const) {
    const halves = meshes(ATLAS).filter((mesh) => mesh.userData['hemisphere'] === side);
    const shift = drawnShift(halves[0]!);
    for (const mesh of halves)
      close(drawnShift(mesh), shift, `${side}: the hemisphere moves whole`);
    assert.ok(shift.clone().cross(axis).length() < 1e-12, `${side} moves along the axis`);
    assert.ok((side === 'left' ? -1 : 1) * shift.dot(axis) > 0, `${side} moves outward`);
  }
  assertHemispheresClear();
});

test('a structure is moved, never reshaped', () => {
  const mesh = meshes(ATLAS)[0]!;
  const vertices = Array.from(mesh.geometry.attributes['position']!.array);
  explodeNow();
  mesh.updateWorldMatrix(true, false);
  const linear = mesh.matrixWorld.elements.filter((_, index) => index < 12);
  assert.deepEqual(linear, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
  assert.deepEqual(Array.from(mesh.geometry.attributes['position']!.array), vertices);
});

test('a change of mind turns the pieces where they are, and they never pass where they are going', () => {
  const mesh = meshes(ATLAS).find((m) => m.userData['hemisphere'] === 'left')!;
  at(1000);
  model.setExploded(true);
  const full = new Vector3().setFromMatrixPosition(model.settledMatrixWorld(mesh)).x;
  const share = (now: number) => {
    model.stepExplode(now);
    return drawnShift(mesh).x / full;
  };
  assert.equal(Math.abs(share(1000)), 0, 'it starts where it was drawn');
  let last = 0;
  for (let now = 1016; now <= 1144; now += 16) {
    const next = share(now);
    assert.ok(next > last && next < 1, `out at ${now} ms: ${next}`);
    last = next;
  }
  at(1144);
  model.setExploded(false);
  assert.equal(share(1144), last, 'the turn does not jump');
  let frames = 0;
  for (let now = 1160; model.stepExplode(now); now += 16) {
    const next = drawnShift(mesh).x / full;
    assert.ok(next <= last && next >= 0, `back at ${now} ms: ${next}`);
    last = next;
    frames += 1;
  }
  assert.equal(Math.abs(drawnShift(mesh).x), 0, 'it arrives exactly');
  assert.ok(frames < 60, `the way back took ${frames} frames`);
});

test('asked again on its way, the explode goes on exactly as it was going', () => {
  const mesh = meshes(ATLAS)[0]!;
  const run = (repeatAt: number | null) => {
    model.setExploded(false);
    model.stepExplode(Number.MAX_SAFE_INTEGER);
    at(1000);
    model.setExploded(true);
    return [1050, 1100, 1150, 1200, 1250].map((now) => {
      if (now === repeatAt) {
        at(now);
        model.setExploded(true);
      }
      model.stepExplode(now);
      return drawnShift(mesh).x;
    });
  };
  const straight = run(null);
  run(1100).forEach((x, frame) =>
    assert.ok(
      Math.abs(x - straight[frame]!) < 1e-9,
      `frame ${frame}: ${x} is not ${straight[frame]}`,
    ),
  );
});

test('under reduced motion the brain parts with the next frame, with no way between', () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }));
  const mesh = meshes(ATLAS)[0]!;
  at(1000);
  model.setExploded(true);
  // A dissolve copies the frame on screen now, so the anatomy is still where it was drawn.
  assert.equal(drawnShift(mesh).length(), 0);
  assert.equal(model.stepExplode(1000), true, 'the next frame moves it');
  const settled = new Vector3().setFromMatrixPosition(model.settledMatrixWorld(mesh));
  close(drawnShift(mesh), settled, 'parted');
  assert.ok(settled.length() > 0);
  assert.equal(model.stepExplode(1016), false, 'nothing is left to move');
});

test('the layout is measured before the move starts, so its cost takes nothing off the way', async () => {
  await model.setDetail('aseg');
  let clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const measure = MeshBVH.prototype.bvhcast;
  vi.spyOn(MeshBVH.prototype, 'bvhcast').mockImplementation(function (this: MeshBVH, ...args) {
    clock += 1;
    return measure.apply(this, args);
  });
  const mesh = meshes(ATLAS)[0]!;
  model.setExploded(true);
  // The toggle frames the brain where it is going, which reads the layout.
  model.settledMatrixWorld(mesh);
  assert.ok(clock > 1000, 'this level had still to be laid out');
  model.stepExplode(clock);
  assert.equal(drawnShift(mesh).length(), 0, 'the first frame draws the brain still assembled');
});

test('framing reads where the pieces are going before they move', () => {
  at(1000);
  model.setExploded(true);
  const mesh = meshes(ATLAS)[0]!;
  assert.equal(drawnShift(mesh).length(), 0);
  const settled = new Vector3().setFromMatrixPosition(model.settledMatrixWorld(mesh));
  model.stepExplode(Number.MAX_SAFE_INTEGER);
  close(settled, drawnShift(mesh), 'the settled place is where it arrives');
});

test('a cut, a region lookup and a pick still read the measured anatomy', () => {
  explodeNow();
  const mesh = meshes(ATLAS)[0]!;
  const rest = restBox(mesh);
  assert.ok(drawnShift(mesh).length() > 0.005, 'the cortical parcel moved outward');
  const source = solidSource(mesh);
  close(new Vector3().setFromMatrixPosition(source.matrixWorld), new Vector3(), 'its cut source');
  const dentate = 'learning:left:dentate';
  const anchor = model.anchorOf(dentate)!;
  assert.ok(restBox(meshOf(dentate)).containsPoint(rasToWorld(anchor)));
  assert.equal(regionAt(meshes(model.settings.detail), anchor), dentate);
  // Aim through a real surface vertex so the test does not assume a parcel contains its box centre.
  const vertex = new Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position'), 0);
  const normal = new Vector3().fromBufferAttribute(mesh.geometry.getAttribute('normal'), 0);
  const drawn = vertex.clone().applyMatrix4(mesh.matrixWorld);
  const ray = new Raycaster(drawn.clone().addScaledVector(normal, 0.01), normal.negate());
  const hit = model.nearestHit(ray, [mesh]);
  assert.ok(hit, 'the drawn cortical parcel is hit');
  assert.ok(!rest.containsPoint(hit.point));
  const point = anatomicalPoint(hit);
  assert.ok(rest.clone().expandByScalar(1e-9).containsPoint(point), `${worldToRas(point)} mm`);
});

test('a cut opens on the brain put back at once', () => {
  explodeNow();
  model.setCutState({ atlas: ATLAS, active: true });
  assert.equal(model.settings.exploded, false);
  assert.equal(model.stepExplode(2000), false, 'nothing is left to move');
  for (const mesh of [...meshes(ATLAS), ...meshes(model.settings.detail)]) {
    assert.equal(drawnShift(mesh).length(), 0, mesh.userData['region_id']);
  }
});

test('ATLAS-10 a detail level released and loaded again is exploded on its own meshes', async () => {
  const thalamus = () =>
    meshes('learning').find(
      (mesh) => labelOf(model.regions.get(mesh.userData['region_id'])!)!.group === 'Diencephalon',
    )!;
  const before = thalamus();
  explodeNow();
  assert.ok(drawnShift(before).length() > 0);
  model.setExploded(false);
  model.stepExplode(Number.MAX_SAFE_INTEGER);
  await model.setDetail('aseg');
  await model.setDetail('nextbrain');
  await model.setDetail('learning');
  assert.notEqual(thalamus(), before, 'released, and loaded again');
  explodeNow();
  assert.ok(drawnShift(thalamus()).length() > 0, 'the explode lays out the meshes loaded again');
  assertHemispheresClear();
}, 120_000);

test('a cord loaded while exploded retains its connection to the brainstem', async () => {
  explodeNow();
  for (const layer of model.manifest.supplemental_layers ?? []) {
    await model.ensureSupplementalLayer(layer.id);
  }
  for (const detail of model.manifest.detail_levels) {
    await model.setDetail(detail.id);
    assertHemispheresClear();
    // A part travels as the unit holding it, so the brainstem is what no other system's unit holds.
    const units = [...model.regions.values()];
    const stem = meshes(detail.id).find((mesh) => {
      const id = mesh.userData['region_id'] as string;
      const whole = units.find((unit) => unit.constituent_regions?.includes(id));
      return labelOf(whole ?? model.regions.get(id)!, 'en')!.group === 'Brainstem';
    })!;
    const cord = model.manifest.supplemental_layers!.flatMap((layer) => meshes(layer.id));
    assertDeepPiecesClear([...meshes(detail.id), ...cord]);
    for (const mesh of cord) {
      close(drawnShift(mesh), drawnShift(stem), 'the cord stays connected to the brainstem');
    }
  }
});
