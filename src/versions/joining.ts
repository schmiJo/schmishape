// Merging another branch into the open one. It's prepared from how both are now, looked at and decided in the merge view
// (src/ui/MergeStudio.tsx), and done when somebody accepts it there. Both sides are kept as versions first, so what comes
// of it can always be gone back on, and the new version has both of them before it.
import { desktop } from '../desktop';
import { evaluate, readShared, SHARED_KEY, upToDate } from '../store/variables';
import { activeTabId } from '../store/tabs';
import { finish, notSaved, stayHere } from '../store/filed';
import { createVersion, fingerprint, loadVersions, openedFrom, replaced, replaceWith, sayLater, snapshot, stayOpen, versionEntries, versions, versionsOpen } from '../store/versions';
import { alone, branches, openBranch } from './branches';
import { changesIn, KIND } from './changes';
import type { Entries } from './compare';
import { branchById, commonOf, leftOf, place, readGraph, tellOthers, tipOf, type Branch } from './graph';
import { madeOf } from './renumber';
import { mergeOf, packed, type Choices, type Item, type Merge, type Side } from './merge';

/** One thing to take or leave, in words: what the other branch did, and where both did something, what was done here. */
export interface Line extends Item { theirs: string; ours?: string }
export interface Group { tab: string | null; name: string; kind: string; lines: Line[] }
export interface Prepared {
  into: Branch;
  from: Branch;
  /** The version they have in common. */
  since: string;
  merge: Merge;
  groups: Group[];
  lines: Line[];
  /** What nobody has to look at, as it says nothing: where something was dragged to, or what the app remembers. */
  settled: Map<string, Side>;
  /** Both sides as they were when it was prepared. */
  marks: { ours: string; theirs: string };
}
/** There's nothing on the other branch that isn't here. */
export class NothingNew extends Error {}

async function sideOf(b: Branch): Promise<{ entries: Entries; mark: string }> {
  const left = await leftOf(b.id), tip = tipOf(b), entries = left?.entries ?? (tip ? await versionEntries(tip.id) : null);
  if (!entries) throw new Error(`Nothing is kept of ${b.name}.`);
  return { entries, mark: fingerprint(entries) };
}

export async function prepare(id: string): Promise<Prepared> {
  await loadVersions();
  const into = openBranch(), from = branches().find((b) => b.id === id);
  if (!into) throw new Error('This browser has no room for versions here.');
  if (!from) throw new Error('That branch is gone.');
  if (from.id === into.id) throw new Error(`${from.name} is open. Open the branch it should be merged into first.`);
  const [a, b] = [tipOf(into), tipOf(from)], common = a && b && commonOf(a, b);
  if (!common) throw new Error(`${from.name} and ${into.name} have no version in common, so what was done on each can’t be told.`);
  const ours = snapshot(), theirs = await sideOf(from), merge = mergeOf(await versionEntries(common.version.id), ours, theirs.entries, common.ways);
  const settled = new Map<string, Side>(), lines: Line[] = [], tabs = new Map<string, { name: string; kind: string }>();
  for (const e of [merge.theirs, merge.ours]) for (const t of JSON.parse(e['schmishape.tabs'] ?? '{}').tabs ?? []) tabs.set(t.id, t);
  for (const item of merge.items) {
    const said = { ours: item.clash || item.both ? words(merge, item, 'ours', tabs) : '', theirs: words(merge, item, 'theirs', tabs) };
    if (!said.theirs || (item.clash && !said.ours)) { settled.set(item.id, said.theirs ? 'theirs' : item.clash ? 'ours' : 'theirs'); continue; }
    lines.push({ ...item, theirs: said.theirs, ...(said.ours ? { ours: said.ours } : {}) });
  }
  if (!lines.length) throw new NothingNew(`Everything on ${from.name} is on ${into.name} already.`);
  const order = [null, ...tabs.keys()], groups = order.flatMap((tab): Group[] => { const own = lines.filter((l) => l.tab === tab); return own.length ? [{ tab, name: tab === null ? 'Document' : tabs.get(tab)!.name, kind: tab === null ? 'document' : tabs.get(tab)!.kind, lines: own }] : []; });
  return { into, from, since: common.version.name, merge, groups, lines, settled, marks: { ours: fingerprint(ours), theirs: theirs.mark } };
}

function words(m: Merge, item: Item, side: Side, tabs: Map<string, { name: string; kind: string }>): string {
  if (!item.slot) {
    const t = tabs.get(item.tab!)!, there = (e: Entries) => (JSON.parse(e['schmishape.tabs'] ?? '{}').tabs ?? []).some((x: { id: string }) => x.id === item.tab);
    const kind = KIND[t.kind] ?? 'Tab', has = there(side === 'ours' ? m.ours : m.theirs);
    return !has ? `${kind} deleted` : there(m.base) ? `${kind} changed` : `${kind} added`;
  }
  if (item.slot.startsWith('order|')) return item.slot === 'order|tabs' ? 'Tabs in another order' : 'Features in another order';
  const of = m.alone(item, side);
  return of ? changesIn(of.kind, of.was, of.is, side === 'ours' ? m.ours : m.theirs).map((c) => c.text).join(' · ') : '';
}

export const undecided = (p: Prepared, choices: Choices) => p.lines.filter((l) => l.clash && !choices.has(l.id));

