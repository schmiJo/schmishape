// Free-form curves and ellipses, exactly: where they are at a parameter, the point on one nearest another, and the
// spline through some points. What's sampled is only for drawing, and to know where to begin looking.
import type { Ent, V2 } from './geometry';

const hyp = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** A curve by its parameter: where it is there, and which way and how fast it goes. */
/** `closed` when it goes on from its end into its start again. */
export interface Curve { t0: number; t1: number; closed: boolean; at: (t: number) => { p: V2; d: V2 }; steps: number }

/** Knots for control points without any: evenly spaced and clamped, as the file format says. */
export function knotsOf(n: number, p: number): number[] {
  return Array.from({ length: n + p + 1 }, (_, i) => (i <= p ? 0 : i >= n ? n - p : i - p));
}

/** `closed` where the solver holds it closed, going on from its end into its start as smoothly as it goes anywhere. */
export interface Shape { points: V2[]; degree: number; knots: number[]; weights?: number[]; closed?: true }
export function shapeOf(e: Ent): Shape | null {
  if (!Array.isArray(e.points) || e.points.length < 2) return e.through?.length > 1 ? (e.closed ? splineRound(e.through)?.shape ?? null : splineThrough(e.through)) : null;
  const degree = Math.min(e.degree ?? 3, e.points.length - 1);
  return { points: e.points, degree, knots: e.knots ?? knotsOf(e.points.length, degree), weights: e.weights, ...(e.closed === true ? { closed: true as const } : {}) };
}

const spanOf = (k: number[], n: number, p: number, t: number) => {
  let s = p;
  while (s < n - 1 && t >= k[s + 1]) s++;
  return s;
};

/** The control points that count at a parameter, from `first` on, and how much each does. */
function basisAt(s: Shape, t: number): { first: number; b: number[] } {
  const { degree: p, knots: k, points } = s, span = spanOf(k, points.length, p, t);
  const b = [1], left: number[] = [], right: number[] = [];
  for (let j = 1; j <= p; j++) {
    left[j] = t - k[span + 1 - j];
    right[j] = k[span + j] - t;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const x = b[r] / (right[r + 1] + left[j - r]);
      b[r] = saved + right[r + 1] * x;
      saved = left[j - r] * x;
    }
    b[j] = saved;
  }
  const first = span - p;
  if (s.weights) {
    let sum = 0;
    for (let i = 0; i <= p; i++) sum += b[i] *= s.weights[first + i];
    for (let i = 0; i <= p; i++) b[i] /= sum;
  }
  return { first, b };
}

export function splineAt(s: Shape, t: number): { p: V2; d: V2 } {
  const { degree: p, knots: k, points, weights: w } = s, span = spanOf(k, points.length, p, t);
  const d: number[][] = [];
  for (let j = 0; j <= p; j++) {
    const q = points[span - p + j], m = w?.[span - p + j] ?? 1;
    d.push([q[0] * m, q[1] * m, m]);
  }
  let v = [0, 0, 0];
  for (let r = 1; r <= p; r++) {
    if (r === p) v = [0, 1, 2].map((c) => ((d[p][c] - d[p - 1][c]) * p) / (k[span + 1] - k[span]));
    for (let j = p; j >= r; j--) {
      const i = span - p + j, den = k[i + p - r + 1] - k[i], a = den > 0 ? (t - k[i]) / den : 0;
      d[j] = [0, 1, 2].map((c) => d[j - 1][c] * (1 - a) + d[j][c] * a);
    }
  }
  const [x, y, m] = d[p], at: V2 = [x / m, y / m];
  return { p: at, d: [(v[0] - at[0] * v[2]) / m, (v[1] - at[1] * v[2]) / m] };
}

/** An ellipse's own axes: how long each is, and which way the first one points. */
export function axesOf(e: Ent) {
  const c = e.center!, m = e.major as V2, a = hyp(m, c);
  return { c, a, b: e.minor as number, u: [(m[0] - c[0]) / a, (m[1] - c[1]) / a] as V2 };
}
/** Where a point is along an ellipse's two axes. */
export function alongAxes(e: Ent, p: V2): V2 {
  const { c, u } = axesOf(e), x = p[0] - c[0], y = p[1] - c[1];
  return [x * u[0] + y * u[1], y * u[0] - x * u[1]];
}
export function ellipseAt(e: Ent, t: number): { p: V2; d: V2 } {
  const { c, a, b, u } = axesOf(e), co = Math.cos(t), si = Math.sin(t);
  const put = (x: number, y: number): V2 => [u[0] * x - u[1] * y, u[1] * x + u[0] * y];
  const [x, y] = put(a * co, b * si);
  return { p: [c[0] + x, c[1] + y], d: put(-a * si, b * co) };
}
/** An ellipse's parameter for a point on it. */
export function ellipseParam(e: Ent, p: V2) {
  const { a, b } = axesOf(e), [x, y] = alongAxes(e, p);
  return Math.atan2(y / b, x / a);
}
export const isElliptic = (e: Ent) => e.type === 'ellipse' || e.type === 'elliptical_arc';
const TAU = Math.PI * 2;
const around = (from: number, to: number) => (((to - from) % TAU) + TAU) % TAU;

export function curveOf(e: Ent): Curve | null {
  if (e.type === 'spline') {
    const s = shapeOf(e);
    if (!s) return null;
    const n = s.points.length;
    return { t0: s.knots[s.degree], t1: s.knots[n], closed: false, at: (t) => splineAt(s, t), steps: Math.max(24, n * 14) };
  }
  if (!isElliptic(e)) return null;
  if (e.type === 'ellipse') return { t0: 0, t1: TAU, closed: true, at: (t) => ellipseAt(e, t), steps: 72 };
  const t0 = ellipseParam(e, e.start!), t1 = t0 + (around(t0, ellipseParam(e, e.end!)) || TAU);
  return { t0, t1, closed: false, at: (t) => ellipseAt(e, t), steps: Math.max(8, Math.ceil(((t1 - t0) / TAU) * 72)) };
}

