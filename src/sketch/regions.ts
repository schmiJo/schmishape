import earcut from 'earcut';
import { engine } from '../engine/client';
import { segPoints, type V2 } from './geometry';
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
}

/**
 * Marks an area made with a face's edges among the picks, so it's one id everywhere in the app. The kernel has it apart.
 * The first is with the edges the face had when the sketch was made, and the second with those it has where it's picked,
 * after whatever was added to the part since.
 */
const IMPRINT = '!', HERE = '^';
type Imprint = true | 'here';
export const isImprint = (id: string) => id.endsWith(IMPRINT) || id.endsWith(HERE);
/** An area as a feature names it: by its id if it's in the feature's own sketch, and otherwise with its sketch. */
export const regionJson = (p: RegionPick, own?: number) =>
  isImprint(p.id) ? { sketch: p.sketch, region: p.id.slice(0, -1), imprint: (p.id.endsWith(HERE) ? 'here' : true) as Imprint } : p.sketch === own ? p.id : { sketch: p.sketch, region: p.id };
/** The id the app picks an area by, from how a feature names it. */
export const regionId = (r: { region: string; imprint?: boolean | 'here' }) => r.region + (r.imprint === 'here' ? HERE : r.imprint ? IMPRINT : '');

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

function readRegion(r: any): SketchRegion {
  const loops = [r.outer, ...r.holes].map(loopPoints);
  const points = loops.flat();
  const holes: number[] = [];
  let at = 0;
  for (const loop of loops.slice(0, -1)) {
    at += loop.length;
    holes.push(at);
  }
  return { id: r.id, depth: r.depth, area: r.area, loops, points, triangles: earcut(points.flat(), holes) };
}

/** A straight line of a solved sketch, which a revolve can turn around. */
export interface SketchLine { id: number; start: V2; end: V2; construction: boolean }

/** One region of one sketch, as a dialog picks it. */
export interface RegionPick { sketch: number; id: string }

interface Solved { regions: SketchRegion[]; lines: SketchLine[]; texts: V2[][] }
let known = new Map<string, Solved>();
let linesBySketch = new Map<number, SketchLine[]>();
let textsBySketch = new Map<number, V2[][]>();

/** A sketch's texts, as pieces of line round their letters, where its constraints put them. */
export const sketchTexts = (sketchId: number) => textsBySketch.get(sketchId) ?? [];

/** A sketch's straight lines, where its constraints put them. */
export const sketchLines = (sketchId: number) => linesBySketch.get(sketchId) ?? [];

/** All of that as it is now, to keep, and put back as it was kept. */
export const solvedNow = () => ({ lines: linesBySketch, texts: textsBySketch });
export function putSolved(s: ReturnType<typeof solvedNow>) {
  linesBySketch = s.lines;
  textsBySketch = s.texts;
}

/** Lines, including a part's straight edges brought into the sketch, which a revolve can turn around too. */
const readLines = (sketch: any): SketchLine[] =>
  (sketch?.entities ?? [])
    .map((e: any) => (e.type === 'projected' ? { ...e.geometry, id: e.id, construction: e.construction !== false } : e))
    .filter((e: any) => e.type === 'line' && Array.isArray(e.start) && Array.isArray(e.end))
    .map((e: any) => ({ id: e.id, start: e.start, end: e.end, construction: !!e.construction }));

