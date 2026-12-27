// Variables that belong to the whole document. The kernel only knows a Part Studio's own parameters, so each Part Studio
// keeps a copy of the shared ones it uses, and only those: a parameter with the value worked out to a number, named under
// `shared` in the document's app data. So a saved Part Studio stands on its own, and changing a variable leaves the Part
// Studios that don't use it alone. This file has the list and what's done to documents' texts; doc.ts makes the changes.
import { createSignal } from 'solid-js';
import { Engine, EngineCrash } from '../engine/client';
import { nameChanged, readItems, sameItems, type Item } from './folders';
import { plainUnits, unitProblem } from './units';

export type Value = number | string;
/** A shared variable: what was typed, which may use other shared ones, and what that comes to. */
export interface Shared { name: string; value: Value; now: number }
/** One change to the list. `null` is not there: a variable added comes from it, and one removed goes to it. */
export type SharedOp = { name: string; from: Value | null; to: Value | null } | { rename: string; to: string } | { folders: Item[]; was: Item[] } | { note: string; from: string | null; to: string | null };
export const isRename = (o: SharedOp): o is { rename: string; to: string } => 'rename' in o;
/** A change to the folders alone, which no value or name goes by. */
export const isFolders = (o: SharedOp): o is { folders: Item[]; was: Item[] } => 'folders' in o;

/** What's written about one, which is empty as `null`. */
export const isNote = (o: SharedOp): o is { note: string; from: string | null; to: string | null } => 'note' in o;
/** A change that no value, name or text of a Part Studio goes by. */
export const isAside = (o: SharedOp) => isFolders(o) || isNote(o);

/** The key it's kept under, beside the tabs, so versions and document files take it with them. */
export const SHARED_KEY = 'schmishape.variables';
export const [shared, setShared] = createSignal<Shared[]>([]);
/** The folders the shared variables are in, as they were put, in a key of their own that isn't there without any. */
export const FOLDERS_KEY = 'schmishape.variable-folders';
export const [sharedFolders, setSharedFolders] = createSignal<Item[]>([]);
export function readFolders(text: string | null): Item[] {
  try {
    return readItems(JSON.parse(text ?? '[]'));
  } catch {
    return [];
  }
}
/** The folders after some changes. Folders that have been changed since stay as they are: with nothing else in the step, `stay` is called. */
export function foldersAfter(items: Item[], ops: SharedOp[], stay: () => void): Item[] {
  for (const o of ops) {
    if (isRename(o)) items = nameChanged(items, o.rename, o.to);
    else if (isFolders(o)) {
      if (sameItems(items, o.was)) items = o.folders;
      else stay();
    }
  }
  return items;
}
/** What's written about variables, by their names: the shared ones in a key of their own that isn't there without any. */
export type Notes = Record<string, string>;
export const NOTES_KEY = 'schmishape.variable-notes';
export const [sharedNotes, setSharedNotes] = createSignal<Notes>({});
export const notesFrom = (v: unknown): Notes => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1])) : {});
export function readNotes(text: string | null): Notes {
  try {
    return notesFrom(JSON.parse(text ?? '{}'));
  } catch {
    return {};
  }
}
/** The notes after some changes. One that's been written over since stays, as folders do. */
export function notesAfter(notes: Notes, ops: SharedOp[], stay: () => void): Notes {
  const out = { ...notes };
  const put = (name: string, text: string | null | undefined) => { if (text) out[name] = text; else delete out[name]; };
  for (const o of ops) {
    if (isRename(o)) {
      const text = out[o.rename];
      delete out[o.rename];
      put(o.to, text);
    } else if (isNote(o)) {
      if ((out[o.note] ?? null) === o.from) put(o.note, o.to);
      else stay();
    }
  }
  return out;
}
export const sharedByName = (name: string) => shared().find((v) => v.name === name);

export function readShared(text: string | null): Shared[] {
  try {
    const list = JSON.parse(text ?? '[]');
    return Array.isArray(list) ? list.filter((v) => typeof v?.name === 'string' && Number.isFinite(v.now) && (typeof v.value === 'number' || typeof v.value === 'string')) : [];
  } catch {
    return [];
  }
}