/** The point on a curve nearest another, to the last digits that count. */
export function nearestOn(c: Curve, to: V2): { t: number; p: V2 } {
  const step = (c.t1 - c.t0) / c.steps, far = (t: number) => hyp(c.at(t).p, to);
  // A curve can be about as near in two places, so the best few are each looked at closely.
  const seen = Array.from({ length: c.steps + 1 }, (_, i) => ({ i, d: far(c.t0 + step * i) }));
  const lows = seen.filter(({ i, d }) => d <= (seen[i - 1]?.d ?? Infinity) && d <= (seen[i + 1]?.d ?? Infinity)).sort((x, y) => x.d - y.d).slice(0, 3);
  let best = { t: c.t0, p: c.at(c.t0).p }, bestD = Infinity;
  for (const { i } of lows) {
    // Whether it's still coming nearer: halving on that finds the place far more exactly than comparing distances.
    const leaving = (t: number) => { const { p, d } = c.at(t); return (p[0] - to[0]) * d[0] + (p[1] - to[1]) * d[1]; };
    let lo = c.t0 + step * (i - 1), hi = c.t0 + step * (i + 1);
    if (!c.closed) { lo = Math.max(lo, c.t0); hi = Math.min(hi, c.t1); }
    const tries = [lo, hi, c.t0 + step * i];
    if (leaving(lo) < 0 && leaving(hi) > 0) {
      for (let k = 0; k < 60 && hi - lo > 1e-16 * Math.max(1, Math.abs(hi)); k++) {
        const mid = (lo + hi) / 2;
        if (leaving(mid) < 0) lo = mid; else hi = mid;
      }
      tries.push((lo + hi) / 2);
    }
    for (const t of tries) {
      const p = c.at(t).p, d = hyp(p, to);
      if (d < bestD) { bestD = d; best = { t, p }; }
    }
  }
  return best;
}

/**
 * Where along a spline its handles are: where it was drawn through, if that's known, or spread along it by its knots. A
 * closed one has its first point again as its last, and two control points more than that, or four if the app closed it
 * before the solver could.
 */
export function handleSpots(s: Shape, known?: number[]): number[] {
  const { knots: k, degree: p, points } = s, n = points.length, lo = k[p], hi = k[n], tol = 1e-9 * Math.max(1, Math.abs(hi - lo));
  if (known && (known.length === n || closedBy(s, known) || settles(s, known)) && Math.abs(known[0] - lo) < tol && Math.abs(known[known.length - 1] - hi) < tol && known.every((u, i) => !i || u > known[i - 1])) return known;
  return points.map((_, i) => (i === 0 ? lo : i === n - 1 ? hi : k.slice(i + 1, i + p + 1).reduce((a, b) => a + b, 0) / p));
}

/** Whether a spline kept through points has a control point to spare at its start and at its end, for a tangent there. */
export type Spares = [boolean, boolean];
/** The knots of a spline drawn through points at these parameters, with one more next to an end that has one to spare. */
const knotsFrom = (at: number[], p: number, spare: Spares = [false, false]) => {
  const u = [...(spare[0] ? [at[0]] : []), ...at, ...(spare[1] ? [at[at.length - 1]] : [])];
  const n = u.length, k: number[] = Array(p + 1).fill(u[0]);
  for (let j = 1; j < n - p; j++) k.push(u.slice(j, j + p).reduce((a, b) => a + b, 0) / p);
  return [...k, ...Array(p + 1).fill(u[n - 1])];
};

/** How far the control point next to an end is from the end, for each unit of speed the curve has there. */
const legOf = ({ degree: p, knots: k, points, weights: w }: Shape, end: 0 | 1) => {
  const n = points.length, by = w ? (end ? w[n - 1] / w[n - 2] : w[0] / w[1]) : 1;
  return ((end ? k[n + p - 1] - k[n - 1] : k[p + 1] - k[1]) / p) * by;
};
/** How a curve leaves its start and comes to its end, where that's to be so. */
type Speeds = [V2 | null, V2 | null];

/**
 * The control points that take a spline, with these knots, through a point at each of these parameters. With a control
 * point to spare at an end, it goes there with that speed.
 */
export function solveThrough(s: Shape, u: number[], at: V2[], speeds: Speeds = [null, null]): V2[] | null {
  const n = at.length + speeds.filter(Boolean).length;
  const rows = u.map((t, i) => {
    const row = new Float64Array(n + 2), { first, b } = basisAt(s, t);
    b.forEach((v, j) => { row[first + j] = v; });
    row[n] = at[i][0];
    row[n + 1] = at[i][1];
    return row;
  });
  for (const end of [1, 0] as const) {
    const v = speeds[end];
    if (!v) continue;
    const row = new Float64Array(n + 2), leg = legOf(s, end);
    row[end ? n - 2 : 0] = -1;
    row[end ? n - 1 : 1] = 1;
    row[n] = v[0] * leg;
    row[n + 1] = v[1] * leg;
    rows.splice(end ? rows.length - 1 : 1, 0, row);
  }
  const reach = s.degree;
  for (let c = 0; c < n; c++) {
    let best = c;
    for (let r = c + 1; r < Math.min(n, c + reach + 1); r++) if (Math.abs(rows[r][c]) > Math.abs(rows[best][c])) best = r;
    if (Math.abs(rows[best][c]) < 1e-12) return null;
    [rows[c], rows[best]] = [rows[best], rows[c]];
    for (let r = c + 1; r < Math.min(n, c + reach + 1); r++) {
      const f = rows[r][c] / rows[c][c];
      if (f) for (let x = c; x < n + 2; x++) rows[r][x] -= f * rows[c][x];
    }
  }
  const out: V2[] = Array(n);
  for (let c = n - 1; c >= 0; c--) {
    let x = rows[c][n], y = rows[c][n + 1];
    for (let j = c + 1; j < n; j++) if (rows[c][j]) { x -= rows[c][j] * out[j][0]; y -= rows[c][j] * out[j][1]; }
    out[c] = [x / rows[c][c], y / rows[c][c]];
  }
  // The ends are the points themselves, not a rounding away.
  out[0] = [...at[0]];
  out[n - 1] = [...at[at.length - 1]];
  return out;
}

/** The parameters for points a new spline goes through: how far it is along the straight lines between them, as the kernel has it. */
export const chordSpots = (at: V2[]) => {
  const u = [0];
  for (let i = 1; i < at.length; i++) u.push(u[i - 1] + hyp(at[i], at[i - 1]));
  return u;
};

