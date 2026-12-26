import { parseAssembly, type AssemblyData, type InstanceData } from '../assembly/model';
import { loadStudio, readStudio, type PartMesh, type StudioParts } from '../assembly/parts';
import { suppose } from '../assembly/store';
import { typedDoubt } from '../drawing/callout';
import { layOut, modelOfParts, movedCircles } from '../drawing/follow';
import { readSheet } from '../drawing/sheet';
import { parseDrawing, type DrawingData } from '../drawing/store';
import { wholeText } from '../engine/blobs';
import { Engine, EngineCrash, heavyText } from '../engine/client';
import { storage, tidyError } from '../store/doc';
import { activeTab, tabById, tabDocumentText, tabs, type Tab } from '../store/tabs';
import { findOut, NotNow, type World } from '../checks/kinds';
import { checks, world } from '../checks/store';
import { applied, assemblies as usingAssemblies, copiesIn, evaluate, limitNames, shared, sharedByName, upToDate, type Shared, type SharedOp, type Value } from '../store/variables';

/**
 * What would happen if some variables had other values, found out on copies: the texts are changed here and built in an
 * engine of their own, and assemblies and drawings are worked out from those. Nothing in the document is touched.
 */

const r3 = (x: number) => Math.round(x * 1000) / 1000 + 0;
const same = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
const assemblyOf = (t: Tab) => parseAssembly(storage.get(`schmishape.assembly.${t.id}`));
const drawingOf = (t: Tab) => parseDrawing(storage.get(`schmishape.drawing.${t.id}`));
const ofKind = (kind: Tab['kind']) => tabs().filter((t) => t.kind === kind);

/** The assemblies and drawings made from these Part Studios, a drawing of such an assembly too. `also` has other assemblies that count. */
export function madeFrom(studios: Set<string>, also = new Set<string>()): Tab[] {
  const assemblies = ofKind('assembly').filter((t) => also.has(t.id) || assemblyOf(t).instances.some((i) => studios.has(i.tab)));
  const sources = new Set([...studios, ...assemblies.map((t) => t.id)]);
  return [...assemblies, ...ofKind('drawing').filter((t) => sources.has(drawingOf(t)?.source.tab ?? ''))];
}

interface Built { failed: Map<number, { name: string; why: string }>; blocked: number; notes: string[]; bodies: Map<string, { volume: number; size: number[] }>; studio: StudioParts }
async function build(e: Engine, text: string): Promise<Built> {
  const opened = await e.call('document_open', { text });
  if (!opened.ok) throw new Error(tidyError(opened.text));
  const summary = JSON.parse((await e.call('rebuild')).text);
  const listed = await e.call('bodies_list');
  const bodies = listed.ok ? JSON.parse(listed.text) as { body: string; volume?: number; box_min: number[]; box_max: number[] }[] : [];
  return {
    failed: new Map(summary.features.filter((f: any) => f.state === 'failed').map((f: any) => [f.id, { name: f.name, why: tidyError(f.error ?? 'It can’t be built.') }])),
    blocked: summary.features.filter((f: any) => f.state === 'blocked').length,
    notes: summary.notes ?? [],
    bodies: new Map(bodies.map((b) => [b.body, { volume: b.volume ?? 0, size: b.box_max.map((x, i) => x - b.box_min[i]) }])),
    studio: await readStudio(e, text),
  };
}

