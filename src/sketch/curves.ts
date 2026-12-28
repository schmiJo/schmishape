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

export interface Shape { points: V2[]; degree: number; knots: number[]; weights?: number[] }
export function shapeOf(e: Ent): Shape | null {
  if (!Array.isArray(e.points) || e.points.length < 2) return e.through?.length > 1 ? splineThrough(e.through) : null;
  const degree = Math.min(e.degree ?? 3, e.points.length - 1);
  return { points: e.points, degree, knots: e.knots ?? knotsOf(e.points.length, degree), weights: e.weights };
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

/** Where along a spline its handles are: where it was drawn through, if that's known, or spread along it by its knots. */
export function handleSpots(s: Shape, known?: number[]): number[] {
  const { knots: k, degree: p, points } = s, n = points.length, lo = k[p], hi = k[n], tol = 1e-9 * Math.max(1, Math.abs(hi - lo));
  if (known && known.length === n && Math.abs(known[0] - lo) < tol && Math.abs(known[n - 1] - hi) < tol && known.every((u, i) => !i || u > known[i - 1])) return known;
  return points.map((_, i) => (i === 0 ? lo : i === n - 1 ? hi : k.slice(i + 1, i + p + 1).reduce((a, b) => a + b, 0) / p));
}

const knotsFrom = (u: number[], p: number) => {
  const n = u.length, k: number[] = Array(p + 1).fill(u[0]);
  for (let j = 1; j < n - p; j++) k.push(u.slice(j, j + p).reduce((a, b) => a + b, 0) / p);
  return [...k, ...Array(p + 1).fill(u[n - 1])];
};

/** The control points that take a spline, with these knots, through a point at each of these parameters. */
function solveThrough(s: Shape, u: number[], at: V2[]): V2[] | null {
  const n = at.length;
  const rows = u.map((t, i) => {
    const row = new Float64Array(n + 2), { first, b } = basisAt(s, t);
    b.forEach((v, j) => { row[first + j] = v; });
    row[n] = at[i][0];
    row[n + 1] = at[i][1];
    return row;
  });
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
  out[n - 1] = [...at[n - 1]];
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

/** What a spline has to keep to besides its points: a point it goes through at a parameter, or the way it leaves an end. */
export type Hold = { t: number; at: V2 } | { end: 'start' | 'end'; way: V2 };

/**
 * The control points closest to going through `at`, that go exactly through those of them in `exact`, and keep to `holds`.
 * All of that is linear in the control points, so it's solved at once, and nothing gets thrown far off.
 */
function solveHeld(s: Shape, u: number[], at: V2[], exact: Set<number>, holds: Hold[]): V2[] | null {
  const n = at.length, rules: { row: Float64Array; is: number }[] = [];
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
  rules.forEach(({ row, is }, i) => {
    for (let c = 0; c < 2 * n; c++) m[2 * n + i][c] = m[c][2 * n + i] = row[c];
    m[2 * n + i][size] = is;
  });
  for (let c = 0; c < size; c++) {
    let best = c;
    for (let r = c + 1; r < size; r++) if (Math.abs(m[r][c]) > Math.abs(m[best][c])) best = r;
    if (Math.abs(m[best][c]) < 1e-9) return null;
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
  const out = at.map((_, i): V2 => [x[2 * i], x[2 * i + 1]]);
  for (const i of [0, n - 1]) if (exact.has(i)) out[i] = [...at[i]];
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
 * `exact`, and through the others as nearly as those let it.
 */
export function moveThrough(s: Shape, u: number[], to: V2[], holds: Hold[] = [], exact = new Set<number>()): { shape: Shape; u: number[] } | null {
  const was = u.map((t) => splineAt(s, t).p), scale = Math.max(1, Math.abs(u[u.length - 1]));
  const drawn = !s.weights && knotsFrom(u, s.degree).every((k, i) => Math.abs(k - s.knots[i]) < 1e-9 * scale);
  let shape: Shape = { ...s }, next = u;
  if (drawn) {
    next = [u[0]];
    for (let i = 1; i < u.length; i++) {
      const before = hyp(was[i], was[i - 1]), now = hyp(to[i], to[i - 1]);
      if (now <= 1e-9) return null;
      next.push(next[i - 1] + (before > 1e-9 ? ((u[i] - u[i - 1]) * now) / before : now));
    }
    shape = { ...s, knots: knotsFrom(next, s.degree) };
  }
  // Where a parameter goes as they stretch.
  const along = (t: number) => {
    let i = 0;
    while (i < u.length - 2 && t >= u[i + 1]) i++;
    return next[i] + ((t - u[i]) * (next[i + 1] - next[i])) / (u[i + 1] - u[i]);
  };
  const points = holds.length ? solveHeld(shape, next, to, exact, holds.map((h) => ('t' in h ? { ...h, t: along(h.t) } : h))) : solveThrough(shape, next, to);
  return points && { shape: { ...shape, points }, u: next };
}
