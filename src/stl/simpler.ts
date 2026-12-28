/**
 * Fewer triangles for a mesh that has more than anyone needs, by no more than so far off. Corners are only ever taken
 * away, each into one beside it, so what's left is where it was. A flat area stays exactly flat, and a sharp edge an edge:
 * their corners only go along them. How far off it came out is then checked, and not taken from what was aimed at.
 */
import { fansOf, flatFaces } from './flat';
import { beforeSide, nextSide, type Mesh } from './topology';
import { farFrom, Tree } from './tree';

/** An edge that turns by more than this is a sharp one: 25 degrees. */
const SHARP = Math.cos((25 * Math.PI) / 180);

export interface Simpler { /** Nine numbers for each triangle. */ at: Float64Array; /** No place on either is farther from the other. */ off: number }

/** Null if it can't be done within that. `skip` are pieces that go as they are, to be left out later. */
export function simpler(m: Mesh, most: number, skip: (piece: number) => boolean): Simpler | null {
  const held = before(m, skip);
  // What's aimed at is how far corners are from planes, which says only roughly how far the surfaces are apart. So it
  // begins with more than is likely to do, which is soon found out, and goes closer until it does.
  for (let aim = most * 1.6, tries = 0; tries < 8; tries++, aim *= 0.62) {
    const t = collapse(held, aim), off = check(m, held, t, most);
    if (off !== null) {
      const at = new Float64Array(t.sides.length * 3);
      for (let h = 0; h < t.sides.length; h++) for (let k = 0; k < 3; k++) at[h * 3 + k] = held.p[t.sides[h] * 3 + k];
      return { at, off };
    }
  }
  return null;
}

interface Before {
  p: Float64Array;
  /** Triangles by corners, each solid with its own where two only touch. */
  t: Uint32Array;
  /** Sides that are a sharp edge, or the outline of a flat area. */
  line: Uint8Array;
  /** Triangles of large flat areas, which stay in their planes. */
  flat: Uint8Array;
  /** Corners that stay where they are. */
  stays: Uint8Array;
}

function before(m: Mesh, skip: (piece: number) => boolean): Before {
  const { corner, place } = fansOf(m), { region } = flatFaces(m, skip), n = m.t.length / 3, p = new Float64Array(place.length * 3), t = Uint32Array.from(corner);
  place.forEach((v, i) => { for (let k = 0; k < 3; k++) p[i * 3 + k] = m.p[v * 3 + k]; });
  const { normal, area } = planes(p, t), of = new Map<number, number>();
  let all = 0;
  for (let f = 0; f < n; f++) { all += area[f]; of.set(region[f], (of.get(region[f]) ?? 0) + area[f]); }
  const sizes = Float64Array.from(of.values()).sort(), large = Math.max(all * 2e-4, 50 * sizes[sizes.length >> 1]);
  const flat = new Uint8Array(n), line = new Uint8Array(n * 3), stays = new Uint8Array(place.length), fans = new Uint8Array(m.p.length / 3);
  for (let f = 0; f < n; f++) if (region[f] >= 0 && of.get(region[f])! >= large) flat[f] = 1;
  for (let h = 0; h < n * 3; h++) {
    const g = m.mate[h], a = (h / 3) | 0, b = (g / 3) | 0;
    // A rim stays as it is, so that what another program closes it with still fits.
    if (g < 0) { line[h] = 1; stays[t[h]] = stays[t[nextSide(h)]] = 1; continue; }
    const turn = normal[a * 3] * normal[b * 3] + normal[a * 3 + 1] * normal[b * 3 + 1] + normal[a * 3 + 2] * normal[b * 3 + 2];
    if ((flat[a] || flat[b]) && region[a] !== region[b] || (turn < SHARP && area[a] > 0 && area[b] > 0)) line[h] = 1;
  }
  // Where two solids touch they'd come apart.
  for (const v of place) if (fans[v] < 2) fans[v]++;
  place.forEach((v, i) => { if (fans[v] > 1) stays[i] = 1; });
  for (let f = 0; f < n; f++) if (skip(m.piece[f])) for (let k = 0; k < 3; k++) stays[t[f * 3 + k]] = 1;
  return { p, t, line, flat, stays };
}

