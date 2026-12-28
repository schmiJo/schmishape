/**
 * From an STL file to what the kernel takes: each closed piece as a solid with flat faces, and what has gaps as a surface.
 * It's plain arithmetic that knows nothing of the page, runs in a worker, and is tested alone by scripts/test-stl-solids.mjs.
 */
import { flatFaces, roundingOf, type Face, type Faces } from './flat';
import { NotUsable, readStl } from './read';
import { simpler } from './simpler';
import { stepOf, type Solid } from './step';
import { crossings, insideOf } from './crossing';
import { meshOf, type Mesh } from './topology';
import { Tree } from './tree';

/** The units a file can be meant in, as it doesn't say, in millimeters. */
export const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4 } as const;
export type Unit = keyof typeof UNITS;

/** With more flat faces than this, building and drawing take the kernel minutes, and every change after it seconds. */
export const MOST_FACES = 100_000;
/** From so many on it asks whether to make it simpler: each change takes the kernel seconds from about there. */
export const MANY_FACES = 20_000;
/** More pieces than this are bits a scanner left, and no list of parts. */
export const MOST_PIECES = 500;

export interface Look { triangles: number; /** From end to end in the file's own numbers. */ size: [number, number, number]; name: string }
export interface Made {
  /** The solids, and what's only a surface. Either can be missing. */
  solids: string | null;
  surfaces: string | null;
  count: { solids: number; surfaces: number; faces: number; triangles: number; /** Bits left out: triangles with no area, twice there or with no usable numbers. */ dropped: number; /** Pieces left out, having no room inside. */ thin: number; /** Corners made part of the side they lay on. */ splits: number; /** Solids that take up room another has too. */ overlapping: number; /** Surfaces that are closed, but run through themselves or another. */ crossing: number; /** Sides of triangles with nothing beside them. */ rims: number; /** Triangles added to close small gaps. */ filled: number };
  /** How far corners were moved at most to lie in their planes, in mm. */
  moved: number;
  /** How far it's off the file at most in mm, if it was made simpler. */
  off?: number;
}
/** A mesh put together, before it's written for the kernel. */
export interface Put { m: Mesh; flat: Faces; thin: (piece: number) => boolean; count: Made['count']; solids: Solid[]; surfaces: Solid[]; /** How far it's off the file at most, if it was made simpler. */ off?: number }

export function look(bytes: Uint8Array): Look & { at: Float64Array; wrong: number } {
  const { at, name, wrong } = readStl(bytes), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < at.length; i++) { const k = i % 3; if (at[i] < lo[k]) lo[k] = at[i]; if (at[i] > hi[k]) hi[k] = at[i]; }
  return { at, wrong, name, triangles: at.length / 9, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
}

/** The closed pieces round each closed one, for finding out which are hollows. */
function insides(m: Mesh, tree: Tree, closed: number[]) {
  const first = new Map<number, number>(), are = new Set(closed);
  for (let f = 0; f < m.piece.length; f++) if (!first.has(m.piece[f])) first.set(m.piece[f], f);
  const round = (a: number, b: number) => { const x = m.pieces[a].box, y = m.pieces[b].box; return [0, 1, 2].every((k) => x[k] <= y[k] && x[k + 3] >= y[k + 3]) && Math.abs(m.pieces[a].volume) > Math.abs(m.pieces[b].volume); };
  return new Map(closed.map((b) => {
    const h = first.get(b)! * 3, q = [0, 1, 2].map((k) => m.p[3 * m.t[h] + k]);
    return [b, [...insideOf(m, tree, q)].filter((a) => a !== b && are.has(a) && round(a, b))];
  }));
}

