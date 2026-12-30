import type { Names } from './names';
import type { Json, SketchResult } from './sketch';

/** A sketch and its curves as they were solved. */
export interface Curves { id: number; sketch: SketchResult; solved: Json }

/** An area of a sketch as the kernel gives it: its name, how many others it's within, and the curves around it. */
export interface Area { id: string; depth: number; outer: Json[]; holes: Json[][]; imprint?: boolean; face_only?: boolean; off_face?: boolean; area?: number }
/** One stretch of what's round a picked area: a curve of the sketch or an edge of the part, which way it's walked, and what it ends at. */
export interface Around { curve?: number; /** The other sketch in the same plane that the curve is in. */ of?: Curves; edge?: string[]; way: number; ends: { with: One[]; order: number | null }[] }

type One = { curve?: number; of?: Curves; edge?: string[] };
const pair = (select: Json) => (Array.isArray(select?.between) ? [...select.between].sort().join('|') : JSON.stringify(select));

/** What Onshape says is round a picked area. Nothing if it isn't told by that. */
export async function edgesAround(says: Json, own: Curves, names: Names): Promise<Around[]> {
  const list: Json[] = (says?.disambiguationData ?? []).filter((d: Json) => d.disambiguationType === 'TOPOLOGY').flatMap((d: Json) => d.entities ?? []);
  const curveOf = async (given: Json): Promise<One> => {
    let q = given;
    // Where sketches lie in one plane, the curves of one cut the areas of the other too.
    while (q?.queryType === 'IMPRINT') q = [q.derivedFrom].flat()[0];
    if (!q) return {};
    if (q.queryType !== 'SKETCH_ENTITY') {
      const { all } = await names.edges(q);
      // Of a fillet's edges, only the one in the sketch's plane is round anything there.
      return { edge: (all.length || q.queryType !== 'BLEND_EDGE' ? all : await names.blended(q)).map((e) => pair(e.select)) };
    }
    const s = names.maker(q) as (Curves & { sketch?: SketchResult }) | undefined, n = s?.sketch?.ids.get(q.sketchEntityId);
    return n ? { curve: n, ...(s!.id === own.id ? {} : { of: s as Curves }) } : {};
  };
  return Promise.all(list.map(async (x) => {
    const [piece, way] = Array.isArray(x) ? x : [x, 1];
    const what = [piece?.queryType === 'IMPRINT' ? piece.derivedFrom : piece].flat()[0];
    const nested: Json[] = (piece?.disambiguationData ?? []).filter((d: Json) => d.disambiguationType === 'TOPOLOGY').flatMap((d: Json) => d.entities ?? []);
    const it = await curveOf(what), ends: Around['ends'] = [];
    for (const v of nested) {
      const at = Array.isArray(v) ? v[0] : v;
      if (at?.queryType !== 'INTERSECT') continue;
      const both = await Promise.all([at.derivedFrom ?? []].flat().map(curveOf));
      ends.push({ with: both, order: (at.disambiguationData ?? []).find((d: Json) => d.disambiguationType === 'ORDER')?.order ?? null });
    }
    return { ...it, way: Number(way), ends };
  }));
}

/** How many of the wanted curves some loops have, and how much of their outline those are. */
function scoring(own: Curves, around: Around[], known: Around[]): (loops: Json[][], ways: boolean) => [number, number] {
  /** Whether it's walked as Onshape has it drawn, where that can be told. */
  const wayOf = (s: Json, of: Curves): boolean | null => {
    if (s.type !== 'line') return (s.type === 'spline' ? s.t1 > s.t0 : s.a1 > s.a0) !== of.sketch.turned.has(s.entity);
    const e = of.solved.entities.find((x: Json) => x.id === s.entity), l = e?.type === 'projected' ? e.geometry : e;
    return l?.type === 'line' ? (s.b[0] - s.a[0]) * (l.end[0] - l.start[0]) + (s.b[1] - s.a[1]) * (l.end[1] - l.start[1]) > 0 : null;
  };
  // An edge that's cut in pieces may come under several names, so each of the wanted is looked for among those round the area.
  const is = (s: Json, x: Around, ways: boolean) => like(s, x) && (!ways || !x.curve || (wayOf(s, x.of ?? own) ?? x.way > 0) === x.way > 0);
  return (loops: Json[][], ways: boolean): [number, number] => {
    const all = loops.flat();
    const met = known.filter((x) => all.some((s) => is(s, x, ways))).length, used = all.filter((s) => known.some((x) => is(s, x, ways))).length;
    return [met / around.length, used / (all.length || 1)];
  };
}

/** As many areas next to each other as Onshape says there are, that have these curves round them together. That's what's left
 * of a picked area once something drawn later has cut it up. */
