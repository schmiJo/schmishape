import type { MeshData } from '../engine/client';
import { emptyBoxes, giveRuns, sayMoved, widen } from '../viewport/cull';
import type { V3 } from '../viewport/math';
import type { PartMesh } from './parts';
import type { Pose } from './solver';

export interface Baked {
  mesh: MeshData;
  /** Where each instance's faces and edges start in the merged numbering. */
  faceBase: number[];
  edgeBase: number[];
  /** What it was made of, with where each part's vertices, triangles and lines start. */
  items: { part: PartMesh; pose: Pose }[];
  starts: { vertices: Uint32Array; indices: Uint32Array; segments: Uint32Array };
  /** The boxes round each part's faces, and round its faces and edges. */
  solid: Float64Array;
  boxes: Float64Array;
}

/**
 * All the instances as one mesh, in world coordinates, which needs nothing new from the renderer. Picking and
 * highlighting number faces and edges across the whole, so each instance is given a range of numbers.
 *
 * With `was`, the one before it, only the parts that have moved since are put in place again, and the rest is copied.
 */
export function bakeParts(items: { part: PartMesh; pose: Pose }[], was?: Baked | null): Baked {
  const n = items.length;
  let again: number[] | null = null;
  if (was && n === was.items.length && items.every(({ part }, k) => part === was.items[k].part && part.color === was.mesh.parts[k].color && part.tint === was.mesh.parts[k].tint)) {
    again = items.flatMap(({ pose: { p, q } }, k) => { const a = was.items[k].pose; return p.every((v, c) => v === a.p[c]) && q.every((v, c) => v === a.q[c]) ? [] : [k]; });
    // Past half of them, making it all anew is as quick.
    if (again.length * 2 > n) again = null;
  }
  // A pose may be changed where it is, so what it was is kept apart.
  const kept = items.map(({ part, pose }) => ({ part, pose: { p: [...pose.p] as Pose['p'], q: [...pose.q] as Pose['q'] } }));
  if (was && again) {
    const { mesh: old, starts } = was;
    const positions = old.positions.slice(), normals = old.normals.slice(), segments = old.segments.slice(), solid = was.solid.slice(), boxes = was.boxes.slice();
    for (const k of again) place(items[k], k, starts, positions, normals, segments, solid, boxes);
    const mesh: MeshData = { ...old, positions, normals, segments, ...boundsOf(solid) };
    giveRuns(mesh, { ...starts, boxes, sizes: sizesOf(items) });
    sayMoved(mesh, old, again);
    return { ...was, mesh, items: kept, solid, boxes };
  }
  const starts = { vertices: new Uint32Array(n + 1), indices: new Uint32Array(n + 1), segments: new Uint32Array(n + 1) };
  items.forEach(({ part }, k) => {
    starts.vertices[k + 1] = starts.vertices[k] + part.faceIds.length;
    starts.indices[k + 1] = starts.indices[k] + part.indices.length;
    starts.segments[k + 1] = starts.segments[k] + part.segmentIds.length;
  });
  const positions = new Float32Array(starts.vertices[n] * 3), normals = new Float32Array(starts.vertices[n] * 3), faceIds = new Uint32Array(starts.vertices[n]);
  const indices = new Uint32Array(starts.indices[n]);
  const segments = new Float32Array(starts.segments[n] * 6), segmentIds = new Uint32Array(starts.segments[n]);
  const solid = emptyBoxes(n), boxes = emptyBoxes(n);
  const parts: MeshData['parts'] = [];
  const faceBase: number[] = [], edgeBase: number[] = [];
  let f = 0, e = 0;
  items.forEach((item, k) => {
    const { part } = item, v = starts.vertices[k], i = starts.indices[k], s = starts.segments[k];
    place(item, k, starts, positions, normals, segments, solid, boxes);
    for (let j = 0; j < part.faceIds.length; j++) faceIds[v + j] = part.faceIds[j] + f;
    for (let j = 0; j < part.indices.length; j++) indices[i + j] = part.indices[j] + v;
    for (let j = 0; j < part.segmentIds.length; j++) segmentIds[s + j] = part.segmentIds[j] + e;
    faceBase.push(f);
    edgeBase.push(e);
    parts.push({ name: `instance ${k}`, sheet: part.sheet, color: part.color, tint: part.tint, faces: part.faces.map((_, j) => f + j), edges: part.edges.map((_, j) => e + j) });
    f += part.faces.length;
    e += part.edges.length;
  });
  const mesh: MeshData = { positions, normals, faceIds, indices, segments, segmentIds, faces: f, edges: e, parts, ...boundsOf(solid) };
  giveRuns(mesh, { ...starts, boxes, sizes: sizesOf(items) });
  return { mesh, faceBase, edgeBase, items: kept, starts, solid, boxes };
}

