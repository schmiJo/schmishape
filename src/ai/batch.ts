import { asmFreedom, asm, everything, instanceName, instanceProblem, mateFailures } from '../assembly/store';
import { drawingError, rendered } from '../drawing/store';
import { doc, exactly, tidyError, volumeNow } from '../store/doc';
import { activateTab, activeTab, activeTabId, deleteTab, renameTab, tabById, tabs, unpackFolder } from '../store/tabs';
import { endBatch, shared, startBatch } from '../store/variables';
import type { Answer } from './tools';

/** Several tool calls in one, in order. Each runs as it would by itself, and what they did in a tab becomes one step to undo. */
export interface Step { tool: string; args?: any }

/** What a step made, by its number: `$2`, or `$2[1]` for one of several. `$$` is a dollar sign. */
const REF = /\$\$|\$(\d+)(?:\[(\d+)\])?/g;
const WHOLE = /^\$(\d+)(?:\[(\d+)\])?$/;
function eachText(x: any, f: (s: string) => unknown): any {
  if (typeof x === 'string') return f(x);
  if (Array.isArray(x)) return x.map((y) => eachText(y, f));
  return x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, eachText(v, f)])) : x;
}

/** The first thing wrong with the steps that can be seen before any is run. */
export function wrongSteps(a: { steps?: unknown; all_or_nothing?: boolean }, knows: (tool: string) => boolean): string | null {
  if (!Array.isArray(a.steps) || !a.steps.length) return 'Give steps, a list like [{"tool": "feature_add", "args": {...}}].';
  for (const [i, s] of (a.steps as Step[]).entries()) {
    const n = `Step ${i + 1}`;
    if (!s || typeof s !== 'object' || typeof s.tool !== 'string' || !knows(s.tool)) return `${n} has no tool there is: ${JSON.stringify(s?.tool)}.`;
    if (['batch', 'undo', 'tab_restore', 'document_save', 'export_file'].includes(s.tool)) return `${n}: ${s.tool} can’t be in a batch. Call it by itself.`;
    if (a.all_or_nothing && s.tool === 'tab_delete') return `${n}: with all_or_nothing there can’t be a tab_delete, as undo doesn’t bring a tab back.`;
    if (s.args !== undefined && (!s.args || typeof s.args !== 'object' || Array.isArray(s.args))) return `${n}’s args have to be an object, as ${s.tool} takes them.`;
    let bad: string | null = null;
    eachText(s.args, (t) => { for (const m of t.matchAll(REF)) if (m[1] && (Number(m[1]) < 1 || Number(m[1]) > i)) bad ??= m[0]; });
    if (bad) return `${n} says ${bad}, which isn’t a step before it. The first step is $1, and a dollar sign itself is $$.`;
  }
  return null;
}

/** The ids of what a step made. The kernel says a feature's in words, and the app's tools put theirs first. */
function madeBy(tool: string, text: string): (string | number)[] {
  if (tool === 'feature_add') {
    const id = /\(id (\d+)\)/.exec(text)?.[1];
    return id ? [Number(id)] : [];
  }
  try {
    const first = Object.values(JSON.parse(text))[0], ids = Array.isArray(first) ? first : [first];
    return ids.every((x) => typeof x === 'string' && /^[a-z]+\d+$/.test(x)) ? ids as string[] : [];
  } catch {
    return [];
  }
}

/** What's wrong in the open tab, and for a Part Studio how big it is, in short. */
function stateHere() {
  const t = activeTab()!;
  if (t.kind === 'part-studio') return { tab: t.name, ...(doc.failed ? { wrong: [doc.failed] } : {}), ...(doc.solid ? { volume: doc.solid.volume, size: doc.solid.bounds_max.map((v, i) => Math.round((v - doc.solid!.bounds_min[i]) * 1000) / 1000), ...(doc.solid.valid ? {} : { valid: false }) } : {}) };
  if (t.kind === 'assembly') {
    const names = new Map(everything(asm()).map((m) => [m.id, m.name]));
    const wrong = [...[...mateFailures()].map(([id, why]) => `${id} ${names.get(id) ?? ''}: ${why}`), ...asm().instances.filter((i) => instanceProblem(i)).map((i) => `${i.id} ${instanceName(i)}: ${instanceProblem(i)}`)];
    return { tab: t.name, ...(wrong.length ? { wrong } : {}), ways_to_move: asmFreedom() };
  }
  const wrong = [...(drawingError() ? [drawingError()] : []), ...(rendered()?.notes ?? []), ...(rendered()?.doubts ?? [])];
  return { tab: t.name, ...(wrong.length ? { wrong } : {}) };
}

/** Why a step that went through still counts as failed: the feature it added or changed can't be built. */
function notBuilt(tool: string, args: any, made: (string | number)[]): string | null {
  if (activeTab()?.kind !== 'part-studio' || !/^feature_(add|edit|suppress)$/.test(tool)) return null;
  const s = doc.steps.find((x) => x.id === (tool === 'feature_add' ? made[0] : args.id));
  if (s?.state === 'failed') return `${s.name} can’t be built: ${tidyError(s.error ?? '', true)}`;
  return s?.state === 'blocked' ? `${s.name} isn’t built, because of one before it. ${doc.failed ?? ''}` : null;
}

const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]);

