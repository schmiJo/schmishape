// The model as text for Claude: a Part Studio read whole, and written back whole or in passages, as one step to undo.
// docs/text-format.md has the format, and src/text/ reads and writes it.
import { copiesFeatures, copiesToFollow, scopeToGive } from '../features/copies';
import type { ToolResult } from '../engine/client';
import { doc, exactly, takeWritten, tidyError, ToolError, type Step } from '../store/doc';
import { activateTab, activeTabId, tabById, tabDocumentText, type Tab } from '../store/tabs';
import { shared, sharedNotes } from '../store/variables';
import { changes, merged, readText, sum, told, withNumbers, writeBlocks, type Around, type Read } from '../text';

interface Kept { stamp: string; text: string; doc: any; around: Around }
/** What was read lately, by tab, the last one last: what an edit with an older stamp is compared with. */
const kept = new Map<string, Kept[]>();
const KEPT = 30;

const around = (): Around => ({ shared: shared().map((v) => ({ name: v.name, value: v.now, note: sharedNotes()[v.name] })), fold: true });
const parsed = (text: string | null) => (text ? JSON.parse(text) : { format: 'coreshape-document', version: 1, units: 'mm', parameters: [], features: [] });

/** A Part Studio's text now, with a stamp that's the same as long as the text is. */
function seen(tab: string, text = tabDocumentText(tab)) {
  const d = parsed(text), a = around(), { text: t, blocks } = writeBlocks(d, a), stamp = `${tab}-${sum(t)}`;
  const list = (kept.get(tab) ?? []).filter((k) => k.stamp !== stamp);
  kept.set(tab, [...list, { stamp, text: t, doc: d, around: a }].slice(-KEPT));
  return { stamp, text: t, doc: d, around: a, blocks };
}

export function readTab(tab: Tab) {
  const { stamp, text } = seen(tab.id);
  return { about: `${tab.name}, stamp ${stamp}${tab.id === activeTabId() && doc.failed ? `. Not built: ${doc.failed}` : ''}`, text };
}

export interface TextArgs { stamp?: string; text?: string; edits?: { old: string; new: string }[]; keep_failed?: boolean }

const quote = (s: string) => { const one = s.trim().split('\n')[0]; return `“${one.length > 90 ? `${one.slice(0, 90)}…` : one}”`; };
/** The text with some passages replaced, one after the other. */
function replaced(text: string, edits: { old: string; new: string }[]) {
  for (const [i, e] of edits.entries()) {
    const which = edits.length > 1 ? `Edit ${i + 1}: ` : '';
    if (typeof e?.old !== 'string' || typeof e?.new !== 'string' || !e.old) throw new Error(`${which}each has an old passage, as it stands in the text, and a new one.`);
    const n = text.split(e.old).length - 1;
    if (n !== 1) throw new Error(`${which}${quote(e.old)} is ${n ? `in the text ${n} times. Give more of what’s around it` : 'not in the text of that stamp. It has to be the same to the letter'}.`);
    text = text.replace(e.old, () => e.new);
  }
  return text;
}

/** Mirrors and patterns of features keep to the parts their originals do, unless they say otherwise, as they do from their dialogs. */
function scoped(was: any, now: any) {
  const old = new Map<number, any>((was.features ?? []).map((f: any) => [f.id, f])), follow = new Map(copiesToFollow(was.features ?? [], now.features).map((c) => [c.id, c.bodies]));
  const to = (f: any, bodies?: string[]) => { if (!bodies) return f; const { bodies: _, ...rest } = f; return bodies.length ? { ...rest, bodies } : rest; };
  return { ...now, features: now.features.map((f: any) => (!copiesFeatures(f) ? f : !old.has(f.id) ? to(f, scopeToGive(f, null, now.features)) : JSON.stringify(f) === JSON.stringify(old.get(f.id)) ? to(f, follow.get(f.id)) : f)) };
}

/** What an edit comes to on the document as it is now. Throws what's wrong with it, in words. */
function planned(tab: Tab, a: TextArgs, text: string | null) {
  const now = seen(tab.id, text);
  if (a.stamp === undefined && (now.doc.features?.length || now.doc.parameters?.length)) throw new Error(`Give the stamp text_read gave with the text. Only an empty Part Studio needs none, and ${tab.name} isn’t empty.`);
  const same = a.stamp === undefined || a.stamp === now.stamp, old = same ? now : kept.get(tab.id)?.find((k) => k.stamp === a.stamp);
  if (!old) throw new Error(`${tab.name} has changed since that stamp, and how it was then isn’t known any more. Read it again with text_read.`);
  const sent = a.edits ? replaced(old.text, a.edits) : a.text!;
  const base = same ? old.doc : { ...old.doc, next_id: Math.max(old.doc.next_id ?? 1, now.doc.next_id ?? 1) }, read = readText(sent, base, old.around);
  if (!read.doc) throw new Error(`The text has ${read.problems.length > 1 ? `${read.problems.length} mistakes` : 'a mistake'}, by line and column:\n${mistakes(read, sent)}`);
  let goal = read.doc;
  if (!same) {
    const m = merged(old.doc, read.doc, now.doc);
    if (!m.doc) {
      const each = m.clashes.map((key) => {
        const mine = read.blocks.get(key), theirs = now.blocks.get(key);
        if (key === 'order') return 'The order of the features was changed on both sides.';
        if (key === 'head' || key === 'end') return 'The comments at the start or the end of the text.';
        return `${mine ? `Line ${mine.line}, ${quote(mine.text)}` : `${quote((writeBlocks(old.doc, old.around).blocks.get(key)?.text) ?? key)}, which you took out`}. ${theirs ? `It’s now:\n${theirs.text}` : 'It isn’t there any more.'}`;
      });
      throw new Error(`Since you read ${tab.name}, what you changed was changed in the app too:\n${each.join('\n')}\nPut your edit into the text as it is now, and send it with the stamp ${now.stamp}.`);
    }
    goal = m.doc;
    // Each may have taken out what the other uses.
    const t = writeBlocks(goal, now.around).text, whole = readText(t, goal, now.around);
    if (!whole.doc) throw new Error(`${tab.name} has changed since you read it, and your edit doesn’t go with that:\n${mistakes(whole, t)}\nIt was only tried. Read the text again with text_read.`);
  }
  return { now, old, same, read, goal: withNumbers(now.doc, scoped(now.doc, goal)) };
}
function mistakes(read: Read, text: string) {
  const lines = text.split('\n'), list = read.problems.slice(0, 20).map((p) => `${p.line}:${p.column} ${p.message}\n    ${(lines[p.line - 1] ?? '').trim().slice(0, 160)}`);
  return [...list, ...(read.problems.length > 20 ? [`and ${read.problems.length - 20} more`] : [])].join('\n');
}

