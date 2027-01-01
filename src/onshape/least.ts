import type { V3 } from './model';

/** What a distance is measured to: a point, a straight piece, or a whole circle. */
export type Reach = { type: 'point'; at: V3 } | { type: 'line'; start: V3; end: V3 } | { type: 'circle'; center: V3; axis: V3; radius: number };

const sub = (a: V3, b: V3) => a.map((x, i) => x - b[i]) as V3;
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const size = (a: V3) => Math.hypot(...a);
const on = (a: V3, d: V3, t: number) => a.map((x, i) => x + d[i] * t) as V3;
const clamp = (t: number) => Math.max(0, Math.min(1, t));

const toLine = (p: V3, a: V3, b: V3) => { const d = sub(b, a), n = dot(d, d); return size(sub(p, n ? on(a, d, clamp(dot(sub(p, a), d) / n)) : a)); };

/** The least distance between two things, or null for two it isn't worked out for. */
export function least(a: Reach, b: Reach): number | null {
  if (a.type === 'point' && b.type === 'point') return size(sub(a.at, b.at));
  if (b.type === 'point' || (a.type === 'circle' && b.type === 'line')) return least(b, a);
  if (b.type === 'circle') {
    const axis = on([0, 0, 0], b.axis, 1 / size(b.axis)), c = a.type === 'point' ? a.at : a.type === 'circle' ? a.center : null;
    if (!c) return null;
    const v = sub(c, b.center), up = dot(v, axis), out = Math.sqrt(Math.max(0, dot(v, v) - up * up));
    if (a.type === 'point') return Math.hypot(up, out - b.radius);
    // Two circles round one axis are as far apart all the way round.
    return a.type === 'circle' && out < 1e-6 && Math.abs(dot(a.axis, axis)) / size(a.axis) > 1 - 1e-9 ? Math.hypot(up, a.radius - b.radius) : null;
  }
  if (a.type === 'point') return toLine(a.at, b.start, b.end);
  if (a.type !== 'line') return null;
  // Two straight pieces: where the lines come nearest, if that's on both, or else from one's end.
  const d = sub(a.end, a.start), e = sub(b.end, b.start), r = sub(a.start, b.start), dd = dot(d, d), ee = dot(e, e), de = dot(d, e), den = dd * ee - de * de;
  const ends = Math.min(toLine(a.start, b.start, b.end), toLine(a.end, b.start, b.end), toLine(b.start, a.start, a.end), toLine(b.end, a.start, a.end));
  if (den <= 1e-12 * dd * ee) return ends;
  const s = (de * dot(e, r) - ee * dot(d, r)) / den, t = (dd * dot(e, r) - de * dot(d, r)) / den;
  return s >= 0 && s <= 1 && t >= 0 && t <= 1 ? size(sub(on(a.start, d, s), on(b.start, e, t))) : ends;
}
