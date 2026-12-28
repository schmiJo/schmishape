/**
 * From an STL file to what the kernel takes: each closed piece as a solid with flat faces, and what has gaps as a surface.
 * It's plain arithmetic that knows nothing of the page, runs in a worker, and is tested alone by scripts/test-stl-solids.mjs.
 */
import { flatFaces, type Face } from './flat';
import { NotUsable, readStl } from './read';
import { stepOf, type Solid } from './step';
import { meshOf, within, type Mesh } from './topology';

/** The units a file can be meant in, as it doesn't say, in millimeters. */
export const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4 } as const;
export type Unit = keyof typeof UNITS;

/** With more flat faces than this, building and drawing take the kernel minutes, and every change after it seconds. */
export const MOST_FACES = 100_000;
/** More pieces than this are bits a scanner left, and no list of parts. */
export const MOST_PIECES = 500;

export interface Look { triangles: number; /** From end to end in the file's own numbers. */ size: [number, number, number]; name: string }
export interface Made {
  /** The solids, and what's only a surface. Either can be missing. */
  solids: string | null;
  surfaces: string | null;
  count: { solids: number; surfaces: number; faces: number; triangles: number; /** Bits left out: triangles with no area, twice there or with no usable numbers. */ dropped: number; /** Sides of triangles with nothing beside them. */ rims: number; /** Triangles added to close small gaps. */ filled: number };
  /** How far corners were moved at most to lie in their planes, in mm. */
  moved: number;
}

export function look(bytes: Uint8Array): Look & { at: Float64Array; wrong: number } {
  const { at, name, wrong } = readStl(bytes), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < at.length; i++) { const k = i % 3; if (at[i] < lo[k]) lo[k] = at[i]; if (at[i] > hi[k]) hi[k] = at[i]; }
  return { at, wrong, name, triangles: at.length / 9, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
}

/** The smallest piece round each closed one, for finding out which are hollows. */
function insides(m: Mesh, closed: number[]) {
  const first = new Map<number, number>();
  for (let f = 0; f < m.piece.length; f++) if (!first.has(m.piece[f])) first.set(m.piece[f], f);
  const round = (a: number, b: number) => { const x = m.pieces[a].box, y = m.pieces[b].box; return [0, 1, 2].every((k) => x[k] <= y[k] && x[k + 3] >= y[k + 3]) && Math.abs(m.pieces[a].volume) > Math.abs(m.pieces[b].volume); };
  return new Map(closed.map((b) => {
    const h = first.get(b)! * 3, q = [0, 1, 2].map((k) => m.p[3 * m.t[h] + k]), around = closed.filter((a) => a !== b && round(a, b) && within(m, a, q));
    return [b, around];
  }));
}

export function prepare(at: Float64Array, scale: number, name: string, wrong = 0): Made {
  const scaled = scale === 1 ? at : at.map((x) => x * scale), m = meshOf(scaled);
  if (!m.t.length) throw new NotUsable('Its triangles have no area.');
  if (m.size < 1e-3) throw new NotUsable('It’s smaller than a thousandth of a millimeter. Perhaps it’s meant in another unit.');
  if (m.size > 1e6) throw new NotUsable('It’s larger than a kilometer. Perhaps it’s meant in another unit.');
  // A piece with no room inside is nothing to build a solid from.
  const least = m.size ** 3 * 1e-15, thin = (i: number) => !m.pieces[i].rims && Math.abs(m.pieces[i].volume) <= least;
  const all = m.pieces.map((_, i) => i).filter((i) => !thin(i)), closed = all.filter((i) => !m.pieces[i].rims), open = all.filter((i) => m.pieces[i].rims);
  if (!all.length) throw new NotUsable('There’s no room inside it, so it can’t be a part.');
  if (all.length > MOST_PIECES) throw new NotUsable(`It’s in ${all.length.toLocaleString('en')} separate pieces, and up to ${MOST_PIECES} can be opened. A mesh repair tool can take away the loose bits.`);
  const { v, faces, moved } = flatFaces(m, thin);
  if (faces.length > MOST_FACES) throw new NotUsable(`It has ${faces.length.toLocaleString('en')} faces that lie in different planes, and up to ${MOST_FACES.toLocaleString('en')} can be worked with. Export it more coarsely, or reduce its triangles in a mesh tool first.`);
  const of: Face[][] = m.pieces.map(() => []);
  for (const f of faces) of[f.piece].push(f);
  const facing = (i: number, out: boolean) => (m.pieces[i].volume > 0 === out ? of[i] : of[i].map((f): Face => ({ ...f, n: [-f.n[0], -f.n[1], -f.n[2]], loops: f.loops.map((l) => [l[0], ...l.slice(1).reverse()]) })));

  // One facing inward within another is a hollow in it. One facing outward there is a part of its own.
  const inside = insides(m, closed), hollow = new Map<number, number[]>();
  for (const [i, around] of inside) if (m.pieces[i].volume < 0 && around.length % 2) {
    const by = around.sort((a, b) => Math.abs(m.pieces[a].volume) - Math.abs(m.pieces[b].volume))[0];
    hollow.set(by, [...(hollow.get(by) ?? []), i]);
  }
  const hollows = new Set([...hollow.values()].flat()), bodies = closed.filter((i) => !hollows.has(i));
  const solids: Solid[] = bodies.map((i) => ({ name, open: false, shells: [facing(i, true), ...(hollow.get(i) ?? []).map((x) => facing(x, false))] }));
  const surfaces: Solid[] = open.map((i) => ({ name, open: true, shells: [of[i]] }));
  return {
    solids: solids.length ? stepOf(v, solids) : null,
    surfaces: surfaces.length ? stepOf(v, surfaces) : null,
    count: { solids: solids.length, surfaces: surfaces.length, faces: faces.length, triangles: m.t.length / 3 - m.filled, dropped: wrong + m.dropped.flat + m.dropped.double, rims: open.reduce((n, i) => n + m.pieces[i].rims, 0), filled: m.filled },
    moved,
  };
}
