import type { Tab } from '../store/tabs';
import { plain } from '../store/versions';

/** A document to look into: the open one, or a file's. `read` gives what's kept under a key. */
export interface Source { tabs: Tab[]; read: (key: string) => string | null }

export const textOf = (from: Source, t: Tab) => (t.kind === 'folder' ? null : from.read(`schmishape.${t.kind === 'part-studio' ? 'document' : t.kind}.${t.id}`));

/** A tab with nothing in it, which there's no use in showing. */
export function empty(from: Source, t: Tab) {
  if (t.kind === 'folder') return true;
  const text = textOf(from, t);
  if (t.kind === 'drawing') return !text;
  try {
    const d = JSON.parse(text!);
    return !(t.kind === 'assembly' ? d.instances : d.features)?.length;
  } catch {
    return true;
  }
}

/** A tab and all it's made from: an assembly's Part Studios and assemblies, and what a drawing is of. */
export function madeFrom(from: Source, id: string): { tab: Tab; text: string }[] {
  const out = new Map<string, { tab: Tab; text: string }>(), next = [id];
  while (next.length) {
    const tab = from.tabs.find((t) => t.id === next[0]);
    next.shift();
    if (!tab || tab.kind === 'folder' || out.has(tab.id)) continue;
    const text = textOf(from, tab) ?? '';
    out.set(tab.id, { tab, text });
    if (tab.kind !== 'part-studio') for (const m of text.matchAll(/"tab"\s*:\s*"([^"]+)"/g)) next.push(m[1]);
  }
  return [...out.values()];
}

const sha = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** Longer ones, in characters, are taken as they're written: reading them through would hold up the page. */
const LONG = 3e6;
const sums = new Map<string, Promise<string>>();
/** A short word for a text, the same however it's spaced and ordered, which opening a document may change. */
function sumOf(text: string): Promise<string> {
  let sum = sums.get(text);
  if (!sum) {
    let same = text;
    if (text.length < LONG) try { same = JSON.stringify(plain(JSON.parse(text))); } catch { /* Then as it is. */ }
    if (sums.size > 200) sums.delete(sums.keys().next().value!);
    sums.set(text, (sum = sha(same)));
  }
  return sum;
}

/** Goes up when pictures are drawn another way, so that those from before aren't taken for the new ones. */
const DRAWN = 1;
/**
 * What a tab shows is found by this: the content of the tab and of all it's made from. So it's another one after any
 * change of a part, and never that of another tab, unless both show the same. A drawing has names on it, and with
 * `named` they count for the others too. The texts are read at once, before anything is waited for. Null if the browser
 * can't work it out.
 */
export async function contentKey(from: Source, id: string, named = false): Promise<string | null> {
  const all = madeFrom(from, id), names = named || all[0]?.tab.kind === 'drawing', many = from.tabs.filter((t) => t.kind === 'part-studio').length > 1;
  if (!all.length) return null;
  try {
    const parts = await Promise.all(all.map(async ({ tab, text }, n) => [n ? tab.id : '', tab.kind, await sumOf(text), names ? tab.name : '']));
    return await sha(JSON.stringify([DRAWN, names, names && many, parts]));
  } catch {
    return null;
  }
}
