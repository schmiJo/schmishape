import { chainsOf, goesRound } from '../standard/site';
import { fmtNum } from '../features/words';
import { dot, scale, sub, type V3 } from '../viewport/math';
import { adjacentFaces, type Spot } from './connectors';
import type { PartMesh } from './parts';

// What a mate connector is, in words: which point of which hole, face or edge.

const near = (a: V3, b: V3) => Math.hypot(...sub(a, b)) < 1e-4;

/** The hole that comes out at a connector, square to it, by the diameter of its narrowest bore. A slot's end or a rounding isn't one. */
export function holeAt(part: PartMesh, s: Spot): { d: number; r: number } | null {
  for (const c of chainsOf(part)) {
    if (!c.hollow || Math.abs(dot(c.axis, s.frame.z)) < 1 - 1e-6) continue;
    const off = sub(s.frame.o, c.origin), t = dot(off, c.axis), wide = Math.max(...c.segments.flatMap((x) => x.r));
    // A rounded mouth starts a little before the bore does.
    if (Math.hypot(...sub(off, scale(c.axis, t))) > 1e-4 || t < c.from - wide || t > c.to + wide || !goesRound(part, c)) continue;
    const r = Math.min(...c.segments.filter((x) => x.surface === 'cylinder').map((x) => x.r[0]));
    if (Number.isFinite(r)) return { d: 2 * r, r };
  }
  return null;
}

/** The arcs about a place, on a face or as the edge itself: how large, how far round, and whether what's in them is the part. */
function arcsAt(part: PartMesh, s: Spot) {
  const on = s.kind === 'face' ? part.faces.findIndex((f) => f?.key === s.ref) : -1;
  const all = part.edges.filter((e) => e?.center && e.radius && near(e.center, s.frame.o) && (s.kind === 'edge' ? e.name === s.ref : adjacentFaces(part, e).includes(part.faces[on])));
  return all.map((e) => {
    const wall = adjacentFaces(part, e).find((f) => f.surface !== 'plane'), d = wall && sub(wall.center, e.center!), z = s.frame.z;
    const around = all.filter((x) => Math.abs(x.radius! - e.radius!) < 1e-6).reduce((n, x) => n + x.length, 0);
    return { r: e.radius!, turn: around / (2 * Math.PI * e.radius!), solid: !!wall && dot(wall.normal, sub(d!, scale(z, dot(d!, z)))) > 0 };
  });
}

/** Which point it is, such as "center of the ⌀5.5 hole" or "end of the edge". */
export function pointName(part: PartMesh, s: Spot): string {
  if (/^axis-/.test(s.how)) {
    const hole = holeAt(part, s);
    return `${s.how === 'axis-mid' ? 'middle' : 'end'} of the ${hole ? `⌀${fmtNum(hole.d)} hole` : 'axis'}`;
  }
  if (s.circles || s.how === 'arc-center' || s.how === 'center') {
    const arcs = arcsAt(part, s), hole = s.kind === 'face' || arcs.some((a) => !a.solid && a.turn > 0.97) ? holeAt(part, s) : null;
    if (hole) return `center of the ⌀${fmtNum(hole.d)} hole`;
    const arc = arcs.sort((a, b) => b.turn - a.turn || b.r - a.r)[0];
    return !arc ? 'center' : arc.turn > 0.97 ? `center of the ⌀${fmtNum(2 * arc.r)} circle` : arc.solid && arc.turn > 0.4 ? 'center of the round end' : arc.solid ? 'center of the rounded corner' : 'center of the arc';
  }
  return NAMES[s.how] ?? 'connector';
}
const NAMES: Record<string, string> = { centroid: 'middle of the face', vertex: 'corner', 'edge-mid': 'middle of the edge', mid: 'middle of the edge', end: 'end of the edge' };
