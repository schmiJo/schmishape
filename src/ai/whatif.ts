import { parseAssembly, type AssemblyData, type InstanceData } from '../assembly/model';
import { assemblyOf as keptAssembly, assemblyText } from '../assembly/source';
import { leftOver, madeFromSketch, opened, openedWords, outside, roundThem } from '../sketch/opened';
import { roundOf } from '../sketch/regions';
import { textOutlinesOf } from '../sketch/text';
import { loadStudio, readStudio, type PartMesh, type SolvedSketch, type StudioParts } from '../assembly/parts';
import { consequences, movedTogether, type Moved } from '../assembly/aftermath';
import { suppose } from '../assembly/store';
import { typedDoubt } from '../drawing/callout';
import { layOut, modelOfParts, movedCircles } from '../drawing/follow';
import { readSheet } from '../drawing/sheet';
import { parseDrawing, type DrawingData } from '../drawing/store';
import { Bench, type Use } from '../engine/bench';
import { enginesAtMost } from '../engine/cores';
import { Engine, EngineCrash, heavyText } from '../engine/client';
import { storage, tidyError, tidyNote } from '../store/doc';
import { activeTab, tabById, tabDocumentText, tabs, type Tab } from '../store/tabs';
import { findOut, NotNow, type World } from '../checks/kinds';
import { checks, world } from '../checks/store';
import type { V3 } from '../viewport/math';
import { applied, assemblies as usingAssemblies, copiesIn, evaluate, limitNames, shared, sharedByName, upToDate, type Shared, type SharedOp, type Value } from '../store/variables';

/**
 * What would happen if some variables had other values, found out on copies: the texts are changed here and built in an
 * engine of their own, and assemblies and drawings are worked out from those. Nothing in the document is touched.
 */

export const r3 = (x: number) => Math.round(x * 1000) / 1000 + 0;
const same = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
const assemblyOf = (t: Tab) => keptAssembly(t.id);
const drawingOf = (t: Tab) => parseDrawing(storage.get(`schmishape.drawing.${t.id}`));
const ofKind = (kind: Tab['kind']) => tabs().filter((t) => t.kind === kind);

/** The assemblies and drawings made from these Part Studios, a drawing of such an assembly too. `also` has other assemblies that count. */
export function madeFrom(studios: Set<string>, also = new Set<string>()): Tab[] {
  const assemblies = ofKind('assembly').filter((t) => also.has(t.id) || assemblyOf(t).instances.some((i) => studios.has(i.tab)));
  const sources = new Set([...studios, ...assemblies.map((t) => t.id)]);
  return [...assemblies, ...ofKind('drawing').filter((t) => sources.has(drawingOf(t)?.source.tab ?? ''))];
}

/** Where sketches' constraints put them in the document an engine has built, as a size in one can be a variable. */
async function solvedIn(e: Engine, text: string, ids: number[]): Promise<SolvedSketch[]> {
  const features: any[] = JSON.parse(text).features ?? [], parameters = await e.env();
  const all = features.map(async (f, position) => {
    if (!ids.includes(f.id) || !f.sketch) return null;
    const linked = (f.sketch.entities ?? []).some((x: any) => x.type === 'projected');
    const r = await e.call('sketch_solve', { sketch: f.sketch, parameters, ...(linked ? { context: { plane: f.plane, position } } : {}) });
    if (!r.ok) return null;
    const { sketch } = JSON.parse(r.text);
    if (!sketch.texts?.length) return { id: f.id as number, entities: sketch.entities as any[] };
    // The kernel sets the letters, so they come with the areas they make.
    const areas = await e.call('sketch_arrangement', { sketch });
    return { id: f.id as number, entities: sketch.entities as any[], texts: areas.ok ? [...textOutlinesOf(sketch, JSON.parse(areas.text).regions).values()].flat() : [] };
  });
  return (await Promise.all(all)).filter((x) => x !== null);
}

export interface Built { failed: Map<number, { name: string; why: string }>; blocked: number; notes: string[]; bodies: Map<string, { volume: number; size: number[] }>; studio: StudioParts; /** For each sketch something is made from, the curves round none of its areas, if there are any. */ out?: Map<number, Set<number>> }
/** With `strict`, one that has a failure isn't read any further, and has no parts. `shaped` hears of the parts, and of the sketches it's `placing`, before anything is measured. */
export async function build(e: Engine, text: string, strict = false, placing?: number[], signal?: AbortSignal, shaped?: (s: StudioParts) => void): Promise<Built> {
  const opened = await e.call('document_open', { text }, !!signal);
  signal?.throwIfAborted();
  if (!opened.ok) throw new Error(tidyError(opened.text));
  const place = async (s: StudioParts) => { if (placing?.length) s.sketches = await solvedIn(e, text, placing); };
  const early = shaped && await readStudio(e, text, signal, async (s) => { await place(s); signal?.throwIfAborted(); shaped(s); });
  const summary = JSON.parse((await e.call('rebuild', { mass: true }, !!signal)).text);
  const failed = new Map<number, { name: string; why: string }>(summary.features.filter((f: any) => f.state === 'failed').map((f: any) => [f.id, { name: f.name, why: tidyError(f.error ?? 'It can’t be built.') }]));
  if (strict && failed.size) return { failed, blocked: 0, notes: [], bodies: new Map(), studio: { text, parts: [] } };
  const listed = await e.call('bodies_list', {}, !!signal);
  const bodies = listed.ok ? JSON.parse(listed.text) as { body: string; volume?: number; box_min: number[]; box_max: number[] }[] : [];
  const studio = early ?? await readStudio(e, text, signal);
  if (!early) await place(studio);
  const out = new Map<number, Set<number>>(), features: any[] = JSON.parse(text).features ?? [];
  for (const [id, left] of failed.size ? [] : leftOver(summary.notes ?? [])) if (madeFromSketch(features, id).length) out.set(id, outside(left, await roundIn(e, features, id)));
  studio.volumes ??= Object.fromEntries(bodies.map((b) => [b.body, b.volume ?? NaN]));
  return {
    failed,
    blocked: summary.features.filter((f: any) => f.state === 'blocked').length,
    notes: summary.notes ?? [],
    bodies: new Map(bodies.map((b) => [b.body, { volume: b.volume ?? 0, size: b.box_max.map((x, i) => x - b.box_min[i]) }])),
    studio,
    out,
  };
}

