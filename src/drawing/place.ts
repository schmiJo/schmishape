import { add, cross, dot, normalize, scale, sub, type V3 } from '../viewport/math';
import type { DrawingView } from './store';

/**
 * Where a view is on the sheet and which way it looks: the kernel's own formulas (FILE_FORMAT.md, "Where the views
 * went"), both ways. Places on the sheet are in millimetres from its bottom left.
 */
export type V2 = [number, number];
export interface Frame { right: V3; up: V3; toward: V3 }
interface Stretch { from: number; to: number; breaks: V2[] }
/** A view as the kernel placed it. */
export interface PlacedView extends Frame {
  id: number;
  type: string;
  at: V2;
  /** Millimetres on the sheet to one in the model. */
  scale: number;
  center: V3;
  /** Its bottom left and top right corners, without its dimensions. */
  box: [V2, V2];
  across?: Stretch;
  upward?: Stretch;
  break_gap?: number;
  /** A detail's radius on the sheet. */
  circle?: number;
}

const looking = (toward: V3, hint: V3): Frame => {
  const t = normalize(toward);
  const up = normalize(sub(hint, scale(t, dot(hint, t))));
  return { right: cross(up, t), up, toward: t };
};
const FRAMES: Record<string, Frame> = {
  front: looking([0, -1, 0], [0, 0, 1]),
  back: looking([0, 1, 0], [0, 0, 1]),
  top: looking([0, 0, 1], [0, 1, 0]),
  bottom: looking([0, 0, -1], [0, -1, 0]),
  right: looking([1, 0, 0], [0, 0, 1]),
  left: looking([-1, 0, 0], [0, 0, 1]),
  iso: looking([1, -1, 1], [0, 0, 1]),
};

/** Whether a view is of the sheet metal part laid flat, or a detail of such a view. Its places aren't the model's, but the flat part's. */
export function isFlat(v: DrawingView | undefined, views: DrawingView[], deep = 0): boolean {
  if (!v || deep > views.length) return false;
  return v.type === 'flat' || (v.type === 'detail' && isFlat(views.find((x) => x.id === v.of), views, deep + 1));
}

/** Which way a view looks, as the kernel turns it: a detail as the view it's of, an auxiliary view folded off its own. */
export function viewFrame(v: DrawingView | undefined, views: DrawingView[], deep = 0): Frame {
  if (!v || deep > views.length) return FRAMES.front;
  if (FRAMES[v.type]) return FRAMES[v.type];
  const n = v.normal ?? [0, -1, 0];
  if (v.type === 'section') return looking(n, Math.hypot(n[0], n[1]) > 1e-9 ? [0, 0, 1] : [0, 1, 0]);
  const from = viewFrame(views.find((x) => x.id === v.of), views, deep + 1);
  if (v.type === 'detail') return from;
  const toward = normalize(sub(n, scale(from.toward, dot(n, from.toward))));
  const shared = cross(from.toward, toward);
  const turned = (axis: V3) => sub(scale(shared, dot(shared, axis)), scale(from.toward, dot(toward, axis)));
  return { right: turned(from.right), up: turned(from.up), toward };
}

/** The direction across a view that's `degrees` round from its right, anticlockwise. */
export function across(f: Frame, degrees: number): V3 {
  const a = (degrees * Math.PI) / 180;
  const n = add(scale(f.right, Math.cos(a)), scale(f.up, Math.sin(a)));
  return n.map((x) => Number(x.toFixed(12)) || 0) as V3;
}

/** How a break's places are given: along the model's axis that goes across or up the view, or along the view itself. */
export function breakAxis(f: Frame, along: 'horizontal' | 'vertical'): { dir: V3; name: string | null } {
  const d = along === 'horizontal' ? f.right : f.up;
  const k = d.findIndex((x) => Math.abs(x) > 1 - 1e-9);
  return k < 0 ? { dir: d, name: null } : { dir: [0, 1, 2].map((i) => (i === k ? 1 : 0)) as V3, name: 'xyz'[k] };
}

const long = (s: Stretch, k: number, gap: number) => (s.to - s.from) * k - s.breaks.reduce((sum, [a, b]) => sum + (b - a) * k - gap, 0);

