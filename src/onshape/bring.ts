import { loadStudio, stillStudio, type StudioParts } from '../assembly/parts';
import { parseAssembly } from '../assembly/model';
import { changeShared, storage } from '../store/doc';
import { newId } from '../store/folders';
import { activateTab, addQuietly, deleteTabs, fillQuietly, tabDocumentText, tabs, tabsSettled, type Tab } from '../store/tabs';
import { madeCopy, sharedByName, sharedFolders, type Value } from '../store/variables';
import { convertAssembly, usedBy, wantedBy, type AssemblyHere, type PartHere } from './assembly';
import { convertStudio } from './convert';
import { setBrought, type Brought } from './open';
import { countedParts, type Maker } from './ids';
import { bodiesPicked, matchParts, type Found, type Wanted } from './parts';
import { Engine } from '../engine/client';
import { shapeOf, type Piece, type TabThere } from './project';
import type { Json } from './sketch';
import { borrowed, readVariables, withVariables } from './variables';

/**
 * A whole document out of the answers that are saved, with no call. It can be done again at any time, as when a later
 * version of the app brings more over. What's here already isn't touched: only empty tabs give way.
 */

/** Which folders a tab is in, outermost first, by its id. Onshape's documentation has the groups but not what a tab in one is called. */
export function foldersOf(answer: Json): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const walk = (g: Json, path: string[]) => {
    for (const x of g?.groups ?? []) {
      const id = x?.elementId ?? x?.id;
      if (Array.isArray(x?.groups)) walk(x, [...path, String(x.groupName || 'Folder')]);
      else if (typeof id === 'string') out.set(id, path);
    }
  };
  walk(answer?.folders, []);
  return out;
}

const isEmpty = (t: Tab) => {
  if (t.kind === 'assembly') return !parseAssembly(storage.get(`schmishape.assembly.${t.id}`)).instances.length;
  if (t.kind !== 'part-studio') return false;
  const text = tabDocumentText(t.id);
  try { return !text || !JSON.parse(text).features?.length; } catch { return false; }
};
/** Whether everything here is empty, so that the import can have the document to itself. */
export const nothingHere = () => tabs().every(isEmpty);