/** The curves that close the areas of a sketch in the document an engine has built. */
async function roundIn(e: Engine, features: any[], id: number): Promise<Set<number>> {
  const position = features.findIndex((f) => f.id === id), f = features[position], linked = (f?.sketch?.entities ?? []).some((x: any) => x.type === 'projected');
  const where = linked ? { context: { plane: f.plane, position } } : {}, solved = await e.call('sketch_solve', { sketch: f?.sketch, parameters: await e.env(), ...where });
  const areas = solved.ok ? await e.call('sketch_arrangement', { sketch: JSON.parse(solved.text).sketch, ...where }) : null;
  return roundThem(areas?.ok ? JSON.parse(areas.text).regions.map((r: any) => ({ round: roundOf(r.outer) })) : []);
}
/** Sketches that lose an area something is made from, with nobody touching them. They'd build, and only the shape would be wrong. */
function openedBy(was: Built, now: Built) {
  if (was.failed.size || now.failed.size) return [];
  const all = (b: Built): any[] => JSON.parse(b.studio.text ?? '{}').features ?? [], features = all(now), before = all(was);
  // Between two versions someone may have drawn it so, or made something from it for the first time.
  const drawn = (l: any[], id: number) => JSON.stringify([l.find((x) => x.id === id)?.sketch, madeFromSketch(l, id)]);
  return [...(now.out ?? [])].filter(([id, out]) => opened(was.out?.get(id), out).length && drawn(before, id) === drawn(features, id)).map(([id]) => {
    const f = features.find((x) => x.id === id), made = features.find((x) => madeFromSketch([x], id).length);
    return { sketch: `f${id} ${f.name}`, on: `f${made.id}`, why: openedWords(madeFromSketch(features, id)) };
  });
}

export function compareStudio(t: Pick<Tab, 'name'>, was: Built, now: Built) {
  const label = (b: Built, body: string) => b.studio.parts.find((p) => p.kernel === body)?.label ?? body;
  const breaks = [...[...now.failed].filter(([id]) => !was.failed.has(id)).map(([id, f]) => ({ feature: `f${id} ${f.name}`, why: f.why })), ...openedBy(was, now)];
  const mended = [...was.failed].filter(([id]) => !now.failed.has(id) && !now.blocked).map(([id, f]) => `f${id} ${f.name}`);
  const still = [...now.failed].filter(([id]) => was.failed.has(id)).map(([id, f]) => `f${id} ${f.name}`);
  const notes = now.notes.filter((n) => !was.notes.includes(n)).map(tidyNote);
  // One that was typed doesn't go by the volume.
  const typed = (body: string) => { const g = now.studio.parts.find((p) => p.kernel === body)?.mass?.grams; return g === undefined ? {} : { mass_stays_as_typed: `${g} g` }; };
  const changes: object[] = [], unchanged: string[] = [];
  // A failure leaves the parts as they were before it, which says nothing about how they'd be.
  const whole = !now.failed.size && !was.failed.size;
  if (whole) {
    for (const [body, b] of now.bodies) {
      const a = was.bodies.get(body);
      if (!a) changes.push({ part: label(now, body), body, new: true, volume: r3(b.volume), size: b.size.map(r3) });
      else if (same(a.volume, b.volume) && a.size.every((x, i) => same(x, b.size[i]))) unchanged.push(label(now, body));
      else changes.push({ part: label(now, body), body, volume: [r3(a.volume), r3(b.volume)], size: [a.size.map(r3), b.size.map(r3)], ...(same(a.volume, b.volume) ? {} : typed(body)) });
    }
    for (const body of was.bodies.keys()) if (!now.bodies.has(body)) changes.push({ part: label(was, body), body, gone: true });
  }
  return {
    tab: t.name,
    ...(breaks.length ? { breaks } : {}),
    ...(now.blocked ? { not_built_after_it: now.blocked } : {}),
    ...(still.length ? { failing_already: still } : {}),
    ...(mended.length ? { mended } : {}),
    ...(notes.length ? { notes } : {}),
    ...(whole ? { parts: changes, ...(unchanged.length ? { parts_unchanged: unchanged } : {}) } : { parts: 'Not compared, as the parts aren’t built to the end.' }),
  };
}

/**
 * What a feature made and wouldn't any more, although it still builds: a cut that comes out at the other side loses its
 * floor. A face keeps its name while it's there, whatever its size.
 */
