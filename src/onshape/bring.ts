import type { Engine } from '../engine/client';
import { enginesAtMost } from '../engine/cores';
import { buildersAtMost, inLanes } from '../engine/lanes';
import { makeReady } from '../documents/ready';
import { loadStudio, stillStudio, type StudioParts } from '../assembly/parts';
import { changeShared } from '../store/doc';
import { session } from '../sketch/controller';
import { dialogOpen } from '../ui/focus';
import { newId } from '../store/folders';
import { activeTab, activeTabId, addMade, assemblyHooks, deleteTabs, drawingHooks, going, nextTabId, tabById, tabs, tabsSettled, type Tab } from '../store/tabs';
import { madeCopy, sharedByName, sharedFolders, upToDate, type Value } from '../store/variables';
import { convertAssembly, usedBy, wantedBy, type AssemblyHere, type PartHere } from './assembly';
import { convertStudio } from './convert';
import type { Fault } from './faults';
import type { Run } from './job';
import type { Places } from './places';
import { errorsIn, isEmpty, opener, setBrought, summary, type Brought } from './open';
import { countedParts, type Maker } from './ids';
import { bodiesPicked, matchParts, type Found, type Wanted } from './parts';
import { shapeOf, type Piece, type TabThere } from './project';
import type { Json } from './sketch';
import { borrowed, readVariables, withVariables } from './variables';

/**
 * A whole document out of the answers that are saved, with no call. It can be done again at any time, as when a later
 * version of the app brings more over. What's here already isn't touched: only empty tabs give way.
 */

/**
 * Which folders a tab is in, outermost first, by its id. Onshape's documentation has the groups but not what a tab in one
 * is called, so whatever says the id of a tab there is counts as it, and whatever has a list of things as a folder.
 */
export function foldersOf(answer: Json, ids: Iterable<string>): Map<string, string[]> {
  const out = new Map<string, string[]>(), tabs = new Set(ids);
  const walk = (v: Json, path: string[]) => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, path));
    if (!v || typeof v !== 'object') return;
    const id = Object.values(v).find((x): x is string => typeof x === 'string' && tabs.has(x));
    if (id !== undefined) { if (!out.has(id)) out.set(id, path); return; }
    const name = v.groupName ?? v.name, inner = typeof name === 'string' && name.trim() ? [...path, name.trim()] : path;
    for (const x of Object.values(v)) if (x && typeof x === 'object') walk(x, inner);
  };
  walk(answer?.folders, []);
  return out;
}

/** Whether everything here is empty, so that the import can have the document to itself. */
export const nothingHere = () => tabs().every(isEmpty);

/** Something that's half done, which the shared variables can't change under. */
const midway = () => {
  if (session()) return 'the sketch is finished';
  if (dialogOpen()) return 'the dialog is closed';
  const kind = activeTab()?.kind, hooks = kind === 'assembly' ? assemblyHooks : kind === 'drawing' ? drawingHooks : null;
  return hooks?.midway() ? 'what’s open is finished' : null;
};
/** How much of the time goes to building the Part Studios, and to reading their parts. Assemblies are the rest. */
const BUILT = 0.72, READ = 0.94;

/** Only some of its Part Studios: into which folder here they go, and how far the job is already. */
export interface Only { into: string | null; from: number }

/**
 * Everything is made out of sight and added at the end, all at once, as the person may be at work in any tab by then.
 * `places` has the folders the person chose. Without them they're as in Onshape.
 */
