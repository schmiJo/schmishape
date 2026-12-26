/**
 * How thick a part's walls are, and where they're thinnest. Pure: `thinnestWall(part)` answers it for one part's mesh.
 *
 * From places all over the surface a ray goes straight in, to where it comes out. That's a wall's thickness if the two
 * surfaces face away from each other, to within 30°. A ball rolled inside, the other usual way, gets small in every
 * corner, so it finds each edge and fillet thin; a ray through a block's edge or a fillet comes out far off, or through a
 * face that doesn't look the other way. What rays from places on a grid miss is looked for on its own: inside edges and
 * tips, such as a groove's bottom over a floor, and the end of a wall that tapers. An outside edge sharper than 30° is a
 * wall that runs out to nothing.
 *
 * What tapers by more than that, up to 60°, such as a gear's tooth, has no one thickness, so it isn't a wall. How wide it
 * still is at its end is told apart, as a tip.
 */
import type { V3 } from '../viewport/math';
import { normalAt, pieces, ray, solidOf, spanFor, type PartShape, type Solid } from './solid';

export interface Wall {
  /** In mm. 0 for one that runs out to a sharp edge. */
  thickness: number;
  /** It can be this much more or less, in mm. */
  offBy: number;
  /** Straight across it, a point on each side. */
  from: V3;
  to: V3;
  /** The faces it's between, by the mesh's numbers for them. The same one twice across a pin. */
  faces: [number, number];
  runsOut: boolean;
  /** How much of it is under the thickness asked about, seen from one side, in mm². */
  area: number;
}
/** The end of something that tapers by 30° to 60°, such as a tooth. */
export interface Tip {
  /** How wide it is at its end, in mm: 0 for a sharp edge or a point. */
  width: number;
  offBy: number;
  from: V3;
  to: V3;
  /** The faces that lean together. */
  faces: [number, number];
}
export interface Walls {
  /** The thinnest between each two faces, the thinnest first: all those under what was asked, and at least a few. */
  places: Wall[];
  /** What's under it, three corners to a triangle, nine numbers each, to draw. */
  thin: Float32Array;
  /** The narrowest of each two faces that lean together, the narrowest first: those under what was asked, and some up to twice that. */
  tips: Tip[];
  /** A thin place narrower than this on both its sides can be missed, in mm. */
  span: number;
  /** What the thinnest is between for sure, but for such a place, over all that was found. */
  least: number;
  most: number;
}

const FACING = Math.cos((30 * Math.PI) / 180);
/** An outside edge sharper than this is a wall that runs out. */
export const SHARP = 30;
const BLUNT = 60;
const PLACES = 40_000;
/** This many are looked into closely, and at least this many come back. */
const CLOSELY = 60, FEW = 3;
/** and as many more as could still be the thinnest, or under what's allowed, but no more than this. */
const AT_MOST = 6000;

/** Whether a wall is under a thickness, and not only by what can't be told. */
export const isUnder = (w: Pick<Wall, 'thickness' | 'offBy'>, limit: number) => w.thickness < limit - w.offBy - 1e-6;

/**
 * The thinnest wall of a part and where it is, or null if it has none, as an empty mesh. `faces` takes only those of a
 * mesh with several parts. One that runs out to a sharp edge has thickness 0, unless `sharp` is false, which leaves those out.
 */
export function thinnestWall(part: PartShape, { faces, sharp = true }: { faces?: ReadonlySet<number>; sharp?: boolean } = {}): Wall | null {
  return findWalls(solidOf(part, faces)).places.find((w) => sharp || !w.runsOut) ?? null;
}

const along = (p: V3, d: V3, t: number): V3 => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: V3): V3 => [-a[0], -a[1], -a[2]];
const unit = (a: V3): V3 | null => { const l = Math.hypot(...a); return l > 1e-6 ? [a[0] / l, a[1] / l, a[2] / l] : null; };

interface Found { t: number; p: V3; d: V3; tri: number; hit: number; sampled: boolean }

/** Whether every edge has a triangle on either side. A ray through a gap in a mesh would miss a wall. */
export function isClosed(s: Solid): boolean {
  const n = s.places.length / 3, sides = new Map<number, number>();
  for (let i = 0; i < s.corners.length; i++) {
    const a = s.corners[i], b = s.corners[i % 3 === 2 ? i - 2 : i + 1], k = Math.min(a, b) * n + Math.max(a, b), sum = (sides.get(k) ?? 0) + (a < b ? 1 : -1);
    if (sum) sides.set(k, sum);
    else sides.delete(k);
  }
  return s.count > 0 && !sides.size;
}

