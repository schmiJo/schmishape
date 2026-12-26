/**
 * How thick a part is all over its surface, to color it by. Pure, so a test can use it without the app.
 *
 * It's measured as the print check measures walls: straight in from the surface to where that comes out, which is a wall if
 * the two sides face away from each other to within 30°. The surface is cut into small triangles, each measured near its
 * corners. Where those differ, as over the edge of a pocket behind it, the triangle is cut up further, so that a step in
 * thickness shows as one and a wall that tapers comes out smooth.
 */
import type { V3 } from '../viewport/math';
import { areaOf, normalAt, pieces, ray, spanFor, type Solid } from './solid';
import { through } from './walls';

/** Triangles, nine numbers each, with the surface's normals, the part's face each is on, and how thick it is at each corner in mm, or -1 where there's no wall. */
export interface Field {
  positions: Float32Array;
  normals: Int8Array;
  faces: Uint32Array;
  mm: Float32Array;
  /** A spot smaller than this on both its sides can be missed, in mm. */
  span: number;
  /** The thinnest and thickest that was measured, and what nine tenths of the walls' area is under. Infinity, 0 and 0 if there are none. */
  least: number;
  most: number;
  mostly: number;
}

/** So many triangles to begin with, and so many at most once they're cut up further. */
const PLACES = 40_000, MOST = 2.5;
/** How often one may be halved again where its corners differ. */
const DEEPER = 6;

export function thicknessOf(s: Solid, places = PLACES): Field {
  const span = spanFor(s, Math.max(0.4, s.size / 80), places), most = Math.max(places, s.count * 1.6) * MOST;
  let room = 1 << 16, n = 0, positions = new Float32Array(room * 9), normals = new Int8Array(room * 9), faces = new Uint32Array(room), mm = new Float32Array(room * 3);
  const areas: [number, number][] = [];
  const grow = () => {
    room *= 2;
    const more = <T extends Float32Array | Int8Array | Uint32Array>(a: T, of: new (n: number) => T, by: number) => { const b = new of(room * by); (b as Float32Array).set(a as Float32Array); return b; };
    positions = more(positions, Float32Array, 9) as typeof positions;
    normals = more(normals, Int8Array, 9) as typeof normals;
    faces = more(faces, Uint32Array, 1) as typeof faces;
    mm = more(mm, Float32Array, 3) as typeof mm;
  };
  let least = Infinity, thickest = 0;
  const measure = (t: number, x: number, y: number, z: number) => {
    const p: V3 = [x, y, z], n = normalAt(s, t, p);
    return through(s, p, [-n[0], -n[1], -n[2]])?.t ?? -1;
  };
  const corners = new Float64Array(9), todo: { c: number[]; deep: number; area: number }[] = [];
  let whole = 0, done = 0;
  for (let t = 0; t < s.count; t++) whole += areaOf(s, t);
  for (let t = 0; t < s.count; t++) {
    // Each part of the surface may be cut up as much as its share of it, so that what comes last isn't left coarse.
    const may = places * 0.2 + (most * (done += areaOf(s, t))) / (whole || 1);
    corners.set(s.at.subarray(t * 9, t * 9 + 9));
    pieces(corners, span, (c, area) => { todo.push({ c, deep: 0, area }); });
    while (todo.length) {
      const { c, deep, area } = todo.pop()!, x = (c[0] + c[3] + c[6]) / 3, y = (c[1] + c[4] + c[7]) / 3, z = (c[2] + c[5] + c[8]) / 3;
      // A little inside its corners, as one on an edge belongs to the next face too.
      const m = [0, 1, 2].map((k) => measure(t, c[k * 3] + (x - c[k * 3]) * 0.06, c[k * 3 + 1] + (y - c[k * 3 + 1]) * 0.06, c[k * 3 + 2] + (z - c[k * 3 + 2]) * 0.06));
      const lo = Math.min(...m), hi = Math.max(...m), walls = m.filter((v) => v >= 0).length, differs = walls % 3 !== 0 || hi - lo > Math.max(0.05, lo * 0.15);
      if (differs && deep < DEEPER && n + todo.length < may) {
        for (const h of halved(c)) todo.push({ c: h, deep: deep + 1, area: area / 2 });
        continue;
      }
      if (n === room) grow();
      positions.set(c, n * 9);
      for (let k = 0; k < 3; k++) {
        const q = normalAt(s, t, [c[k * 3], c[k * 3 + 1], c[k * 3 + 2]]);
        for (let i = 0; i < 3; i++) normals[n * 9 + k * 3 + i] = Math.round(q[i] * 127);
      }
      faces[n] = s.face[t];
      // One that's still over a step is as the most of it is. Halfway between its two sides there's nothing that thick.
      const middle = [...m].sort((a, b) => a - b)[1], at = differs ? [middle, middle, middle] : m;
      mm.set(at, n * 3);
      if (at[0] >= 0) {
        for (const v of at) { if (v < least) least = v; if (v > thickest) thickest = v; }
        areas.push([(at[0] + at[1] + at[2]) / 3, area]);
      }
      n++;
    }
  }
  areas.sort((a, b) => a[0] - b[0]);
  const all = areas.reduce((sum, [, a]) => sum + a, 0);
  let sum = 0, mostly = 0;
  for (const [v, a] of areas) { mostly = v; if ((sum += a) >= all * 0.9) break; }
  return { positions: positions.slice(0, n * 9), normals: normals.slice(0, n * 9), faces: faces.slice(0, n), mm: mm.slice(0, n * 3), span, least, most: thickest, mostly };
}

/** A triangle in two, by its longest side. */
function halved(c: number[]): [number[], number[]] {
  let long = 0, side = 0;
  for (let k = 0; k < 3; k++) {
    const i = k * 3, j = ((k + 1) % 3) * 3, l = (c[i] - c[j]) ** 2 + (c[i + 1] - c[j + 1]) ** 2 + (c[i + 2] - c[j + 2]) ** 2;
    if (l > long) { long = l; side = k; }
  }
  const i = side * 3, j = ((side + 1) % 3) * 3, o = ((side + 2) % 3) * 3, a = c.slice(i, i + 3), b = c.slice(j, j + 3), e = c.slice(o, o + 3), m = a.map((v, k) => (v + b[k]) / 2);
  return [[...a, ...m, ...e], [...m, ...b, ...e]];
}

/** What's under the pointer: how thick it is there, or that it's no wall, with the place and how far off it can be. */
export interface Probe { mm: number | null; offBy: number; at: V3; to: V3 | null }
/** The thickness where a line of sight first meets the part, or null if it goes past it. */
export function probe(s: Solid, from: V3, way: V3): Probe | null {
  const on = ray(s, from, way);
  if (!on) return null;
  const at = from.map((v, k) => v + way[k] * on.t) as V3, n = normalAt(s, on.tri, at);
  // It comes out there: it began inside, where a section cuts the part.
  if (s.out[on.tri * 3] * way[0] + s.out[on.tri * 3 + 1] * way[1] + s.out[on.tri * 3 + 2] * way[2] > 0) return null;
  const d: V3 = [-n[0], -n[1], -n[2]], h = through(s, at, d);
  return h ? { mm: h.t, offBy: s.off[on.tri] + s.off[h.tri] + s.rounding, at, to: at.map((v, k) => v + d[k] * h.t) as V3 } : { mm: null, offBy: 0, at, to: null };
}
