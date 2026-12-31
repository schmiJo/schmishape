import type { Json } from './sketch';
import { crossed, dot, minus, plus, size, times, type V3 } from './model';

/**
 * Whether the parts that came over are the ones there are in Onshape: the finished shapes it gives (`bodydetails`), next
 * to the engine's lists of what's here. Every face is looked for on its own: one is found where a face here lies on the
 * same surface, faces the same way, has the same edges and is as large. A part is the same only if all of its faces are
 * found and there are none besides.
 *
 * Onshape and the engine cut the same shape up differently, as a hole can be one round face or two halves. So faces that
 * go on into each other on one surface count as one, and an edge is found where edges here cover it, however many.
 */

/** Within how much a place is the same, in mm. An area may differ by as much all along its edges. */
export const TOLERANCE = 0.001;
/** Curves and surfaces with no short formula are worked out by each program for itself, to about this share of their length. */
const LOOSE = 0.002;

type Range = [number, number];
/** An edge, in mm. `on` is the line or circle it lies on. */
export interface Line { id: string; ends: V3[]; middle: V3; length: number; on: { kind: 'line'; through: V3; along: V3 } | { kind: 'circle'; center: V3; axis: V3; radius: number } | null; faces: Area[] }
export interface Area {
  id: string; kind: 'plane' | 'cylinder' | 'cone' | 'torus' | 'sphere' | 'other';
  /** A flat one's way out, or the axis of a round one. */
  way?: V3; through?: V3; radius?: number; other?: number;
  /** Whether a round one bulges out of the part, or is the inside of a hole. */
  outside?: boolean;
  area: number; edges: Line[];
}
export interface Shape { id: string; name: string; faces: Area[]; edges: Line[]; /** Onshape's only: what's here has no ids for them. */ corners: { id: string; at: V3 }[]; box: [V3, V3] | null; area: number }

export interface Odd { id: string; what: string; /** Somewhere on it. */ at: V3 | null; area?: number }
export interface Compared {
  /** Onshape's id and name of the part. */
  id: string; name: string;
  /** The part here, and what told: Onshape's id, or that it's in the same place. */
  here: string | null; by: 'id' | 'place' | null;
  same: boolean;
  faces: { found: number; of: number; missing: Odd[]; extra: Odd[] };
  edges: { found: number; of: number; missing: Odd[]; extra: Odd[] };
  /** How far the sides of the box around it are off, in mm, and how much more area it has here, in mm². */
  box: number | null; area: number | null;
}
export interface Comparison { tolerance: number; parts: Compared[]; /** Parts here that none in Onshape is. */ extra: string[] }

const mm = (v: Json): V3 => [v.x * 1000, v.y * 1000, v.z * 1000];
const bare = (v: Json): V3 => [v.x, v.y, v.z];
const unit = (a: V3) => times(a, 1 / (size(a) || 1));
const onOne = (p: V3, through: V3, along: V3) => size(crossed(minus(p, through), along));

/** The circle through three points, or null if they're in line. */
function circleBy(a: V3, b: V3, c: V3): Line['on'] {
  const p = minus(b, a), q = minus(c, a), n = crossed(p, q), d = 2 * dot(n, n);
  if (d < 1e-18) return null;
  const to = times(plus(times(crossed(n, p), dot(q, q)), times(crossed(q, n), dot(p, p))), 1 / d);
  return { kind: 'circle', center: plus(a, to), axis: unit(n), radius: size(to) };
}
const boxOf = (points: V3[]): [V3, V3] | null => (points.length ? [0, 1].map((hi) => [0, 1, 2].map((i) => points.reduce((m, p) => (hi ? Math.max(m, p[i]) : Math.min(m, p[i])), hi ? -Infinity : Infinity))) as [V3, V3] : null);