export async function bringProject(list: TabThere[], pieces: Piece[], textOf: (p: Piece) => Promise<string | null>, progress: (what: string) => void): Promise<void> {
  const results: Brought[] = [];
  const text = async (p: Piece | undefined) => (p?.when ? await textOf(p) : null);
  const of = (sort: Piece['sort']) => pieces.filter((p) => p.sort === sort), eid = (p: Piece) => p.what.eid!;
  const json = async (p: Piece | undefined): Promise<Json | null> => { const t = await text(p); try { return t ? JSON.parse(t) : null; } catch { return null; } };
  const error = (name: string, why: string) => results.push({ name, done: 0, total: 0, notes: [], error: why });
  await tabsSettled();
  const empty = nothingHere() ? tabs().map((t) => t.id) : [];

  // ----- Variables -----
  progress('Reading the variables');
  const given: { eid: string; name: string; text: string }[] = [];
  for (const p of of('variables')) { const t = await text(p); if (t) given.push({ eid: eid(p), name: p.name, text: t }); }
  const { studios: variableStudios, known } = readVariables(given);
  // One that's shared here already with another value stays as it is, and the Part Studios keep their own.
  const differs = (n: string) => { const s = sharedByName(n); return !!s && Math.abs(s.now - known.get(n)!) > 1e-9; };
  const clash = new Set([...known.keys()].filter(differs));
  const set: Record<string, Value> = {}, notes: Record<string, string> = {};
  for (const s of variableStudios) for (const v of s.variables) {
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
  for (const s of variableStudios) results.push({ name: s.name, kind: 'variables', done: s.variables.length, total: s.variables.length + s.notes.filter((n) => /can’t be/.test(n.what)).length, notes: s.notes });

  // ----- Part Studios -----
  const texts = new Map<string, string>(), answers = new Map<string, string>(), sure = new Map<string, Record<string, string>>(), lines = new Map<string, Brought>();
  // An engine of its own to build them in, so that what's open stays as it is.
  const studios = of('studios'), engine = new Engine();
  for (const [i, p] of studios.entries()) {
    progress(`Part Studio ${i + 1} of ${studios.length}: ${p.name}`);
    const answer = await text(p);
    if (!answer) { error(p.name, 'It hasn’t been fetched yet.'); continue; }
    try {
      const parsed = JSON.parse(answer), names = Array.isArray(parsed?.features) ? borrowed(parsed) : [], have = names.filter((n) => known.has(n));
      // Its finished shapes, if they were fetched, tell which things its features mean. It does without them too.
      const its = shapeOf(answer, eid(p), p.what), shapes = its && (await textOf({ ...p, what: its }).catch(() => null));
      const c = await convertStudio(have.length ? JSON.stringify(withVariables(parsed, have, known)) : answer, (tool, args) => engine.call(tool, args), shapes);
      let made = c.text;
      if (shares) for (const n of have) if (!clash.has(n)) made = madeCopy(made, n);
      const gone = names.filter((n) => !known.has(n));
      texts.set(eid(p), made);
      answers.set(eid(p), answer);
      sure.set(eid(p), c.bodies);
      const line: Brought = { name: p.name, done: c.done - have.length, total: c.total - have.length, notes: [...(gone.length ? [{ feature: gone.map((n) => `#${n}`).join(', '), what: `${gone.length === 1 ? 'is' : 'are'} used and not assigned in it, and ${of('variables').some((v) => !v.when) ? 'may be in a Variable Studio that hasn’t been fetched' : 'no Variable Studio here has a value'}` }] : []), ...c.notes] };
      lines.set(eid(p), line);
      results.push(line);
    } catch (e) {
      error(p.name, (e as Error).message);
    }
  }
  engine.dispose();

  // ----- Tabs, in Onshape's order and folders -----
  const definitions = new Map<string, Json>();
  for (const p of of('assemblies')) {
    const d = await json(p);
    if (d?.rootAssembly) definitions.set(eid(p), d);
    else error(p.name, p.when ? 'What Onshape gave for it isn’t an assembly the app understands.' : 'It hasn’t been fetched yet.');
  }
  const [folders] = of('folders'), inFolders = foldersOf(await json(folders)), made = new Map<string, string>(), folderTabs = new Map<string, string>();
  const names = new Set(tabs().map((t) => t.name));
  let top: string | null = null;
  if (!empty.length && (texts.size || definitions.size)) {
    let name = 'From Onshape';
    for (let n = 2; names.has(name); n++) name = `From Onshape ${n}`;
    top = addQuietly('folder', name, null);
  }
  for (const t of list) {
    if (!texts.has(t.id) && !definitions.has(t.id)) continue;
    let parent = top;
    const path = inFolders.get(t.id) ?? [];
    path.forEach((name, i) => {
      const key = JSON.stringify(path.slice(0, i + 1));
      parent = folderTabs.get(key) ?? addQuietly('folder', name, parent);
      folderTabs.set(key, parent);
    });
    made.set(t.id, addQuietly(texts.has(t.id) ? 'part-studio' : 'assembly', t.name, parent, texts.get(t.id)));
  }

  // ----- The parts, where assemblies need them -----
  const wanted = new Map<string, Wanted[]>(), parts = new Map<string, { studio: StudioParts; found: Map<string, Found>; makers: Map<string, Maker> } | { why: string }>();
  for (const d of definitions.values()) wantedBy(d, wanted);
  const needed = [...wanted.keys()].filter((e) => texts.has(e));
  for (const [i, e] of needed.entries()) {
    const line = lines.get(e)!, tab = made.get(e)!;
    progress(`Building ${i + 1} of ${needed.length}: ${line.name}`);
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
        fillQuietly(tab, now);
        texts.set(e, now);
        parts.set(e, { studio: stillStudio(tab, now) ?? studio, found, makers });
      } else parts.set(e, { studio, found, makers });
      const guessed = wanted.get(e)!.filter((w) => found.get(w.partId)?.guessed).map((w) => w.name);
      if (guessed.length) line.notes = [...line.notes, { feature: guessed.join(', '), what: `${guessed.length === 1 ? 'was' : 'were'} only told by the order things were made in, by where the assemblies’ mates are, or by being the one part there. Check ${guessed.length === 1 ? 'it' : 'them'} in the assemblies` }];
    } catch (x) {
      parts.set(e, { why: `wasn’t placed, as ${line.name} can’t be built here` });
      line.notes = [...line.notes, { feature: line.name, what: `can’t be built: ${(x as Error).message.replace(/\.$/, '')}` }];
    }
  }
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
    progress(`Assembly ${[...done.keys()].filter((k) => definitions.has(k)).length} of ${definitions.size}: ${name}`);
    try {
      const c = convertAssembly(d, { part, assembly: (x) => done.get(x) ?? null });
      fillQuietly(tab, JSON.stringify(c.data));
      done.set(e, { tab, name, data: c.data, made: c });
      const joints = c.data.mates.filter((m) => !m.id.includes('/')).length;
      results.push({ name, kind: 'assembly', done: c.placed, total: c.parts, mates: joints, notes: c.notes });
    } catch (x) {
      error(name, `It couldn’t be put together. ${(x as Error).message}`);
    }
  };
  for (const e of definitions.keys()) await assemble(e);

  // ----- What to look at -----
  const inner = new Set([...definitions].flatMap(([e, d]) => usedBy(d).filter((x) => x !== e)));
  const first = [...definitions.keys()].filter((e) => !inner.has(e) && done.get(e)?.data.instances.length).sort((a, b) => done.get(b)!.made.placed - done.get(a)!.made.placed)[0] ?? list.find((t) => made.has(t.id))?.id;
  if (first) {
    progress('Opening it');
    if (await activateTab(made.get(first)!)) if (empty.length) await deleteTabs(empty, true);
  }
  setBrought(results);
}
