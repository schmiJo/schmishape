// What needn't be drawn of a model with many parts: those outside the view, and the edges of those too small to make out.
import type { MeshData } from '../engine/client';
import type { Camera } from './camera';

/** Where each part's triangles and lines are in a mesh that has them part after part, and how much room it takes up. */
export interface PartRuns {
  /** Where each part starts in the indices, in the line segments and in the vertices, and at the end where the last one stops. The vertices only for a mesh put together from parts. */
  indices: Uint32Array; segments: Uint32Array; vertices?: Uint32Array;
  /** Six numbers each: the box round its faces and edges, low corner first. */
  boxes: Float64Array;
  /** How large it is, corner to corner, however it's turned. */
  sizes: Float32Array;
}
/** A stretch of the indices or segments. */
export interface Run { start: number; count: number }

/** With fewer parts than this a model is drawn whole. */
const MANY = 24;
/** A part this many pixels across or smaller has no edges drawn, as they'd be all there is to see of it. From there on they come in little by little, and at the second size they're all there. */
export const FADE = [4, 12] as const;
/** More stretches than this at once cost more than drawing some of what's between them. */
const MOST = 96;

const known = new WeakMap<MeshData, PartRuns | null>();
/** Says where the parts are in a mesh, by whoever put it together. */
export const giveRuns = (m: MeshData, runs: PartRuns) => void known.set(m, runs);

/** Which parts of a mesh are somewhere else than in the one before it, which is the same but for that. The one before is held weakly, or every mesh of a long drag would stay in memory. */
const moved = new WeakMap<MeshData, { was: WeakRef<MeshData>; parts: number[] }>();
export const sayMoved = (m: MeshData, was: MeshData, parts: number[]) => void moved.set(m, { was: new WeakRef(was), parts });
export const movedSince = (m: MeshData, was: MeshData) => { const x = moved.get(m); return x?.was.deref() === was ? x.parts : null; };

/** Where a mesh's parts are, or null when it has few, or its triangles or lines don't go part by part. */
export function runsOf(m: MeshData): PartRuns | null {
  if (m.parts.length < MANY) return null;
  let runs = known.get(m);
  if (runs === undefined) known.set(m, (runs = findRuns(m)));
  return runs;
}

function findRuns(m: MeshData): PartRuns | null {
  const n = m.parts.length;
  const ofFace = new Int32Array(m.faces).fill(-1), ofEdge = new Int32Array(m.edges).fill(-1);
  m.parts.forEach((p, i) => { for (const f of p.faces) ofFace[f] = i; for (const e of p.edges) ofEdge[e] = i; });
  /** Where each part starts, going through `count` things of which each belongs to one, or null when they're mixed. */
  const starts = (count: number, step: number, of: (k: number) => number) => {
    const out = new Uint32Array(n + 1).fill(count);
    out[0] = 0;
    let part = 0;
    for (let k = 0; k < count; k += step) {
      const p = of(k);
      if (p === part) continue;
      if (!(p > part)) return null;
      while (part < p) out[++part] = k;
    }
    return out;
  };
  const indices = starts(m.indices.length, 3, (k) => ofFace[m.faceIds[m.indices[k]]]);
  const segments = indices && starts(m.segmentIds.length, 1, (k) => ofEdge[m.segmentIds[k]]);
  if (!indices || !segments) return null;
  const boxes = emptyBoxes(n), sizes = new Float32Array(n);
  for (let v = 0; v < m.faceIds.length; v++) {
    const p = ofFace[m.faceIds[v]];
    if (p >= 0) widen(boxes, p, m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]);
  }
  for (let p = 0; p < n; p++) {
    for (let k = segments[p] * 6; k < segments[p + 1] * 6; k += 3) widen(boxes, p, m.segments[k], m.segments[k + 1], m.segments[k + 2]);
    const o = p * 6;
    sizes[p] = Math.max(0, Math.hypot(boxes[o + 3] - boxes[o], boxes[o + 4] - boxes[o + 1], boxes[o + 5] - boxes[o + 2]));
  }
  return { indices, segments, boxes, sizes };
}

export function emptyBoxes(n: number) {
  const b = new Float64Array(n * 6);
  for (let i = 0; i < b.length; i++) b[i] = i % 6 < 3 ? Infinity : -Infinity;
  return b;
}
export function widen(b: Float64Array, part: number, x: number, y: number, z: number) {
  const o = part * 6;
  if (x < b[o]) b[o] = x;
  if (y < b[o + 1]) b[o + 1] = y;
  if (z < b[o + 2]) b[o + 2] = z;
  if (x > b[o + 3]) b[o + 3] = x;
  if (y > b[o + 4]) b[o + 4] = y;
  if (z > b[o + 5]) b[o + 5] = z;
}

/** Which parts reach into the view, 1 for each that does. `dpr` is how many of the picture's pixels go into one of the view's. */
export function inView(runs: PartRuns, cam: Camera, dpr: number): Uint8Array {
  const { boxes: b } = runs, n = runs.sizes.length, out = new Uint8Array(n);
  const r = cam.right(), u = cam.up(), t = cam.target;
  // Lines are drawn wider than they are, and when picking by up to ten pixels.
  const pad = (8 + 4 / dpr) * cam.worldPerPixel;
  const halfH = cam.halfH + pad, halfW = cam.halfH * (cam.width / cam.height) + pad;
  const [arx, ary, arz] = r.map(Math.abs), [aux, auy, auz] = u.map(Math.abs);
  for (let i = 0, o = 0; i < n; i++, o += 6) {
    const x = (b[o] + b[o + 3]) / 2 - t[0], y = (b[o + 1] + b[o + 4]) / 2 - t[1], z = (b[o + 2] + b[o + 5]) / 2 - t[2];
    const hx = (b[o + 3] - b[o]) / 2, hy = (b[o + 4] - b[o + 1]) / 2, hz = (b[o + 5] - b[o + 2]) / 2;
    // A part with nothing in it has no box, and isn't in view.
    if (Math.abs(x * r[0] + y * r[1] + z * r[2]) - (hx * arx + hy * ary + hz * arz) <= halfW
      && Math.abs(x * u[0] + y * u[1] + z * u[2]) - (hx * aux + hy * auy + hz * auz) <= halfH) out[i] = 1;
  }
  return out;
}

/** The stretches of `starts` with the parts that are wanted in them. Now and then what's between two goes along, when that's cheaper than starting anew. */
export function gather(starts: Uint32Array, wanted: Uint8Array, near: number): Run[] {
  for (let gap = near; ; gap *= 4) {
    const out: Run[] = [];
    let end = -1;
    for (let i = 0; i < wanted.length; i++) {
      if (!wanted[i] || starts[i + 1] === starts[i]) continue;
      if (end >= 0 && starts[i] - end <= gap) out[out.length - 1].count = starts[i + 1] - out[out.length - 1].start;
      else out.push({ start: starts[i], count: starts[i + 1] - starts[i] });
      end = starts[i + 1];
    }
    if (out.length <= MOST) return out;
  }
}
