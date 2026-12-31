import { createEffect, createMemo, createRoot, createSignal, on, onCleanup } from 'solid-js';
import { asm, change as changeAssembly } from '../assembly/store';
import { doc, keepFaults } from '../store/doc';
import { activeTabId, tabDocumentText, tabs, type Tab } from '../store/tabs';
import { storage } from '../store/doc';

/**
 * What an import from Onshape couldn't bring over, kept in the document with what it's about, so that it's still said
 * long after the import: in a Part Studio's app data and in an assembly, both as `onshape.faults`.
 */
export interface Fault {
  /** An error is something that's missing. The other is there, and may not be as it is in Onshape. */
  kind: 'error' | 'check';
  name: string;
  what: string[];
  /** The feature here that it's about, if there is one, and whether it was put in turned off. */
  id?: number;
  off?: true;
  /** One that isn't here has its place in the list after this feature, or 0 at the start, and what kind it was. */
  after?: number;
  type?: string;
  /** The part it's about. */
  body?: string;
  /** In an assembly, whether it's a mate or a part. */
  mate?: true;
}

const listIn = (d: any): Fault[] => (Array.isArray(d?.onshape?.faults) ? d.onshape.faults.filter((f: any) => f && typeof f.name === 'string' && Array.isArray(f.what)) : []);
/** Those that still hold: one that was put in turned off is settled once it's turned on, and one of a feature that's gone is too. */
const holding = (list: Fault[], features: any[]) => {
  if (!list.length) return list;
  const by = new Map(features.map((f) => [f.id, f]));
  return list.filter((x) => x.id === undefined || (by.has(x.id) && (!x.off || by.get(x.id).suppressed)));
};
const inStudio = (text: string): Fault[] => {
  if (!text.includes('"faults"')) return [];
  try { const d = JSON.parse(text); return holding(listIn(d.app), d.features ?? []); } catch { return []; }
};
const inAssembly = (text: string): Fault[] => {
  if (!text.includes('"faults"')) return [];
  try { return listIn(JSON.parse(text)); } catch { return []; }
};

/** Those of the open Part Studio, and of the open assembly. */
export const faults = createRoot(() => createMemo(() => holding(listIn(doc.app), doc.features)));
export const assemblyFaults = createRoot(() => createMemo(() => listIn(asm())));
export const errorsOf = (list: Fault[]) => list.filter((f) => f.kind === 'error');
const words = (what: string) => `${what.charAt(0).toUpperCase()}${what.slice(1)}${/[.!?]$/.test(what) ? '' : '.'}`;
/** All that's said of some of them, for a tip. */
export const faultWords = (list: Fault[]) => list.flatMap((f) => f.what.map(words)).join('\n');

const same = (a: Fault, b: Fault) => JSON.stringify(a) === JSON.stringify(b);
/** Takes some off, once they've been looked at. A step to undo. */
export const settle = (gone: Fault[]) => keepFaults((list) => list.filter((f) => !gone.some((g) => same(g, f))));
export const settleInAssembly = (gone: Fault[]) => changeAssembly((data) => {
  const left = listIn(data).filter((f) => !gone.some((g) => same(g, f)));
  if (left.length) data.onshape = { faults: left }; else delete data.onshape;
});

/** How many errors each tab that isn't open has. They're counted when there's time, as every tab's text is read for it. */
const [counts, setCounts] = createSignal<Map<string, number>>(new Map());
const read = new Map<string, { text: string; n: number }>();
const countIn = (t: Tab): number => {
  const text = (t.kind === 'part-studio' ? tabDocumentText(t.id) : t.kind === 'assembly' ? storage.get(`schmishape.assembly.${t.id}`) : null) ?? '';
  const was = read.get(t.id);
  if (was && was.text === text) return was.n;
  const n = errorsOf(t.kind === 'assembly' ? inAssembly(text) : inStudio(text)).length;
  read.set(t.id, { text, n });
  return n;
};
createRoot(() => createEffect(on([tabs, activeTabId], ([list]) => {
  let at = 0, timer = 0;
  const next = new Map<string, number>();
  const step = () => {
    const until = performance.now() + 8;
    while (at < list.length && performance.now() < until) { const t = list[at++], n = countIn(t); if (n) next.set(t.id, n); }
    if (at < list.length) { timer = window.setTimeout(step, 30); return; }
    for (const id of read.keys()) if (!list.some((t) => t.id === id)) read.delete(id);
    setCounts(next);
  };
  timer = window.setTimeout(step, 200);
  onCleanup(() => clearTimeout(timer));
})));
/** How many things of a tab didn't come over. A folder has those of all that's in it. */
export const tabErrors = (t: Tab): number => {
  if (t.kind === 'folder') return tabs().filter((x) => x.parent === t.id).reduce((n, x) => n + tabErrors(x), 0);
  if (t.id !== activeTabId()) return counts().get(t.id) ?? 0;
  return errorsOf(t.kind === 'assembly' ? assemblyFaults() : t.kind === 'part-studio' ? faults() : []).length;
};
export const tabErrorWords = (t: Tab): string | undefined => {
  const n = tabErrors(t);
  return n ? `${n} ${n === 1 ? 'thing' : 'things'} from Onshape couldn’t be brought over. ${t.kind === 'folder' ? 'The tabs they’re in are marked' : 'Marked in its list'}` : undefined;
};