/** All of a part's walls and tips, with those under a thickness. */
export function findWalls(s: Solid, under = 0): Walls {
  const span = spanFor(s, Math.max(0.4, Math.min(under ? under * 0.7 : Infinity, s.size / 80)), PLACES);
  const best = new Map<string, Found>(), area = new Map<string, number>(), thin: number[] = [];
  const least = s.rounding * 4;
  const pair = (a: number, b: number) => pairOf(s.face[a], s.face[b]);
  /** Straight in from a point, to where it comes out through a face looking the other way. */
  const through = (p: V3, d: V3, from = least) => {
    const h = ray(s, p, d, Infinity, 1, from);
    return h && dot(normalAt(s, h.tri, along(p, d, h.t)), d) >= FACING ? h : null;
  };
  const keep = (f: Found) => {
    const k = pair(f.tri, f.hit), was = best.get(k);
    if (!was || f.t < was.t) best.set(k, f);
  };

  /** Where two faces lean together as a tip's do, by the two, with what's to be drawn of it. */
  const leaning = new Map<string, { t: number; p: V3; q: V3; a: V3; b: V3 }>(), narrow = new Map<string, number[]>();
  const corners = new Float64Array(9);
  for (let t = 0; t < s.count; t++) {
    corners.set(s.at.subarray(t * 9, t * 9 + 9));
    pieces(corners, span, (c, a) => {
      const p: V3 = [(c[0] + c[3] + c[6]) / 3, (c[1] + c[4] + c[7]) / 3, (c[2] + c[5] + c[8]) / 3], d = minus(normalAt(s, t, p)), far = ray(s, p, d, Infinity, 1, least);
      if (!far) return;
      const n = normalAt(s, far.tri, along(p, d, far.t));
      if (dot(n, d) < FACING) {
        if (under && far.t < 2 * (under + span) && leans(minus(d), n)) {
          const k = pair(t, far.tri), was = leaning.get(k);
          if (!was || far.t < was.t) leaning.set(k, { t: far.t, p, q: along(p, d, far.t), a: minus(d), b: n });
          if (far.t < under) { const l = narrow.get(k); if (l) l.push(...c); else narrow.set(k, [...c]); }
        }
        return;
      }
      const h = far;
      keep({ t: h.t, p, d, tri: t, hit: h.tri, sampled: true });
      if (under && isUnder({ thickness: h.t, offBy: s.off[t] + s.off[h.tri] + s.rounding }, under)) {
        const k = pair(t, h.tri);
        area.set(k, (area.get(k) ?? 0) + a / 2);
        for (const x of c) thin.push(x);
      }
    });
  }

  const sharp = new Map<string, Wall & { long: number }>();
  for (const e of s.creases) {
    const mid: V3 = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2, (e.a[2] + e.b[2]) / 2], long = Math.hypot(e.a[0] - e.b[0], e.a[1] - e.b[1], e.a[2] - e.b[2]);
    if (e.inside <= SHARP) {
      const k = pair(...e.tris), was = sharp.get(k), all = (was?.long ?? 0) + long;
      if (was) was.long = all;
      else sharp.set(k, { thickness: 0, offBy: 0, from: mid, to: mid, faces: [s.face[e.tris[0]], s.face[e.tris[1]]], runsOut: true, area: 0, long });
    } else if (e.inside < 180) {
      // The end of a wall, whose other side is across the end face. If it tapers, this is where it's thinnest.
      for (const w of [0, 1] as const) {
        const side = e.n[w], end = e.n[1 - w], lean = dot(side, end);
        if (Math.abs(lean) > 0.26) continue;
        const d = unit([-side[0] + end[0] * lean, -side[1] + end[1] * lean, -side[2] + end[2] * lean])!, p = along(mid, e.into[w], 2e-4), h = through(p, d, 1e-3);
        if (h) keep({ t: h.t, p, d, tri: e.tris[w], hit: h.tri, sampled: false });
      }
    } else {
      const n = Math.min(200, Math.ceil(long / span));
      const axis = unit([-e.n[0][0] - e.n[1][0], -e.n[0][1] - e.n[1][1], -e.n[0][2] - e.n[1][2]]);
      if (axis) for (let i = 0; i < n; i++) reach([0, 1, 2].map((k) => e.a[k] + ((e.b[k] - e.a[k]) * (i + 0.5)) / n) as V3, axis, dot(axis, minus(e.n[0])), e.tris[0], [minus(e.n[0]), minus(e.n[1])]);
    }
  }
  const { tips, lands } = tipsOf(s, leaning, span, under);
  for (const x of tips) if (isUnder({ thickness: x.width, offBy: x.offBy }, under)) for (const v of narrow.get(pairOf(...x.faces)) ?? []) thin.push(v);
  for (const v of lands) thin.push(v);
  function same(i: number, p: V3) { return s.at[i * 3] === p[0] && s.at[i * 3 + 1] === p[1] && s.at[i * 3 + 2] === p[2]; }
  /** From an inside edge or tip, every way between the normals beside it goes in at right angles. The nearest is where the far side faces it. */
  function reach(p: V3, axis: V3, half: number, tri: number, ways: V3[] = []) {
    for (let d of [axis, ...ways]) for (let i = 0; i < 4; i++) {
      const h = ray(s, p, d, Infinity, 1, least);
      if (!h) break;
      const n = normalAt(s, h.tri, along(p, d, h.t));
      if (dot(n, d) >= FACING) keep({ t: h.t, p, d, tri, hit: h.tri, sampled: false });
      if (dot(n, axis) < half - 1e-6 || dot(n, d) > 1 - 1e-9) break;
      d = n;
    }
  }
  // Tips, as a drill leaves: corners the surface turns round, with no outside edge at them.
  const edged = new Set<number>();
  for (const e of s.creases) if (e.inside < 180) for (const t of e.tris) for (let k = 0; k < 3; k++) if (same(t * 3 + k, e.a) || same(t * 3 + k, e.b)) edged.add(s.corners[t * 3 + k]);
  const sum = new Map<number, V3>(), wide = new Map<number, [V3, number, number]>();
  for (let i = 0; i < s.corners.length; i++) {
    const n: V3 = [s.normals[i * 3], s.normals[i * 3 + 1], s.normals[i * 3 + 2]], c = s.corners[i], m = sum.get(c);
    if (m) { m[0] += n[0]; m[1] += n[1]; m[2] += n[2]; } else sum.set(c, [...n]);
  }
  for (let i = 0; i < s.corners.length; i++) {
    const c = s.corners[i], axis = unit(minus(sum.get(c)!));
    if (!axis || edged.has(c)) continue;
    const cos = -(axis[0] * s.normals[i * 3] + axis[1] * s.normals[i * 3 + 1] + axis[2] * s.normals[i * 3 + 2]), was = wide.get(c);
    if (cos < 0.97 && (!was || cos < was[1])) wide.set(c, [axis, cos, Math.floor(i / 3)]);
  }
  for (const [c, [axis, half, tri]] of wide) if (half > 0.1) reach([s.places[c * 3], s.places[c * 3 + 1], s.places[c * 3 + 2]], axis, half, tri);

  const order = [...best].sort((a, b) => Number(b[1].sampled) - Number(a[1].sampled) || a[1].t - b[1].t);
  const places: Wall[] = [...sharp.values()].filter((w) => w.long > 0.05).map(({ long: _, ...w }) => w);
  let lowest = places.length ? 0 : Infinity, thinnest = Infinity;
  for (const [i, [k, f]] of order.entries()) {
    // Found from an edge, it can be the end of a wall that's there already.
    if (!f.sampled && places.some((w) => !w.runsOut && Math.abs(w.thickness - f.t) <= w.offBy + s.off[f.hit] + 2e-3 && w.faces.some((x) => x === s.face[f.tri] || x === s.face[f.hit]))) continue;
    // How thin it could be between two rays, by as much as its sides may lean.
    const loose = f.t - s.off[f.tri] - s.off[f.hit] - s.rounding - span * 0.6;
    const closely = f.sampled && (i < CLOSELY || (i < AT_MOST && loose < Math.max(under, thinnest)));
    const g = closely ? closer(s, f, span, through) : f;
    thinnest = Math.min(thinnest, g.t);
    lowest = Math.min(lowest, f.sampled && !closely ? loose : g.t - s.off[g.tri] - s.off[g.hit] - s.rounding);
    places.push({ thickness: g.t, offBy: s.off[g.tri] + s.off[g.hit] + s.rounding, from: g.p, to: along(g.p, g.d, g.t), faces: [s.face[g.tri], s.face[g.hit]], runsOut: false, area: area.get(k) ?? 0 });
  }
  places.sort((a, b) => a.thickness - b.thickness);
  return { places: places.filter((w, i) => i < FEW || isUnder(w, under)), thin: Float32Array.from(thin), tips, span, least: Math.max(0, lowest), most: places.reduce((m, w) => Math.min(m, w.thickness + w.offBy), Infinity) };
}