/** Puts one part's points where it stands, into the arrays of them all, with the boxes round it. */
function place({ part, pose }: { part: PartMesh; pose: Pose }, at: number, starts: Baked['starts'], positions: Float32Array, normals: Float32Array, segments: Float32Array, solid: Float64Array, boxes: Float64Array) {
  const [x, y, z, w] = pose.q;
  // The rotation as a matrix, which is what a lot of points want.
  const m00 = 1 - 2 * (y * y + z * z), m01 = 2 * (x * y - z * w), m02 = 2 * (x * z + y * w);
  const m10 = 2 * (x * y + z * w), m11 = 1 - 2 * (x * x + z * z), m12 = 2 * (y * z - x * w);
  const m20 = 2 * (x * z - y * w), m21 = 2 * (y * z + x * w), m22 = 1 - 2 * (x * x + y * y);
  const [tx, ty, tz] = pose.p, box = at * 6;
  for (let c = 0; c < 6; c++) solid[box + c] = c < 3 ? Infinity : -Infinity;
  for (let k = 0, o = starts.vertices[at] * 3; k < part.faceIds.length * 3; k += 3, o += 3) {
    const a = part.positions[k], b = part.positions[k + 1], c = part.positions[k + 2];
    const px = m00 * a + m01 * b + m02 * c + tx, py = m10 * a + m11 * b + m12 * c + ty, pz = m20 * a + m21 * b + m22 * c + tz;
    positions[o] = px;
    positions[o + 1] = py;
    positions[o + 2] = pz;
    widen(solid, at, px, py, pz);
    const na = part.normals[k], nb = part.normals[k + 1], nc = part.normals[k + 2];
    normals[o] = m00 * na + m01 * nb + m02 * nc;
    normals[o + 1] = m10 * na + m11 * nb + m12 * nc;
    normals[o + 2] = m20 * na + m21 * nb + m22 * nc;
  }
  for (let c = 0; c < 6; c++) boxes[box + c] = solid[box + c];
  for (let k = 0, o = starts.segments[at] * 6; k < part.segmentIds.length * 6; k += 3, o += 3) {
    const a = part.segments[k], b = part.segments[k + 1], c = part.segments[k + 2];
    const px = m00 * a + m01 * b + m02 * c + tx, py = m10 * a + m11 * b + m12 * c + ty, pz = m20 * a + m21 * b + m22 * c + tz;
    segments[o] = px;
    segments[o + 1] = py;
    segments[o + 2] = pz;
    widen(boxes, at, px, py, pz);
  }
}

/** The box round all the parts' own. */
function boundsOf(boxes: Float64Array) {
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let o = 0; o < boxes.length; o += 6) for (let c = 0; c < 3; c++) {
    if (boxes[o + c] < min[c]) min[c] = boxes[o + c];
    if (boxes[o + 3 + c] > max[c]) max[c] = boxes[o + 3 + c];
  }
  return { min, max };
}

/** From a part's own box, so that turning it doesn't change its size. */
const sizesOf = (items: { part: PartMesh }[]) => Float32Array.from(items, ({ part: { min, max } }) => Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 0);

/** Which item a merged number belongs to. */
export function ownerOf(bases: number[], id: number) {
  let lo = 0, hi = bases.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bases[mid] <= id) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}