/** The finished shapes as Onshape gives them, in mm. Null if it isn't such an answer. */
export function readShapes(answer: Json): Shape[] | null {
  if (!Array.isArray(answer?.bodies)) return null;
  return answer.bodies.filter((b: Json) => b.type === 'SOLID').map((b: Json): Shape => {
    const edges = (b.edges ?? []).map((e: Json): Line => {
      const g = e.geometry, [start, end, middle, quarter] = [g.startPoint, g.endPoint, g.midPoint, g.quarterPoint].map(mm), kind = e.curve?.type;
      const on: Line['on'] = kind === 'LINE' ? { kind: 'line', through: start, along: unit(minus(end, start)) } : kind === 'CIRCLE' ? circleBy(start, quarter, middle) : null;
      return { id: e.id, ends: [start, end], middle, length: g.length * 1000, on, faces: [] };
    });
    const byId = new Map<string, Line>(edges.map((e: Line) => [e.id, e]));
    const faces = (b.faces ?? []).map((f: Json): Area => {
      const s = f.surface ?? {}, kind = ({ PLANE: 'plane', CYLINDER: 'cylinder', CONE: 'cone', TORUS: 'torus', SPHERE: 'sphere' } as Record<string, Area['kind']>)[s.type] ?? 'other', out = f.orientation !== false;
      const face: Area = {
        id: f.id, kind, area: f.area * 1e6, edges: [], outside: out,
        ...(s.origin ? { through: mm(s.origin) } : {}),
        ...(kind === 'plane' ? { way: times(unit(bare(s.normal)), out ? 1 : -1) } : s.axis ? { way: unit(bare(s.axis)) } : {}),
        ...(kind === 'torus' ? { radius: s.majorRadius * 1000, other: s.minorRadius * 1000 } : kind === 'cone' ? { radius: (s.radius ?? 0) * 1000, other: s.halfAngle } : s.radius ? { radius: s.radius * 1000 } : {}),
      };
      for (const c of (f.loops ?? []).flatMap((l: Json) => l.coedges ?? [])) {
        const e = byId.get(c.edgeId);
        if (e && !face.edges.includes(e)) { face.edges.push(e); e.faces.push(face); }
      }
      return face;
    });
    const corners = (b.faces ?? []).flatMap((f: Json) => (f.box ? [mm(f.box.minCorner), mm(f.box.maxCorner)] : []));
    return { id: b.id, name: b.properties?.name ?? '', faces, edges, corners: (b.vertices ?? []).map((v: Json) => ({ id: v.id, at: mm(v.point) })), box: boxOf(corners), area: faces.reduce((n: number, f: Area) => n + f.area, 0) };
  });
}

/** A face as the engine lists it. */
export function faceHere(f: Json): Area {
  const kind = (['plane', 'cylinder', 'cone', 'torus', 'sphere'].includes(f.surface) ? f.surface : 'other') as Area['kind'], a = f.axis, off = a && f.normal ? minus(f.center, a.point) : null;
  const away = off && (kind === 'torus' ? null : minus(off, times(a.direction, dot(off, a.direction))));
  return { id: f.key, kind, area: f.area, edges: [], through: a?.point ?? f.center, way: kind === 'plane' ? f.normal : a?.direction, radius: f.major ?? f.radius, other: kind === 'cone' ? (f.half_angle * Math.PI) / 180 : f.minor, ...(away ? { outside: dot(away, f.normal) > 0 } : { outside: undefined }) };
}
/** An edge as the engine lists it. A whole circle doesn't say which way it faces, and `facing` may. */
export function lineHere(e: Json, facing: () => V3 | undefined = () => undefined): Line {
  const middle = e.midpoint as V3, ends = [e.start ?? middle, e.end ?? middle] as V3[];
  let on: Line['on'] = null;
  if (e.curve === 'line') on = { kind: 'line', through: ends[0], along: unit(minus(ends[1], ends[0])) };
  else if (e.curve === 'circle' && e.center) {
    const n = crossed(minus(ends[0], e.center), minus(middle, e.center)), axis = e.axis ?? (size(n) > 1e-9 ? n : facing());
    if (axis) on = { kind: 'circle', center: e.center, axis: unit(axis), radius: e.radius };
  }
  return { id: e.name, ends, middle, length: e.length, on, faces: [] };
}
/** The parts here, from the engine's `bodies_list`, `faces_list` and `edges_list`. */
export function shapesHere(bodies: Json[], faceList: Json[], edgeList: Json[]): Shape[] {
  const only = bodies.length === 1 ? bodies[0].body : '';
  return bodies.map((b): Shape => {
    const faces = faceList.filter((f) => (f.body ?? only) === b.body).map(faceHere);
    // A name that isn't of just one face is of the one the edge lies in.
    const names = new Map(faceList.filter((f) => (f.body ?? only) === b.body).map((f, i) => [f, faces[i]] as const));
    const find = (k: string, at: V3, not: Area[] = []) => {
      const all = [...names], own = all.filter(([f]) => f.key === k), called = (own.length ? own : all.filter(([f]) => f.name === k)).map(([, a]) => a).filter((a) => !not.includes(a));
      if (called.length < 2) return called[0] ?? null;
      const on = called.filter((a) => liesOn(a, at)), far = (a: Area) => size(minus(all.find(([, x]) => x === a)![0].center, at));
      return (on.length ? on : called).reduce((x, a) => (far(a) < far(x) ? a : x));
    };
    const edges = edgeList.filter((e) => (e.body ?? only) === b.body).map((e): Line => {
      const line = lineHere(e, () => (Array.isArray(e.select?.between) ? e.select.between : []).map((k: string) => find(k, e.midpoint)).find((f: Area | null) => f?.way)?.way);
      for (const k of Array.isArray(e.select?.between) ? e.select.between : []) {
        const f = find(k, line.middle, line.faces);
        if (f && !line.faces.includes(f)) { line.faces.push(f); f.edges.push(line); }
      }
      return line;
    });
    return { id: b.body, name: '', faces, edges, corners: [], box: b.box_min ? [b.box_min, b.box_max] : null, area: b.area ?? faces.reduce((n, f) => n + f.area, 0) };
  });
}

