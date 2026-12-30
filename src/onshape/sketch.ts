import { readExpression, tidy, type Amount } from './expression';
import type { Link, Shape, Use } from './links';
import type { Side } from './sides';
import { chordSpots, keptAs, settles, splineRound, splineThrough } from '../sketch/curves';

type V2 = [number, number];
/** Anything in Onshape's JSON, which is read by what it turns out to hold. */
export type Json = any;

/** A pattern in a sketch, with where its points and its middle were drawn. */
export interface Pattern { middle: string | null; copies: { point: string; of: string; number: number; from: V2; to: V2 }[] }
export interface SketchResult {
  sketch: Json;
  /** The kernel's number for each of Onshape's entities, as faces swept from them are named. */
  ids: Map<string, number>;
  /** What each reference is in the kernel's terms, such as `7.start`. */
  refs: Map<string, string>;
  /** The curves that run the other way here than in Onshape. */
  turned: Set<number>;
  /** The curves that end where this reference is. */
  meeting: (ref: string) => number[];
  /** On which side of its lines Onshape has what's at a distance from them. */
  sides: Side[];
  /** The points that aren't only there for construction. A point is always that here. */
  spots: number[];
  /** What's patterned in it: each copy's point, the one it's a copy of, and which copy it's in. */
  patterns: Pattern[];
  notes: string[];
}

const MM = 1000;
const r = (p: V2): V2 => [tidy(p[0]), tidy(p[1])];
const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const cross = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];

export const param = (f: Json, id: string): Json => f.parameters?.find((p: Json) => p.parameterId === id);

/** Something outside a sketch that it holds to, and all that's said of it. */
export interface Asked { query: Json; uses: Use[] }
/** What each of those is here: the origin, an axis, or a link to it, or null where it can't be told. */
export type Outside = (asked: Asked[]) => Promise<(('origin' | 'x_axis' | 'y_axis') | Link | null)[]>;
/** What a thing outside is told apart by. */
const outsideKey = (q: Json) => String(q?.deterministicIds?.[0] ?? q?.queryString ?? '');

/**
 * A sketch, drawn where Onshape has it and held by the same constraints and dimensions. Onshape keeps a sketch as it was
 * last edited, so one whose variables have changed since is drawn at its old size, and its dimensions say the right one.
 * `place` takes a point of Onshape's to where it is in the sketch here, which may start elsewhere or be turned half round.
 */