export function areasTogether(areas: Area[], own: Curves, around: Around[], count: number): Area[] | null {
  const known = around.filter((x) => x.curve || x.edge?.length);
  if (count < 2 || count > 6 || !known.length || known.length < around.length) return null;
  const score = scoring(own, around, known);
  const middle = (s: Json) => {
    const t = (s.a0 + s.a1) / 2, [p, q] = [s.a, s.b];
    const at = s.type === 'line' ? [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2] : s.center ? [s.center[0] + s.radius * Math.cos(t), s.center[1] + s.radius * Math.sin(t)] : [];
    return at.length ? at.map((v) => Math.round(v * 1e4)).join() : JSON.stringify(s);
  };
  const edges = areas.map((a) => [a.outer, ...a.holes].flat().map((s) => ({ s, at: middle(s) })));
  /** What's round them all, without what's between two of them. */
  const outline = (set: number[]) => {
    const all = set.flatMap((i) => edges[i]), times = new Map<string, number>();
    for (const e of all) times.set(e.at, (times.get(e.at) ?? 0) + 1);
    return all.filter((e) => times.get(e.at) === 1).map((e) => e.s);
  };
  const next = areas.map((_, i) => areas.flatMap((_, j) => (i !== j && edges[i].some((e) => edges[j].some((x) => x.at === e.at)) ? [j] : [])));
  let sets = areas.map((_, i) => [i]);
  for (let n = 1; n < count; n++) {
    const more = new Map<string, number[]>();
    for (const set of sets) for (const j of new Set(set.flatMap((i) => next[i]))) if (!set.includes(j)) { const one = [...set, j].sort((a, b) => a - b); more.set(one.join(), one); }
    sets = [...more.values()];
    if (sets.length > 5000) return null;
  }
  const full = sets.filter((set) => score([outline(set)], true).every((x) => x > 0.999));
  return full.length === 1 ? full[0].map((i) => areas[i]) : null;
}

/** The area with these curves around it. Onshape gives each with 1 if it's walked as drawn, counter-clockwise round the area, or -1. */
export function areaAround(areas: Area[], own: Curves, around: Around[], loose = false): { area: Area; sure: boolean } | null {
  const known = around.filter((x) => x.curve || x.edge?.length);
  if (!known.length) return null;
  const score = scoring(own, around, known);
  // The side of a curve an area is on tells more than how many of its curves are found, so that's let go of last.
  for (const [ways, least] of [[true, 0.999], [true, 0.5], [false, 0.5]] as [boolean, number][]) {
    // Onshape gives no more curves than it takes to tell an area from the others, so it has all of these, and maybe more.
    const marks = areas.map((a) => score([a.outer, ...a.holes], ways)[0]);
    const best = Math.max(0, ...marks);
    if (best < (loose ? 1e-9 : least)) continue;
    let fits = areas.filter((_, i) => marks[i] > best - 1e-9);
    const most = (of: (a: Area) => number) => {
      const m = fits.map(of), top = Math.max(...m);
      if (fits.length > 1) fits = fits.filter((_, i) => m[i] > top - 1e-9);
    };
    // The same curves may go round several, told apart by what each stretch runs between.
    most((a) => endsMet(a, areas, known));
    const told = fits.length === 1;
    most((a) => Math.max(score([a.outer], ways)[1], score([a.outer, ...a.holes], ways)[1]));
    if (fits.length === 1) return { area: fits[0], sure: best > 0.999 && ways && (told || score([fits[0].outer, ...fits[0].holes], ways)[1] > 0.999 || score([fits[0].outer], ways)[1] > 0.999) };
    if (best > 0.999) return null;
  }
  return null;
}

const start = (s: Json): [number, number] => (s.type === 'line' ? s.a : s.type === 'arc' ? [s.center[0] + s.radius * Math.cos(s.a0), s.center[1] + s.radius * Math.sin(s.a0)] : s.start ?? s.a ?? [NaN, NaN]);
const like = (s: Json, x: One) => (x?.curve ? s.entity === x.curve && (s.sketch ?? null) === (x.of?.id ?? null) : !!s.edge && !!x?.edge?.includes(pair(s.edge)));

/** How many of the corners Onshape tells of an area it has. Where two curves cross more than once, they're counted along the first. */
function endsMet(area: Area, areas: Area[], around: Around[]): number {
  const corners = (a: Area) => [a.outer, ...a.holes].flatMap((l) => l.map((s, i) => ({ one: l[(i + l.length - 1) % l.length], two: s, at: start(s) })));
  const meets = (c: { one: Json; two: Json }, w: One[]) => (like(c.one, w[0]) && like(c.two, w[1])) || (like(c.one, w[1]) && like(c.two, w[0]));
  const all = areas.flatMap(corners);
  let met = 0;
  for (const x of around) {
    for (const e of x.ends) {
      const places: { at: [number, number]; along: number }[] = [];
      for (const c of all) {
        if (!meets(c, e.with) || places.some((p) => Math.hypot(p.at[0] - c.at[0], p.at[1] - c.at[1]) < 1e-6)) continue;
        const s = like(c.one, e.with[0]) ? c.one : c.two;
        const along = s.type === 'line' ? c.at[0] * dirOf(s)[0] + c.at[1] * dirOf(s)[1] : s.center ? (Math.atan2(c.at[1] - s.center[1], c.at[0] - s.center[0]) + 2 * Math.PI) % (2 * Math.PI) : 0;
        places.push({ at: c.at, along });
      }
      places.sort((a, b) => a.along - b.along);
      // Where a curve ends on this area's outline from outside, it isn't round the area itself, but its end is a corner of it.
      const mine = corners(area), wanted = e.order === null ? places : places.slice(e.order, e.order + 1);
      if (wanted.some((p) => mine.some((c) => Math.hypot(p.at[0] - c.at[0], p.at[1] - c.at[1]) < 1e-6))) met++;
    }
  }
  return met;
}
const dirOf = (s: Json): [number, number] => {
  const d: [number, number] = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
  return d[0] < -1e-12 || (Math.abs(d[0]) <= 1e-12 && d[1] < 0) ? [-d[0], -d[1]] : d;
};
