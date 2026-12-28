/**
 * How a part lies on a printer's bed: what overhangs, how much it stands on, whether it fits, and which of its flat faces
 * to lay it on. Pure, so a test can check it without the app.
 *
 * An overhang is where a surface looks down and leans further from the vertical than allowed. A chamfer at exactly the
 * limit is fine. Where both sides are held within the longest bridge, on a straight level line under the overhang, a
 * printer can span it, which takes in flat ceilings between two walls and the tops of small holes alike. What's in the
 * first 0.3 mm over the bed is in the first layer.
 */
import type { V3 } from '../viewport/math';
import { areaOf, pieces, ray, type PartShape, type Solid } from './solid';

export interface LaySettings {
  /** The steepest a surface may lean from the vertical without support, in degrees. */
  overhang: number;
  /** The longest a printer may go without support between two sides, in mm. */
  bridge: number;
  bed: V3;
}
export interface Overhang { face: number; area: number; /** How far it leans from the vertical at most, in degrees: 90 is a ceiling. */ steepest: number; at: V3; /** What of it overhangs, to draw. */ marks: Float32Array }
export interface Lay {
  up: V3;
  overhangs: Overhang[];
  /** In mm². What's bridged isn't in `area`. */
  area: number;
  bridged: number;
  /** What overhangs, three corners to a triangle, nine numbers each, to draw. */
  drawn: Float32Array;
  /** What lies on the bed: how much, in mm², and which flat faces. None, for a part that only touches it at an edge or a point. */
  foot: number;
  on: number[];
  /** Its center of mass isn't over what it stands on. */
  tips: boolean;
  /** How large it is as it lies: across, deep and high, in mm. */
  size: V3;
  fits: boolean;
  /** How far it has to be turned on the bed to fit, in degrees. */
  turned: number;
}
export interface Way { face: number; up: V3; area: number; foot: number; height: number; tips: boolean }

const FIRST = 0.3;
const LEVEL = 0.02;
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: ArrayLike<number>): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** The bed's X and Y for a part that's this way up. With Z up they're the part's own. */
export function bedAxes(up: V3): [V3, V3] {
  if (Math.abs(up[0]) < 1e-9 && Math.abs(up[1]) < 1e-9) return up[2] > 0 ? [[1, 0, 0], [0, 1, 0]] : [[1, 0, 0], [0, -1, 0]];
  // The part's Z, or Y if it's lying on its side, goes along the bed.
  const x = unit(Math.abs(up[0]) > 0.9 ? cross([0, 1, 0], up) : cross(up, [1, 0, 0]));
  return [x, cross(up, x)];
}

