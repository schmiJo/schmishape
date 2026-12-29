/** What a box drawn on screen takes: from left to right what's all inside it, from right to left whatever it touches, as in Onshape. */
export interface Rect { x: number; y: number; w: number; h: number; touch?: boolean }
type P = readonly [number, number] | number[];

export const boxFrom = (a: P, b: P): Rect => ({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]), touch: b[0] < a[0] });

export const holds = (r: Rect, [x, y]: P) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;

/** Whether any of a straight piece is in the box: what's left of it once it's cut off at each side. */
export function crosses(r: Rect, a: P, b: P): boolean {
  let t0 = 0, t1 = 1;
  for (const [from, d, lo, hi] of [[a[0], b[0] - a[0], r.x, r.x + r.w], [a[1], b[1] - a[1], r.y, r.y + r.h]]) {
    if (d === 0) { if (from < lo || from > hi) return false; continue; }
    const u = (lo - from) / d, v = (hi - from) / d;
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
    if (t0 > t1) return false;
  }
  return true;
}

/** Whether a place is within a closed outline. */
export function within(loop: P[], [x, y]: P): boolean {
  let odd = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [ax, ay] = loop[i], [bx, by] = loop[j];
    if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) odd = !odd;
  }
  return odd;
}

export const crossesAny = (r: Rect, pts: P[]) => pts.some((p, i) => i > 0 && crosses(r, pts[i - 1], p));

/** Whether an area with these outlines, the outer one first, is taken by the box. */
export function takesArea(r: Rect, loops: P[][]): boolean {
  if (!r.touch) return loops[0].every((p) => holds(r, p));
  if (loops.some((l) => crossesAny(r, [...l, l[0]]))) return true;
  // Then the box is all in it, all in a hole of it, or beside it.
  return within(loops[0], [r.x, r.y]) && !loops.slice(1).some((l) => within(l, [r.x, r.y]));
}