/** The smooth curve through some points, just as the kernel makes it. None if two in a row are in one place. */
export function splineThrough(at: V2[]): Shape | null {
  const n = at.length, u = chordSpots(at);
  if (n < 2 || u.some((x, i) => i > 0 && x - u[i - 1] <= 1e-9)) return null;
  const degree = Math.min(3, n - 1), shape: Shape = { degree, knots: knotsFrom(u, degree), points: at };
  const points = solveThrough(shape, u, at);
  return points && { ...shape, points };
}

/** Whether a spline goes round to its first point again: held so by the solver, or by the app as it was before there was that. */
export const closedBy = (s: Shape, u?: number[]) => !!s.closed || heldRound(s, u);
export const heldRound = (s: Shape, u?: number[]) => !s.closed && !!u && u.length >= 4 && s.degree === 3 && s.points.length === u.length + 4;
/** The parameters of the points a closed spline of this kind goes through, from its knots. */
export const roundSpots = (knots: number[]) => knots.slice(3, -3).filter((_, i, all) => i !== 1 && i !== all.length - 2);

/** The slopes a smooth cubic has at its points, closed on itself or leaving its ends as said. */
function slopes(u: number[], at: V2[], ends: [V2, V2] | null): V2[] {
  const spans = u.length - 1, n = ends ? spans + 1 : spans, h = (i: number) => u[i + 1] - u[i];
  const rise = (i: number): V2 => [(at[i + 1][0] - at[i][0]) / h(i), (at[i + 1][1] - at[i][1]) / h(i)];
  const m = Array.from({ length: n }, (_, i) => {
    const row = new Float64Array(n + 2);
    if (ends && (i === 0 || i === n - 1)) { row[i] = 1; row.set(ends[i ? 1 : 0], n); return row; }
    const b = i ? i - 1 : spans - 1, ha = h(b), hb = h(i), ra = rise(b), rb = rise(i);
    row[b] += hb;
    row[i] += 2 * (ha + hb);
    row[(i + 1) % n] += ha;
    for (const c of [0, 1]) row[n + c] = 3 * (hb * ra[c] + ha * rb[c]);
    return row;
  });
  for (let c = 0; c < n; c++) for (let r = c + 1; r < n; r++) {
    const f = m[r][c] / m[c][c];
    if (f) for (let x = c; x < n + 2; x++) m[r][x] -= f * m[c][x];
  }
  const out: V2[] = Array(n);
  for (let c = n - 1; c >= 0; c--) {
    let x = m[c][n], y = m[c][n + 1];
    for (let j = c + 1; j < n; j++) if (m[c][j]) { x -= m[c][j] * out[j][0]; y -= m[c][j] * out[j][1]; }
    out[c] = [x / m[c][c], y / m[c][c]];
  }
  if (!ends) out.push(out[0]);
  return out;
}

/** The cubic through points at these parameters, as smooth at each of them as a cubic can be: on round if `ends` is null. */
export function cubicThrough(u: number[], at: V2[], ends: [V2, V2] | null): Shape {
  const n = u.length - 1, m = slopes(u, at, ends), knots = [u[0], u[0], u[0], ...u, u[n], u[n], u[n]];
  const points = Array.from({ length: n + 3 }, (_, i): V2 => {
    const j = Math.max(0, Math.min(n - 1, i - 1)), h = u[j + 1] - u[j];
    // The piece between two points by its own four control points, and from those this one of the whole curve's.
    let d: V2[] = [at[j], [at[j][0] + (m[j][0] * h) / 3, at[j][1] + (m[j][1] * h) / 3], [at[j + 1][0] - (m[j + 1][0] * h) / 3, at[j + 1][1] - (m[j + 1][1] * h) / 3], at[j + 1]];
    for (const t of knots.slice(i + 1, i + 4)) {
      const a = (t - u[j]) / h;
      d = d.slice(1).map((q, k): V2 => [d[k][0] * (1 - a) + q[0] * a, d[k][1] * (1 - a) + q[1] * a]);
    }
    return [d[0][0], d[0][1]];
  });
  points[0] = [...at[0]];
  points[n + 2] = [...at[n]];
  return { degree: 3, knots, points };
}

/**
 * A closed curve through points at these parameters, the last of them the first again. It has a knot more on either side of
 * where it closes, both as far from there, so the control points next to it are just as far from it on either side. With
 * that a solver can keep it smooth: it's a midpoint.
 */
export function roundThrough(u: number[], at: V2[]): Shape {
  const n = u.length - 1, near = Math.min(u[1] - u[0], u[n] - u[n - 1]) / 2;
  const s = recut(cubicThrough(u, at, null), u[0], u[n], [u[0] + near, u[n] - near])!;
  s.points[0] = [...at[0]];
  s.points[s.points.length - 1] = [...at[0]];
  return s;
}
/** A closed curve through points at these parameters, the last of them the first again, for the solver to hold closed. */
export function closedThrough(u: number[], at: V2[]): Shape {
  const s = cubicThrough(u, [...at.slice(0, -1), at[0]], null);
  return { ...s, closed: true };
}
/** The same curve as an open one that ends where it starts, without the two knots the app has put beside there. */
export function plainRound(s: Shape): Shape {
  if (s.closed) { const { closed: _, ...open } = s; return open; }
  let out = s;
  for (const k of [s.knots[4], s.knots[s.knots.length - 5]]) out = withoutKnot(out, k) ?? out;
  return out;
}

/** The smooth closed curve through some points and back to the first, which isn't among them twice. None if two in a row are in one place. */
export function splineRound(at: V2[]): { shape: Shape; u: number[] } | null {
  const all = [...at, at[0]], u = chordSpots(all);
  if (at.length < 3 || u.some((x, i) => i > 0 && x - u[i - 1] <= 1e-9)) return null;
  return { shape: closedThrough(u, all), u };
}

/** What a spline has to keep to besides its points: a point it goes through at a parameter, or the way it leaves an end. */
export type Hold = { t: number; at: V2 } | { end: 'start' | 'end'; way: V2 };

/**
 * The control points closest to going through `at`, that go exactly through those of them in `exact`, and keep to `holds`.
 * All of that is linear in the control points, so it's solved at once, and nothing gets thrown far off. Where there's a
 * control point to spare, nothing says how far it is from the end but `speeds`, and those give way to anything else.
 */
