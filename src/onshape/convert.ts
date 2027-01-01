import { readExpression, tidy, type Amount } from './expression';
import { readQuery } from './query';
import { convertSketch, param, type Asked, type Json, type SketchResult } from './sketch';
import { areaAround, areasTogether, edgesAround, type Area } from './areas';
import { alike, cornerNear, DIGITS, idParts, linkFor, moveUses, offBy, outsideOf, stepBefore, stepOf, type Link, type Placed } from './links';
import { crossed, dot, frameOn, into, isSmooth, madeBy, minus as minusV, Model, outOf, plus as plusV, size as size3, times, type Face, type Frame, type Kernel, type V3 } from './model';
import { acrossIt, wrongSides, nearlyLevel } from './sides';
import { drawnNames } from './drawn';
import { copiesMoved, holdAt } from './patterns';
import { linkedExactly, touchingExactly } from './touching';
import { compareShapes, readShapes, saidOf, shapesHere } from './compare';
import { Finished } from './finished';
import { countSteps, spanOf, type Known } from './steps';
import { Names, sameSurface, type Found, type Made } from './names';
import { tellApart } from './apart';
import { least, type Reach } from './least';
import { scopeOfCopies } from '../features/copies';
import type { Fault } from './faults';

export interface Note { feature: string; what: string }
export interface Converted {
  /** A Part Studio's document, as the kernel opens it. */
  text: string;
  notes: Note[];
  /** Features brought over, and how many there were. */
  done: number;
  total: number;
  /** What the engine said of those it couldn't build, for looking into and never for showing. */
  refusals: { feature: string; why: string }[];
  /** By Onshape's id for a part, the kernel's name for its body: only those that are certain. */
  bodies: Record<string, string>;
  /** How many were left out only because a variable has no value here, or are of something that was. */
  waiting: number;
  /** What isn't as it is in Onshape, which is in the text as well. */
  faults: Fault[];
}

type Base = 'top' | 'front' | 'right';
const PLANES: Record<string, Base> = { 'Top.planeOp': 'top', 'Front.planeOp': 'front', 'Right.planeOp': 'right' };
/** Onshape's own short names for the planes every Part Studio starts with, where a query gives nothing else. */
const SHORT: Record<string, Base | 'origin'> = { JDC: 'top', JCC: 'front', JEC: 'right', IB: 'origin' };
const MODES: Record<string, string> = { NEW: 'new_body', ADD: 'add', REMOVE: 'remove', INTERSECT: 'intersect' };
/** The three planes every Part Studio starts with, as they are here and in Onshape. */
const BASES: Record<Base, Frame> = {
  top: { origin: [0, 0, 0], normal: [0, 0, 1], x: [1, 0, 0], y: [0, 1, 0] },
  front: { origin: [0, 0, 0], normal: [0, -1, 0], x: [1, 0, 0], y: [0, 0, 1] },
  right: { origin: [0, 0, 0], normal: [1, 0, 0], x: [0, 1, 0], y: [0, 0, 1] },
};

class Cannot extends Error {}
/** The engine couldn't build it, and it's kept suppressed. */
class Refused extends Error {}
const cannot = (why: string): never => { throw new Cannot(why); };

/** Older answers wrap everything in `{type, typeName, message}`. */
function unwrap(v: Json): Json {
  if (Array.isArray(v)) return v.map(unwrap);
  if (!v || typeof v !== 'object') return v;
  const from = v.message && v.typeName ? { btType: v.typeName, ...v.message } : v;
  return Object.fromEntries(Object.entries(from).map(([k, x]) => [k, unwrap(x)]));
}

/** One thing picked: what its name says, Onshape's short id for it, and the sketch whose areas it takes, if it's that. */
interface Picked { string: string; id?: string; /** All the ids it has, where one name is of several things. */ ids?: string[]; region?: string; says: Json }
/** A sketch as it was built. */
interface Drawn extends Made { sketch: SketchResult; frame: Frame; solved: Json; plane: Json; position: number; on?: Json }

/** Every query in a feature, wherever it is. */
function queriesIn(v: Json, out: Json[] = []): Json[] {
  if (Array.isArray(v)) v.forEach((x) => queriesIn(x, out));
  else if (v && typeof v === 'object') {
    if (typeof v.queryString === 'string' || v.deterministicIds) out.push(v);
    else Object.values(v).forEach((x) => queriesIn(x, out));
  }
  return out;
}
/** The features a name mentions, by Onshape's ids. */
function mentioned(v: Json, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => mentioned(x, out));
  else if (v && typeof v === 'object') {
    if (Array.isArray(v.operationId)) out.add(String(v.operationId[0]).split('.')[0]);
    Object.values(v).forEach((x) => mentioned(x, out));
  }
  return out;
}
/** The same name with what goes without saying put in: an answer may leave out that a sketch's curve is one, or whose. */
function whole(v: Json, op?: Json): Json {
  if (Array.isArray(v)) return v.map((x) => whole(x, op));
  if (!v || typeof v !== 'object') return v;
  const own = v.sketchEntityId && !v.queryType, sketch = v.queryType === 'IMPRINT' ? v.operationId : op;
  const out: Json = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'operationId' ? x : whole(x, sketch)]));
  if (own) Object.assign(out, { queryType: 'SKETCH_ENTITY' }, v.operationId || !op ? {} : { operationId: [`${String(op[0]).split('.')[0]}.wireOp`] });
  if (v.derivedFrom && !v.queryType && String(op?.[0]).endsWith('.imprint')) out.queryType = 'IMPRINT';
  if (Array.isArray(v.originals) && !v.disambiguationType) out.disambiguationType = 'ORIGINAL_DEPENDENCY';
  return out;
}
/** A feature's name. Onshape keeps some with its sizes left open, such as a hole's. */
function titleOf(f: Json, variables: Map<string, number>): string {
  const fill = (s: string) => s.replace(/#(\w+)/g, (all, id) => {
    const p = param(f, id), v = p ? p.expression || p.value : all;
    if (typeof v !== 'string' || !v) return all;
    const size = readExpression(v, variables)?.value;
    return size === undefined ? v : `${tidy(Number(size.toFixed(3)))}`;
  });
  return fill(fill(String(f.name || ''))).trim() || f.featureType || 'Feature';
}
/** How often a name says a body was split or copied: the more, the more it tells. */
const depth = (q: Json): number => (q && typeof q === 'object' && !Array.isArray(q) ? (['SPLIT', 'COPY'].includes(q.queryType) ? 1 : 0) + depth([q.derivedFrom].flat()[0]) : 0);

/**
 * Turns what Onshape's API gives for a Part Studio's features into a Part Studio here. Each is built in `kernel` as it's
 * read, since what a later one names is looked up in the model as it is by then. `shapes` is what Onshape gives for the
 * finished parts, if that was fetched: it tells where a thing is that was picked and is still there. `far` hears how far it is.
 */
