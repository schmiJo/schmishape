/**
 * What a heap of triangles is, as a surface: which corners are one, which triangles lie side by side, and what of it is
 * closed. An STL file says none of that, it only lists corners three by three.
 */

export interface Mesh {
  /** Corners, three numbers each. */
  p: Float64Array;
  /** Triangles, three corners each, counter-clockwise seen from outside. */
  t: Uint32Array;
  /** For each side of each triangle, the side beside it, or -1 at a rim. Side k of a triangle goes from its corner k to the next. */
  mate: Int32Array;
  /** Which piece each triangle belongs to. */
  piece: Uint32Array;
  pieces: Piece[];
  size: number;
  dropped: { flat: number; double: number };
  /** Gaps that were closed. */
  filled: number;
}
export interface Piece { triangles: number; /** Sides with nothing beside them. */ rims: number; volume: number; box: [number, number, number, number, number, number] }

export const nextSide = (h: number) => (h % 3 === 2 ? h - 2 : h + 1);
export const beforeSide = (h: number) => (h % 3 === 0 ? h + 2 : h - 1);

/** Corners no farther apart than `tol` are one. The first to come is where it is. */
function weld(at: Float64Array, tol: number): { p: Float64Array; t: Uint32Array } {
  const n = at.length / 3, t = new Uint32Array(n), p = new Float64Array(at.length), cells = 1 << Math.ceil(Math.log2(Math.max(16, n * 1.5)));
  const head = new Int32Array(cells).fill(-1), next = new Int32Array(n);
  const cell = (x: number, y: number, z: number) => ((Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) >>> 0) & (cells - 1);
  // Cells twice as wide as the reach, so that only the near half of the neighbours has to be looked in.
  const w = 1 / (2 * tol);
  let count = 0;
  for (let i = 0; i < n; i++) {
    const x = at[3 * i], y = at[3 * i + 1], z = at[3 * i + 2], gx = x * w, gy = y * w, gz = z * w, cx = Math.floor(gx), cy = Math.floor(gy), cz = Math.floor(gz);
    const ox = gx - cx < 0.5 ? -1 : 1, oy = gy - cy < 0.5 ? -1 : 1, oz = gz - cz < 0.5 ? -1 : 1;
    let found = -1;
    for (let m = 0; m < 8 && found < 0; m++) {
      for (let k = head[cell(m & 1 ? cx + ox : cx, m & 2 ? cy + oy : cy, m & 4 ? cz + oz : cz)]; k >= 0; k = next[k]) {
        const dx = p[3 * k] - x, dy = p[3 * k + 1] - y, dz = p[3 * k + 2] - z;
        if (dx * dx + dy * dy + dz * dz <= tol * tol) { found = k; break; }
      }
    }
    if (found < 0) {
      found = count++;
      p[3 * found] = x; p[3 * found + 1] = y; p[3 * found + 2] = z;
      const c = cell(cx, cy, cz);
      next[found] = head[c];
      head[c] = found;
    }
    t[i] = found;
  }
  return { p: p.slice(0, count * 3), t };
}

/** Without triangles that have no corners of their own left, and without the second of two on the same corners. */
function tidy(t: Uint32Array) {
  const out = new Uint32Array(t.length), seen = new Set<string>();
  let n = 0, flat = 0, double = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i], b = t[i + 1], c = t[i + 2];
    if (a === b || b === c || a === c) { flat++; continue; }
    // Turned the same way only: two back to back are a wall of no thickness, and both are needed to say so.
    const k = a < b && a < c ? `${a},${b},${c}` : b < c ? `${b},${c},${a}` : `${c},${a},${b}`;
    if (seen.has(k)) { double++; continue; }
    seen.add(k);
    out[n++] = a; out[n++] = b; out[n++] = c;
  }
  return { t: out.slice(0, n), flat, double };
}

/** Goes through the sides of triangles by the two corners they're between. */
function sidesByEdge(t: Uint32Array, corners: number) {
  const n = t.length, first = new Uint32Array(corners + 1), order = new Uint32Array(n);
  const low = (h: number) => Math.min(t[h], t[nextSide(h)]), high = (h: number) => Math.max(t[h], t[nextSide(h)]);
  for (let h = 0; h < n; h++) first[low(h) + 1]++;
  for (let i = 0; i < corners; i++) first[i + 1] += first[i];
  const fill = first.slice();
  for (let h = 0; h < n; h++) order[fill[low(h)]++] = h;
  const pairs = (each: (hs: number[]) => void) => {
    for (let i = 0; i < corners; i++) {
      const list = Array.from(order.subarray(first[i], first[i + 1])).sort((a, b) => high(a) - high(b) || a - b);
      for (let k = 0; k < list.length;) {
        let m = k + 1;
        while (m < list.length && high(list[m]) === high(list[k])) m++;
        each(list.slice(k, m));
        k = m;
      }
    }
  };
  return pairs;
}