/** The areas that need the edges of the face a sketch is on, but for the face itself, which is picked as a face. */
async function imprinted(sketch: any, context: unknown, mark = IMPRINT): Promise<SketchRegion[] | null> {
  const r = await engine.call('sketch_arrangement', { sketch, context, imprint: true });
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
const fromPart = new Map<string, unknown>();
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
async function onceFor<T>(long: string, find: () => Promise<T>, good: (got: T) => boolean): Promise<T> {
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
async function onItsFace(sketch: any, plane: unknown, position: number, at: number, changed: boolean, before: (at: number) => string): Promise<SketchRegion[]> {
  const key = (upto: number) => JSON.stringify([sketch, plane, position]) + before(upto);
  const then = (await onceFor(key(position), () => imprinted(sketch, { plane, position }), (x) => !!x)) ?? [];
  const now = changed ? await onceFor(`${key(at)}${HERE}${at}`, () => imprinted(sketch, { plane, position, edges_at: at }, HERE), (x) => !!x) : null;
  // The face may have gone by then, and then what it was is all there is to pick from.
  if (!now) return then;
  const bare = (r: SketchRegion) => r.id.slice(0, -1);
  const kept = then.filter((t) => now.some((n) => bare(n) === bare(t) && sameArea(n, t)));
  return [...kept, ...now.filter((n) => !kept.some((k) => bare(k) === bare(n))), ...then.filter((t) => !kept.includes(t)).map((t) => ({ ...t, before: true }))];
}

/**
 * Every drawn sketch's regions, at its solved position, to be picked by a feature at `at`. Only a sketch that changed goes
 * back to the kernel.
 */
export async function loadRegions(features: any[], env: Record<string, number>, at: number) {
  const next = new Map<string, Solved>();
  const out = new Map<number, SketchRegion[]>();
  const lines = new Map<number, SketchLine[]>();
  const texts = new Map<number, V2[][]>();
  const before = stepsBefore(features, env);
  for (const [position, f] of features.entries()) {
    if (f.type !== 'constrained_sketch' || (f.name ?? '').startsWith('~')) continue;
    // Geometry projected from a part depends on the parts before the sketch, so for those sketches the parts count too.
    const linked = (f.sketch?.entities ?? []).some((e: any) => e.type === 'projected');
    const where = linked ? { context: { plane: f.plane, position } } : {};
    // So do the areas a sketch on a face makes together with that face's edges.
    const onFace = !!f.plane?.on_face;
    const key = JSON.stringify([f.sketch, env]);
    let got = linked || onFace ? undefined : known.get(key);
    if (!got) {
      const solve = () => engine.call('sketch_solve', { sketch: f.sketch, parameters: env, ...where });
      const solved = linked ? await onceFor(`${key}${JSON.stringify(f.plane)}${before(position)}`, solve, (x) => x.ok) : await solve();
      const sketch = solved.ok ? JSON.parse(solved.text).sketch : f.sketch;
      const r = await engine.call('sketch_arrangement', { sketch, ...where });
      const raw: any[] = r.ok ? JSON.parse(r.text).regions : [];
      const cells: any[] = onFace ? await onItsFace(sketch, f.plane, position, at, changesSince(features, position, at), before) : [];
      got = { regions: [...raw.map(readRegion), ...cells], lines: readLines(sketch), texts: [...textOutlinesOf(sketch, raw).values()].flat() };
    }
    next.set(key, got);
    out.set(f.id, got.regions);
    lines.set(f.id, got.lines);
    texts.set(f.id, got.texts);
  }
  linesBySketch = lines;
  textsBySketch = texts;
  known = next;
  return out;
}

/** Whether anything between a sketch and a place after it can have changed the face the sketch is on. */
export const changesSince = (features: any[], position: number, at: number) =>
  features.slice(position + 1, at).some((f) => f.type !== 'constrained_sketch' && f.type !== 'sketch' && f.type !== 'plane' && !f.suppressed);

/** What a sketch makes when nothing is picked, which is what the kernel builds from it: a loop in a loop is a hole. */
export const wholeSketch = (regions: SketchRegion[] | undefined) => (regions ?? []).filter((r) => !r.imprint && r.depth % 2 === 0).map((r) => r.id);

/** Whether a sketch's own curves close anything, without the edges of the face it's on. */
export const closesItself = (regions: SketchRegion[] | undefined) => !!regions?.some((r) => !r.imprint);

const inside = (loop: V2[], [x, y]: V2) => {
  let odd = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [ax, ay] = loop[i], [bx, by] = loop[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
  }
  return odd;
};
/** Whether a region holds another, by the middle of the largest triangle of that one, which no outline runs through. */
function holds(big: SketchRegion, small: SketchRegion) {
  let most = 0, mid: V2 | null = null;
  for (let i = 0; i < small.triangles.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => small.points[small.triangles[i + k]]);
    const size = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    if (size > most) [most, mid] = [size, [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]];
  }
  return !!mid && inside(big.loops[0], mid) && !big.loops.slice(1).some((l) => inside(l, mid!));
}
/**
 * The areas of a sketch to show and click. Where a part's edge runs through one, its pieces can be clicked, as in Onshape,
 * unless all of it is picked already, as it is when a sketch is taken whole.
 */
export function clickable(regions: SketchRegion[], picked: string[]) {
  const pieces = regions.filter((r) => r.imprint && !r.before);
  // One from before the face changed is only shown to whoever has it already, and then in place of what's there now.
  const old = regions.filter((r) => r.before && picked.includes(r.id));
  if (!pieces.length && !old.length) return regions.filter((r) => !r.before);
  const kept = [...regions.filter((r) => !r.imprint && picked.includes(r.id)), ...old];
  const cut = regions.filter((r) => !r.imprint && !kept.includes(r) && pieces.some((p) => holds(r, p)));
  return regions.filter((r) => (!r.before || old.includes(r)) && !cut.includes(r) && (!r.imprint || picked.includes(r.id) || !kept.some((k) => holds(k, r))));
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
