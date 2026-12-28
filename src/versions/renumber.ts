// Gives things of one state of a document other numbers, wherever they're named. Two branches count on from the same place,
// so what's new on both has the same numbers, and one side's have to change before the two can be put together. It's only
// texts here, and nothing of the app, so a test can do it to any document: built again, it has to be the same shape.

/** What a feature's number becomes, for those that change. */
export type Numbers = ReadonlyMap<number, number>;
export type Names = ReadonlyMap<string, string>;

/** Fields that hold a feature's number by itself, or a list of them. */
const FEATURE = new Set(['sketch', 'made_by', 'guide', 'guides', 'of', 'with', 'sections', 'plane', 'planes', 'on_plane', 'neutral', 'reference', 'face', 'up_to_face', 'sketches_shown']);
/** What people wrote. It may look like a feature's name and be none. */
const WRITTEN = new Set(['name', 'note', 'notes', 'about', 'answer', 'text', 'description', 'title', 'label', 'variable_notes', 'variable_folders', 'shared']);
/** Where a part is named by itself, as `f8`, which could be a variable's name anywhere else. */
const PART = new Set(['body', 'bodies', 'tool', 'tools', 'part', 'parts', 'targets', 'target', 'keep', 'on', 'face', 'faces']);
const NAMED = /(^|[^\p{L}\p{N}_])f(\d+)(?![\p{L}\p{N}_])/gu;
/** Such as `f8:side.1`, `edge f6:bore|f8:end` and `f22:side.1@f23.1`, which no expression looks like. */
const PLACE = /(^|[^\p{L}\p{N}_])f\d+(\.\d+)*[:@~#[{|]/u;

/** A name of a part, face or edge with its features' new numbers. */
export const renamed = (s: string, to: Numbers) => (s.includes('f') ? s.replace(NAMED, (all, before, n) => { const now = to.get(Number(n)); return now === undefined ? all : `${before}f${now}`; }) : s);

/** Anything that names features: what it's put together of, picks, connectors, points of a drawing. `variables` are those whose names look like a part's. */
export function picksWith(v: any, to: Numbers, variables: boolean, key = ''): any {
  if (typeof v === 'number') return FEATURE.has(key) ? to.get(v) ?? v : v;
  if (typeof v === 'string') return variables && !PART.has(key) && !PLACE.test(v) ? v : renamed(v, to);
  if (Array.isArray(v)) return v.map((x) => picksWith(x, to, variables, key));
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => (WRITTEN.has(k) ? [k, x] : [renamed(k, to), picksWith(x, to, variables, k)])));
}

/** A feature. The curves in its sketch have numbers of their own, and only where they were taken from is a feature's. */
function featureWith(f: any, to: Numbers, variables: boolean): any {
  const { sketch, id, ...rest } = f, out = { id: to.get(id) ?? id, ...picksWith(rest, to, variables) };
  if (typeof sketch === 'number') out.sketch = to.get(sketch) ?? sketch;
  else if (sketch && typeof sketch === 'object') out.sketch = { ...sketch, ...(Array.isArray(sketch.entities) ? { entities: sketch.entities.map((e: any) => (e.from ? { ...e, from: picksWith(e.from, to, variables) } : e)) } : {}) };
  // In the order it was in, so that nothing but the numbers is different.
  return Object.fromEntries(Object.keys(f).map((k) => [k, out[k]]));
}

/** The features one is made from, by number: its sketch, its plane, those it copies. The document can't be opened without them before it. */
export function madeOf(f: any): Set<number> {
  const out = new Set<number>(), { sketch, id: _, ...rest } = f;
  const look = (v: any, key = '') => {
    if (typeof v === 'number') { if (FEATURE.has(key)) out.add(v); }
    else if (Array.isArray(v)) for (const x of v) look(x, key);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!WRITTEN.has(k)) look(x, k);
  };
  look(rest);
  if (typeof sketch === 'number') out.add(sketch);
  else for (const e of sketch?.entities ?? []) if (e.from) look(e.from);
  return out;
}

/** A Part Studio with other numbers for some of its features. */
export function studioWith(d: any, to: Numbers): any {
  if (!to.size) return d;
  const variables = (d.parameters ?? []).some((p: any) => /^f\d+$/.test(p.name)), { parts, print, sketch_links: links, ...app } = d.app ?? {};
  return {
    ...d,
    next_id: Math.max(d.next_id ?? 1, ...[...to.values()].map((n) => n + 1)),
    features: (d.features ?? []).map((f: any) => featureWith(f, to, variables)),
    // Parts are named by the keys there, and what's under them is written by people.
    ...(d.app ? { app: { ...picksWith(app, to, variables), ...(parts ? { parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [renamed(k, to), v])) } : {}), ...(links ? { sketch_links: Object.fromEntries(Object.entries(links).map(([k, v]) => [to.get(Number(k)) ?? k, v])) } : {}), ...(print ? { print: picksWith(print, to, variables) } : {}) } } : {}),
  };
}

// ----- Assemblies and drawings, which name tabs, parts of them and each other -----

export interface World {
  /** The features' new numbers in each Part Studio, by its tab as it was. */
  features: ReadonlyMap<string, Numbers>;
  /** The new ids of an assembly's things, by its tab as it was. */
  things: ReadonlyMap<string, Names>;
  tabs: Names;
  /** The assembly a subassembly is of, and the Part Studio an instance is of, by where it's used. */
  subs: (tab: string, id: string) => string | undefined;
  partOf: (tab: string, instance: string) => string | undefined;
}
const NONE: Numbers = new Map();

