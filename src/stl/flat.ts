/**
 * Triangles that lie in one plane put together into one face, so that a flat side is a flat side to sketch on, and not a
 * fan of slivers. Coordinates in a file are rounded, so corners are moved exactly onto the planes they belong to, by no more
 * than the rounding. Where that can't be done, the triangles stay as they are, each a face of its own.
 */
import { beforeSide, nextSide, type Mesh } from './topology';

/** A flat face: its outline and holes, as places of `Faces.v`, and the way it faces. */
export interface Face { loops: number[][]; n: [number, number, number]; piece: number; triangles: number }
export interface Faces {
  /** Corners, as they're moved. One that two pieces only touch at is there once for each. */
  v: Float64Array;
  faces: Face[];
  /** How far a corner was moved at most. */
  moved: number;
  /** Which face each triangle went into, by a number of its own, or -1. */
  region: Int32Array;
}

/** How far the kernel lets a corner lie off its plane, with room to spare. */
const ON = 2e-7;
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** How far coordinates of this size are off, for having been written with some seven digits. */
export const roundingOf = (m: Mesh) => { let far = 0; for (const x of m.p) if (Math.abs(x) > far) far = Math.abs(x); return Math.max(1e-6, far * 6e-7); };

/** Corners by the triangles round them: where two solids touch at a point, it's a corner of each. For each side the one it begins at, and where in `m.p` each is. */
export function fansOf({ t, mate }: Mesh): { corner: Int32Array; place: number[] } {
  const corner = new Int32Array(t.length).fill(-1), place: number[] = [];
  for (let h = 0; h < t.length; h++) {
    if (corner[h] >= 0) continue;
    const id = place.push(t[h]) - 1;
    // Round it one way, and the other if there's a rim.
    let k = h;
    do { corner[k] = id; const x = mate[beforeSide(k)]; if (x < 0) break; k = x; } while (k !== h);
    if (k !== h || mate[beforeSide(k)] < 0) for (let x = mate[h]; x >= 0;) { const n = nextSide(x); if (corner[n] >= 0) break; corner[n] = id; x = mate[n]; }
  }
  return { corner, place };
}