export function layPart(s: Solid, way: V3, set: LaySettings, most = 6000): Lay {
  const up = unit(way), [bx, by] = bedAxes(up);
  let low = Infinity, high = -Infinity;
  const h = new Float64Array(s.places.length / 3);
  for (let i = 0; i < h.length; i++) { h[i] = dot(up, s.places.subarray(i * 3, i * 3 + 3)); low = Math.min(low, h[i]); high = Math.max(high, h[i]); }

  // The chamfer that's meant to be at the limit has to pass, however its numbers were rounded.
  const limit = Math.sin((Math.min(89.9, set.overhang + 0.5) * Math.PI) / 180);
  const span = Math.max(1, Math.min(set.bridge / 6 || 1, s.size / 60)), found = new Map<number, Omit<Overhang, 'marks'> & { mid: V3; near: number; cells: [V3, number][]; own: number[] }>();
  const drawn: number[] = [];
  let bridged = 0, foot = 0;
  const on = new Set<number>(), stand: [number, number][] = [];
  const under: { c: number[]; t: number; steep: number }[] = [];
  for (let t = 0; t < s.count; t++) {
    const down = [0, 1, 2].map((k) => -dot(up, s.normals.subarray(t * 9 + k * 3, t * 9 + k * 3 + 3))), corner = [0, 1, 2].map((k) => h[s.corners[t * 3 + k]] - low);
    if (Math.max(...corner) < LEVEL && Math.min(...down) > 0.99996) {
      const a = s.at.subarray(t * 9, t * 9 + 9), u: V3 = [a[3] - a[0], a[4] - a[1], a[5] - a[2]], v: V3 = [a[6] - a[0], a[7] - a[1], a[8] - a[2]];
      foot += Math.hypot(...cross(u, v)) / 2;
      on.add(s.face[t]);
      for (let k = 0; k < 3; k++) stand.push([dot(bx, a.subarray(k * 3, k * 3 + 3)), dot(by, a.subarray(k * 3, k * 3 + 3))]);
      continue;
    }
    if (Math.max(...down) <= limit || Math.max(...corner) <= FIRST) continue;
    // Cut where it starts to lean too far, and at the first layer.
    let poly = [0, 1, 2].map((k) => ({ p: Array.from(s.at.subarray(t * 9 + k * 3, t * 9 + k * 3 + 3)), a: down[k] - limit, b: corner[k] - FIRST }));
    for (const by of ['a', 'b'] as const) poly = poly.flatMap((x, i) => {
      const y = poly[(i + 1) % poly.length], out = x[by] > 0 ? [x] : [];
      if (x[by] > 0 !== y[by] > 0) { const f = x[by] / (x[by] - y[by]); out.push({ p: x.p.map((v, k) => v + (y.p[k] - v) * f), a: x.a + (y.a - x.a) * f, b: x.b + (y.b - x.b) * f }); }
      return out;
    });
    const steep = Math.max(...poly.map((x) => x.a)) + limit;
    for (let i = 2; i < poly.length; i++) under.push({ c: [...poly[0].p, ...poly[i - 1].p, ...poly[i].p], t, steep });
  }
  // As fine as there's time for.
  let fine = span;
  const areas = under.map(({ c }) => Math.hypot(...cross([c[3] - c[0], c[4] - c[1], c[5] - c[2]], [c[6] - c[0], c[7] - c[1], c[8] - c[2]])) / 2);
  while (areas.reduce((n, a) => n + Math.max(1, (4 * a) / fine / fine), 0) > Math.max(most, under.length * 1.5)) fine *= 1.3;
  for (const { c, t, steep } of under) pieces(c, fine, (q, a) => {
    if (a < 1e-9) return;
    const p: V3 = [(q[0] + q[3] + q[6]) / 3, (q[1] + q[4] + q[7]) / 3, (q[2] + q[5] + q[8]) / 3];
    if (held(s, p, up, bx, by, set.bridge)) { bridged += a; return; }
    for (const x of q) drawn.push(x);
    const f = found.get(s.face[t]) ?? { face: s.face[t], area: 0, steepest: 0, at: p, mid: [0, 0, 0] as V3, near: Infinity, cells: [], own: [] };
    f.area += a;
    f.steepest = Math.max(f.steepest, (Math.asin(Math.min(1, steep)) * 180) / Math.PI);
    f.cells.push([p, a]);
    for (const x of q) f.own.push(x);
    found.set(s.face[t], f);
  });
  const overhangs = [...found.values()].map(({ mid: _, near: _n, cells, own, ...f }): Overhang => {
    // The place shown is one that overhangs, nearest the middle of all that does.
    const mid = [0, 1, 2].map((k) => cells.reduce((m, [p, a]) => m + p[k] * a, 0) / f.area);
    const far = (p: V3) => Math.hypot(p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]);
    return { ...f, marks: Float32Array.from(own), at: cells.reduce((b, [p]) => (far(p) < far(b) ? p : b), cells[0][0]) };
  }).sort((a, b) => b.area - a.area);

  const flat: [number, number][] = [];
  for (let i = 0; i < h.length; i++) { const p = s.places.subarray(i * 3, i * 3 + 3); flat.push([dot(bx, p), dot(by, p)]); }
  const outline = hull(flat), size = (deg: number): [number, number] => {
    const c = Math.cos((deg * Math.PI) / 180), n = Math.sin((deg * Math.PI) / 180), x = outline.map((p) => p[0] * c - p[1] * n), y = outline.map((p) => p[0] * n + p[1] * c);
    return [Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)];
  };
  const as = s.count ? size(0) : [0, 0], tall = s.count ? high - low : 0;
  let turned = -1;
  if (tall <= set.bed[2] + 1e-6) for (let d = 0; d < 180 && turned < 0; d++) { const [x, y] = size(d); if (x <= set.bed[0] + 1e-6 && y <= set.bed[1] + 1e-6) turned = d; }
  const m = middle(s);
  return {
    up, overhangs, area: overhangs.reduce((n, o) => n + o.area, 0), bridged, drawn: Float32Array.from(drawn), foot, on: [...on], tips: !within(hull(stand), [dot(bx, m), dot(by, m)]),
    size: [as[0], as[1], tall], fits: turned >= 0, turned: Math.max(0, turned),
  };
}

const LINES = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 8), Math.sin((k * Math.PI) / 8)]);
/** Whether a straight level line just under a place meets the part at both ends within `most`, with the part over it all the way. */
function held(s: Solid, p: V3, up: V3, bx: V3, by: V3, most: number): boolean {
  if (!(most > 0)) return false;
  const o: V3 = [p[0] - up[0] * LEVEL, p[1] - up[1] * LEVEL, p[2] - up[2] * LEVEL];
  return LINES.some(([c, n]) => {
    const d: V3 = [bx[0] * c + by[0] * n, bx[1] * c + by[1] * n, bx[2] * c + by[2] * n];
    const a = ray(s, o, d, most, -1);
    if (!a) return false;
    const b = ray(s, o, [-d[0], -d[1], -d[2]], most - a.t, -1);
    if (!b) return false;
    // A round top is over it by no more than half its width. Over a gap there's nothing, or something else further up.
    const over = LEVEL * 2 + (a.t + b.t) * 0.55;
    return [-0.95 * b.t, -0.5 * b.t, 0.5 * a.t, 0.95 * a.t].every((t) => ray(s, [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], up, over, -1));
  });
}

