import { createEffect, createMemo, createRoot, createSignal, on } from 'solid-js';
import { madeOf, asm } from '../assembly/store';
import { activeDef } from '../features/dialog';
import { previewOpen } from '../preview/store';
import { doc, mesh } from '../store/doc';
import { clipPlane, section } from '../store/section';
import { inAssembly, tabDocumentText } from '../store/tabs';
import { hiddenParts, mode } from '../store/ui';
import { dark } from '../ui/theme';
import type { MeshData } from '../engine/client';
import type { Pose } from '../assembly/solver';
import { view } from '../viewport/instance';
import { add, dot, quatRotate, scale, sub, type Quat, type V3 } from '../viewport/math';
import type { ThickShape, Thickness } from '../viewport/renderer';
import { DEFAULTS, setPrintSettings, settingsIn } from './check';
import { TONES, topOf } from './scale';
import type { Field, Probe } from './thickness';
import type { Measured, Probed, ThickAsk } from './thickworker';

/**
 * The parts in the view colored by how thick their walls are. They're measured in a worker of their own, one after another,
 * and each is colored as soon as it's done. What an edit leaves as it was isn't measured again, and neither is an
 * assembly's part that's only moved, or used twice.
 */
export const [thickOpen, setThickOpen] = createSignal(false);

/** One part to color: which shape it has, where it stands, and its faces by the mesh's numbers, or only the first if they're in a row. */
interface Place { key: string; pose: Pose | null; first: number; faces: number[] | null }

/** Colors are of the model as it is: not of a dialog's preview, other values, or a sketch being drawn. */
export const thickShown = createRoot(() => createMemo(() => thickOpen() && !activeDef() && !previewOpen() && mode() !== 'sketch' && !!mesh()?.indices.length));