const pairOf = (x: number, y: number) => (x < y ? `${x} ${y}` : `${y} ${x}`);
/** By how much two outside surfaces lean together, in degrees, from their normals: 0 for a plate's. */
const lean = (a: V3, b: V3) => (Math.acos(Math.max(-1, Math.min(1, -dot(a, b)))) * 180) / Math.PI;
const leans = (a: V3, b: V3) => { const x = lean(a, b); return x > SHARP && x <= BLUNT + 0.5; };

/**
 * The tips: sharp edges of 30° to 60°, narrow end faces between two faces that lean together, and rounded or pointed ends,
 * found by going from where two faces lean together to where they end. The end of a plate that's only rounded or
 * chamfered isn't one: its sides have to lean, and steadily, for about as far as it's wide.
 */
function tipsOf(s: Solid, leaning: Map<string, { p: V3; q: V3; a: V3; b: V3 }>, span: number, under: number) {
  const found = new Map<string, Tip>(), lands: number[] = [];
  const add = (x: Tip) => { const k = pairOf(...x.faces), was = found.get(k); if (!was || x.width < was.width) found.set(k, x); };
  /** Straight across at a point inside, in the plane of two normals. */
  const across = (m: V3, a: V3, b: V3) => {
    const d = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    const h = d && ray(s, m, d, Infinity, 1), g = d && ray(s, m, minus(d), Infinity, 1);
    if (!h || !g) return null;
    const q = along(m, d, h.t), p = along(m, d, -g.t), na = normalAt(s, g.tri, p), nb = normalAt(s, h.tri, q);
    return { p, q, a: na, b: nb, ta: g.tri, tb: h.tri, width: g.t + h.t, lean: lean(na, nb), mid: along(p, d, (g.t + h.t) / 2), to: unit([na[0] + nb[0], na[1] + nb[1], na[2] + nb[2]]) };
  };
  type Across = NonNullable<ReturnType<typeof across>>;
  /** Whether its sides lean as steadily its own width further in. Those of a rounded edge turn by about 57° on that way. */
  const steady = (x: Across) => {
    if (!x.to || !leans(x.a, x.b)) return false;
    const y = across(along(x.mid, x.to, -Math.max(x.width, 1e-3)), x.a, x.b);
    return !!y && Math.abs(y.lean - x.lean) < 25;
  };
  const tip = (x: Across): Tip => ({ width: x.width, offBy: s.off[x.ta] + s.off[x.tb] + s.rounding, from: x.p, to: x.q, faces: [s.face[x.ta], s.face[x.tb]] });

  const corners = new Float64Array(9), drawn = new Set<number>();
  for (const e of s.creases) {
    if (e.inside >= 180) continue;
    const mid: V3 = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2, (e.a[2] + e.b[2]) / 2];
    if (e.inside > SHARP && e.inside <= BLUNT + 0.5) { add({ width: 0, offBy: 0, from: mid, to: mid, faces: [s.face[e.tris[0]], s.face[e.tris[1]]] }); continue; }
    for (const w of [0, 1] as const) {
      const side = e.n[w], end = e.n[1 - w], l = dot(side, end), d = unit([-side[0] + end[0] * l, -side[1] + end[1] * l, -side[2] + end[2] * l]);
      const start = along(mid, e.into[w], 2e-4), h = d && ray(s, start, d, under ? 2 * under : Infinity, 1, 1e-3);
      if (!d || !h) continue;
      const q = along(start, d, h.t), n = normalAt(s, h.tri, q), to = unit([side[0] + n[0], side[1] + n[1], side[2] + n[2]]);
      if (!leans(side, n) || !to || dot(to, end) < 0.5) continue;
      const x: Across = { p: start, q, a: side, b: n, ta: e.tris[w], tb: h.tri, width: h.t, lean: lean(side, n), mid: along(start, d, h.t / 2), to };
      if (!steady(x)) continue;
      // That was a hair under the end, where it's a hair wider.
      const t = tip(x);
      add({ ...t, offBy: t.offBy + 2.5e-4 });
      const land = e.tris[1 - w];
      if (!under || drawn.has(land) || !isUnder({ thickness: x.width, offBy: s.off[x.ta] + s.off[x.tb] + s.rounding }, under)) continue;
      drawn.add(land);
      corners.set(s.at.subarray(land * 9, land * 9 + 9));
      pieces(corners, span, (c) => {
        const m: V3 = [0, 1, 2].map((k) => (c[k] + c[k + 3] + c[k + 6]) / 3 - end[k] * 2e-4) as V3, f = ray(s, m, d, Infinity, 1), g = ray(s, m, minus(d), Infinity, 1);
        if (f && g && f.t + g.t < under) for (const v of c) lands.push(v);
      });
    }
  }

  for (const [k, l] of leaning) {
    if (found.has(k)) continue;
    let x = across([0, 1, 2].map((i) => (l.p[i] + l.q[i]) / 2) as V3, l.a, l.b), last: Across | null = null, ended = false;
    for (let n = 0; x && n < 120; n++) {
      // Sides that come to face each other are a wall's, which goes on.
      if (!x.to || x.lean <= SHARP) break;
      if (steady(x)) last = x;
      if (x.width < 1e-3) { ended = true; break; }
      const step = x.width * 0.1, out = ray(s, x.mid, x.to, step, 1);
      if (out) { ended = true; break; }
      const y = across(along(x.mid, x.to, step), x.a, x.b);
      if (y?.to && dot(y.to, x.to) < 0) break;
      x = y;
    }
    if (!last || !ended) continue;
    // From the last place that's a tip's to its very end.
    for (let step = last.width * 0.05, n = 0; n < 12 && step > 1e-5; n++, step /= 2) {
      const y: Across | null = ray(s, last.mid, last.to!, step, 1) ? null : across(along(last.mid, last.to!, step), last.a, last.b);
      if (y && y.width < last.width && steady(y)) last = y;
    }
    // Down to a point, but for what single precision leaves.
    add(last.width < 2e-3 ? { ...tip(last), width: 0 } : tip(last));
  }
  return { tips: [...found.values()].sort((a, b) => a.width - b.width), lands };
}

