import type { PartMesh } from '../assembly/parts';
import { dot, type V3 } from '../viewport/math';
import { noInk, textWidth, type Ink } from './ink';
import { toSheet, type PlacedView, type V2 } from './place';
import { boxOf, depth, FRAME, rect, type SheetText } from './sheet';
import type { DrawingView } from './store';

/**
 * Item numbers on an assembly's drawing: each in a circle, with a line to the part. The kernel doesn't say which part it drew
 * where, so that's worked out here from the parts' own meshes, looked at the way the view does.
 */

/** A part where it is in the assembly. `id` is its instance's, or a copy's own, and `item` its row in the parts list. */
export interface Use { id: string; item: number; mesh: PartMesh; at: { origin: V3; x: V3; y: V3; z: V3 }; /** The sections that don't cut it. */ wholeIn?: number[] }

/** Which use a view shows at each place of a grid over it, or -1, in the model's units along its right and up. */
export interface Seen { x: number; y: number; step: number; cols: number; rows: number; who: Int32Array }
const FINE = 480;

/** Looks at the parts as a view does. A section's near half is left out, and what it cuts through hides what's behind. */
export function look(v: PlacedView, views: DrawingView[], placed: PlacedView[], uses: Use[]): Seen | null {
  // A detail looks at what the view it's of shows, cut where that is.
  let from = v;
  for (let k = 0; from.type === 'detail' && k < views.length; k++) {
    const of = views.find((x) => x.id === from.id)?.of, next = placed.find((x) => x.id === of);
    if (!next) break;
    from = next;
  }
  const { right, up, toward } = v, plane = from.type === 'section' ? dot(from.center, toward) + 1e-6 : Infinity;
  const half = [0, 1].map((k) => (v.box[1][k] - v.box[0][k]) / 2 / v.scale), mid = [dot(v.center, right), dot(v.center, up)];
  const lo = [v.across?.from ?? mid[0] - half[0], v.upward?.from ?? mid[1] - half[1]], hi = [v.across?.to ?? mid[0] + half[0], v.upward?.to ?? mid[1] + half[1]];
  const step = Math.max(hi[0] - lo[0], hi[1] - lo[1]) / FINE;
  if (!(step > 0)) return null;
  const cols = Math.ceil((hi[0] - lo[0]) / step) || 1, rows = Math.ceil((hi[1] - lo[1]) / step) || 1;
  const who = new Int32Array(cols * rows).fill(-1), near = new Float32Array(cols * rows).fill(-Infinity);
  // One part's own nearest surface, and whether it's seen from inside, which is where the plane cuts through the part.
  const own = new Float32Array(cols * rows), inside = new Uint8Array(cols * rows), solid = new Uint8Array(cols * rows);
  uses.forEach(({ mesh, at: { origin: o, x, y, z }, wholeIn }, n) => {
    const { positions: p, indices } = mesh, count = p.length / 3, a = new Float64Array(count), b = new Float64Array(count), c = new Float64Array(count);
    // Along the view's own directions at once.
    for (const [out, d, shift, k] of [[a, right, lo[0], step], [b, up, lo[1], step], [c, toward, 0, 1]] as const) {
      const [i, j, l, m] = [dot(x, d), dot(y, d), dot(z, d), dot(o, d) - shift];
      for (let q = 0; q < count; q++) out[q] = (p[q * 3] * i + p[q * 3 + 1] * j + p[q * 3 + 2] * l + m) / k;
    }
    // One left whole is seen whole, unless all of it is in the half taken away, and stands in front of what's cut round it.
    const uncut = !!wholeIn?.includes(from.id) && c.some((q) => q <= plane), cut = uncut ? Infinity : plane;
    own.fill(-Infinity);
    for (let t = 0; t < indices.length; t += 3) {
      const [i, j, k] = [indices[t], indices[t + 1], indices[t + 2]], area = (a[j] - a[i]) * (b[k] - b[i]) - (a[k] - a[i]) * (b[j] - b[i]);
      if (Math.abs(area) < 1e-9 || Math.min(c[i], c[j], c[k]) > cut) continue;
      const back = uncut ? 2 : area < 0 && cut < Infinity && !mesh.sheet ? 1 : 0;
      const c0 = Math.max(0, Math.ceil(Math.min(a[i], a[j], a[k]) - 0.5)), c1 = Math.min(cols - 1, Math.floor(Math.max(a[i], a[j], a[k]) - 0.5));
      const r0 = Math.max(0, Math.ceil(Math.min(b[i], b[j], b[k]) - 0.5)), r1 = Math.min(rows - 1, Math.floor(Math.max(b[i], b[j], b[k]) - 0.5));
      for (let r = r0; r <= r1; r++) {
        for (let q = c0; q <= c1; q++) {
          const px = q + 0.5, py = r + 0.5;
          const u = ((a[j] - px) * (b[k] - py) - (a[k] - px) * (b[j] - py)) / area, w = ((a[k] - px) * (b[i] - py) - (a[i] - px) * (b[k] - py)) / area, s = 1 - u - w;
          if (u < -1e-9 || w < -1e-9 || s < -1e-9) continue;
          const deep = u * c[i] + w * c[j] + s * c[k], cell = r * cols + q;
          if (deep <= cut && deep > own[cell]) { own[cell] = deep; inside[cell] = back; }
        }
      }
    }
    // What's cut is in front of all that isn't. Where two are cut at one place, as a screw in a part without its hole, it's the thinner one.
    for (let i = 0; i < own.length; i++) {
      if (own[i] === -Infinity || inside[i] < solid[i] || (inside[i] === solid[i] && own[i] <= near[i])) continue;
      near[i] = own[i]; who[i] = n; solid[i] = inside[i];
    }
  });
  // What a break leaves out isn't on the sheet, nor what's outside a detail's circle.
  const inBreak = (s: PlacedView['across'], at: number) => !!s?.breaks.some(([f, t]) => at > f && at < t);
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      const px = lo[0] + (q + 0.5) * step, py = lo[1] + (r + 0.5) * step;
      if (inBreak(v.across, px) || inBreak(v.upward, py) || (v.circle && Math.hypot(px - mid[0], py - mid[1]) * v.scale > v.circle)) who[r * cols + q] = -1;
    }
  }
  return { x: lo[0], y: lo[1], step, cols, rows, who };
}