/** The center of mass. */
function middle(s: Solid): V3 {
  let v = 0;
  const c: V3 = [0, 0, 0], o = s.at;
  for (let t = 0; t < s.count; t++) {
    const q = t * 9, ax = o[q] - s.min[0], ay = o[q + 1] - s.min[1], az = o[q + 2] - s.min[2], bx = o[q + 3] - s.min[0], by = o[q + 4] - s.min[1], bz = o[q + 5] - s.min[2], cx = o[q + 6] - s.min[0], cy = o[q + 7] - s.min[1], cz = o[q + 8] - s.min[2];
    const d = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    v += d;
    c[0] += (d * (ax + bx + cx)) / 4; c[1] += (d * (ay + by + cy)) / 4; c[2] += (d * (az + bz + cz)) / 4;
  }
  return v ? [c[0] / v + s.min[0], c[1] / v + s.min[1], c[2] / v + s.min[2]] : [0, 0, 0];
}

/** The outline round points, counterclockwise. */
function hull(points: [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const half = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const q of list) {
      while (out.length > 1 && (out.at(-1)![0] - out.at(-2)![0]) * (q[1] - out.at(-2)![1]) - (out.at(-1)![1] - out.at(-2)![1]) * (q[0] - out.at(-2)![0]) <= 0) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(p), ...half(p.reverse())];
}
const within = (o: [number, number][], [x, y]: [number, number]) => o.length > 2 && o.every((a, i) => { const b = o[(i + 1) % o.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= -1e-6 * l; });

/**
 * The flat faces to lay a part on, the best first: least overhang, and of those about alike in that, the larger foot. Only
 * faces with the whole part on one side of them, and that it stands on by itself, if there are any.
 */
export function waysToLay(m: PartShape, s: Solid, set: LaySettings, faces?: ReadonlySet<number>, keep = 4): Way[] {
  const flats: { n: V3; d: number; area: number; face: number; most: number }[] = [];
  for (let i = 0; i + 2 < m.indices.length; i += 3) {
    const v = [m.indices[i], m.indices[i + 1], m.indices[i + 2]], face = m.faceIds[v[0]];
    if (faces && !faces.has(face)) continue;
    const n = v.map((x): V3 => [m.normals[x * 3], m.normals[x * 3 + 1], m.normals[x * 3 + 2]]);
    if (dot(n[0], n[1]) < 1 - 2e-7 || dot(n[0], n[2]) < 1 - 2e-7) continue;
    const p = v.map((x): V3 => [m.positions[x * 3], m.positions[x * 3 + 1], m.positions[x * 3 + 2]]), g = cross([p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]], [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]]);
    const area = Math.hypot(...g) / 2;
    // A round face's triangles have corners alike along it, but aren't square to them.
    if (area < 1e-9 || Math.abs(dot(g, n[0])) / area / 2 < 1 - 1e-5) continue;
    const d = dot(n[0], p[0]), same = flats.find((f) => dot(f.n, n[0]) > 1 - 1e-6 && Math.abs(f.d - d) < LEVEL);
    if (!same) flats.push({ n: unit(n[0]), d, area, face, most: area });
    else { same.area += area; if (area > same.most) { same.most = area; same.face = face; } }
  }
  let all = 0;
  for (let t = 0; t < s.count; t++) all += areaOf(s, t);
  // A sliver isn't something to stand on.
  const out = flats.filter((f) => f.area > all / 500).sort((a, b) => b.area - a.area).slice(0, 200).filter((f) => { for (let i = 0; i < s.places.length; i += 3) if (f.n[0] * s.places[i] + f.n[1] * s.places[i + 1] + f.n[2] * s.places[i + 2] > f.d + LEVEL) return false; return true; }).slice(0, 8);
  const ways = out.map((f): Way & { rank: number } => {
    const up: V3 = [-f.n[0], -f.n[1], -f.n[2]], l = layPart(s, up, set, 1200);
    // Alike to a hundredth of its surface.
    return { face: f.face, up, area: l.area, foot: l.foot, height: l.size[2], tips: l.tips, rank: Math.round((100 * l.area) / all) };
  }).sort((a, b) => Number(a.tips) - Number(b.tips) || a.rank - b.rank || b.foot - a.foot);
  return (ways.some((w) => !w.tips) ? ways.filter((w) => !w.tips) : ways).slice(0, keep).map(({ rank: _, ...w }) => w);
}