/** Whether a place is on a face's surface, which for one with no formula isn't known. */
function liesOn(a: Area, p: V3, d = TOLERANCE): boolean {
  if (!a.through) return false;
  if (a.kind === 'sphere') return Math.abs(size(minus(p, a.through)) - a.radius!) < d;
  if (!a.way) return false;
  const up = dot(minus(p, a.through), a.way);
  if (a.kind === 'plane') return Math.abs(up) < d;
  if (a.kind === 'other') return false;
  const out = onOne(p, a.through, a.way);
  if (a.kind === 'cylinder') return Math.abs(out - a.radius!) < d;
  if (a.kind === 'torus') return Math.abs(Math.hypot(out - a.radius!, up) - a.other!) < d;
  // Which way along its axis a cone gets wider isn't told the same way by both.
  return [1, -1].some((s) => Math.abs(out - Math.abs(a.radius! + s * up * Math.tan(a.other!))) * Math.cos(a.other!) < d);
}
/** Whether a place is on the curve where an edge's two faces meet. Where that's half along it each program says in its own way. */
const between = (e: Line, p: V3, d: number) => e.faces.length > 1 && e.faces.every((f) => liesOn(f, p, d));

/** Whether two faces lie on one surface and face the same way. One with no formula can be anything here that has its edges and its size. */
export function sameSurface(a: Area, b: Area, d = TOLERANCE): boolean {
  if (a.kind === 'other' || b.kind === 'other') return true;
  if (a.kind !== b.kind) return false;
  if (a.outside !== undefined && b.outside !== undefined && a.kind !== 'plane' && a.outside !== b.outside) return false;
  if (a.kind === 'sphere') return size(minus(a.through!, b.through!)) < d && Math.abs(a.radius! - b.radius!) < d;
  if (!a.way || !b.way || !a.through || !b.through) return false;
  const turn = dot(a.way, b.way);
  // An angle counts by what it makes over a few cm.
  if ((a.kind === 'plane' ? turn : Math.abs(turn)) < 1 - 1e-9) return false;
  if (a.kind === 'plane') return Math.abs(dot(minus(b.through, a.through), a.way)) < d;
  if (onOne(b.through, a.through, a.way) > d) return false;
  if (a.kind === 'cone') return Math.abs(a.other! - b.other!) < 1e-4;
  if (a.kind === 'torus') return size(minus(a.through, b.through)) < d && Math.abs(a.radius! - b.radius!) < d && Math.abs(a.other! - b.other!) < d;
  return Math.abs(a.radius! - b.radius!) < d;
}

