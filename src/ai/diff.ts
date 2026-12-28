import { parseAssembly, type AssemblyData, type InstanceData } from '../assembly/model';
import { loadStudio, type PartMesh, type StudioParts } from '../assembly/parts';
import { everything, suppose } from '../assembly/store';
import { checksIn } from '../checks/model';
import { remarksIn } from '../remarks/model';
import { parseDrawing, type DrawingData } from '../drawing/store';
import { heavyText } from '../engine/client';
import { tabById, tabDocumentText, type Tab } from '../store/tabs';
import { readItems } from '../store/folders';
import { FOLDERS_KEY, NOTES_KEY, notesFrom, readFolders, readNotes, readShared, SHARED_KEY } from '../store/variables';
import { differences, filled, folderEach, isObject, movedInstances, orderIn, ownVariables, partsOf, plain, tabsIn, type Entries } from '../versions/compare';
import { compareDrawing, compareStudio, r3, seeBoth, type Drawn, type Seen } from './whatif';

/**
 * What's different between two states of the whole document, each as a version keeps it: what was typed and picked, from
 * the texts, and what it makes, worked out on copies as what_if does. `[then, now]`, with null for what isn't there.
 */

const MOST = 20;
const some = (o: Record<string, unknown>) => {
  const all = Object.entries(o);
  return all.length > MOST ? { ...Object.fromEntries(all.slice(0, MOST)), and_more: all.length - MOST } : o;
};
/** Things with ids in a list: which are new, gone, or different, each by its id and name. */
function listed(a: any[] = [], b: any[] = [], word: (x: any) => string = (x) => `${x.id} ${x.name ?? x.type}`) {
  const { added, gone, both } = partsOf(a, b);
  return filled({ new: added.map(word), deleted: gone.map(word), changed: both.flatMap(([was, is]) => { const d = differences(was, is); return Object.keys(d).length ? [{ what: word(is), ...some(d) }] : []; }) });
}
const byName = (list: { name: string; value: unknown }[]) => Object.fromEntries(list.map((p) => [p.name, p.value]));

/** What was typed and picked in a Part Studio. */
function editedStudio(a: any, b: any) {
  const own = (d: any) => byName(ownVariables(d)), order = (d: any, other: any) => orderIn(d, other).join();
  return filled({
    variables: differences(own(a), own(b)),
    variable_notes: differences(notesFrom(a.app?.variable_notes), notesFrom(b.app?.variable_notes)),
    variable_folders: differences(folderEach(readItems(a.app?.variable_folders)), folderEach(readItems(b.app?.variable_folders))),
    features: { ...listed(a.features, b.features, (f) => `f${f.id} ${f.name}`), ...(order(a, b) === order(b, a) ? {} : { order: 'changed' }) },
    checks: listed(checksIn(a), checksIn(b)),
    notes_on_the_model: listed(remarksIn(a), remarksIn(b)),
    looks: differences(a.app?.parts ?? {}, b.app?.parts ?? {}),
  });
}

type Side = { data: AssemblyData; parts: Map<string, StudioParts>; shared: ReturnType<typeof readShared> };
async function comparedAssembly(a: Side, b: Side, solved: boolean) {
  // Read before they're solved, as that puts the parts where they go now.
  const out: Record<string, unknown> = {};
  const from = ({ parts }: Side) => (i: InstanceData): PartMesh | undefined => parts.get(i.tab)?.parts.find((p) => p.body === i.body);
  const [x, y] = solved ? [await suppose(a.data, from(a), a.shared), await suppose(b.data, from(b), b.shared)] : [null, null];
  const names = new Map([...(x?.names ?? []), ...(y?.names ?? [])]), named = (id: string) => `${id} ${names.get(id) ?? ''}`.trim();
  out.instances = listed(a.data.instances, b.data.instances, (i) => (names.has(i.id) ? named(i.id) : `${i.id} ${i.name ?? ''}`.trim()));
  out.moved = movedInstances(a.data, b.data).map(({ was, is, turned }) => ({ instance: named(is.id), position: [was.pose.p.map(r3), is.pose.p.map(r3)], ...(turned ? { turned: true } : {}) }));
  for (const [k, word] of [['mates', 'mates'], ['groups', 'groups'], ['relations', 'relations'], ['patterns', 'patterns'], ['replicates', 'replicates'], ['positions', 'positions'], ['explodes', 'exploded_views']] as const) {
    // A group is told by which parts are in it, and a position from before joints were kept by where they were.
    const list = (d: AssemblyData) => (d[k] as any[] | undefined)?.map((g) => (k === 'groups' ? { ...g, instances: Object.keys(g.poses) } : k === 'positions' && !g.joints ? { ...g, places: g.poses } : g));
    out[word] = listed(list(a.data), list(b.data));
  }
  out.checks = listed(checksIn(a.data), checksIn(b.data));
  if (x && y) {
    const label = (id: string) => `${id} ${everything(b.data).find((m) => m.id === id)?.name ?? ''}`.trim();
    out.breaks = [...[...y.failures].filter(([id]) => !x.failures.has(id)).map(([id, why]) => ({ what: label(id), why })), ...y.gone.filter((id) => !x.gone.includes(id)).map((id) => ({ instance: named(id), why: 'Its part is gone.' }))];
    out.mended = [...x.failures.keys()].filter((id) => !y.failures.has(id) && b.data.mates.some((m) => m.id === id)).map(label);
    if (x.dof !== y.dof) out.ways_to_move = [x.dof, y.dof];
  }
  return filled(out);
}