function solveHeld(s: Shape, u: number[], at: V2[], exact: Set<number>, holds: Hold[], speeds: Speeds = [null, null]): V2[] | null {
  // The points could take a tangent's end back past where it starts, so then the speed has more of a say.
  if (speeds[0] || speeds[1]) { for (const least of [1e-6, 1e-4, 1e-2, 1]) { const out = held(s, u, at, exact, holds, speeds, least); if (out) return out; } return null; }
  return held(s, u, at, exact, holds, speeds, 0);
}
function held(s: Shape, u: number[], at: V2[], exact: Set<number>, holds: Hold[], speeds: Speeds, least: number): V2[] | null {
  const n = at.length + speeds.filter(Boolean).length, rules: { row: Float64Array; is: number }[] = [];
  const through = (t: number, p: V2) => {
    const { first, b } = basisAt(s, t);
    for (const c of [0, 1]) {
      const row = new Float64Array(2 * n);
      b.forEach((v, j) => { row[2 * (first + j) + c] = v; });
      rules.push({ row, is: p[c] });
    }
  };
  exact.forEach((i) => through(u[i], at[i]));
  for (const h of holds) {
    if ('t' in h) { through(h.t, h.at); continue; }
    const [p, q] = h.end === 'start' ? [0, 1] : [n - 1, n - 2], len = Math.hypot(...h.way), row = new Float64Array(2 * n);
    if (len < 1e-12) return null;
    row[2 * q] = -h.way[1] / len; row[2 * q + 1] = h.way[0] / len;
    row[2 * p] = h.way[1] / len; row[2 * p + 1] = -h.way[0] / len;
    rules.push({ row, is: 0 });
  }
  const size = 2 * n + rules.length;
  if (rules.length > 2 * n) return null;
  const m = Array.from({ length: size }, () => new Float64Array(size + 1));
  u.forEach((t, i) => {
    const { first, b } = basisAt(s, t);
    b.forEach((v, j) => {
      for (const c of [0, 1]) {
        const r = m[2 * (first + j) + c];
        r[size] += v * at[i][c];
        b.forEach((w, k) => { r[2 * (first + k) + c] += v * w; });
      }
    });
  });
  for (const end of [0, 1] as const) {
    const v = speeds[end];
    if (!v) continue;
    const leg = legOf(s, end), [p, q] = end ? [n - 2, n - 1] : [0, 1];
    for (const c of [0, 1]) {
      const a = m[2 * p + c], b = m[2 * q + c];
      a[2 * p + c] += least; a[2 * q + c] -= least; a[size] -= least * v[c] * leg;
      b[2 * q + c] += least; b[2 * p + c] -= least; b[size] += least * v[c] * leg;
    }
  }
  rules.forEach(({ row, is }, i) => {
    for (let c = 0; c < 2 * n; c++) m[2 * n + i][c] = m[c][2 * n + i] = row[c];
    m[2 * n + i][size] = is;
  });
  for (let c = 0; c < size; c++) {
    let best = c;
    for (let r = c + 1; r < size; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
    if (Math.abs(m[best][c]) < (n > at.length ? 1e-13 : 1e-9)) return null;
    [m[c], m[best]] = [m[best], m[c]];
    for (let r = c + 1; r < size; r++) {
      const f = m[r][c] / m[c][c];
      if (f) for (let x = c; x <= size; x++) m[r][x] -= f * m[c][x];
    }
  }
  const x = new Float64Array(size);
  for (let c = size - 1; c >= 0; c--) {
    let v = m[c][size];
    for (let j = c + 1; j < size; j++) v -= m[c][j] * x[j];
    x[c] = v / m[c][c];
  }
  const out = Array.from({ length: n }, (_, i): V2 => [x[2 * i], x[2 * i + 1]]);
  if (exact.has(0)) out[0] = [...at[0]];
  if (exact.has(at.length - 1)) out[n - 1] = [...at[at.length - 1]];
  // Tangent the other way round is a cusp, not what it was.
  for (const h of holds) if ('way' in h) {
    const [p, q] = h.end === 'start' ? [out[0], out[1]] : [out[n - 2], out[n - 1]];
    if ((q[0] - p[0]) * h.way[0] + (q[1] - p[1]) * h.way[1] <= 0) return null;
  }
  return out;
}

/**
 * The same spline taken through other points. One drawn through points has its parameters stretched as the points move
 * apart, as if it had been drawn there. Any other keeps its own. With `holds` it goes exactly only through the points in
 * `exact`, and through the others as nearly as those let it. A tangent at an end would throw those others far off, as
 * there's nothing else in the curve to give way, so the parameters near that end give way first. With a control point to
 * spare there, the tangent has that to itself: the curve goes through all its points, and leaves the end as fast as it did.
 */
export function moveThrough(s: Shape, u: number[], to: V2[], holds: Hold[] = [], exact = new Set<number>()): { shape: Shape; u: number[] } | null {
  const was = u.map((t) => splineAt(s, t).p), scale = Math.max(1, Math.abs(u[u.length - 1]));
  const round = closedBy(s, u), last = u.length - 1, spare: Spares = round ? [false, false] : sparesOf(s, u, holds.flatMap((h) => ('end' in h ? [h.end] : []))), spares = spare[0] || spare[1];
  const drawn = !s.weights && isDrawn(s, u, spare, scale);
  const speeds = ([0, 1] as const).map((end): V2 | null => {
    if (!spare[end]) return null;
    const { d } = splineAt(s, end ? s.knots[s.points.length] : s.knots[s.degree]), h = holds.find((x) => 'end' in x && x.end === (end ? 'end' : 'start'));
    if (!h || !('way' in h)) return d;
    const by = Math.hypot(...d) / Math.hypot(...h.way);
    return Number.isFinite(by) ? [h.way[0] * by, h.way[1] * by] : d;
  }) as Speeds;
  const stretched = (by?: Map<number, number>) => {
    const next = [u[0]];
    for (let i = 1; i <= last; i++) {
      const before = hyp(was[i], was[i - 1]), now = hyp(to[i], to[i - 1]);
      if (now <= 1e-9) return null;
      next.push(next[i - 1] + (before > 1e-9 ? ((u[i] - u[i - 1]) * now) / before : now) * Math.exp(by?.get(i) ?? 0));
    }
    return next;
  };
  if (round) {
    const next = stretched();
    return next && { shape: s.closed ? closedThrough(next, to) : roundThrough(next, [...to.slice(0, -1), to[0]]), u: next };
  }
  const taken = (by?: Map<number, number>) => {
    const next = drawn ? stretched(by) : u;
    if (!next) return null;
    const shape = drawn ? { ...s, knots: knotsFrom(next, s.degree, spare) } : s;
    // Where a parameter goes as they stretch.
    const along = (t: number) => {
      let i = 0;
      while (i < last - 1 && t >= u[i + 1]) i++;
      return next[i] + ((t - u[i]) * (next[i + 1] - next[i])) / (u[i + 1] - u[i]);
    };
    const alone = holds.every((h) => 'end' in h && spare[h.end === 'end' ? 1 : 0]);
    const points = alone ? solveThrough(shape, next, to, speeds) : solveHeld(shape, next, to, exact, holds.map((h) => ('t' in h ? { ...h, t: along(h.t) } : h)), speeds);
    return points && { shape: { ...shape, points }, u: next };
  };
  const first = taken(), loose = to.map((_, i) => i).filter((i) => !exact.has(i)), ends = holds.flatMap((h) => ('end' in h && !spares ? [h.end] : []));
  if (!drawn || !ends.length || !loose.length) return first;
  const give = [...new Set(ends.flatMap((end) => [0, 1, 2].map((k) => (end === 'start' ? 1 + k : last - k))))].filter((i) => i >= 1 && i <= last);
  return easedThrough(first, give, loose, to, taken) ?? first;
}

type Taken = { shape: Shape; u: number[] } | null;
/** The most that a stretch of a spline's parameters gives way for a tangent, either way: about three times. */
const MOST_GIVE = 1.1;
/** The one, with the stretches `give` between its points made longer or shorter, that comes nearest to its loose points, by as little of that as it takes. */
function easedThrough(first: Taken, give: number[], loose: number[], to: V2[], taken: (by: Map<number, number>) => Taken): Taken {
  const none = give.map(() => 0), wide = Math.max(...to.map((p) => hyp(p, to[0]))), far = (t: Taken) => t && loose.flatMap((i) => { const p = splineAt(t.shape, t.u[i]).p; return [p[0] - to[i][0], p[1] - to[i][1]]; });
  const look = (x: number[]) => { const t = taken(new Map(give.map((i, k) => [i, x[k]]))); return t && settles(t.shape, t.u) ? t : null; };
  const size = (r: number[]) => Math.hypot(...r);
  type Try = { t: Taken; off: number[] };
  const eased = (x: number[], from?: Try): Try | null => {
    const start = from ? from.t : look(x), begun = far(start);
    if (!begun) return null;
    let best = start, off: number[] = begun, slack = 1e-3;
    for (let round = 0; round < (to.length > 30 ? 4 : 14) && size(off) > 1e-9; round++) {
      const at = off, rows = give.map((_, k) => { const d = x[k] > MOST_GIVE - 1e-3 ? -1e-4 : 1e-4, r = far(look(x.map((v, i) => (i === k ? v + d : v)))); return r ? r.map((v, i) => (v - at[i]) / d) : at.map(() => 0); });
      const m = rows.map((a) => rows.map((b) => a.reduce((sum, v, i) => sum + v * b[i], 0))), most = Math.max(...m.map((r, i) => r[i]));
      if (!(most > 1e-18)) break;
      let better = false;
      for (let go = 0; go < 6 && !better; go++) {
        const step = solved(m.map((r, i) => r.map((v, j) => (i === j ? v + slack * most : v))), rows.map((r) => -r.reduce((sum, v, i) => sum + v * at[i], 0)));
        const next = step && x.map((v, i) => Math.max(-MOST_GIVE, Math.min(MOST_GIVE, v + step[i]))), t = next && look(next), r = t && far(t);
        if (r && size(r) < size(at) * (1 - 1e-6)) { x = next!; best = t; off = r; better = true; slack = Math.max(1e-9, slack / 10); }
        else slack = Math.min(100, Math.max(1e-6, slack) * 10);
      }
      if (!better) break;
    }
    return { t: best, off };
  };
  const was = far(first), near = was && eased(none, { t: first, off: was });
  if (near && size(near.off) < 1e-3 * wide) return near.t;
  // Pulled hard to one side, there's often a better way that isn't beside the one it was, or that one isn't possible at all.
  let best = near;
  for (const by of [[0.9, 0.7, 0.5], [1, 1, 0.7], [1, 1, 0.3], [0.4, 0, 0], [-0.4, 0, 0]]) {
    const other = eased(give.map((_, i) => by[i % 3]));
    if (other && (!best || size(other.off) < size(best.off) * (best === near ? 0.5 : 1))) best = other;
  }
  return best && best.t;
}
/** A small set of linear equations. */
function solved(m: number[][], is: number[]): number[] | null {
  const n = is.length, a = m.map((r, i) => [...r, is[i]]);
  for (let c = 0; c < n; c++) {
    let best = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[best][c])) best = r;
    if (Math.abs(a[best][c]) < 1e-30) return null;
    [a[c], a[best]] = [a[best], a[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = a[r][c] / a[c][c]; for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k]; }
  }
  return a.map((r, i) => r[n] / r[i]);
}