function facesGone(was: Built, now: Built) {
  if (was.failed.size || now.failed.size) return {};
  const left = new Set(now.studio.parts.flatMap((p) => p.faces.map((f) => f?.name))), there = new Set(now.bodies.keys());
  const features: any[] = JSON.parse(was.studio.text ?? '{}').features ?? [], gone = new Map<string, string[]>();
  // A part that's gone altogether is told as that.
  for (const p of was.studio.parts) if (there.has(p.kernel)) for (const f of p.faces) if (f && !left.has(f.name)) {
    const id = /^f\d+/.exec(f.name)?.[0], by = features.find((x) => `f${x.id}` === id), of = by ? `${id} ${by.name}` : p.label;
    gone.set(of, [...(gone.get(of) ?? []), f.name]);
  }
  return gone.size ? { faces_gone: [...gone].map(([feature, names]) => ({ feature, faces: names.length, names: [...new Set(names)] })) } : {};
}

type Parts = Map<string, StudioParts>;
/** For a preview, which draws what was worked out and stops asking when the values have moved on. It's filled in as far as the run gets. */
export interface Watch { signal: AbortSignal; was: Parts; now: Parts; assemblies: Map<string, AssemblyData>; /** Engines to go on with from one run to the next, so that only what's different is built. */ kept?: Kept; /** Nobody waits for it, so it leaves the engine to go on with to whoever does. */ side?: boolean; /** The sketches of a Part Studio to say where they'd be. */ placing?: { tab: string; sketches: number[] };
  /** Hears when a tab's parts are built and in place, before anything is measured or checked. */ shaped?: (tab: string) => void;
  /** Hears all there is to say but for the checks, once those begin. */ told?: (result: WhatIf) => void }