const placeOf = (v: PlacedView, s: Seen, cell: number): V2 => {
  const x = s.x + ((cell % s.cols) + 0.5) * s.step, y = s.y + (Math.floor(cell / s.cols) + 0.5) * s.step;
  return toSheet(v, [0, 1, 2].map((k) => v.right[k] * x + v.up[k] * y) as V3);
};

/** The use at a place in the model that a click came to, or one within a few cells of it. */
export function useAt(v: PlacedView, s: Seen, at: V3): number {
  const q0 = Math.floor((dot(at, v.right) - s.x) / s.step), r0 = Math.floor((dot(at, v.up) - s.y) / s.step);
  for (let far = 0; far < 5; far++) {
    for (let r = r0 - far; r <= r0 + far; r++) for (let q = q0 - far; q <= q0 + far; q++) {
      if (q >= 0 && r >= 0 && q < s.cols && r < s.rows && s.who[r * s.cols + q] >= 0) return s.who[r * s.cols + q];
    }
  }
  return -1;
}

/** Where a line best ends on each use the view shows, on the sheet, and how clear of the use's outline that is, in millimetres. */
export function ends(v: PlacedView, s: Seen): Map<number, { at: V2; clear: number }> {
  const { who, cols, rows } = s, away = new Float32Array(who.length);
  const from = (i: number, q: number, r: number, far: number) => (q < 0 || r < 0 || q >= cols || r >= rows || who[r * cols + q] !== who[i] ? 0 : away[r * cols + q]) + far;
  const D = Math.SQRT2;
  for (let i = 0; i < who.length; i++) {
    const q = i % cols, r = (i - q) / cols;
    away[i] = Math.min(from(i, q - 1, r, 1), from(i, q, r - 1, 1), from(i, q - 1, r - 1, D), from(i, q + 1, r - 1, D));
  }
  const most = new Map<number, number>();
  for (let i = who.length - 1; i >= 0; i--) {
    const q = i % cols, r = (i - q) / cols;
    away[i] = Math.min(away[i], from(i, q + 1, r, 1), from(i, q, r + 1, 1), from(i, q + 1, r + 1, D), from(i, q - 1, r + 1, D));
    if (who[i] >= 0) most.set(who[i], Math.max(most.get(who[i]) ?? 0, away[i]));
  }
  // Well inside the part, and of those places the one nearest the view's edge, for a short line.
  const mm = s.step * v.scale, best = new Map<number, { cell: number; out: number }>();
  for (let i = 0; i < who.length; i++) {
    const n = who[i];
    if (n < 0 || away[i] < Math.min(0.6 * most.get(n)!, 1.6 / mm)) continue;
    const q = i % cols, r = (i - q) / cols, out = -Math.min(q, cols - q, r, rows - r);
    if (!best.has(n) || out > best.get(n)!.out) best.set(n, { cell: i, out });
  }
  return new Map([...best].map(([n, b]) => [n, { at: placeOf(v, s, b.cell), clear: away[b.cell] * mm }]));
}