/** Which pieces of a spline there are between two parameters, exactly: the same curve, cut there, or carried on as its last piece goes. `more` are knots to have as well. */
export function recut(s: Shape, a: number, b: number, more: number[] = []): Shape | null {
  const { degree: p, knots: k, points, weights } = s, n = points.length, tol = 1e-6 * (k[n] - k[p]);
  if (!(b - a > tol)) return null;
  // A knot next to a cut would leave a piece too short to build with. Leaving it out changes nothing that counts.
  const inner = [...k.slice(p + 1, n), ...more].sort((x, y) => x - y).filter((x, i, all) => {
    const t = all[i - 1] === x || all[i + 1] === x ? tol * 1e-3 : tol;
    return x > a + t && x < b - t;
  });
  const knots = [...Array(p + 1).fill(a), ...inner, ...Array(p + 1).fill(b)] as number[], count = inner.length + p + 1;
  const out = Array.from({ length: count }, (_, i) => {
    // Any piece this control point has a say in tells where it is.
    let m = -1;
    for (let j = Math.max(p, i); j <= Math.min(count - 1, i + p); j++) if (m < 0 || knots[j + 1] - knots[j] > knots[m + 1] - knots[m]) m = j;
    const span = spanOf(k, n, p, (knots[m] + knots[m + 1]) / 2);
    let d = Array.from({ length: p + 1 }, (_, j) => {
      const q = points[span - p + j], w = weights?.[span - p + j] ?? 1;
      return [q[0] * w, q[1] * w, w];
    });
    for (let r = 1; r <= p; r++) {
      const t = knots[i + r];
      d = d.slice(1).map((q, j) => {
        const at = span - p + r + j, x = (t - k[at]) / (k[at + p - r + 1] - k[at]);
        return q.map((v, c) => d[j][c] * (1 - x) + v * x);
      });
    }
    return d[0];
  });
  if (out.some((q) => !(q[2] > 1e-9))) return null;
  return { degree: p, knots, points: out.map(([x, y, w]): V2 => [x / w, y / w]), ...(weights ? { weights: out.map((q) => q[2]) } : {}) };
}

