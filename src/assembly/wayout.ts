import { cross, dot, type V3 } from '../viewport/math';

/**
 * How far a part can be pushed before it runs into another, and how far until it's clear of it, by their triangles and not
 * their boxes: a box can't tell a pocket's floor from its opening. It's enough to compare, on a grid across the way, where
 * the one's material ends with where the other's begins.
 */

/** Triangles where the part stands, nine numbers each, outside to the right-hand side. */
export type Solid = Float32Array;

/** A solid looked at along a direction: across it by `u` and `v`, and how far on by `w`. */
interface Seen { at: Float32Array; min: V3; max: V3 }

interface Grid { lo: number[]; cell: number[]; n: number[] }

const HERE: V3 = [0, 0, 0];
/** Cells across the part of the view where both are. */
const CELLS = 64;

/** Of each cell with the eight round it the least of the nine, and the most of all of those. */
function patches({ n: [nx, ny] }: Grid, v: Float32Array): number {
  let out = -Infinity;
  for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const k = y * nx + x;
    if (v[k] <= out) continue;
    let m = v[k];
    for (let j = -nx; j <= nx; j += nx) m = Math.min(m, v[k + j - 1], v[k + j], v[k + j + 1]);
    if (m > out) out = m;
  }
  return out;
}

/** Fills what's between two sides, such as a hole, blind or not, or a pocket, up to the lower of them. What's in one isn't out until it's past its rim. */
function filled({ n: [nx, ny] }: Grid, v: Float32Array): Float32Array {
  const out = v.slice(), low = new Float32Array(Math.max(nx, ny));
  const line = (from: number, step: number, count: number) => {
    let most = -Infinity;
    for (let i = 0, k = from; i < count; i++, k += step) { if (v[k] > most) most = v[k]; low[i] = most; }
    most = -Infinity;
    for (let i = count - 1, k = from + step * i; i >= 0; i--, k -= step) {
      if (v[k] > most) most = v[k];
      const m = Math.min(low[i], most);
      if (m > out[k]) out[k] = m;
    }
  };
  for (let y = 0; y < ny; y++) line(y * nx, 1, nx);
  for (let x = 0; x < nx; x++) line(x, nx, ny);
  return out;
}

export function boxSolid([lo, hi]: [V3, V3]): Solid {
  const c = (i: number) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]];
  return new Float32Array([[0, 2, 3], [0, 3, 1], [4, 5, 7], [4, 7, 6], [0, 1, 5], [0, 5, 4], [2, 6, 7], [2, 7, 3], [0, 4, 6], [0, 6, 2], [1, 3, 7], [1, 7, 5]].flatMap((t) => t.flatMap(c)));
}

/** Two directions square to `d` and to each other, which with it are right-handed. */
export function across(d: V3): [V3, V3] {
  const k = [0, 1, 2].reduce((a, b) => (Math.abs(d[b]) < Math.abs(d[a]) - 1e-9 ? b : a)), e: V3 = [0, 0, 0];
  e[k] = 1;
  const x = cross(e, d), l = Math.hypot(...x), u: V3 = [x[0] / l, x[1] / l, x[2] / l];
  return [u, cross(d, u)];
}

/** `slack` is how much two may be in each other's way before it counts, as round ones are drawn with corners. */
export class WaysOut {
  private seen = new Map<string, Seen>();
  private known = new Map<string, number>();
  private dirs = new Map<V3, string>();
  /** Triangles gone through so far. It's what this may cost, and not the time, so that the answer is always the same. */
  private work = 0;

  private solids: Solid[][];
  private slack: number;
  private most: number;

  constructor(solids: Solid[][], slack: number, most = 1.5e7) { this.solids = solids; this.slack = slack; this.most = most; }