/** A balloon to be put somewhere: where its line ends, the box of its view, and its own place, if it was given one. */
export interface Wanted { id: number; text: string; end: V2; view: PlacedView; at?: V2 }
const HEIGHT = 3.5, GAP = 2.5;
export const radiusOf = (text: string) => Math.max(4.5, textWidth(text, HEIGHT) / 2 + 1.5);

const side = (a: V2, b: V2, c: V2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const cross = (a: V2, b: V2, c: V2, d: V2) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
function off(p: V2, a: V2, b: V2) {
  const d = [b[0] - a[0], b[1] - a[1]], n = d[0] ** 2 + d[1] ** 2, t = n ? Math.min(1, Math.max(0, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / n)) : 0;
  return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1]);
}
const around = ([x, y]: V2, r: number) => rect([x - r, y - r], [x + r, y + r]);

/**
 * Where each balloon goes: round its view, clear of what's there, on the shortest lines that don't cross. Two lines that cross
 * are always longer than the two there would be with the balloons changed over, so changing over ends without any that do.
 */
export function spread(list: Wanted[], sheet: { width: number; height: number; views: PlacedView[]; texts: SheetText[]; tables: V2[][]; segments: [V2, V2][] }): Map<number, V2> {
  const out = new Map<number, V2>(), size = new Map(list.map((b) => [b.id, radiusOf(b.text)]));
  for (const b of list) if (b.at) out.set(b.id, [b.view.at[0] + b.at[0], b.view.at[1] + b.at[1]]);
  const texts = sheet.texts.filter((t) => t.shown.trim()).map(boxOf);
  for (const v of sheet.views) {
    const mine = list.filter((b) => b.view.id === v.id && !b.at);
    if (!mine.length) continue;
    const R = Math.max(...mine.map((b) => size.get(b.id)!)), apart = 2 * R + GAP;
    const boxes = [...sheet.views.filter((x) => x.id !== v.id).map((x) => rect(...x.box)), ...sheet.tables];
    const near = sheet.segments.filter(([a, b]) => [0, 1].every((k) => Math.max(a[k], b[k]) > v.box[0][k] - 90 && Math.min(a[k], b[k]) < v.box[1][k] + 90));
    const fixed = list.filter((b) => out.has(b.id)).map((b) => ({ end: b.end, at: out.get(b.id)!, r: size.get(b.id)! }));
    const slots: { at: V2; cost: number }[] = [];
    for (let ring = 0; ring < 6 && slots.filter((s) => s.cost < 50).length < 2 * mine.length; ring++) {
      const d = 8 + R + ring * apart, [x0, y0, x1, y1] = [v.box[0][0] - d, v.box[0][1] - d, v.box[1][0] + d, v.box[1][1] + d];
      const nx = Math.max(1, Math.floor((x1 - x0) / apart)), ny = Math.max(1, Math.floor((y1 - y0) / apart)), at: V2[] = [];
      for (let i = 0; i < nx; i++) at.push([x0 + ((x1 - x0) * i) / nx, y0], [x1 - ((x1 - x0) * i) / nx, y1]);
      for (let i = 0; i < ny; i++) at.push([x1, y0 + ((y1 - y0) * i) / ny], [x0, y1 - ((y1 - y0) * i) / ny]);
      for (const p of at) {
        if (p[0] < FRAME.left + R + 1 || p[1] < FRAME.edge + R + 1 || p[0] > sheet.width - FRAME.edge - R - 1 || p[1] > sheet.height - FRAME.edge - R - 1) continue;
        const box = around(p, R + 0.5), over = [...texts, ...boxes].filter((b) => depth(box, b) > 0).length + fixed.filter((f) => Math.hypot(f.at[0] - p[0], f.at[1] - p[1]) < f.r + R + 1).length;
        slots.push({ at: p, cost: 6 * ring + 400 * over + (near.some(([a, b]) => off(p, a, b) < R + 0.5) ? 60 : 0) });
      }
    }
    if (slots.length < mine.length) for (const b of mine.slice(slots.length)) slots.push({ at: [b.end[0], b.end[1]], cost: 1e4 });
    const alone = mine.map((b) => slots.map((s) => Math.hypot(s.at[0] - b.end[0], s.at[1] - b.end[1]) + s.cost + 40 * texts.filter((t) => t.some((p, i) => cross(b.end, s.at, p, t[(i + 1) % t.length]))).length
      + fixed.reduce((n, f) => n + (cross(b.end, s.at, f.end, f.at) ? 1000 : 0) + (off(f.at, b.end, s.at) < f.r + 0.5 ? 200 : 0), 0)));
    const has = mine.map(() => -1), taken = new Set<number>();
    const pair = (i: number, si: number, j: number, sj: number) => {
      const [a, b, p, q] = [mine[i].end, slots[si].at, mine[j].end, slots[sj].at];
      return (cross(a, b, p, q) ? 1000 : 0) + (off(q, a, b) < R + 0.5 ? 200 : 0) + (off(b, p, q) < R + 0.5 ? 200 : 0) + (Math.hypot(b[0] - q[0], b[1] - q[1]) < 2 * R + 0.5 ? 1000 : 0);
    };
    const cost = (i: number, s: number, but = -1) => mine.reduce((n, _, j) => (j === i || j === but || has[j] < 0 ? n : n + pair(i, s, j, has[j])), alone[i][s]);
    mine.forEach((_, i) => {
      let best = -1, least = Infinity;
      slots.forEach((__, s) => { if (taken.has(s)) return; const c = cost(i, s); if (c < least) { least = c; best = s; } });
      has[i] = best;
      taken.add(best);
    });
    for (let pass = 0, better = true; better && pass < 40; pass++) {
      better = false;
      for (let i = 0; i < mine.length; i++) {
        for (let s = 0; s < slots.length; s++) {
          if (s === has[i]) continue;
          const j = has.indexOf(s);
          const was = cost(i, has[i], j) + (j < 0 ? 0 : cost(j, s, i) + pair(i, has[i], j, s)), now = cost(i, s, j) + (j < 0 ? 0 : cost(j, has[i], i) + pair(i, s, j, has[i]));
          if (now < was - 1e-6) { if (j >= 0) has[j] = has[i]; has[i] = s; better = true; }
        }
      }
    }
    for (let k = 0, crossed = true; crossed && k < 1000; k++) {
      crossed = false;
      for (let i = 0; i < mine.length; i++) for (let j = 0; j < i; j++) if (cross(mine[i].end, slots[has[i]].at, mine[j].end, slots[has[j]].at)) { [has[i], has[j]] = [has[j], has[i]]; crossed = true; }
    }
    mine.forEach((b, i) => out.set(b.id, slots[has[i]].at));
  }
  return out;
}

export function drawBalloons(list: { text: string; end: V2; at: V2 }[]): Ink {
  const ink = noInk();
  for (const { text, end, at } of list) {
    const r = radiusOf(text), d = [end[0] - at[0], end[1] - at[1]], l = Math.hypot(d[0], d[1]);
    ink.circles.push({ at, radius: r });
    if (l > r) {
      ink.lines.push({ pen: 'thin', points: [[at[0] + (d[0] * r) / l, at[1] + (d[1] * r) / l], end] });
      ink.dots.push({ at: end, radius: 0.6 });
    }
    ink.texts.push({ at: [at[0] - textWidth(text, HEIGHT) / 2, at[1] - HEIGHT / 2], height: HEIGHT, text });
  }
  return ink;
}