/** Two pieces, one ending where the other begins, as one curve. Where it runs on smoothly there, nothing of the joint is left. */
export function joined(a: Shape, b: Shape): Shape {
  const p = a.degree, at = a.knots[a.points.length], by = at - b.knots[p];
  const wa = a.weights ?? a.points.map(() => 1), wb = b.weights ?? b.points.map(() => 1), k = wa[wa.length - 1] / wb[0];
  let out: Shape = { degree: p, knots: [...a.knots.slice(0, -1), ...b.knots.slice(p + 1).map((x) => x + by)], points: [...a.points, ...b.points.slice(1)] };
  if (a.weights || b.weights) return { ...out, weights: [...wa, ...wb.slice(1).map((w) => w * k)] };
  for (let i = 1; i < p; i++) {
    const less = withoutKnot(out, at);
    if (!less) break;
    out = less;
  }
  return out;
}

/** The same curve with a knot there once less, if it's the same without it. */
function withoutKnot(s: Shape, u: number): Shape | null {
  const { degree: p, knots: k, points } = s, r = k.lastIndexOf(u), mult = r - k.indexOf(u) + 1, first = r - p, last = r - mult;
  const P = points.map((q): V2 => [...q]), before: V2[] = [P[first - 1]], after: V2[] = [P[last + 1]];
  const share = (i: number) => (u - k[i]) / (k[i + p + 1] - k[i]);
  let i = first, j = last;
  while (j > i) {
    const x = share(i), y = share(j), l = before[before.length - 1], m = after[0];
    before.push([(P[i][0] - (1 - x) * l[0]) / x, (P[i][1] - (1 - x) * l[1]) / x]);
    after.unshift([(P[j][0] - y * m[0]) / (1 - y), (P[j][1] - y * m[1]) / (1 - y)]);
    i++; j--;
  }
  const l = before[before.length - 1], m = after[0], tol = 1e-10 * Math.max(1, ...points.flat().map(Math.abs));
  // Odd: the one in the middle has to lie where the two sides say. Even: both sides have to come to the same place.
  const x = i === j ? share(i) : 0, is: V2 = i === j ? [x * m[0] + (1 - x) * l[0], x * m[1] + (1 - x) * l[1]] : m;
  if (hyp(is, i === j ? P[i] : l) > tol) return null;
  // The two sides replace what lay between them; an even count has one place from both.
  const mid = i === j ? [...before.slice(1), ...after.slice(0, -1)] : [...before.slice(1), ...after.slice(1, -1)];
  return { ...s, knots: k.filter((_, q) => q !== r), points: [...P.slice(0, first), ...mid, ...P.slice(last + 1)] };
}

/** How fast a curve turns to its left there: one over the radius it bends with. */
export function bendAt(c: Curve, t: number) {
  const h = 1e-5 * (c.t1 - c.t0), { d } = c.at(t), a = c.at(t - h).d, b = c.at(t + h).d, v = Math.hypot(...d);
  return ((d[0] * (b[1] - a[1]) - d[1] * (b[0] - a[0])) / (2 * h)) / v ** 3;
}

// ----- Splines the solver keeps on the points they were drawn through -----

/**
 * The parameters of the points a spline is kept through, one for each control point but the one or two that are left to its
 * tangents, next to its ends. None if it's only its control points.
 * A closed one's first point comes again at the end, though the file has it once.
 */
export const keptAt = (e: Ent): number[] | null => {
  if (e.type !== 'spline' || !Array.isArray(e.through_at) || !Array.isArray(e.points)) return null;
  if (e.closed) return e.through_at.length === e.points.length - 3 && Array.isArray(e.knots) ? [...e.through_at, e.knots[e.points.length]] : null;
  const spare = e.points.length - e.through_at.length;
  return spare === 0 || ((spare === 1 || spare === 2) && e.through_at.length > 1) ? e.through_at : null;
};
/** Such a list as the file has it. */
export const listOf = (u: number[], closed?: unknown) => (closed ? u.slice(0, -1) : [...u]);
/** The points a spline is kept through, by name: a place on it like an end is, and nothing beside it. */
export const keptRef = (id: number, i: number, n: number) => (i === 0 ? `${id}.start` : i === n - 1 ? `${id}.end` : `${id}.t${i}`);

/** How much control point `i` counts at a parameter. */
const sayOf = (s: Shape, i: number, t: number) => { const { first, b } = basisAt(s, t); return b[i - first] ?? 0; };
/** The kernel wants a ten-thousandth for each control point at its own parameter, or the points don't say what the curve is. */
const LEAST_SAY = 1e-3;
/** Whether a spline can be kept through its points at these parameters. */
export function settles(s: Shape, u: number[], spare?: Spares): boolean {
  const n = s.points.length;
  if (s.closed) return s.degree === 3 && u.length === n - 2 && u.length >= 4 && u.every((t, i) => t === s.knots[i + 3] && (!i || t > u[i - 1]));
  const more = n - u.length, last = u.length - 1;
  if (more < 0 || more > 2 || last < 1 || u[0] !== s.knots[s.degree] || u[last] !== s.knots[n] || u.some((t, i) => i > 0 && !(t > u[i - 1]))) return false;
  const by = more && (spare ?? sparesOf(s, u))[0] ? 1 : 0;
  return u.every((t, i) => !i || i === last || sayOf(s, i + by, t) >= LEAST_SAY);
}
/**
 * Which of its ends a spline has a control point to spare at. With one, that's where something holds it, if that's known, or
 * where its knots say it was put, or where the others then fit their points best.
 */