export async function runBatch(a: { steps: Step[]; all_or_nothing?: boolean }, run: (tool: string, args: any) => Promise<Answer>, undoOne: () => Promise<boolean>): Promise<Answer> {
  const began = activeTabId(), names = new Map(tabs().map((t) => [t.id, t.name])), values = JSON.stringify(shared().map((v) => [v.name, v.value]));
  const batch = startBatch(activeTabId);
  const made: (string | number)[][] = [], done: object[] = [], pictures: Answer['content'] = [];
  const states = new Map<string, object>(), stale = new Set<string>();
  let stopped = null as { step: number; tool: string; why: string; it_stays?: true } | null;
  const back: string[] = [];
  try {
    for (const [i, s] of a.steps.entries()) {
      let answer: Answer, args: any;
      const fail = (why: string, stays = false) => { stopped = { step: i + 1, tool: s.tool, why, ...(stays && !a.all_or_nothing ? { it_stays: true as const } : {}) }; };
      try {
        const one = (n: string, k?: string) => {
          const ids = made[Number(n) - 1], id = ids[k === undefined ? 0 : Number(k) - 1];
          if (id === undefined) throw new Error(ids.length ? `Step ${n} made only ${ids.length}: ${ids.join(', ')}.` : `Step ${n} made nothing that has an id, so $${n} is nothing.`);
          return id;
        };
        args = eachText(s.args ?? {}, (t) => {
          const m = WHOLE.exec(t);
          return m ? one(m[1], m[2]) : t.replace(REF, (all, n, k) => (n ? String(one(n, k)) : all === '$$' ? '$' : all));
        });
        answer = await run(s.tool, args);
      } catch (e) {
        fail(exactly(e));
        break;
      }
      const text = answer.content.map((c) => c.text ?? '').join('\n');
      if (answer.isError) {
        fail(text);
        break;
      }
      const ids = madeBy(s.tool, text);
      made.push(ids);
      pictures.push(...answer.content.filter((c) => c.type === 'image'));
      const reads = /_list$|_show$|_guide$|^text_read$|^selection$|_check$|^what_if$|^variable_range$|^variants_find$|^diff$|^sketch_(solve|regions|arrangement)$|^flat_pattern$/.test(s.tool) || (s.tool === 'shared_variables' && !args.set && !args.remove && !args.share && !Object.keys(args.folders ?? {}).length);
      let notes: string[] | undefined;
      const words = text.split('\n').filter((l) => { if (!/^[[{]/.test(l)) return !!l.trim(); try { notes ??= JSON.parse(l).notes; } catch { /* Not a line of its own. */ } return false; });
      done.push({ step: i + 1, tool: s.tool, ...(ids.length ? { made: ids.length > 1 ? ids : ids[0] } : {}), ...(reads ? { answer: text } : words.length && !ids.length ? { did: words.join(' ') } : {}), ...(!reads && activeTab()?.kind === 'part-studio' && notes?.length ? { notes } : {}) });
      if (!reads) {
        // Another tab may have changed with it, and is only worked out when it's opened.
        if (s.tool === 'shared_variables') for (const id of states.keys()) if (id !== activeTabId()) { states.delete(id); stale.add(id); }
        if (batch.tabs.includes(activeTabId())) {
          await volumeNow();
          states.set(activeTabId(), stateHere());
          stale.delete(activeTabId());
        }
      }
      const why = notBuilt(s.tool, args, ids) ?? (s.tool === 'text_write' && !args.keep_failed ? /^Can’t be built, .*/m.exec(text)?.[0] ?? null : null);
      if (why) {
        fail(why, true);
        break;
      }
    }
    if (stopped && a.all_or_nothing) {
      // One by one from the last, whichever tab it was in, as a tab's change may need what another's did before it.
      for (const id of [...batch.tabs].reverse()) {
        if (!tabById(id) || (id !== activeTabId() && !(await activateTab(id))) || !(await undoOne())) back.push(tabById(id)?.name ?? id);
      }
      for (const t of tabs()) if (names.has(t.id) && names.get(t.id) !== t.name) renameTab(t.id, names.get(t.id)!);
      if (activeTabId() !== began) await activateTab(began);
      for (const t of tabs()) if (!names.has(t.id) && t.kind === 'folder') unpackFolder(t.id);
      for (const t of tabs()) if (!names.has(t.id)) await deleteTab(t.id, true);
      if (JSON.stringify(shared().map((v) => [v.name, v.value])) !== values) back.push('the shared variables');
    }
  } finally {
    endBatch(batch);
  }
  const undone = !!stopped && !!a.all_or_nothing;
  const kept = [...new Set(batch.tabs)].flatMap((id) => tabById(id)?.name ?? []), added = tabs().filter((t) => !names.has(t.id)).map((t) => t.name);
  const answer = {
    ...(stopped ? { stopped_at: stopped, not_run: a.steps.length - stopped.step } : { result: `All ${a.steps.length} done.` }),
    ...(undone ? { taken_back: back.length ? `Not all of it. This couldn’t be: ${listed([...new Set(back)])}.` : 'All of it. The document is as it was before.' } : {}),
    steps: done,
    ...(undone ? {} : {
      now: [...states.values()],
      ...(stale.size ? { not_looked_at_since_a_shared_variable_changed: [...stale].flatMap((id) => tabById(id)?.name ?? []) } : {}),
      ...(kept.length ? { undo: `One undo in ${kept.length > 1 ? 'each of ' : ''}${listed(kept)} takes back what this did there.${added.length ? ` The new ${added.length > 1 ? 'tabs' : 'tab'} ${listed(added)} would stay, for tab_delete.` : ''}` } : {}),
    }),
  };
  return { content: [{ type: 'text', text: JSON.stringify(answer) }, ...pictures], ...(stopped ? { isError: true } : {}) };
}
