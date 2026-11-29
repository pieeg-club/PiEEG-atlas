import { Box3, DoubleSide, Matrix4, Ray, Vector3 } from 'three';
import type { IUniform, Material, Mesh, Object3D } from 'three';
import type { MeshBVH } from 'three-mesh-bvh';

/**
 * Deep pieces move out along their own directions from the centre, each as far as it must to clear
 * the pieces inside it. The hemispheres open along the brain's own left–right axis just far enough to
 * clear them. Every structure keeps its measured shape.
 *
 * Whatever reads the anatomy (a cut, a region lookup, the scan or a map sampled on a surface, a
 * picked coordinate) reads `anatomicalMatrixWorld`, never where the structure is drawn.
 */

/** Clearance, in metres, between an opened hemisphere and the internal anatomy. */
export const HEMISPHERE_GAP = 0.003;

/** Every internal piece moves at least 60% of its centre's offset, without scaling its surface. */
export const DEEP_SPREAD = 0.6;

/** Clearance, in metres, an internal piece keeps from the pieces inside it, along its way out. */
export const PIECE_GAP = 0.002;

/** How much further, in metres, a piece may travel along its way to clear the pieces inside it. */
export const PIECE_REACH = 0.03;

/** The step, in metres, a blocked piece moves out by. */
const PIECE_STEP = 0.001;

interface Entry {
  mesh: Mesh;
  box: Box3;
  matrix: Matrix4;
  inverse: Matrix4;
}

interface Piece {
  /** Changes when the piece takes in another, so what was measured of it before is not reused. */
  id: number;
  groups: number[];
  entries: Entry[];
  box: Box3;
}

/**
 * Move each internal piece along its box centre's direction from the deep centre: `DEEP_SPREAD` of its
 * offset, then further in `PIECE_STEP`s until it stands `PIECE_GAP` clear of every piece placed before
 * it. Pieces are placed from the centre out, a group and its mirror image together and equally far, so
 * both sides part alike. A piece still blocked `PIECE_REACH` further joins its blocker, their mirror
 * images join too, and the layout starts again. `mirrors[i]` is group i's counterpart on the other
 * side, i itself for a midline group, and null for a structure one side alone has. No piece leaves its
 * own direction, and the caller caches this layout between frames.
 */
export function deepShifts(
  groups: readonly (readonly Mesh[])[],
  mirrors: readonly (number | null)[],
): Map<Mesh, Vector3> {
  if (mirrors.length !== groups.length || mirrors.some((m, i) => m !== null && mirrors[m] !== i)) {
    throw new Error("A group's mirror image must mirror it back.");
  }
  let ids = 0;
  const pieces: Piece[] = groups.map((meshes, index) => {
    const entries = meshes.map((mesh) => {
      const matrix = anatomicalMatrixWorld(mesh);
      return { mesh, box: restBox(mesh), matrix, inverse: matrix.clone().invert() };
    });
    return {
      id: ids++,
      groups: [index],
      entries,
      box: entries.reduce((box, entry) => box.union(entry.box), new Box3()),
    };
  });
  const join = (a: Piece, b: Piece) => {
    a.id = ids++;
    a.groups.push(...b.groups);
    a.entries.push(...b.entries);
    a.box.union(b.box);
    pieces.splice(pieces.indexOf(b), 1);
  };
  const pieceOf = (group: number) => pieces.find((piece) => piece.groups.includes(group))!;
  const joinMirrors = () => {
    for (const piece of pieces.slice()) {
      if (!pieces.includes(piece)) continue;
      const [first, ...rest] = new Set(
        piece.groups.flatMap((group) => {
          const mirror = mirrors[group]!;
          return mirror === null ? [] : [pieceOf(mirror)];
        }),
      );
      for (const other of rest) join(first!, other);
    }
  };
  const partnerOf = (piece: Piece) => {
    const mirror = piece.groups
      .map((group) => mirrors[group]!)
      .find((m): m is number => m !== null && !piece.groups.includes(m));
    return mirror === undefined ? null : pieceOf(mirror);
  };
  const centre = pieces
    .reduce((box, piece) => box.union(piece.box), new Box3())
    .getCenter(new Vector3());
  // A pass after a join asks again most of what the pass before asked.
  const known = new Map<string, boolean>();
  const crosses = (a: Piece, b: Piece, delta: Vector3) => {
    const key = `${a.id} ${b.id} ${delta.x} ${delta.y} ${delta.z}`;
    let result = known.get(key);
    if (result === undefined) known.set(key, (result = collides(a, b, delta)));
    return result;
  };
  for (;;) {
    const result = layOut(pieces, centre, partnerOf, crosses);
    if (result instanceof Map) {
      const shifts = new Map<Mesh, Vector3>();
      for (const [piece, shift] of result) {
        for (const { mesh } of piece.entries) shifts.set(mesh, shift);
      }
      return shifts;
    }
    join(...result);
    joinMirrors();
  }
}