/** This many at once and no more, however many cores may be used: a large part takes over half a gigabyte in each. */
const MOST_KEPT = 6;
/** They're made when they're first needed, and whoever keeps them lets go of them. Stopping a run leaves them, with what they had built. */
export class Kept {
  private bench: Bench | null = null;
  /** With several runs `atOnce` there may be more of them than one run has texts to build. */
  constructor(private atOnce = false) {}
  /** How many runs may go on at the same time: one, until it's known what there is to build. */
  most = 1;
  of(texts: string[]) {
    const large = texts.some((t) => importBytes(t) > LARGE), most = this.atOnce && !large ? Math.min(MOST_KEPT, enginesAtMost()) : enginesFor(texts);
    this.bench ??= new Bench(most);
    if (large) this.bench.limit(1);
    this.most = large ? 1 : most;
    return this.bench;
  }
  /** Asks about parts of these texts where the longest of them is open, so that nothing of it is built again. Only these stay built there. */
  ask(args: { docs: string[] }, { signal, side }: Pick<Use, 'signal' | 'side'>) {
    const text = args.docs.reduce((a, b) => (b.length > a.length ? b : a), '');
    return (this.bench ?? this.of(args.docs)).use('checks', (p) => p.engine.assembly({ ...args, only: true }, !!signal), { signal, side, text });
  }
  dispose() { this.bench?.dispose(); this.bench = null; this.most = 1; }
}
/** What a mate's, pattern's or replicate's place was found to be made of, for another copy of the same assembly. */
export function withPlaces(from: AssemblyData, to: AssemblyData) {
  for (const m of to.mates) { const x = from.mates.find((y) => y.id === m.id); if (x) { m.ca = x.ca; m.cb = x.cb; } }
  for (const p of to.patterns ?? []) { const x = from.patterns?.find((y) => y.id === p.id); if (x) p.axis = x.axis; }
  for (const r of to.replicates ?? []) { const x = from.replicates?.find((y) => y.id === r.id); if (x) r.connector = x.connector; }
}
/** How long to look for parts that come to run into each other, in ms, all assemblies together. */
const CLASH_TIME = 20_000;
async function compareAssembly(t: Tab, was: Parts, now: Parts, next: Shared[], stays: string[], not: string[], look: { kernel: World['kernel']; until: number } | null, carried: Map<string, string>, told: ReadonlySet<string>, watch?: Watch) {
  const from = (parts: Parts) => (i: InstanceData): PartMesh | undefined => parts.get(i.tab)?.parts.find((p) => p.body === i.body);
  const before = assemblyOf(t), after = assemblyOf(t);
  const a = await suppose(before, from(was), shared());
  // One kept before connectors knew what they're at has that from where they are now.
  withPlaces(before, after);
  carried.set(t.id, JSON.stringify(after));
  const b = await suppose(after, from(now), next);
  for (const [parts, x] of [[was, a], [now, b]] as const) for (const [id, s] of x.brought) parts.set(id, s);
  watch?.assemblies.set(t.id, after);
  watch?.shaped?.(t.id);
  const word = (id: string) => [...after.mates, ...(after.groups ?? []), ...(after.relations ?? [])].find((m) => m.id === id)?.name ?? id;
  const breaks: object[] = [...b.failures].filter(([id]) => !a.failures.has(id)).map(([id, why]) => ({ [after.relations?.some((r) => r.id === id) ? 'relation' : 'mate']: `${id} ${word(id)}`, why }));
  for (const id of b.gone) if (!a.gone.includes(id)) breaks.push({ instance: `${id} ${a.names.get(id)}`, why: 'Its part would be gone.' });
  for (const [id, wrong] of b.patterns) if (!a.patterns.has(id)) breaks.push({ pattern: `${id} ${after.patterns!.find((p) => p.id === id)!.name}`, why: wrong });
  const moved = after.instances.flatMap((i, n): Moved[] => {
    const p = before.instances[n].pose, q = i.pose;
    const turned = 1 - Math.abs(p.q.reduce((s, x, k) => s + x * q.q[k], 0)) > 1e-9;
    return turned || p.p.some((x, k) => Math.abs(x - q.p[k]) > 1e-3) ? [{ instance: `${i.id} ${b.names.get(i.id)}`, position: [p.p.map(r3) as V3, q.p.map(r3) as V3], ...(turned ? { turned: true as const } : {}) }] : [];
  });
  // Those typed as expressions follow, and are told as they were and would be. A limit with one end typed is told with both.
  const follows: object[] = [];
  const numbers = (o: object | undefined, typed: (k: string) => boolean) => Object.entries(o ?? {}).filter(([k, v]) => !typed(k) && (Array.isArray(v) ? v.some((x) => typeof x === 'number') : typeof v === 'number' && v !== 0)).map(([k, v]) => `${k} ${JSON.stringify(v)}`);
  for (const m of after.mates) {
    const typed = (what: string) => Object.keys(m.typed ?? {}).some((k) => k === what || k.startsWith(`${what}.`)), then = before.mates.find((x) => x.id === m.id)!;
    for (const what of ['offset', 'limits'] as const) for (const [k, v] of Object.entries(m[what] ?? {})) {
      const old = (then[what] as Record<string, unknown>)[k];
      if (!m.suppressed && typed(`${what}.${k}`) && JSON.stringify(old) !== JSON.stringify(v)) follows.push({ mate: `${m.id} ${m.name}`, [`${what}_${k}`]: [old, v] });
    }
    const fixed = [...numbers(m.offset, (k) => typed(`offset.${k}`)).map((x) => `offset ${x}`), ...numbers(m.limits, (k) => typed(`limits.${k}`)).map((x) => `limit ${x}`)];
    if (fixed.length && !m.suppressed) stays.push(`${t.name}, ${m.id} ${m.name}: ${fixed.join(', ')}`);
  }
  for (const r of after.relations ?? []) {
    const then = before.relations!.find((x) => x.id === r.id)!;
    const fixed = [];
    for (const [k, key] of [['teeth', 'teeth'], ['ratio', 'ratio'], ['radius', 'radius'], ['per_turn', 'perTurn']] as const) {
      if (r[key] === undefined) continue;
      if (!Object.keys(r.typed ?? {}).some((x) => x.split('.')[0] === key)) fixed.push(...numbers({ [k]: r[key] }, () => false));
      else if (!r.suppressed && JSON.stringify(then[key]) !== JSON.stringify(r[key])) follows.push({ relation: `${r.id} ${r.name}`, [k]: [then[key], r[key]] });
    }
    if (fixed.length && !r.suppressed) stays.push(`${t.name}, ${r.id} ${r.name}: ${fixed.join(', ')}`);
  }
  for (const p of (after.patterns ?? []).filter((x) => !x.suppressed)) {
    const then = before.patterns!.find((x) => x.id === p.id)!, fixed: string[] = [];
    for (const k of ['count', p.type === 'linear' ? 'spacing' : 'degrees'] as const) {
      if (!p.typed?.[k]) fixed.push(`${k} ${r3(p[k])}`);
      else if (Math.abs(then[k] - p[k]) > 1e-9) follows.push({ pattern: `${p.id} ${p.name}`, [k]: [r3(then[k]), r3(p[k])] });
    }
    if (fixed.length) stays.push(`${t.name}, ${p.id} ${p.name}: ${fixed.join(', ')}`);
  }
  const kept = (after.positions ?? []).filter((p) => !Object.keys(p.typed ?? {}).length);
  if (kept.length) stays.push(`${t.name}, saved positions: ${kept.map((p) => p.name).join(', ')}`);
  const sides = [{ data: before, studios: was, names: a.names, untold: a.untold }, { data: after, studios: now, names: b.names, untold: b.untold }] as const;
  const { clash, said, also } = await consequences(...sides, { clash: 'would_run_into_each_other', behind: 'standard_parts_left_behind' }, { tabs: told, name: (id) => tabById(id)?.name ?? '' }, look && { kernel: look.kernel, over: () => performance.now() > look.until });
  not.push(!clash ? `whether parts of ${t.name} would be in the same place, ${kept.length ? 'whether its saved positions would still fit, ' : ''}and its patterns and exploded views`
    : `pairs of parts of ${t.name} that are in the same place already, ${after.positions?.length ? 'whether its saved positions would still fit, ' : ''}and its exploded views`);
  if (clash?.left) not.push(`whether ${clash.left} ${clash.left === 1 ? 'pair' : 'pairs'} of parts of ${t.name} that come close would run into each other, as there wasn’t time or it couldn’t be told`);
  return {
    tab: t.name, ...(breaks.length ? { breaks } : {}),
    ...said, ...(follows.length ? { follows } : {}),
    moved: watch ? moved : movedTogether(before, after, moved), ...(a.dof !== b.dof ? { ways_to_move: [a.dof, b.dof] } : {}), ...also,
  };
}

