import type { AssemblyData, MateData, RelationData } from './model';
import type { Limits, MateType, SolverRelation } from './solver';

/**
 * Relations: two joints that move together, as Onshape's do. What they relate is what the mates themselves measure, the
 * first connector from the second, and nothing else. So for gears whose axes ride on a carrier, the turns that count are
 * those from the carrier: a sun gear is mated to the carrier too, and it's that mate the planets are geared to.
 */
export type RelationType = RelationData['type'];
export const RELATION_TYPES: RelationType[] = ['gear', 'rack', 'screw', 'linear'];
export const RELATION_NAMES: Record<RelationType, string> = { gear: 'Gear', rack: 'Rack and pinion', screw: 'Screw', linear: 'Linear' };
/** What each type takes of its first mate and its second. A screw's are the two of one mate. */
export const RELATION_ENDS: Record<RelationType, [keyof Limits, keyof Limits]> = { gear: ['turn', 'turn'], rack: ['turn', 'travel'], screw: ['turn', 'travel'], linear: ['travel', 'travel'] };

const MOVES: Record<keyof Limits, MateType[]> = { turn: ['revolute', 'cylindrical'], travel: ['slider', 'cylindrical'] };
/** Whether a mate can be a relation's first or second. */
export const canRelate = (type: RelationType, end: 0 | 1, mate: MateType) => (type === 'screw' ? mate === 'cylindrical' : MOVES[RELATION_ENDS[type][end]].includes(mate));

/** How much the second joint moves for one of the first, in degrees and mm, less than zero the other way. */
export function relationRatio(r: Omit<RelationData, 'first' | 'second'>): number {
  const size = r.type === 'gear' ? (r.teeth ? r.teeth[0] / r.teeth[1] : r.ratio ?? 1) : r.type === 'linear' ? r.ratio ?? 1 : (r.radius !== undefined ? 2 * Math.PI * r.radius : r.perTurn ?? 1) / 360;
  return r.reverse ? -size : size;
}

export const toSolverRelation = (r: RelationData): SolverRelation => {
  const [a, b] = RELATION_ENDS[r.type];
  return { id: r.id, name: r.name, first: { mate: r.first, key: a }, second: { mate: r.type === 'screw' ? r.first : r.second, key: b }, ratio: relationRatio(r), phase: r.phase ?? 0 };
};

/** What it does, in a sentence. */
export function relationWords(r: RelationData, mates: MateData[]): string {
  const name = (id: string) => mates.find((m) => m.id === id)?.name ?? 'a mate';
  const figure = (x: number) => String(Number(x.toPrecision(5)));
  const by = Math.abs(relationRatio(r)), way = r.reverse ? ' the other way' : '';
  if (r.type === 'gear') return `For each turn of ${name(r.first)}, ${name(r.second)} makes ${figure(by)}${way}`;
  if (r.type === 'linear') return `For each mm of ${name(r.first)}, ${name(r.second)} goes ${figure(by)} mm${way}`;
  return `For each turn of ${name(r.first)}, ${r.type === 'screw' ? 'it' : name(r.second)} goes ${figure(by * 360)} mm${r.reverse ? ' backwards' : ''}`;
}

/** Why a relation does nothing for now, though nothing's wrong with it: one of its mates is suppressed. */
export function relationRests(data: AssemblyData, r: RelationData): string | null {
  const off = data.mates.find((m) => m.suppressed && (m.id === r.first || m.id === r.second));
  return off && !r.suppressed ? `${off.name} is suppressed, so this does nothing until it’s back.` : null;
}

/** What's wrong with a relation by itself or next to the ones before it, before anything is solved. */
export function relationProblem(data: AssemblyData, r: RelationData): string | null {
  const ends = [r.first, r.type === 'screw' ? r.first : r.second].map((id) => data.mates.find((m) => m.id === id));
  const [a, b] = ends;
  if (!a || !b) return 'One of its mates is gone.';
  const wrong = ends.findIndex((m, i) => !canRelate(r.type, i as 0 | 1, m!.type));
  if (wrong >= 0) return r.type === 'screw' ? `A screw needs a cylindrical mate, and ${a.name} isn’t one.` : `${ends[wrong]!.name} is a ${ends[wrong]!.type} mate, which doesn’t ${RELATION_ENDS[r.type][wrong] === 'turn' ? 'turn about one axis' : 'slide along one'}.`;
  if (r.type !== 'screw' && a === b) return 'It needs two different mates.';
  // Joints that are coupled already, straight or through others, can't be coupled another way: nothing could move.
  const earlier = (data.relations ?? []).slice(0, (data.relations ?? []).findIndex((x) => x.id === r.id)).filter((x) => !x.suppressed && !relationRests(data, x)).map(toSolverRelation);
  const mine = toSolverRelation(r), key = (j: { mate: string; key: string }) => `${j.mate}:${j.key}`;
  const known = new Map([[key(mine.first), { by: 1, through: [] as string[] }]]);
  for (let more = true; more;) {
    more = false;
    for (const x of earlier) {
      const from = known.get(key(x.first)), to = known.get(key(x.second));
      if (from && !to) known.set(key(x.second), { by: from.by * x.ratio, through: [...from.through, x.name] });
      else if (to && !from) known.set(key(x.first), { by: to.by / x.ratio, through: [...to.through, x.name] });
      else continue;
      more = true;
    }
  }
  const already = known.get(key(mine.second));
  if (already && Math.abs(already.by - mine.ratio) > 1e-9 * Math.abs(mine.ratio)) return `${already.through.join(' and ')} already ${already.through.length === 1 ? 'couples' : 'couple'} them, at another ratio or the other way, so nothing could move.`;
  return null;
}
