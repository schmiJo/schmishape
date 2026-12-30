import { readExpression, tidy, type Amount } from './expression';
import { chordSpots, keptAs, settles, splineRound, splineThrough } from '../sketch/curves';

type V2 = [number, number];
/** Anything in Onshape's JSON, which is read by what it turns out to hold. */
export type Json = any;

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
  notes: string[];
}

const MM = 1000;
const r = (p: V2): V2 => [tidy(p[0]), tidy(p[1])];
const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const cross = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];

export const param = (f: Json, id: string): Json => f.parameters?.find((p: Json) => p.parameterId === id);

/** What a value in Onshape's sketch points at outside it: the origin, or a plane seen edge on. */
export type Outside = (query: Json) => 'origin' | 'x_axis' | 'y_axis' | null;

/**
 * A sketch, drawn where Onshape has it and held by the same constraints and dimensions. Onshape keeps a sketch as it was
 * last edited, so one whose variables have changed since is drawn at its old size, and its dimensions say the right one.
 */
export function convertSketch(f: Json, variables: Map<string, number>, outside: Outside): SketchResult {
  const entities: Json[] = [];
  const constraints: Json[] = [];
  const ids = new Map<string, number>();
  const refs = new Map<string, string>();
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
      const p: V2 = [(e.x ?? 0) * MM, (e.y ?? 0) * MM];
      entities.push({ id, type: 'point', at: r(p), construction: true });
      at.set(`${id}`, p);
    } else if (kind.startsWith('BTCurveGeometryLine')) {
      const on = (t: number): V2 => [((g.pntX ?? 0) + t * (g.dirX ?? 0)) * MM, ((g.pntY ?? 0) + t * (g.dirY ?? 0)) * MM];
      entities.push({ id, type: 'line', start: r(on(from)), end: r(on(to)), ...construction });
      point(e.startPointId, `${id}.start`, on(from));
      point(e.endPointId, `${id}.end`, on(to));
    } else if (kind.startsWith('BTCurveGeometryCircle') || kind.startsWith('BTCurveGeometryEllipse')) {
      const c: V2 = [(g.xCenter ?? 0) * MM, (g.yCenter ?? 0) * MM];
      const x: V2 = g.xDir || g.yDir ? [g.xDir ?? 0, g.yDir ?? 0] : [1, 0];
      const y: V2 = g.clockwise ? [x[1], -x[0]] : [-x[1], x[0]];
      if (g.clockwise) turned.add(id);
      const major = (g.radius ?? g.majorRadius ?? 0) * MM;
      const round = kind.startsWith('BTCurveGeometryCircle');
      const minor = round ? major : (g.minorRadius ?? 0) * MM;
      const on = (t: number): V2 => [0, 1].map((k) => c[k] + major * Math.cos(t) * x[k] + minor * Math.sin(t) * y[k]) as V2;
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
      for (let k = 0; k + 1 < flat.length; k += step) pts.push([flat[k] * MM, flat[k + 1] * MM]);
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
    } else {
      notes.push(`${/Text/.test(kind) ? 'text' : `a curve of a kind that isn’t known (${kind || 'no kind given'})`} was left out`);
      continue;
    }
    ids.set(e.entityId, id);
    refs.set(e.entityId, `${id}`);
    next++;
  }

  const byId = new Map(entities.map((e) => [`${e.id}`, e]));
  const line = (ref: string): [V2, V2] | null => {
    if (ref === 'x_axis') return [[0, 0], [1, 0]];
    if (ref === 'y_axis') return [[0, 0], [0, 1]];
    const e = byId.get(ref);
    return e?.type === 'line' ? [at.get(`${ref}.start`)!, at.get(`${ref}.end`)!] : null;
  };
  const add = (type: string, rest: Json) => constraints.push({ id: constraints.length + 1, type, ...rest });

  const constrain = (c: Json): boolean => {
    const ref = (name: string): string | null => {
      const local = param(c, `local${name}`)?.value;
      if (local) return refs.get(local) ?? null;
      const q = param(c, `external${name}`)?.queries?.[0];
      return q ? outside(q) : null;
    };
    const given = (name: string) => !!(param(c, `local${name}`)?.value || param(c, `external${name}`)?.queries?.length);
    // What a midpoint is halfway between has names of its own.
    const [first, second] = given('Entity1') || given('Entity2') ? ['Entity1', 'Entity2'] : ['First', 'Second'];
    const [a, b] = [ref(first), ref(second)];
    if ((given(first) && !a) || (given(second) && !b)) return false;
    const amount = (): Amount | null => {
      const p = param(c, 'length') ?? param(c, 'angle');
      return p?.expression ? readExpression(p.expression, variables) : null;
    };
    const only = a ?? b;
    if (!only) return false;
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
          if (!p || !l || !at.has(p) || !byId.has(l)) return false;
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
        const pairs = own(a).map((p) => [p, own(b).find((q) => len(sub(across(at.get(p)!), at.get(q)!)) < 1e-3)] as const);
        if (!pairs.length || pairs.some(([, q]) => !q)) return false;
        for (const [p, q] of pairs) add('symmetric', { a: p, b: q, about });
        if (byId.get(a)?.type === 'circle') add('equal', { a, b });
        return true;
      }
      case 'FIX':
      case 'PROJECTED': {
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
        if (pa && pb && (way === 'HORIZONTAL' || way === 'VERTICAL')) {
          const k = way === 'HORIZONTAL' ? 0 : 1;
          add(way === 'HORIZONTAL' ? 'horizontal_distance' : 'vertical_distance', { ...(pb[k] < pa[k] ? { a: b, b: a } : { a, b }), value: v.text });
          return true;
        }
        const [la, lb] = [line(a), line(b)];
        // Between two lines the kernel measures from the middle of the first, which has to be one of the sketch's own.
        add('distance', { ...(la && lb && !byId.has(a) ? { a: b, b: a } : { a, b }), value: v.text });
        return true;
      }
      case 'RADIUS':
      case 'DIAMETER': {
        const v = amount();
        const e = byId.get(only);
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
  for (const c of f.constraints ?? []) if (!constrain(c)) leave(String(c.constraintType ?? 'unknown').toLowerCase().replaceAll('_', ' '));
  if (left.size) notes.push(`not carried over: ${[...left].map(([what, n]) => (n > 1 ? `${n} × ${what}` : what)).join(', ')}`);
  const meeting = (ref: string) => {
    const p = at.get(ref);
    return p ? entities.filter((e) => !e.construction && ['start', 'end'].some((k) => at.has(`${e.id}.${k}`) && len(sub(at.get(`${e.id}.${k}`)!, p)) < 1e-4)).map((e) => e.id as number) : [];
  };
  return { sketch: { format: 'coreshape-sketch', version: 1, entities, constraints }, ids, refs, turned, meeting, notes };
}
