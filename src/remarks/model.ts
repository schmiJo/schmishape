/**
 * Notes on the model: a few words on faces, edges, a part or a feature, such as “make this thicker”, for whoever works on
 * it next, a person or an agent. They're kept in the Part Studio's app data as `remarks`, since a feature's `notes` are
 * what the kernel says of it, so undo, versions, merges, files and a duplicated tab have them with the rest. This file is
 * pure, so a test can check it without the app.
 */

/** What a note is on: a face by its key, an edge by its selection, a part by the kernel's name of it, or a feature by its number. */
export type Anchor = { face: string } | { edge: unknown } | { body: string } | { of: number };
export interface Remark {
  id: string;
  text: string;
  on: Anchor[];
  /** What it was on when it was written, in words, for when that's gone. */
  about?: string;
  /** Written by an agent. A person's says nothing. */
  by?: 'agent';
  done?: true;
  /** What was done about it, or a question back. */
  answer?: string;
}
/**
 * How what it's on stands: there, some of it gone, away for now as its feature is turned off, rolled back or can't be
 * built, or gone from the model.
 */
export interface Found { state: 'there' | 'partly' | 'away' | 'gone'; why?: string; faces: number[]; edges: number[]; parts: number[]; features: number[] }

export const LONGEST = 2000, MOST = 50;

/** The notes in a Part Studio's data. What isn't one is left out. */
export function remarksIn(d: any): Remark[] {
  const list = d?.app?.remarks;
  return Array.isArray(list) ? list.filter((r) => r && typeof r.id === 'string' && typeof r.text === 'string' && Array.isArray(r.on)) : [];
}

/** An id that a branch wouldn't also give to a note of its own, so that both are there once they're merged. */
export function newId(taken: Iterable<string>, random = Math.random): string {
  const used = new Set(taken);
  for (;;) {
    const id = `n${Math.floor(random() * 36 ** 5).toString(36).padStart(5, '0')}`;
    if (!used.has(id)) return id;
  }
}

/** The features something is named after, the first being the one that made it. */
export function madeFrom(a: Anchor): number[] {
  if ('of' in a) return [a.of];
  const names = 'face' in a ? a.face : 'body' in a ? a.body : JSON.stringify(a.edge);
  return [...new Set([...names.matchAll(/(?<![\p{L}\p{N}_])f(\d+)(?![\p{L}\p{N}_])/gu)].map((m) => Number(m[1])))];
}

/** Why something isn't there, from the features it's named after: gone with one of them, or only away. `states` has how each came out. */
export function whyGone(a: Anchor, features: { id: number; name: string; suppressed?: boolean }[], states: ReadonlyMap<number, string>): { state: 'away' | 'gone'; why: string } {
  const thing = 'face' in a ? 'face' : 'edge' in a ? 'edge' : 'body' in a ? 'part' : 'feature', from = madeFrom(a);
  if (from.some((id) => !features.some((f) => f.id === id))) return { state: 'gone', why: `${'of' in a ? 'The feature was deleted' : `The ${thing} went with a feature that was deleted`}.` };
  for (const id of from) {
    const f = features.find((x) => x.id === id)!, s = states.get(id);
    if (f.suppressed || s === 'suppressed') return { state: 'away', why: `${f.name} is turned off.` };
    if (s === 'failed' || s === 'blocked') return { state: 'away', why: `${f.name} isn’t built.` };
    if (s === undefined) return { state: 'away', why: `${f.name} is rolled back.` };
  }
  return { state: 'gone', why: `The ${thing} isn’t in the model any more.` };
}

/** What's found of each thing, put together. */
export function together(list: (Partial<Omit<Found, 'state' | 'why'>> | { state: 'away' | 'gone'; why: string })[]): Found {
  const out: Found = { state: 'there', faces: [], edges: [], parts: [], features: [] };
  let there = 0;
  const lost: { state: 'away' | 'gone'; why: string }[] = [];
  for (const x of list) {
    if ('state' in x) { lost.push(x); continue; }
    there++;
    for (const k of ['faces', 'edges', 'parts', 'features'] as const) out[k].push(...(x[k] ?? []));
  }
  if (!lost.length) return out;
  const worst = lost.find((l) => l.state === 'gone') ?? lost[0];
  if (!there) return { ...out, state: lost.every((l) => l.state === 'gone') ? 'gone' : 'away', why: worst.why };
  return { ...out, state: 'partly', why: `${lost.length} of ${list.length} ${lost.length === 1 ? 'isn’t' : 'aren’t'} there. ${worst.why}` };
}