export function sparesOf(s: Shape, u: number[], held: ('start' | 'end')[] = []): Spares {
  const { degree: p, knots: k, points } = s, more = points.length - u.length;
  if (more !== 1) return [more === 2, more === 2];
  if (new Set(held).size === 1) return [held[0] === 'start', held[0] === 'end'];
  for (const start of [true, false]) if (isDrawn(s, u, [start, !start])) return [start, !start];
  const off = (by: number) => u.reduce((sum, t, i) => (i && i < u.length - 1 ? sum + Math.abs(k.slice(i + by + 1, i + by + p + 1).reduce((a, b) => a + b, 0) / p - t) : sum), 0);
  return off(1) <= off(0) ? [true, false] : [false, true];
}
/** Whether a spline has the knots of one drawn through its points, with a control point to spare at these ends. */
export const isDrawn = (s: Shape, u: number[], spare: Spares, scale = Math.max(1, Math.abs(u[u.length - 1]))) => knotsFrom(u, s.degree, spare).every((k, i, all) => all.length === s.knots.length && Math.abs(k - s.knots[i]) < 1e-9 * scale);

/** The same curve with a degree more, for one that's a single piece. */
function raised(s: Shape): Shape {
  const p = s.degree, w = s.weights ?? s.points.map(() => 1), q = s.points.map((x, i) => [x[0] * w[i], x[1] * w[i], w[i]]);
  const out = Array.from({ length: p + 2 }, (_, i) => { const a = i / (p + 1); return [0, 1, 2].map((c) => (i ? a * q[i - 1][c] : 0) + (i <= p ? (1 - a) * q[i][c] : 0)); });
  return { degree: p + 1, knots: [s.knots[0], ...s.knots, s.knots[s.knots.length - 1]], points: out.map((x): V2 => [x[0] / x[2], x[1] / x[2]]), ...(s.weights ? { weights: out.map((x) => x[2]) } : {}) };
}

/**
 * A spline kept through points with a control point to spare at the ends that `want` one, for tangents, and none at the
 * others. One more leaves the curve just as it is. One less can't, so the curve is then the one through the same points
 * that's drawn through them, or if it wasn't, the one nearest to what it was. None if that can't be kept.
 */
export function withSpares(s: Shape, u: number[], want: Spares): Shape | null {
  if (s.closed) return null;
  const had = sparesOf(s, u);
  return sparedAs(s, u, had, want) ?? (had[0] !== had[1] ? sparedAs(s, u, [had[1], had[0]], want) : null);
}
function sparedAs(s: Shape, u: number[], has: Spares, want: Spares): Shape | null {
  let now: Shape | null = s;
  for (const end of [0, 1] as const) if (now && has[end] && !want[end]) { has = [end ? has[0] : false, end ? false : has[1]]; now = spareLess(now, u, has); }
  for (const end of [0, 1] as const) if (now && !has[end] && want[end]) { has = [end ? has[0] : true, end ? true : has[1]]; now = spareMore(now, u, has, end); }
  return now && settles(now, u, want) ? now : null;
}
function spareMore(s: Shape, u: number[], has: Spares, end: 0 | 1): Shape | null {
  if (s.degree < 3 && s.points.length === s.degree + 1) return raised(s);
  const p = s.degree, last = u.length - 1, near = end ? [...u].reverse() : u;
  // Where a spline drawn with it has it. For any other, the widest gap near that end does as well, if it doesn't lie right on a knot.
  const own = end ? knotsFrom(u, p, has).slice(-p - 2)[0] : knotsFrom(u, p, has)[p + 1], all = [...new Set(s.knots)];
  const wide = Math.abs(u[last] - u[0]), taken = (t: number) => all.some((k) => Math.abs(k - t) < 1e-5 * wide);
  const gaps = all.slice(1).map((k, i) => ({ at: (k + all[i]) / 2, size: k - all[i] })).filter((g) => Math.abs(g.at - near[0]) < Math.abs(near[Math.min(3, last)] - near[0]));
  for (const t of [own, ...gaps.sort((a, b) => b.size - a.size).map((g) => g.at)]) {
    const out = taken(t) ? null : recut(s, u[0], u[last], [t]);
    if (out && out.points.length === s.points.length + 1 && settles(out, u, has)) return out;
  }
  return null;
}
function spareLess(s: Shape, u: number[], has: Spares): Shape | null {
  const n = s.points.length - 1, p = Math.min(s.degree, n - 1), at = u.map((t) => splineAt(s, t).p), last = u.length - 1, had = sparesOf(s, u);
  const speeds = ([0, 1] as const).map((end) => (has[end] ? splineAt(s, u[end ? last : 0]).d : null)) as Speeds;
  const made = (knots: number[], weights?: number[]) => { const shape: Shape = { degree: p, knots, points: Array(n).fill([0, 0]), ...(weights ? { weights } : {}) }, points = solveThrough(shape, u, at, speeds); return points && settles({ ...shape, points }, u, has) ? { ...shape, points } : null; };
  if (p < s.degree || (!s.weights && isDrawn(s, u, had))) { const drawn = made(knotsFrom(u, p, has)); if (drawn) return drawn; }
  const spots = Array.from({ length: 65 }, (_, i) => u[0] + ((u[last] - u[0]) * i) / 64), then = spots.map((t) => splineAt(s, t).p);
  let best: Shape | null = null, least = Infinity;
  for (let i = s.degree + 1; i < s.points.length; i++) {
    const w = s.weights && [...s.weights.slice(0, i - 1), ...s.weights.slice(i)];
    const shape = p < s.degree ? null : made(s.knots.filter((_, j) => j !== i), w), off = shape ? Math.max(...spots.map((t, j) => hyp(splineAt(shape, t).p, then[j]))) : Infinity;
    if (off < least) { best = shape; least = off; }
  }
  return best ?? made(knotsFrom(u, p, has));
}
/** What makes this curve one that's kept through its points at these parameters. */
export const keptAs = (s: Shape, u: number[]) => ({ points: s.points, degree: s.degree, knots: s.knots, ...(s.weights ? { weights: s.weights } : {}), ...(s.closed ? { closed: true } : {}), through_at: listOf(u, s.closed) });

/**
 * Parameters to keep a curve through that has more control points than points anyone wants, as a piece of a longer one
 * does: those wanted, and as many more where the rest of its control points count most, but for those to `spare` for a
 * tangent. None if the wanted ones don't fit.
 */