/** Pairs of parts that take up the same room, though their sides may only lie in line and not go through each other. */
function overlaps(m: Mesh, tree: Tree, bodies: number[], hollow: Map<number, number[]>, least: number): Set<number> {
  const out = new Set<number>(), at = new Map(bodies.map((b, i) => [b, i])), tries = new Map<number, [number, number][]>();
  const meet = (a: number, b: number) => { const x = m.pieces[a].box, y = m.pieces[b].box; return [0, 1, 2].every((k) => x[k] < y[k + 3] - least && y[k] < x[k + 3] - least); };
  const near = new Set(bodies.filter((a) => bodies.some((b) => a !== b && meet(a, b))));
  if (!near.size) return out;
  // The middles of its largest triangles, moved in a little, are inside of a part. If they're inside of another too, both are there.
  for (let f = 0; f < m.piece.length; f++) {
    const i = m.piece[f];
    if (!near.has(i)) continue;
    const [a, b, c] = [0, 1, 2].map((k) => m.t[f * 3 + k] * 3), u = [0, 1, 2].map((k) => m.p[b + k] - m.p[a + k]), v = [0, 1, 2].map((k) => m.p[c + k] - m.p[a + k]);
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]), list = tries.get(i) ?? [];
    if (list.length < 24) list.push([area, f]);
    else { let low = 0; for (let k = 1; k < list.length; k++) if (list[k][0] < list[low][0]) low = k; if (area > list[low][0]) list[low] = [area, f]; }
    tries.set(i, list);
  }
  for (const [i, list] of tries) for (const [area, f] of list) {
    if (!area) continue;
    const [a, b, c] = [0, 1, 2].map((k) => m.t[f * 3 + k] * 3), u = [0, 1, 2].map((k) => m.p[b + k] - m.p[a + k]), v = [0, 1, 2].map((k) => m.p[c + k] - m.p[a + k]);
    const out1 = m.pieces[i].volume > 0 ? 1 : -1, n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]].map((x) => (x / area) * out1);
    const q = [0, 1, 2].map((k) => (m.p[a + k] + m.p[b + k] + m.p[c + k]) / 3 - n[k] * least), inside = insideOf(m, tree, q);
    // Where it's thinner than that it isn't inside of itself.
    if (!inside.has(i)) continue;
    for (const j of inside) if (j !== i && at.has(j) && !(hollow.get(j) ?? []).some((h) => inside.has(h))) { out.add(i); out.add(j); }
  }
  return out;
}