/** A step of undo: the text to go back to, what to do to the shared variables on the way, and the batch it was made in. */
export interface UndoStep { text: string; shared?: SharedOp[]; batch?: number }
/** Every tab's steps. Part Studios, assemblies and drawings each keep their own, and add them here. */
export const undoStacks: (() => { undo: UndoStep[]; redo: UndoStep[] }[])[] = [];
/** Whether changes are being gathered into one step just now. */
export const batching = () => batch !== null;
const allStacks = () => undoStacks.flatMap((f) => f());

/** Several changes on the way to being one step a tab: the tabs they were made in, in order, for taking them back one by one. */
export interface Batch { id: number; tabs: string[]; tab: () => string }
let batch: Batch | null = null;
let batches = 0;
export const startBatch = (tab: () => string): Batch => (batch = { id: ++batches, tabs: [], tab });
/** Ends it, with what's left of it in each tab made one step to undo. */
export function endBatch(b: Batch) {
  if (batch === b) batch = null;
  for (const { undo } of allStacks()) {
    const last = undo.at(-1);
    if (last?.batch !== b.id) continue;
    while (undo.at(-2)?.batch === b.id) {
      const later = undo.pop()!, step = undo.at(-1)!;
      // The later one goes back first, and a name it gives back is what the one before it knows the variable by.
      if (later.shared) renameShared(step, later.shared);
      const ops = [...(later.shared ?? []), ...(step.shared ?? [])];
      if (ops.length) step.shared = ops;
    }
    delete undo.at(-1)!.batch;
  }
}
export function pushStep(undo: UndoStep[], text: string, sharing?: SharedOp[]) {
  undo.push({ text, shared: sharing, ...(batch ? { batch: batch.id } : {}) });
  if (undo.length > 200) undo.shift();
  batch?.tabs.push(batch.tab());
}

/** The Part Studios that aren't open, as tabs.ts knows them. It fills this in, as it depends on doc.ts. */
export interface Studio { id: string; name: string; text: string; put: (text: string) => void }
/** An assembly or a drawing, when that's what's open: why it can't change just now, and what it does once a shared variable has. */
export interface Outside { midway: () => string | null; follow: (undoing: SharedOp[]) => Promise<void> }
export const studios = { others: (): Studio[] => [], here: () => 'This Part Studio', outside: (): Outside | null => null };
/** The assemblies, whose mates and named positions can use shared variables. The assembly code fills this in. */
export const assemblies = { using: (_name: string): { id: string; name: string }[] => [], renamed: (_from: string, _to: string) => {}, /** Before parts change with them: what each mate is on is made sure of, for assemblies kept before that was. */ remember: async () => {} };

