/** A mesh's triangles by where they are, to find those near a point, on a line, or running through each other quickly. */

/** Triangles to a leaf. */
const LEAF = 6;
const stack = new Int32Array(256);

export class Tree {
  /** Six numbers for each node: its box. Its children are `left` and the one after, or it holds `count` triangles from `left` on. */
  private box: Float64Array;
  private left: Int32Array;
  private count: Int32Array;
  private order: Uint32Array;
  private p: Float64Array;
  private t: Uint32Array;

  constructor(p: Float64Array, t: Uint32Array) {
    this.p = p;
    this.t = t;
    const n = t.length / 3, most = Math.max(1, 2 * n), order = (this.order = new Uint32Array(n)), mid = new Float64Array(n * 3);
    this.box = new Float64Array(most * 6);
    this.left = new Int32Array(most);
    this.count = new Int32Array(most);
    for (let f = 0; f < n; f++) { order[f] = f; for (let k = 0; k < 3; k++) mid[f * 3 + k] = (p[t[f * 3] * 3 + k] + p[t[f * 3 + 1] * 3 + k] + p[t[f * 3 + 2] * 3 + k]) / 3; }
    let nodes = 1;
    const todo = [[0, 0, n]];
    while (todo.length) {
      const [node, from, to] = todo.pop()!, b = this.box, at = node * 6;
      for (let k = 0; k < 3; k++) { b[at + k] = Infinity; b[at + 3 + k] = -Infinity; }
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = from; i < to; i++) {
        const f = order[i];
        for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) { const x = p[t[f * 3 + c] * 3 + k]; if (x < b[at + k]) b[at + k] = x; if (x > b[at + 3 + k]) b[at + 3 + k] = x; }
        for (let k = 0; k < 3; k++) { const x = mid[f * 3 + k]; if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; }
      }
      if (to - from <= LEAF) { this.left[node] = from; this.count[node] = to - from; continue; }
      const wide = [0, 1, 2].map((k) => hi[k] - lo[k]), axis = wide.indexOf(Math.max(...wide)), cut = (lo[axis] + hi[axis]) / 2;
      let i = from, j = to - 1;
      while (i <= j) { if (mid[order[i] * 3 + axis] < cut) i++; else { const x = order[i]; order[i] = order[j]; order[j--] = x; } }
      // All to one side, or nearly: a mesh made to be slow would have it go as deep as it has triangles.
      if (i - from < (to - from) / 16 || to - i < (to - from) / 16) { order.subarray(from, to).sort((x, y) => mid[x * 3 + axis] - mid[y * 3 + axis]); i = (from + to) >> 1; }
      this.left[node] = nodes;
      todo.push([nodes, from, i], [nodes + 1, i, to]);
      nodes += 2;
    }
  }

  private far(node: number, x: number, y: number, z: number) {
    const b = this.box, at = node * 6;
    const dx = Math.max(b[at] - x, 0, x - b[at + 3]), dy = Math.max(b[at + 1] - y, 0, y - b[at + 4]), dz = Math.max(b[at + 2] - z, 0, z - b[at + 5]);
    return dx * dx + dy * dy + dz * dz;
  }

  /** The triangle found last by `near`. */
  hit = -1;
  /** How far the nearest triangle is, squared. `first` is one that's likely near, to look less far. */
  near(x: number, y: number, z: number, first = -1): number {
    let best = Infinity, sp = 0;
    this.hit = -1;
    if (first >= 0) { best = farFrom(this.p, this.t, first, x, y, z); this.hit = first; }
    stack[sp++] = 0;
    while (sp) {
      const node = stack[--sp];
      if (this.far(node, x, y, z) >= best) continue;
      const n = this.count[node], l = this.left[node];
      if (n) {
        for (let i = l; i < l + n; i++) { const d = farFrom(this.p, this.t, this.order[i], x, y, z); if (d < best) { best = d; this.hit = this.order[i]; } }
        continue;
      }
      const a = this.far(l, x, y, z), b = this.far(l + 1, x, y, z);
      stack[sp++] = a < b ? l + 1 : l;
      stack[sp++] = a < b ? l : l + 1;
    }
    return best;
  }

  /** Calls back with the triangles whose boxes come within `by` of this box, until it says true. */
  within(lo: ArrayLike<number>, hi: ArrayLike<number>, by: number, each: (f: number) => boolean | void) {
    const b = this.box;
    const list = [0];
    while (list.length) {
      const node = list.pop()!, at = node * 6;
      if (b[at] > hi[0] + by || b[at + 1] > hi[1] + by || b[at + 2] > hi[2] + by || b[at + 3] < lo[0] - by || b[at + 4] < lo[1] - by || b[at + 5] < lo[2] - by) continue;
      const n = this.count[node], l = this.left[node];
      if (n) { for (let i = l; i < l + n; i++) if (each(this.order[i])) return; } else list.push(l, l + 1);
    }
  }

  /** Calls back with the triangles a ray goes through. */
  along(q: number[], d: number[], each: (f: number) => void) {
    const b = this.box, list = [0], { p, t } = this;
    while (list.length) {
      const node = list.pop()!, at = node * 6;
      let from = 0, to = Infinity;
      for (let k = 0; k < 3; k++) { const u = (b[at + k] - q[k]) / d[k], v = (b[at + 3 + k] - q[k]) / d[k]; from = Math.max(from, Math.min(u, v)); to = Math.min(to, Math.max(u, v)); }
      if (from > to) continue;
      const n = this.count[node], l = this.left[node];
      if (!n) { list.push(l, l + 1); continue; }
      for (let i = l; i < l + n; i++) {
        const f = this.order[i], a = t[f * 3] * 3, e = [0, 1, 2].map((k) => p[t[f * 3 + 1] * 3 + k] - p[a + k]), g = [0, 1, 2].map((k) => p[t[f * 3 + 2] * 3 + k] - p[a + k]);
        const h = [d[1] * g[2] - d[2] * g[1], d[2] * g[0] - d[0] * g[2], d[0] * g[1] - d[1] * g[0]], det = e[0] * h[0] + e[1] * h[1] + e[2] * h[2];
        if (Math.abs(det) < 1e-300) continue;
        const s = [q[0] - p[a], q[1] - p[a + 1], q[2] - p[a + 2]], u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
        if (u < 0 || u > 1) continue;
        const r = [s[1] * e[2] - s[2] * e[1], s[2] * e[0] - s[0] * e[2], s[0] * e[1] - s[1] * e[0]], v = (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / det;
        if (v < 0 || u + v > 1) continue;
        if ((g[0] * r[0] + g[1] * r[1] + g[2] * r[2]) / det > 0) each(f);
      }
    }
  }
}