/** Puts a file's triangles together. */
export function put(at: Float64Array, scale: number, wrong = 0): Put {
  const scaled = scale === 1 ? at : at.map((x) => x * scale), m = meshOf(scaled);
  if (!m.t.length) throw new NotUsable('Its triangles have no area.');
  if (m.size < 1e-3) throw new NotUsable('It’s smaller than a thousandth of a millimeter. Perhaps it’s meant in another unit.');
  if (m.size > 1e6) throw new NotUsable('It’s larger than a kilometer. Perhaps it’s meant in another unit.');
  // A piece with no room inside is nothing to build a solid from.
  const least = m.size ** 3 * 1e-15, thin = (i: number) => m.gone.has(i) || (!m.pieces[i].rims && Math.abs(m.pieces[i].volume) <= least);
  const all = m.pieces.map((_, i) => i).filter((i) => !thin(i));
  if (!all.length) throw new NotUsable('There’s no room inside it, so it can’t be a part.');
  if (all.length > MOST_PIECES) throw new NotUsable(`It’s in ${all.length.toLocaleString('en')} separate pieces, and up to ${MOST_PIECES} can be opened. A mesh repair tool can take away the loose bits.`);
  const flat = flatFaces(m, thin), { faces } = flat;
  // One that runs through itself has no inside, and neither has a hollow that breaks out of what it's in.
  const tree = new Tree(m.p, m.t), deep = 8 * roundingOf(m), { own, pairs } = crossings(m, tree, deep), inward = (i: number) => m.pieces[i].volume < 0;
  const crossing = new Set(own);
  for (const [a, b] of pairs) if (!m.pieces[a].rims && !m.pieces[b].rims && inward(a) !== inward(b) && !thin(a) && !thin(b)) crossing.add(a).add(b);
  const whole = (i: number) => !m.pieces[i].rims && !crossing.has(i), closed = all.filter(whole), open = all.filter((i) => !whole(i));
  const of: Face[][] = m.pieces.map(() => []);
  for (const f of faces) of[f.piece].push(f);
  const facing = (i: number, out: boolean) => (m.pieces[i].volume > 0 === out ? of[i] : of[i].map((f): Face => ({ ...f, n: [-f.n[0], -f.n[1], -f.n[2]], loops: f.loops.map((l) => [l[0], ...l.slice(1).reverse()]) })));

  // One facing inward within another is a hollow in it. One facing outward there is a part of its own.
  const inside = insides(m, tree, closed), hollow = new Map<number, number[]>();
  for (const [i, around] of inside) if (m.pieces[i].volume < 0 && around.length % 2) {
    const by = around.sort((a, b) => Math.abs(m.pieces[a].volume) - Math.abs(m.pieces[b].volume))[0];
    hollow.set(by, [...(hollow.get(by) ?? []), i]);
  }
  const hollows = new Set([...hollow.values()].flat()), bodies = closed.filter((i) => !hollows.has(i));
  const over = overlaps(m, tree, bodies, hollow, deep);
  for (const [a, b] of pairs) if (bodies.includes(a) && bodies.includes(b)) over.add(a).add(b);
  const solids: Solid[] = bodies.map((i) => ({ name: '', open: false, shells: [facing(i, true), ...(hollow.get(i) ?? []).map((x) => facing(x, false))] }));
  const surfaces: Solid[] = open.map((i) => ({ name: '', open: true, shells: [of[i]] }));
  const count = { solids: solids.length, surfaces: surfaces.length, faces: faces.length, triangles: m.t.length / 3 - m.filled, dropped: wrong + m.dropped.flat + m.dropped.double, rims: open.reduce((n, i) => n + m.pieces[i].rims, 0), filled: m.filled, splits: m.splits, thin: m.pieces.filter((_, i) => thin(i) && !m.gone.has(i)).length, overlapping: over.size, crossing: open.filter((i) => !m.pieces[i].rims).length };
  return { m, flat, thin, count, solids, surfaces };
}

/** How far off it may be made to get simpler: three round lengths that suit its size, in mm. */
export function choices(size: number): number[] {
  const round = (x: number) => { const p = 10 ** Math.floor(Math.log10(x)); return Number(([1, 2, 5, 10].find((k) => k * p >= x * 0.999)! * p).toPrecision(1)); };
  return [...new Set([1e4, 3e3, 1e3].map((n) => round(size / n)))];
}

/** The same with fewer triangles, nowhere farther off than `most`. Null if that can't be done so that it's as sound as before. */
export function putSimpler(from: Put, most: number): Put | null {
  // Its corners may be moved a little once more to lie in their planes.
  const room = most - from.flat.moved - 6 * roundingOf(from.m), made = room > 0 ? simpler(from.m, room, from.thin) : null;
  if (!made) return null;
  const to = put(made.at, 1), was = from.count, off = made.off + to.flat.moved;
  const same = to.count.solids === was.solids && to.count.surfaces === was.surfaces && to.count.crossing === was.crossing && to.count.rims === was.rims && to.count.overlapping === was.overlapping;
  if (!same || off > most) return null;
  return { ...to, count: { ...was, faces: to.count.faces }, off };
}

/** Written as what the kernel reads. */
export function written({ flat, solids, surfaces, count, off }: Put, name: string): Made {
  if (count.faces > MOST_FACES) throw new NotUsable(`It has ${count.faces.toLocaleString('en')} faces that lie in different planes, and up to ${MOST_FACES.toLocaleString('en')} can be worked with.`);
  const text = (list: Solid[]) => (list.length ? stepOf(flat.v, list.map((s) => ({ ...s, name }))) : null);
  return { solids: text(solids), surfaces: text(surfaces), count, moved: flat.moved, ...(off === undefined ? {} : { off }) };
}

export const prepare = (at: Float64Array, scale: number, name: string, wrong = 0): Made => written(put(at, scale, wrong), name);