export async function difference(a: Entries, b: Entries) {
  const [was, is] = [tabsIn(a), tabsIn(b)], both = is.filter((t) => was.some((x) => x.id === t.id && x.kind === t.kind));
  const [sharedThen, sharedNow] = [readShared(a[SHARED_KEY] ?? null), readShared(b[SHARED_KEY] ?? null)];
  const textOf = (e: Entries, id: string) => e[`schmishape.document.${id}`] ?? null;
  const drawingsOf = (e: Entries, tabs: Tab[], id: string) => tabs.flatMap((t) => { const d = t.kind === 'drawing' ? parseDrawing(e[`schmishape.drawing.${t.id}`] ?? null) : null; return d?.source.tab === id ? [d] : []; });
  const assemblyIn = (e: Entries, id: string) => parseAssembly(e[`schmishape.assembly.${id}`] ?? null);

  const not: string[] = [], studios: object[] = [], assemblies: object[] = [], drawings: object[] = [];
  const changed = both.filter((t) => t.kind === 'part-studio' && plain(JSON.parse(textOf(a, t.id) ?? '{}')) !== plain(JSON.parse(textOf(b, t.id) ?? '{}')));
  const mates = both.filter((t) => t.kind === 'assembly').map((t) => ({ t, then: assemblyIn(a, t.id), now: assemblyIn(b, t.id) }));
  // A Part Studio only one side has can still have parts in its assemblies.
  const oneSided = [...new Set(mates.flatMap(({ then, now }) => [...then.instances, ...now.instances].map((i) => i.tab)))].filter((id) => !both.some((t) => t.id === id));
  const heavy = new Set([...changed.map((t) => t.id), ...oneSided].filter((id) => heavyText(textOf(a, id)) || heavyText(textOf(b, id))));
  const seen = await seeBoth([...changed.map((t) => t.id), ...oneSided].filter((id) => !heavy.has(id)).map((id) => ({
    id,
    sides: ([[a, was], [b, is]] as const).flatMap(([e, tabs]) => { const text = textOf(e, id); return text ? [{ text, drawings: drawingsOf(e, tabs, id) }] : []; }),
  })));
  const parts = [new Map<string, StudioParts>(), new Map<string, StudioParts>()], unknown = new Set(heavy);
  /** Both sides of a Part Studio, if they could be read. */
  const pair = (id: string): [Seen, Seen] | null => { const r = seen.get(id); return r?.length === 2 && r.every((x) => !(x instanceof Error)) ? r as [Seen, Seen] : null; };
  for (const [id, r] of seen) {
    const at = [a, b].flatMap((e, n) => (textOf(e, id) ? [n] : []));
    r.forEach((x, n) => { if (x instanceof Error) unknown.add(id); else parts[at[n]].set(id, x.built.studio); });
  }
  for (const t of changed) {
    const [then, now] = [a, b].map((e) => JSON.parse(textOf(e, t.id) ?? '{}')), two = pair(t.id);
    const { tab: _, ...made } = two ? compareStudio(t, two[0].built, two[1].built) : { tab: '' };
    if (!two) not.push(`${t.name}'s parts, ${heavy.has(t.id) ? 'as its large import takes minutes to build' : 'as they couldn’t be built'}`);
    const what = { ...editedStudio(then, now), ...filled(made) };
    // Its sketches may only be solved again, or its texts written another way.
    if (Object.keys(what).some((k) => k !== 'parts_unchanged')) studios.push({ tab: t.name, ...what });
  }

  for (const { t, then, now } of mates) {
    const uses = new Set([...then.instances, ...now.instances].map((i) => i.tab)), current = (id: string) => !!tabById(id) && tabDocumentText(id) === textOf(b, id);
    const known = ![...uses].some((id) => unknown.has(id) || (!seen.has(id) && !current(id) && heavyText(textOf(b, id))));
    const touched = plain(then) !== plain(now) || JSON.stringify(then.instances.map((i) => i.pose)) !== JSON.stringify(now.instances.map((i) => i.pose)) || [...uses].some((id) => seen.has(id)) || differs(sharedThen, sharedNow);
    if (!touched) continue;
    if (known) {
      for (const id of uses) if (!seen.has(id)) {
        const text = textOf(b, id);
        // It's the same on both sides, and read already if it's as the document has it now.
        if (text) { const s = current(id) ? await loadStudio(id, text) : await onlyOne(id, text); if (s) { parts[0].set(id, s); parts[1].set(id, s); } }
      }
    } else not.push(`whether ${t.name}'s mates hold and where they put its parts, as not all its parts could be built`);
    const what = await comparedAssembly({ data: then, parts: parts[0], shared: sharedThen }, { data: now, parts: parts[1], shared: sharedNow }, known);
    if (Object.keys(what).length) assemblies.push({ tab: t.name, ...what });
  }

  for (const t of both.filter((x) => x.kind === 'drawing')) {
    const [d, n] = [a, b].map((e) => parseDrawing(e[`schmishape.drawing.${t.id}`] ?? null)) as [DrawingData | null, DrawingData | null];
    if (!d || !n) continue;
    const { views, dimensions, ...rest } = n.drawing, { views: oldViews, dimensions: oldDimensions, ...oldRest } = d.drawing;
    const word = (x: any) => `${x.id} ${x.type}`, edited = filled({ of: differences(d.source, n.source), sheet: differences(oldRest, rest), views: listed(oldViews, views, word), dimensions: listed(oldDimensions, dimensions, word) });
    const two = d.source.tab === n.source.tab ? pair(n.source.tab) : null;
    const [x, y] = two ? [two[0].drawn.get(JSON.stringify(d)), two[1].drawn.get(JSON.stringify(n))] : [];
    const { tab: _, dimensions: values = [], dimensions_unchanged: __, ...made } = (x && y && typeof x !== 'string' && typeof y !== 'string' ? compareDrawing(t, n, x as Drawn, y as Drawn) : { tab: '' }) as any;
    // Of an assembly, or of parts that are the same, it's only known what was set.
    if (!two && is.find((s) => s.id === n.source.tab)?.kind === 'assembly' && (studios.length || assemblies.length)) not.push(`what ${t.name}'s dimensions measure, as it's of an assembly`);
    else if (two && (!x || !y || typeof x === 'string' || typeof y === 'string')) not.push(`what ${t.name}'s dimensions measure, as it couldn't be drawn`);
    const what = filled({ edited, values, ...made });
    if (Object.keys(what).length) drawings.push({ tab: t.name, ...what });
  }

  const out = filled({
    tabs: listed(was.map(({ id, name }) => ({ id, name })), is.map(({ id, name }) => ({ id, name }))),
    shared_variables: differences(...[sharedThen, sharedNow].map((l) => Object.fromEntries(l.map((v) => [v.name, typeof v.value === 'string' ? `${v.value} = ${r3(v.now)}` : v.value]))) as [object, object]),
    shared_notes: differences(readNotes(a[NOTES_KEY] ?? null), readNotes(b[NOTES_KEY] ?? null)),
    shared_folders: differences(folderEach(readFolders(a[FOLDERS_KEY] ?? null)), folderEach(readFolders(b[FOLDERS_KEY] ?? null))),
    part_studios: studios, assemblies, drawings,
  });
  return { ...(Object.keys(out).length ? out : { result: 'Nothing is different.' }), ...(not.length ? { not_looked_at: not } : {}) };
}

const differs = (a: object, b: object) => JSON.stringify(a) !== JSON.stringify(b);
/** The parts of a Part Studio that's the same in both, but not as it is in the document now. */
async function onlyOne(id: string, text: string): Promise<StudioParts | null> {
  const [r] = (await seeBoth([{ id, sides: [{ text, drawings: [] }] }])).get(id)!;
  return r instanceof Error ? null : r.built.studio;
}