/** Turns triangles over so that neighbours face the same way, each patch the way most of it did. */
function sameWay(t: Uint32Array, corners: number) {
  const mate = new Int32Array(t.length).fill(-1), pairs = sidesByEdge(t, corners);
  pairs((hs) => { if (hs.length === 2) { mate[hs[0]] = hs[1]; mate[hs[1]] = hs[0]; } });
  const count = t.length / 3, turned = new Int8Array(count).fill(-1), stack: number[] = [];
  for (let s = 0; s < count; s++) {
    if (turned[s] >= 0) continue;
    const patch = [s];
    let over = 0;
    turned[s] = 0;
    stack.push(s);
    while (stack.length) {
      const f = stack.pop()!;
      for (let h = f * 3; h < f * 3 + 3; h++) {
        const m = mate[h];
        if (m < 0) continue;
        const g = (m / 3) | 0;
        if (turned[g] >= 0) continue;
        // Beside each other they go along their edge opposite ways.
        turned[g] = t[h] === t[m] ? 1 - turned[f] : turned[f];
        over += turned[g];
        patch.push(g);
        stack.push(g);
      }
    }
    if (over * 2 > patch.length) for (const f of patch) turned[f] = 1 - turned[f];
  }
  for (let f = 0; f < count; f++) if (turned[f]) { const b = t[f * 3 + 1]; t[f * 3 + 1] = t[f * 3 + 2]; t[f * 3 + 2] = b; }
}