function sameCurve(a: Line, b: Line, d: number): boolean {
  if (!a.on || !b.on) return false;
  if (a.on.kind === 'line') return b.on.kind === 'line' && b.ends.every((p) => onOne(p, (a.on as { through: V3 }).through, (a.on as { along: V3 }).along) < d);
  return b.on.kind === 'circle' && size(minus(a.on.center, b.on.center)) < d && Math.abs(a.on.radius - b.on.radius) < d && (size(crossed(a.on.axis, b.on.axis)) * a.on.radius < d);
}
/** Which stretch of the line or circle of `a` an edge covers, in mm along it. */
function stretch(a: Line, e: Line): Range {
  const on = a.on!;
  let at: number;
  if (on.kind === 'line') at = dot(minus(e.middle, on.through), on.along);
  else {
    const x = unit(minus(a.middle, on.center)), y = crossed(on.axis, x), p = minus(e.middle, on.center);
    at = Math.atan2(dot(p, y), dot(p, x)) * on.radius;
  }
  return [at - e.length / 2, at + e.length / 2];
}
/** What's left of an edge where none of these is. */
function uncovered(e: Line, by: Line[], d: number): number {
  let left: Range[] = [stretch(e, e)];
  const turn = e.on!.kind === 'circle' ? 2 * Math.PI * (e.on as { radius: number }).radius : 0;
  for (const b of by) {
    const [lo, hi] = stretch(e, b);
    for (const shift of turn ? [-turn, 0, turn] : [0]) left = left.flatMap(([x, y]): Range[] => (hi + shift <= x || lo + shift >= y ? [[x, y]] : ([[x, lo + shift], [hi + shift, y]] as Range[]).filter(([p, q]) => q - p > d)));
  }
  return left.reduce((n, [x, y]) => n + y - x, 0);
}
/** Whether two edges run along each other for some way. */
export const touching = (a: Line, b: Line, d = TOLERANCE) => (a.on && b.on ? sameCurve(a, b, d) && uncovered(a, [b], d) < a.length - d * 10 : covered(a, [b], d));
/** Whether an edge is there among others, whole or in pieces. */
export function covered(e: Line, among: Line[], d = TOLERANCE): boolean {
  if (e.on) {
    const along = among.filter((x) => sameCurve(e, x, d));
    if (along.length && uncovered(e, along, d * 2) === 0) return true;
    if (e.on.kind === 'line' || !along.length) { if (among.every((x) => x.on)) return false; }
  }
  const off = Math.max(d, e.length * LOOSE), meets = (p: V3, q: V3) => size(minus(p, q)) < Math.max(d, 0.002);
  // A closed edge that's no circle is one here and two halves there, or the other way round.
  const halves = (whole: Line, all: Line[]) => (!whole.on && meets(whole.ends[0], whole.ends[1]) ? all.filter((x) => !x.on && Math.abs(2 * x.length - whole.length) < 2 * off && [whole.ends[0], whole.middle].every((p) => x.ends.some((q) => meets(p, q)))) : []);
  if (halves(e, among).length === 2 || (!e.on && among.some((x) => !x.on && halves(x, [e]).length))) return true;
  return among.some((x) => (!e.on || !x.on) && Math.abs(x.length - e.length) < off && ((meets(x.ends[0], e.ends[0]) && meets(x.ends[1], e.ends[1])) || (meets(x.ends[0], e.ends[1]) && meets(x.ends[1], e.ends[0]))) && (size(minus(x.middle, e.middle)) < Math.max(d, e.length * 0.02) || (between(e, x.middle, d) && between(x, e.middle, d))));
}