/** An id in an assembly. One of a subassembly's has the way down to it, such as `s5/i2`, and the parts of that are named where they're from. */
export function idWith(id: string, tab: string, w: World): string {
  let at: string | undefined = tab;
  return id.split('/').map((step) => {
    // A pattern's copies have the pattern's id and their instance's, and a joint its mate's and which way: `p3.2.i1`, `m4.turn`.
    const names = at === undefined ? undefined : w.things.get(at), next: string | undefined = at === undefined ? undefined : w.subs(at, step);
    at = next;
    return names ? step.split(/([.:|])/).map((x) => names.get(x) ?? x).join('') : step;
  }).join('/');
}

/** Everything in an assembly but the names of faces and what was written. */
function thingsWith(v: any, tab: string, w: World, key = ''): any {
  if (typeof v === 'string') return key === 'tab' ? w.tabs.get(v) ?? v : idWith(v, tab, w);
  if (Array.isArray(v)) return v.map((x) => thingsWith(x, tab, w, key));
  if (!v || typeof v !== 'object') return v;
  if (typeof v.ref === 'string' && v.frame) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => (WRITTEN.has(k) || k === 'body' || k === 'type' || k === 'kind' ? [k, x] : k === 'typed' ? [k, keysWith(x, tab, w)] : [idWith(k, tab, w), thingsWith(x, tab, w, k)])));
}
/** What was typed is kept by where it was, and is an expression itself. */
const keysWith = (o: any, tab: string, w: World) => (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, x]) => [idWith(k, tab, w), x])) : o);

export function assemblyWith(d: any, tab: string, w: World): any {
  const on = (instance: string) => w.features.get(w.partOf(tab, instance) ?? '') ?? NONE, pick = (c: any, instance: string) => (c ? picksWith(c, on(instance), false) : c);
  const out = thingsWith({
    ...d,
    instances: d.instances.map((i: any) => ({ ...i, body: renamed(i.body, w.features.get(i.tab) ?? NONE) })),
    mates: d.mates.map((m: any) => ({ ...m, ca: pick(m.ca, m.a), cb: pick(m.cb, m.b) })),
    ...(d.patterns ? { patterns: d.patterns.map((p: any) => (p.axis?.connector ? { ...p, axis: { ...p.axis, connector: pick(p.axis.connector, p.axis.instance) } } : p)) } : {}),
    ...(d.replicates ? { replicates: d.replicates.map((r: any) => ({ ...r, connector: pick(r.connector, r.target) })) } : {}),
  }, tab, w);
  // What a check may be is an expression, and may use a variable with such a name.
  if (d.checks) out.checks = out.checks.map((c: any, i: number) => ({ ...c, ...(d.checks[i].least !== undefined ? { least: d.checks[i].least } : {}), ...(d.checks[i].most !== undefined ? { most: d.checks[i].most } : {}) }));
  return out;
}

/** A drawing: the points it's tied to, of a Part Studio or of an assembly's instances, and `own`, the new numbers of its own views and dimensions. */
export function drawingWith(d: any, w: World, own: Numbers = NONE): any {
  const { tab, body } = d.source, assembly = w.things.has(tab), of = w.features.get(tab) ?? NONE;
  const instance = (x: any): any => (typeof x === 'string' ? idWith(x, tab, w) : x), first = (x: any) => String(Array.isArray(x) ? x.join('/') : x);
  const points = (v: any, key = ''): any => {
    if (Array.isArray(v)) return v.map((x) => points(x, key));
    if (!v || typeof v !== 'object') return typeof v === 'string' ? (key === 'text' || key === 'letter' || key === 'type' || key === 'along' || key === 'instance' || key === 'whole' ? (key === 'instance' || key === 'whole' ? instance(v) : v) : renamed(v, of)) : v;
    if (v.instance !== undefined && !('view' in v)) {
      const { instance: i, ...rest } = v;
      return { ...v, ...picksWith(rest, w.features.get(w.partOf(tab, first(i)) ?? '') ?? NONE, false), instance: Array.isArray(i) ? i.map(instance) : instance(i) };
    }
    if (typeof v.sketch === 'number' || Array.isArray(v.faces) || typeof v.face === 'string' || v.edge !== undefined && Object.keys(v).length === 1) return picksWith(v, of, false);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'made' && assembly ? x : points(x, k)]));
  };
  const numbered = (x: any) => ({ ...x, ...(own.has(x.id) ? { id: own.get(x.id) } : {}), ...(own.has(x.view) ? { view: own.get(x.view) } : {}), ...(typeof x.of === 'number' && own.has(x.of) ? { of: own.get(x.of) } : {}) });
  const k = d.drawing, list = (l: any) => (Array.isArray(l) ? l.map((x: any) => numbered(points(x))) : l);
  return {
    ...d,
    source: { ...d.source, tab: w.tabs.get(tab) ?? tab, ...(body ? { body: assembly ? body : renamed(body, of) } : {}) },
    drawing: { ...k, views: list(k.views), dimensions: list(k.dimensions), ...(k.balloons ? { balloons: list(k.balloons) } : {}), next_id: Math.max(k.next_id ?? 1, ...[...own.values()].map((n) => n + 1)) },
  };
}