function planes(p: Float64Array, t: Uint32Array) {
  const n = t.length / 3, normal = new Float64Array(n * 3), area = new Float64Array(n);
  for (let f = 0; f < n; f++) {
    const a = t[f * 3] * 3, b = t[f * 3 + 1] * 3, c = t[f * 3 + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z);
    area[f] = l;
    if (l) { normal[f * 3] = x / l; normal[f * 3 + 1] = y / l; normal[f * 3 + 2] = z / l; }
  }
  return { normal, area };
}

interface After { sides: Uint32Array; flat: Uint8Array }

function collapse(from: Before, aim: number): After {
  const { p, stays } = from, corners = p.length / 3;
  let t = from.t.slice(), line = from.line.slice(), flat = from.flat.slice(), n = t.length / 3;
  // For each corner the planes it's been part of: ten sums, of squared distances, and their weight.
  const Q = new Float64Array(corners * 10), W = new Float64Array(corners);
  const { normal, area } = planes(p, t);
  const plane = (v: number, a: number, b: number, c: number, o: number, w: number) => {
    // From the corner itself, as from the origin the sums would lose their last digits.
    const d = -(a * (p[o] - p[v * 3]) + b * (p[o + 1] - p[v * 3 + 1]) + c * (p[o + 2] - p[v * 3 + 2])), q = v * 10;
    Q[q] += w * a * a; Q[q + 1] += w * a * b; Q[q + 2] += w * a * c; Q[q + 3] += w * a * d; Q[q + 4] += w * b * b; Q[q + 5] += w * b * c; Q[q + 6] += w * b * d; Q[q + 7] += w * c * c; Q[q + 8] += w * c * d; Q[q + 9] += w * d * d;
    W[v] += w;
  };
  for (let f = 0; f < n; f++) {
    if (!area[f]) continue;
    const x = normal[f * 3], y = normal[f * 3 + 1], z = normal[f * 3 + 2];
    for (let k = 0; k < 3; k++) plane(t[f * 3 + k], x, y, z, t[f * 3] * 3, area[f]);
    // Along an edge, one that stands on it, so that it stays where it is sideways too.
    for (let h = f * 3; h < f * 3 + 3; h++) if (line[h]) {
      const a = t[h], b = t[nextSide(h)], ex = p[b * 3] - p[a * 3], ey = p[b * 3 + 1] - p[a * 3 + 1], ez = p[b * 3 + 2] - p[a * 3 + 2], l = Math.hypot(ex, ey, ez);
      if (!l) continue;
      const sx = (y * ez - z * ey) / l, sy = (z * ex - x * ez) / l, sz = (x * ey - y * ex) / l;
      for (const v of [a, b]) plane(v, sx, sy, sz, a * 3, l * l);
    }
  }
  const part = (u: number, x: number, y: number, z: number) => {
    const q = u * 10;
    return Q[q] * x * x + 2 * Q[q + 1] * x * y + 2 * Q[q + 2] * x * z + 2 * Q[q + 3] * x + Q[q + 4] * y * y + 2 * Q[q + 5] * y * z + 2 * Q[q + 6] * y + Q[q + 7] * z * z + 2 * Q[q + 8] * z + Q[q + 9];
  };
  /** What it costs to take `u` into `v`: how far that is from u's planes, in the mean, squared. */
  const cost = (u: number, v: number) => (W[u] ? Math.max(0, part(u, p[v * 3] - p[u * 3], p[v * 3 + 1] - p[u * 3 + 1], p[v * 3 + 2] - p[u * 3 + 2])) / W[u] : 0);
  const give = (u: number, v: number) => {
    // The same planes, told from the other corner.
    const x = p[v * 3] - p[u * 3], y = p[v * 3 + 1] - p[u * 3 + 1], z = p[v * 3 + 2] - p[u * 3 + 2], q = u * 10, r = v * 10;
    const [aa, ab, ac, ad, bb, bc, bd, cc, cd] = [Q[q], Q[q + 1], Q[q + 2], Q[q + 3], Q[q + 4], Q[q + 5], Q[q + 6], Q[q + 7], Q[q + 8]], d2 = part(u, x, y, z);
    Q[r] += aa; Q[r + 1] += ab; Q[r + 2] += ac; Q[r + 4] += bb; Q[r + 5] += bc; Q[r + 7] += cc;
    Q[r + 3] += ad + aa * x + ab * y + ac * z; Q[r + 6] += bd + ab * x + bb * y + bc * z; Q[r + 8] += cd + ac * x + bc * y + cc * z; Q[r + 9] += d2;
    W[v] += W[u];
  };

  const STEPS = 40, first = new Uint32Array(corners + 1), lines = new Uint8Array(corners), done = new Uint8Array(corners), mark = new Int32Array(corners).fill(-1);
  for (let pass = 0; pass < 80; pass++) {
    // The sides that begin at each corner.
    first.fill(0);
    for (let h = 0; h < n * 3; h++) first[t[h] + 1]++;
    for (let i = 0; i < corners; i++) first[i + 1] += first[i];
    const fill = first.slice(), at = new Uint32Array(n * 3);
    for (let h = 0; h < n * 3; h++) at[fill[t[h]]++] = h;
    lines.fill(0);
    for (let h = 0; h < n * 3; h++) if (line[h]) { const a = t[h], b = t[nextSide(h)]; if (lines[a] < 9) lines[a]++; if (lines[b] < 9) lines[b]++; }
    done.fill(0);
    mark.fill(-1);
    // The cheapest first, roughly: in steps by size.
    const steps: number[][] = Array.from({ length: STEPS }, () => []), limit = aim * aim;
    for (let h = 0; h < n * 3; h++) {
      const u = t[h], v = t[nextSide(h)];
      // Each edge is seen from both of its sides, once each way.
      if (stays[u] || lines[u] > 4 || (lines[u] && !(line[h] && lines[u] === 4))) continue;
      const c = cost(u, v);
      if (c > limit) continue;
      const s = c <= 0 ? 0 : Math.min(STEPS - 1, Math.max(0, STEPS - 1 + Math.floor(2 * Math.log2(c / limit))));
      steps[s].push(h);
    }
    let gone = 0;
    for (const step of steps) for (const h of step) {
      const u = t[h], v = t[nextSide(h)];
      if (done[u] || done[v]) continue;
      // Beside both there may only be the two triangles that go, or it'd be pinched.
      const stamp = h;
      let shared = 0, fine = true;
      for (let i = first[u]; i < first[u + 1]; i++) { mark[t[nextSide(at[i])]] = stamp; mark[t[beforeSide(at[i])]] = stamp; }
      for (let i = first[v]; i < first[v + 1]; i++) { const x = t[nextSide(at[i])]; if (mark[x] === stamp && x !== u) shared++; }
      if (shared !== 2 || first[v + 1] - first[v] < 4 && first[u + 1] - first[u] < 4) continue;
      const px = p[v * 3], py = p[v * 3 + 1], pz = p[v * 3 + 2];
      for (let i = first[u]; i < first[u + 1] && fine; i++) {
        const s = at[i], a = t[nextSide(s)], b = t[beforeSide(s)];
        if (a === v || b === v) continue;
        const ex = p[b * 3] - p[a * 3], ey = p[b * 3 + 1] - p[a * 3 + 1], ez = p[b * 3 + 2] - p[a * 3 + 2];
        const wx = p[u * 3] - p[a * 3], wy = p[u * 3 + 1] - p[a * 3 + 1], wz = p[u * 3 + 2] - p[a * 3 + 2], nx = px - p[a * 3], ny = py - p[a * 3 + 1], nz = pz - p[a * 3 + 2];
        const ox = ey * wz - ez * wy, oy = ez * wx - ex * wz, oz = ex * wy - ey * wx, qx = ey * nz - ez * ny, qy = ez * nx - ex * nz, qz = ex * ny - ey * nx;
        const was = Math.hypot(ox, oy, oz), is = Math.hypot(qx, qy, qz), long = Math.max(ex * ex + ey * ey + ez * ez, nx * nx + ny * ny + nz * nz);
        // It may turn a little, but not over, nor become a needle, unless it was one.
        if (is < 0.02 * long && is < was || was > 0 && ox * qx + oy * qy + oz * qz < 0.8 * was * is) fine = false;
      }
      if (!fine) continue;
      // Of the two triangles that go, each has a side to either corner. They become one, and stay an edge if either was.
      for (let i = first[u]; i < first[u + 1]; i++) {
        const s = at[i], a = t[nextSide(s)], b = t[beforeSide(s)];
        if (a !== v && b !== v) continue;
        const o = a === v ? b : a;
        let lit = 0;
        const both: number[] = [];
        for (const w of [u, v]) for (let j = first[w]; j < first[w + 1]; j++) { const x = at[j]; if (t[nextSide(x)] === o) both.push(x); if (t[beforeSide(x)] === o) both.push(beforeSide(x)); }
        for (const x of both) lit |= line[x];
        for (const x of both) line[x] = lit;
      }
      for (let i = first[u]; i < first[u + 1]; i++) { done[t[nextSide(at[i])]] = 1; done[t[beforeSide(at[i])]] = 1; }
      done[u] = done[v] = 1;
      give(u, v);
      for (let i = first[u]; i < first[u + 1]; i++) t[at[i]] = v;
      gone++;
    }
    let k = 0;
    for (let f = 0; f < n; f++) {
      const a = t[f * 3], b = t[f * 3 + 1], c = t[f * 3 + 2];
      if (a === b || b === c || c === a) continue;
      if (k !== f) { t[k * 3] = a; t[k * 3 + 1] = b; t[k * 3 + 2] = c; for (let i = 0; i < 3; i++) line[k * 3 + i] = line[f * 3 + i]; flat[k] = flat[f]; }
      k++;
    }
    n = k;
    if (gone < corners * 2e-4 && gone * 200 < n) break;
  }
  return { sides: t.slice(0, n * 3), flat: flat.slice(0, n) };
}

