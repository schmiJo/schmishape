import { createSignal } from 'solid-js';
import { activateTab, activeTabId, addMade, deleteTabs, nextTabId, openFolder, tabById, tabDocumentText, tabs, tabsSettled, type Tab } from '../store/tabs';
import { storage } from '../store/doc';
import { adopted } from '../store/variables';
import { parseAssembly } from '../assembly/model';
import type { Run } from './job';
import { convertStudio, type Note } from './convert';

export const [onshapeOpen, setOnshapeOpen] = createSignal(false);

/** `done` and `total` are features, or for an assembly its parts and for a Variable Studio its variables. */
export interface Brought { name: string; kind?: 'assembly' | 'variables'; mates?: number; done: number; total: number; notes: Note[]; error?: string; /** How many things of it are missing, and marked so in its tab. */ missing?: number }
/** What came of the last import, a Part Studio each. */
export const [brought, setBrought] = createSignal<Brought[]>([]);

/** What an Onshape document's address says, and its tab's if it's of one. */
export function linkIn(address: string) {
  const m = /^https:\/\/((?:[\w-]+\.)+onshape\.com)\/documents\/(\w+)\/([wvm])\/(\w+)(?:\/e\/(\w+))?(?!\w)/.exec(address.trim());
  return m && { host: m[1], did: m[2], wvm: m[3], wvmid: m[4], eid: m[5] as string | undefined };
}

export const errorsIn = (l: { kind: string }[]) => l.filter((f) => f.kind === 'error').length;

export const isEmpty = (t: Tab) => {
  if (t.kind === 'assembly') return !parseAssembly(storage.get(`schmishape.assembly.${t.id}`)).instances.length;
  if (t.kind !== 'part-studio') return false;
  const text = tabDocumentText(t.id);
  try { return !text || !JSON.parse(text).features?.length; } catch { return false; }
};
/** Shows what was imported, when the person asks for it. An empty tab that was only there for want of another goes then. */
export const opener = (id: string, spare: string | null) => async () => {
  if (!tabById(id)) return;
  if (!(await activateTab(id)) || !spare || spare === id) return;
  const t = tabById(spare);
  if (t && isEmpty(t)) await deleteTabs([spare], true);
};
const some = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
export const missingIn = (list: Brought[]) => list.reduce((n, b) => n + (b.missing ?? 0), 0);
/** What came over, in a line. */
export function summary(list: Brought[]) {
  const good = list.filter((b) => !b.error), of = (kind: Brought['kind']) => good.filter((b) => b.kind === kind), sum = (l: Brought[], k: 'done' | 'total') => l.reduce((n, b) => n + b[k], 0);
  const missing = missingIn(list);
  const studios = of(undefined), assemblies = of('assembly'), wrong = list.length - good.length;
  return [
    studios.length ? `${some(studios.length, 'Part Studio')} with ${sum(studios, 'done').toLocaleString('en')} of ${some(sum(studios, 'total'), 'feature')}` : '',
    assemblies.length ? `${some(assemblies.length, 'assembly', 'assemblies')} with ${sum(assemblies, 'done').toLocaleString('en')} of ${some(sum(assemblies, 'total'), 'part')}` : '',
    wrong ? `${wrong} couldn’t be read` : '',
  ].filter(Boolean).join(', ') + (missing ? `. ${missing === 1 ? 'One thing' : some(missing, 'thing')} didn’t come over, marked in red in ${missing === 1 ? 'its tab' : 'their tabs'}` : '');
}

/** Makes a Part Studio of each answer from Onshape's API, beside what's there, where nothing is known of the document they're from. `from` is how far the job is already. */
export async function openAnswers(answers: { name: string; text: string }[], run: Run, from = 0) {
  setBrought([]);
  const results: Brought[] = [], made: (Tab & { text: string })[] = [], engine = run.engine();
  await tabsSettled();
  for (const [i, { name, text }] of answers.entries()) {
    const at = (x: number) => from + (1 - from) * ((i + x) / answers.length);
    const step = answers.length > 1 ? `Part Studio ${i + 1} of ${answers.length}` : 'Building the Part Studio';
    run.say(step, name, at(0));
    try {
      const c = await convertStudio(text, (tool, args) => engine.call(tool, args), null, (x) => run.say(step, name, at(x)));
      const { text: here, differ } = adopted(c.text);
      made.push({ id: nextTabId(), kind: 'part-studio', name, parent: null, text: here });
      results.push({ name, done: c.done, total: c.total, missing: errorsIn(c.faults), notes: [...(c.waiting ? [{ feature: name, what: `needs variables from the document’s Variable Studios, and ${c.waiting === 1 ? 'one feature was' : `${c.waiting} features were`} left out for want of them. List the document’s tabs and import it again, and they come along` }] : []), ...(differ.length ? [{ feature: differ.join(', '), what: `${differ.length === 1 ? 'has' : 'have'} another value than the shared one here, and it keeps its own` }] : []), ...c.notes] });
    } catch (e) {
      run.go();
      results.push({ name, done: 0, total: 0, notes: [], error: (e as Error).message });
    }
  }
  run.go();
  setBrought(results);
  if (!made.length) throw new Error(results.length === 1 ? results[0].error! : 'None of them could be read.');
  const spare = tabs().find((t) => t.id === activeTabId() && isEmpty(t))?.id ?? null;
  addMade(made.map((t) => ({ ...t, parent: openFolder() })));
  return { says: summary(results), open: opener(made[0].id, spare) };
}