/** Faces that go on into each other, as one: the outline is what doesn't lie between two of them. */
interface Whole { faces: Area[]; first: Area; area: number; outline: Line[] }
function wholes(s: Shape, d: number, surfaces = false): Whole[] {
  const group = new Map<Area, Area>(s.faces.map((f) => [f, f]));
  const top = (f: Area): Area => { let x = f; while (group.get(x) !== x) x = group.get(x)!; return x; };
  for (const e of s.edges) if (e.faces.length === 2 && e.faces.every((f) => f.kind !== 'other') && sameSurface(e.faces[0], e.faces[1], d)) group.set(top(e.faces[0]), top(e.faces[1]));
  // The engine's pieces of one round face have one name, and an edge can't say which of them it's on.
  const plain = s.faces.filter((f) => f.kind !== 'other');
  plain.forEach((f, i) => { for (const g of plain.slice(i + 1)) if (top(f) !== top(g) && (surfaces || f.id === g.id) && sameSurface(f, g, d)) group.set(top(g), top(f)); });
  const all = new Map<Area, Area[]>();
  for (const f of s.faces) all.set(top(f), [...(all.get(top(f)) ?? []), f]);
  return [...all.values()].map((faces) => ({ faces, first: faces[0], area: faces.reduce((n, f) => n + f.area, 0), outline: [...new Set(faces.flatMap((f) => f.edges))].filter((e) => e.faces.some((f) => !faces.includes(f))) }));
}
const sameFace = (a: Whole, b: Whole, d: number) => {
  if (!sameSurface(a.first, b.first, d)) return false;
  const round = a.outline.reduce((n, e) => n + e.length, 0), loose = a.first.kind === 'other' || b.first.kind === 'other' || a.outline.some((e) => !e.on) || b.outline.some((e) => !e.on);
  return Math.abs(a.area - b.area) <= d * round + 1e-4 + (loose ? LOOSE * a.area : 0) && a.outline.every((e) => covered(e, b.outline, d)) && b.outline.every((e) => covered(e, a.outline, d));
};
/** The same, where it can't be told which of several faces with one name its edges are of: all of its edges are there, and just its size. */
const likeFace = (a: Whole, b: Whole, edges: Line[], d: number) => a.first.kind !== 'other' && sameSurface(a.first, b.first, d) && Math.abs(a.area - b.area) <= d * Math.min(1, a.outline.reduce((n, e) => n + e.length, 0) / 100) && a.outline.every((e) => covered(e, edges, d));
const words = (f: Area) => (f.kind === 'other' ? 'a curved face' : f.kind === 'plane' ? 'a flat face' : f.kind === 'cylinder' ? `a round face, radius ${+f.radius!.toFixed(3)}` : f.kind === 'cone' ? 'a cone' : f.kind === 'torus' ? 'a rounded ring' : 'a ball');
const middleOf = (w: Whole): V3 | null => { const b = boxOf(w.outline.flatMap((e) => [...e.ends, e.middle])); return b ? times(plus(b[0], b[1]), 0.5) : w.first.through ?? null; };

function compareTwo(there: Shape, here: Shape | null, by: Compared['by'], d: number): Compared {
  // All that lies on one surface at once first, as it may be cut up in other ways. What isn't the same then goes face by face.
  const found = new Set<Area>(), used = new Set<Area>();
  const match = (a: Whole[], b: Whole[], is: (w: Whole, x: Whole) => boolean = (w, x) => sameFace(w, x, d)) => {
    const left = new Set(b.filter((w) => !w.faces.some((f) => used.has(f))));
    for (const w of a) {
      if (w.faces.some((f) => found.has(f))) continue;
      const same = [...left].find((x) => is(w, x));
      if (!same) continue;
      left.delete(same);
      w.faces.forEach((f) => found.add(f));
      same.faces.forEach((f) => used.add(f));
    }
  };
  const a = wholes(there, d), b = here ? wholes(here, d) : [];
  if (here) match(wholes(there, d, true), wholes(here, d, true));
  match(a, b);
  if (here) match(a, b, (w, x) => likeFace(w, x, here.edges, d));
  const missing = a.filter((w) => !found.has(w.faces[0])), left = b.filter((w) => !used.has(w.faces[0]));
  const outer = (w: Whole[]) => [...new Set(w.flatMap((x) => x.outline))], [ea, eb] = [outer(a), outer(b)];
  const lost = ea.filter((e) => !covered(e, eb, d)), more = eb.filter((e) => !covered(e, ea, d));
  const face = (w: Whole): Odd => ({ id: w.faces.map((f) => f.id).join(', '), what: words(w.first), at: middleOf(w), area: w.area }), edge = (e: Line): Odd => ({ id: e.id, what: e.on?.kind === 'circle' ? `a round edge, radius ${+e.on.radius.toFixed(3)}` : e.on ? 'a straight edge' : 'a curved edge', at: e.middle });
  return {
    id: there.id, name: there.name, here: here?.id ?? null, by: here ? by : null,
    same: !!here && a.length > 0 && !missing.length && !left.length,
    faces: { found: found.size, of: there.faces.length, missing: missing.map(face), extra: left.map(face) },
    edges: { found: ea.length - lost.length, of: ea.length, missing: lost.map(edge), extra: more.map(edge) },
    box: here?.box && there.box ? Math.max(...[0, 1].flatMap((i) => [0, 1, 2].map((k) => Math.abs(here.box![i][k] - there.box![i][k])))) : null,
    area: here ? here.area - there.area : null,
  };
}