/**
 * How far apart the two are at most, or null if that's more than `most`. Every triangle there was is within it as a whole:
 * how far a point is from one triangle is largest at a corner, so three corners near the same one say it of all between
 * them, and one across several is taken apart until that's so. The other way round points close to each other are looked at.
 * What lies in a large flat area is still in its plane, and its outline is looked at with what's beside it.
 */
function check(m: Mesh, from: Before, to: After, most: number): number | null {
  const { p, t } = from, tree = new Tree(p, to.sides), most2 = most * most;
  let worst = 0, looked = 0;
  const room = 40 * t.length / 3 + 4e6;
  const at = (v: number) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
  /** How far a triangle is at most, squared, from two that lie side by side, or null if they don't. */
  const across = (a: number[], b: number[], c: number[], f: number, g: number): number | null => {
    const F = [0, 1, 2].map((k) => to.sides[f * 3 + k]), G = [0, 1, 2].map((k) => to.sides[g * 3 + k]), shared = F.filter((v) => G.includes(v));
    if (shared.length !== 2) return null;
    // Both lie on their own side of the plane that holds their edge, and goes across from the one's far corner to the other's.
    const o = at(shared[0]), e = at(shared[1]).map((x, k) => x - o[k]), l = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
    const to1 = (v: number) => { const d = at(v).map((x, k) => x - o[k]), s = l ? (d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / l : 0, x = d.map((y, k) => y - s * e[k]), m = Math.hypot(...x) || 1; return x.map((y) => y / m); };
    const u = to1(F.find((v) => !shared.includes(v))!), w = to1(G.find((v) => !shared.includes(v))!), n = u.map((x, k) => x - w[k]);
    const list = [a, b, c], side = list.map((x) => (x[0] - o[0]) * n[0] + (x[1] - o[1]) * n[1] + (x[2] - o[2]) * n[2]);
    let far = 0;
    const near = (x: number[], t: number) => { far = Math.max(far, farFrom(p, to.sides, t, x[0], x[1], x[2])); };
    for (let k = 0; k < 3; k++) {
      const x = list[k], y = list[(k + 1) % 3], i = side[k], j = side[(k + 1) % 3];
      near(x, i >= 0 ? f : g);
      if (i * j < 0) { const s = i / (i - j), z = [0, 1, 2].map((m) => x[m] + s * (y[m] - x[m])); near(z, f); near(z, g); }
    }
    return far;
  };
  const one = (a: number[], b: number[], c: number[], guess: number): number => {
    if (++looked > room) return -1;
    const mid = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3), d = tree.near(mid[0], mid[1], mid[2], guess), hit = tree.hit;
    if (d > most2) return -1;
    const all = (f: number) => Math.max(farFrom(p, to.sides, f, a[0], a[1], a[2]), farFrom(p, to.sides, f, b[0], b[1], b[2]), farFrom(p, to.sides, f, c[0], c[1], c[2]));
    const far = all(hit);
    if (far <= most2) { worst = Math.max(worst, Math.sqrt(far)); return hit; }
    const r = Math.max(...[a, b, c].map((q) => Math.hypot(q[0] - mid[0], q[1] - mid[1], q[2] - mid[2]))), reach = Math.sqrt(d) + r;
    if (reach <= most) { worst = Math.max(worst, reach); return hit; }
    if (r < most * 0.02) return -1;
    // Across the edge between two of them it's cut there, and each part is near its own.
    const ends = [a, b, c].map((q) => farFrom(p, to.sides, hit, q[0], q[1], q[2])), q = [a, b, c][ends.indexOf(Math.max(...ends))];
    tree.near(q[0], q[1], q[2], hit);
    const cut = across(a, b, c, hit, tree.hit);
    if (cut !== null && cut <= most2) { worst = Math.max(worst, Math.sqrt(cut)); return hit; }
    const h = (x: number[], y: number[]) => [(x[0] + y[0]) / 2, (x[1] + y[1]) / 2, (x[2] + y[2]) / 2], x = h(a, b), y = h(b, c), z = h(c, a);
    return one(a, x, z, hit) < 0 || one(x, b, y, hit) < 0 || one(z, y, c, hit) < 0 || one(x, y, z, hit) < 0 ? -1 : hit;
  };
  let hit = -1;
  for (let f = 0; f < t.length / 3; f++) {
    if (from.flat[f]) continue;
    hit = one(at(t[f * 3]), at(t[f * 3 + 1]), at(t[f * 3 + 2]), hit);
    if (hit < 0) return null;
  }
  // Points about as close as the corners there were.
  const was = new Tree(m.p, m.t), { area } = planes(p, t), { area: areas } = planes(p, to.sides);
  let round = 0, count = 0;
  for (let f = 0; f < area.length; f++) if (!from.flat[f]) { round += area[f]; count++; }
  for (let f = 0; f < areas.length; f++) {
    if (to.flat[f]) continue;
    const [a, b, c] = [0, 1, 2].map((k) => at(to.sides[f * 3 + k])), n = Math.min(60, Math.max(2, Math.ceil(Math.sqrt((3 * areas[f] * count) / (round || 1)))));
    for (let i = 0; i <= n; i++) for (let j = 0; i + j <= n; j++) {
      const q = [0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * i + (c[k] - a[k]) * j) / n), d = was.near(q[0], q[1], q[2], was.hit);
      if (d > most2) return null;
      worst = Math.max(worst, Math.sqrt(d));
    }
  }
  return worst;
}