/** Goes about on the face from a place found, to where the wall is thinnest nearby. */
function closer(s: Solid, f: Found, span: number, through: (p: V3, d: V3) => { t: number; tri: number } | null): Found {
  let now = f;
  for (let step = span; step > 5e-4; step /= 2) for (let moved = true, n = 0; moved && n < 8; n++) {
    moved = false;
    const up = minus(now.d), x = unit(Math.abs(up[0]) < 0.7 ? [0, up[2], -up[1]] : [-up[2], 0, up[0]])!, y: V3 = [up[1] * x[2] - up[2] * x[1], up[2] * x[0] - up[0] * x[2], up[0] * x[1] - up[1] * x[0]];
    for (let k = 0; k < 8; k++) {
      const c = Math.cos((k * Math.PI) / 4) * step, e = Math.sin((k * Math.PI) / 4) * step;
      const over: V3 = [now.p[0] + x[0] * c + y[0] * e + up[0] * step, now.p[1] + x[1] * c + y[1] * e + up[1] * step, now.p[2] + x[2] * c + y[2] * e + up[2] * step];
      const on = ray(s, over, now.d, step * 2, -1);
      if (!on || s.face[on.tri] !== s.face[f.tri]) continue;
      const p = along(over, now.d, on.t), d = minus(normalAt(s, on.tri, p)), h = through(p, d);
      if (h && h.t < now.t - 1e-7 && s.face[h.tri] === s.face[f.hit]) { now = { t: h.t, p, d, tri: on.tri, hit: h.tri, sampled: true }; moved = true; break; }
    }
  }
  return now;
}