/** The document as it would be, with the shared variables worked out anew and brought into the Part Studios. */
export async function resultOf(p: Prepared, choices: Choices): Promise<Entries> {
  const out = p.merge.result(new Map([...p.settled, ...choices]));
  if (out[SHARED_KEY] === p.merge.ours[SHARED_KEY]) {
    // What came from there may use shared ones that nothing here did.
    const list = readShared(out[SHARED_KEY] ?? null);
    for (const [k, text] of Object.entries(out)) if (/^schmishape\.document\./.test(k) && text !== p.merge.ours[k]) out[k] = upToDate(text, list);
    return out;
  }
  const list = readShared(out[SHARED_KEY] ?? null), now = await evaluate(list.map(({ name, value }) => ({ name, value }))), fresh = list.map((v) => ({ ...v, now: now.get(v.name) ?? v.now }));
  out[SHARED_KEY] = JSON.stringify(fresh);
  for (const [k, text] of Object.entries(out)) if (/^schmishape\.document\./.test(k)) out[k] = upToDate(text, fresh);
  return out;
}

/** What's in the way of a result: something in it is made from what isn't. By the tab it's in, in words. */
export function gaps(p: Prepared, e: Entries): { tab: string; text: string }[] {
  const read = (x: Entries, k: string) => { try { return JSON.parse(x[k] ?? 'null'); } catch { return null; } };
  const list = read(e, 'schmishape.tabs')?.tabs ?? [], out: { tab: string; text: string }[] = [];
  const tabName = (id: string) => [p.merge.ours, p.merge.theirs].flatMap((x) => read(x, 'schmishape.tabs')?.tabs ?? []).find((t: { id: string }) => t.id === id)?.name ?? 'a tab';
  for (const t of list) {
    if (t.kind === 'part-studio') {
      const key = `schmishape.document.${t.id}`, before = new Set<number>(), features = read(e, key)?.features ?? [];
      for (const f of features) {
        for (const n of madeOf(f)) if (!before.has(n)) {
          const later = features.find((x: { id: number }) => x.id === n), was = later ?? [p.merge.ours, p.merge.theirs].flatMap((x) => read(x, key)?.features ?? []).find((x: { id: number }) => x.id === n);
          if (was) out.push({ tab: t.id, text: `${f.name} needs ${was.name}, which ${later ? 'comes after it' : 'isn’t taken'}.` });
        }
        before.add(f.id);
      }
    } else if (t.kind !== 'folder') {
      const d = read(e, `schmishape.${t.kind}.${t.id}`), of: string[] = t.kind === 'assembly' ? (d?.instances ?? []).map((i: { tab: string }) => i.tab) : d?.source?.tab ? [d.source.tab] : [];
      for (const id of new Set(of)) if (id && !list.some((x: { id: string }) => x.id === id) && [p.merge.ours, p.merge.theirs].some((x) => (read(x, 'schmishape.tabs')?.tabs ?? []).some((y: { id: string }) => y.id === id))) out.push({ tab: t.id, text: `${t.name} is of ${tabName(id)}, which isn’t taken.` });
    }
  }
  return out;
}

/** Whether both sides are still as they were when it was prepared. */
export const stillSo = async (p: Prepared) => openBranch()?.id === p.into.id && fingerprint() === p.marks.ours && (await sideOf(branchById(p.from.id, p.from.doc) ?? p.from)).mark === p.marks.theirs;

/** Does it, and opens what comes of it. */
export const accept = (p: Prepared, choices: Choices, description = '') => alone(async () => {
  const left = undecided(p, choices).length;
  if (left) throw new Error(`There ${left === 1 ? 'is one change' : `are ${left} changes`} to decide first.`);
  if (desktop?.fileState) {
    // What's open goes into the file first. Another program may have been there, and then that comes first.
    const open = place()?.open, done = await finish();
    if (replaced) return;
    if ((!done && !notSaved()) || place()?.open !== open) throw new Error('The document’s file is being changed just now. Try again in a moment.');
  }
  if (!(await stillSo(p))) throw new Error('One of the branches was changed meanwhile. Look at it once more.');
  const ours = snapshot(), entries = await resultOf(p, choices), missing = gaps(p, entries), into = branchById(p.into.id, p.into.doc)!, from = branchById(p.from.id, p.from.doc)!;
  if (missing.length) throw new Error(missing[0].text);
  const [a, b] = [tipOf(into), tipOf(from)];
  if (!a || fingerprint(await versionEntries(a.id)) !== p.marks.ours) await createVersion(`Before merging ${from.name}`, '', true, ours);
  const theirs = b && fingerprint(await versionEntries(b.id)) === p.marks.theirs ? b : await createVersion(`${from.name} as it was merged`, '', true, (await sideOf(from)).entries, { doc: from.doc, branch: from.id });
  if (fingerprint() !== p.marks.ours) throw new Error('The document changed just now. Try again in a moment.');
  const next = { ...entries, 'schmishape.tabs': withOpen(entries['schmishape.tabs'], activeTabId()) };
  // Merged again, it has a number, so that each can be told by its name.
  const taken = new Set(versions().map((v) => v.name)), word = `${from.name} merged`;
  let name = word;
  for (let n = 2; taken.has(name); n++) name = `${word} ${n}`;
  await createVersion(name, description, false, next, undefined, { merged: theirs.id, names: packed(p.merge.names) });
  await readGraph();
  if (versionsOpen()) stayOpen();
  stayHere();
  sayLater(`${from.name} is merged into ${into.name}.`);
  tellOthers();
  await replaceWith(next, null, {}, openedFrom() ?? undefined);
});
function withOpen(text: string, tab: string) {
  const d = JSON.parse(text);
  return JSON.stringify(d.tabs.some((t: { id: string }) => t.id === tab) ? { ...d, active: tab } : d.tabs.some((t: { id: string }) => t.id === d.active) ? d : { ...d, active: d.tabs.find((t: { kind: string }) => t.kind !== 'folder')?.id });
}