/** What a drawing says for itself, whatever the model does. */
function drawingStays(t: Tab, d: DrawingData, stays: string[]) {
  for (const v of d.drawing.views) if (v.type === 'section' && Array.isArray(v.point) && v.point.every((x) => typeof x === 'number')) stays.push(`${t.name}, section ${v.letter ?? v.id}: cuts at ${JSON.stringify(v.point.map(r3))}`);
  for (const x of d.drawing.dimensions) if (typeof x.text === 'string' && !x.text.includes('<>')) stays.push(`${t.name}, dimension ${x.id}: its text “${x.text}”`);
}
export type Drawn = Awaited<ReturnType<typeof drawn>>;
/** How a drawing of the Part Studio an engine has open and built comes out. */
async function drawn(e: Engine, d: DrawingData, parts: StudioParts) {
  const model = modelOfParts(parts, d.source.body ?? null);
  const laid = layOut(d.drawing, model, {}, { moved: new Map(), scales: new Map(), offsets: new Map() }, true);
  const r = await e.drawing({ drawing: laid.drawing, ...(d.source.body ? { body: d.source.body } : {}), format: 'svg' });
  if (!r.ok) return { error: tidyError(r.error), notes: [] as string[], values: new Map<number, unknown>(), views: laid.views };
  readSheet(r.data, laid, [], r.values);
  const notes = [...laid.notes, ...r.notes.map((n) => n.replaceAll('invalid input: ', '')).filter((n) => !laid.own.has(Number(/^dimension (\d+): /.exec(n)?.[1])))];
  for (const [id, s] of laid.views) if (s.why) notes.push(`view ${id}: ${s.why}`);
  for (const [id, why] of movedCircles(d.drawing, laid)) notes.push(`dimension ${id}: ${why}`);
  for (const x of d.drawing.dimensions) {
    const why = laid.states.get(x.id)?.off ? undefined : typedDoubt(x, model, laid.states.get(x.id)?.value);
    if (why) notes.push(`dimension ${x.id}: ${why}`);
  }
  return { notes, values: new Map([...laid.states].map(([id, s]) => [id, s.value])), views: laid.views };
}
export function compareDrawing(t: Pick<Tab, 'name'>, d: DrawingData, a: Drawn, b: Drawn) {
  const breaks = b.error && !a.error ? [b.error] : b.notes.filter((n) => !a.notes.includes(n));
  const dimensions = [...b.values].filter(([id, v]) => v !== undefined && a.values.get(id) !== undefined && JSON.stringify(v) !== JSON.stringify(a.values.get(id))).map(([id, v]) => ({ id, value: [a.values.get(id), v] }));
  const kept = [...b.values].filter(([id, v]) => v !== undefined && JSON.stringify(v) === JSON.stringify(a.values.get(id))).map(([id]) => id);
  // Sections and details that go along with what they're tied to.
  const views = d.drawing.views.flatMap((v) => {
    const [p, q] = [a.views.get(v.id), b.views.get(v.id)].map((s) => (v.type === 'section' ? s?.point : v.type === 'detail' ? s?.center : undefined)?.map(r3));
    return p && q && JSON.stringify(p) !== JSON.stringify(q) ? [{ id: v.id, [v.type === 'section' ? 'cuts_at' : 'center']: [p, q] }] : [];
  });
  return { tab: t.name, ...(breaks.length ? { breaks } : {}), ...(a.error ? { failing_already: a.error } : {}), dimensions, ...(kept.length ? { dimensions_unchanged: kept } : {}), ...(views.length ? { views_moved: views } : {}) };
}

/** A Part Studio built, and its drawings by what they say, or why one couldn't be drawn. */
export interface Seen { text: string; built: Built; drawn: Map<string, Drawn | string> }
/** How each Part Studio is now, which stays the same from one question to the next until it's changed. */
const asItIs = new Map<string, Seen>();

/** Large imports take a lot of memory in each engine, so they're built one after the other. */
const LARGE = 1e6;
const importBytes = (text: string) => [...text.matchAll(/"bytes"\s*:\s*(\d+)/g)].reduce((n, m) => n + Number(m[1]), 0);

/** How many engines to build these texts in at once. */
export const enginesFor = (texts: string[]) => (texts.some((t) => importBytes(t) > LARGE) ? 1 : Math.max(1, Math.min(enginesAtMost(), texts.length)));

/** Builds texts in a few engines of their own at once, the longest first, and draws the drawings of each while it's open there. */
async function buildAll(jobs: { key: string; text: string; drawings: DrawingData[]; placing?: number[]; shaped?: (s: StudioParts) => void; done: (r: Seen | Error) => void }[], signal?: AbortSignal, kept?: Kept, side = false) {
  if (!jobs.length) return;
  signal?.throwIfAborted();
  const texts = jobs.map((j) => j.text), bench = kept?.of(texts) ?? new Bench(enginesFor(texts));
  // Stopping ends the engines at once, and what was waiting for one comes back as a crash. Those that are kept see to it by themselves.
  const stop = () => bench.dispose();
  if (!kept) signal?.addEventListener('abort', stop);
  try {
    await Promise.all([...jobs].sort((a, b) => b.text.length - a.text.length).map(async ({ key: of, text, drawings, placing, shaped, done }) => {
      try {
        done(await bench.use(of, async (p) => {
          p.text = undefined;
          const seen: Seen = { text, built: await build(p.engine, text, false, placing, signal, shaped), drawn: new Map() };
          p.text = text;
          for (const d of drawings) {
            const key = JSON.stringify(d);
            try {
              seen.drawn.set(key, await drawn(p.engine, d, seen.built.studio));
            } catch (x) {
              signal?.throwIfAborted();
              seen.drawn.set(key, (x as Error).message);
              if (x instanceof EngineCrash) { p.again(); await p.engine.call('document_open', { text }); }
            }
          }
          return seen;
        }, kept ? { signal, side } : {}));
      } catch (x) {
        signal?.throwIfAborted();
        done(x as Error);
      }
    }));
  } finally {
    signal?.removeEventListener('abort', stop);
    if (!kept) bench.dispose();
  }
}

