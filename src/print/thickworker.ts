// Measures how thick parts are off the page's thread, for the colors, and what's under the pointer. It keeps the parts it was
// given ready for the pointer, up to so many triangles, and says so if it no longer has one.
import type { V3 } from '../viewport/math';
import { solidOf, type PartShape, type Solid } from './solid';
import { probe, thicknessOf, type Field, type Probe } from './thickness';

export type ThickAsk =
  /** A mesh, and which of its faces make each part. Left out, all of it is one. */
  | { do: 'mesh'; mesh: PartShape; parts: { key: string; faces?: number[] }[] }
  /** `have` are the parts measured already, by what they look like: one that's the same isn't measured again. */
  | { do: 'measure'; key: string; places: number; have: string[] }
  | { do: 'probe'; key: string; from: V3; way: V3 }
  | { do: 'keep'; keys: string[] };
export interface Measured { like: string; field: Field | null; ms: number }
export interface Probed { gone: boolean; probe: Probe | null }

const MOST = 1_500_000;
const shapes = new Map<string, PartShape>(), solids = new Map<string, Solid>();

/** Each part's own triangles, in one go through the mesh, with its faces numbered from 0. */
function split(m: PartShape, parts: { key: string; faces?: number[] }[]) {
  if (parts.length === 1 && !parts[0].faces) return void shapes.set(parts[0].key, m);
  const owner = new Map<number, [number, number]>();
  parts.forEach((p, i) => p.faces?.forEach((f, k) => owner.set(f, [i, k])));
  const out = parts.map(() => ({ positions: [] as number[], normals: [] as number[], faceIds: [] as number[], indices: [] as number[] })), number = new Int32Array(m.faceIds.length).fill(-1);
  for (let i = 0; i < m.indices.length; i++) {
    const v = m.indices[i], o = owner.get(m.faceIds[v]);
    if (!o) continue;
    const s = out[o[0]];
    if (number[v] < 0) {
      number[v] = s.faceIds.length;
      s.faceIds.push(o[1]);
      for (let k = 0; k < 3; k++) { s.positions.push(m.positions[v * 3 + k]); s.normals.push(m.normals[v * 3 + k]); }
    }
    s.indices.push(number[v]);
  }
  parts.forEach((p, i) => shapes.set(p.key, out[i]));
}

/** The same for parts that are the same to the last bit, as those an edit didn't touch are. */
function likeOf(s: PartShape): string {
  let a = 0x811c9dc5, b = 5381;
  const word = new Float64Array(1), bits = new Uint32Array(word.buffer);
  for (const list of [s.positions, s.indices, s.faceIds, s.normals]) for (let i = 0; i < list.length; i++) {
    word[0] = list[i];
    a = Math.imul(a ^ bits[0] ^ Math.imul(bits[1], 0x9e3779b1), 0x01000193);
    b = (Math.imul(b, 33) + (bits[1] ^ (bits[0] >>> 7))) | 0;
  }
  return `${a >>> 0} ${b >>> 0} ${s.indices.length} ${s.positions.length}`;
}

function solid(key: string): Solid | null {
  const had = solids.get(key), shape = shapes.get(key);
  if (had) { solids.delete(key); solids.set(key, had); return had; }
  if (!shape) return null;
  const s = solidOf(shape);
  solids.set(key, s);
  let all = 0;
  for (const [k, x] of [...solids].reverse()) { all += x.count; if (all > MOST && k !== key) solids.delete(k); }
  return s;
}

self.onmessage = (e: MessageEvent<{ id: number; ask: ThickAsk }>) => {
  const { id, ask } = e.data;
  try {
    if (ask.do === 'mesh') split(ask.mesh, ask.parts);
    else if (ask.do === 'keep') { for (const m of [shapes, solids]) for (const k of m.keys()) if (!ask.keys.includes(k)) m.delete(k); }
    else if (ask.do === 'probe') {
      const s = solid(ask.key);
      self.postMessage({ id, result: { gone: !s, probe: s && probe(s, ask.from, ask.way) } satisfies Probed });
    } else {
      const t = performance.now(), shape = shapes.get(ask.key);
      if (!shape) throw new Error('its mesh is gone');
      const like = likeOf(shape), field = ask.have.includes(like) ? null : thicknessOf(solid(ask.key)!, ask.places);
      self.postMessage({ id, result: { like, field, ms: performance.now() - t } satisfies Measured }, { transfer: field ? [field.positions.buffer, field.normals.buffer, field.faces.buffer, field.mm.buffer] : [] });
    }
  } catch (err) {
    self.postMessage({ id, error: (err as Error).message || String(err) });
  }
};