const wasBuilt = (s: Step | undefined) => !!s && !['failed', 'blocked', 'suppressed'].includes(s.state);

/** Writes a Part Studio's text. Gives what was done, a line each, and how it built, or null for that if nothing differs. */
export async function writeTab(a: TextArgs): Promise<{ did: string[]; result: ToolResult | null }> {
  if ((typeof a.text === 'string') === Array.isArray(a.edits) || a.edits?.length === 0) throw new Error('Give either text, the whole of it, or edits, a list like [{"old": "radius: 3", "new": "radius: 4"}].');
  const id = a.stamp === undefined ? activeTabId() : String(a.stamp).slice(0, String(a.stamp).lastIndexOf('-')), tab = tabById(id);
  if (tab?.kind !== 'part-studio') throw new Error(a.stamp === undefined ? 'Give the stamp text_read gave with the text.' : `There’s no Part Studio with the stamp ${a.stamp}. Take it from text_read.`);
  let plan!: ReturnType<typeof planned>, late: string[] = [], result: ToolResult | null;
  try {
    if (id !== activeTabId()) {
      // What’s wrong with it can be said without opening the tab.
      planned(tab, a, tabDocumentText(id));
      if (!(await activateTab(id))) throw new Error(`${tab.name} couldn’t be opened.`);
    }
    result = await takeWritten((text) => {
      plan = planned(tab, a, text);
      const { goal, now, read } = plan, wanted = writeBlocks(goal, now.around).text;
      const line = (id: number) => { const b = read.blocks.get(`f${id}`); return b ? `Line ${b.line}, ${quote(b.text)}` : null; }, where = (s: Step) => line(s.id) ?? s.name;
      const why = (s: Step) => `${where(s)}: ${tidyError(s.error ?? 'it can’t be built.', true)}`;
      return {
        text: JSON.stringify(goal, null, 2),
        where: (id) => line(id) ?? goal.features.find((f: any) => f.id === id)?.name ?? `#${id}`,
        alike: (shown) => writeBlocks(JSON.parse(shown), now.around).text === wanted,
        refuse: (was, steps) => {
          const before = new Map(was.map((s) => [s.id, s]));
          const lost = steps.filter((s) => wasBuilt(before.get(s.id)) && ['failed', 'blocked'].includes(s.state)), failed = steps.filter((s) => s.state === 'failed' && before.get(s.id)?.state !== 'failed');
          late = failed.map((s) => `Can’t be built, and is there as failed. ${why(s)}`);
          if (!lost.length || a.keep_failed) return null;
          const names = lost.map((s) => s.name), more = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
          return `With it, ${more} couldn’t be built any more.\n${failed.map(why).join('\n')}\nkeep_failed: true keeps an edit all the same.`;
        },
      };
    });
  } catch (e) {
    if (e instanceof ToolError && e.crash) throw e;
    throw new Error(`Nothing was changed. ${exactly(e)}`);
  }
  const { now, old, same, read } = plan, after = seen(id), did: string[] = [], few = (list: string[]) => [...list.slice(0, 40), ...(list.length > 40 ? [`and ${list.length - 40} more`] : [])].join('; ');
  if (!result) did.push(`That’s what the model is already, so nothing changed. The stamp is ${after.stamp}.`);
  else {
    const list = told(changes(now.doc, after.doc), now.doc, after.doc);
    did.push(`Done, as one step to undo. The stamp is now ${after.stamp}.`, `Changed: ${few(list) || 'only comments, names of curves or how parts look'}.`);
  }
  did.push(...late);
  if (!same) { const list = told(changes(old.doc, now.doc), old.doc, now.doc); if (list.length) did.push(`Changed in the app since you read it, and kept: ${few(list)}.`); }
  // What isn't as it was sent, such as a new feature with its number, so that the next edit finds its passages.
  const other = [...after.blocks].filter(([key, b]) => read.blocks.get(key)?.text !== b.text).map(([, b]) => b.text), size = other.reduce((n, t) => n + t.length, 0);
  if (other.length) did.push(size > 6000 ? 'Much of it is written another way than you sent it. Read it again with text_read before the next edit.' : `Written in the text as:\n${other.join('\n')}`);
  return { did, result };
}