function compareStudio(t: Tab, was: Built, now: Built) {
  const label = (b: Built, body: string) => b.studio.parts.find((p) => p.kernel === body)?.label ?? body;
  const breaks = [...now.failed].filter(([id]) => !was.failed.has(id)).map(([id, f]) => ({ feature: `f${id} ${f.name}`, why: f.why }));
  const mended = [...was.failed].filter(([id]) => !now.failed.has(id) && !now.blocked).map(([id, f]) => `f${id} ${f.name}`);
  const still = [...now.failed].filter(([id]) => was.failed.has(id)).map(([id, f]) => `f${id} ${f.name}`);
  const notes = now.notes.filter((n) => !was.notes.includes(n));
  const changes: object[] = [], unchanged: string[] = [];
  // A failure leaves the parts as they were before it, which says nothing about how they'd be.
  const whole = !now.failed.size && !was.failed.size;
  if (whole) {
    for (const [body, b] of now.bodies) {
      const a = was.bodies.get(body);
      if (!a) changes.push({ part: label(now, body), body, new: true, volume: r3(b.volume), size: b.size.map(r3) });
      else if (same(a.volume, b.volume) && a.size.every((x, i) => same(x, b.size[i]))) unchanged.push(label(now, body));
      else changes.push({ part: label(now, body), body, volume: [r3(a.volume), r3(b.volume)], size: [a.size.map(r3), b.size.map(r3)] });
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

type Parts = Map<string, StudioParts>;
/** For a preview, which draws what was worked out and stops asking when the values have moved on. It's filled in as far as the run gets. */
export interface Watch { signal: AbortSignal; was: Parts; now: Parts; assemblies: Map<string, AssemblyData> }
async function compareAssembly(t: Tab, was: Parts, now: Parts, next: Shared[], stays: string[], watch?: Watch) {
  const from = (parts: Parts) => (i: InstanceData): PartMesh | undefined => parts.get(i.tab)?.parts.find((p) => p.body === i.body);
  const before = assemblyOf(t), after = assemblyOf(t);
  const a = await suppose(before, from(was), shared()), b = await suppose(after, from(now), next);
  watch?.assemblies.set(t.id, after);
  const word = (id: string) => [...after.mates, ...(after.groups ?? []), ...(after.relations ?? [])].find((m) => m.id === id)?.name ?? id;
  const breaks: object[] = [...b.failures].filter(([id]) => !a.failures.has(id)).map(([id, why]) => ({ [after.relations?.some((r) => r.id === id) ? 'relation' : 'mate']: `${id} ${word(id)}`, why }));
  for (const id of b.gone) if (!a.gone.includes(id)) breaks.push({ instance: `${id} ${a.names.get(id)}`, why: 'Its part would be gone.' });
  const moved = after.instances.flatMap((i, n) => {
    const p = before.instances[n].pose, q = i.pose;
    const turned = 1 - Math.abs(p.q.reduce((s, x, k) => s + x * q.q[k], 0)) > 1e-9;
    return turned || p.p.some((x, k) => Math.abs(x - q.p[k]) > 1e-3) ? [{ instance: `${i.id} ${b.names.get(i.id)}`, position: [p.p.map(r3), q.p.map(r3)], ...(turned ? { turned: true } : {}) }] : [];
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
  const kept = (after.positions ?? []).filter((p) => !Object.keys(p.typed ?? {}).length);
  if (kept.length) stays.push(`${t.name}, saved positions: ${kept.map((p) => p.name).join(', ')}`);
  return { tab: t.name, ...(breaks.length ? { breaks } : {}), ...(follows.length ? { follows } : {}), moved, ...(a.dof !== b.dof ? { ways_to_move: [a.dof, b.dof] } : {}) };
}

/** What a drawing says for itself, whatever the model does. */
function drawingStays(t: Tab, d: DrawingData, stays: string[]) {
  for (const v of d.drawing.views) if (v.type === 'section' && Array.isArray(v.point) && v.point.every((x) => typeof x === 'number')) stays.push(`${t.name}, section ${v.letter ?? v.id}: cuts at ${JSON.stringify(v.point.map(r3))}`);
  for (const x of d.drawing.dimensions) if (typeof x.text === 'string' && !x.text.includes('<>')) stays.push(`${t.name}, dimension ${x.id}: its text “${x.text}”`);
}
async function drawn(e: Engine, d: DrawingData, text: string, parts: StudioParts) {
  const model = modelOfParts(parts, d.source.body ?? null);
  const laid = layOut(d.drawing, model, {}, { moved: new Map(), scales: new Map(), offsets: new Map() }, true);
  const r = await e.drawing({ drawing: laid.drawing, doc: await wholeText(text), ...(d.source.body ? { body: d.source.body } : {}), format: 'svg' });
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
async function compareDrawing(e: Engine, t: Tab, d: DrawingData, [was, now]: [string, string], [before, after]: [StudioParts, StudioParts]) {
  const a = await drawn(e, d, was, before), b = await drawn(e, d, now, after);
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

/** `of` is the Part Studio whose own variables may be meant, if there is one. An error is something wrong with what was asked. */
export async function whatIf(values: Record<string, Value>, of: Tab | undefined = activeTab(), watch?: Watch) {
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

  const not: string[] = [], stays: string[] = [];
  const studios: object[] = [], assemblies: object[] = [], drawings: object[] = [];
  const was: Parts = watch?.was ?? new Map(), now: Parts = watch?.now ?? new Map(), texts = new Map<string, [string, string]>(), unknown = new Set<string>();
  let e: Engine | null = null;
  // Stopping ends the engine at once, and what was waiting for it comes back as a crash.
  watch?.signal.addEventListener('abort', () => e?.dispose());
  try {
    for (const t of ofKind('part-studio')) {
      watch?.signal.throwIfAborted();
      const before = tabDocumentText(t.id);
      if (!before) continue;
      const changed = JSON.parse(before);
      if (t === studio) for (const p of changed.parameters ?? []) if (Object.hasOwn(own, p.name)) p.value = own[p.name];
      const after = upToDate(JSON.stringify(changed), next);
      const goal = JSON.parse(after);
      if (JSON.stringify(goal) === JSON.stringify(JSON.parse(before))) continue;
      if (heavyText(before)) {
        not.push(`${t.name}, as its large import takes minutes to build`);
        unknown.add(t.id);
        continue;
      }
      try {
        await evaluate(goal.parameters ?? []);
      } catch (x) {
        studios.push({ tab: t.name, breaks: [{ variables: `They can’t be worked out: ${(x as Error).message}` }] });
        unknown.add(t.id);
        continue;
      }
      for (const f of goal.features ?? []) if (f.type === 'hole' && typeof f.size === 'string' && !f.suppressed) stays.push(`${t.name}, f${f.id} ${f.name}: size ${f.size}`);
      try {
        e ??= new Engine();
        const a = await build(e, before), b = await build(e, after);
        studios.push(compareStudio(t, a, b));
        was.set(t.id, a.studio);
        now.set(t.id, b.studio);
        texts.set(t.id, [before, after]);
      } catch (x) {
        watch?.signal.throwIfAborted();
        unknown.add(t.id);
        if (!(x instanceof EngineCrash)) studios.push({ tab: t.name, breaks: [{ why: (x as Error).message }] });
        else {
          studios.push({ tab: t.name, breaks: [{ why: 'The kernel crashed on it.' }] });
          e?.dispose();
          e = null;
        }
      }
    }
    // An assembly may only use one in its mates.
    const mated = next.filter((v) => !same(sharedByName(v.name)!.now, v.now)).flatMap((v) => usingAssemblies.using(v.name)).map((x) => x.id);
    const reached = madeFrom(new Set([...texts.keys(), ...unknown]), new Set(mated));
    for (const t of reached.filter((x) => x.kind === 'assembly')) {
      watch?.signal.throwIfAborted();
      const uses = new Set(assemblyOf(t).instances.map((i) => i.tab));
      if ([...uses].some((id) => unknown.has(id))) {
        not.push(`${t.name}, as not all its parts could be built`);
        continue;
      }
      for (const id of uses) if (!was.has(id) && tabById(id)) { const s = await loadStudio(id, tabDocumentText(id)); was.set(id, s); now.set(id, s); }
      assemblies.push(await compareAssembly(t, was, now, next, stays, watch));
      not.push(`whether parts of ${t.name} would be in the same place, ${assemblyOf(t).positions?.length ? 'whether its saved positions would still fit, ' : ''}and its patterns and exploded views`);
    }
    for (const t of reached.filter((x) => x.kind === 'drawing')) {
      watch?.signal.throwIfAborted();
      const d = drawingOf(t)!, both = texts.get(d.source.tab);
      drawingStays(t, d, stays);
      if (!both) not.push(`${t.name}, ${unknown.has(d.source.tab) ? 'as its parts couldn’t be built' : 'as it’s of an assembly'}`);
      else {
        try {
          drawings.push(await compareDrawing((e ??= new Engine()), t, d, both, [was.get(d.source.tab)!, now.get(d.source.tab)!]));
        } catch (x) {
          watch?.signal.throwIfAborted();
          not.push(`${t.name}, as it couldn’t be drawn: ${(x as Error).message}`);
          if (x instanceof EngineCrash) { e?.dispose(); e = null; }
        }
      }
    }
  } finally {
    (e as Engine | null)?.dispose();
  }
  // What has to hold, in the document as it would be. Its kernel is a new one, as nothing else is asked of this one.
  let promises: { would_break?: object[]; would_not_be_known?: object[]; would_hold_again?: string[] } | null = null;
  const changing = new Set(Object.keys(took));
  const touched = checks().filter((c) => texts.has(c.tab.id) || unknown.has(c.tab.id) || (c.tab.kind === 'assembly' && [...assemblyOf(c.tab).instances.map((i) => i.tab)].some((id) => texts.has(id) || unknown.has(id))) || [...limitNames([c.check])].some((n) => changing.has(n)) || (c.tab.kind === 'assembly' && [...changing].some((n) => usingAssemblies.using(n).some((t) => t.id === c.tab.id))));
  if (touched.length) {
    const until = performance.now() + 20_000;
    let own: Engine | null = null;
    watch?.signal.addEventListener('abort', () => own?.dispose());
    const after: World = { ...world(() => performance.now() > until || !!watch?.signal.aborted), text: (id) => texts.get(id)?.[1] ?? (tabById(id)?.kind === 'assembly' ? storage.get(`schmishape.assembly.${id}`) : tabDocumentText(id)) ?? '', studio: async (id) => now.get(id) ?? loadStudio(id, tabDocumentText(id)), shared: next, supposed: true, stands: new Map(), kernel: () => (own ??= new Engine()) };
    const breaks: object[] = [], doubts: object[] = [], mends: string[] = [];
    try {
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
        } catch (x) {
          watch?.signal.throwIfAborted();
          not.push(`check ${name}, ${x instanceof NotNow ? 'as a travel can’t be looked at beforehand' : 'as there wasn’t time'}`);
        }
      }
    } finally {
      (own as Engine | null)?.dispose();
    }
    promises = { ...(breaks.length ? { would_break: breaks } : {}), ...(doubts.length ? { would_not_be_known: doubts } : {}), ...(mends.length ? { would_hold_again: mends } : {}) };
  }
  const broken = (promises?.would_break ?? []).filter((x: any) => x.before !== 'broken already').length + [...studios, ...assemblies, ...drawings].reduce((n: number, x: any) => n + (x.breaks?.length ?? 0), 0);
  const result = !Object.keys(took).length ? 'They have those values already.'
    : !studios.length && !not.length && !promises ? 'Nothing uses what would change.'
    : `${broken ? `${broken} ${broken === 1 ? 'thing' : 'things'} would break.` : 'Nothing looked at would break.'} Nothing has been changed.`;
  return {
    result,
    values: took,
    ...(studios.length ? { part_studios: studios } : {}),
    ...(assemblies.length ? { assemblies } : {}),
    ...(drawings.length ? { drawings } : {}),
    ...(promises ? { checks: Object.keys(promises).length ? promises : 'All those looked at would hold.' } : {}),
    ...(stays.length ? { stays_as_it_is: stays } : {}),
    ...(not.length ? { not_looked_at: not } : {}),
  };
}