let worker: Worker | null = null, next = 1;
/** What the worker was given to measure and hasn't answered. */
let busyWith: string | null = null;
const waiting = new Map<number, { done: (r: any) => void; failed: (e: Error) => void }>();
/** The parts the worker has. */
let given = new Set<string>();
function stop() {
  worker?.terminate();
  worker = null;
  given = new Set();
  busyWith = null;
  for (const w of waiting.values()) w.failed(new Error('stopped'));
  waiting.clear();
}
function tell(ask: ThickAsk, id = 0) {
  if (!worker) {
    worker = new Worker(new URL('./thickworker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { const w = waiting.get(data.id); waiting.delete(data.id); if (data.error) w?.failed(new Error(data.error)); else w?.done(data.result); };
    worker.onerror = () => {
      const was = busyWith;
      stop();
      if (was) setFailed(new Set(failed()).add(was));
      void measure();
    };
  }
  worker.postMessage({ id, ask });
}
function ask<T>(what: ThickAsk): Promise<T> {
  return new Promise((done, failed) => { const id = next++; waiting.set(id, { done, failed }); tell(what, id); });
}

// What each part is called here: the same for as long as its mesh is the same.
let named = 0;
const names = new WeakMap<object, string>();
const nameOf = (m: object) => { let n = names.get(m); if (!n) names.set(m, (n = `m${++named}`)); return n; };
/** The mesh a part is out of, to give to the worker. */
type Source = { mesh: Pick<MeshData, 'positions' | 'normals' | 'faceIds' | 'indices'>; parts: { key: string; faces?: number[] }[] };

const placed = createRoot(() => createMemo((): { places: (Place | null)[]; sources: Map<string, Source> } => {
  const m = thickShown() ? mesh() : null, sources = new Map<string, Source>();
  if (!m) return { places: [], sources };
  const items = madeOf(m);
  if (items) return { sources, places: items.map(({ part, pose, first }) => {
    if (part.sheet) return null;
    const key = nameOf(part);
    sources.set(key, { mesh: part, parts: [{ key }] });
    return { key, pose, first, faces: null };
  }) };
  if (inAssembly()) return { places: [], sources };
  const hidden = hiddenParts(), of = nameOf(m), solid = m.parts.map((p, i) => ({ p, i, key: `${of}.${i}` })).filter(({ p }) => !p.sheet), source: Source = { mesh: m, parts: solid.map(({ p, key }) => ({ key, faces: p.faces })) };
  const places = m.parts.map((): Place | null => null);
  for (const { p, i, key } of solid) { sources.set(key, source); if (!hidden.has(i)) places[i] = { key, pose: null, first: 0, faces: p.faces }; }
  return { places, sources };
}, undefined, { equals: false }));

/** What's been measured, by part, and by what the part looks like. */
const [fields, setFields] = createSignal(new Map<string, { like: string; field: Field }>());
const [failed, setFailed] = createSignal(new Set<string>());
/** How long the last ones took, for the tests and the report. */
export const took: { key: string; ms: number; triangles: number }[] = [];

const wanted = createRoot(() => createMemo(() => [...new Set(placed().places.flatMap((p) => (p ? [p.key] : [])))], [], { equals: (a, b) => a.join() === b.join() }));
/** How many different parts there are to measure, and how many aren't done. */
export const thickProgress = createRoot(() => createMemo(() => ({ all: wanted().length, left: wanted().filter((k) => !fields().has(k) && !failed().has(k)).length, failed: wanted().filter((k) => failed().has(k)).length })));

/** The worker has a part's mesh, with those out of the same one. */
function give(key: string) {
  const s = placed().sources.get(key);
  if (!s || given.has(key)) return;
  const { positions, normals, faceIds, indices } = s.mesh;
  tell({ do: 'mesh', mesh: { positions, normals, faceIds, indices }, parts: s.parts });
  for (const p of s.parts) given.add(p.key);
}
async function measure() {
  if (busyWith) return;
  const key = wanted().find((k) => !fields().has(k) && !failed().has(k));
  if (!key) return;
  busyWith = key;
  try {
    give(key);
    const like = new Map([...fields().values()].map((f) => [f.like, f]));
    // A few parts are looked at closely, and many more coarsely, so that they're no more to draw.
    const r = await ask<Measured>({ do: 'measure', key, places: Math.round(Math.max(4000, Math.min(40_000, 120_000 / wanted().length))), have: [...like.keys()] });
    took.push({ key, ms: Math.round(r.ms), triangles: r.field?.faces.length ?? 0 });
    if (took.length > 200) took.shift();
    setFields(new Map(fields()).set(key, r.field ? { like: r.like, field: r.field } : like.get(r.like)!));
  } catch {
    // If it was stopped the part is asked for again when it's wanted again.
    if (busyWith === key) setFailed(new Set(failed()).add(key));
    else return;
  }
  busyWith = null;
  void tidy();
  void measure();
}
/** What's no longer in the view is only kept until its successor is measured, in case it's the same. */
function tidy() {
  if (thickProgress().left) return;
  const keep = new Set([...wanted(), ...placed().sources.keys()]);
  if ([...fields().keys()].some((k) => !keep.has(k))) setFields(new Map([...fields()].filter(([k]) => keep.has(k))));
  if ([...given].some((k) => !keep.has(k))) { given = new Set([...given].filter((k) => keep.has(k))); tell({ do: 'keep', keys: [...given] }); }
}
createRoot(() => createEffect(on([wanted, thickOpen], () => {
  if (!thickOpen()) {
    stop();
    setFields(new Map());
    setFailed(new Set<string>());
    return;
  }
  // One that's under way for a model that's gone would hold up the new one.
  if (busyWith && !wanted().includes(busyWith) && wanted().length) stop();
  void measure();
})));

/** An assembly has no print settings, so there its limit is only for looking: the most any of its parts asks for, if nothing was typed. */
const [typed, setTyped] = createSignal<number | null>(null);
const asked = new Map<string, number>();
function askedBy(text: string | null | undefined) {
  if (!text) return DEFAULTS.wall;
  let wall = asked.get(text);
  if (wall === undefined) {
    try { wall = settingsIn(JSON.parse(text).app).wall; } catch { wall = DEFAULTS.wall; }
    if (asked.size > 40) asked.clear();
    asked.set(text, wall);
  }
  return wall;
}
export const thickLimit = createRoot(() => createMemo(() => {
  if (!thickOpen()) return DEFAULTS.wall;
  if (!inAssembly()) return settingsIn(doc.app).wall;
  return typed() ?? (Math.max(0, ...[...new Set(asm().instances.filter((i) => !i.hidden).map((i) => i.tab))].map((t) => askedBy(tabDocumentText(t)))) || DEFAULTS.wall);
}));
export function setThickLimit(wall: number) {
  if (inAssembly()) setTyped(wall);
  else return setPrintSettings({ wall });
}
export const thickTop = createRoot(() => createMemo(() => topOf(thickLimit(), Math.max(0, ...wanted().flatMap((k) => { const f = fields().get(k)?.field; return f && f.most > 0 ? [f.mostly] : []; })))));

/** In a Part Studio a part's faces can be numbered in any order, so they get the mesh's numbers. */
const numbered = new WeakMap<Field, { faces: number[]; shape: ThickShape }>();
function shapeOf(f: Field, faces: number[] | null): ThickShape {
  if (!faces) return f;
  const was = numbered.get(f);
  if (was && (was.faces === faces || (was.faces.length === faces.length && was.faces.every((x, i) => x === faces[i])))) return was.shape;
  const shape: ThickShape = { positions: f.positions, normals: f.normals, mm: f.mm, faces: f.faces.map((x) => faces[x]) };
  numbered.set(f, { faces, shape });
  return shape;
}
/** What the view draws, or null while it's off. */
export const thickness = createRoot(() => createMemo((): Thickness | null => {
  if (!thickShown()) return null;
  const items = placed().places.flatMap((p) => { const f = p && fields().get(p.key)?.field; return p && f ? [{ shape: shapeOf(f, p.faces), pose: p.pose, first: p.first }] : []; });
  return { items, limit: thickLimit(), top: thickTop(), tones: dark() ? TONES.dark : TONES.light };
}));

/** What's under the pointer: the thickness there, or that it's no wall, and where on the screen. */
export const [pointed, setPointed] = createSignal<{ x: number; y: number; probe: Probe } | null>(null);
createRoot(() => createEffect(on([thickShown, mesh], () => setPointed(null))));
let latest: [number, number] | null = null, looking = false;
/** The pointer is over the view, or has left it. Only the last place it was at is looked at. */
export function pointAt(at: [number, number] | null) {
  latest = at;
  if (!at || !thickShown()) return void setPointed(null);
  if (looking) return;
  looking = true;
  void (async () => {
    while (latest) {
      const [x, y] = latest;
      latest = null;
      const found = await look(x, y).catch(() => null);
      // It has left the view meanwhile, or the model has changed.
      if (!latest) setPointed(found && thickShown() && !left ? { x, y, probe: found } : null);
    }
  })().finally(() => { looking = false; });
}
let left = false, stood = '';
/** Once the view has turned or moved, something else is under a pointer that stayed. */
export function viewDrawn() {
  const c = view.renderer?.camera, stands = c ? `${c.target} ${c.rot} ${c.halfH}` : '';
  if (stands === stood) return;
  stood = stands;
  if (pointed()) setPointed(null);
}
export const pointerIn = (is: boolean) => { left = !is; if (!is) { latest = null; setPointed(null); } };

async function look(x: number, y: number): Promise<Probe | null> {
  const r = view.renderer, m = mesh(), hit = r?.pick(x, y);
  if (!r || !m || (hit?.kind !== 'face' && hit?.kind !== 'edge')) return null;
  const at = m.parts.findIndex((p) => (hit.kind === 'face' ? p.faces : p.edges).includes(hit.id)), p = placed().places[at];
  if (!p || !fields().has(p.key)) return null;
  const way = scale(r.camera.back(), -1);
  let from = add(r.camera.unproject(x, y), scale(way, -4 * r.camera.depthRange()));
  // What a section cuts away isn't there to be met.
  const s = section(), cut = s && clipPlane(s);
  if (cut && dot(from, cut.normal) > cut.offset) {
    const down = dot(way, cut.normal);
    if (Math.abs(down) < 1e-9) return null;
    from = add(from, scale(way, (cut.offset - dot(from, cut.normal)) / down));
  }
  const back: Quat = p.pose ? [-p.pose.q[0], -p.pose.q[1], -p.pose.q[2], p.pose.q[3]] : [0, 0, 0, 1];
  const local = { from: (p.pose ? quatRotate(back, sub(from, p.pose.p)) : from) as V3, way: quatRotate(back, way) };
  give(p.key);
  let found = await ask<Probed>({ do: 'probe', key: p.key, ...local });
  if (found.gone) { given.delete(p.key); give(p.key); found = await ask<Probed>({ do: 'probe', key: p.key, ...local }); }
  return mesh() === m ? found.probe : null;
}