// Expressions, read as the kernel reads them: a number may have an exponent, and a name before a bracket is a function.
const TOKEN = /[\d.](?:[eE][+-]?|[\d.])*|([\p{Alphabetic}_][\p{Alphabetic}\p{N}_]*)(?=(\s*\()?)/gu;
export const validName = (name: string) => /^[\p{Alphabetic}_][\p{Alphabetic}\p{N}_]*$/u.test(name);
export function namesIn(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return [...value.matchAll(TOKEN)].filter((m) => m[1] && !m[2]).map((m) => m[1]);
}
export const renameIn = (value: string, from: string, to: string) => value.replace(TOKEN, (all, name, call) => (name === from && !call ? to : all));

/** Fields whose text is a word or a name of something in the model, not an expression. */
const WORDS = new Set(['type', 'name', 'mode', 'side', 'plane', 'plane_type', 'on_plane', 'face', 'on_face', 'keep_to_face', 'axis', 'axis_of', 'edges', 'edge', 'bend_edges', 'part', 'region', 'vertex', 'point',
  'shape', 'alignment', 'corner', 'corner_relief', 'bend_relief', 'relief', 'kind', 'position', 'moves', 'tool', 'keep', 'keep_tool', 'style', 'fit', 'hand', 'end', 'direction', 'operation', 'orientation', 'reference', 'neutral',
  'up_to_face', 'up_to_part', 'a', 'b', 'about', 'what', 'of', 'from', 'to', 'text', 'font', 'format', 'units', 'sha256', 'bend']);
/** Fields that list such names. A list inside one is a place, with expressions. */
const LISTS = new Set(['faces', 'between', 'ends', 'bodies', 'open', 'points', 'planes', 'regions', 'picked_regions', 'edges', 'any', 'both', 'free', 'of']);

type Path = (string | number)[];
type EachFn = (e: string, path: Path) => string;
/** Goes through every expression in a feature, or a tool's arguments, putting back what `fn` makes of each. It's told where each is too. */
export function eachExpression(node: any, fn: EachFn, path: Path = []) {
  for (const [k, v] of Object.entries(node)) {
    // What the app keeps is no concern of the kernel's.
    if (k === 'app') continue;
    if (typeof v === 'string') {
      const word = WORDS.has(k) || (k === 'size' && node.type === 'hole') || (k === 'start' && (node.type === 'loft' || (node.type === undefined && 'sketch' in node)));
      if (!word) node[k] = fn(v, [...path, k]);
    } else if (Array.isArray(v)) eachInList(v, LISTS.has(k), fn, [...path, k]);
    else if (v && typeof v === 'object') eachExpression(v, fn, [...path, k]);
  }
}
function eachInList(list: any[], names: boolean, fn: EachFn, path: Path) {
  list.forEach((v, i) => {
    if (typeof v === 'string') {
      if (!names) list[i] = fn(v, [...path, i]);
    } else if (Array.isArray(v)) eachInList(v, false, fn, [...path, i]);
    else if (v && typeof v === 'object') eachExpression(v, fn, [...path, i]);
  });
}

/** Every name the expressions in a tool's arguments use. */
export function namesUsed(args: object, into = new Set<string>()) {
  eachExpression(args, (e) => {
    for (const n of namesIn(e)) into.add(n);
    return e;
  });
  return into;
}
/** Goes through the expressions in a promise the model is checked for, its limits and where a travel goes from and to, as `eachExpression` does. */
export function eachLimit(c: any, fn: (e: string) => string) {
  for (const k of ['least', 'most']) if (typeof c?.[k] === 'string') c[k] = fn(c[k]);
  if (Array.isArray(c?.box)) c.box = c.box.map((v: unknown) => (typeof v === 'string' ? fn(v) : v));
  if (c?.over?.mate) for (const k of ['from', 'to']) if (typeof c.over[k] === 'string') c.over[k] = fn(c.over[k]);
}
export function limitNames(checks: unknown, into = new Set<string>()) {
  // On a copy, as these may be the page's own.
  if (Array.isArray(checks)) for (const c of JSON.parse(JSON.stringify(checks))) eachLimit(c, (e) => { for (const n of namesIn(e)) into.add(n); return e; });
  return into;
}
/** Every name a document's features, own variables and promises use. */
function namesUsedBy(d: any) {
  const used = new Set<string>();
  for (const f of d.features ?? []) namesUsed(f, used);
  for (const p of d.parameters ?? []) for (const n of namesIn(p.value)) used.add(n);
  return limitNames(d.app?.checks, used);
}

/** The parameters of a document that are copies of shared variables. */
export function copiesIn(d: any): string[] {
  const list = d?.app?.shared;
  return Array.isArray(list) ? list.filter((n) => (d.parameters ?? []).some((p: any) => p.name === n)) : [];
}
/** The copies nothing in the document uses any more. */
export function unusedCopies(d: any): string[] {
  const copies = copiesIn(d);
  if (!copies.length) return copies;
  const used = namesUsedBy(d);
  return copies.filter((n) => !used.has(n));
}
/** The app data with these named as copies. */
export function appNaming(app: any, copies: string[]) {
  const { shared: _, ...rest } = JSON.parse(JSON.stringify(app ?? {}));
  const out = copies.length ? { ...rest, shared: copies } : rest;
  return Object.keys(out).length ? out : undefined;
}
function setCopies(d: any, copies: string[]) {
  const app = appNaming(d.app, copies);
  if (app) d.app = app;
  else delete d.app;
}
const written = (d: any) => JSON.stringify(d, null, 2);

/** Whether a text can have anything to do with these variables, without reading it. */
const mayUse = (text: string, list: { name: string }[]) => text.includes('"shared"') || list.some((v) => text.includes(v.name));

/**
 * A document's text brought up to date with the shared variables: the ones it uses are in it, with their values as they
 * are now, and no others. One that isn't shared any more becomes the Part Studio's own, with the value it had. The same
 * text comes back when nothing differs.
 */
export function upToDate(text: string, list = shared()): string {
  if (!mayUse(text, list)) return text;
  const d = JSON.parse(text);
  const marked: string[] = Array.isArray(d.app?.shared) ? d.app.shared : [];
  const used = namesUsedBy(d);
  let changed = false;
  const copies: string[] = [];
  const parameters = (d.parameters ?? []).filter((p: any) => {
    if (!marked.includes(p.name)) return true;
    const v = list.find((x) => x.name === p.name);
    if (!v) return true;
    if (!used.has(p.name)) return false;
    copies.push(p.name);
    if (p.value !== v.now) {
      p.value = v.now;
      changed = true;
    }
    return true;
  });
  for (const v of list) {
    if (!used.has(v.name) || parameters.some((p: any) => p.name === v.name)) continue;
    parameters.push({ name: v.name, value: v.now });
    copies.push(v.name);
  }
  if (!changed && parameters.length === (d.parameters ?? []).length && copies.length === marked.length) return text;
  d.parameters = parameters;
  setCopies(d, copies);
  return written(d);
}

/** The text with one of its own variables made a copy of the shared one of that name. What's written about it is the shared one's then. */
export function madeCopy(text: string, name: string): string {
  const d = JSON.parse(text);
  if (d.app?.variable_notes) {
    delete d.app.variable_notes[name];
    if (!Object.keys(d.app.variable_notes).length) delete d.app.variable_notes;
  }
  setCopies(d, [...copiesIn(d).filter((n) => n !== name), name]);
  return written(d);
}

/**
 * A Part Studio from a file, for this document. A copy stays one only if the variable is shared here with the same value;
 * otherwise it's the Part Studio's own, so the file opens as it was saved. `differ` are those with another value here.
 */
export function adopted(text: string): { text: string; differ: string[] } {
  if (!text.includes('"shared"')) return { text: upToDate(text), differ: [] };
  const d = JSON.parse(text);
  const copies = copiesIn(d);
  const same = copies.filter((n) => sharedByName(n)?.now === d.parameters.find((p: any) => p.name === n).value);
  setCopies(d, same);
  return { text: upToDate(written(d)), differ: copies.filter((n) => !same.includes(n) && sharedByName(n)) };
}

/** The text with a shared variable under another name, wherever it's used, or the same text if it isn't. */
function renamedOne(text: string, from: string, to: string): string {
  if (!text.includes('"shared"') || !text.includes(from)) return text;
  const d = JSON.parse(text);
  const copies = copiesIn(d);
  if (!copies.includes(from) || d.parameters.some((p: any) => p.name === to)) return text;
  const fn = (e: string) => renameIn(e, from, to);
  for (const f of d.features ?? []) {
    eachExpression(f, fn);
    // What an extrude's dialog had in its boxes.
    if (f.app?.dialog) eachExpression(f.app.dialog, fn);
  }
  for (const p of d.parameters) if (typeof p.value === 'string') p.value = fn(p.value);
  for (const c of d.app.checks ?? []) eachLimit(c, fn);
  for (const c of d.app.configurations ?? []) for (const [k, v] of Object.entries(c.values ?? {})) if (typeof v === 'string') c.values[k] = fn(v);
  // It goes last, where the kernel puts a new one.
  const { value } = d.parameters.find((p: any) => p.name === from);
  d.parameters = [...d.parameters.filter((p: any) => p.name !== from), { name: to, value }];
  setCopies(d, copies.map((n) => (n === from ? to : n)));
  return written(d);
}
/** The text as these changes leave its names. */
export const renamed = (text: string, ops: SharedOp[]) => ops.reduce((t, o) => (isRename(o) ? renamedOne(t, o.rename, o.to) : t), text);

function renameShared(s: UndoStep, ops: SharedOp[]) {
  for (const o of ops.filter(isRename)) {
    const name = (n: string) => (n === o.rename ? o.to : n);
    const value = (v: Value | null) => (typeof v === 'string' ? renameIn(v, o.rename, o.to) : v);
    s.shared = s.shared?.map((x) => (isFolders(x) ? { folders: nameChanged(x.folders, o.rename, o.to), was: nameChanged(x.was, o.rename, o.to) } : isRename(x) ? { rename: name(x.rename), to: name(x.to) } : isNote(x) ? { ...x, note: name(x.note) } : { name: name(x.name), from: value(x.from), to: value(x.to) }));
  }
}
/** Steps of undo keep to the names there are now, so that going back to one finds the variable it means. */
export function renameSteps(ops: SharedOp[]) {
  for (const s of allStacks().flatMap((x) => [...x.undo, ...x.redo])) {
    s.text = renamed(s.text, ops);
    renameShared(s, ops);
  }
}

/** What undoes these changes. */
export const inverse = (ops: SharedOp[]): SharedOp[] => ops.map((o) => (isFolders(o) ? { folders: o.was, was: o.folders } : isNote(o) ? { note: o.note, from: o.to, to: o.from } : isRename(o) ? { rename: o.to, to: o.rename } : { name: o.name, from: o.to, to: o.from })).reverse();

/** The list after some changes, not yet worked out, or an error in words for whoever asked. */
export function applied(list: Shared[], ops: SharedOp[]): { name: string; value: Value }[] {
  let out: { name: string; value: Value }[] = list.map(({ name, value }) => ({ name, value }));
  const free = (name: string) => {
    if (!validName(name)) throw new Error(`“${name}” can’t be a variable’s name. Use letters, digits and _, and no digit first.`);
    if (out.some((v) => v.name === name)) throw new Error(`${name} is shared already.`);
  };
  for (const o of ops) {
    if (isAside(o)) continue;
    if (isRename(o)) {
      if (!out.some((v) => v.name === o.rename)) throw new Error(`${o.rename} isn’t shared any more.`);
      free(o.to);
      out = out.map((v) => ({ name: v.name === o.rename ? o.to : v.name, value: typeof v.value === 'string' ? renameIn(v.value, o.rename, o.to) : v.value }));
      continue;
    }
    const now = out.find((v) => v.name === o.name);
    if ((now?.value ?? null) !== o.from) throw new Error(now ? `${o.name} has been changed since, so it stays ${now.value}.` : `${o.name} isn’t shared any more.`);
    if (o.to === null) out = out.filter((v) => v.name !== o.name);
    else if (now) out = out.map((v) => (v.name === o.name ? { name: v.name, value: o.to! } : v));
    else {
      free(o.name);
      out.push({ name: o.name, value: o.to });
    }
  }
  for (const v of out) {
    const wrong = typeof v.value === 'string' ? unitProblem(v.value) : null;
    if (wrong) throw new Error(wrong);
    for (const n of namesIn(v.value)) {
      if (n === 'pi' || out.some((x) => x.name === n)) continue;
      throw new Error(list.some((x) => x.name === n) ? `${n} can’t be removed while the shared ${v.name} uses it.` : `${v.name} uses ${n}, which isn’t shared. A shared variable can only use other shared ones.`);
    }
  }
  return out;
}

/** An engine with nothing in it, for working out expressions the kernel's way. Made when there's first one to work out. */
let scratch: Engine | null = null;

let scratchTail: Promise<unknown> = Promise.resolve();
/** What variables come to, or the kernel's reason why they can't be. Those a value uses go in before it. */
export async function evaluate(list: { name: string; value: Value }[]): Promise<Map<string, number>> {
  if (list.every((v) => typeof v.value === 'number')) return new Map(list.map((v) => [v.name, v.value as number]));
  // One at a time, as they share an engine.
  const run = scratchTail.then(() => evaluateNow(list));
  scratchTail = run.catch(() => {});
  return run;
}
async function evaluateNow(list: { name: string; value: Value }[]): Promise<Map<string, number>> {
  const e = (scratch ??= new Engine());
  try {
    await e.call('document_new');
    let left = list.slice();
    while (left.length) {
      const next = left.find((v) => !namesIn(v.value).some((n) => left.some((x) => x.name === n)));
      if (!next) throw new Error(`${left.map((v) => v.name).join(', ')}: these can’t be worked out, as they use each other.`);
      const r = await e.call('parameter_set', { name: next.name, value: next.value });
      if (!r.ok) throw new Error(plainUnits(r.text).replace(/^invalid input: /i, ''));
      left = left.filter((v) => v !== next);
    }
    return new Map(Object.entries(await e.env()));
  } catch (x) {
    if (x instanceof EngineCrash) {
      e.dispose();
      scratch = null;
    }
    throw x;
  }
}

/** What each of these expressions comes to with the values of the names they use, or null for one that can't be worked out. */
export function valuesWith(expressions: string[], env: Record<string, number>): Promise<(number | null)[]> {
  const run = scratchTail.then(async () => {
    const e = (scratch ??= new Engine()), out: (number | null)[] = expressions.map(() => null);
    let free = 'value_';
    while (Object.keys(env).some((n) => n.startsWith(free))) free += '_';
    try {
      await e.call('document_new');
      if (Object.keys(env).length) await e.call('parameter_set', { values: env });
      const done: number[] = [];
      // All at once, and by halves where one of them is refused.
      const set = async (list: number[]): Promise<void> => {
        if (!list.length) return;
        const r = await e.call('parameter_set', { values: Object.fromEntries(list.map((i) => [`${free}${i}`, expressions[i]])) });
        if (r.ok) done.push(...list);
        else if (list.length > 1) for (const half of [list.slice(0, list.length >> 1), list.slice(list.length >> 1)]) await set(half);
      };
      await set(expressions.map((_, i) => i));
      const now = await e.env();
      for (const i of done) { const v = now[`${free}${i}`]; if (Number.isFinite(v)) out[i] = v; }
    } catch (x) {
      if (!(x instanceof EngineCrash)) throw x;
      e.dispose();
      scratch = null;
    }
    return out;
  });
  scratchTail = run.catch(() => {});
  return run;
}

/** What expressions of the shared variables come to now, or for one that can't be worked out, why. */
export async function workOut(expressions: string[], list = shared()): Promise<Map<string, number | { why: string }>> {
  const out = new Map<string, number | { why: string }>();
  let free = 'value';
  const known = new Map(list.map((v) => [v.name, v.now]));
  while (known.has(free)) free += '_';
  for (const e of new Set(expressions)) {
    const wrong = unitProblem(e);
    if (wrong) {
      out.set(e, { why: wrong });
      continue;
    }
    const names = [...new Set(namesIn(e))].filter((n) => n !== 'pi');
    const gone = names.find((n) => !known.has(n));
    if (gone) {
      out.set(e, { why: `${gone} isn’t a shared variable.` });
      continue;
    }
    try {
      const now = (await evaluate([...names.map((n) => ({ name: n, value: known.get(n)! })), { name: free, value: e }])).get(free)!;
      out.set(e, Number.isFinite(now) ? now : { why: 'It doesn’t come to a number.' });
    } catch (x) {
      out.set(e, { why: (x as Error).message });
    }
  }
  return out;
}

/** Whether a document has a variable of its own that uses one of the copies in it, and so may refuse a value. */
export function ownUsesCopies(d: any) {
  const copies = copiesIn(d);
  return (d.parameters ?? []).some((p: any) => namesIn(p.value).some((n) => copies.includes(n)));
}

/** The names of the Part Studios and assemblies that use a shared variable, the open Part Studio by its text. */
export function usersOf(name: string, here: string): string[] {
  const uses = (text: string) => text.includes('"shared"') && copiesIn(JSON.parse(text)).includes(name);
  return [...(uses(here) ? [studios.here()] : []), ...studios.others().filter((s) => uses(s.text)).map((s) => s.name), ...assemblies.using(name).map((t) => t.name)];
}
/** The shared variables whose values use one, and those that use them in turn if `all` are asked for. */
export function variablesUsing(name: string, all = false): string[] {
  const out = new Set<string>();
  const add = (of: string) => { for (const v of shared()) if (namesIn(v.value).includes(of)) out.add(v.name); };
  add(name);
  // A set goes on to what's added to it on the way.
  if (all) for (const n of out) add(n);
  return [...out];
}