/** One pass of `deepShifts`: every piece's shift, or a piece that cannot clear and what blocks it. */
function layOut(
  pieces: readonly Piece[],
  centre: Vector3,
  partnerOf: (piece: Piece) => Piece | null,
  collides: (a: Piece, b: Piece, delta: Vector3) => boolean,
): Map<Piece, Vector3> | [Piece, Piece] {
  const offsets = new Map(pieces.map((p) => [p, p.box.getCenter(new Vector3()).sub(centre)]));
  const order = [...pieces].sort((a, b) => offsets.get(a)!.length() - offsets.get(b)!.length());
  const placed = new Map<Piece, Vector3>();
  const gapSteps = Math.round(PIECE_GAP / PIECE_STEP);
  const reachSteps = Math.round(PIECE_REACH / PIECE_STEP);
  for (const piece of order) {
    if (placed.has(piece)) continue;
    const partner = partnerOf(piece);
    const movers = (partner ? [piece, partner] : [piece]).map((mover) => {
      const offset = offsets.get(mover)!;
      return {
        mover,
        base: offset.clone().multiplyScalar(DEEP_SPREAD),
        way: offset.clone().normalize(),
      };
    });
    const shiftAt = (index: number, step: number) =>
      movers[index]!.base.clone().addScaledVector(movers[index]!.way, step * PIECE_STEP);
    /** The mover `other` blocks at `step`, if any. */
    const blockedBy = (other: Piece, step: number): Piece | undefined => {
      if (other === partner) {
        return collides(piece, other, shiftAt(1, step).sub(shiftAt(0, step))) ? piece : undefined;
      }
      return movers.find(({ mover }, i) =>
        collides(other, mover, shiftAt(i, step).sub(placed.get(other)!)),
      )?.mover;
    };
    // A piece's own mirror image comes last, so a join keeps the sides apart where it can.
    const candidates = [...placed.keys(), ...(partner ? [partner] : [])];
    const blocked = new Map<number, boolean>();
    // The piece that blocked the last step most likely blocks the next, so it is asked first.
    let lastBlocker: Piece | null = null;
    const blockedAt = (step: number): boolean => {
      if (blocked.has(step)) return blocked.get(step)!;
      const blocker =
        lastBlocker && blockedBy(lastBlocker, step)
          ? lastBlocker
          : candidates.find((other) => other !== lastBlocker && blockedBy(other, step));
      if (blocker) lastBlocker = blocker;
      blocked.set(step, Boolean(blocker));
      return Boolean(blocker);
    };
    let step = 0;
    while (blockedAt(step) || blockedAt(step - gapSteps)) {
      if (++step <= reachSteps) continue;
      for (const at of [reachSteps, reachSteps - gapSteps]) {
        for (const other of candidates) {
          const mover = blockedBy(other, at);
          if (mover) return [mover, other];
        }
      }
      throw new Error('A blocked piece names no blocker.');
    }
    movers.forEach(({ mover }, index) => placed.set(mover, shiftAt(index, step)));
  }
  return placed;
}

const shiftedBox = new Box3();
const relative = new Matrix4();

/** Whether piece `b`, drawn `delta` from piece `a`, would cross `a`'s surfaces or lie inside them. */
function collides(a: Piece, b: Piece, delta: Vector3): boolean {
  if (!a.box.intersectsBox(shiftedBox.copy(b.box).translate(delta))) return false;
  for (const m of a.entries) {
    for (const n of b.entries) {
      shiftedBox.copy(n.box).translate(delta);
      if (!m.box.intersectsBox(shiftedBox)) continue;
      relative.makeTranslation(delta).premultiply(m.inverse).multiply(n.matrix);
      const crossing = (m.mesh.geometry.boundsTree as MeshBVH).bvhcast(
        n.mesh.geometry.boundsTree as MeshBVH,
        relative,
        { intersectsTriangles: (t1, t2) => t1.intersectsTriangle(t2) },
      );
      if (crossing) return true;
      // Without a crossing, a solid whose box nests in another's lies wholly inside it or outside it.
      if (m.box.containsBox(shiftedBox) && encloses(m, n, relative)) return true;
      if (shiftedBox.containsBox(m.box) && encloses(n, m, relative.clone().invert())) return true;
    }
  }
  return false;
}

/** Three rays off the axes, so a ray grazing an edge cannot decide alone. */
const PARITY_RAYS = [
  new Vector3(1, 0.13, 0.07).normalize(),
  new Vector3(-0.11, 1, 0.05).normalize(),
  new Vector3(0.09, -0.06, 1).normalize(),
];
const parityRay = new Ray();

/**
 * Whether `inner`'s surface lies inside `outer`'s closed surface, given one that crosses it nowhere:
 * most of `PARITY_RAYS` from one of its vertices meet `outer` an odd number of times. `toOuter` takes
 * `inner`'s mesh coordinates into `outer`'s.
 */
function encloses(outer: Entry, inner: Entry, toOuter: Matrix4): boolean {
  const vertex = new Vector3()
    .fromBufferAttribute(inner.mesh.geometry.getAttribute('position'), 0)
    .applyMatrix4(toOuter);
  const bvh = outer.mesh.geometry.boundsTree as MeshBVH;
  const odd = PARITY_RAYS.filter(
    (way) => bvh.raycast(parityRay.set(vertex, way), DoubleSide).length % 2 === 1,
  ).length;
  return odd >= 2;
}

