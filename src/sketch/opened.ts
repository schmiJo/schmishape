/**
 * Outlines that a change elsewhere has opened: a size or a part's edge moved, and curves that closed an area close none any
 * more. What's made from the sketch then goes without that area, and the kernel only notes which curves are left over.
 */

const NOTE = /^f(\d+) \(.*\): the curves of entities ([\d, ]+), or parts of them, close no outline/s;
/** The curves the kernel notes as left over, at least in part, by sketch. */
export function leftOver(notes: string[]): Map<number, Set<number>> {
  return new Map(notes.flatMap((n) => { const m = NOTE.exec(n); return m ? [[Number(m[1]), new Set(m[2].split(',').map(Number))] as const] : []; }));
}

/** The features made from a sketch's areas, by name. */
export function madeFromSketch(features: any[], id: number): string[] {
  const has = (x: any) => (typeof x === 'number' ? x : x?.sketch) === id;
  return features.filter((f) => !f.suppressed && [f.sketch, ...(Array.isArray(f.sections) ? f.sections : []), ...(Array.isArray(f.regions) ? f.regions : [])].some(has)).map((f) => f.name);
}

/** The curves round some areas of a sketch, by the areas' `round`. */
export const roundThem = (areas: { round?: string }[]) => new Set(areas.flatMap((r) => (r.round ?? '').split(' ').flatMap((w) => { const m = /^\.(\d+)[+-]$/.exec(w); return m ? [Number(m[1])] : []; })));

/** Of the curves left over in a sketch, those that are round no area at all. One that only sticks out past a corner still closes its area. */
export const outside = (left: Set<number> | undefined, round: Set<number>) => new Set([...(left ?? [])].filter((e) => !round.has(e)));
/** The curves that have stopped closing an area. */
export const opened = (before: Set<number> | undefined, now: Set<number>) => [...now].filter((e) => !before?.has(e));

const names = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]);
export const openedWords = (made: string[]) => `Its outline isn’t closed any more, so ${names(made)} ${made.length > 1 ? 'go' : 'goes'} without that area.`;