/** Which side lies beside which. Where more than two meet at an edge, as two blocks touching there, each block keeps to itself. */
function besides(p: Float64Array, t: Uint32Array) {
  const mate = new Int32Array(t.length).fill(-1), pairs = sidesByEdge(t, p.length / 3);
  pairs((hs) => {
    if (hs.length === 1) return;
    if (hs.length === 2) {
      if (t[hs[0]] !== t[hs[1]]) { mate[hs[0]] = hs[1]; mate[hs[1]] = hs[0]; }
      return;
    }
    const a = Math.min(t[hs[0]], t[nextSide(hs[0])]), b = Math.max(t[hs[0]], t[nextSide(hs[0])]);
    const d = [0, 1, 2].map((k) => p[3 * b + k] - p[3 * a + k]), l = Math.hypot(...d) || 1, z = d.map((x) => x / l);
    const u0 = Math.abs(z[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0], c = z[0] * u0[0] + z[1] * u0[1] + z[2] * u0[2], u1 = u0.map((x, k) => x - c * z[k]), lu = Math.hypot(...u1), u = u1.map((x) => x / lu);
    const v = [z[1] * u[2] - z[2] * u[1], z[2] * u[0] - z[0] * u[2], z[0] * u[1] - z[1] * u[0]];
    const around = hs.map((h) => {
      const o = t[beforeSide(h)], q = [0, 1, 2].map((k) => p[3 * o + k] - p[3 * a + k]);
      return { h, angle: Math.atan2(q[0] * v[0] + q[1] * v[1] + q[2] * v[2], q[0] * u[0] + q[1] * u[1] + q[2] * u[2]), up: t[h] === a };
    }).sort((x, y) => x.angle - y.angle);
    // Going round, a block is between one that goes down the edge and the next that goes up it.
    const free = new Set(around.map((_, i) => i)), n = around.length;
    for (let i = 0; i < n; i++) {
      if (around[i].up || !free.has(i)) continue;
      for (let k = 1; k < n; k++) {
        const j = (i + k) % n;
        if (!free.has(j)) continue;
        if (around[j].up) { mate[around[i].h] = around[j].h; mate[around[j].h] = around[i].h; free.delete(i); free.delete(j); }
        break;
      }
    }
  });
  return mate;
}

/** Triangles for gaps that only miss one or two, as those left out by whatever wrote the file. Larger ones aren't guessed at. */
function patches(t: Uint32Array, mate: Int32Array): number[][] {
  const out: number[][] = [], seen = new Set<number>();
  for (let s = 0; s < t.length; s++) {
    if (mate[s] >= 0 || seen.has(s)) continue;
    const loop: number[] = [], beside = new Set<number>();
    let h = s;
    do {
      seen.add(h);
      loop.push(t[h]);
      beside.add((h / 3) | 0);
      h = nextSide(h);
      while (mate[h] >= 0) h = nextSide(mate[h]);
    } while (h !== s && !seen.has(h) && loop.length <= 4);
    // One triangle by itself has three rims too, and is no gap.
    if (h !== s || loop.length > 4 || beside.size < loop.length || new Set(loop).size < loop.length) continue;
    const [a, b, c, d] = loop;
    out.push([c, b, a]);
    if (loop.length === 4) out.push([d, c, a]);
  }
  return out;
}

function rimsOf(mate: Int32Array) { let n = 0; for (const m of mate) if (m < 0) n++; return n; }

export function meshOf(at: Float64Array): Mesh {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < at.length; i++) { const k = i % 3; if (at[i] < lo[k]) lo[k] = at[i]; if (at[i] > hi[k]) hi[k] = at[i]; }
  const size = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), far = Math.max(...lo.map(Math.abs), ...hi.map(Math.abs));
  const make = (tol: number) => {
    const w = weld(at, tol), { t, flat, double } = tidy(w.t);
    sameWay(t, w.p.length / 3);
    return { p: w.p, t, mate: besides(w.p, t), flat, double };
  };
  // The kernel takes corners a millionth of a millimeter apart as one.
  let m = make(Math.max(2e-6, far * 1e-7)), rims = rimsOf(m.mate);
  // Rounded where it was written, two copies of a corner can be a little apart.
  for (const tol of [1e-5, 1e-4]) {
    if (!rims || size * tol < 2e-6) break;
    const next = make(size * tol), left = rimsOf(next.mate);
    if (left < rims) { m = next; rims = left; }
  }
  let filled = 0;
  if (rims) {
    const more = patches(m.t, m.mate), t = new Uint32Array(m.t.length + more.length * 3);
    t.set(m.t);
    more.forEach((x, i) => t.set(x, m.t.length + i * 3));
    const mate = more.length ? besides(m.p, t) : m.mate, left = rimsOf(mate);
    if (left < rims) { m = { ...m, t, mate }; filled = more.length; }
  }
  const { p, t, mate } = m, count = t.length / 3, piece = new Uint32Array(count).fill(0xffffffff), pieces: Piece[] = [], stack: number[] = [];
  for (let s = 0; s < count; s++) {
    if (piece[s] !== 0xffffffff) continue;
    const of: Piece = { triangles: 0, rims: 0, volume: 0, box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] }, id = pieces.push(of) - 1, o = t[s * 3];
    piece[s] = id;
    stack.push(s);
    while (stack.length) {
      const f = stack.pop()!;
      of.triangles++;
      const c = [0, 1, 2].map((k) => [0, 1, 2].map((x) => p[3 * t[f * 3 + k] + x] - p[3 * o + x]));
      of.volume += (c[0][0] * (c[1][1] * c[2][2] - c[1][2] * c[2][1]) - c[0][1] * (c[1][0] * c[2][2] - c[1][2] * c[2][0]) + c[0][2] * (c[1][0] * c[2][1] - c[1][1] * c[2][0])) / 6;
      for (let h = f * 3; h < f * 3 + 3; h++) {
        for (let x = 0; x < 3; x++) { const v = p[3 * t[h] + x]; if (v < of.box[x]) of.box[x] = v; if (v > of.box[x + 3]) of.box[x + 3] = v; }
        if (mate[h] < 0) { of.rims++; continue; }
        const g = (mate[h] / 3) | 0;
        if (piece[g] === 0xffffffff) { piece[g] = id; stack.push(g); }
      }
    }
  }
  return { p, t, mate, piece, pieces, size, dropped: { flat: m.flat, double: m.double }, filled };
}

/** Whether a point is inside a closed piece, by how often a ray from it goes through. */
export function within(m: Mesh, piece: number, q: number[]): boolean {
  // Askew to anything a drawing has, so that it hardly ever goes through an edge.
  const d = [0.5377, 0.3812, 0.7521];
  let odd = false;
  for (let f = 0; f < m.piece.length; f++) {
    if (m.piece[f] !== piece) continue;
    const [a, b, c] = [0, 1, 2].map((k) => { const i = m.t[f * 3 + k] * 3; return [m.p[i], m.p[i + 1], m.p[i + 2]]; });
    const e = b.map((x, k) => x - a[k]), g = c.map((x, k) => x - a[k]), h = [d[1] * g[2] - d[2] * g[1], d[2] * g[0] - d[0] * g[2], d[0] * g[1] - d[1] * g[0]], det = e[0] * h[0] + e[1] * h[1] + e[2] * h[2];
    if (Math.abs(det) < 1e-300) continue;
    const s = q.map((x, k) => x - a[k]), u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
    if (u < 0 || u > 1) continue;
    const r = [s[1] * e[2] - s[2] * e[1], s[2] * e[0] - s[0] * e[2], s[0] * e[1] - s[1] * e[0]], v = (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / det;
    if (v < 0 || u + v > 1) continue;
    if ((g[0] * r[0] + g[1] * r[1] + g[2] * r[2]) / det > 0) odd = !odd;
  }
  return odd;
}