  private see(of: number, piece: number, d: V3, dir: string): Seen {
    const key = `${of} ${piece} ${dir}`, had = this.seen.get(key);
    if (had) return had;
    const from = this.solids[of][piece], at = new Float32Array(from.length), [u, v] = across(d);
    const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < from.length; i += 3) {
      const x = from[i], y = from[i + 1], z = from[i + 2];
      for (let k = 0; k < 3; k++) {
        const a = k === 0 ? u : k === 1 ? v : d, s = x * a[0] + y * a[1] + z * a[2];
        at[i + k] = s;
        if (s < min[k]) min[k] = s;
        if (s > max[k]) max[k] = s;
      }
    }
    this.work += from.length / 9;
    const seen = { at, min, max };
    this.seen.set(key, seen);
    return seen;
  }

  /** How far `a` can go along `d` with `b` staying, without end if it's never in the way. Null once it has cost too much. */
  room(a: number, b: number, d: V3): number | null {
    const key = `${a} ${b} ${this.named(d)}`, had = this.known.get(key);
    if (had !== undefined) return had;
    if (this.work > this.most) return null;
    let out = Infinity;
    this.each(a, b, d, (x, y) => { out = Math.min(out, this.pairRoom(x, y)); });
    this.known.set(key, out);
    return out;
  }
  /** From where to where along `d` some of `a` is beside or in `b`, itself moved by `by`: before that it's all behind it, and after that all past it. */
  span(a: number, b: number, d: V3, by: V3 = HERE): [number, number] | null {
    if (this.work > this.most) return null;
    const [u, v] = across(d), off: V3 = [dot(by, u), dot(by, v), dot(by, d)], out: [number, number] = [Infinity, -Infinity];
    this.each(a, b, d, (x, y) => { const [lo, hi] = this.pairSpan(x, y, off); out[0] = Math.min(out[0], lo); out[1] = Math.max(out[1], hi); });
    return out;
  }

  private named(d: V3) {
    let name = this.dirs.get(d);
    if (name === undefined) this.dirs.set(d, (name = d.map((x) => (x + 0).toFixed(5)).join()));
    return name;
  }
  private each(a: number, b: number, d: V3, f: (x: Seen, y: Seen) => void) {
    const dir = this.named(d);
    for (let i = 0; i < this.solids[a].length; i++) for (let j = 0; j < this.solids[b].length; j++) f(this.see(a, i, d, dir), this.see(b, j, d, dir));
  }

  /** The grid over where both are, or null if they only just touch there or not at all. With `more`, over some of what's round `a` too. */
  private grid(a: Seen, b: Seen, off: V3, more: number): Grid | null {
    const lo = [0, 0], n = [0, 0], cell = [0, 0];
    for (let k = 0; k < 2; k++) {
      if (Math.min(a.max[k], b.max[k] + off[k]) - Math.max(a.min[k], b.min[k] + off[k]) <= 2 * this.slack) return null;
      const m = more * (a.max[k] - a.min[k]);
      lo[k] = Math.max(a.min[k] - m, b.min[k] + off[k]);
      const size = Math.min(a.max[k] + m, b.max[k] + off[k]) - lo[k];
      n[k] = Math.max(3, Math.min(CELLS, Math.ceil(size / this.slack)));
      cell[k] = size / n[k];
    }
    return { lo, n, cell };
  }
  private pairRoom(a: Seen, b: Seen): number {
    const g = b.max[2] <= a.min[2] + this.slack ? null : this.grid(a, b, HERE, 0);
    if (!g) return Infinity;
    // Both turned round, so that the highest is the first.
    const ends = this.draw(a.at, g, HERE, 1, -1), begins = this.draw(b.at, g, HERE, -1, -1, ends);
    // One that starts a little inside it and goes on past its end, as a core hole's wall does round a thread, is in its way at once.
    if (b.min[2] < a.max[2] && b.max[2] > a.min[2]) {
      const starts = this.draw(a.at, g, HERE, -1, -1), front = ends.map((e, k) => e + Math.max(0, starts[k] - e) / 4);
      const past = this.draw(b.at, g, HERE, 1, -1, ends.map((e) => e - 2 * this.slack)), into = this.draw(b.at, g, HERE, -1, -1, front);
      for (let k = 0; k < ends.length; k++) if (past[k] > begins[k] && into[k] > ends[k]) begins[k] = ends[k];
    }
    // One cell alone is where two edges only just cross. It counts with all of those round it.
    for (let k = 0; k < ends.length; k++) begins[k] = ends[k] > -Infinity ? begins[k] - ends[k] : -Infinity;
    return -patches(g, begins);
  }
  private pairSpan(a: Seen, b: Seen, off: V3): [number, number] {
    const g = this.grid(a, b, off, 0.5);
    if (!g) return [Infinity, -Infinity];
    // How far each reaches either way.
    const on = (t: Seen, o: V3) => filled(g, this.draw(t.at, g, o, 1, 1)), back = (t: Seen, o: V3) => filled(g, this.draw(t.at, g, o, -1, -1));
    const sum = (x: Float32Array, y: Float32Array) => { for (let k = 0; k < x.length; k++) x[k] += y[k]; return patches(g, x); };
    return [-sum(on(a, HERE), back(b, off)), sum(back(a, HERE), on(b, off))];
  }

  /**
   * Of the triangles where the material ends (`side` 1) or begins (-1), the furthest on in every cell (`sign` 1) or the
   * furthest back (-1, and then it's minus how far). With `from`, only those no further back than that count.
   */
  private draw(t: Float32Array, { lo, cell, n }: Grid, off: V3, side: number, sign: number, from?: Float32Array): Float32Array {
    const [nx, ny] = n, into = new Float32Array(nx * ny).fill(-Infinity);
    const l0 = lo[0] - off[0], l1 = lo[1] - off[1], c0 = 1 / cell[0], c1 = 1 / cell[1], up = off[2], slack = this.slack;
    let work = t.length / 9 + into.length / 8;
    for (let i = 0; i < t.length; i += 9) {
      const ax = (t[i] - l0) * c0 - 0.5, bx = (t[i + 3] - l0) * c0 - 0.5, cx = (t[i + 6] - l0) * c0 - 0.5;
      const ay = (t[i + 1] - l1) * c1 - 0.5, by = (t[i + 4] - l1) * c1 - 0.5, cy = (t[i + 7] - l1) * c1 - 0.5;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (area * side <= 1e-9) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 1e-6)), x1 = Math.min(nx - 1, Math.floor(Math.max(ax, bx, cx) + 1e-6));
      const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 1e-6)), y1 = Math.min(ny - 1, Math.floor(Math.max(ay, by, cy) + 1e-6));
      if (x0 > x1 || y0 > y1) continue;
      const az = t[i + 2] + up, bz = t[i + 5] + up, cz = t[i + 8] + up;
      // The three shares of a cell's middle, and how they change from one cell to the next.
      const px = (by - cy) / area, py = (cx - bx) / area, qx = (cy - ay) / area, qy = (ax - cx) / area;
      work += ((x1 - x0 + 1) * (y1 - y0 + 1)) / 8;
      for (let y = y0; y <= y1; y++) {
        let p = (x0 - cx) * px + (y - cy) * py, q = (x0 - cx) * qx + (y - cy) * qy;
        for (let x = x0, k = y * nx + x0; x <= x1; x++, k++, p += px, q += qx) {
          const r = 1 - p - q;
          if (p < -1e-5 || q < -1e-5 || r < -1e-5) continue;
          const z = sign * (p * az + q * bz + r * cz);
          if (z > into[k] && (!from || z <= from[k] + slack)) into[k] = z;
        }
      }
    }
    this.work += work;
    return into;
  }
}