/** Builds each Part Studio as it is on two sides, but for what's known already. `ready` hears of each second side once its shape is there, before it's measured and drawn. */
export async function seeBoth(list: { id: string; sides: { text: string; drawings: DrawingData[] }[] }[], signal?: AbortSignal, ready?: (id: string, studio: StudioParts) => void, kept?: Kept, placing?: Watch['placing'], side?: boolean) {
  const jobs: Parameters<typeof buildAll>[0] = [], results = new Map<string, (Seen | Error)[]>();
  for (const id of asItIs.keys()) if (!tabById(id)) asItIs.delete(id);
  for (const { id, sides } of list) {
    const got: (Seen | Error)[] = [], known = asItIs.get(id), here = tabById(id) && tabDocumentText(id);
    results.set(id, got);
    for (const [n, { text, drawings }] of sides.entries()) {
      if (known?.text === text && drawings.every((d) => known.drawn.has(JSON.stringify(d)))) got[n] = known;
      else jobs.push({ key: `${id} ${n}`, text, drawings, ...(n === 1 && placing?.tab === id ? { placing: placing.sketches } : {}), ...(n === 1 && ready ? { shaped: (s) => ready(id, s) } : {}), done: (r) => { got[n] = r; if (text === here && !(r instanceof Error)) asItIs.set(id, r); } });
    }
  }
  await buildAll(jobs, signal, kept, side);
  return results;
}

/** The document with other values, as texts: nothing of it is built yet. */
export interface Supposed {
  /** Each variable that would change, as it is and as it would be. */
  took: Record<string, unknown[]>;
  /** The shared variables as they'd be. */
  next: Shared[];
  /** The Part Studios whose texts would differ, or what's wrong with their variables. */
  changed: { t: Tab; before: string; after: string; wrong?: string }[];
  /** Those that would, but take minutes to build. */
  heavy: Tab[];
}
/** `of` is the Part Studio whose own variables may be meant, if there is one, and null where only shared ones are. An error is something wrong with what was asked. */
export async function supposing(values: Record<string, Value>, of: Tab | null | undefined = activeTab()): Promise<Supposed> {
  const studio = of?.kind === 'part-studio' ? of : undefined;
  const text = studio && tabDocumentText(studio.id);
  const d = text ? JSON.parse(text) : { parameters: [] };
  const copies = copiesIn(d), ops: SharedOp[] = [], own: Record<string, Value> = {}, took: Record<string, unknown[]> = {};
  for (const [name, to] of Object.entries(values)) {
    const p = (d.parameters ?? []).find((x: any) => x.name === name && !copies.includes(name)), v = sharedByName(name);
    if (p) {
      own[name] = to;
      took[name] = [p.value, to];
    } else if (v) {
      if (v.value !== to) ops.push({ name, from: v.value, to });
    } else throw new Error(`There’s no shared variable ${name}${studio ? `, and ${studio.name} has none of its own by that name` : ', and no Part Studio is open that could have one of its own'}.`);
  }
  const list = applied(shared(), ops), worked = await evaluate(list);
  const next = list.map((v) => ({ ...v, now: worked.get(v.name)! }));
  for (const v of next) { const was = sharedByName(v.name)!.now; if (!same(was, v.now)) took[v.name] = [r3(was), r3(v.now)]; }
  const changed: Supposed['changed'] = [], heavy: Tab[] = [];
  for (const t of ofKind('part-studio')) {
    const before = tabDocumentText(t.id);
    if (!before) continue;
    const d = JSON.parse(before);
    if (t === studio) for (const p of d.parameters ?? []) if (Object.hasOwn(own, p.name)) p.value = own[p.name];
    const after = upToDate(JSON.stringify(d), next);
    const goal = JSON.parse(after);
    if (JSON.stringify(goal) === JSON.stringify(JSON.parse(before))) continue;
    if (heavyText(before)) {
      heavy.push(t);
      continue;
    }
    try {
      await evaluate(goal.parameters ?? []);
    } catch (x) {
      changed.push({ t, before, after, wrong: `They can’t be worked out: ${(x as Error).message}` });
      continue;
    }
    changed.push({ t, before, after });
  }
  return { took, next, changed, heavy };
}

/** The checks that could come out otherwise with changes to these Part Studios and variables. */
export const checksReached = (studios: Set<string>, changing: Set<string>) => checks().filter((c) =>
  studios.has(c.tab.id) || (c.tab.kind === 'assembly' && assemblyOf(c.tab).instances.some((i) => studios.has(i.tab))) || [...limitNames([c.check])].some((n) => changing.has(n)) || (c.tab.kind === 'assembly' && [...changing].some((n) => usingAssemblies.using(n).some((t) => t.id === c.tab.id))));
/** The assemblies whose mates, positions or patterns use one of these variables. */
export const matedBy = (names: Iterable<string>) => new Set([...names].flatMap((n) => usingAssemblies.using(n)).map((x) => x.id));

