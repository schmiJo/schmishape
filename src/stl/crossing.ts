/** Where a mesh runs through itself, which no solid can: two of its triangles going through each other. */
import type { Mesh } from './topology';
import { Tree } from './tree';

/** How deep one side goes through a triangle, or 0 if it doesn't. */
function through(p: Float64Array, a: number, b: number, t: Uint32Array, f: number): number {
  const o = t[f * 3] * 3, i = t[f * 3 + 1] * 3, j = t[f * 3 + 2] * 3, px = p[o], py = p[o + 1], pz = p[o + 2];
  const ux = p[i] - px, uy = p[i + 1] - py, uz = p[i + 2] - pz, vx = p[j] - px, vy = p[j + 1] - py, vz = p[j + 2] - pz;
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  if (!l) return 0;
  nx /= l; ny /= l; nz /= l;
  const da = (p[a] - px) * nx + (p[a + 1] - py) * ny + (p[a + 2] - pz) * nz, db = (p[b] - px) * nx + (p[b + 1] - py) * ny + (p[b + 2] - pz) * nz;
  if (da * db >= 0) return 0;
  const s = da / (da - db), x = p[a] + s * (p[b] - p[a]) - px, y = p[a + 1] + s * (p[b + 1] - p[a + 1]) - py, z = p[a + 2] + s * (p[b + 2] - p[a + 2]) - pz;
  // How far inside each of the triangle's sides it goes through.
  const inside = (ex: number, ey: number, ez: number, qx: number, qy: number, qz: number) => {
    const m = Math.hypot(ex, ey, ez);
    return m ? ((ny * ez - nz * ey) * qx + (nz * ex - nx * ez) * qy + (nx * ey - ny * ex) * qz) / m : 0;
  };
  return Math.min(Math.abs(da), Math.abs(db), inside(ux, uy, uz, x, y, z), inside(vx - ux, vy - uy, vz - uz, x - ux, y - uy, z - uz), inside(-vx, -vy, -vz, x, y, z));
}

export interface Crossings {
  /** Pieces that run through themselves. */
  own: Set<number>;
  /** Pairs of pieces that run through each other. */
  pairs: [number, number][];
  /** Triangles that go through another. */
  triangles: number;
}

/** Those that go through each other by more than `least`: what's less is rounding. */
export function crossings(m: Mesh, tree: Tree, least: number): Crossings {
  const { p, t, piece } = m, own = new Set<number>(), pairs = new Map<string, [number, number]>(), lit = new Set<number>(), lo = [0, 0, 0], hi = [0, 0, 0];
  for (let f = 0; f < piece.length; f++) {
    const a = t[f * 3], b = t[f * 3 + 1], c = t[f * 3 + 2];
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(p[a * 3 + k], p[b * 3 + k], p[c * 3 + k]); hi[k] = Math.max(p[a * 3 + k], p[b * 3 + k], p[c * 3 + k]); }
    tree.within(lo, hi, -least, (g) => {
      if (g <= f) return;
      const x = piece[f], y = piece[g];
      const known = x === y ? own.has(x) : pairs.has(x < y ? `${x} ${y}` : `${y} ${x}`);
      if (known && lit.has(f) && lit.has(g)) return;
      let shared = 0;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (t[f * 3 + i] === t[g * 3 + j]) shared++;
      if (shared > 1) return;
      let deep = 0;
      for (let k = 0; k < 3 && deep <= least; k++) {
        deep = Math.max(deep, through(p, t[f * 3 + k] * 3, t[f * 3 + ((k + 1) % 3)] * 3, t, g), through(p, t[g * 3 + k] * 3, t[g * 3 + ((k + 1) % 3)] * 3, t, f));
      }
      if (deep <= least) return;
      lit.add(f);
      lit.add(g);
      if (x === y) own.add(x); else pairs.set(x < y ? `${x} ${y}` : `${y} ${x}`, x < y ? [x, y] : [y, x]);
    });
  }
  return { own, pairs: [...pairs.values()], triangles: lit.size };
}

/** Which closed pieces a point is inside of. */
export function insideOf(m: Mesh, tree: Tree, q: number[]): Set<number> {
  // Askew to anything a drawing has, so that it hardly ever goes through an edge.
  const odd = new Set<number>();
  tree.along(q, [0.5377, 0.3812, 0.7521], (f) => { const i = m.piece[f]; if (!odd.delete(i)) odd.add(i); });
  return odd;
}
