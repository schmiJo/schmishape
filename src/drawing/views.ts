import { cross, dot, length, sub, type V3 } from '../viewport/math';
import { knownPlace, level, parallel, SAME, sightOf, words, type Model, type Piece, type Round, type Sight } from './follow';
import { isFlat } from './place';
import type { DrawingView, OnInstance, Spot, ViewBreak } from './store';

/**
 * What ties a drawing's views to the model: the place a section is cut through, a detail's center and a break's ends. The
 * kernel takes them as places, so each is looked up when the drawing is laid out. What a section is cut through and what a
 * detail shows is remembered from when it was made, to say when that has moved away.
 */

/** How a view stands: why it may not show what it did, and where its points are now. */
export interface ViewState { why?: string; point?: V3; center?: V3; breaks?: { from: V3; to: V3 }[] }

/** What a tied view was made with is remembered no further than this. */
const MOST = 40;
/** Extra to say with a name in an assembly: which instance it's on. */
const on = (m: Model, p: Piece) => (m.named ? {} : { instance: p.id });
const called = (m: Model, r: Round) => (m.named ? r.key : `${r.key} of ${r.piece.id}`);
const middle = (r: Round) => r.from.map((x, k) => (x + r.to[k]) / 2) as V3;
const offAxis = (p: V3, r: Round) => length(cross(sub(p, r.from), r.axis));

/** The round things whose axes lie in a section's plane, so that it cuts them through the middle. */
function halved(m: Model, point: V3, normal: V3) {
  const n = length(normal);
  return m.rounds.filter((r) => [r.from, r.to].every((p) => Math.abs(dot(sub(p, point), normal)) < SAME * n));
}

/** A corner or a sketch's point at a place. */
function namedAt(m: Model, p: V3): Spot | null {
  const near = (at: V3) => length(sub(at, p)) < SAME;
  const c = m.corners.find((x) => x.faces.length && near(x.at));
  if (c) {
    const several = c.near || m.corners.some((x) => x !== c && x.piece === c.piece && !near(x.at) && c.faces.every((f) => x.faces.includes(f)));
    return { faces: c.faces, ...(several ? { near: c.piece.back(c.at) } : {}), ...on(m, c.piece) };
  }
  return m.sketches.find((x) => near(x.at))?.spot ?? null;
}

/** What a section through a place is through: a round thing's axis, a corner or a sketch's point there, or the middle of an edge it halves. */
function tieSection(m: Model, point: V3, normal: V3): Spot | null {
  // The nearest, and of two as near a hole before a shaft.
  const rounds = halved(m, point, normal).map((r) => ({ r, off: offAxis(point, r), hole: m.holes.some((h) => h.round === r) ? 0 : 1 }));
  rounds.sort((a, b) => (Math.abs(a.off - b.off) > SAME ? a.off - b.off : a.hole - b.hole));
  // Before a corner: where a hole's face starts and ends round is a corner too, and nobody means that.
  if (rounds.length) return { face: rounds[0].r.key, ...on(m, rounds[0].r.piece) };
  const named = namedAt(m, point);
  if (named) return named;
  let best: { spot: Spot; long: number } | null = null;
  for (const p of m.pieces) {
    for (const e of p.mesh.edges) {
      if (e?.curve !== 'line' || !e.start || !e.end || (best && e.length <= best.long + SAME)) continue;
      const [a, b] = [p.out(e.start), p.out(e.end)], d = sub(b, a);
      if (length(cross(d, normal)) > 1e-6 * length(d) * length(normal)) continue;
      if (Math.abs(dot(sub(a, point), normal) + dot(sub(b, point), normal)) < 2 * SAME * length(normal)) best = { spot: { edge: e.select, ...on(m, p) }, long: e.length };
    }
  }
  return best?.spot ?? null;
}

/** What a detail is round the middle of, as the view it's of shows it, where a place's depth doesn't count. */
function tieCenter(m: Model, center: V3, s: Sight): Spot | null {
  const named = namedAt(m, center);
  if (named) return named;
  const near = (p: V3) => length(sub(level(s, p), level(s, center))) < SAME;
  const r = m.rounds.find((x) => parallel(x.axis, s.frame.toward) && near(x.from));
  if (r) return { face: r.key, ...on(m, r.piece) };
  const c = m.corners.filter((x) => x.faces.length && near(x.at)).sort((a, b) => dot(b.at, s.frame.toward) - dot(a.at, s.frame.toward))[0];
  return c ? namedAt(m, c.at) : null;
}

/** The corners and round things a detail's circle is round, by name, and where each is as its view shows it. */
function landmarks(m: Model, s: Sight) {
  const out = new Map<string, V3>();
  for (const r of m.rounds) if (parallel(r.axis, s.frame.toward)) out.set(called(m, r), level(s, r.from));
  for (const c of m.corners) if (c.faces.length) out.set(`${m.named ? '' : `${c.piece.id} `}${c.faces.join(' ')}${c.near ? ` ${words(c.piece.back(c.at))}` : ''}`, level(s, c.at));
  return out;
}

const hadIn = (m: Model, s: Sight, center: V3, radius: number) => [...landmarks(m, s)].filter(([, at]) => length(sub(at, level(s, center))) < radius).map(([k]) => k).slice(0, MOST);

