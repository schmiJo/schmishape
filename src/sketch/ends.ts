import { closestOnEntity, dist2, drawn, polyline, type Ent, type V2 } from './geometry';
import { inside } from './rims';

/** An end of a line or arc that meets nothing, so no area closes there. */
export interface LooseEnd { ref: string; p: V2 }

const MEET = 1e-6;
const lined = (entities: Ent[]) => entities.map(drawn).filter((e) => !e.construction && e.type !== 'point' && e.type !== 'none');
const endsOf = (e: Ent): V2[] => {
  if (e.type === 'circle') return [];
  const pts = polyline(e);
  return pts.length > 1 && dist2(pts[0], pts[pts.length - 1]) > MEET ? [pts[0], pts[pts.length - 1]] : [];
};

/** A sketch's loose ends. Construction lines close nothing, so they don't count. */
export function looseEnds(entities: Ent[]): LooseEnd[] {
  const all = lined(entities);
  return all.flatMap((e) => endsOf(e).flatMap((p, i) => {
    const met = all.some((o) => {
      if (o.id === e.id) return false;
      const c = closestOnEntity(o, p);
      return !!c && dist2(c, p) < MEET;
    });
    return met ? [] : [{ ref: `${e.id}.${i ? 'end' : 'start'}`, p }];
  }));
}

/** An outline that only just isn't closed: what it goes round, and its gaps, each as wide as it is and where. */
export interface NearlyClosed { loop: V2[]; gaps: { size: number; at: V2 }[] }

/** The outlines that all but close, whose gaps together are at most a tenth of what's drawn of them. */
export function nearlyClosed(entities: Ent[]): NearlyClosed[] {
  const loose = looseEnds(entities).map((x) => x.p);
  if (loose.length < 2) return [];
  const isLoose = (p: V2) => loose.some((q) => dist2(p, q) < MEET);
  const pieces = lined(entities).filter((e) => endsOf(e).length).map((e) => polyline(e));
  const left = new Set(pieces), out: NearlyClosed[] = [];
  for (const first of pieces) {
    if (!left.has(first) || !(isLoose(first[0]) || isLoose(first[first.length - 1]))) continue;
    left.delete(first);
    // From its loose end inwards, then always on to whatever begins nearest, until the way back is the shortest.
    const loop = isLoose(first[0]) ? [...first] : [...first].reverse();
    const gaps: NearlyClosed['gaps'] = [];
    for (;;) {
      const here = loop[loop.length - 1];
      let next: { pts: V2[]; from: V2[]; d: number } | null = null;
      for (const pts of left) for (const way of [pts, [...pts].reverse()]) {
        const d = dist2(here, way[0]);
        if (!next || d < next.d) next = { pts: way, from: pts, d };
      }
      const back = dist2(here, loop[0]);
      if (!next || (back <= next.d && loop.length > 2)) {
        if (back > MEET) gaps.push({ size: back, at: here });
        break;
      }
      if (next.d > MEET) gaps.push({ size: next.d, at: here });
      left.delete(next.from);
      loop.push(...next.pts);
    }
    const drawnLength = loop.reduce((sum, p, i) => sum + (i ? dist2(loop[i - 1], p) : 0), 0);
    if (loop.length > 2 && gaps.length && gaps.reduce((a, g) => a + g.size, 0) <= drawnLength * 0.1) out.push({ loop, gaps });
  }
  return out;
}

/** The nearly closed outline around a point. */
export const openAround = (entities: Ent[], p: V2) => nearlyClosed(entities).find((o) => inside(o.loop, p)) ?? null;

/** The curves a path through a sketch can go along. */
export const pathCurves = (entities: Ent[]) => lined(entities).map((e) => e.id);
/** The curves that go on from one, end to end, both ways: as far as there's just one way to go. */
export function chainThrough(entities: Ent[], id: number): number[] {
  const all = lined(entities).map((e) => ({ id: e.id, ends: endsOf(e) }));
  const chain = [id];
  for (let i = 0; i < chain.length; i++) {
    for (const p of all.find((e) => e.id === chain[i])?.ends ?? []) {
      const on = all.filter((e) => e.id !== chain[i] && e.ends.some((q) => dist2(p, q) < MEET));
      if (on.length === 1 && !chain.includes(on[0].id)) chain.push(on[0].id);
    }
  }
  return chain;
}
