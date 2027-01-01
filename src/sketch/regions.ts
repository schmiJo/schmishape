import earcut from 'earcut';
import { engine, type Engine } from '../engine/client';
import { savedAnswer, saveAnswer } from './answers';
import { fromTo, inOnePlane, sketchesCut } from './cuts';
import { followAreas } from './follow';
import { segPoints, type Plane, type V2 } from './geometry';
import { textOutlinesOf } from './text';

/** A closed area a sketch's curves make, ready to draw and to pick. */
export interface SketchRegion {
  /** The kernel's name for it, which survives solving, dragging and dimension changes. */
  id: string;
  /** How many outlines surround it. Odd is a hole until someone picks it. */
  depth: number;
  area: number;
  /** The outline first, then any holes. */
  loops: V2[][];
  points: V2[];
  triangles: number[];
  /** Only there with the edges of the face the sketch is on: a part's edge closes it or cuts it out of a larger one. */
  imprint?: boolean;
  /** What surrounds it is the face's own outline, as the face around a circle drawn in the middle of it. */
  aroundAll?: boolean;
  /** The face has changed since the sketch was made and this is how it was then: only there for what was picked of it before. */
  before?: boolean;
  /** Other sketches in the same plane whose lines cut it out: only there for one that has such a line round it. */
  with?: number[];
  /** Another sketch on show has the very same piece, which is the one to click. */
  twin?: boolean;
  /** The curves round its outside, each with the way it runs. Several areas can have the same ones. */
  round?: string;
}

/**
 * Marks an area made with a face's edges among the picks, so it's one id everywhere in the app. The kernel has it apart.
 * The first is with the edges the face had when the sketch was made, and the second with those it has where it's picked,
 * after whatever was added to the part since.
 */
const IMPRINT = '!', HERE = '^', WITH = '&';
/** What an id in the app says: the kernel's own id, whether a face's edges are in it, and the sketches that cut it, as in `r12^&19,23`. */
function readId(id: string): { region: string; mark: string; with: number[] } {
  const [own, others] = id.split(WITH), mark = own.endsWith(IMPRINT) ? IMPRINT : own.endsWith(HERE) ? HERE : '';
  return { region: mark ? own.slice(0, -1) : own, mark, with: others ? others.split(',').map(Number) : [] };
}
const withMark = (others: number[]) => (others.length ? WITH + [...new Set(others)].sort((a, b) => a - b).join() : '');
/** The other sketches a picked area is cut by, which it needs as much as its own. */
export const cutBy = (id: string) => readId(id).with;
/** An area as a feature names it: by its id if it's in the feature's own sketch, and otherwise with its sketch. */
export const regionJson = (p: RegionPick, own?: number) => {
  const { region, mark, with: others } = readId(p.id);
  if (!mark && !others.length) return p.sketch === own ? region : { sketch: p.sketch, region };
  return { sketch: p.sketch, region, ...(mark ? { imprint: mark === HERE ? ('here' as const) : (true as const) } : {}), ...(others.length ? { with: others } : {}) };
};
/** The id the app picks an area by, from how a feature names it. */
export const regionId = (r: { region: string; imprint?: boolean | 'here'; with?: number[] }) => r.region + (r.imprint === 'here' ? HERE : r.imprint ? IMPRINT : '') + withMark(r.with ?? []);