/**
 * The brain's own left–right axis, a unit vector toward its right: from the left hemisphere's vertex
 * centroid to the right's. On CDMD it is world x turned 2.6° of roll and 1.9° of yaw; the head's rotation
 * in its FreeSurfer MNI305 affine gives 2.6° and 2.4°. Box centres missed that yaw by 2°.
 */
export function leftRightAxis(left: readonly Mesh[], right: readonly Mesh[]): Vector3 {
  const matrix = new Matrix4();
  const centroid = (meshes: readonly Mesh[]) => {
    const sum = new Vector3();
    let count = 0;
    for (const mesh of meshes) {
      const position = mesh.geometry.getAttribute('position');
      const mean = new Vector3();
      for (let i = 0; i < position.count; i++) {
        mean.x += position.getX(i);
        mean.y += position.getY(i);
        mean.z += position.getZ(i);
      }
      mean.divideScalar(position.count).applyMatrix4(anatomicalMatrixWorld(mesh, matrix));
      sum.addScaledVector(mean, position.count);
      count += position.count;
    }
    if (!count) throw new Error('A hemisphere holds no cortical vertices.');
    return sum.divideScalar(count);
  };
  return centroid(right).sub(centroid(left)).normalize();
}

/** A box's extent along a unit axis: the least and greatest projections of its corners. */
function extentAlong(box: Box3, axis: Vector3): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) {
        const along = x * axis.x + y * axis.y + z * axis.z;
        min = Math.min(min, along);
        max = Math.max(max, along);
      }
    }
  }
  return [min, max];
}

/**
 * Move each hemisphere outward only as far as needed to leave `HEMISPHERE_GAP` from the deep anatomy.
 */
export function hemisphereShifts(
  left: Box3,
  right: Box3,
  deep: Box3,
  axis: Vector3,
): { left: Vector3; right: Vector3 } {
  const [, leftMax] = extentAlong(left, axis);
  const [rightMin] = extentAlong(right, axis);
  const [deepMin, deepMax] = extentAlong(deep, axis);
  return {
    left: axis.clone().multiplyScalar(Math.min(0, deepMin - HEMISPHERE_GAP - leftMax)),
    right: axis.clone().multiplyScalar(Math.max(0, deepMax + HEMISPHERE_GAP - rightMin)),
  };
}

/** A mesh's box where the anatomy has it. */
export function restBox(mesh: Mesh): Box3 {
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!.clone().applyMatrix4(anatomicalMatrixWorld(mesh));
}

/**
 * The shift a material's mesh is drawn at, in world metres, as the uniform its shaders read: a
 * surface that samples the scan or a map subtracts it to sample where it lies in the anatomy. One
 * material per mesh, so the material carries it.
 */
export function explodeShift(material: Material): IUniform<Vector3> {
  return (material.userData['explodeShift'] ??= { value: new Vector3() }) as IUniform<Vector3>;
}

/** GLSL: the shift's uniform, declared once though the scan and a map both extend one material. */
export const EXPLODE_SHIFT_UNIFORM = `#ifndef EXPLODE_SHIFT
#define EXPLODE_SHIFT
uniform vec3 explodeShift;
#endif
`;

/** GLSL: a vertex's world position in the anatomy, wherever the explode draws it. */
export const ANATOMICAL_WORLD = '((modelMatrix * vec4(transformed, 1.0)).xyz - explodeShift)';

/**
 * Draw `mesh` moved by `shift` (world metres) on top of its own node transform, and record the shift
 * on its material. Its parents are identities (a glTF root, the atlas group), so the shift is world.
 */
export function shiftMesh(mesh: Mesh, shift: Vector3): void {
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  const elements = mesh.matrix.elements;
  elements[12] += shift.x;
  elements[13] += shift.y;
  elements[14] += shift.z;
  explodeShift(mesh.material as Material).value.copy(shift);
}

/** Where `mesh` lies in the anatomy: its world matrix without the explode's shift. */
export function anatomicalMatrixWorld(mesh: Mesh, target = new Matrix4()): Matrix4 {
  mesh.updateWorldMatrix(true, false);
  target.copy(mesh.matrixWorld);
  const shift = (mesh.material as Material).userData['explodeShift'] as
    IUniform<Vector3> | undefined;
  if (shift) {
    target.elements[12] -= shift.value.x;
    target.elements[13] -= shift.value.y;
    target.elements[14] -= shift.value.z;
  }
  return target;
}

/** Where a picked point lies in the anatomy: the point less the shift of the mesh it was found on. */
export function anatomicalPoint({
  point,
  object,
}: {
  point: Vector3;
  object?: Object3D | undefined;
}): Vector3 {
  const material = (object as Mesh | undefined)?.material as Material | undefined;
  const shift = material?.userData['explodeShift'] as IUniform<Vector3> | undefined;
  return shift ? point.clone().sub(shift.value) : point.clone();
}