function out(x: number, mid: number, k: number, gap: number, s?: Stretch) {
  if (!s) return (x - mid) * k;
  let at = (x - s.from) * k;
  for (const [a, b] of s.breaks) {
    if (x >= b) at += gap - (b - a) * k;
    else if (x > a) at += (x - a) * (gap / (b - a) - k);
  }
  return at - long(s, k, gap) / 2;
}

function back(d: number, mid: number, k: number, gap: number, s?: Stretch) {
  if (!s) return d / k + mid;
  let x = (d + long(s, k, gap) / 2) / k + s.from;
  for (const [a, b] of s.breaks) {
    if (x <= a) break;
    if (x < a + gap / k) return null;
    x += b - a - gap / k;
  }
  return x;
}

/** Where a model point goes on the sheet. */
export function toSheet(v: PlacedView, p: V3): V2 {
  const gap = v.break_gap ?? 3;
  return [
    v.at[0] + out(dot(p, v.right), dot(v.center, v.right), v.scale, gap, v.across),
    v.at[1] + out(dot(p, v.up), dot(v.center, v.up), v.scale, gap, v.upward),
  ];
}

/** The model point under a place on the sheet, as deep as the view's middle. Null in the gap of a break. */
export function toModel(v: PlacedView, at: V2): V3 | null {
  const gap = v.break_gap ?? 3;
  const x = back(at[0] - v.at[0], dot(v.center, v.right), v.scale, gap, v.across);
  const y = back(at[1] - v.at[1], dot(v.center, v.up), v.scale, gap, v.upward);
  if (x === null || y === null) return null;
  return add(add(scale(v.right, x), scale(v.up, y)), scale(v.toward, dot(v.center, v.toward)));
}

/** The view at a place on the sheet: the smallest whose corners, and a little more, are round it. */
export function viewAt(views: PlacedView[], at: V2, room = 3): PlacedView | null {
  const size = (v: PlacedView) => (v.box[1][0] - v.box[0][0]) * (v.box[1][1] - v.box[0][1]);
  return views
    .filter(({ box: [lo, hi] }) => at[0] > lo[0] - room && at[0] < hi[0] + room && at[1] > lo[1] - room && at[1] < hi[1] + room)
    .sort((a, b) => size(a) - size(b))[0] ?? null;
}

/** What the sheet shows of the model: its edges' lines, and the places on them worth snapping to. */
export interface SheetLines { segments: [V2, V2][]; places: V2[] }

/** Points along an SVG circle or arc, close enough together to snap to as if it were round. */
function round(c: V2, r: number, from: number, by: number): V2[] {
  const n = Math.max(2, Math.ceil(Math.abs(by) / 0.1));
  return Array.from({ length: n + 1 }, (_, i) => [c[0] + r * Math.cos(from + (by * i) / n), c[1] + r * Math.sin(from + (by * i) / n)]);
}
/** The same for a path's arc from a to b, as the kernel writes them: one radius, never turned. */
export function arcPoints(a: V2, r: number, large: boolean, sweep: boolean, b: V2): V2[] {
  const dx = b[0] - a[0], dy = b[1] - a[1], half = Math.hypot(dx, dy) / 2;
  if (!half) return [a, b];
  const h = Math.sqrt(Math.max(r * r - half * half, 0)) * (large === sweep ? -1 : 1);
  const c: V2 = [(a[0] + b[0]) / 2 - (h * dy) / (2 * half), (a[1] + b[1]) / 2 + (h * dx) / (2 * half)];
  const from = Math.atan2(a[1] - c[1], a[0] - c[0]), turned = Math.atan2(b[1] - c[1], b[0] - c[0]) - from;
  const full = 2 * Math.PI, by = sweep ? ((turned % full) + full) % full : -(((-turned % full) + full) % full);
  const points = round(c, Math.hypot(a[0] - c[0], a[1] - c[1]), from, by);
  points[0] = a;
  points[points.length - 1] = b;
  return points;
}