function loopPoints(segs: any[]): V2[] {
  const out: V2[] = [];
  const same = (a: V2, b: V2) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
  for (const seg of segs) {
    for (const p of segPoints(seg)) {
      if (!out.length || !same(out[out.length - 1], p)) out.push(p);
    }
  }
  if (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  return out;
}

/** What the kernel names an area by: the curves round it, each once for a run of it, with the way they're walked. */
export function roundOf(segs: any[]): string {
  const words = segs.map((s) => {
    const forward = s.type === 'line' ? s.b[0] > s.a[0] || (s.b[0] === s.a[0] && s.b[1] > s.a[1]) : s.type === 'spline' ? s.t1 > s.t0 : s.a1 > s.a0;
    return `${s.sketch ?? ''}.${s.entity ?? JSON.stringify(s.edge ?? '')}${forward ? '+' : '-'}`;
  }).filter((w, i, all) => w !== all[(i || all.length) - 1] || all.length === 1);
  return words.sort().join(' ');
}

function readRegion(r: any): SketchRegion {
  const loops = [r.outer, ...r.holes].map(loopPoints);
  const points = loops.flat();
  const holes: number[] = [];
  let at = 0;
  for (const loop of loops.slice(0, -1)) {
    at += loop.length;
    holes.push(at);
  }
  return { id: r.id, depth: r.depth, area: r.area, loops, points, triangles: earcut(points.flat(), holes), round: roundOf(r.outer) };
}

/** A straight line of a solved sketch, which a revolve can turn around. */
export interface SketchLine { id: number; start: V2; end: V2; construction: boolean }

/** One region of one sketch, as a dialog picks it. */
export interface RegionPick { sketch: number; id: string }

interface Solved { sketch: any; regions: SketchRegion[]; lines: SketchLine[]; texts: V2[][] }
/** A document whose areas are worked out, and the engine that has it open. */
export interface AreaWork {
  /** The one it's asked of, or the one in use. */
  by: Engine | null;
  /** Whether answers kept from an earlier visit are looked for: as it opens. After that a change hardly ever has any. */
  seek: boolean;
  known: Map<string, Solved>;
  fromPart: Map<string, unknown>;
  /** What the areas were worked out from last, to work out those a feature picks from in the same way. */
  lately: { drawn: Map<number, Drawn>; before: (at: number) => string; env: Record<string, number> } | null;
  solved: { lines: Map<number, SketchLine[]>; texts: Map<number, V2[][]>; entities: Map<number, any[]> } | null;
}
export const areaWork = (by: Engine | null, seek: boolean): AreaWork => ({ by, seek, known: new Map(), fromPart: new Map(), lately: null, solved: null });
const open = areaWork(null, false);
/** Says whether the document on show is being opened, so that its areas may be there from an earlier visit. */
export const seekSaved = (on: boolean) => { open.seek = on; };
/** Asks the kernel, or takes its answer from an earlier visit. `follows` is all the answer comes from beside what's asked. */
async function ask(w: AreaWork, tool: string, args: object, follows: string): Promise<{ ok: boolean; text: string }> {
  const key = short(`${tool} ${JSON.stringify(args)} ${follows}`), there = w.seek ? await savedAnswer(key) : undefined;
  if (there !== undefined) return { ok: true, text: there };
  const r = await (w.by ?? engine).call(tool, args);
  if (r.ok) saveAnswer(key, r.text);
  return r;
}
let linesBySketch = new Map<number, SketchLine[]>();
let textsBySketch = new Map<number, V2[][]>();
let entitiesBySketch = new Map<number, any[]>();

/**
 * A sketch's curves and points where its constraints put them. What the document keeps of them is from when the sketch was
 * last edited, so a size that's a variable may have moved them since.
 */
export const entitiesOf = (f: any): any[] => entitiesBySketch.get(f?.id) ?? f?.sketch?.entities ?? [];

/** A sketch's texts, as pieces of line round their letters, where its constraints put them. */
export const sketchTexts = (sketchId: number) => textsBySketch.get(sketchId) ?? [];

/** A sketch's straight lines, where its constraints put them. */
export const sketchLines = (sketchId: number) => linesBySketch.get(sketchId) ?? [];

/** All of that as it is now, to keep, and put back as it was kept. */
export const solvedNow = () => ({ lines: linesBySketch, texts: textsBySketch, entities: entitiesBySketch });
export function putSolved(s: ReturnType<typeof solvedNow>) {
  linesBySketch = s.lines;
  textsBySketch = s.texts;
  // One kept by an earlier version has none.
  entitiesBySketch = s.entities ?? new Map();
}

/** Lines, including a part's straight edges brought into the sketch, which a revolve can turn around too. */
const readLines = (sketch: any): SketchLine[] =>
  (sketch?.entities ?? [])
    .map((e: any) => (e.type === 'projected' ? { ...e.geometry, id: e.id, construction: e.construction !== false } : e))
    .filter((e: any) => e.type === 'line' && Array.isArray(e.start) && Array.isArray(e.end))
    .map((e: any) => ({ id: e.id, start: e.start, end: e.end, construction: !!e.construction }));

/** The areas that need the edges of the face a sketch is on, but for the face itself, which is picked as a face. */
async function imprinted(w: AreaWork, follows: string, sketch: any, context: unknown, mark = IMPRINT): Promise<SketchRegion[] | null> {
  const r = await ask(w, 'sketch_arrangement', { sketch, context, imprint: true }, follows);
  if (!r.ok) return null;
  const byEdges = (x: any) => x.outer.every((s: any) => s.entity === undefined);
  // A hole of the face as it is isn't something the sketch made.
  return (JSON.parse(r.text).regions as any[]).filter((x) => x.imprint && !x.face_only && !(x.off_face && byEdges(x)))
    .map((x) => ({ ...readRegion(x), id: x.id + mark, imprint: true, aroundAll: byEdges(x) }));
}

const sameArea = (a: SketchRegion, b: SketchRegion) =>
  a.loops.length === b.loops.length && Math.abs(a.area - b.area) <= 1e-7 * Math.max(1, a.area) &&
  a.loops.every((l, i) => l.length === b.loops[i].length && l.every((p, k) => Math.hypot(p[0] - b.loops[i][k][0], p[1] - b.loops[i][k][1]) < 1e-6));

/**
 * What a sketch gets from the part, by all that it follows from: the steps before it and the values of the variables. The
 * kernel can take seconds over it, and most changes, such as a name, a color or a check, leave all of that as it was.
 */
const FROM_PART = 200;
/** A long text in 28 letters, so that a large document isn't kept once for each of its sketches. */
function short(text: string): string {
  const half = (seed: number) => {
    let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
  };
  return half(0) + half(0x9e3779b9);
}
async function onceFor<T>({ fromPart }: AreaWork, long: string, find: () => Promise<T>, good: (got: T) => boolean): Promise<T> {
  const key = short(long);
  const got = fromPart.has(key) ? (fromPart.get(key) as T) : await find();
  // What didn't work out is asked again: it may have been stopped.
  if (!good(got)) return got;
  // The one used longest ago goes first.
  fromPart.delete(key);
  fromPart.set(key, got);
  if (fromPart.size > FROM_PART) fromPart.delete(fromPart.keys().next().value!);
  return got;
}
/** The steps before a place, as far as they shape the part: their names don't. */
function stepsBefore(features: any[], env: Record<string, number>) {
  const upTo = [short(JSON.stringify(env))];
  for (const { name, ...rest } of features) upTo.push(short(upTo[upTo.length - 1] + JSON.stringify(rest)));
  return (at: number) => upTo[Math.min(at, features.length)];
}

/**
 * The areas a sketch makes on its face as the face is at `at`, the place in the history they're picked from. One that was
 * there when the sketch was made is picked as it was then, so nothing between the two can take it away. The others need
 * the edges added since, and those that have gone stay on record for the features that already use them.
 */
async function onItsFace(w: AreaWork, sketch: any, plane: unknown, position: number, at: number, changed: boolean, before: (at: number) => string): Promise<SketchRegion[]> {
  const key = (upto: number) => JSON.stringify([sketch, plane, position]) + before(upto);
  const then = (await onceFor(w, key(position), () => imprinted(w, before(position), sketch, { plane, position }), (x) => !!x)) ?? [];
  const now = changed ? await onceFor(w, `${key(at)}${HERE}${at}`, () => imprinted(w, before(at), sketch, { plane, position, edges_at: at }, HERE), (x) => !!x) : null;
  // The face may have gone by then, and then what it was is all there is to pick from.
  if (!now) return then;
  const bare = (r: SketchRegion) => r.id.slice(0, -1);
  const kept = then.filter((t) => now.some((n) => bare(n) === bare(t) && sameArea(n, t)));
  return [...kept, ...now.filter((n) => !kept.some((k) => bare(k) === bare(n))), ...then.filter((t) => !kept.includes(t)).map((t) => ({ ...t, before: true }))];
}

/** What decides which sketches cut each other's areas. */
export interface Cutting {
  /** The sketches on show: what can't be seen cuts nothing. */
  shown: number[];
  planes: Map<number, Plane>;
  /** What an open dialog has picked, which stays there to be seen and dropped even if what cut it is hidden. */
  picked: RegionPick[];
}
interface Drawn { f: any; position: number; sketch: any; /** It follows from the part before it. */ ofPart: boolean; own: SketchRegion[] }

/** The areas features name together with other sketches, by the sketch they're in. */
function namedCuts(features: any[], picked: RegionPick[]) {
  const out = new Map<number, Set<string>>();
  const add = (sketch: number, id: string) => { if (cutBy(id).length) out.set(sketch, (out.get(sketch) ?? new Set()).add(id)); };
  for (const p of picked) add(p.sketch, p.id);
  for (const f of features) for (const list of [f.regions, f.sections]) {
    if (Array.isArray(list)) for (const r of list) if (typeof r?.region === 'string' && Array.isArray(r.with)) add(r.sketch, regionId(r));
  }
  return out;
}

/**
 * The pieces that other sketches' lines cut out of each sketch's areas. An area no such line touches isn't among them, as
 * it's there already, and one is named together with only those sketches that have a line round it, so that what's made of
 * it doesn't follow the others.
 */
async function cutAreas(w: AreaWork, features: any[], drawn: Drawn[], at: number, cutting: Cutting, env: Record<string, number>, before: (at: number) => string) {
  const out = new Map<number, SketchRegion[]>(), byId = new Map(drawn.map((d) => [d.f.id as number, d]));
  const all = (d: Drawn, mark: string, others: number[]) => {
    const list = others.map((id) => byId.get(id));
    if (list.some((o) => !o)) return Promise.resolve(null);
    const { plane } = d.f, context = { plane, position: d.position, ...(mark === HERE ? { edges_at: at } : {}), with: others };
    const part = mark || d.ofPart || list.some((o) => o!.ofPart) ? before(mark === HERE ? at : Math.max(d.position, ...list.map((o) => o!.position))) : '';
    const key = JSON.stringify([mark, d.sketch, plane, d.position, others, list.map((o) => [o!.f.plane, o!.f.sketch]), env, mark === HERE ? at : 0]) + part;
    return onceFor(w, key, async () => {
      const r = await ask(w, 'sketch_arrangement', { sketch: d.sketch, context, ...(mark ? { imprint: true } : {}) }, key);
      if (!r.ok) return null;
      return (JSON.parse(r.text).regions as any[]).flatMap((x): SketchRegion[] => {
        const round = [...new Set([x.outer, ...x.holes].flat().map((s: any) => s.sketch).filter((n: unknown) => typeof n === 'number'))] as number[];
        // One that needs no edge of the face is taken without them, and then doesn't follow what becomes of the face.
        const byEdges = x.outer.every((s: any) => s.entity === undefined);
        if (!round.length || !!x.imprint !== !!mark || x.face_only || (x.off_face && byEdges)) return [];
        return [{ ...readRegion(x), id: x.id + mark + withMark(others), with: round.sort((a, b) => a - b), ...(mark ? { imprint: true, aroundAll: byEdges } : {}) }];
      });
    }, (x) => !!x);
  };
  const pieces = async (d: Drawn, mark: string, others: number[]) => {
    let found = await all(d, mark, others);
    // One that's a hair out of the plane is refused, and shouldn't keep the rest from cutting.
    if (!found && others.length > 1) {
      const good: number[] = [];
      for (const o of others) if (await all(d, mark, [o])) good.push(o);
      if (good.length) found = await all(d, mark, (others = good));
    }
    const least: SketchRegion[] = [];
    for (const r of found ?? []) {
      const few = r.with!.length < others.length ? (await all(d, mark, r.with!))?.find((x) => sameArea(x, r)) : r;
      least.push(few ?? r);
    }
    return least;
  };
  const named = namedCuts(features, cutting.picked), shown = sketchesCut() ? drawn.filter((d) => d.position < at && !d.f.suppressed && cutting.shown.includes(d.f.id) && cutting.planes.has(d.f.id)) : [];
  // Whose area it lies in has a piece that several sketches make, and of those the one drawn last.
  const seen: { plane: Plane; whole: SketchRegion[]; cut: SketchRegion[]; rank: (mid: V2) => number }[] = [];
  for (const d of [...drawn].reverse()) {
    const plane = cutting.planes.get(d.f.id), found: SketchRegion[] = [];
    const others = shown.includes(d) ? shown.filter((o) => o !== d && inOnePlane(plane!, cutting.planes.get(o.f.id)!)).map((o) => o.f.id as number) : [];
    if (others.length) {
      found.push(...(await pieces(d, '', others)));
      if (d.f.plane?.on_face) found.push(...(await pieces(d, changesSince(features, d.position, at) ? HERE : IMPRINT, others)));
      seen.push({ plane: plane!, whole: d.own.filter((r) => !r.before && !found.some((x) => holds(r, x))), cut: [...found], rank: (mid) => (d.own.some((r) => !cutDepth(r) && contains(r, mid)) ? features.length : 0) + d.position });
    }
    for (const id of named.get(d.f.id) ?? []) {
      if (found.some((r) => r.id === id)) continue;
      const { mark, with: by } = readId(id), was = (await all(d, mark, by))?.find((r) => r.id === id);
      if (was) found.push({ ...was, before: true });
    }
    if (found.length) out.set(d.f.id, found);
  }
  const twins = new Set<SketchRegion>();
  for (const a of seen) for (const r of a.cut) {
    const mid = middle(r), rank = a.rank(mid);
    const more = seen.some((b) => {
      if (b === a || !inOnePlane(a.plane, b.plane)) return false;
      const there = fromTo(a.plane, b.plane, mid), same = (q: SketchRegion) => Math.abs(q.area - r.area) <= 1e-7 * Math.max(1, r.area) && contains(q, there);
      return b.whole.some(same) || (b.rank(there) > rank && b.cut.some(same));
    });
    if (more) twins.add(r);
  }
  for (const [id, list] of out) out.set(id, list.map((r) => (twins.has(r) ? { ...r, twin: true } : r)));
  return out;
}

/**
 * Every drawn sketch's regions, at its solved position, to be picked by a feature at `at`. Only a sketch that changed goes
 * back to the kernel.
 */
export async function loadRegions(features: any[], env: Record<string, number>, at: number, cutting: Cutting, w: AreaWork = open) {
  const next = new Map<string, Solved>();
  const out = new Map<number, SketchRegion[]>();
  const lines = new Map<number, SketchLine[]>();
  const texts = new Map<number, V2[][]>();
  const entities = new Map<number, any[]>();
  const before = stepsBefore(features, env);
  const drawn: Drawn[] = [];
  // All are asked for at once, so the kernel needn't wait for the page between one sketch and the next.
  const found = await Promise.all(features.map(async (f, position) => {
    if (f.type !== 'constrained_sketch' || (f.name ?? '').startsWith('~')) return null;
    // Geometry projected from a part depends on the parts before the sketch, so for those sketches the parts count too.
    const linked = (f.sketch?.entities ?? []).some((e: any) => e.type === 'projected');
    const where = linked ? { context: { plane: f.plane, position } } : {};
    // So do the areas a sketch on a face makes together with that face's edges.
    const onFace = !!f.plane?.on_face;
    const key = JSON.stringify([f.sketch, env]);
    let got = linked || onFace ? undefined : w.known.get(key);
    if (!got) {
      const follows = linked ? before(position) : '', solve = () => ask(w, 'sketch_solve', { sketch: f.sketch, parameters: env, ...where }, follows);
      const solved = linked ? await onceFor(w, `${key}${JSON.stringify(f.plane)}${before(position)}`, solve, (x) => x.ok) : await solve();
      const sketch = solved.ok ? JSON.parse(solved.text).sketch : f.sketch;
      const r = await ask(w, 'sketch_arrangement', { sketch, ...where }, follows);
      const raw: any[] = r.ok ? JSON.parse(r.text).regions : [];
      const cells: any[] = onFace ? await onItsFace(w, sketch, f.plane, position, at, changesSince(features, position, at), before) : [];
      got = { sketch, regions: [...raw.map(readRegion), ...cells], lines: readLines(sketch), texts: [...textOutlinesOf(sketch, raw).values()].flat() };
    }
    return { f, position, key, got, ofPart: linked || onFace };
  }));
  for (const one of found) {
    if (!one) continue;
    const { f, position, key, got, ofPart } = one;
    next.set(key, got);
    out.set(f.id, got.regions);
    lines.set(f.id, got.lines);
    texts.set(f.id, got.texts);
    entities.set(f.id, got.sketch?.entities ?? []);
    drawn.push({ f, position, sketch: got.sketch, ofPart, own: got.regions });
  }
  for (const [id, more] of await cutAreas(w, features, drawn, at, cutting, env, before)) out.set(id, [...out.get(id)!, ...more]);
  w.solved = { lines, texts, entities };
  if (w === open) putSolved(w.solved);
  w.known = next;
  w.lately = { drawn: new Map(drawn.map((d) => [d.f.id as number, d])), before, env };
  return out;
}

/**
 * All the areas a pick is one of, by the kernel's own ids: a sketch's own, those with the edges of its face as they were at
 * the sketch or are at the feature, and those with other sketches' lines. Null if there are none, as what they're on is gone.
 */
async function areasAround(w: AreaWork, pick: RegionPick, at: number): Promise<SketchRegion[] | null> {
  const d = w.lately!.drawn.get(pick.sketch), { mark, with: others } = readId(pick.id);
  if (!d) return null;
  if (!mark && !others.length) return d.own.filter((r) => !r.imprint && !r.with);
  const list = others.map((id) => w.lately!.drawn.get(id));
  if (list.some((o) => !o)) return null;
  const { plane } = d.f, upto = mark === HERE ? at : Math.max(d.position, ...list.map((o) => o!.position));
  const context = { plane, position: d.position, ...(mark === HERE ? { edges_at: at } : {}), ...(others.length ? { with: others } : {}) };
  const key = JSON.stringify(['around', mark, d.sketch, plane, d.position, list.map((o) => [o!.f.id, o!.f.plane, o!.f.sketch]), w.lately!.env, mark === HERE ? at : 0]) + w.lately!.before(upto);
  return onceFor(w, key, async () => {
    // Filed like the one asked for the sketch itself where it's the same question, so it's only asked once.
    const r = await ask(w, 'sketch_arrangement', { sketch: d.sketch, context, ...(mark ? { imprint: true } : {}) }, others.length ? key : w.lately!.before(upto));
    return r.ok ? (JSON.parse(r.text).regions as any[]).map(readRegion) : null;
  }, (x) => !!x);
}

/** What features pick of sketches and what was round it, as it last was, by feature, field and what the picks are cut by. */
export type PickedAreas = Map<string, { ids: string; areas: SketchRegion[] }>;

/**
 * Goes through what the features up to `upto` pick of sketches, after `loadRegions`. Gives the features whose picks have to
 * be written anew to stay on the same areas, with what they'd pick, and the names of those where that can't be told. What's
 * known of the others is brought up to date.
 */
export async function followPicks(features: any[], upto: number, known: PickedAreas, w: AreaWork = open): Promise<{ edits: { id: number; change: Record<string, unknown[]> }[]; unsure: string[] }> {
  const edits: { id: number; change: Record<string, unknown[]> }[] = [], unsure: string[] = [], seen = new Set<string>();
  for (const [at, f] of features.entries()) {
    if (at > upto) break;
    const change: Record<string, unknown[]> = {};
    for (const field of ['regions', 'sections']) {
      if (!Array.isArray(f[field])) continue;
      const list: { item: any; pick?: RegionPick }[] = f[field].map((item: any) =>
        typeof item === 'string' ? { item, pick: { sketch: f.sketch, id: item } } : typeof item?.region === 'string' ? { item, pick: { sketch: item.sketch ?? f.sketch, id: regionId(item) } } : { item });
      const groups = new Map<string, { mark: string; picks: RegionPick[] }>();
      for (const { pick } of list) {
        if (!pick) continue;
        const { region, mark, with: others } = readId(pick.id), rest = mark + withMark(others), key = `${f.id} ${field} ${pick.sketch}${rest}`;
        const g = groups.get(key) ?? { mark: rest, picks: [] };
        g.picks.push({ sketch: pick.sketch, id: region });
        groups.set(key, g);
      }
      const now = new Map<string, string[]>();
      for (const [key, { mark, picks }] of groups) {
        seen.add(key);
        const areas = await areasAround(w, { sketch: picks[0].sketch, id: picks[0].id + mark }, at);
        // What it's on isn't there now, but may be again.
        if (!areas) continue;
        const ids = picks.map((p) => p.id), was = known.get(key), there = ids.every((id) => areas.some((r) => r.id === id));
        if (was && was.areas !== areas && was.ids === ids.join()) {
          const found = followAreas(ids, was.areas, areas);
          // All of them or none: a part of what was picked would be another shape.
          if (ids.every((id) => found.to.has(id))) {
            for (const id of ids) now.set(`${picks[0].sketch} ${id}${mark}`, found.to.get(id)!.map((x) => x + mark));
            if (found.unsure.length) unsure.push(f.name);
          }
        }
        if (there) known.set(key, { ids: ids.join(), areas });
      }
      const taken = new Set<string>();
      const next = list.flatMap(({ item, pick }) => {
        const to = pick && now.get(`${pick.sketch} ${pick.id}`);
        if (!pick || !to) return [item];
        return to.filter((id) => !taken.has(`${pick.sketch} ${id}`) && taken.add(`${pick.sketch} ${id}`)).map((id) => (id === pick.id ? item : typeof item === 'string' ? readId(id).region : { ...item, region: readId(id).region }));
      });
      // A loft goes through its sections one by one, so none of them can become two.
      if (JSON.stringify(next) !== JSON.stringify(f[field]) && (field !== 'sections' || next.length === list.length)) change[field] = next;
    }
    if (Object.keys(change).length) edits.push({ id: f.id, change });
  }
  // A feature that has gone, or one whose picks are cut by something else now.
  for (const key of [...known.keys()]) if (!seen.has(key) && features.slice(0, upto + 1).some((f) => key.startsWith(`${f.id} `))) known.delete(key);
  return { edits, unsure: [...new Set(unsure)] };
}

/** Whether anything between a sketch and a place after it can have changed the face the sketch is on. */
export const changesSince = (features: any[], position: number, at: number) =>
  features.slice(position + 1, at).some((f) => f.type !== 'constrained_sketch' && f.type !== 'sketch' && f.type !== 'plane' && !f.suppressed);

/** What a sketch makes when nothing is picked, which is what the kernel builds from it: a loop in a loop is a hole. */
export const wholeSketch = (regions: SketchRegion[] | undefined) => (regions ?? []).filter((r) => !r.imprint && !r.with && r.depth % 2 === 0).map((r) => r.id);

/** Whether a sketch's own curves close anything, without the edges of the face it's on. */
export const closesItself = (regions: SketchRegion[] | undefined) => !!regions?.some((r) => !r.imprint && !r.with);

const inside = (loop: V2[], [x, y]: V2) => {
  let odd = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [ax, ay] = loop[i], [bx, by] = loop[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
  }
  return odd;
};
/** The middle of a region's largest triangle, which no outline runs through. */
function middle(r: SketchRegion): V2 {
  let most = -1, mid: V2 = [NaN, NaN];
  for (let i = 0; i < r.triangles.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => r.points[r.triangles[i + k]]);
    const size = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    if (size > most) [most, mid] = [size, [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]];
  }
  return mid;
}
const contains = (r: SketchRegion, p: V2) => inside(r.loops[0], p) && !r.loops.slice(1).some((l) => inside(l, p));
/** Whether a region holds another. */
const holds = (big: SketchRegion, small: SketchRegion) => contains(big, middle(small));