/** How far a point is from a triangle, squared. */
export function farFrom(p: Float64Array, t: Uint32Array, f: number, x: number, y: number, z: number): number {
  const a = t[f * 3] * 3, b = t[f * 3 + 1] * 3, c = t[f * 3 + 2] * 3;
  const ax = p[a], ay = p[a + 1], az = p[a + 2], ux = p[b] - ax, uy = p[b + 1] - ay, uz = p[b + 2] - az, vx = p[c] - ax, vy = p[c + 1] - ay, vz = p[c + 2] - az, wx = x - ax, wy = y - ay, wz = z - az;
  const uu = ux * ux + uy * uy + uz * uz, uv = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, wu = wx * ux + wy * uy + wz * uz, wv = wx * vx + wy * vy + wz * vz, det = uu * vv - uv * uv;
  if (det > 1e-12 * uu * vv) {
    const s = (vv * wu - uv * wv) / det, r = (uu * wv - uv * wu) / det;
    if (s >= 0 && r >= 0 && s + r <= 1) { const dx = wx - s * ux - r * vx, dy = wy - s * uy - r * vy, dz = wz - s * uz - r * vz; return dx * dx + dy * dy + dz * dz; }
  }
  // Outside of it, or it has no width: then it's nearest to one of its sides.
  const side = (ex: number, ey: number, ez: number, qx: number, qy: number, qz: number) => {
    const l = ex * ex + ey * ey + ez * ez, s = l > 0 ? Math.min(1, Math.max(0, (qx * ex + qy * ey + qz * ez) / l)) : 0, dx = qx - s * ex, dy = qy - s * ey, dz = qz - s * ez;
    return dx * dx + dy * dy + dz * dz;
  };
  return Math.min(side(ux, uy, uz, wx, wy, wz), side(vx, vy, vz, wx, wy, wz), side(vx - ux, vy - uy, vz - uz, wx - ux, wy - uy, wz - uz));
}