/** `known` is the part here by Onshape's id, for those that are certain. The others go by where most of their edges are. */
export function compareShapes(there: Shape[], here: Shape[], known: Record<string, string> = {}, tolerance = TOLERANCE): Comparison {
  const pairs = new Map<Shape, { here: Shape; by: 'id' | 'place' }>(), left = new Set(here);
  const take = (t: Shape, h: Shape | undefined, by: 'id' | 'place') => { if (h && left.has(h) && !pairs.has(t)) { pairs.set(t, { here: h, by }); left.delete(h); } };
  for (const t of there) take(t, here.find((h) => h.id === known[t.id]), 'id');
  const apart = (a: Shape, b: Shape) => !!a.box && !!b.box && [0, 1, 2].some((k) => a.box![0][k] > b.box![1][k] + 1 || b.box![0][k] > a.box![1][k] + 1);
  const scores = there.filter((t) => !pairs.has(t)).flatMap((t) => [...left].filter((h) => !apart(t, h)).map((h) => {
    const n = t.edges.filter((e) => covered(e, h.edges, tolerance)).length;
    return { t, h, n: n / Math.max(1, t.edges.length) + n / Math.max(1, h.edges.length) };
  })).filter((x) => x.n > 0.05).sort((a, b) => b.n - a.n);
  for (const s of scores) take(s.t, s.h, 'place');
  return { tolerance, parts: there.map((t) => compareTwo(t, pairs.get(t)?.here ?? null, pairs.get(t)?.by ?? null, tolerance)), extra: [...left].map((h) => h.id) };
}

/**
 * What the comparison comes to, as plain sentences: how many parts are the same, then each part, those that differ first.
 * `from`: the feature that made some of these faces, the earliest of them.
 */
export function saidOf(c: Comparison, from: (ids: string[]) => string | null = () => null): { feature: string; what: string; body?: string }[] {
  const differ = c.parts.filter((p) => !p.same), same = c.parts.filter((p) => p.same), n = c.parts.length;
  if (!n) return [];
  const mm = (v: number) => (v < 0.1 ? v.toFixed(3) : v.toFixed(1)), parts = (k: number) => (k === 1 ? 'one part' : `${k} parts`);
  const all = !differ.length ? (n === 1 ? 'the part is the same as in Onshape' : `all ${n} parts are the same as in Onshape`) : `${same.length ? parts(same.length) : 'no part'} of ${n} ${same.length > 1 ? 'are' : 'is'} the same as in Onshape, and ${parts(differ.length)} ${differ.length > 1 ? 'differ' : 'differs'}`;
  const more = c.extra.length ? `. ${c.extra.length === 1 ? 'One part here isn’t' : `${c.extra.length} parts here aren’t`} in Onshape` : '';
  return [
    { feature: 'Compared with the finished shapes', what: all + more },
    ...differ.map((p) => {
      if (!p.here) return { feature: p.name, what: 'differs: this part is in Onshape and wasn’t found here' };
      const lost = p.faces.of - p.faces.found, extra = p.faces.extra.length, first = from(p.faces.missing.flatMap((o) => o.id.split(', ')));
      const what = lost ? `${lost} of its ${p.faces.of} faces ${lost === 1 ? 'isn’t' : 'aren’t'} as in Onshape` : extra ? `it has ${extra === 1 ? 'a face' : `${extra} faces`} here that Onshape doesn’t have` : 'its faces are there, and its edges aren’t all as in Onshape';
      return { feature: p.name, body: p.here, what: `differs: ${what}${p.box !== null && p.box > c.tolerance ? `, and it’s ${mm(p.box)} mm off in size` : ''}${first ? `. The earliest of those are from ${first}` : ''}` };
    }),
    ...same.map((p) => ({ feature: p.name, what: 'is the same as in Onshape' })),
  ];
}