export async function bringProject(list: TabThere[], pieces: Piece[], textOf: (p: Piece) => Promise<string | null>, whole: Run, places: Places | undefined, only?: Only) {
  const from = only?.from ?? 0, run: Run = { ...whole, say: (step, name, part) => whole.say(step, name, from + (1 - from) * part) };
  setBrought([]);
  const results: Brought[] = [];
  const text = async (p: Piece | undefined) => (p?.when ? await textOf(p) : null);
  const of = (sort: Piece['sort']) => pieces.filter((p) => p.sort === sort), eid = (p: Piece) => p.what.eid!;
  const json = async (p: Piece | undefined): Promise<Json | null> => { const t = await text(p); try { return t ? JSON.parse(t) : null; } catch { return null; } };
  const error = (name: string, why: string) => results.push({ name, done: 0, total: 0, notes: [], error: why });
  await tabsSettled();
  const before = tabs().map((t) => t.id);

  // ----- Variables -----
  run.say('Reading what’s saved', '', 0);
  const given: { eid: string; name: string; text: string }[] = [];
  for (const p of of('variables')) { const t = await text(p); if (t) given.push({ eid: eid(p), name: p.name, text: t }); }
  const { studios: variableStudios, known } = readVariables(given);
  // One that's shared here already with another value stays as it is, and the Part Studios keep their own.
  const differs = (n: string) => { const s = sharedByName(n); return !!s && Math.abs(s.now - known.get(n)!) > 1e-9; };
  const share = async (): Promise<Set<string>> => {
  const clash = new Set([...known.keys()].filter(differs));
  // For single ones just the variables they use come, and what those are worked out from.
  const used = new Set([...uses.values()].flat());
  if (only) for (let n = -1; n !== used.size;) {
    n = used.size;
    for (const v of variableStudios.flatMap((s) => s.variables)) if (used.has(v.name) && typeof v.value === 'string') for (const [w] of v.value.matchAll(/[A-Za-z_]\w*/g)) if (known.has(w)) used.add(w);
  }
  const wants = (name: string) => !only || used.has(name);
  const set: Record<string, Value> = {}, notes: Record<string, string> = {};
  for (const s of variableStudios) for (const v of s.variables) {
    if (!wants(v.name)) continue;
    if (clash.has(v.name)) { s.notes.push({ feature: v.name, what: `is shared here already with another value, ${sharedByName(v.name)!.now}. The imported Part Studios keep their own` }); continue; }
    if (sharedByName(v.name)) continue;
    // What it's worked out from has to be the same one here.
    set[v.name] = typeof v.value === 'string' && [...clash].some((n) => new RegExp(`\\b${n}\\b`).test(v.value as string)) ? v.now : v.value;
    if (v.note) notes[v.name] = v.note;
  }
  let shares = true;
  if (Object.keys(set).length) {
    const folders = variableStudios.map((s) => ({ id: newId(), name: s.name, items: s.variables.filter((v) => v.name in set).map((v) => v.name) })).filter((f) => f.items.length);
    try { await changeShared({ set, notes, folders: [...sharedFolders(), ...folders] }); } catch (e) { shares = false; error('Variables', `They couldn’t be shared, so each Part Studio has its own. ${(e as Error).message}`); }
  }
  if (!only) results.unshift(...variableStudios.map((s): Brought => ({ name: s.name, kind: 'variables', done: s.variables.length, total: s.variables.length + s.notes.filter((n) => /can’t be/.test(n.what)).length, notes: s.notes })));
  return shares ? new Set([...known.keys()].filter((n) => !clash.has(n))) : new Set();
  };

  // ----- Part Studios -----
  const uses = new Map<string, string[]>(), texts = new Map<string, string>(), answers = new Map<string, string>(), sure = new Map<string, Record<string, string>>(), lines = new Map<string, Brought>();
  // They're built in engines of their own, so that what's open stays as it is.
  // Several at once, as none needs another: each lane has an engine to itself.
  const studios = of('studios'), given0 = await Promise.all(studios.map(text));
  // A longer answer takes longer, about by as much.
  const long = given0.map((t) => t?.length ?? 0), all = long.reduce((a, b) => a + b, 0) || 1;
  const lineAt: Brought[] = [], built = studios.map(() => 0), busy = new Set<number>();
  let ready = 0;
  const far = () => run.say(`Part Studios, ${ready} of ${studios.length} built`, [...busy].map((i) => studios[i].name).join(', '), (BUILT * built.reduce((sum, x, i) => sum + x * long[i], 0)) / all);
  const build = async (i: number, engine: Engine) => {
    const p = studios[i], at = (x: number) => { built[i] = Math.max(built[i], x); far(); };
    const failed = (why: string) => { lineAt[i] = { name: p.name, done: 0, total: 0, notes: [], error: why }; };
    const answer = given0[i];
    if (!answer) { failed('It hasn’t been fetched yet.'); return; }
    try {
      const parsed = JSON.parse(answer), names = Array.isArray(parsed?.features) ? borrowed(parsed) : [], have = names.filter((n) => known.has(n));
      // Its finished shapes, if they were fetched, tell which things its features mean. It does without them too.
      const its = shapeOf(answer, eid(p), p.what), shapes = its && (await textOf({ ...p, what: its }).catch(() => null));
      const c = await convertStudio(have.length ? JSON.stringify(withVariables(parsed, have, known)) : answer, (tool, args) => engine.call(tool, args), shapes, at);
      const gone = names.filter((n) => !known.has(n));
      texts.set(eid(p), c.text);
      uses.set(eid(p), have);
      answers.set(eid(p), answer);
      sure.set(eid(p), c.bodies);
      const line: Brought = { name: p.name, missing: errorsIn(c.faults), done: c.done - have.length, total: c.total - have.length, notes: [...(gone.length ? [{ feature: gone.map((n) => `#${n}`).join(', '), what: `${gone.length === 1 ? 'is' : 'are'} used and not assigned in it, and ${of('variables').some((v) => !v.when) ? 'may be in a Variable Studio that hasn’t been fetched' : 'no Variable Studio here has a value'}` }] : []), ...c.notes] };
      lines.set(eid(p), line);
      lineAt[i] = line;
    } catch (e) {
      run.go();
      failed((e as Error).message);
    }
  };
  // The longest first, so that none of them is left to be waited for alone at the end.
  const order = studios.map((_, i) => i).sort((a, b) => long[b] - long[a]);
  await inLanes(order, buildersAtMost(), () => run.engine(), async (i, engine) => {
    busy.add(i);
    far();
    try { await build(i, engine); } finally { busy.delete(i); }
    ready++;
    built[i] = 1;
    far();
  }, (engine) => engine.dispose());
  results.push(...lineAt);

  // ----- Tabs, in Onshape's order and folders -----
  const definitions = new Map<string, Json>();
  for (const p of of('assemblies')) {
    const d = await json(p);
    if (d?.rootAssembly) definitions.set(eid(p), d);
    else error(p.name, p.when ? 'What Onshape gave for it isn’t an assembly the app understands.' : 'It hasn’t been fetched yet.');
  }
  const [folders] = of('folders'), theirs = foldersOf(await json(folders), list.map((t) => t.id)), inFolders = places ? new Map(Object.entries(places.of)) : theirs, made = new Map<string, string>(), data = new Map<string, string>();
  if (folders?.when && !places && !theirs.size) error('The folders', 'What Onshape gave for them isn’t understood here, so the tabs are in one row.');
  for (const t of list) if (texts.has(t.id) || definitions.has(t.id)) made.set(t.id, nextTabId());

  // ----- The parts, where assemblies need them -----
  const wanted = new Map<string, Wanted[]>(), parts = new Map<string, { studio: StudioParts; found: Map<string, Found>; makers: Map<string, Maker> } | { why: string }>();
  for (const d of definitions.values()) wantedBy(d, wanted);
  const needed = [...wanted.keys()].filter((e) => texts.has(e));
  let readSoFar = 0;
  await inLanes([...needed].sort((a, b) => texts.get(b)!.length - texts.get(a)!.length), enginesAtMost(), () => null, async (e) => {
    const line = lines.get(e)!, tab = made.get(e)!;
    run.say(`Reading the parts, ${readSoFar} of ${needed.length}`, line.name, BUILT + ((READ - BUILT) * readSoFar) / needed.length);
    try {
      const studio = await loadStudio(tab, texts.get(e)!);
      if (studio.error) throw new Error(studio.error);
      const picked = await bodiesPicked(answers.get(e)!, texts.get(e)!), makers = countedParts(answers.get(e)!, texts.get(e)!, wanted.get(e)!.map((w) => w.partId), sure.get(e) ?? {}, picked.by);
      const found = matchParts(studio, wanted.get(e)!, sure.get(e), picked.bodies, line.done === line.total, makers, texts.get(e)!);
      // The assemblies have the parts' names, and a Part Studio's own answer doesn't.
      const doc = JSON.parse(texts.get(e)!), called: Record<string, Json> = { ...doc.app?.parts };
      for (const w of wanted.get(e)!) {
        const f = found.get(w.partId), p = f && studio.parts.find((x) => x.kernel === f.kernel);
        if (!p || !w.name) continue;
        called[p.kernel] = { ...called[p.kernel], name: w.name };
        p.label = w.name;
      }
      if (found.size) {
        const now = JSON.stringify({ ...doc, app: { ...doc.app, parts: called } }, null, 2);
        texts.set(e, now);
        parts.set(e, { studio: stillStudio(tab, now) ?? studio, found, makers });
      } else parts.set(e, { studio, found, makers });
      const guessed = wanted.get(e)!.filter((w) => found.get(w.partId)?.guessed).map((w) => w.name);
      if (guessed.length) line.notes = [...line.notes, { feature: guessed.join(', '), what: `${guessed.length === 1 ? 'was' : 'were'} only told by the order things were made in, by where the assemblies’ mates are, or by being the one part there. Check ${guessed.length === 1 ? 'it' : 'them'} in the assemblies` }];
    } catch (x) {
      run.go();
      parts.set(e, { why: `wasn’t placed, as ${line.name} can’t be built here` });
      line.notes = [...line.notes, { feature: line.name, what: `can’t be built: ${(x as Error).message.replace(/\.$/, '')}` }];
    }
    readSoFar++;
  });
  const nameOf = (e: string) => list.find((t) => t.id === e)?.name;
  const part = (e: string, id: string): PartHere | { why: string } => {
    const there = parts.get(e);
    if (!there) return { why: nameOf(e) ? `wasn’t placed, as ${nameOf(e)} isn’t here` : 'wasn’t placed, as its Part Studio isn’t in the document’s list' };
    if ('why' in there) return there;
    const f = there.found.get(id), p = f && there.studio.parts.find((x) => x.kernel === f.kernel);
    const m = p ? null : there.makers.get(id);
    if (m && !m.split) {
      const n = there.studio.parts.filter((x) => x.body.split('.')[0] === m.here).length;
      if (!n) return { why: `wasn’t placed, as “${m.name}” in ${nameOf(e)}, which makes it, isn’t built here yet` };
      if (n < m.all.length) return { why: `wasn’t placed, as “${m.name}” in ${nameOf(e)} makes only ${n} of its ${m.all.length} parts here` };
    }
    if (m && !m.here) return { why: `wasn’t placed, as “${m.name}” in ${nameOf(e)}, which makes it, isn’t built here yet` };
    // With no part left that nothing else is, it's one that isn't built. Otherwise it may be one of those.
    if (!p) return { why: there.studio.parts.length > there.found.size ? `wasn’t placed, as it can’t be told which part of ${nameOf(e)} it is` : `wasn’t placed, as it isn’t built in ${nameOf(e)} yet` };
    return { tab: made.get(e)!, body: p.body, label: p.label, part: p };
  };

  // ----- Assemblies, those that are used in others first -----
  const done = new Map<string, AssemblyHere | null>();
  const assemble = async (e: string): Promise<void> => {
    if (done.has(e)) return;
    done.set(e, null);
    const d = definitions.get(e);
    if (!d) return;
    for (const inner of new Set(usedBy(d))) if (inner !== e) await assemble(inner);
    const name = nameOf(e)!, tab = made.get(e)!;
    const nth = [...done.keys()].filter((k) => definitions.has(k)).length;
    run.say(`Assembly ${nth} of ${definitions.size}`, name, READ + ((1 - READ) * (nth - 1)) / definitions.size);
    try {
      const c = convertAssembly(d, { part, assembly: (x) => done.get(x) ?? null });
      data.set(e, JSON.stringify(c.data));
      done.set(e, { tab, name, data: c.data, made: c });
      const joints = c.data.mates.filter((m) => !m.id.includes('/')).length;
      results.push({ name, kind: 'assembly', missing: errorsIn(c.data.onshape?.faults as Fault[] ?? []), done: c.placed, total: c.parts, mates: joints, notes: c.notes });
    } catch (x) {
      error(name, `It couldn’t be put together. ${(x as Error).message}`);
    }
  };
  for (const e of definitions.keys()) await assemble(e);

  // ----- Into the document -----
  if (!made.size) { setBrought(results); throw new Error('None of it could be read.'); }
  // A sketch or a dialog that's open is finished first, as the variables change every Part Studio that has them.
  if (only ? [...uses.values()].some((l) => l.length) : known.size) for (let why = midway(); why; why = midway()) {
    run.say('Everything is built', `It comes in once ${why}`, 1);
    await new Promise((r) => setTimeout(r, 400));
  }
  run.say('Adding it to the document', '', 1);
  const shared = await share();
  for (const [e, had] of uses) {
    const other = only ? had.filter(differs) : [];
    if (other.length) lines.get(e)!.notes = [{ feature: other.join(', '), what: `${other.length === 1 ? 'has' : 'have'} another value than the shared one here, and it keeps its own` }, ...lines.get(e)!.notes];
    let now = texts.get(e)!;
    for (const n of had) if (shared.has(n)) now = madeCopy(now, n);
    now = upToDate(now);
    if (now === texts.get(e)) continue;
    // Which of its variables are shared makes no difference to its parts.
    stillStudio(made.get(e)!, now);
    texts.set(e, now);
  }
  // Only what's still empty by now gives way, and never the tab that's on show.
  const own = !only && nothingHere(), tabsMade: (Tab & { text?: string })[] = [], folderTabs = new Map<string, string>(), names = new Set(tabs().map((t) => t.name));
  const folder = (name: string, parent: string | null) => {
    // Single ones brought over one after another meet in the same folder.
    const there = only && tabs().find((t) => t.kind === 'folder' && t.name === name && t.parent === parent);
    if (there) return there.id;
    const id = nextTabId(); tabsMade.push({ id, kind: 'folder', name, parent });
    return id;
  };
  let top: string | null = only?.into ?? null;
  if (!own && !only) {
    let name = 'From Onshape';
    for (let n = 2; names.has(name); n++) name = `From Onshape ${n}`;
    top = folder(name, null);
  }
  for (const t of list) {
    const id = made.get(t.id);
    if (!id) continue;
    let parent = top;
    const path = inFolders.get(t.id) ?? [];
    path.forEach((name, i) => {
      const key = JSON.stringify(path.slice(0, i + 1));
      parent = folderTabs.get(key) ?? folder(name, parent);
      folderTabs.set(key, parent);
    });
    const studio = texts.get(t.id);
    tabsMade.push({ id, kind: studio ? 'part-studio' : 'assembly', name: t.name, parent, text: studio ?? data.get(t.id) });
  }
  addMade(tabsMade);
  if (own) await deleteTabs(before.filter((id) => id !== activeTabId() && id !== going() && tabById(id) && isEmpty(tabById(id)!)), true);
  setBrought(results);
  void makeReady(tabsMade.flatMap((t) => (t.kind === 'folder' ? [] : [t.id])));

  // ----- What to look at, once it's asked for -----
  const inner = new Set([...definitions].flatMap(([e, d]) => usedBy(d).filter((x) => x !== e)));
  const first = [...definitions.keys()].filter((e) => !inner.has(e) && done.get(e)?.data.instances.length).sort((a, b) => done.get(b)!.made.placed - done.get(a)!.made.placed)[0] ?? list.find((t) => made.has(t.id))!.id;
  return { says: summary(results), open: opener(made.get(first)!, own ? activeTabId() : only ? (tabs().find((t) => t.id === activeTabId() && isEmpty(t))?.id ?? null) : null) };
}