export function flatFaces(m: Mesh, skip: (piece: number) => boolean = () => false): Faces {
  const { p, t, mate } = m, count = t.length / 3, eps = roundingOf(m);
  const at = (i: number) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]];
  const { corner, place } = fansOf(m);
  const normal = new Float64Array(t.length), area = new Float64Array(count);
  for (let f = 0; f < count; f++) {
    const a = at(t[3 * f]), b = at(t[3 * f + 1]), c = at(t[3 * f + 2]), n = cross(b.map((x, k) => x - a[k]), c.map((x, k) => x - a[k])), l = Math.hypot(...n);
    area[f] = l;
    for (let k = 0; k < 3; k++) normal[3 * f + k] = l ? n[k] / l : 0;
  }
  // From the largest triangles on, as those say best which way their plane lies.
  const region = new Int32Array(count).fill(-1), members: number[][] = [], order = Array.from({ length: count }, (_, i) => i).sort((a, b) => area[b] - area[a] || a - b);
  const longest = (f: number) => { const q = [0, 1, 2].map((k) => at(t[3 * f + k])); return Math.max(...q.map((x, k) => Math.hypot(...x.map((v, j) => v - q[(k + 1) % 3][j])))); };
  const wide = (f: number) => area[f] > longest(f) * eps * 4;
  /** Everything round a triangle that lies in its plane. With `refit` the plane is told anew from all of it as it grows. */
  const grow = (s: number, id: number, refit: boolean): number[] => {
    const list = [s], sum = [0, 1, 2].map((k) => normal[3 * s + k] * area[s]), mid = [0, 0, 0];
    let n = [normal[3 * s], normal[3 * s + 1], normal[3 * s + 2]], o = at(t[3 * s]), w = 0, next = 8;
    const weigh = (f: number) => { w += area[f]; for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) mid[k] += (p[3 * t[3 * f + j] + k] * area[f]) / 3; };
    const tell = () => { const l = Math.hypot(...sum); n = sum.map((x) => x / l); o = mid.map((x) => x / w); };
    weigh(s);
    region[s] = id;
    for (let pass = 0, from = 0; pass < 8; pass++) {
      const had = list.length;
      for (let i = from; i < list.length; i++) for (let h = list[i] * 3; h < list[i] * 3 + 3; h++) {
        const x = mate[h], g = (x / 3) | 0;
        if (x < 0 || region[g] >= 0) continue;
        if (wide(g) && n[0] * normal[3 * g] + n[1] * normal[3 * g + 1] + n[2] * normal[3 * g + 2] < 0.9995) continue;
        const c = t[beforeSide(x)] * 3;
        if (Math.abs((p[c] - o[0]) * n[0] + (p[c + 1] - o[1]) * n[1] + (p[c + 2] - o[2]) * n[2]) > eps) continue;
        region[g] = id;
        list.push(g);
        weigh(g);
        for (let k = 0; k < 3; k++) sum[k] += normal[3 * g + k] * area[g];
        if (refit && list.length >= next) { next *= 2; tell(); }
      }
      if (!refit || (pass && list.length === had)) break;
      tell();
      // Those turned down before may lie in it as it's known now.
      from = 0;
    }
    if (refit && list.some((f) => [0, 1, 2].some((k) => Math.abs(dot(at(t[3 * f + k]).map((x, m) => x - o[m]), n)) > 2 * eps))) {
      // It went round a bend.
      for (const f of list) region[f] = -1;
      return grow(s, id, false);
    }
    return list;
  };
  for (const s of order) {
    if (region[s] >= 0 || skip(m.piece[s])) continue;
    const id = members.length;
    // One with no width says nothing of a plane.
    if (wide(s)) members.push(grow(s, id, true));
    else { region[s] = id; members.push([s]); }
  }

  const total = place.length, orig = new Float64Array(total * 3), v = new Float64Array(total * 3);
  for (let i = 0; i < total; i++) for (let k = 0; k < 3; k++) orig[3 * i + k] = p[3 * place[i] + k];
  /** Takes a face apart into its triangles again. */
  const apart = (id: number) => { for (const f of members[id].slice(1)) { region[f] = members.length; members.push([f]); } members[id].length = 1; };
  let moved = 0;
  for (let round = 0; ; round++) {
    v.set(orig);
    moved = 0;
    const loops: number[][][] = members.map(() => []), bad = new Set<number>();
    // The sides between two faces, each once along its own face.
    const rim = (h: number) => mate[h] < 0 || region[(mate[h] / 3) | 0] !== region[(h / 3) | 0], used = new Uint8Array(t.length), ends = new Uint32Array(total);
    for (let h = 0; h < t.length; h++) if (region[(h / 3) | 0] >= 0 && rim(h)) { ends[corner[h]]++; if (mate[h] < 0) ends[corner[nextSide(h)]]++; }
    for (let s = 0; s < t.length; s++) {
      const id = region[(s / 3) | 0];
      if (id < 0 || used[s] || !rim(s)) continue;
      const loop: number[] = [];
      let h = s;
      do {
        used[h] = 1;
        loop.push(h);
        h = nextSide(h);
        while (!rim(h)) h = nextSide(mate[h]);
      } while (h !== s && !used[h]);
      if (h !== s) bad.add(id);
      loops[id].push(loop);
    }
    // Corners between the same two faces all the way are only on the way from one end of an edge to the other.
    const across = (h: number) => (mate[h] < 0 ? -1 : region[(mate[h] / 3) | 0]);
    const outlines = loops.map((list, id) => list.map((loop) => {
      if (members[id].length === 1 && loop.length === 3 && loop.every((h) => ends[corner[h]] > 2)) return loop.map((h) => corner[h]);
      const n = loop.length, stays = loop.map((h, i) => ends[corner[h]] !== 2 || across(h) !== across(loop[(i + n - 1) % n]));
      const first = stays.indexOf(true);
      if (first < 0) return loop.map((h) => corner[h]);
      const out: number[] = [];
      for (let i = 0; i < n;) {
        const a = (first + i) % n;
        let k = 1;
        while (k < n && !stays[(a + k) % n]) k++;
        const chain = Array.from({ length: k + 1 }, (_, j) => corner[loop[(a + j) % n]]);
        // Worked out from the same end by both faces, so that they come to the same.
        const back = chain[0] > chain[k], line = back ? [...chain].reverse() : chain, held = straight(orig, line, eps);
        out.push(...(back ? held.reverse() : held).slice(0, -1));
        i += k;
      }
      return out;
    }));
    // Every flat face's plane, from all of it at once, and its corners moved onto the planes they lie in.
    const planes = members.map((list, id) => {
      if (list.length < 2) return null;
      const n = [0, 0, 0], c = [0, 0, 0];
      let w = 0;
      for (const f of list) for (let k = 0; k < 3; k++) n[k] += normal[3 * f + k] * area[f];
      const l = Math.hypot(...n);
      if (!(l > 0)) { bad.add(id); return null; }
      for (const f of list) { for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) c[k] += (p[3 * t[3 * f + j] + k] * area[f]) / 3; w += area[f]; }
      // Sides along an axis are meant to be.
      const u = n.map((x) => x / l), axis = u.findIndex((x) => Math.abs(x) > 1 - 1e-9);
      if (axis >= 0 && Math.max(...u.map((x, k) => (k === axis ? 0 : Math.abs(x)))) * m.size < 4 * eps) for (let k = 0; k < 3; k++) u[k] = k === axis ? Math.sign(u[k]) : 0;
      let d = dot(u, c) / w;
      const round = Number(d.toPrecision(7));
      if (Math.abs(round - d) < eps / 4) d = round;
      return { n: u, d };
    });
    const on: number[][] = Array.from({ length: total }, () => []);
    outlines.forEach((list, id) => { if (planes[id]) for (const loop of list) for (const c of loop) if (!on[c].includes(id)) on[c].push(id); });
    for (let c = 0; c < total; c++) {
      if (!on[c].length) continue;
      const q = [v[3 * c], v[3 * c + 1], v[3 * c + 2]], base: { n: number[]; r: number }[] = [];
      const off = (id: number, x: number[]) => planes[id]!.d - dot(planes[id]!.n, x);
      // One plane after the other, each only along what the ones before leave free.
      for (const id of on[c]) {
        let n = [...planes[id]!.n];
        for (const b of base) { const k = dot(n, b.n); n = n.map((x, i) => x - k * b.n[i]); }
        const l = Math.hypot(...n), r = off(id, q);
        if (l < 1e-3 || base.length === 3) continue;
        n = n.map((x) => x / l);
        for (let i = 0; i < 3; i++) q[i] += (r / l) * n[i];
        base.push({ n, r });
      }
      const far = Math.hypot(...q.map((x, i) => x - v[3 * c + i]));
      const worst = Math.max(...on[c].map((id) => Math.abs(off(id, q))));
      if (worst > ON || far > 6 * eps) {
        // The smallest gives way.
        bad.add([...on[c]].sort((a, b) => members[a].length - members[b].length || b - a)[0]);
        continue;
      }
      moved = Math.max(moved, far);
      for (let i = 0; i < 3; i++) v[3 * c + i] = q[i];
    }
    // One outline round it, and holes in it.
    outlines.forEach((list, id) => {
      if (members[id].length < 2 || bad.has(id)) return;
      const out = list.filter((loop) => loop.length >= 3 && new Set(loop).size === loop.length);
      if (out.length !== list.length) return void bad.add(id);
      const turns = list.map((loop) => dot(spin(v, loop), planes[id]!.n));
      if (turns.filter((x) => x > 0).length !== 1 || turns.some((x) => Math.abs(x) < 1e-12)) bad.add(id);
      list.sort((a, b) => dot(spin(v, b), planes[id]!.n) - dot(spin(v, a), planes[id]!.n));
    });
    if (bad.size && round < 40) { for (const id of round < 38 ? bad : members.keys()) apart(id); continue; }

    const faces: Face[] = [];
    outlines.forEach((list, id) => {
      if (!list.length || region[members[id][0]] < 0) return;
      // A sliver between two faces that meet along it anyway.
      if (list[0].length < 3) return;
      const n = planes[id]?.n ?? (() => { const s = spin(v, list[0]), l = Math.hypot(...s) || 1; return s.map((x) => x / l); })();
      faces.push({ loops: list, n: n as Face['n'], piece: m.piece[members[id][0]], triangles: members[id].length });
    });
    return { v, faces, moved, region };
  }
}

