import type { AssemblyResult } from '../engine/client';
import { add, scale, type V3 } from '../viewport/math';
import type { Placed } from './placed';

// Two parts of the same thickness beside each other have flat faces in one plane, and the rounded edges of both touch it
// just there. The kernel can't tell where such surfaces cross, and says so. A hundredth of a millimetre to the side they
// cross like any others. So it's asked with one of them moved that far to one side and to the other, and what they share
// is between the two answers.

type Some = Pick<Placed, 'docs' | 'parts' | 'uses'>;
/** Which way it goes: along no edge a part is likely to have. */
const ASIDE: V3 = [0.5773, 0.3137, 0.7539];
/** How far, in mm, and how far if that can't be told either. */
const STEPS = [0.01, 0.03];

/** Which parts are in the same place, asked with the pairs that can't be told moved a little aside from each other. */
export async function askShared(ask: (doing: string, placed: Some) => Promise<AssemblyResult>, placed: Some): Promise<AssemblyResult> {
  const r = await ask('interference', placed);
  if (!r.unknown?.length) return r;
  const found = [...r.found!], left: typeof r.unknown = [];
  for (const u of r.unknown) {
    const uses = [placed.uses[u.a], placed.uses[u.b]], parts = uses.map((x) => placed.parts[x.part]), docs = [...new Set(parts.map((p) => p.doc))];
    const pair = { docs: docs.map((d) => placed.docs[d]), parts: parts.map((p) => ({ ...p, doc: docs.indexOf(p.doc) })) };
    /** What they share with the second moved by that much, or null if it can't be told. */
    const shared = async (by: number) => {
      try {
        const n = await ask('interference', { ...pair, uses: uses.map((x, part) => ({ ...x, part, at: part ? { ...x.at, origin: add(x.at.origin, scale(ASIDE, by)) } : x.at })) });
        return n.unknown!.length ? null : n.found![0]?.volume ?? 0;
      } catch {
        return null;
      }
    };
    let told = false;
    for (const by of STEPS) {
      const one = await shared(by), other = one === null ? null : await shared(-by);
      if (one === null || other === null) continue;
      told = true;
      // Clear of each other on one side, they only touch where they are.
      if (one && other) found.push({ a: u.a, b: u.b, volume: (one + other) / 2, off_by: Math.abs(one - other) });
      break;
    }
    if (!told) left.push(u);
  }
  return { ...r, found, unknown: left };
}
