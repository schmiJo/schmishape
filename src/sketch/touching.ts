import { dist2, drawn, type Con, type Ent, type SketchData, type V2 } from './geometry';
import { pointIn } from './session';

const REFS = ['a', 'b'] as const;
/** Two places a curve is cut or held at are one from here down. Where curves only touch, the solver can leave them so far apart. */
const ONE_SPOT = 1e-4;
const byId = (d: SketchData) => (id: number): Ent | undefined => { const e = d.entities.find((x) => x.id === id); return e && drawn(e); };

/**
 * A curve is cut at `p` and now ends there, as `end`. Every point that was held on it there is held on that end from now
 * on, as it's the only place on the curve it was. True when what the cut is on, `by`, is held there by that already.
 */
export function joinAtCut(d: SketchData, curve: string, end: string, p: V2, by: string): boolean {
  const joined: string[] = [];
  for (const c of d.constraints) {
    if (c.type !== 'coincident') continue;
    for (const k of REFS) {
      const other = c[k === 'a' ? 'b' : 'a'];
      if (c[k] !== curve || typeof other !== 'string' || other.split('.')[0] === curve) continue;
      const at = pointIn(byId(d), other);
      if (!at || dist2(at, p) > ONE_SPOT) continue;
      c[k] = end;
      joined.push(other);
    }
  }
  return joined.some((j) => j.split('.')[0] === by || d.constraints.some((c) => c.type === 'coincident' && ((c.a === j && String(c.b).split('.')[0] === by) || (c.b === j && String(c.a).split('.')[0] === by))));
}

/**
 * Two curves that touch, each with an end held on the other: both ends are where they touch, so they're one point. Said
 * the long way, the solver finds that only to about 0.0001 mm, as next to the place the curves barely part, and the
 * outline stays open there. So it's said as what it is. True if anything was.
 */
export function joinTouching(d: SketchData): boolean {
  const met = d.constraints.filter((c) => c.type === 'coincident'), entity = byId(d), done = new Set<Con>();
  const has = (a: string, b: string) => met.find((c) => !done.has(c) && ((c.a === a && c.b === b) || (c.a === b && c.b === a)));
  for (const t of d.constraints) {
    if (t.type !== 'tangent' || !/^\d+$/.test(`${t.a}`) || !/^\d+$/.test(`${t.b}`)) continue;
    const [a, b] = [`${t.a}`, `${t.b}`];
    if ([a, b].some((k) => !['line', 'arc', 'elliptical_arc'].includes(entity(Number(k))?.type ?? ''))) continue;
    for (const p of ['start', 'end']) for (const q of ['start', 'end']) {
      const mine = has(`${a}.${p}`, b), theirs = has(`${b}.${q}`, a);
      if (!mine || !theirs) continue;
      const at = pointIn(entity, `${a}.${p}`), to = pointIn(entity, `${b}.${q}`);
      if (!at || !to || dist2(at, to) > 1e-2) continue;
      const known = !!has(`${a}.${p}`, `${b}.${q}`);
      done.add(theirs);
      if (known) done.add(mine);
      else Object.assign(mine, { a: `${a}.${p}`, b: `${b}.${q}` });
    }
  }
  if (!done.size) return false;
  d.constraints = d.constraints.filter((c) => !done.has(c));
  return true;
}