/** The document as it would be, for asking whether something holds. `texts` has what's different, and `now` the parts built from it. */
export const supposedWorld = (next: Shared[], texts: (id: string) => string | undefined, now: Parts, over: () => boolean, kernel: World['kernel'], signal?: AbortSignal): World => ({
  ...world(over), signal, text: (id) => texts(id) ?? (tabById(id)?.kind === 'assembly' ? assemblyText(id) : tabDocumentText(id)) ?? '', studio: async (id) => now.get(id) ?? loadStudio(id, tabDocumentText(id)), shared: next, supposed: true, stands: new Map(), kernel,
});

export async function whatIf(values: Record<string, Value>, of: Tab | undefined = activeTab(), watch?: Watch) {
  // For what's asked of assemblies, so its own document doesn't matter.
  let own: Engine | null = null;
  watch?.signal.addEventListener('abort', () => own?.dispose());
  try {
    const asked = () => (own ??= new Engine()), kept = watch?.kept;
    return await whatWould(values, of, kept ? () => ({ assembly: (args) => kept.ask(args as { docs: string[] }, watch!) }) : asked, watch);
  } finally {
    (own as Engine | null)?.dispose();
  }
}
async function whatWould(values: Record<string, Value>, of: Tab | undefined, kernel: World['kernel'], watch?: Watch) {
  const { took, next, changed: found, heavy } = await supposing(values, of);
  const not = heavy.map((t) => `${t.name}, as its large import takes minutes to build`), stays: string[] = [];
  const studios: object[] = [], assemblies: object[] = [], drawings: object[] = [];
  const was: Parts = watch?.was ?? new Map(), now: Parts = watch?.now ?? new Map(), unknown = new Set(heavy.map((t) => t.id));
  const texts = new Map<string, [string, string]>(), seen = new Map<string, [Seen, Seen]>();
  for (const { t, after, wrong } of found) if (!wrong) for (const f of JSON.parse(after).features ?? []) if (f.type === 'hole' && typeof f.size === 'string' && !f.suppressed) stays.push(`${t.name}, f${f.id} ${f.name}: size ${f.size}`);
  const results = await seeBoth(found.filter((x) => !x.wrong).map(({ t, before, after }) => {
    const drawings = ofKind('drawing').flatMap((x) => { const d = drawingOf(x); return d?.source.tab === t.id ? [d] : []; });
    return { id: t.id, sides: [{ text: before, drawings }, { text: after, drawings }] };
  }), watch?.signal, watch && ((id, s) => { now.set(id, s); watch.shaped?.(id); }), watch?.kept, watch?.placing, watch?.side);
  for (const { t, before, after, wrong } of found) {
    const [a, b] = results.get(t.id) ?? [], failed = [a, b].find((x) => x instanceof Error) as Error | undefined;
    if (wrong || failed) {
      unknown.add(t.id);
      studios.push({ tab: t.name, breaks: [wrong ? { variables: wrong } : { why: failed instanceof EngineCrash ? 'The kernel crashed on it.' : failed!.message }] });
      continue;
    }
    const both = [a, b] as [Seen, Seen];
    studios.push({ ...compareStudio(t, both[0].built, both[1].built), ...facesGone(both[0].built, both[1].built) });
    was.set(t.id, both[0].built.studio);
    now.set(t.id, both[1].built.studio);
    seen.set(t.id, both);
    texts.set(t.id, [before, after]);
  }
  // An assembly may only use one in its mates.
  const mated = matedBy(next.filter((v) => !same(sharedByName(v.name)!.now, v.now)).map((v) => v.name));
  const reached = madeFrom(new Set([...seen.keys(), ...unknown]), mated);
  // A preview is asked for with every key pressed, so it leaves that out.
  const carried = new Map<string, string>(), look = watch ? null : { kernel, until: performance.now() + CLASH_TIME };
  for (const t of reached.filter((x) => x.kind === 'assembly')) {
    watch?.signal.throwIfAborted();
    const uses = new Set(assemblyOf(t).instances.map((i) => i.tab));
    if ([...uses].some((id) => unknown.has(id))) {
      not.push(`${t.name}, as not all its parts could be built`);
      continue;
    }
    for (const id of uses) if (!was.has(id) && tabById(id)) { const s = await loadStudio(id, tabDocumentText(id)); was.set(id, s); now.set(id, s); }
    assemblies.push(await compareAssembly(t, was, now, next, stays, not, look, carried, watch ? new Set() : new Set(reached.map((x) => x.id)), watch));
  }
  for (const t of reached.filter((x) => x.kind === 'drawing')) {
    const d = drawingOf(t)!, both = seen.get(d.source.tab);
    drawingStays(t, d, stays);
    if (!both) {
      not.push(`${t.name}, ${unknown.has(d.source.tab) ? 'as its parts couldn’t be built' : 'as it’s of an assembly'}`);
      continue;
    }
    const [a, b] = both.map((s) => s.drawn.get(JSON.stringify(d))!), why = [a, b].find((x) => typeof x === 'string');
    if (why !== undefined) not.push(`${t.name}, as it couldn’t be drawn: ${why}`);
    else drawings.push(compareDrawing(t, d, a as Drawn, b as Drawn));
  }
  const answer = (promises: Promises | null) => answered({ took, studios, assemblies, drawings, stays, not }, promises);
  // What has to hold, in the document as it would be. Its kernel is a new one, as nothing else is asked of this one.
  let promises: Promises | null = null;
  const touched = checksReached(new Set([...texts.keys(), ...unknown]), new Set(Object.keys(took)));
  if (touched.length) {
    watch?.told?.(answer(null));
    const until = performance.now() + 20_000;
    const after = supposedWorld(next, (id) => texts.get(id)?.[1] ?? carried.get(id), now, () => performance.now() > until || !!watch?.signal.aborted, kernel, watch?.signal);
    const breaks: object[] = [], doubts: object[] = [], mends: string[] = [], holds: string[] = [];
    for (const c of touched) {
      watch?.signal.throwIfAborted();
      const name = `${c.key} ${c.check.name}`;
      if (unknown.has(c.tab.id) || (c.tab.kind === 'assembly' && assemblyOf(c.tab).instances.some((i) => unknown.has(i.tab)))) { not.push(`check ${name}, as not all its parts could be built`); continue; }
      try {
        const v = await findOut(after, c.tab.id, c.check), was = c.state;
        if (v.state === 'broken' && was !== 'broken') breaks.push({ check: name, why: v.why, ...(was === 'stale' ? { before: 'not checked' } : {}) });
        else if (v.state === 'broken') breaks.push({ check: name, why: v.why, before: 'broken already' });
        else if (v.state === 'unsure') doubts.push({ check: name, why: v.why });
        else if (was === 'broken') mends.push(name);
        else if (was === 'stale') holds.push(name);
      } catch (x) {
        watch?.signal.throwIfAborted();
        not.push(`check ${name}, ${x instanceof NotNow ? 'as a travel can’t be looked at beforehand' : 'as there wasn’t time'}`);
      }
    }
    promises = { ...(breaks.length ? { would_break: breaks } : {}), ...(doubts.length ? { would_not_be_known: doubts } : {}), ...(mends.length ? { would_hold_again: mends } : {}), ...(holds.length ? { would_hold_but_not_checked_as_it_is: holds } : {}) };
  }
  return answer(promises);
}
interface Promises { would_break?: object[]; would_not_be_known?: object[]; would_hold_again?: string[]; would_hold_but_not_checked_as_it_is?: string[] }
export type WhatIf = ReturnType<typeof answered>;
/** All that was found, with what it comes to in a sentence. */
function answered({ took, studios, assemblies, drawings, stays, not }: { took: Supposed['took']; studios: object[]; assemblies: object[]; drawings: object[]; stays: string[]; not: string[] }, promises: Promises | null) {
  const broken = (promises?.would_break ?? []).filter((x: any) => x.before !== 'broken already').length + [...studios, ...assemblies, ...drawings].reduce((n: number, x: any) => n + (x.breaks?.length ?? 0), 0);
  const hits = assemblies.reduce((n: number, x: any) => n + (x.would_run_into_each_other?.length ?? 0) + (x.more_would_run_into_each_other ?? 0), 0), behind = assemblies.reduce((n: number, x: any) => n + (x.standard_parts_left_behind?.length ?? 0) + (x.more_standard_parts_left_behind ?? 0), 0);
  const besides = [...(hits ? [`${hits} ${hits === 1 ? 'pair' : 'pairs'} of parts would run into each other`] : []), ...(behind ? [`${behind} standard ${behind === 1 ? 'part' : 'parts'} would keep a size that no longer fits`] : [])].join(', and ');
  // What fails as it is leaves its parts unbuilt, so nothing can be said of what's made from them, and it isn't that nothing would break.
  const already = studios.reduce((n: number, x: any) => n + (x.failing_already?.length ?? 0) + (x.mended?.length ?? 0), 0), undrawn = drawings.filter((x: any) => x.failing_already).length;
  const failing = [...(already ? [`${already} ${already === 1 ? 'feature' : 'features'} in ${studios.filter((x: any) => x.failing_already || x.mended).map((x: any) => x.tab).join(' and ')}`] : []), ...(undrawn ? [`${undrawn} ${undrawn === 1 ? 'drawing' : 'drawings'}`] : [])].join(' and ');
  const doubt = failing ? `${failing} ${already + undrawn === 1 ? 'is' : 'are'} broken already, so what depends on ${already + undrawn === 1 ? 'it' : 'them'} couldn't be compared. ` : '';
  const result = !Object.keys(took).length ? 'They have those values already.'
    : !studios.length && !not.length && !promises ? 'Nothing uses what would change.'
    : `${doubt}${broken ? `${broken} ${doubt ? 'more ' : ''}${broken === 1 ? 'thing' : 'things'} would break.` : besides ? '' : doubt ? 'Nothing else looked at would break.' : 'Nothing looked at would break.'}${besides ? `${broken ? ' ' : ''}${besides}.` : ''} Nothing has been changed.`;
  const gone = studios.flatMap((x: any) => (x.faces_gone ?? []).map((g: any) => `${g.faces === 1 ? 'a face' : `${g.faces} faces`} of ${g.feature} in ${x.tab}`));
  return {
    result: gone.length ? `${result} The shape loses faces, though all of it builds: ${gone.join(', ')}.` : result,
    values: took,
    ...(studios.length ? { part_studios: studios } : {}),
    ...(assemblies.length ? { assemblies } : {}),
    ...(drawings.length ? { drawings } : {}),
    ...(promises ? { checks: Object.keys(promises).length ? promises : 'All those looked at would hold.' } : {}),
    ...(stays.length ? { stays_as_it_is: [...stays] } : {}),
    ...(not.length ? { not_looked_at: [...not] } : {}),
  };
}
