/** Where labels go beside the model. Pure, in pixels, so it can be checked without a view. */
export interface Rect { x: number; y: number; w: number; h: number }
export type P2 = [number, number];
export interface Placing { from: P2[]; h: number }
export interface Placed { x: number; y: number; right: boolean }

const GAP = 8;

/** The points round the outside of some, in order. */
function hull(points: P2[]): P2[] {
  const all = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: P2[]) => {
    const out: P2[] = [];
    for (const p of list) {
      while (out.length > 1 && (out[out.length - 1][0] - out[out.length - 2][0]) * (p[1] - out[out.length - 2][1]) <= (out[out.length - 1][1] - out[out.length - 2][1]) * (p[0] - out[out.length - 2][0])) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return all.length < 3 ? all : [...half(all), ...half(all.reverse())];
}
/** How far up and down an outline reaches between two places across. */
function spanIn(outline: P2[], x0: number, x1: number): [number, number] | null {
  const ys: number[] = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    if (a[0] >= x0 && a[0] <= x1) ys.push(a[1]);
    for (const x of [x0, x1]) if ((a[0] - x) * (b[0] - x) < 0) ys.push(a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]));
  });
  return ys.length ? [Math.min(...ys), Math.max(...ys)] : null;
}

/**
 * Two columns, left and right of the model, each label as near the height of what it points at as the others allow. They
 * come most important first, and one there's no room for gets null. `room` is the view between the panels, `blocked` what
 * else is in it, such as the view cube, and `model` the corners of the model's outline.
 */
export function place(labels: Placing[], w: number, room: Rect, blocked: Rect[], model: P2[]): (Placed | null)[] {
  const outline = hull(model), xs = outline.map((p) => p[0]), least = Math.min(...xs), most = Math.max(...xs);
  const column = (right: boolean) => {
    const x = Math.round(right ? Math.max(room.x, Math.min(room.x + room.w - w, most + 26)) : Math.max(room.x, Math.min(room.x + room.w - w, least - 26 - w)));
    let top = room.y, end = room.y + room.h;
    /** What's left of a column beside something in it: the part above it or the one below, whichever is longer. */
    const beside = (from: number, to: number): [number, number] => (from >= end || to <= top ? [top, end] : from - top < end - to ? [to + GAP, end] : [top, from - GAP]);
    for (const b of blocked) if (b.x < x + w + GAP && b.x + b.w > x - GAP) [top, end] = beside(b.y, b.y + b.h);
    // Clear of the model too, unless it's so near that next to nothing would be left.
    const across = spanIn(outline, x - GAP, x + w + GAP), clear = across && beside(across[0], across[1]);
    if (clear && clear[1] - clear[0] > (end - top) / 3) [top, end] = clear;
    return { right, x, top, end, used: 0, list: [] as number[] };
  };
  const rightOne = column(true), leftOne = column(false);
  // In a narrow window both columns would be in the same place.
  const columns = Math.abs(rightOne.x - leftOne.x) >= w + GAP ? [rightOne, leftOne] : [rightOne];
  const middle = (least + most) / 2, out: (Placed | null)[] = labels.map(() => null);
  const at = (i: number) => labels[i].from.reduce((s, p) => s + p[1], 0) / labels[i].from.length;
  labels.forEach((l, i) => {
    if (!l.from.length) return;
    const right = l.from.reduce((s, p) => s + p[0], 0) / l.from.length >= middle;
    const fits = [...columns].sort((a, b) => Number(b.right === right) - Number(a.right === right)).find((c) => c.used + l.h <= c.end - c.top);
    if (!fits) return;
    fits.used += l.h + GAP;
    fits.list.push(i);
  });
  for (const c of columns) {
    // In the order of what they point at, so that their lines don't cross.
    c.list.sort((a, b) => at(a) - at(b));
    const y: number[] = [];
    c.list.forEach((i, k) => { y[k] = Math.max(at(i) - labels[i].h / 2, k ? y[k - 1] + labels[c.list[k - 1]].h + GAP : c.top); });
    for (let k = y.length - 1, end = c.end; k >= 0; k--) { y[k] = Math.min(y[k], end - labels[c.list[k]].h); end = y[k] - GAP; }
    c.list.forEach((i, k) => { out[i] = { x: c.x, y: Math.round(y[k]), right: c.right }; });
  }
  return out;
}
