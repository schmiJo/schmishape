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
    if (q.queryType !== 'SKETCH_ENTITY') return { edge: (await names.edges(q)).all.map((e) => pair(e.select)) };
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

/** The area with these curves around it. Onshape gives each with 1 if it's walked as drawn, counter-clockwise round the area, or -1. */
export function areaAround(areas: Area[], own: Curves, around: Around[], loose = false): { area: Area; sure: boolean } | null {
  const known = around.filter((x) => x.curve || x.edge?.length);
  if (!known.length) return null;
  /** Whether it's walked as Onshape has it drawn, where that can be told. */
  const wayOf = (s: Json, of: Curves): boolean | null => {
    if (s.type !== 'line') return (s.type === 'spline' ? s.t1 > s.t0 : s.a1 > s.a0) !== of.sketch.turned.has(s.entity);
    const e = of.solved.entities.find((x: Json) => x.id === s.entity), l = e?.type === 'projected' ? e.geometry : e;
    return l?.type === 'line' ? (s.b[0] - s.a[0]) * (l.end[0] - l.start[0]) + (s.b[1] - s.a[1]) * (l.end[1] - l.start[1]) > 0 : null;
  };
  // An edge that's cut in pieces may come under several names, so each of the wanted is looked for among those round the area.
  const is = (s: Json, x: Around, ways: boolean) => like(s, x) && (!ways || !x.curve || (wayOf(s, x.of ?? own) ?? x.way > 0) === x.way > 0);
  /** How many of the wanted it has, and how much of its outline they are. */
  const score = (loops: Json[][], ways: boolean): [number, number] => {
    const all = loops.flat();
    const met = known.filter((x) => all.some((s) => is(s, x, ways))).length, used = all.filter((s) => known.some((x) => is(s, x, ways))).length;
    return [met / around.length, used / (all.length || 1)];
  };
  for (const ways of [true, false]) {
    // Onshape gives no more curves than it takes to tell an area from the others, so it has all of these, and maybe more.
    const marks = areas.map((a) => score([a.outer, ...a.holes], ways)[0]);
    const best = Math.max(0, ...marks);
    if (best < (loose ? 1e-9 : ways ? 0.999 : 0.5)) continue;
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
      const mine = corners(area).filter((c) => meets(c, e.with));
      if (!mine.length) continue;
      if (e.order === null) { met++; continue; }
      const places: { at: [number, number]; along: number }[] = [];
      for (const c of all) {
        if (!meets(c, e.with) || places.some((p) => Math.hypot(p.at[0] - c.at[0], p.at[1] - c.at[1]) < 1e-6)) continue;
        const s = like(c.one, e.with[0]) ? c.one : c.two;
        const along = s.type === 'line' ? c.at[0] * dirOf(s)[0] + c.at[1] * dirOf(s)[1] : s.center ? (Math.atan2(c.at[1] - s.center[1], c.at[0] - s.center[0]) + 2 * Math.PI) % (2 * Math.PI) : 0;
        places.push({ at: c.at, along });
      }
      places.sort((a, b) => a.along - b.along);
      const p = places[e.order];
      if (p && mine.some((c) => Math.hypot(p.at[0] - c.at[0], p.at[1] - c.at[1]) < 1e-6)) met++;
    }
  }
  return met;
}
const dirOf = (s: Json): [number, number] => {
  const d: [number, number] = [s.b[0] - s.a[0], s.b[1] - s.a[1]];
  return d[0] < -1e-12 || (Math.abs(d[0]) <= 1e-12 && d[1] < 0) ? [-d[0], -d[1]] : d;
};