/** How finely an area is cut: by its own sketch's lines, by the face's edges too, by other sketches, or by both. */
const cutDepth = (r: SketchRegion) => (r.imprint ? 1 : 0) + (r.with ? 2 : 0);
/**
 * The areas of a sketch to show and click. Where a part's edge or another sketch's line runs through one, its pieces can be
 * clicked, as in Onshape, unless all of it is picked already, as it is when a sketch is taken whole.
 */
export function clickable(regions: SketchRegion[], picked: string[]) {
  const has = new Set(picked), pieces = regions.filter((r) => cutDepth(r) && !r.before);
  // One from before the face changed is only shown to whoever has it already, and then in place of what's there now.
  const old = regions.filter((r) => r.before && has.has(r.id));
  if (!pieces.length && !old.length) return regions.filter((r) => !r.before);
  const kept = regions.filter((r) => has.has(r.id));
  const mids = new Map(regions.map((r) => [r, middle(r)]));
  const inIt = (big: SketchRegion, small: SketchRegion) => contains(big, mids.get(small)!);
  return regions.filter((r) => {
    if (has.has(r.id)) return true;
    if (r.before || r.twin) return false;
    const depth = cutDepth(r);
    return !pieces.some((p) => cutDepth(p) > depth && inIt(r, p)) && !(depth && kept.some((k) => k !== r && (k.before || cutDepth(k) < depth) && inIt(k, r)));
  });
}

export const sameRegions = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * Older documents kept an extrude's choice of regions in a hidden copy of its sketch, named like `~regions:4 1`, from
 * before the kernel's extrude could take regions itself. Opening one turns those back into plain extrudes.
 */
export const regionCopySource = (f: { name?: string }) => {
  const m = /^~regions:(\d+) \d+$/.exec(f.name ?? '');
  return m ? Number(m[1]) : null;
};