/** Twice the area an outline goes round, along the way it faces. */
function spin(v: Float64Array, loop: number[]) {
  const o = loop[0], s = [0, 0, 0], q = (i: number) => [0, 1, 2].map((k) => v[3 * i + k] - v[3 * o + k]);
  for (let i = 1; i + 1 < loop.length; i++) { const c = cross(q(loop[i]), q(loop[i + 1])); for (let k = 0; k < 3; k++) s[k] += c[k]; }
  return s;
}

/** A chain of corners without those that lie on the straight way between others. Both ends stay. */
function straight(v: Float64Array, chain: number[], eps: number): number[] {
  if (chain.length < 3) return [...chain];
  const at = (i: number) => [v[3 * i], v[3 * i + 1], v[3 * i + 2]], keep = new Set([0, chain.length - 1]), todo: [number, number][] = [[0, chain.length - 1]];
  while (todo.length) {
    const [i, j] = todo.pop()!, a = at(chain[i]), d = at(chain[j]).map((x, k) => x - a[k]), l = Math.hypot(...d);
    let worst = eps, where = -1;
    for (let k = i + 1; k < j; k++) {
      const q = at(chain[k]).map((x, m) => x - a[m]), s = l ? Math.min(1, Math.max(0, dot(q, d) / (l * l))) : 0, off = Math.hypot(...q.map((x, m) => x - s * d[m]));
      if (off > worst) { worst = off; where = k; }
    }
    if (where >= 0) { keep.add(where); todo.push([i, where], [where, j]); }
  }
  return chain.filter((_, i) => keep.has(i));
}