/** The sheet's circles and arcs, which the kernel writes as such, as points on them, from the sheet's top left. */
export const roundLines = (svg: string) => [...svg.matchAll(/<(?:circle cx="([^"]*)" cy="([^"]*)" r="([^"]*)"|path d="M (\S+) (\S+) A (\S+) \S+ 0 ([01]) ([01]) (\S+) ([^" ]+)") stroke-width="([\d.]+)"(?: stroke-dasharray="([^"]*)")?/g)].map((m) => ({
  whole: m[1] !== undefined, width: m[11], dashed: !!m[12],
  points: m[1] !== undefined ? round([+m[1], +m[2]], +m[3], 0, 2 * Math.PI) : arcPoints([+m[4], +m[5]], +m[6], m[7] === '1', m[8] === '1', [+m[9], +m[10]]),
}));

/** Reads them out of the kernel's SVG, by its pens: 0.5 thick for seen edges, dashed 0.35 for hidden, dash-dot for centers. */
export function sheetLines(svg: string, height: number): SheetLines {
  const segments: [V2, V2][] = [], places: V2[] = [], mids: V2[] = [];
  const up = ([x, y]: V2): V2 => [x, height - y];
  for (const { points, width, dashed, whole } of roundLines(svg)) {
    if (!(width === '0.5' && !dashed) && !(width === '0.35' && dashed)) continue;
    const p = points.map(up);
    for (let i = 1; i < p.length; i++) segments.push([p[i - 1], p[i]]);
    if (!whole) places.push(p[0], p[p.length - 1]);
  }
  for (const m of svg.matchAll(/<polyline points="([^"]*)" stroke-width="([\d.]+)"(?: stroke-dasharray="([^"]*)")?/g)) {
    const p = m[1].split(' ').map((q) => { const [x, y] = q.split(',').map(Number); return [x, height - y] as V2; });
    const seen = m[2] === '0.5' && !m[3], hidden = m[2] === '0.35' && !!m[3], center = m[2] === '0.25' && !!m[3];
    // A center mark is two lines with one middle.
    if (center && p.length === 2) {
      const mid: V2 = [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2];
      if (mids.some((q) => Math.hypot(q[0] - mid[0], q[1] - mid[1]) < 2e-3)) places.push(mid);
      mids.push(mid);
    }
    if (!seen && !hidden) continue;
    p.forEach((q, i) => {
      if (i) segments.push([p[i - 1], q]);
      const corner = i === 0 || i === p.length - 1 || turn(p[i - 1], q, p[i + 1]) > 0.35;
      if (corner) places.push(q);
    });
  }
  return { segments, places };
}

const turn = (a: V2, b: V2, c: V2) => {
  const u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]];
  return Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
};

const inside = (v: PlacedView, q: V2) => q[0] > v.box[0][0] - 0.01 && q[0] < v.box[1][0] + 0.01 && q[1] > v.box[0][1] - 0.01 && q[1] < v.box[1][1] + 0.01;

/** The corner, line's end or circle's center nearest a place in a view, or else the nearest place on a line. */
export function snapTo(lines: SheetLines, v: PlacedView, at: V2, tol: number): { at: V2; corner: boolean } | null {
  let best: { at: V2; corner: boolean } | null = null, near = tol;
  for (const q of lines.places) {
    const d = Math.hypot(q[0] - at[0], q[1] - at[1]);
    if (d < near && inside(v, q)) { near = d; best = { at: q, corner: true }; }
  }
  if (best) return best;
  const s = segmentAt(lines, v, at, tol);
  return s && { at: s.foot, corner: false };
}

/** The edge's line nearest a place in a view. */
export function segmentAt(lines: SheetLines, v: PlacedView, at: V2, tol: number): { line: [V2, V2]; foot: V2 } | null {
  let best: { line: [V2, V2]; foot: V2 } | null = null, near = tol;
  for (const line of lines.segments) {
    const [a, b] = line, dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
    if (!len) continue;
    const t = Math.min(Math.max(((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / len, 0), 1);
    const foot: V2 = [a[0] + t * dx, a[1] + t * dy], d = Math.hypot(foot[0] - at[0], foot[1] - at[1]);
    if (d < near && inside(v, foot)) { near = d; best = { line, foot }; }
  }
  return best;
}