export async function convertSketch(f: Json, variables: Map<string, number>, outside: Outside, place: (p: V2) => V2 = (p) => p): Promise<SketchResult> {
  const entities: Json[] = [];
  const constraints: Json[] = [];
  const ids = new Map<string, number>();
  const refs = new Map<string, string>();
  const sides: Side[] = [], spots: number[] = [];
  const texts: Json[] = [], written = new Map<string, string[]>();
  const turned = new Set<number>();
  const at = new Map<string, V2>([['origin', [0, 0]]]);
  const left = new Map<string, number>();
  const notes: string[] = [];
  const leave = (what: string) => left.set(what, (left.get(what) ?? 0) + 1);
  let next = 1;

  const point = (onshape: string | undefined, ref: string, p: V2) => {
    if (onshape) refs.set(onshape, ref);
    at.set(ref, p);
  };

  for (const e of f.entities ?? []) {
    if (e.isFromSplineHandle || e.isFromSplineControlPolygon || e.isFromEndpointSplineHandle) continue;
    const id = next;
    const g = e.geometry ?? {};
    const kind = String(g.btType ?? e.btType ?? '');
    const construction = e.isConstruction ? { construction: true } : {};
    const [from, to] = [e.startParam ?? 0, e.endParam ?? 0];
    const part = String(e.btType).startsWith('BTMSketchCurveSegment');
    if (kind.startsWith('BTMSketchPoint')) {
      const p = place([(e.x ?? 0) * MM, (e.y ?? 0) * MM]);
      entities.push({ id, type: 'point', at: r(p), construction: true });
      at.set(`${id}`, p);
      if (!e.isConstruction) spots.push(id);
    } else if (kind.startsWith('BTCurveGeometryLine')) {
      const on = (t: number) => place([((g.pntX ?? 0) + t * (g.dirX ?? 0)) * MM, ((g.pntY ?? 0) + t * (g.dirY ?? 0)) * MM]);
      entities.push({ id, type: 'line', start: r(on(from)), end: r(on(to)), ...construction });
      point(e.startPointId, `${id}.start`, on(from));
      point(e.endPointId, `${id}.end`, on(to));
    } else if (kind.startsWith('BTCurveGeometryCircle') || kind.startsWith('BTCurveGeometryEllipse')) {
      const middle: V2 = [(g.xCenter ?? 0) * MM, (g.yCenter ?? 0) * MM], c = place(middle);
      const x: V2 = g.xDir || g.yDir ? [g.xDir ?? 0, g.yDir ?? 0] : [1, 0];
      const y: V2 = g.clockwise ? [x[1], -x[0]] : [-x[1], x[0]];
      if (g.clockwise) turned.add(id);
      const major = (g.radius ?? g.majorRadius ?? 0) * MM;
      const round = kind.startsWith('BTCurveGeometryCircle');
      const minor = round ? major : (g.minorRadius ?? 0) * MM;
      const on = (t: number) => place([0, 1].map((k) => middle[k] + major * Math.cos(t) * x[k] + minor * Math.sin(t) * y[k]) as V2);
      // The kernel's arcs run counter-clockwise, so one the other way round has its ends swapped.
      const ends = g.clockwise ? { start: r(on(to)), end: r(on(from)) } : { start: r(on(from)), end: r(on(to)) };
      const shape = round ? { radius: tidy(major) } : { major: r(on(0)), minor: tidy(minor) };
      entities.push({ id, type: part ? (round ? 'arc' : 'elliptical_arc') : round ? 'circle' : 'ellipse', center: r(c), ...shape, ...(part ? ends : {}), ...construction });
      point(e.centerId || `${e.entityId}.center`, `${id}.center`, c);
      if (part) {
        point(e.startPointId, `${id}.${g.clockwise ? 'end' : 'start'}`, on(from));
        point(e.endPointId, `${id}.${g.clockwise ? 'start' : 'end'}`, on(to));
      }
    } else if (kind.startsWith('BTCurveGeometryControlPointSpline') || kind.startsWith('BTCurveGeometryInterpolatedSpline')) {
      const through = !kind.startsWith('BTCurveGeometryControl');
      const flat: number[] = (through ? g.interpolationPoints : g.controlPoints) ?? [];
      const step = !through && g.isRational ? 3 : 2;
      const pts: V2[] = [];
      for (let k = 0; k + 1 < flat.length; k += step) pts.push(place([flat[k] * MM, flat[k + 1] * MM]));
      if (through && g.isPeriodic) {
        // A closed one's first point may come again at its end.
        const on = pts.map(r) as V2[], loop = splineRound(on.length > 1 && len(sub(on[0], on[on.length - 1])) < 1e-6 ? on.slice(0, -1) : on);
        if (loop && settles(loop.shape, loop.u)) {
          entities.push({ id, type: 'spline', ...keptAs(loop.shape, loop.u), ...construction });
          for (const name of [e.startPointId, e.endPointId]) point(name, `${id}.start`, on[0]);
          on.slice(0, loop.u.length - 1).forEach((p, k) => point(`${e.entityId}.${k}.internal`, `${id}.${k ? `t${k}` : 'start'}`, p));
          ids.set(e.entityId, id);
          refs.set(e.entityId, `${id}`);
          next++;
          continue;
        }
      }
      if (pts.length < 2 || g.isPeriodic || step === 3) {
        notes.push(`a ${g.isPeriodic ? 'closed' : 'weighted'} spline was left out`);
        continue;
      }
      const on = pts.map(r) as V2[], s = through ? splineThrough(on) : null, u = chordSpots(on);
      // One drawn through points stays on them here as well.
      entities.push(through
        ? { id, type: 'spline', ...(s && settles(s, u) ? keptAs(s, u) : { through: on }), ...construction }
        : { id, type: 'spline', points: pts.map(r), degree: g.degree ?? 3, ...(g.knots ? { knots: g.knots } : {}), ...construction });
      point(e.startPointId, `${id}.start`, pts[0]);
      point(e.endPointId, `${id}.end`, pts[pts.length - 1]);
      pts.forEach((p, k) => { if (!through || (k && k < pts.length - 1 && settles(s!, u))) point(`${e.entityId}.${k}.internal`, `${id}.${through ? 't' : 'p'}${k}`, p); });
    } else if (kind.startsWith('BTMSketchText') && e.ascent > 0 && String(param(e, 'text')?.value ?? '').trim()) {
      // It's placed by two points here: where its baseline starts, and a capital's height above that.
      const start: V2 = [(e.baselineStartX ?? 0) * MM, (e.baselineStartY ?? 0) * MM], way: V2 = e.baselineDirectionX || e.baselineDirectionY ? [e.baselineDirectionX ?? 0, e.baselineDirectionY ?? 0] : [1, 0];
      const spots = [place(start), place([start[0] - way[1] * e.ascent * MM, start[1] + way[0] * e.ascent * MM])];
      spots.forEach((p, k) => { entities.push({ id: id + k, type: 'point', at: r(p), construction: true }); at.set(`${id + k}`, p); });
      texts.push({ id: id + 2, at: id, up: id + 1, text: String(param(e, 'text').value), font: 'sans' });
      written.set(e.entityId, [`${id}`, `${id + 1}`]);
      refs.set(e.entityId, `${id}`);
      next += 3;
      continue;
    } else {
      notes.push(`${/Text/.test(kind) ? 'text' : `a curve of a kind that isn’t known (${kind || 'no kind given'})`} was left out`);
      continue;
    }
    ids.set(e.entityId, id);
    refs.set(e.entityId, `${id}`);
    next++;
  }

  if (texts.length) notes.push('its text is in this app’s own font, so its letters are shaped a little differently, and bold or slanted ones are plain. Check its size');

  const byId = new Map(entities.map((e) => [`${e.id}`, e]));
  /** What it's linked to outside, as seen in it. */
  const outsiders = new Map<string, Json>();
  const curve = (ref: string): Json => byId.get(ref) ?? outsiders.get(ref);
  const line = (ref: string): [V2, V2] | null => {
    if (ref === 'x_axis') return [[0, 0], [1, 0]];
    if (ref === 'y_axis') return [[0, 0], [0, 1]];
    const e = curve(ref);
    return e?.type === 'line' ? [at.get(`${ref}.start`)!, at.get(`${ref}.end`)!] : null;
  };
  let driven = false;
  const add = (type: string, rest: Json) => constraints.push({ id: constraints.length + 1, type, ...rest, ...(driven ? { reference: true } : {}) });

  // What's outside is told by all that holds to it together.
  const shapeOf = (ref: string | undefined): Shape | null => {
    if (!ref) return null;
    const p = at.get(ref), e = byId.get(ref);
    if (e?.type === 'line') return { type: 'line', start: at.get(`${ref}.start`)!, end: at.get(`${ref}.end`)! };
    if (e?.type === 'circle') return { type: 'circle', center: at.get(`${ref}.center`)!, radius: e.radius };
    if (e?.type === 'arc') return { type: 'arc', center: at.get(`${ref}.center`)!, radius: e.radius, start: at.get(`${ref}.start`)!, end: at.get(`${ref}.end`)! };
    return p ? { type: 'point', at: p } : null;
  };
  const NAMES = ['First', 'Second', 'Entity1', 'Entity2', 'Midpoint', 'Mirror'];
  const asked = new Map<string, Asked>();
  for (const c of f.constraints ?? []) {
    const own = NAMES.map((n) => shapeOf(refs.get(param(c, `local${n}`)?.value))).filter(Boolean) as Shape[];
    for (const n of NAMES) {
      const q = param(c, `external${n}`)?.queries?.[0];
      if (!q) continue;
      const k = outsideKey(q), one = asked.get(k) ?? { query: q, uses: [] };
      asked.set(k, one);
      const length = param(c, 'length')?.expression;
      if (own.length) one.uses.push({ type: String(c.constraintType), own, ...(n === 'Mirror' ? { about: true } : {}), value: length ? readExpression(String(length), variables)?.value : undefined, direction: param(c, 'direction')?.value, ...(param(c, 'halfSpace0')?.value && param(c, 'halfSpace1')?.value ? { lines: true } : {}) });
    }
  }
  const links = new Map<string, string | null>();
  const found = await outside([...asked.values()]);
  [...asked.keys()].forEach((k, i) => {
    const x = found[i];
    if (!x || typeof x === 'string') return void links.set(k, x);
    if (!x.from && x.shape.type !== 'line') return void links.set(k, null);
    const id = next++, g = x.seam ?? x.shape;
    const { type, ...rest } = g;
    const geometry = { type, ...Object.fromEntries(Object.entries(rest).map(([n, v]) => [n, Array.isArray(v) ? r(v as V2) : tidy(v as number)])) };
    if ((x.cut || !x.from) && g.type === 'line') {
      // Nothing here follows where a face cuts a plane, so it's a line that's held there.
      entities.push({ id, ...geometry, construction: true });
      constraints.push({ id: constraints.length + 1, type: 'fix', what: `${id}`, at: [...r(g.start), ...r(g.end)] });
      leave('link to a face at an angle, held where that is now');
    } else entities.push({ id, type: 'projected', from: x.from, geometry, construction: true });
    outsiders.set(`${id}`, { id, ...geometry });
    if (g.type === 'point') at.set(`${id}`, g.at);
    else for (const n of ['start', 'end', 'center'] as const) if (n in g) at.set(`${id}.${n}`, (g as Json)[n]);
    if (x.seam && g.type === 'arc' && x.shape.type === 'point') {
      // Halfway along the arc: on it, and as far from its one end as from the other.
      const p = x.shape.at, one = next++, two = next++;
      entities.push({ id: one, type: 'line', start: r(g.start), end: r(p), construction: true }, { id: two, type: 'line', start: r(p), end: r(g.end), construction: true });
      for (const [a, b] of [[`${one}.start`, `${id}.start`], [`${one}.end`, `${id}`], [`${two}.start`, `${one}.end`], [`${two}.end`, `${id}.end`]]) constraints.push({ id: constraints.length + 1, type: 'coincident', a, b });
      constraints.push({ id: constraints.length + 1, type: 'equal', a: `${one}`, b: `${two}` });
      at.set(`${one}.end`, p);
      links.set(k, `${one}.end`);
      return;
    }
    if (x.half && g.type === 'line') {
      // Halfway along it, which is a point of the sketch's own that's held there.
      const middle: V2 = [(g.start[0] + g.end[0]) / 2, (g.start[1] + g.end[1]) / 2], point = next++;
      entities.push({ id: point, type: 'point', at: r(middle), construction: true });
      at.set(`${point}`, middle);
      constraints.push({ id: constraints.length + 1, type: 'midpoint', point: `${point}`, line: `${id}` });
      links.set(k, `${point}`);
      return;
    }
    links.set(k, `${id}`);
  });
  const held = new Set<string>(), patterns: Pattern[] = [];

  /** What's patterned round a point is held where it's drawn, as there's no such constraint here. */
  const patterned = (c: Json, middle: string | null): boolean => {
    const first = new Map<string, string>(), copies: Pattern['copies'] = [];
    for (const p of c.parameters ?? []) {
      const m = /^localInstance(\d+),0$/.exec(p.parameterId), ref = m && refs.get(p.value);
      if (m && ref) first.set(m[1], ref);
    }
    for (const p of c.parameters ?? []) {
      const m = /^localInstance(\d+),(\d+)$/.exec(p.parameterId), ref = m && Number(m[2]) ? refs.get(p.value) : null;
      if (!ref || held.has(ref)) continue;
      const q = at.get(ref), e = byId.get(ref);
      if (e?.type === 'circle' && byId.get(first.get(m![1])!)?.type === 'circle') held.add(ref), add('equal', { a: first.get(m![1]), b: ref });
      if (!q || e) continue;
      held.add(ref);
      add('fix', { what: ref, at: r(q) });
      const of = first.get(m![1]), from = of && at.get(of);
      if (of && from) copies.push({ point: ref, of, number: Number(m![2]), from, to: q });
    }
    if (copies.length) patterns.push({ middle, copies });
    leave(`${c.constraintType === 'CIRCULAR_PATTERN' ? 'circular' : 'linear'} pattern, now fixed where it is`);
    return true;
  };
  const constrain = (c: Json): boolean => {
    const ref = (name: string): string | null => {
      const local = param(c, `local${name}`)?.value;
      if (local) return refs.get(local) ?? null;
      const q = param(c, `external${name}`)?.queries?.[0];
      return q ? (links.get(outsideKey(q)) ?? null) : null;
    };
    const given = (name: string) => !!(param(c, `local${name}`)?.value || param(c, `external${name}`)?.queries?.length);
    // What a midpoint is halfway between has names of its own.
    const [first, second] = given('Entity1') || given('Entity2') ? ['Entity1', 'Entity2'] : ['First', 'Second'];
    const [a, b] = [ref(first), ref(second)];
    if (/^(CIRCULAR|LINEAR)_PATTERN$/.test(c.constraintType)) return patterned(c, ref('Pivot') ?? ref('Center'));
    if ((given(first) && !a) || (given(second) && !b)) {
      // With nothing to hold to, a point stays where it's drawn.
      const own = a ?? b, p = own && at.get(own);
      if (own && p && ['COINCIDENT', 'MIDPOINT', 'CONCENTRIC', 'PIERCE'].includes(c.constraintType)) {
        if (!held.has(own)) add('fix', { what: own, at: r(p) });
        held.add(own);
        leave('link to something outside it, held where it’s drawn');
        return true;
      }
      return false;
    }
    driven = param(c, 'driven')?.value === true;
    const only = a ?? b;
    if (!only) return false;
    const amount = (): Amount | null => {
      const p = param(c, 'length') ?? param(c, 'angle');
      return p?.expression ? readExpression(p.expression, variables) : driven ? { text: 1, value: 1 } : null;
    };
    const [pa, pb] = [a ? at.get(a) : undefined, b ? at.get(b) : undefined];

    switch (c.constraintType) {
      case 'COINCIDENT': {
        if (!a || !b) return false;
        if (pa) add('coincident', { a, b });
        else if (pb) add('coincident', { a: b, b: a });
        else if (line(a) && line(b)) {
          // Two lines in one: both ends of one on the other.
          const [on, whole] = byId.has(a) ? [a, b] : [b, a];
          add('coincident', { a: `${on}.start`, b: whole });
          add('coincident', { a: `${on}.end`, b: whole });
        } else return false;
        return true;
      }
      case 'HORIZONTAL':
      case 'VERTICAL':
        if (a && b) {
          if (!pa || !pb) return false;
          add(c.constraintType.toLowerCase(), { a, b });
        } else add(c.constraintType.toLowerCase(), { a: only });
        return true;
      case 'PARALLEL':
      case 'PERPENDICULAR':
        if (!a || !b || !line(a) || !line(b)) return false;
        add(c.constraintType.toLowerCase(), { a, b });
        return true;
      case 'TANGENT':
      case 'EQUAL':
      case 'NORMAL':
        if (!a || !b) return false;
        add(c.constraintType.toLowerCase(), { a, b });
        return true;
      case 'CONCENTRIC': {
        if (!a || !b) return false;
        if (pa || pb) add('coincident', { a: pa ? a : `${a}.center`, b: pb ? b : `${b}.center` });
        else add('concentric', { a, b });
        return true;
      }
      case 'MIDPOINT': {
        const mid = given('Midpoint') ? ref('Midpoint') : null;
        if (given('Midpoint') && !mid) return false;
        if (mid && a && b) {
          if (!pa || !pb) return false;
          add('symmetric', { a, b, about: mid });
        } else {
          const p = mid ?? (pa ? a : b);
          const l = mid ? only : pa ? b : a;
          if (p && l && at.has(p) && at.has(l) && !curve(l)) {
            // Halfway along an end that two rounds have used up is where they meet.
            add('coincident', { a: p, b: l });
            return true;
          }
          if (!p || !l || !at.has(p) || !curve(l)) return false;
          if (curve(l)!.type === 'point') {
            // Two edges here that are one there: halfway is where they meet.
            add('coincident', { a: p, b: l });
            return true;
          }
          if (curve(l)!.type === 'arc') {
            // Halfway along an arc is on it, and on the line through its centre that its ends are mirrored about.
            const id = next++, c = at.get(`${l}.center`)!, q = at.get(p)!;
            entities.push({ id, type: 'line', start: r(c), end: r(q), construction: true });
            at.set(`${id}.start`, c), at.set(`${id}.end`, q);
            add('coincident', { a: `${id}.start`, b: `${l}.center` });
            add('coincident', { a: `${id}.end`, b: p });
            add('coincident', { a: p, b: l });
            add('symmetric', { a: `${l}.start`, b: `${l}.end`, about: `${id}` });
            return true;
          }
          if (curve(l)!.type === 'circle') return false;
          add('midpoint', { point: p, line: l });
        }
        return true;
      }
      case 'MIRROR': {
        const about = ref('Mirror');
        const axis = about && line(about);
        if (!a || !b || !axis) return false;
        if (pa && pb) {
          add('symmetric', { a, b, about });
          return true;
        }
        // A curve is mirrored by its points, each with whichever of the other's is across from it.
        const d = sub(axis[1], axis[0]);
        const across = (p: V2): V2 => {
          const v = sub(p, axis[0]), k = (2 * (v[0] * d[0] + v[1] * d[1])) / (d[0] ** 2 + d[1] ** 2);
          return [axis[0][0] + k * d[0] - v[0], axis[0][1] + k * d[1] - v[1]];
        };
        const own = (x: string) => ['start', 'end', 'center'].map((k) => `${x}.${k}`).filter((k) => at.has(k));
        const [from, to] = [own(a), own(b)];
        if (!from.length || from.length !== to.length) return false;
        // The line may be somewhere else since this was drawn. Then all of it is off by the same, and what's across from
        // what still shows.
        const swap = (x: string) => x.replace(/start$|end$/, (k) => (k === 'end' ? 'start' : 'end'));
        const uneven = (to: string[]) => {
          const by = from.map((p, i) => sub(at.get(to[i])!, across(at.get(p)!)));
          return Math.max(...by.map((v) => len(sub(v, by[0]))));
        };
        const crossed = to.map(swap), best = uneven(crossed) < uneven(to) - 1e-9 ? crossed : to;
        for (const [p, q] of from.map((p, i) => [p, best[i]])) add('symmetric', { a: p, b: q, about });
        if (byId.get(a)?.type === 'circle') add('equal', { a, b });
        return true;
      }
      case 'FIX':
      case 'PROJECTED': {
        const spots = written.get(param(c, 'localFirst')?.value);
        if (spots) return spots.forEach((x) => add('fix', { what: x, at: r(at.get(x)!) })), true;
        // What came from a part is held where it is, as there's no telling yet which edge of the new one it was.
        const e = byId.get(only);
        const p = at.get(only);
        if (!e && !p) return false;
        const held = p ? r(p) : e!.type === 'line' ? [...e!.start, ...e!.end] : e!.type === 'circle' ? [...e!.center, e!.radius] : e!.type === 'arc' ? [...e!.center, e!.radius, ...e!.start, ...e!.end] : null;
        if (!held) return false;
        add('fix', { what: only, at: held });
        if (c.constraintType === 'PROJECTED') leave('link to a part’s edge, now fixed where it is');
        return true;
      }
      case 'PIERCE':
        if (!pa || !pb) return false;
        add('coincident', { a, b });
        return true;
      case 'LENGTH': {
        const v = amount();
        const l = line(only);
        if (!v || !l) return false;
        add('distance', { a: only, value: v.text });
        return true;
      }
      case 'DISTANCE': {
        const v = amount();
        if (!v || !a || !b) return false;
        const way = param(c, 'direction')?.value;
        // None at all is no size: the kernel can only hold what isn't zero, so it's said as what lies on what.
        if (Math.abs(v.value) < 1e-9) {
          const [m, n] = [line(a), line(b)], [own, other] = m && n && !byId.has(a) ? [b, a] : [a, b];
          if (pa && pb && way === 'HORIZONTAL') add('vertical', { a, b });
          else if (pa && pb && way === 'VERTICAL') add('horizontal', { a, b });
          else if ((pa || m) && (pb || n)) {
            if (m && n) add('parallel', { a: own, b: other });
            add('coincident', m && n ? { a: `${own}.start`, b: other } : { a, b });
          } else return false;
          return true;
        }
        if (pa && pb && (way === 'HORIZONTAL' || way === 'VERTICAL')) {
          const k = way === 'HORIZONTAL' ? 0 : 1;
          add(way === 'HORIZONTAL' ? 'horizontal_distance' : 'vertical_distance', { ...(pb[k] < pa[k] ? { a: b, b: a } : { a, b }), value: v.text });
          return true;
        }
        // Two of one radius that lie over each other are as far apart on the side they're measured on as their middles are.
        const [ra, rb] = [a, b].map((x) => (byId.get(x) ?? outsiders.get(x)) as Json | undefined), [ca, cb] = [at.get(`${a}.center`), at.get(`${b}.center`)];
        if (ra?.radius && rb?.radius && ca && cb && Math.abs(ra.radius - rb.radius) < 1e-6 && len(sub(ca, cb)) < ra.radius && v.value < ra.radius) {
          add('distance', { a: `${a}.center`, b: `${b}.center`, value: v.text });
          return true;
        }
        const [la, lb] = [line(a), line(b)];
        // Between two lines the kernel measures from the middle of the first, which has to be one of the sketch's own.
        // Onshape only gives two lines a distance where they're level with each other, and keeps them so.
        const [m, n] = [la, lb].map((l) => l && sub(l[1], l[0]));
        if (m && n && Math.abs(cross(m, n)) < 1e-6 * len(m) * len(n)) add('parallel', byId.has(a) ? { a, b } : { a: b, b: a });
        for (const [on, from, half] of [[a, b, 'halfSpace0'], [b, a, 'halfSpace1']] as const) {
          const side = param(c, half)?.value;
          if (byId.get(on)?.type === 'line' && (side === 'LEFT' || side === 'RIGHT')) sides.push({ line: on, other: from, left: side === 'LEFT', gap: v.value });
        }
        add('distance', { ...(la && lb && !byId.has(a) ? { a: b, b: a } : { a, b }), value: v.text });
        return true;
      }
      case 'RADIUS':
      case 'DIAMETER': {
        const v = amount();
        const e = curve(only);
        if (!v || !e?.radius) return false;
        add(c.constraintType.toLowerCase(), { of: only, value: v.text });
        return true;
      }
      case 'ANGLE': {
        const v = amount();
        const [la, lb] = [a && line(a), b && line(b)];
        if (!v || !la || !lb) return false;
        const [da, db] = [sub(la[1], la[0]), sub(lb[1], lb[0])];
        const now = (Math.atan2(cross(da, db), da[0] * db[0] + da[1] * db[1]) * 180) / Math.PI;
        if (driven) return add('angle', { a, b, value: tidy(now) }), true;
        // Onshape's angle has no direction, and the kernel's goes from one line's to the other's.
        const e = typeof v.text === 'number' ? null : `(${v.text})`;
        const forms: [number, string][] = [[v.value, `${e}`], [-v.value, `-${e}`], [180 - v.value, `180 - ${e}`], [v.value - 180, `${e} - 180`]];
        const off = (x: number) => Math.abs(((((x - now + 180) % 360) + 360) % 360) - 180);
        const fits = forms.reduce((best, x) => (off(x[0]) < off(best[0]) - 1e-9 ? x : best));
        add('angle', { a, b, value: e ? fits[1] : tidy(fits[0]) });
        return true;
      }
      default:
        return false;
    }
  };
  for (const c of f.constraints ?? []) if ((driven = false), !constrain(c)) leave(String(c.constraintType ?? 'unknown').toLowerCase().replaceAll('_', ' '));
  if (left.size) notes.push(`not carried over: ${[...left].map(([what, n]) => (n > 1 ? `${n} × ${what}` : what)).join(', ')}`);
  const meeting = (ref: string) => {
    const p = at.get(ref);
    return p ? entities.filter((e) => !e.construction && ['start', 'end'].some((k) => at.has(`${e.id}.${k}`) && len(sub(at.get(`${e.id}.${k}`)!, p)) < 1e-4)).map((e) => e.id as number) : [];
  };
  return { sketch: { format: 'coreshape-sketch', version: 1, entities, constraints, ...(texts.length ? { texts } : {}) }, sides, spots, patterns, ids, refs, turned, meeting, notes };
}