export async function convertStudio(answer: string, kernel: Kernel, shapes?: string | null, far: (part: number) => void = () => {}): Promise<Converted> {
  let given: Json;
  try {
    given = unwrap(JSON.parse(answer));
  } catch {
    throw new Error('It isn’t JSON, or not all of it is here.');
  }
  if (!Array.isArray(given?.features)) throw new Error('It has no feature list. It has to be the answer to “getPartStudioFeatures”.');

  const notes: (Note & { of: Json })[] = [];
  const parameters: Json[] = [];
  const variables = new Map<string, number>();
  const model = new Model(kernel);
  await model.start();
  /** By Onshape's id for a feature: the kernel's number for it, and what it was. */
  const made = new Map<string, Made>();
  const names = new Names(model, made);
  let finished = new Finished(null);
  try { if (shapes) finished = new Finished(JSON.parse(shapes)); } catch { /* It does without. */ }
  /** Picks that only the finished shapes could tell, by the feature. */
  const settledBy = new Map<string, number>();
  const sketches: (Drawn & Placed)[] = [];
  /** Features that didn't come over, by Onshape's id. */
  const missing = new Map<string, string>();
  /** Those of them that only wait for a variable's value. */
  const waiting = new Set<string>();
  /** What each feature came to here, whether it was built or not, the last one before it, and which of them went wrong. */
  const came = new Map<string, number>(), before = new Map<string, number>(), failed = new Set<string>();
  let next = 1;
  let done = 0;

  // The same thing is named in several ways, and one of them may say more than the one at hand.
  const said = new Map<Json, Json>();
  const alsoSays = new Map<string, Json[]>();
  /** What something outside a sketch turned out to be, by its id, as it's the same in every other sketch. */
  const settled = new Map<string, string>();
  const steps = new Map<string, string>(), known = new Map<number, Known>(), ids = new Set<string>();
  /** The points halfway along an edge that a feature has made for itself, by their id. */
  const halfway = new Map<string, Json>();
  for (const f of given.features) {
    for (const s of f.subFeatures ?? []) if (s.featureType === 'cPoint' && Number(param(s, 'parameter')?.expression ?? NaN) === 0.5 && param(s, 'entities')?.queries?.length === 1) halfway.set(s.featureId, param(s, 'entities').queries[0]);
    for (const q of queriesIn([f.parameters, f.constraints, (f.subFeatures ?? []).map((s: Json) => s.parameters)])) {
      // One of a kind that isn't known only means that its feature is left for picking again.
      const says = whole((await readQuery(String(q.queryString ?? '')).catch(() => null)) as Json);
      said.set(q, says);
      const id = q.deterministicIds?.[0], op = String(says?.operationId?.[0] ?? '').split('.')[0], parts = id && idParts(id);
      if (id) ids.add(id);
      if (!id || !op) continue;
      if (parts) {
        steps.set(parts.step, op);
        if (!['COPY', 'SPLIT', 'MERGE', 'INTERSECT', 'SPLIT_SURFACE_INTERSECT'].includes(says.queryType)) known.set(stepOf(id)!, { feature: op, operation: String(says.operationId[0]).split('.')[1] ?? '' });
      }
      const others = alsoSays.get(id) ?? [];
      if (!others.some((x) => JSON.stringify(x) === JSON.stringify(says))) alsoSays.set(id, [...others, says]);
    }
  }
  /** A part that only its short id tells of: the one that the step in the id made, if that's a single one. */
  const counted = countSteps(given.features, known, ids), drawn = drawnNames(given.features, known, counted), span = spanOf(given.features, known);
  const byStep = async (id: string): Promise<{ body: string; sure: boolean } | null> => {
    const parts = idParts(id), count = counted.get(stepOf(id) ?? -1), op = parts?.kind === 3 ? (steps.get(parts.step) ?? count?.feature) : undefined, by = op ? made.get(op) : undefined;
    if (!by) return null;
    const live = await model.bodies(), own = live.filter((b) => madeBy(b) === by.id);
    return own.length === 1 ? { body: own[0], sure: steps.has(parts!.step) || !!count?.sure || live.length === 1 } : null;
  };
  const wrong = (f: Json) => given.featureStates?.[f.featureId]?.featureStatus === 'ERROR';

  const define = async (key: string, text: string | number, v: number): Promise<boolean> => {
    if (!(await model.parameter(key, text))) return false;
    variables.set(key, v);
    const known = parameters.find((x) => x.name === key);
    if (known) known.value = text;
    else parameters.push({ name: key, value: text });
    return true;
  };
  for (const [nth, f] of (given.features as Json[]).entries()) {
    far(nth / given.features.length);
    const name = titleOf(f, variables);
    const note = (what: string) => {
      if (!notes.some((n) => n.of === f && n.what === what)) notes.push({ feature: name, what, of: f });
    };
    let built = true;
    before.set(f.featureId, model.features.at(-1)?.id ?? 0);
    // Onshape says itself what fails there. A sketch that does is still drawn.
    const dead = wrong(f) && !f.suppressed && f.featureType !== 'newSketch', saidBefore = notes.length;

    const value = (id: string, otherwise?: number): Amount => {
      const p = param(f, id);
      const v = p?.expression ? readExpression(String(p.expression), variables) : null;
      if (v) return v;
      const gone = p?.expression && [...String(p.expression).matchAll(/#([A-Za-z_]\w*)/g)].map((m) => m[1]).find((n) => !variables.has(n));
      if (gone) waiting.add(f.featureId);
      if (gone) cannot(`its ${id} needs “#${gone}”, whose value isn’t in what Onshape gave`);
      if (p?.expression) cannot(`“${p.expression}” can’t be worked out here`);
      return otherwise === undefined ? cannot(`it has no ${id}`) : { text: otherwise, value: otherwise };
    };
    const word = (id: string) => String(param(f, id)?.value ?? '');
    const on = (id: string) => param(f, id)?.value === true || param(f, id)?.value === 'true';
    const minus = (a: Amount): string | number => (typeof a.text === 'number' ? -a.text : `-(${a.text})`);
    const plus = (a: Amount, b: Amount): string | number => (typeof a.text === 'number' && typeof b.text === 'number' ? a.text + b.text : `${a.text} + ${b.text}`);

    const read = (q: Json): Picked => {
      const string = String(q.queryString ?? '');
      const region = q.featureId && String(q.btType).startsWith('BTMIndividualSketchRegionQuery') ? q.featureId : /qSketchRegion\(id \+ "([^"]+)"/.exec(string)?.[1];
      return { string, id: q.deterministicIds?.[0], ids: q.deterministicIds, region, says: said.get(q) ?? (q.deterministicIds?.[0] ? drawn(q.deterministicIds[0]) : null) };
    };
    const halfwayOf = (string: string): Json | undefined => halfway.get(/qCreatedBy\(id \+ "([^"]+)", EntityType\.VERTEX\)/.exec(string)?.[1] ?? '');
    // One that stands for all the points of a sketch gives the number of each.
    const each = (q: Json): Picked[] => {
      const all = !said.get(q) && (q.deterministicIds?.length ?? 0) > 1 ? (q.deterministicIds as string[]).map((id) => ({ ...read(q), string: '', region: undefined, id, ids: [id], says: drawn(id) })) : [];
      return all.length && all.every((x) => x.says) ? all : [read(q)];
    };
    const picked = (id: string) => (param(f, id)?.queries ?? []).flatMap(each) as Picked[];
    /** Why something couldn't be matched: what it's on may not be here itself. */
    const unmatched = (what: string, p?: Picked): never => {
      const from = p ? [...mentioned(p.says), ...(p.region ? [p.region] : [])].filter((x) => missing.has(x)) : [], gone = from.length ? missing.get(from[0]) : undefined;
      if (from.some((x) => waiting.has(x))) waiting.add(f.featureId);
      return cannot(gone ? `its ${what} is from “${gone}”, which isn’t there` : `its ${what} couldn’t be matched`);
    };
    const unsure = <T>(found: Found<T>, what: string): T[] => {
      if (found.all.length && !found.sure) note(`its ${what} may not be the right one, so check it`);
      return found.all;
    };

    /** Looks for a thing by the name at hand, and by all others that it goes by in this file. */
    const anyName = async <T>(p: Picked, look: (q: Json) => Promise<Found<T>>): Promise<Found<T>> => {
      const first = await look(p.says);
      if (first.all.length && first.sure) return first;
      let best = first;
      for (const q of p.id ? (alsoSays.get(p.id) ?? []) : []) {
        const found = q === p.says ? first : await look(q);
        if (found.all.length && found.sure) return found;
        if (!best.all.length) best = found;
      }
      return best;
    };
    /** What's in the place the finished shapes give comes before what the name was taken for, unless that's part of it. */
    const placed = <T extends object>(p: Picked, there: T[], named: Found<T>): Found<T> => {
      if (!there.length) return named;
      if (named.all.length && named.all.every((x) => there.includes(x))) return { ...named, sure: true };
      settledBy.set(name, (settledBy.get(name) ?? 0) + 1);
      return { all: there, sure: true };
    };
    const has = (p: Picked) => !!p.id && finished.has(p.id);
    const facesOf = async (p: Picked) => placed(p, has(p) ? finished.faces(p.id!, await model.faces(), await model.edges()) : [], await anyName(p, (q) => names.faces(q)));
    const edgesOf = async (p: Picked) => placed(p, has(p) ? finished.edges(p.id!, await model.edges()) : [], await anyName(p, (q) => names.edges(q)));
    const cornersOf = async (p: Picked) => placed(p, has(p) ? finished.corner(p.id!, await model.corners()) : [], await anyName(p, (q) => names.corners(q)));

    const base = (p: Picked): Base | 'origin' | null => {
      const op = String(p.says?.operationId?.[0] ?? '');
      if (PLANES[op]) return PLANES[op];
      if (op.startsWith('Origin')) return 'origin';
      const plain = /qCreatedBy\(makeId\("(Top|Front|Right|Origin)"\)/.exec(p.string)?.[1];
      if (plain) return plain.toLowerCase() as Base | 'origin';
      return p.says ? null : (SHORT[p.id ?? ''] ?? null);
    };
    /** What a flat thing that's picked is: a plane's name or number, or a face. */
    const planeOf = async (p: Picked, what: string): Promise<{ ref: Json; frame: Frame; face?: Face }> => {
      const b = base(p);
      if (b === 'origin') cannot('it isn’t on a plane');
      if (b) return { ref: b, frame: BASES[b as Base] };
      const by = names.maker(p.says);
      if (by?.type === 'plane') return { ref: by.id, frame: (await model.frame(by.id)) ?? unmatched(what, p) };
      if (p.says?.queryType === 'IMPRINT' && by?.sketch) {
        const s = by as Drawn, at = s.plane.on_face;
        if (at && !(await model.faces()).some((x) => x.key === at)) {
          // The face that sketch is on has been cut away or joined to another since, but where it was hasn't changed.
          const { on_face, ...rest } = s.plane;
          return { ref: rest, frame: s.frame };
        }
        return { ref: s.plane.on_plane ?? at ?? s.plane, frame: s.frame };
      }
      const found = await facesOf(p);
      const flat = found.all.filter((x) => x.surface === 'plane' && x.normal);
      if (!flat.length) unmatched(what, p);
      const frame = (x: Face) => frameOn(x.center, x.normal!);
      const first = frame(flat[0]);
      // Several pieces of one plane are as good as one.
      const one = flat.every((x) => dot(x.normal!, first.normal) > 1 - 1e-9 && Math.abs(into(first, x.center)[2]) < 1e-6);
      if (!one) note(`its ${what} may not be the right one, so check it`);
      return { ref: flat[0].key, frame: first, face: flat[0] };
    };
    const faces = async (p: Picked, what: string): Promise<Face[]> => {
      const found = unsure(await facesOf(p), what);
      return found.length ? found : unmatched(what, p);
    };
    /** The edges a pick may be, or those of a face that's picked, and whether it's all of them. */
    const edges = async (p: Picked): Promise<Found<{ select: Json; smooth?: boolean | 'never' }>> => {
      if (p.says?.entityType === 'FACE' || /FACE$/.test(p.says?.queryType ?? '')) return { all: (await facesOf(p)).all.map((x) => ({ select: { on_face: x.key } })), sure: true };
      const found = await edgesOf(p);
      // Where a face runs on into itself there's no corner to take off, and Onshape passes over it too.
      const runsOn = (e: Json) => Array.isArray(e.select?.between) && e.select.between[0] === e.select.between[1];
      return { all: found.all.map((e) => ({ select: e.select, smooth: runsOn(e) ? 'never' as const : isSmooth(e) })), sure: found.sure };
    };
    const point = async (p: Picked, what: string, from?: Frame | null): Promise<{ ref: Json; vertex: Json; at: V3 }> => {
      if (base(p) === 'origin') return { ref: 'origin', vertex: { point: [0, 0, 0] }, at: [0, 0, 0] };
      const half = halfwayOf(p.string);
      if (half) {
        const e = await edgesOf(read(half)), one = e.all.length === 1 && e.all[0].curve === 'line' ? e.all[0] : unmatched(what, read(half)), at = one.midpoint;
        if (!e.sure) note(`its ${what} may not be the right one, so check it`);
        note(`its ${what} is halfway along an edge as that is now, and doesn’t follow it here`);
        return { ref: at, vertex: { point: at }, at };
      }
      const by = names.maker(p.says);
      if (p.says?.queryType === 'SKETCH_ENTITY' && by?.sketch) {
        const ref = by.sketch.refs.get(p.says.sketchEntityId);
        if (ref) {
          const at = model.pointOf((by as Drawn).frame, (by as Drawn).solved, ref);
          return at ? { ref: { sketch: by.id, point: ref }, vertex: { point: at }, at } : unmatched(what, p);
        }
      }
      const found = await cornersOf(p);
      if (from && found.all.length > 1) {
        // Nothing can end in the plane it starts from, so of several it's the nearest that isn't in it.
        const far = (c: { at: V3 }) => Math.abs(into(from, c.at)[2]), off = found.all.filter((c) => far(c) > 1e-6).sort((a, b) => far(a) - far(b));
        const same = off.length > 0 && far(off[off.length - 1]) - far(off[0]) < 1e-6;
        // A round wall is kept by where on its middle line it was swept to, which the finished shape still has.
        const ends = finished.sweptTo(from), told = off.filter((c) => ends.some((d) => Math.abs(d - far(c)) < 0.01));
        if (told.length && told.every((c) => Math.abs(far(c) - far(told[0])) < 1e-6)) off.splice(0, off.length, ...told);
        if (off.length) [found.all, found.sure] = [off, found.sure || same];
      }
      if (!found.all.length) unmatched(what, p);
      if (!found.sure) note(`its ${what} may not be the right one, so check it`);
      return { ref: found.all[0].vertex, vertex: found.all[0].vertex, at: found.all[0].at };
    };
    /** What a pick may be, of a part or a sketch, as a distance is measured to it: corners, straight edges and whole circles. None if it may be anything else. */
    const reachOf = async (p: Picked): Promise<Reach[]> => {
      if (base(p) === 'origin') return [{ type: 'point', at: [0, 0, 0] }];
      const by = names.maker(p.says);
      if (p.says?.queryType === 'SKETCH_ENTITY' && by?.sketch) {
        const { frame, solved } = by as Drawn, ref = by.sketch.refs.get(p.says.sketchEntityId), n = by.sketch.ids.get(p.says.sketchEntityId), e = solved.entities.find((x: Json) => x.id === n), g = e?.type === 'projected' ? e.geometry : e;
        if (g?.type === 'line') return [{ type: 'line', start: outOf(frame, g.start), end: outOf(frame, g.end) }];
        if (g?.type === 'circle') return [{ type: 'circle', center: outOf(frame, g.center), axis: frame.normal, radius: g.radius }];
        const at = ref ? model.pointOf(frame, solved, ref) : null;
        return at && g?.type !== 'arc' ? [{ type: 'point', at }] : [];
      }
      const id = p.id ? idParts(p.id) : null;
      if (id?.kind === 0) return (await cornersOf(p)).all.map((c) => ({ type: 'point', at: c.at }));
      if (id?.kind !== 1) return [];
      const out: Reach[] = [], { all } = await edgesOf(p), near = (a: V3, b: V3) => size3(minusV(a, b)) < 1e-6;
      for (const e of all) {
        if (e.curve === 'line' && e.start && e.end) { out.push({ type: 'line', start: e.start, end: e.end }); continue; }
        if (e.curve !== 'circle' || !e.center || !e.axis || !e.radius) return [];
        // A circle may be in pieces here.
        const { center, axis, radius } = e, round = all.filter((x) => x.curve === 'circle' && x.center && x.radius && near(x.center, center) && Math.abs(x.radius - radius) < 1e-6 && x.axis && Math.abs(Math.abs(dot(x.axis, axis)) - size3(x.axis) * size3(axis)) < 1e-9);
        if (Math.abs(round.reduce((n, x) => n + x.length, 0) - 2 * Math.PI * radius) > 1e-4 * radius) return [];
        if (round[0] === e) out.push({ type: 'circle', center, axis, radius });
      }
      return out;
    };
    const lineOf = async (p: Picked, what: string): Promise<Json> => {
      const by = names.maker(p.says);
      if (p.says?.queryType === 'SKETCH_ENTITY' && by?.sketch) {
        const n = by.sketch.ids.get(p.says.sketchEntityId);
        return n ? { sketch: by.id, line: n } : unmatched(what, p);
      }
      const e = await edgesOf(p).catch(() => null);
      if (e?.all.length) return e.all[0].curve === 'line' ? { edge: e.all[0].select } : { axis_of: e.all[0].select };
      const round = (await facesOf(p)).all.find((x) => x.axis);
      return round ? { axis_of: round.key } : unmatched(what, p);
    };
    const body = async (p: Picked): Promise<string | null> => {
      const others = (p.id ? (alsoSays.get(p.id) ?? []) : []).filter((q) => q.entityType === 'BODY' && names.maker(q));
      const best = [p.says, ...others].sort((a, b) => depth(b) - depth(a))[0];
      const named = await names.body(best, p.id);
      if (named || !p.id) return named;
      const one = await byStep(p.id);
      if (one && !one.sure) note('acts on the part that was most likely meant, as Onshape only gives a number for it. Check it');
      return one?.body ?? null;
    };
    const bodies = async (id: string, what: string): Promise<string[]> => {
      const list = picked(id), out = new Set<string>();
      if (!list.length) unmatched(what);
      for (const p of list) out.add((await body(p)) ?? unmatched(what, p));
      return [...out];
    };
    /** The parts it acts on. One that isn't here is left out of them as long as another is. */
    const scope = async (): Promise<Json> => {
      const list = picked('booleanScope').length ? picked('booleanScope') : picked('scope');
      if (word('operationType') !== 'NEW' && !on('defaultScope')) {
        // All that a feature made, whichever parts those are by now.
        const by = [...(param(f, 'booleanScope')?.queries ?? []), ...(param(f, 'scope')?.queries ?? [])].map((q: Json) => /^query\s*=\s*(?:qBodyType\()?qCreatedBy\(id \+ "([^"]+)", EntityType\.BODY\)/.exec(String(q.queryString ?? ''))?.[1]);
        if (by.length && by.every(Boolean)) {
          const makers = by.map((x) => made.get(x!)?.id), all = (await model.bodies()).filter((b) => makers.includes(madeBy(b)));
          if (all.length) return { bodies: all };
        }
      }
      if (word('operationType') === 'NEW' || !list.length || on('defaultScope')) return {};
      const all = await Promise.all(list.map(body)), found = [...new Set(all.filter(Boolean))] as string[];
      if (!found.length) unmatched('part to act on', list[0]);
      if (all.some((x) => !x)) note('acts on fewer parts than in Onshape, as some of them couldn’t be matched');
      return { bodies: found };
    };

    /** Builds it, and fails if the engine can't. */
    const push = async (type: string, rest: Json, more: Partial<Made> = {}, from: number[] = []): Promise<number> => {
      const id = next++;
      model.profiles.set(id, from);
      came.set(f.featureId, id);
      const why = await model.add({ id, name, type, ...(f.suppressed || dead ? { suppressed: true } : {}), ...rest });
      if (why) throw new Refused();
      if (!made.has(f.featureId)) made.set(f.featureId, { id, type, ...more });
      return id;
    };
    /**
     * A fillet or a chamfer as Onshape makes it where it reaches past a neighbouring edge: it keeps its shape, and that edge
     * gives way. Where the engine can't do that, it's made with the edge left alone, and that's said.
     */
    const blend = async (type: string, rest: Json): Promise<number> => {
      // A chamfer goes on being flatter than asked for if there's no other way.
      const ways: Json[] = [{ overflow: 'move' }, {}, ...(type === 'chamfer' && rest.distance2 === undefined ? [{ overflow: 'keep' }] : [])];
      const id = next, kept = model.refusals.length;
      for (const [i, way] of ways.entries()) {
        try { await push(type, { ...rest, ...way }); } catch (e) {
          if (!(e instanceof Refused) || i === ways.length - 1) throw e;
          await model.drop(id);
          model.refusals.length = kept;
          next = id;
          continue;
        }
        if (i) note(KEEPS_EDGE);
        return id;
      }
      throw new Refused();
    };
    /**
     * A chamfer with two distances. Onshape's file doesn't say which side has the first, but the finished shape does where
     * the chamfer is on a surface it has with the one side first, and not with the other.
     */
    const twoWays = async (rest: Json) => {
      if (!finished.any) { note(WHICH_SIDE); await blend('chamfer', rest); return; }
      const { flip, ...plain } = rest, id = next, said = notes.length, kept = model.refusals.length;
      /** How much of it is as in the finished shape, from 0 to 1, with the sides one way or the other. */
      const attempt = async (swap: boolean): Promise<number> => {
        await blend('chamfer', { ...plain, ...(!!flip !== swap ? { flip: true } : {}) });
        const its = (await model.faces()).filter((x) => madeBy(x.name) === id);
        return its.length ? finished.seen(its) / its.length : 0;
      };
      const fit = (swap: boolean) => attempt(swap).catch((e) => { if (e instanceof Refused) return -1; throw e; });
      const undo = async () => { await model.drop(id); made.delete(f.featureId); next = id; notes.length = said; model.refusals.length = kept; };
      const first = await fit(false);
      if (first < 1) {
        await undo();
        const second = await fit(true);
        if (second <= Math.max(first, 0)) {
          await undo();
          if (first <= 0) note(WHICH_SIDE);
          await attempt(false);
          if (first <= 0) return;
        }
      }
      settledBy.set(name, (settledBy.get(name) ?? 0) + 1);
    };
    const areasOf = async (s: Drawn, imprint: boolean, others: number[] = []): Promise<Area[]> => {
      const r = await model.ask('sketch_arrangement', { sketch: s.solved, context: { plane: s.plane, position: s.position, ...(others.length ? { with: others } : {}) }, ...(imprint ? { imprint: true } : {}) });
      return r?.regions ?? [];
    };
    /** The part an extrude first runs into, among all there are: Onshape looks at every one, and the engine only at those it's joined to. */
    const nextPart = async (how: Json): Promise<string | null> => {
      let best: { part: string; volume: number } | null = null;
      for (const part of await model.bodies()) {
        const id = next++, kept = model.refusals.length;
        came.set(f.featureId, id);
        const why = await model.add({ id, name, type: 'extrude', ...how, mode: 'new_body', end: { type: 'up_to_part', part } });
        const all = why ? null : await model.ask('bodies_list'), made = (all?.bodies ?? all ?? []).filter?.((b: Json) => madeBy(String(b.body ?? b.id ?? b.name)) === id);
        const volume = (made ?? []).reduce((n: number, b: Json) => n + Number(b.volume ?? NaN), 0);
        await model.drop(id);
        model.refusals.length = kept;
        next = id;
        if (made?.length && volume > 0 && (!best || volume < best.volume)) best = { part, volume };
      }
      return best?.part ?? null;
    };
    /** How far to extrude for a loft whose second section has its corners right above those of the first: that has flat sides, where a loft's are free-form. */
    const straightTo = async (sections: Json[], from: number[]): Promise<{ how: Json; walls: [number, string][] } | null> => {
      const shapes: { at: V3; curve: number }[][] = [];
      const of = from.map((id) => sketches.find((s) => s.id === id));
      for (const [i, s] of of.entries()) {
        if (!s) return null;
        const r = sections[i], all = await areasOf(s, !!r?.imprint), area = typeof r === 'number' ? (all.length === 1 ? all[0] : null) : all.find((a) => a.id === r.region);
        if (!area || area.holes.length || area.outer.some((x) => x.type !== 'line')) return null;
        shapes.push(area.outer.map((x) => ({ at: outOf(s.frame, x.a), curve: x.entity })));
      }
      // Where a line is only cut in two there's no corner.
      const corners = shapes.map((l) => l.filter(({ at: p }, i) => { const a = minusV(p, l[(i + l.length - 1) % l.length].at), b = minusV(l[(i + 1) % l.length].at, p), c = crossed(a, b); return Math.hypot(...c) > 1e-7 * Math.hypot(...a) * Math.hypot(...b); }));
      const [a, b] = of as Drawn[], way = dot(a.frame.normal, b.frame.normal);
      if (corners[0].length !== corners[1].length || Math.abs(way) < 1e-3) return null;
      const up = corners[0].map(({ at: p }) => dot(minusV(b.frame.origin, p), b.frame.normal) / way);
      const above = corners[0].map(({ at: p }, i) => corners[1].findIndex(({ at: q }) => Math.hypot(...minusV(q, plusV(p, times(a.frame.normal, up[i])))) < 1e-3));
      if (above.includes(-1) || !(up.every((x) => x > 1e-6) || up.every((x) => x < -1e-6))) return null;
      const plane = b.on ?? b.plane.on_plane ?? b.plane.on_face ?? null;
      if (plane === null) return null;
      // A wall is from a line of each.
      const count = above.length, walls = corners[0].map(({ curve }, i): [number, string] => {
        const [p, q] = [above[i], above[(i + 1) % count]];
        return [curve, `${b.id}/${corners[1][(p + 1) % count] === corners[1][q] ? corners[1][p].curve : corners[1][q].curve}`];
      });
      return { walls, how: { end: { type: 'up_to_face', face: plane }, ...(up[0] < 0 ? { opposite: true } : {}) } };
    };
    /** The sketch areas and faces a feature takes, and the sketches they're from, in order. */
    const profile = async (list = picked('entities')): Promise<{ take: Json; from: number[]; frame?: Frame }> => {
      if (!list.length) cannot('nothing is picked for it');
      const wholes = new Set<Drawn>(), takes: { s: Drawn; region: string; imprint: boolean; others: number[] }[] = [], solid: Face[] = [];
      const seen = new Set<string>();
      for (const p of list) {
        // One thing may be listed under several names, from different times. Any of them that fits will do.
        if (p.id && seen.has(p.id)) continue;
        if (p.id) seen.add(p.id);
        const same = p.id ? list.filter((x) => x.id === p.id) : [p];
        const whole = same.find((x) => x.region);
        if (whole) {
          const s = made.get(whole.region!) as Drawn | undefined;
          if (!s?.sketch) unmatched('profile', whole);
          wholes.add(s!);
          continue;
        }
        const ways = [...same.map((x) => x.says), ...(p.id ? (alsoSays.get(p.id) ?? []) : [])].filter((x, i, l) => l.indexOf(x) === i);
        if (!ways.some((q) => names.maker(q))) unmatched('profile', p);
        const count = (param(f, 'entities')?.queries ?? []).find((q: Json) => p.id && q.deterministicIds?.[0] === p.id)?.deterministicIds.length ?? 1;
        let best: { s: Drawn; area: Area; others: number[]; sure: boolean; all?: Area[] } | null = null, of: Drawn | null = null;
        for (const says of ways) {
          const s = names.maker(says) as Drawn | undefined;
          if (!s?.sketch) continue;
          of ??= s;
          const around = await edgesAround(says, s, names);
          const others = [...new Set(around.flatMap((x) => [x, ...x.ends.flatMap((e) => e.with)]).flatMap((x) => (x.of ? [x.of.id] : [])))].sort((a, b) => a - b);
          if (around.length) {
            for (const imprint of around.some((x) => x.edge) ? [true] : [false, true]) {
              const open = await areasOf(s, imprint, others), all = count > 1 ? areasTogether(open, s, around, count) : null;
              if (all) { best = { s, others, area: all[0], all, sure: true }; break; }
              const found = areaAround(open, s, around);
              if (found && (!best || (found.sure && !best.sure))) best = { s, others, ...found };
              if (best?.sure) break;
            }
          } else {
            // Nothing drawn in it: the area is all of the face it's on.
            const all = (await areasOf(s, true)).filter((a) => a.face_only || !s.solved.entities.length);
            if (all.length === 1) best = { s, others: [], area: all[0], sure: true };
          }
          if (best?.sure) break;
        }
        if (!of) {
          solid.push(...(await faces(p, 'face')));
          continue;
        }
        if (!best && !(await areasOf(of, false)).length) {
          // What's drawn doesn't close on its own, so edges of the part close it: the area with most of what's named round it.
          for (const says of ways) {
            const s = names.maker(says) as Drawn | undefined;
            if (!s?.sketch) continue;
            const found = areaAround(await areasOf(s, true), s, await edgesAround(says, s, names), true);
            if (found) { best = { s, others: [], area: found.area, sure: false }; break; }
          }
        }
        if (best) {
          const { s, others, sure } = best;
          for (const area of best.all ?? [best.area]) if (!takes.some((t) => t.s === s && t.region === area.id)) takes.push({ s, region: area.id, imprint: !!area.imprint, others });
          if (!sure) note('takes the area that fits best. Onshape’s description of it isn’t clear here, so check it');
        } else {
          wholes.add(of);
          note('takes the whole sketch. In Onshape it may take only some of its regions, so check it');
        }
      }
      const pickOf = (t: (typeof takes)[number]): Json => ({ sketch: t.s.id, region: t.region, ...(t.imprint ? { imprint: true } : {}), ...(t.others.length ? { with: t.others } : {}) });
      const from = [...new Set([...wholes, ...takes.map((t) => t.s)])];
      const more = solid.length ? { faces: [...new Set(solid.map((x) => x.key))] } : {};
      if (!from.length) return { take: more, from: [] };
      const ids = from.map((s) => s.id);
      if (from.length === 1) {
        const mine = takes.filter((t) => !wholes.has(t.s));
        const usual = mine.some((t) => t.imprint || t.others.length) || wholes.size ? [] : (await areasOf(from[0], false)).filter((a) => a.depth % 2 === 0);
        const every = wholes.size > 0 || (usual.length === mine.length && usual.every((a) => mine.some((t) => t.region === a.id)));
        return { take: { sketch: ids[0], ...(every ? {} : { regions: mine.map((t) => (t.imprint || t.others.length ? pickOf(t) : t.region)) }), ...more }, from: ids, frame: from[0].frame };
      }
      const regions: Json[] = [];
      for (const s of from) {
        if (wholes.has(s)) for (const a of (await areasOf(s, false)).filter((x) => x.depth % 2 === 0)) regions.push({ sketch: s.id, region: a.id });
        else for (const t of takes.filter((x) => x.s === s)) regions.push(pickOf(t));
      }
      return { take: { sketch: ids[0], regions, ...more }, from: ids, frame: from[0].frame };
    };
    /** A plane seen edge on, where it's one of the sketch's own axes. */
    const axisOf = (sketch: Frame, plane: Frame): 'x_axis' | 'y_axis' | null => {
      if (Math.abs(dot(sketch.normal, plane.normal)) > 1e-9 || Math.abs(into(plane, sketch.origin)[2]) > 1e-9) return null;
      return Math.abs(dot(sketch.x, plane.normal)) < 1e-9 ? 'x_axis' : Math.abs(dot(sketch.y, plane.normal)) < 1e-9 ? 'y_axis' : null;
    };

    try {
      switch (f.featureType) {
        case 'newSketch': {
          const [p] = picked('sketchPlane');
          if (!p) cannot('the plane or face it’s on couldn’t be matched');
          const where = await planeOf(p, 'plane or face');
          let frame = where.frame;
          // One on a plane that was made starts there where the world's origin is seen, and here where the plane itself does.
          let place: ((p: [number, number]) => [number, number]) | undefined, loose: Json = typeof where.ref === 'object' ? where.ref : null;
          if (typeof where.ref === 'number') {
            const theirs = frameOn(frame.origin, frame.normal), way = dot(theirs.x, frame.x), [u, v] = into(frame, theirs.origin);
            if (Math.abs(Math.abs(way) - 1) > 1e-9) {
              loose = { origin: theirs.origin, z: theirs.normal, x: theirs.x };
              frame = theirs;
              note('is where its plane was, but doesn’t follow the plane here');
            } else if (way < 0 || Math.hypot(u, v) > 1e-9) place = ([x, y]) => [u + Math.sign(way) * x, v + Math.sign(way) * y];
          }
          const plane = loose ? loose : typeof where.ref === 'number' || BASES[where.ref as Base] ? { on_plane: where.ref } : { origin: frame.origin, z: frame.normal, x: frame.x, on_face: where.ref };
          const position = model.features.length;
          const outside = async (asked: Asked[]) => {
            const all = await outsideOf(model, frame, sketches);
            const out: ('origin' | 'x_axis' | 'y_axis' | Link | null)[] = [];
            // How far the drawing as a whole has moved since it was kept, by the points whose names say where they are now.
            const moves: [number, number][] = [], again: { at: number; uses: Asked['uses']; kind: number; by: number }[] = [];
            const moved = (a: Asked, to: Link['shape']) => { const u = a.uses.find((x) => x.type === 'COINCIDENT' && x.own[0]?.type === 'point'); if (u && to.type === 'point') { const p = (u.own[0] as { at: [number, number] }).at; moves.push([to.at[0] - p[0], to.at[1] - p[1]]); } };
            for (const a of asked) {
              const half = halfwayOf(String(a.query.queryString ?? ''));
              if (half) {
                const e = await edgesOf(read(half)), one = e.all.length === 1 && e.all[0].curve === 'line' ? JSON.stringify(e.all[0].select) : null;
                const line = one && all.find((c) => c.shape.type === 'line' && c.from && 'edge' in c.from && JSON.stringify(c.from.edge) === one);
                out.push(line ? { from: line.from, shape: line.shape, half: true } : null);
                continue;
              }
              const q = read(a.query), b = base(q), by = names.maker(q.says);
              if (b === 'origin' && Math.hypot(...into(frame, [0, 0, 0]).slice(0, 2)) < 1e-9) { out.push('origin'); continue; }
              if ((b as string) === 'origin') { out.push({ from: { vertex: { point: [0, 0, 0] } }, shape: { type: 'point', at: into(frame, [0, 0, 0]).slice(0, 2) as [number, number] } }); continue; }
              const flat = b && b !== 'origin' ? BASES[b] : by?.type === 'plane' ? await model.frame(by.id) : null;
              if (flat) { out.push(axisOf(frame, flat)); continue; }
              const parts = q.id ? idParts(q.id) : null;
              const n = parts ? stepOf(q.id!)! : -1, previous = parts ? steps.get(stepBefore(parts.step) ?? '') : undefined, about = parts ? span(n) : [];
              const op = parts && (about.length === 1 ? about[0] : (counted.get(n)?.feature ?? (given.features.some((f: Json) => f.featureId === previous && f.featureType === 'newSketch') ? previous : about.length ? undefined : steps.get(parts.step))));
              // Something drawn in another sketch is just that, wherever it is by now.
              const other = q.says?.queryType === 'SKETCH_ENTITY' && by?.sketch ? by.sketch.refs.get(q.says.sketchEntityId) : null, named = other ? all.find((c) => c.from && 'sketch' in c.from && c.from.sketch === by!.id && `${c.from.entity}` === other) : null;
              if (named) { moved(a, named.shape); out.push({ from: named.from, shape: named.shape }); continue; }
              const before = q.id ? settled.get(q.id) : undefined, same = before ? all.find((c) => c.from && JSON.stringify(c.from) === before) : null;
              if (same) { moved(a, same.shape); out.push({ from: same.from, shape: same.shape }); continue; }
              // Where it is in the finished part, it was then.
              if (has(q)) {
                const [corner] = finished.corner(q.id!, await model.corners()), [edge] = corner ? [] : finished.edges(q.id!, await model.edges());
                const it = corner ? all.find((c) => c.from && 'vertex' in c.from && c.from.vertex === corner.vertex) : edge ? all.find((c) => c.from && 'edge' in c.from && c.from.edge === edge.select) : undefined;
                if (it) { settledBy.set(name, (settledBy.get(name) ?? 0) + 1); moved(a, it.shape); out.push({ from: it.from, shape: it.shape }); continue; }
              }
              let link = linkFor(all, a.uses, parts?.kind ?? null, op ? (made.get(op)?.id ?? null) : null);
              let maker = op ? made.get(op)?.id : undefined;
              if (!op && parts && about.length > 1) {
                // What else that step made may still be in the finished part, and tells which of them it was.
                const ids = about.flatMap((x) => made.get(x)?.id ?? []), sure = finished.makerOf(parts.step, ids, await model.corners(), await model.edges());
                if (sure !== undefined) { const l = linkFor(all, a.uses, parts.kind, sure); if (l) [link, maker] = [l, sure]; }
              }
              if (!link && !op && parts && maker === undefined) {
                // One of a few features made it: the one that has the nearest such thing.
                // What only got a new number then is by what its name says, if there's one.
                const named = steps.get(parts.step), near = [...new Set([...(about.length > 6 ? [] : about), ...(named ? [named] : [])])].flatMap((x) => { const id = made.get(x)?.id, l = id !== undefined ? linkFor(all, a.uses, parts.kind, id, !about.includes(x)) : null; return l ? [{ id, l, off: offBy(l.shape, a.uses) }] : []; }).sort((a, b) => a.off - b.off);
                if (near.length && near.every((x) => x === near[0] || x.off > 1.5 * near[0].off || JSON.stringify(x.l.shape) === JSON.stringify(near[0].l.shape))) { link = near[0].l; maker = near[0].id; }
              }
              // An edge that a feature cut short is numbered by that feature, but keeps its own faces. It ends at one of the feature's.
              if ((!link || link.near) && maker !== undefined && parts?.kind === 1 && a.uses.length && (!link || offBy(link.shape, a.uses) > 0.2)) {
                // With nothing found yet, it may be as far off as an older size ever is.
                const off = link ? offBy(link.shape, a.uses) : 7.5, ends = all.flatMap((c) => (c.from?.vertex && c.back?.includes(maker!) && c.shape.type === 'point' ? [c.shape.at] : []));
                const cut = all.filter((c) => { const l = c.shape; return c.from?.edge && !c.joint && !c.face && l.type === 'line' && ends.some((p) => [l.start, l.end].some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6)); }).map((c) => ({ c, d: offBy(c.shape, a.uses) })).filter((x) => x.d < off / 5).sort((x, y) => x.d - y.d);
                if (cut.length && cut.every((x) => alike(x.c.shape, cut[0].c.shape) || x.d > 3 * cut[0].d)) link = { from: cut[0].c.from, shape: cut[0].c.shape, near: true, held: true };
              }
              // A name may go back to what made a thing at first. If something later has a round edge right there, that's what is meant.
              if (link?.near && maker !== undefined && parts && a.uses.every((u) => u.type === 'CONCENTRIC') && offBy(link.shape, a.uses) > 1) {
                const off = offBy(link.shape, a.uses), first = maker;
                const later = all.filter((c) => c.from && !c.joint && !('sketch' in c.from) && c.by > first && (parts.kind === 0) === (c.shape.type === 'point')).map((c) => ({ c, d: offBy(c.shape, a.uses) })).filter((x) => x.d < off / 5).sort((x, y) => x.d - y.d);
                if (later.length && later.every((x) => alike(x.c.shape, later[0].c.shape) || x.d > 3 * later[0].d)) { link = { from: later[0].c.from, shape: later[0].c.shape, near: true }; maker = later[0].c.by; }
              }
              // Its name says more than what's nearest, where it's named anywhere.
              if ((!link || link.near) && q.id && parts && parts.kind < 2) for (const x of alsoSays.get(q.id) ?? []) {
                const found = parts.kind === 0 ? (await names.corners(x)) : (await names.edges(x));
                if (found.all.length !== 1 || !found.sure) continue;
                const one = found.all[0], of = all.find((c) => c.from && ('vertex' in one ? c.from.vertex === one.vertex : c.from.edge === one.select));
                if (of) { link = of; moved(a, of.shape); break; }
              }
              if ((!link || (link.near && !link.held)) && parts && maker !== undefined) again.push({ at: out.length, uses: a.uses, kind: parts.kind, by: maker });
              if (link?.near) note('is drawn at an older size in Onshape, so what it’s linked to was found by what’s nearest. Check it');
              out.push(link?.fixed ?? link);
            }
            // Two ids are never one thing, so what's certainly another's is out of the question. And a drawing that has moved
            // as a whole is looked for where it is now.
            const [m] = moves, size = m ? Math.hypot(...m) : 0, along = moves.length > 1 && size > 0.01 && moves.every((x) => Math.hypot(x[0] - m[0], x[1] - m[1]) < 0.2 * size);
            const open = new Set(again.map((r) => r.at)), taken = new Set(out.flatMap((x, i) => (x && typeof x === 'object' && !open.has(i) ? [JSON.stringify(x.from)] : [])));
            if (along || taken.size) for (const r of again) {
              const link = linkFor(all.filter((c) => !c.from || !taken.has(JSON.stringify(c.from))), along ? moveUses(r.uses, m) : r.uses, r.kind, r.by);
              if (!link) continue;
              // Not all of a drawing need have moved: what was found without that may be nearer.
              const was = out[r.at];
              if (along && was && typeof was === 'object' && !taken.has(JSON.stringify(was.from)) && offBy(was.shape, r.uses) < offBy(link.shape, moveUses(r.uses, m))) continue;
              out[r.at] = link.fixed ?? link;
              if (along || link.near) note('is drawn at an older size in Onshape, so what it’s linked to was found by what’s nearest. Check it');
            }
            asked.forEach((a, i) => {
              if (out[i] || a.query.deterministicIds?.[0] || a.query.queryString || !out.some((x) => x && typeof x === 'object' && 'near' in x)) return;
              const gone = out.flatMap((x) => (x && typeof x === 'object' ? [x.shape] : []));
              let left = all.filter((c) => c.shape.type === 'point' && !gone.some((x) => alike(x, c.shape)));
              // What was drawn level with it still is.
              const p = a.uses[0]?.own[0]?.type === 'point' ? a.uses[0].own[0].at : null;
              if (p) asked.forEach((o, j) => {
                const to = out[j], at = to && typeof to === 'object' && to.shape.type === 'point' ? to.shape.at : null;
                if (at) for (const u of o.uses) for (const k of [0, 1]) {
                  const q = u.own[0]?.type === 'point' ? u.own[0].at : null;
                  if (!q || Math.abs(q[k] - p[k]) > 1e-6 || (u.type !== 'COINCIDENT' && u.type !== ['VERTICAL', 'HORIZONTAL'][k])) continue;
                  const level = left.filter((c) => Math.abs((c.shape as { at: [number, number] }).at[k] - at[k]) < 1e-4);
                  if (level.length) left = level;
                }
              });
              out[i] = cornerNear(left, a.uses);
            });
            asked.forEach((a, i) => { const id = a.query.deterministicIds?.[0], x = out[i]; if (id && x && typeof x === 'object' && x.from && !('seam' in x) && !('sketch' in x.from)) settled.set(id, JSON.stringify(x.from)); });
            return out;
          };
          const s = await convertSketch(f, variables, outside, place);
          s.notes.forEach(note);
          const context = { plane, position }, values = Object.fromEntries(variables);
          let solved = await model.solve(s.sketch, context, values), begun = s.sketch, wrong = wrongSides(solved.sketch.entities, s.sides);
          for (let round = 0; wrong.length && round < 3; round++) {
            let better = false;
            for (const start of wrong.flatMap((w) => acrossIt(begun, w))) {
              const now = await model.solve(start, context, values), still = wrongSides(now.sketch.entities, s.sides);
              if (still.length >= wrong.length || now.dropped.length > solved.dropped.length) continue;
              [solved, begun, wrong, better] = [now, start, still, true];
              if (!wrong.length) break;
            }
            if (!better) break;
          }
          // What's patterned goes along with what it's a copy of.
          if (s.patterns.length) {
            const moved = copiesMoved(s.patterns, (ref) => {
              const [id, k] = ref.split('.'), e = solved.sketch.entities.find((x: Json) => `${x.id}` === id), g = e?.type === 'projected' ? e.geometry : e;
              return (k ? g?.[k] : g?.at) ?? null;
            });
            if (moved.size) {
              begun = holdAt({ ...begun, entities: solved.sketch.entities }, moved);
              solved = await model.solve(begun, context, values);
            }
          }
          // Sizes alone may only just tell that a line is level, and a solver stops a little short of that. What's drawn level
          // in Onshape and all but level here is said to be.
          const level = nearlyLevel(s.sketch.entities, solved.sketch.entities);
          if (level.length) {
            const first = Math.max(0, ...begun.constraints.map((c: Json) => c.id)) + 1;
            const now = await model.solve({ ...begun, constraints: [...begun.constraints, ...level.map((c, i) => ({ id: first + i, ...c }))] }, context, values);
            if (now.dropped.length <= solved.dropped.length && !nearlyLevel(s.sketch.entities, now.sketch.entities).length && wrongSides(now.sketch.entities, s.sides).length <= wrong.length) solved = now;
          }
          if (wrong.length) note(`${wrong.length === 1 ? 'one of its sizes is' : `${wrong.length} of its sizes are`} measured to the other side of its line than in Onshape. Check it`);
          if (solved.dropped.length) note(`${solved.dropped.length === 1 ? 'one constraint' : `${solved.dropped.length} constraints`} didn’t agree with the rest here and ${solved.dropped.length === 1 ? 'was' : 'were'} left out, so check its size`);
          solved = { ...solved, sketch: touchingExactly(linkedExactly(solved.sketch)) };
          await push('constrained_sketch', { plane, sketch: solved.sketch }, { sketch: s, frame, solved: solved.sketch, plane, position, on: where.ref } as Partial<Drawn>);
          const d = made.get(f.featureId) as Drawn;
          sketches.push(Object.assign(d, { entities: solved.sketch.entities }));
          model.placedAt.set(d.id, d.frame);
          break;
        }
        case 'assignVariable':
        case 'variable': {
          const key = word('name');
          if (word('mode') === 'MEASURED') {
            const pair = picked('entityCouple'), plain = word('measurementMode') === 'DISTANCE' && word('minmax') === 'MINIMUM' && word('componentSelector') === 'DISTANCE' && !on('measureFromAxis');
            const [a, b] = plain && pair.length === 2 ? [await reachOf(pair[0]), await reachOf(pair[1])] : [[], []], all = a.flatMap((x) => b.map((y) => least(x, y)));
            const far = all.length && all.every((d) => d !== null) ? Math.min(...(all as number[])) : null;
            if (far === null || !(await define(key, far, far))) cannot('it’s measured from the model');
            if (all.some((d) => Math.abs(d! - far!) > 1e-6)) note('may be measured to another edge in Onshape, as its name fits more than one here. Check its value');
            note('is measured from the model in Onshape. Here it’s the number that gives now, and doesn’t follow the model');
            break;
          }
          const kind = word('variableType').toLowerCase();
          const v = value(param(f, `${kind}Value`)?.expression ? `${kind}Value` : 'value');
          if (!(await define(key, v.text, v.value))) cannot('its name or value can’t be used here');
          break;
        }
        case 'extrude': {
          const thin = word('bodyType') === 'THIN';
          if (word('bodyType') && !thin && word('bodyType') !== 'SOLID') cannot('it’s a surface');
          const mode = MODES[word('operationType')] ?? 'new_body';
          const { take, from, frame } = await profile(thin && picked('wallShape').length ? picked('wallShape') : undefined);
          const opposite = on('oppositeDirection');
          const rest: Json = { ...take, mode, ...(await scope()) };
          if (thin) {
            const [a, b] = on('midplane') ? [value('thickness'), null] : [value('thickness1', 0), value('thickness2', 0)];
            rest.thin = b ? { thickness: plus(a, b) } : { thickness: a.text };
            note('is a thin wall. Check which side of the line it’s on');
          }
          const end = word('endBound') || 'BLIND';
          const both = on('symmetric') || end === 'SYMMETRIC';
          const make = (more: Json, way = opposite) => push('extrude', { ...rest, ...more }, { opposite: way }, from);
          if (on('hasDraft')) note('its draft wasn’t carried over');
          const shift = on('startOffset') ? (word('startOffsetBound') || 'BLIND') === 'BLIND' ? value('startOffsetDistance', 0) : cannot('it starts at something other than a distance') : null;
          // An offset start is measured along the sketch’s normal, whichever way the extrude goes from there.
          const back = shift && on('startOffsetOppositeDirection');
          const startAt = shift ? (back ? minus(shift) : shift.text) : null;
          const less = (d: Amount) => (typeof startAt === 'number' && typeof d.text === 'number' ? startAt - d.text : `${startAt} - (${d.text})`);
          if (end === 'BLIND' || end === 'SYMMETRIC') {
            const d = value('depth');
            if (both) await make({ start: typeof d.text === 'number' ? -d.text / 2 : `-(${d.text}) / 2`, length: d.text });
            else if (on('hasSecondDirection') && (word('secondDirectionBound') || 'BLIND') === 'BLIND') {
              const second = value('secondDirectionDepth');
              const [ahead, behind] = opposite ? [second, d] : [d, second];
              await make({ start: minus(behind), length: plus(ahead, behind) });
            } else if (startAt !== null) await make({ start: opposite ? less(d) : startAt, length: d.text });
            else await make({ length: d.text, ...(opposite ? { opposite } : {}) });
          } else {
            const way = opposite ? { opposite } : {}, begin = startAt === null ? {} : { start: startAt };
            if (end === 'THROUGH_ALL' || end === 'UP_TO_NEXT') {
              const next = end === 'UP_TO_NEXT' && mode !== 'remove' && mode !== 'intersect' ? await nextPart({ ...take, ...begin, ...way }) : null;
              await make({ ...begin, end: next ? { type: 'up_to_part', part: next } : end.toLowerCase(), ...way });
              if (both || (on('hasSecondDirection') && word('secondDirectionBound') === end)) await make({ name: `${name} (other way)`, end: end.toLowerCase(), ...(opposite ? {} : { opposite: true }) }, !opposite);
            } else if (end === 'UP_TO_SURFACE' || end === 'UP_TO_FACE') {
              const [p] = picked('endBoundEntityFace');
              if (!p) unmatched('end');
              const flat = await planeOf(p, 'end').catch((e) => { if (e instanceof Cannot) return null; throw e; });
              const last = flat ? flat.face : (await faces(p, 'end'))[0];
              // A piece that only a number tells from the others may not do as an end in the engine. Another on the same surface ends it in the same place.
              const numbered = (x: Face) => /~\d+$/.test(x.key), level = last && numbered(last) ? (await model.faces()).filter((x) => x.key !== last.key && (sameSurface(x, last) || (!!x.normal && sameSurface({ ...x, normal: times(x.normal, -1) }, last)))).sort((a, b) => Number(numbered(a)) - Number(numbered(b)) || Number(b.name === last.name) - Number(a.name === last.name)) : [];
              const plainer = level[0] && !numbered(level[0]) ? level.shift() : undefined, elsewhere = () => note('ends on another face that’s level with the one in Onshape, as that one is in pieces here');
              if (plainer) elsewhere();
              const ref: Json = plainer?.key ?? flat?.ref ?? last!.key;
              let face = ref;
              if (on('hasOffset') && value('offsetDistance', 0).value) {
                if (!flat || !frame) cannot('it stops short of something that isn’t flat');
                // Short of the face, or past it, on the side it comes from.
                const d = value('offsetDistance'), side = into(flat!.frame, frame!.origin)[2] >= 0, near = side !== on('offsetOppositeDirection');
                face = await push('plane', { name: `${name} (end)`, plane_type: 'offset', plane: ref, distance: near ? d.text : minus(d) });
                made.delete(f.featureId);
              }
              for (const direct = face === ref; ;) {
                const id = next, kept = model.refusals.length;
                try { await make({ ...begin, end: { type: 'up_to_face', face }, ...way }); break; } catch (e) {
                  const other = direct && e instanceof Refused && !dead ? level.shift() : undefined;
                  if (!other) throw e;
                  await model.drop(id);
                  [next, model.refusals.length] = [id, kept];
                  face = other.key;
                  elsewhere();
                }
              }
            } else if (end === 'UP_TO_VERTEX') {
              const [p] = picked('endBoundEntityVertex');
              if (!p) unmatched('end');
              await make({ ...begin, end: { type: 'up_to_vertex', vertex: (await point(p, 'end', frame)).vertex }, ...way });
            } else if (end === 'UP_TO_BODY') await make({ ...begin, end: { type: 'up_to_part', part: (await bodies('endBoundEntityBody', 'end'))[0] }, ...way });
            else cannot(`it ends ${end.toLowerCase().replaceAll('_', ' ')}`);
          }
          break;
        }
        case 'thicken': {
          const { take, from } = await profile();
          const [a, b] = [value('thickness1', 0), value('thickness2', 0)];
          const mode = MODES[word('operationType')] ?? 'new_body';
          if (take.faces) await push('thicken', { faces: take.faces, thickness: on('oppositeDirection') ? minus(a) : a.text, mode });
          else {
            const [ahead, behind] = on('oppositeDirection') ? [b, a] : [a, b];
            await push('extrude', { ...take, start: behind.value ? minus(behind) : 0, length: plus(ahead, behind), mode, ...(await scope()) }, {}, from);
          }
          break;
        }
        case 'revolve': {
          if (word('bodyType') && word('bodyType') !== 'SOLID') cannot('it’s a surface or a thin wall');
          const [p] = picked('axis');
          if (!p) unmatched('axis');
          const axis = await lineOf(p, 'axis');
          const kind = word('revolveType') || 'FULL';
          const full = kind === 'FULL' || on('fullRevolve');
          if (!full && kind !== 'ONE_DIRECTION') cannot('it turns both ways');
          const a = full ? { text: 360 } : value('angle');
          const { take, from } = await profile();
          await push('revolve', { ...take, axis, degrees: on('oppositeDirection') && !full ? minus(a as Amount) : a.text, mode: MODES[word('operationType')] ?? 'new_body', ...(await scope()) }, {}, from);
          break;
        }
        case 'loft': {
          if (word('bodyType') && word('bodyType') !== 'SOLID') cannot('it’s a surface or a thin wall');
          const items: Json[] = param(f, 'sheetProfilesArray')?.items ?? [];
          const sections: Json[] = [], from: number[] = [];
          for (const item of items) {
            const list = (param(item, 'sheetProfileEntities')?.queries ?? []).map(read) as Picked[];
            let one = await profile(list);
            if (one.take.faces && !one.from.length) {
              // A face of a part is a section by way of a sketch on it with nothing drawn in it.
              const on = (await model.faces()).filter((x) => one.take.faces.includes(x.key));
              if (on.length !== 1 || on[0].surface !== 'plane' || !on[0].normal) cannot('one of its sections isn’t flat, or is more than one face');
              const at = frameOn(on[0].center, on[0].normal!), plane = { origin: at.origin, z: at.normal, x: at.x, on_face: on[0].key }, position = model.features.length;
              const drawn = { format: 'coreshape-sketch', version: 1, entities: [], constraints: [] };
              const r = await model.ask('sketch_arrangement', { sketch: drawn, context: { plane, position }, imprint: true });
              const all = (r?.regions ?? []).filter((x: Json) => x.face_only && !x.off_face);
              if (all.length !== 1) cannot('one of its sections isn’t a single face');
              const id = await push('constrained_sketch', { name: `${name} (section)`, plane, sketch: drawn });
              made.delete(f.featureId);
              one = { take: { sketch: id, regions: [{ sketch: id, region: all[0].id, imprint: true }] }, from: [id] };
            }
            if (!one.from.length || one.take.faces || (one.take.regions?.length ?? 1) !== 1) cannot('one of its sections isn’t a single area of a sketch');
            const [r] = one.take.regions ?? [one.take.sketch];
            sections.push(typeof r === 'string' ? { sketch: one.take.sketch, region: r } : r);
            from.push(...one.from);
          }
          if (sections.length < 2) cannot('it has fewer than two sections that could be matched');
          if ((param(f, 'guidesArray')?.items ?? []).length) note('its guides weren’t carried over');
          for (const k of ['startCondition', 'endCondition']) if (word(k) && word(k) !== 'DEFAULT') note('how it meets what’s at its ends wasn’t carried over');
          const straight = sections.length === 2 && !(param(f, 'guidesArray')?.items ?? []).length ? await straightTo(sections, from) : null;
          if (straight) {
            const { sketch, region, imprint } = typeof sections[0] === 'number' ? { sketch: sections[0], region: null, imprint: false } : sections[0];
            for (const [curve, second] of straight.walls) model.also.set(`f${next}:side.${curve}`, [second]);
            await push('extrude', { sketch, ...(region ? { regions: [imprint ? { sketch, region, imprint } : region] } : {}), mode: MODES[word('operationType')] ?? 'new_body', ...straight.how, ...(await scope()) }, straight.how.opposite ? { opposite: true } : {}, [from[0]]);
            note('is an extrude here, as its second section is right above its first, to a thousandth of a millimetre');
            break;
          }
          const lofted = await push('loft', { sections, mode: MODES[word('operationType')] ?? 'new_body', ...(await scope()) }, {}, from);
          await model.follow(lofted, from.slice(1).map((id) => sketches.find((x) => x.id === id)).flatMap((x) => (x ? [x] : [])));
          break;
        }
        case 'fillet':
        case 'chamfer': {
          const round = f.featureType === 'fillet';
          const kind = round ? '' : word('chamferType');
          const together = (l: Json[]) => (l.length > 1 ? { any: l } : l[0]);
          const matched = async (id: string) => {
            // An edge that's rounded off is gone. One that's there to the end wasn't, though it's in the list.
            const list = picked(id).filter((p) => !(p.id && finished.isEdge(p.id)));
            if (list.length < picked(id).length) note('leaves out edges that are picked for it in Onshape and are still there in the finished part');
            const all = await Promise.all(list.map(edges)), seen = new Map<string, { select: Json; smooth?: boolean | 'never' }>();
            for (const e of all.flatMap((x) => x.all)) seen.set(JSON.stringify(e.select), e);
            const told = tellApart(list.map((p, i) => ({ ids: p.ids?.length ? p.ids : [`pick ${i}`], may: [...new Set(all[i].all.map((e) => JSON.stringify(e.select)))], sure: all[i].sure && all[i].all.length > 0, alone: !p.ids?.length })));
            // Two faces that run on into each other have no corner between them, so it doesn't matter which of those was meant.
            const lost = told.lost.filter((x) => !x.may.length || x.may.some((e) => !seen.get(e)!.smooth));
            const sharp = told.found.filter((e) => !seen.get(e)!.smooth), its = sharp.length ? sharp : told.found.filter((e) => seen.get(e)!.smooth !== 'never');
            if (told.guessed.some((e) => its.includes(e))) note('one of its edges may not be the right one, so check it');
            return { list: its.map((e) => seen.get(e)!.select), lost: lost.length, of: new Set(list.flatMap((p, i) => (p.ids?.length ? p.ids : [`pick ${i}`]))).size };
          };
          const entities = await matched('entities');
          if (entities.lost && (round || !kind || kind === 'EQUAL_OFFSETS')) {
            // What it left in the finished part says which edges it took off, if they're just as many as are missing.
            const have = new Set(entities.list.map((e) => JSON.stringify(e)));
            const by = finished.takenOff(round, value(round ? 'radius' : 'width').value, await model.edges()).filter((g) => !g.some((e) => have.has(JSON.stringify(e.select))));
            if (by.length === entities.lost) {
              entities.list.push(...by.flat().map((e) => e.select));
              settledBy.set(name, (settledBy.get(name) ?? 0) + by.length);
              entities.lost = 0;
            }
          }
          let size: Json;
          if (round) size = { radius: value('radius').text };
          else if (kind === 'TWO_OFFSETS' || kind === 'OFFSET_ANGLE') {
            const first = value(kind === 'TWO_OFFSETS' ? 'width1' : 'width');
            let second: Amount;
            if (kind === 'TWO_OFFSETS') second = value('width2');
            else {
              // An angle from the first side comes to this distance along the second where the two are square to each other.
              const angle = value('angle'), far = first.value * Math.tan((angle.value * Math.PI) / 180);
              if (!(far > 0 && Number.isFinite(far))) cannot(`an angle of ${angle.value}° gives it no second distance`);
              second = { value: far, text: typeof first.text === 'number' && typeof angle.text === 'number' ? tidy(far) : `(${first.text}) * tan(${angle.text})` };
              note('has two distances here, and had a distance and an angle in Onshape. They’re the same where the faces meet at a right angle');
            }
            const same = Math.abs(first.value - second.value) <= 1e-9;
            size = same ? { distance: first.text } : { distance: first.text, distance2: second.text, ...(on('oppositeDirection') ? { flip: true } : {}) };
            const turned = await matched('directionOverrides');
            if (same) { /* Turned round it's the same. */ } else if (!entities.lost && turned.of && !turned.lost) size.flipped = together(turned.list);
            else if (turned.of) note('has edges that go the other way round, which couldn’t be matched. Pick them again under “The other way round”');
          } else {
            size = { distance: value('width').text };
            if (kind && kind !== 'EQUAL_OFFSETS') note('is an equal chamfer here, and wasn’t in Onshape');
          }
          const rest = { ...size, propagate: param(f, 'tangentPropagation')?.value !== false };
          if (entities.list.length) {
            if (entities.lost) {
              note(`${entities.lost} of its ${entities.of} edges couldn’t be matched. Edit it and pick them again`);
              built = false;
            }
            const it = { edges: together(entities.list), ...rest };
            if (size.distance2 !== undefined && (f.suppressed || dead)) note(WHICH_SIDE);
            await (f.suppressed || dead ? push(f.featureType, it) : size.distance2 !== undefined ? twoWays(it) : blend(f.featureType, it));
          } else {
            await push(f.featureType, { edges: 'all', ...rest, suppressed: true });
            note('its edges couldn’t be matched, so it’s suppressed. Edit it, pick them again and unsuppress it');
            made.delete(f.featureId);
            missing.set(f.featureId, name);
            built = false;
          }
          break;
        }
        case 'shell': {
          if (on('isHollow') || on('oppositeDirection')) cannot('it’s hollow, or goes outward');
          const open = new Set<string>(), thickness = value('thickness').text;
          for (const p of picked('entities')) for (const x of await faces(p, 'open face')) open.add(x.name);
          const live = await model.faces(), of = new Set(live.filter((x) => open.has(x.name)).map((x) => x.body).filter(Boolean));
          if (!open.size) cannot('it has no open faces');
          await push('shell', { open: [...open], thickness, ...(of.size && live.some((x) => x.body && !of.has(x.body)) ? { bodies: [...of] } : {}) });
          break;
        }
        case 'cPlane': {
          const kind = word('cplaneType'), list = picked('entities');
          const flip = on('flipNormal') ? { flip: true } : {};
          if (!list.length) unmatched('plane');
          if (kind === 'OFFSET') {
            const from = await planeOf(list[0], 'plane');
            const d = value('offset', 0);
            await push('plane', { plane_type: 'offset', plane: from.ref, distance: on('oppositeDirection') ? minus(d) : d.text, ...flip });
          } else if (kind === 'THREE_POINT') {
            if (list.length !== 3) cannot('it isn’t through three points');
            const points: { ref: Json; at: V3 }[] = [];
            for (const p of list) points.push(await point(p, 'point'));
            // Its front is where the three go round clockwise. They're listed so that x goes the way a sketch's does on it.
            const facing = (l: { at: V3 }[]) => crossed(minusV(l[1].at, l[0].at), minusV(l[2].at, l[0].at));
            const n = times(facing(points), on('flipNormal') ? 1 : -1);
            if (size3(n) < 1e-9) cannot('its three points are in one line');
            const x = frameOn(points[0].at, n).x, orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]].map((o) => o.map((i) => points[i]));
            const along = (l: { at: V3 }[]) => { const d = minusV(l[1].at, l[0].at); return dot(d, x) / size3(d); };
            const best = orders.reduce((a, b) => (along(b) > along(a) + 1e-9 ? b : a));
            await push('plane', { plane_type: 'three_point', points: (along(best) > 1 - 1e-9 ? best : points).map((p) => p.ref), ...(dot(facing(along(best) > 1 - 1e-9 ? best : points), n) < 0 ? { flip: true } : {}) });
          } else if (kind === 'PLANE_POINT') {
            const isPoint = (p: Picked) => base(p) === 'origin' || !!halfwayOf(p.string) || p.says?.entityType === 'VERTEX' || /VERTEX$/.test(p.says?.queryType ?? '');
            const at = list.find(isPoint), flat = list.find((p) => p !== at);
            if (!at || !flat) unmatched('plane or point', list[0]);
            await push('plane', { plane_type: 'plane_point', plane: (await planeOf(flat!, 'plane')).ref, point: (await point(at!, 'point')).ref, ...flip });
          } else if (kind === 'LINE_ANGLE') {
            const flat = list.length > 1 ? await planeOf(list[1], 'plane') : null;
            const line = await lineOf(list[0], 'line'), of = sketches.find((x) => x.id === line.sketch), drawnLine = of?.solved.entities.find((x: Json) => x.id === line.line);
            const edge = line.edge ? (await model.edges()).find((x) => JSON.stringify(x.select) === JSON.stringify(line.edge)) : null;
            const along = flat ? null : drawnLine?.start && drawnLine.end ? minusV(outOf(of!.frame, drawnLine.end), outOf(of!.frame, drawnLine.start)) : edge?.start && edge.end ? minusV(edge.end, edge.start) : null;
            // Seen once, where a sketch on it and the finished part both say so: at no angle it's level with the x axis.
            const level = along && Math.abs(along[0]) > 1e-6 && Math.hypot(along[1], along[2]) > 1e-6 ? crossed(along, [1, 0, 0]) : null, up = level && times(level, (level[2] < 0 || (level[2] === 0 && level[1] > 0) ? -1 : 1) / size3(level));
            await push('plane', { plane_type: 'line_angle', line, degrees: value('angle', 0).text, ...(flat ? { reference: flat.ref } : up ? { reference: { point: [0, 0, 0], normal: up } } : {}), ...flip });
            note('is a plane at an angle to a line. Check which way it’s turned');
          } else cannot(`planes of the kind “${kind.toLowerCase().replaceAll('_', ' ')}” aren’t carried over yet`);
          break;
        }
        case 'mirror':
        case 'linearPattern':
        case 'circularPattern': {
          const sort = word('patternType');
          let copies: Json;
          const parts = sort === 'PART' ? await bodies('entities', 'parts') : null;
          // Every copy is a part of its own there, also where it touches what it's of.
          if (parts) copies = { bodies: parts, mode: 'new_body' };
          else {
            const ids: string[] = param(f, 'instanceFunction')?.featureIds ?? [];
            const of = ids.map((x) => made.get(x)?.id);
            const gone = ids.map((x) => missing.get(x)).find(Boolean);
            if (ids.some((x) => waiting.has(x))) waiting.add(f.featureId);
            if (gone) cannot(`it copies “${gone}”, which isn’t there`);
            if (sort !== 'FEATURE' || !of.length || of.some((x) => !x)) cannot('copies of faces aren’t carried over yet');
            const kept = scopeOfCopies(of as number[], model.features);
            copies = { of, ...(kept ? { bodies: kept } : {}) };
          }
          const type = f.featureType === 'mirror' ? 'mirror' : 'pattern';
          if (type === 'mirror') {
            const [p] = picked('mirrorPlane');
            if (!p) unmatched('plane');
            await push('mirror', { ...copies, plane: (await planeOf(p, 'plane')).ref });
          } else if (f.featureType === 'linearPattern') {
            if (on('hasSecondDir') || on('isCentered')) cannot('it goes in two directions, or from the middle');
            const [p] = picked('directionOne');
            if (!p) unmatched('direction');
            const b = base(p);
            const direction = b && b !== 'origin' ? BASES[b].normal : await lineOf(p, 'direction');
            const d = value('distance');
            await push('pattern', { ...copies, direction, count: value('instanceCount').text, spacing: on('oppositeDirection') ? minus(d) : d.text });
          } else {
            const [count, angle] = [value('instanceCount'), value('angle', 360)];
            if (Math.abs((on('equalSpace') ? angle.value : angle.value * count.value) - 360) > 1e-6) cannot('it doesn’t go all the way round');
            const [p] = picked('axis');
            if (!p) unmatched('axis');
            await push('pattern', { ...copies, axis: await lineOf(p, 'axis'), count: count.text });
          }
          if (parts && ['ADD', 'REMOVE', 'INTERSECT'].includes(word('operationType'))) {
            const own = (await model.bodies()).filter((b) => madeBy(b) === made.get(f.featureId)!.id);
            const to = (await scope()).bodies ?? (await model.bodies()).filter((b) => !own.includes(b));
            const operation = ({ ADD: 'union', REMOVE: 'subtract', INTERSECT: 'intersect' } as Json)[word('operationType')];
            // What's copied is joined on as well, and isn't a part of its own any more.
            const joined = operation === 'union' && !on('defaultScope') ? parts.filter((b) => !to.includes(b)) : [];
            if (own.length || joined.length) await push('boolean', { name: `${name} (joined)`, operation, tools: [...own, ...joined], bodies: on('defaultScope') && operation === 'union' ? parts : to });
          }
          break;
        }
        case 'booleanBodies': {
          const operation = ({ UNION: 'union', SUBTRACTION: 'subtract', INTERSECTION: 'intersect' } as Json)[word('operationType') || 'UNION'];
          const tools = await bodies('tools', 'parts');
          const targets = operation === 'subtract' ? await bodies('targets', 'parts') : tools.slice(0, 1);
          if (operation !== 'subtract' && tools.length < 2) cannot('all its parts are one here already');
          await push('boolean', { operation, tools: operation === 'subtract' ? tools : tools.slice(1), bodies: targets, ...(on('keepTools') ? { keep_tools: true } : {}) });
          break;
        }
        case 'splitPart': {
          if (word('splitType') && word('splitType') !== 'PART') cannot('it splits faces');
          const targets = await bodies('targets', 'part');
          const [p] = picked('tool');
          if (!p) unmatched('cutting plane');
          const tool = p.says?.entityType === 'BODY' && names.maker(p.says)?.type !== 'plane' ? { tool: (await body(p)) ?? unmatched('cutting part', p), keep_tool: on('keepTools') } : null;
          const flat = tool ? null : await planeOf(p, 'cutting plane').catch((e) => { if (e instanceof Cannot) return null; throw e; });
          const before = await model.bodies();
          const back = new Map<string, string>();
          const id = await push('split', { ...(tool ?? (flat ? { plane: flat.ref } : { face: (await faces(p, 'cutting face'))[0].key })), bodies: targets }, { back });
          const pieces = (await model.bodies()).filter((b) => !before.includes(b) && madeBy(b) === id);
          pieces.forEach((b, i) => back.set(b, targets[pieces.length === targets.length ? i : 0]));
          if (param(f, 'keepBothSides')?.value === false) {
            const drop = on('keepFront') ? pieces : targets;
            await push('delete_bodies', { name: `${name} (one side)`, bodies: drop });
          }
          break;
        }
        case 'deleteBodies': {
          const all = await Promise.all(picked('entities').map(body)), found = [...new Set(all.filter(Boolean))] as string[];
          if (!found.length) unmatched('part', picked('entities')[0]);
          if (all.some((x) => !x)) note('deletes fewer parts than in Onshape, as some of them couldn’t be matched');
          await push('delete_bodies', { bodies: found });
          break;
        }
        case 'hole': {
          const style = ({ SIMPLE: 'simple', C_BORE: 'counterbore', C_SINK: 'countersink' } as Json)[word('styleV2') || word('style') || 'SIMPLE'] ?? cannot('it’s of a kind that isn’t known');
          const some = (...ids: string[]) => value(ids.find((x) => param(f, x)?.expression) ?? ids[0]);
          const groups = new Map<Drawn, string[]>();
          for (const p of picked('locations')) {
            const all = /qUniqueVertices\(.*?qCreatedBy\(id \+ "([^"]+)"/.exec(p.string)?.[1];
            if (all) {
              // Every place there is in a sketch: the points in it, or else the middles and ends of what's drawn.
              const s = made.get(all) as Drawn | undefined, given = param(f, 'locations').queries.find((q: Json) => q.queryString === p.string)?.deterministicIds?.length ?? 0;
              if (!s?.sketch) unmatched('place', { ...p, region: all });
              const list = s!.solved.entities.filter((e: Json) => !e.construction && e.type !== 'projected'), alone = s!.sketch.spots.map(String), round = list.filter((e: Json) => e.type === 'circle').map((e: Json) => `${e.id}.center`);
              // Onshape's answer has how many there are, which tells whether it's the points, the middles or both.
              const sets = [alone, round, [...alone, ...round]], at = sets.find((l) => given && l.length === given) ?? (alone.length ? alone : round);
              if (!at.length) unmatched('place', p);
              if (given && given > at.length) note('may have places that aren’t here, so check them');
              groups.set(s!, [...new Set([...(groups.get(s!) ?? []), ...at])]);
              continue;
            }
            const s = names.maker(p.says) as Drawn | undefined;
            const ref = s?.sketch?.refs.get(p.says?.sketchEntityId);
            if (!s || !ref) unmatched('place', p);
            const at = by(s!, ref!);
            groups.set(s!, [...(groups.get(s!) ?? []), ...(groups.get(s!)?.includes(at) ? [] : [at])]);
          }
          if (!groups.size) cannot('it has no places');
          const start = word('startStyle'), opposite = on('oppositeDirection');
          const ends = word('endStyleV2') || word('endStyle') || 'BLIND';
          let end: Json = null;
          if (ends === 'BLIND') end = { depth: some('holeDepthV3', 'holeDepth').text, tip_angle: word('tipAngleStyle') === 'FLAT' ? 180 : 118 };
          else if (ends === 'THROUGH') end = { end: 'through_all' };
          else if (ends === 'UP_TO_NEXT') end = { end: 'up_to_next' };
          else if (ends === 'UP_TO_ENTITY') {
            const [p] = picked('endBoundEntity');
            if (!p) unmatched('end');
            end = { end: { type: 'up_to_face', face: (await planeOf(p, 'end')).ref } };
          } else cannot(`it ends ${ends.toLowerCase().replaceAll('_', ' ')}`);
          const what = {
            style, diameter: some('holeDiameterV3', 'holeDiameterV2', 'holeDiameter').text, ...end,
            ...(style === 'counterbore' ? { cbore_diameter: some('cBoreDiameterV3', 'cBoreDiameter').text, cbore_depth: some('cBoreDepthV3', 'cBoreDepth').text } : {}),
            ...(style === 'countersink' ? { csink_diameter: some('cSinkDiameterV3', 'cSinkDiameter').text, csink_angle: some('cSinkAngleV3', 'cSinkAngle').text } : {}),
            ...(opposite ? { opposite } : {}), ...(await scope()),
          };
          if (word('threadStandard') && word('threadStandard') !== 'UNSET') note('its thread wasn’t carried over');
          // Two sketches whose holes meet from both sides of the model: what the first drills through leaves nothing for the other to
          // start in, so each leaves out the part the other starts on, which comes to the same.
          const starts = new Map<Drawn, { body?: string; at: V3[] }>();
          if (ends === 'THROUGH' && groups.size > 1 && Array.isArray((what as Json).bodies)) {
            const live = await model.faces();
            for (const [s, points] of groups) {
              const on = model.features.find((x) => x.id === s.id)?.plane?.on_face;
              starts.set(s, { body: live.find((x) => x.key === on)?.body, at: points.map((x) => model.pointOf(s.frame, s.solved, x)).filter(Boolean) as V3[] });
            }
          }
          const facing = (s: Drawn): string[] => {
            const a = starts.get(s);
            return [...starts].filter(([o, b]) => a?.body && b.body && b.body !== a.body && dot(o.frame.normal, s.frame.normal) < -1 + 1e-9
              && b.at.some((x) => a.at.some((y) => { const d = into(s.frame, x), e = into(s.frame, y); return Math.hypot(d[0] - e[0], d[1] - e[1]) < 1e-6; }))).map(([, b]) => b.body!);
          };
          for (const [s, points] of groups) {
            let from: Json = { sketch: s.id, points };
            if (start === 'SKETCH') from.from_sketch = true;
            else if (start === 'PART' && !opposite) {
              // It starts where it first meets a part. Drawn on a face of one, that's there, even round a narrower hole.
              const on = model.features.find((x) => x.id === s.id)?.plane?.on_face, of = on && (await model.faces()).find((x) => x.key === on)?.body;
              if (of && (what as Json).bodies?.includes(of)) from.from_sketch = true;
            }
            else if (start === 'PLANE') {
              const [p] = picked('startBoundEntity');
              const flat = p ? await planeOf(p, 'start') : null;
              from.from_sketch = true;
              if (flat && Math.abs(into(flat.frame, s.frame.origin)[2]) > 1e-6) {
                // It starts on another plane than its sketch's, below or above the same places.
                const [f0, f1] = [s.frame, flat.frame], way = dot(f0.normal, f1.normal);
                if (Math.abs(Math.abs(way) - 1) > 1e-9) cannot('it starts on a plane that isn’t level with its sketch');
                const off = into(f0, f1.origin)[2];
                if (Math.abs(off) > 1e-6) {
                  const at: Json[] = [];
                  for (const x of points) {
                    const q = model.pointOf(f0, s.solved, x);
                    if (!q) unmatched('place');
                    const n = x.split('.')[0], e = s.solved.entities.find((y: Json) => `${y.id}` === n);
                    at.push(x.endsWith('.center') && e?.radius ? { axis_of: { sketch: s.id, line: Number(n) } } : into(f1, q as V3).slice(0, 2));
                    if (Array.isArray(at[at.length - 1])) note('one of its places doesn’t follow its sketch here');
                  }
                  from = { plane: flat.ref, points: at, from_sketch: true, ...((way < 0) !== opposite ? { opposite: true } : { opposite: false }) };
                }
              }
            }
            const beyond = facing(s), only = beyond.length ? { bodies: ((what as Json).bodies as string[]).filter((b) => !beyond.includes(b)) } : {};
            // One of its places may be past the end of a part that isn't as it is in Onshape. The others still are holes.
            for (let left = points; ; ) {
              const id = next, kept = model.refusals.length;
              try { await push('hole', { ...what, ...only, ...from }, { places: left.map((x) => `${s.id}/${x}`) }); break; } catch (e) {
                if (start === 'PART' && from.from_sketch && e instanceof Refused && /doesn['’]t reach the part/.test(model.refusals.at(-1)?.why ?? '')) {
                  // Nothing's there in its middle, as deep as it goes.
                  await model.drop(id);
                  [next, model.refusals.length] = [id, kept];
                  delete from.from_sketch;
                  note('starts where its middle first meets the part. Check how deep it is');
                  continue;
                }
                const n = e instanceof Refused ? /\bhole (\d+) at \([^)]*\) doesn['’]t reach the part/.exec(model.refusals.at(-1)?.why ?? '')?.[1] : undefined;
                if (n === undefined || left.length < 2 || !left[Number(n)]) throw e;
                await model.drop(id);
                [next, model.refusals.length] = [id, kept];
                left = left.filter((_, i) => i !== Number(n));
                from = { ...from, points: from.points.filter((_: Json, i: number) => i !== Number(n)) };
                note('one of its places is past the end of the part here, and was left out');
              }
            }
          }
          break;
        }
        case 'compositePart':
          cannot('it only groups parts, and they’re here on their own');
          break;
        case 'importForeign':
          cannot('it’s an imported file, and what’s in it isn’t part of Onshape’s feature list. Export it from Onshape as STEP, open this Part Studio here and import the file into it');
          break;
        default:
          cannot(`${String(f.featureType ?? 'this kind')} features aren’t carried over yet`);
      }
      // What was said on the way is about a shape it doesn't make in Onshape either.
      if (dead) {
        notes.length = saidBefore;
        settledBy.delete(name);
        note('has an error in Onshape and makes nothing there, so it’s suppressed here');
      }
      if (built || dead) done++;
      if (!built || dead) failed.add(f.featureId);
    } catch (e) {
      failed.add(f.featureId);
      missing.set(f.featureId, name);
      // What makes nothing there either isn't missing here. A sketch that fails there is still drawn, unless what it's on is gone.
      const nothing = dead || (wrong(f) && f.featureType === 'newSketch' && !f.suppressed && !(param(f, 'sketchPlane')?.queries ?? []).some((q: Json) => q.deterministicIds?.length));
      if (e instanceof Cannot && nothing && !waiting.has(f.featureId)) {
        notes.length = saidBefore;
        settledBy.delete(name);
        note('has an error in Onshape and makes nothing there, so it was left out');
        done++;
      } else if (e instanceof Refused) note(`couldn’t be built here, so it’s suppressed${wrong(f) ? '. It has an error in Onshape too' : ''}`);
      else if (e instanceof Cannot) note(`was left out: ${e.message}${wrong(f) ? '. It has an error in Onshape too' : ''}`);
      else throw e;
    }
  }
  for (const [feature, n] of settledBy) notes.push({ feature, what: `${n === 1 ? 'one thing it’s' : `${n} things it’s`} made from ${n === 1 ? 'was' : 'were'} found by the finished shapes from Onshape`, of: null });
  // The ones assemblies ask for: those named in the features, and what's the first and only part of a step.
  const bodies: Record<string, string> = {}, live = await model.bodies();
  const letters = (n: number) => { let s = ''; do { s += DIGITS[n % 64]; n = Math.floor(n / 64); } while (n); return s; };
  for (const step of new Set([...steps.keys(), ...[...counted.keys()].filter((n) => n >= 0).map(letters)])) {
    const id = `${step.length === 1 ? 'J' : 'R'}${step}D`, only = await byStep(id);
    if (only?.sure) bodies[id] = only.body;
  }
  for (const [id, b] of names.bodyIds) if (names.certain.has(id) && live.includes(b)) bodies[id] = b; else if (bodies[id] !== b) delete bodies[id];
  // Two ids for one part mean that something here isn't as it is there.
  const all = Object.values(bodies);
  for (const [id, b] of Object.entries(bodies)) if (all.filter((x) => x === b).length > 1) delete bodies[id];
  // Which parts came out as they are in Onshape, where that can be told.
  let there: ReturnType<typeof readShapes> = null;
  try { if (shapes) there = readShapes(JSON.parse(shapes)); } catch { /* It isn't told, then. */ }
  const told: (Note & { of: Json; body?: string })[] = [];
  if (there?.length) {
    const lists = await Promise.all(['bodies_list', 'faces_list', 'edges_list'].map((n) => model.ask(n)));
    const found = compareShapes(there, shapesHere(lists[0], lists[1], lists[2]), bodies);
    const madeAt = (id: string) => { const step = idParts(id)?.step, op = step === undefined ? undefined : (steps.get(step) ?? counted.get(stepOf(id) ?? -1)?.feature); return op === undefined ? -1 : given.features.findIndex((f: Json) => (f.message ?? f).featureId === op); };
    const first = (ids: string[]) => { const at = Math.min(...ids.map(madeAt).filter((i) => i >= 0)), f = Number.isFinite(at) ? given.features[at] : null; return f ? titleOf(f.message ?? f, variables) : null; };
    told.push(...saidOf(found, first).map((x) => ({ ...x, of: null })));
    // A part that's the same says that its chamfers have the right side first, and that no edge had to give way.
    const right = new Set(found.parts.flatMap((p) => (p.same && p.here ? [p.here] : [])));
    for (const f of model.features.filter((x) => (x.type === 'chamfer' || x.type === 'fillet') && !x.suppressed)) {
      const on = (await model.faces()).filter((x) => madeBy(x.name) === f.id).map((x) => x.body);
      const at = on.length && on.every((b) => right.has(b)) ? notes.findIndex((n) => n.feature === f.name && (n.what === WHICH_SIDE || n.what === KEEPS_EDGE)) : -1;
      if (at >= 0) notes.splice(at, 1);
    }
  }
  const faults: Fault[] = [];
  for (const f of given.features as Json[]) {
    const what = [...new Set(notes.filter((n) => n.of === f).map((n) => n.what))];
    if (!what.length) continue;
    const here = model.features.find((x) => x.id === came.get(f.featureId)), kind = failed.has(f.featureId) ? 'error' as const : 'check' as const;
    faults.push({ kind, name: titleOf(f, variables), what, ...(here ? { id: here.id, ...(kind === 'error' && here.suppressed ? { off: true as const } : {}) } : { after: before.get(f.featureId) ?? 0, type: String(f.featureType ?? '') }) });
  }
  for (const t of told) if (t.body) faults.push({ kind: 'check', name: t.feature, what: [t.what], body: t.body });
  return { bodies, faults, waiting: waiting.size, text: JSON.stringify({ format: 'coreshape-document', version: 1, units: 'mm', next_id: next, parameters, features: model.features, ...(faults.length ? { app: { onshape: { faults } } } : {}) }), notes: [...told, ...notes].map(({ feature, what }) => ({ feature, what })), done, total: given.features.length, refusals: model.refusals };
}

const KEEPS_EDGE = 'couldn’t be made with the edges beside it giving way, as Onshape does it where it’s tight. Here they stay where they are, so check its shape';
const WHICH_SIDE = 'has two distances, and Onshape doesn’t say which side has the first. Check it, and swap the two sides if they’re the wrong way round';

/** A place in a sketch as a hole takes it. */
const by = (s: Drawn, ref: string) => (/^\d+$/.test(ref) && s.solved.entities.find((e: Json) => `${e.id}` === ref)?.radius ? `${ref}.center` : ref);
