import type { Camera } from './camera';
import { dot, sub, type V3 } from './math';
import { holds, type Rect } from './boxed';

/** What can be seen in a piece of the view: which face is in front at each pixel, and how far back it is. */
export class Seen {
  /** How far behind the view's middle each pixel's face is, in millimetres, and Infinity where there's none. */
  private far: Float32Array;
  private back: V3;
  constructor(private ids: Uint8Array, deep: Uint8Array, private x0: number, private y0: number, private w: number, private h: number, private tall: number, private dpr: number, private cam: Camera, private cut: { normal: V3; at: number } | null) {
    this.back = cam.back();
    this.far = new Float32Array(w * h);
    // From the front of what's drawn to the back is twice the range.
    const range = cam.depthRange();
    for (let i = 0; i < w * h; i++) this.far[i] = ids[i * 4 + 3] ? ((deep[i * 4] + deep[i * 4 + 1] * 256 + deep[i * 4 + 2] * 65536) / 16777215 * 2 - 1) * range : Infinity;
  }

  private id(i: number) { return this.ids[i * 4 + 3] ? this.ids[i * 4] | (this.ids[i * 4 + 1] << 8) | (this.ids[i * 4 + 2] << 16) : -1; }

  /** The faces with a pixel in the box. */
  faces(b: Rect): Set<number> {
    const out = new Set<number>();
    for (let j = 0; j < this.h; j++) for (let i = 0; i < this.w; i++) {
      const id = this.id(j * this.w + i);
      if (id >= 0 && !out.has(id) && holds(b, [(this.x0 + i + 0.5) / this.dpr, (this.tall - this.y0 - j - 0.5) / this.dpr])) out.add(id);
    }
    return out;
  }

  /**
   * Whether a place on the model is in sight. Beside it there has to be a face about as far back as it is, or nothing at
   * all in front of it: that something farther back shows beside it isn't enough, as an edge right under another has that too.
   */
  shows(p: V3): boolean {
    if (this.cut && dot(p, this.cut.normal) > this.cut.at) return false;
    const [sx, sy] = this.cam.project(p), far = -dot(sub(p, this.cam.target), this.back);
    const x = Math.floor(sx * this.dpr) - this.x0, y = Math.floor(this.tall - sy * this.dpr) - this.y0;
    const slack = 1.5 * this.cam.worldPerPixel / this.dpr;
    let covered = false;
    for (let j = Math.max(0, y - 1); j <= Math.min(this.h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(this.w - 1, x + 1); i++) {
      const at = j * this.w + i, d = this.far[at];
      if (d === Infinity) continue;
      if (d < far - slack) covered = true;
      // A face seen at a slant gets deeper from one pixel to the next, so it's given as much as it does there.
      if (Math.abs(d - far) <= slack + 2 * this.slope(i, j)) return true;
    }
    return !covered;
  }

  private slope(i: number, j: number): number {
    const at = j * this.w + i, id = this.id(at);
    let most = 0;
    for (const [on, by] of [[i > 0, -1], [i < this.w - 1, 1], [j > 0, -this.w], [j < this.h - 1, this.w]] as [boolean, number][]) if (on && this.id(at + by) === id) most = Math.max(most, Math.abs(this.far[at + by] - this.far[at]));
    return most;
  }
}

/** Looks along edges a pixel or so at a time. One is seen if enough of it is, as a hidden one's end can be at a corner that shows. */
export class EdgeLook {
  private looked: Uint32Array;
  private found: Uint32Array;
  constructor(private seen: Seen, private cam: Camera, private b: Rect, edges: number) {
    this.looked = new Uint32Array(edges);
    this.found = new Uint32Array(edges);
  }

  along(e: number, a: V3, c: V3) {
    if (this.found[e] >= ENOUGH) return;
    const p = this.cam.project(a), q = this.cam.project(c), n = Math.max(1, Math.min(4000, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]))));
    for (let k = 0; k < n && this.found[e] < ENOUGH; k++) {
      const t = (k + 0.5) / n;
      if (!holds(this.b, [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t])) continue;
      this.looked[e]++;
      if (this.seen.shows([a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t])) this.found[e]++;
    }
  }

  has(e: number) { return this.found[e] > 0 && this.found[e] >= Math.min(ENOUGH, this.looked[e] / 2); }
}
const ENOUGH = 8;
