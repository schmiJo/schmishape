/** The document as the browser keeps it: its keys, and what's in them. */
export type Entries = Record<string, string>;
/** Not worth telling: where the app remembers something was, or what's worked out from the rest. */
export const OURS = new Set(['made', 'frame', 'phase', 'loose', 'turned', 'next', 'next_id', 'next_entity', 'next_constraint', 'pose', 'poses', 'ends']);
export const plain = (v: unknown): string => JSON.stringify(v, (k, x) => (OURS.has(k) ? undefined : typeof x === 'number' ? Number(x.toFixed(6)) + 0 : x)) ?? 'null';
export const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

const isSketch = (f: any) => f.type === 'constrained_sketch' || f.type === 'sketch';
/** The same step of the history, and not another one that was given the number of one that's gone. */
export const alike = (a: any, b: any) => a.type === b.type || (isSketch(a) && isSketch(b)) || a.name === b.name || [a.type, b.type].every((t) => /^fillet/.test(t));