export function settledAt(s: Shape, wanted: number[], spare: Spares = [false, false]): number[] | null {
  const by = spare[0] ? 1 : 0, n = s.points.length - by - (spare[1] ? 1 : 0), lo = s.knots[s.degree], hi = s.knots[s.points.length], near = 1e-6 * (hi - lo);
  const want = [lo, ...wanted.filter((t) => t > lo + near && t < hi - near), hi], extra = n - want.length;
  if (extra < 0) return null;
  const say = (i: number, t: number) => (i === n - 1 ? 1 : sayOf(s, i + by, t));
  // For each control point, with so many of the wanted ones used up: the best way so far, by the least anyone counts in it.
  let ways = new Map<number, { u: number[]; least: number }>([[1, { u: [lo], least: 1 }]]);
  for (let i = 1; i < n; i++) {
    const next: typeof ways = new Map(), own = s.knots.slice(i + by + 1, i + by + s.degree + 1).reduce((a, b) => a + b, 0) / s.degree;
    const put = (j: number, u: number[], least: number) => { if (least >= LEAST_SAY && least > (next.get(j)?.least ?? 0)) next.set(j, { u, least }); };
    for (const [j, w] of ways) {
      const last = w.u[i - 1], to = want[j];
      if (j < want.length && (j < want.length - 1 || i === n - 1)) put(j + 1, [...w.u, to], Math.min(w.least, say(i, to)));
      if (i - j >= extra || j >= want.length || to - last < 4 * near) continue;
      const t = Math.min(to - (to - last) / 4, Math.max(last + (to - last) / 4, own));
      put(j, [...w.u, t], Math.min(w.least, say(i, t)));
    }
    ways = next;
  }
  const u = ways.get(want.length)?.u;
  return u && settles(s, u, spare) ? u : null;
}

/** A spline with other knots, through these points at those parameters. Where it has a control point to spare, it leaves that end as fast as it did. */
export function knottedAs(s: Shape, knots: number[], u: number[], at: V2[]): V2[] | null {
  const spare = sparesOf(s, u), n = s.points.length;
  return solveThrough({ ...s, knots }, u, at, [spare[0] ? splineAt(s, s.knots[s.degree]).d : null, spare[1] ? splineAt(s, s.knots[n]).d : null]);
}

/** The most an offset of a free-form curve is off a true one, which no spline can be exactly. */
export const OFFSET_TOL = 1e-3;

/**
 * A smooth spline along a curve that isn't one, off it by no more than `tol` anywhere it's looked at, which is five places
 * between each two of its points. Those start at `breaks`. None if it takes too many, as where the curve has a corner.
 */
export function fitted(at: (t: number) => { p: V2; d: V2 }, breaks: number[], closed: boolean, tol: number): Shape | null {
  let u = breaks;
  for (let round = 0; round < 14 && u.length < 400; round++) {
    const pts = u.map((t) => at(t).p);
    if (closed) pts[pts.length - 1] = [...pts[0]];
    const s = cubicThrough(u, pts, closed ? null : [at(u[0]).d, at(u[u.length - 1]).d]), next = [u[0]];
    for (let i = 1; i < u.length; i++) {
      const off = [1, 2, 3, 4, 5].some((k) => { const t = u[i - 1] + ((u[i] - u[i - 1]) * k) / 6; return hyp(splineAt(s, t).p, at(t).p) > tol * 0.95; });
      if (off) next.push((u[i - 1] + u[i]) / 2);
      next.push(u[i]);
    }
    if (next.length === u.length) return s;
    u = next;
  }
  return null;
}

// ----- Points put into a spline and taken out of it -----

const between = (u: number[], t: number) => { const i = u.findIndex((x) => x > t), near = 1e-3; return i > 0 && t - u[i - 1] > near * (u[i] - u[i - 1]) && u[i] - t > near * (u[i] - u[i - 1]) ? i : -1; };
/** The same curve kept through one more point, at a parameter between two of those it has, and which one that is. None if that's right on one. */
export function withPoint(s: Shape, u: number[], t: number): { shape: Shape; u: number[]; k: number } | null {
  const k = between(u, t);
  if (k < 0) return null;
  const want = [...u.slice(0, k), t, ...u.slice(k)];
  // Smooth through all its points and those already on it, it can only be the same curve.
  if (s.closed) return { shape: closedThrough(want, want.map((x) => splineAt(s, x).p)), u: want, k };
  const shape = recut(s, u[0], u[u.length - 1], [t]), at = shape && settledAt(shape, want, sparesOf(s, u));
  return shape && at && at.length === want.length ? { shape, u: at, k } : null;
}
/** The spline through the rest of its points without this one, drawn as those would be. None if too few are left. */
export function withoutPoint(s: Shape, u: number[], k: number): { shape: Shape; u: number[] } | null {
  const at = (s.closed ? u.slice(0, -1) : u).map((t) => splineAt(s, t).p).filter((_, i) => i !== k);
  if (s.closed) return at.length < 3 ? null : splineRound(at);
  const by = chordSpots(at), last = u.length - 1, spare = sparesOf(s, u);
  if (at.length < 2) return null;
  // A tangent at an end it still has stays as it is.
  if (spare[0] || spare[1]) {
    const speeds = ([0, 1] as const).map((end) => (spare[end] ? splineAt(s, u[k === (end ? last : 0) ? (end ? last - 1 : 1) : end ? last : 0]).d : null)) as Speeds;
    const n = at.length + spare.filter(Boolean).length, degree = Math.min(3, n - 1), plain: Shape = { degree, knots: knotsFrom(by, degree, spare), points: Array(n).fill([0, 0]) };
    const points = by.some((x, i) => i > 0 && x - by[i - 1] <= 1e-9) ? null : solveThrough(plain, by, at, speeds);
    return points && settles({ ...plain, points }, by) ? { shape: { ...plain, points }, u: by } : null;
  }
  const shape = splineThrough(at);
  return shape && settles(shape, by) ? { shape, u: by } : null;
}
/** A closed spline that closes at another of its points: the same curve, counted from there. */
export function closingAt(s: Shape, u: number[], k: number): { shape: Shape; u: number[] } {
  const wide = u[u.length - 1] - u[0], open = u.slice(0, -1), at = open.map((t) => splineAt(s, t).p), by = open[k];
  const next = [...open.slice(k), ...open.slice(0, k).map((t) => t + wide), by + wide].map((t) => t - by), pts = [...at.slice(k), ...at.slice(0, k), at[k]];
  return { shape: closedThrough(next, pts), u: next };
}