/** A new view, its points tied to what they're on. Throws, starting with the field, if one names what isn't there. */
export function tieView(v: DrawingView, views: DrawingView[], m: Model | null): DrawingView {
  const { made: _, ...out } = v;
  if (isFlat(v, [...views.filter((x) => x.id !== v.id), v])) {
    if (v.center && !Array.isArray(v.center)) throw new Error('.center: a place on the flat pattern is [x, y, z] on the flat part, as names are of the part as it\'s bent');
    if (v.breaks?.some((b) => !Array.isArray(b.from) || !Array.isArray(b.to))) throw new Error('.breaks: a place on the flat pattern is [x, y, z] on the flat part, as names are of the part as it\'s bent');
    return out;
  }
  if (!m) return out;
  const at = (key: string, s: Spot): V3 => {
    const p = knownPlace(m, s);
    if (!p) throw new Error(`.${key}: ${missing(m, s)}`);
    return p;
  };
  if (v.type === 'section' && v.point && v.normal) {
    const point = at('point', v.point);
    if (Array.isArray(v.point)) out.point = tieSection(m, v.point, v.normal) ?? v.point;
    return { ...out, made: { at: point, had: halved(m, point, v.normal).map((r) => called(m, r)).slice(0, MOST) } };
  }
  if (v.type === 'detail' && v.center && v.radius) {
    const center = at('center', v.center), s = sightOf(v, [...views.filter((x) => x.id !== v.id), v]);
    if (!s) return out;
    if (Array.isArray(v.center)) out.center = tieCenter(m, v.center, s) ?? v.center;
    return { ...out, made: { at: center, had: hadIn(m, s, center, v.radius) } };
  }
  if (Array.isArray(v.breaks)) out.breaks = v.breaks.map((b, i) => tieBreak(b, m, (key, s) => at(`breaks[${i}].${key}`, s)));
  return out;
}

/** A break's ends are tied only to a corner or a sketch's point they're right on, as one is mostly just somewhere along the part. */
function tieBreak({ made: _, ...b }: ViewBreak, m: Model, at: (key: string, s: Spot) => V3): ViewBreak {
  const made = { from: at('from', b.from), to: at('to', b.to) };
  const [from, to] = [b.from, b.to].map((s) => (Array.isArray(s) ? namedAt(m, s) ?? s : s));
  return { ...b, from, to, ...(Array.isArray(from) && Array.isArray(to) ? {} : { made }) };
}

const thing = (s: Spot) => ('face' in s ? `its face ${s.face}` : 'edge' in s ? 'its edge' : 'faces' in s ? `the corner of ${s.faces.join(', ')}` : 'sketch' in s ? `point ${s.point} of sketch ${s.sketch}` : 'its place');
function missing(m: Model, s: Spot) {
  const i = Array.isArray(s) ? undefined : s.instance;
  if (!m.named && !Array.isArray(s) && i === undefined) return 'in a drawing of an assembly, say which instance it\'s on, as in {"face": "f7:side.1", "instance": "i3"}';
  if (m.named && i !== undefined) return '"instance" is only for a drawing of an assembly';
  return `${thing(s)}${i === undefined ? '' : ` of ${[i].flat().join(' ')}`} isn't on the model`;
}

/** Whether two are the same view of the same places, so that one given back unchanged keeps what it was tied to. */
export const viewSame = (a: DrawingView, b: DrawingView) => (['type', 'point', 'normal', 'of', 'center', 'radius'] as const).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
export const breakSame = (a: ViewBreak, b: ViewBreak) => (['along', 'from', 'to'] as const).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

const list = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(' and '));

/** A view as the kernel takes it, its points as places, and how it stands. Throws if one can't be placed at all. */
export function placeView(v: DrawingView, views: DrawingView[], m: Model | null): { view: DrawingView; state: ViewState } {
  const { made, whole: _, ...view } = v, state: ViewState = {};
  const at = (s: Spot, was?: V3): V3 => {
    const p = Array.isArray(s) ? s : m ? knownPlace(m, s) : undefined;
    if (p) return p;
    const why = m ? missing(m, s) : `${thing(s)} can't be looked up`;
    if (!was) throw new Error(why);
    state.why ??= `${why} any more, so it's where that was when this was made`;
    return was;
  };
  if (v.type === 'section' && v.point) {
    const point = view.point = state.point = at(v.point, made?.at);
    if (m && made?.had?.length && v.normal && !state.why) {
      const still = new Set(halved(m, point, v.normal).map((r) => called(m, r))), there = new Set(m.rounds.map((r) => called(m, r)));
      const lost = made.had.filter((x) => there.has(x) && !still.has(x));
      if (lost.length) state.why = `it was cut through the middle of ${list(lost)}, which ${lost.length > 1 ? 'have' : 'has'} moved off it since`;
    }
  }
  if (v.type === 'detail' && v.center) {
    const center = view.center = state.center = at(v.center, made?.at), s = m && made?.had?.length && !state.why ? sightOf(v, views) : null;
    if (m && s) {
      const now = landmarks(m, s);
      if (!made!.had!.some((k) => now.has(k) && length(sub(now.get(k)!, level(s, center))) < v.radius!)) state.why = 'none of the corners and holes it was made round are in its circle any more';
    }
  }
  if (Array.isArray(v.breaks)) {
    state.breaks = v.breaks.map((b) => ({ from: at(b.from, b.made?.from), to: at(b.to, b.made?.to) }));
    view.breaks = v.breaks.map(({ along }, i) => ({ along, ...state.breaks![i] }));
  }
  return { view, state };
}

/** An instance as the assembly has it, whichever way it was written: 3, "i3" or ["i3"]. */
export const instanceOf = (x: OnInstance | undefined) => { const id = Array.isArray(x) ? x[x.length - 1] : x; return typeof id === 'number' ? `i${id}` : id; };
export { middle };
