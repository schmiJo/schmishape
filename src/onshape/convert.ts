import { readExpression, tidy, type Amount } from './expression';
import { readQuery, type Packed } from './query';
import { convertSketch, param, type Json, type SketchResult } from './sketch';
import { scopeOfCopies } from '../features/copies';

export interface Note { feature: string; what: string }
export interface Converted {
  /** A Part Studio's document, as the kernel opens it. */
  text: string;
  notes: Note[];
  /** Features brought over, and how many there were. */
  done: number;
  total: number;
}

type Base = 'top' | 'front' | 'right';
const PLANES: Record<string, Base> = { 'Top.planeOp': 'top', 'Front.planeOp': 'front', 'Right.planeOp': 'right' };
/** Onshape's own short names for the planes every Part Studio starts with, where a query gives nothing else. */
const SHORT: Record<string, Base | 'origin'> = { JDC: 'top', JCC: 'front', JEC: 'right', IB: 'origin' };
/** Where each of the three planes runs through a sketch on another. */
const EDGE_ON: Record<Base, Partial<Record<Base, 'x_axis' | 'y_axis'>>> = {
  top: { right: 'y_axis', front: 'x_axis' },
  front: { right: 'y_axis', top: 'x_axis' },
  right: { front: 'y_axis', top: 'x_axis' },
};
const MODES: Record<string, string> = { NEW: 'new_body', ADD: 'add', REMOVE: 'remove', INTERSECT: 'intersect' };

class Cannot extends Error {}
const cannot = (why: string): never => { throw new Cannot(why); };

/** Older answers wrap everything in `{type, typeName, message}`. */
function unwrap(v: Json): Json {
  if (Array.isArray(v)) return v.map(unwrap);
  if (!v || typeof v !== 'object') return v;
  const from = v.message && v.typeName ? { btType: v.typeName, ...v.message } : v;
  return Object.fromEntries(Object.entries(from).map(([k, x]) => [k, unwrap(x)]));
}

interface Picked { string: string; ids: string[]; region?: string; says: Packed }

/** An area of a sketch as the kernel gives it: its name, how many others it's within, and the curves around it. */
export interface Area { id: string; depth: number; outer: Json[]; holes: Json[][] }
/** The areas a sketch makes with these values for its variables, or null if it can't be solved. */
export type Areas = (sketch: Json, values: Record<string, number>) => Promise<Area[] | null>;

/** A curve that an area runs along, and whether it's walked the way it was drawn. */
const along = (s: Json, turned: Set<number>) => {
  const kept = s.type === 'line' ? null : s.type === 'spline' ? s.t1 > s.t0 : s.a1 > s.a0;
  return { n: s.entity as number, way: kept === null ? null : kept !== turned.has(s.entity) };
};

/** The one area with these curves around it. Onshape gives each with 1 if it's walked as drawn, counter-clockwise round the area, or -1. */
function areaAround(areas: Area[], sketch: SketchResult, around: { n: number; way: number }[]): Area | null {
  const lines = new Map<number, Json>(sketch.sketch.entities.filter((e: Json) => e.type === 'line').map((e: Json) => [e.id, e]));
  const words = (loops: Json[][], ways: boolean) => [...new Set(loops.flat().map((s) => {
    let { n, way } = along(s, sketch.turned);
    const l = lines.get(n);
    if (way === null && l) way = (s.b[0] - s.a[0]) * (l.end[0] - l.start[0]) + (s.b[1] - s.a[1]) * (l.end[1] - l.start[1]) > 0;
    return ways ? `${n}${way ? '+' : '-'}` : `${n}`;
  }))].sort().join();
  for (const ways of [true, false]) {
    const wanted = [...new Set(around.map((x) => (ways ? `${x.n}${x.way > 0 ? '+' : '-'}` : `${x.n}`)))].sort().join();
    const fits = areas.filter((a) => words([a.outer], ways) === wanted || words([a.outer, ...a.holes], ways) === wanted);
    if (fits.length) return fits.length === 1 ? fits[0] : null;
  }
  return null;
}

/** Turns what Onshape's API gives for a Part Studio's features into a Part Studio here. */
export async function convertStudio(answer: string, areasOf: Areas): Promise<Converted> {
  let given: Json;
  try {
    given = unwrap(JSON.parse(answer));
  } catch {
    throw new Error('It isn’t JSON, or not all of it is here.');
  }
  if (!Array.isArray(given?.features)) throw new Error('It has no feature list. It has to be the answer to “getPartStudioFeatures”.');

  const notes: Note[] = [];
  const features: Json[] = [];
  const parameters: Json[] = [];
  const variables = new Map<string, number>();
  /** By Onshape's id for a feature: the kernel's number for it, and what it was. */
  const made = new Map<string, { id: number; type: string; sketch?: SketchResult; sketches?: string[]; opposite?: boolean; base?: Base }>();
  let next = 1;
  let done = 0;

  for (const f of given.features) {
    const name = f.name || f.featureType || 'Feature';
    const note = (what: string) => notes.push({ feature: name, what });

    const value = (id: string, otherwise?: number): Amount => {
      const p = param(f, id);
      const v = p?.expression ? readExpression(String(p.expression), variables) : null;
      if (v) return v;
      if (p?.expression) cannot(`“${p.expression}” can’t be worked out here`);
      return otherwise === undefined ? cannot(`it has no ${id}`) : { text: otherwise, value: otherwise };
    };
    const word = (id: string) => String(param(f, id)?.value ?? '');
    const on = (id: string) => param(f, id)?.value === true || param(f, id)?.value === 'true';
    const minus = (a: Amount): string | number => (typeof a.text === 'number' ? -a.text : `-(${a.text})`);
    const plus = (a: Amount, b: Amount): string | number => (typeof a.text === 'number' && typeof b.text === 'number' ? a.text + b.text : `${a.text} + ${b.text}`);

    const read = async (q: Json): Promise<Picked> => {
      const string = String(q.queryString ?? '');
      const region = q.featureId && String(q.btType).startsWith('BTMIndividualSketchRegionQuery') ? q.featureId : /qSketchRegion\(id \+ "([^"]+)"/.exec(string)?.[1];
      // A query of a kind that isn't known only means that its feature is left for picking again.
      const says = await readQuery(string).catch(() => null);
      return { string, ids: q.deterministicIds ?? [], region, says };
    };
    const picked = async (id: string) => Promise.all((param(f, id)?.queries ?? []).map(read));

    /** The feature that made something, by the first part of the operation's name. */
    const maker = (says: Json) => made.get(String(says?.operationId?.[0] ?? '').split('.')[0]);
    /** The sketch curves or points something was swept from. */
    const sources = (says: Json): { sketch: SketchResult; entity: string }[] => {
      const out: { sketch: SketchResult; entity: string }[] = [];
      for (const d of says?.disambiguationData ?? []) {
        for (const o of [...(d.originals ?? []), ...(d.derivedFrom ?? [])]) {
          const s = maker(o)?.sketch;
          if (s && o.sketchEntityId) out.push({ sketch: s, entity: o.sketchEntityId });
        }
      }
      return out;
    };
    /** The curves around a picked area of a sketch, or null if it isn't told by them. */
    const edgesAround = (says: Json, sketch: SketchResult): { n: number; way: number }[] | null => {
      const list: Json[] = (says?.disambiguationData ?? []).filter((d: Json) => d.disambiguationType === 'TOPOLOGY').flatMap((d: Json) => d.entities ?? []);
      const out = list.map((x) => {
        const [edge, way] = Array.isArray(x) ? x : [x, 1];
        return { n: sketch.ids.get((edge?.derivedFrom ?? edge)?.sketchEntityId) ?? 0, way: Number(way) };
      });
      return out.length && out.every((x) => x.n) ? out : null;
    };
    const planeOf = (p: Picked): Base | 'origin' | number | null => {
      const says = p.says as Json;
      const op = String(says?.operationId?.[0] ?? '');
      if (PLANES[op]) return PLANES[op];
      if (op.startsWith('Origin')) return 'origin';
      const by = maker(says);
      if (by?.type === 'plane') return by.id;
      const plain = /qCreatedBy\(makeId\("(Top|Front|Right|Origin)"\)/.exec(p.string)?.[1];
      if (plain) return plain.toLowerCase() as Base | 'origin';
      return says ? null : (SHORT[p.ids[0]] ?? null);
    };
    const cap = (says: Json, by: { id: number; opposite?: boolean }) => {
      const start = says.isStart === true || says.capType === 'START';
      // The kernel names an extrude's ends by where they are, and Onshape by which came first.
      return `f${by.id}:${start !== !!by.opposite ? 'start' : 'end'}`;
    };
    const faceOf = (p: Picked): string | null => {
      const says = p.says as Json;
      const by = maker(says);
      if (!by) return null;
      if (says.queryType === 'CAP_FACE') return cap(says, by);
      const [from, more] = sources(says);
      if (says.queryType !== 'SWEPT_FACE' || !from || more) return null;
      const n = from.sketch.ids.get(from.entity);
      return n ? `f${by.id}:side.${n}` : null;
    };
    const edgeOf = (p: Picked): Json | null => {
      const says = p.says as Json;
      const by = maker(says);
      const from = sources(says);
      if (!by || !from.length) return null;
      const side = (n: number | undefined) => (n ? `f${by.id}:side.${n}` : null);
      let pair: (string | null)[] = [];
      if (says.queryType === 'CAP_EDGE' && from.length === 1) pair = [cap(says, by), side(from[0].sketch.ids.get(from[0].entity))];
      else if (says.queryType === 'SWEPT_EDGE') {
        const { sketch } = from[0];
        // From a corner of the sketch, the edge is between the sides of the two curves that end there.
        const ends = sketch.refs.get(from[0].entity);
        const corner = ends?.includes('.') ? ends : null;
        const meet = corner ? sketch.meeting(corner) : from.map((s) => s.sketch.ids.get(s.entity) ?? 0);
        if (meet.length === 2) pair = meet.map(side);
      }
      return pair.length === 2 && pair.every(Boolean) ? { between: pair } : null;
    };
    const lineOf = (p: Picked): Json | null => {
      const says = p.says as Json;
      const by = maker(says);
      if (says?.queryType === 'SKETCH_ENTITY' && by?.sketch) {
        const n = by.sketch.ids.get(says.sketchEntityId);
        return n ? { sketch: by.id, line: n } : null;
      }
      const edge = edgeOf(p);
      if (edge) return { edge };
      const face = faceOf(p);
      return face && says.queryType === 'SWEPT_FACE' ? { axis_of: face } : null;
    };
    const every = async <T>(id: string, what: string, how: (p: Picked) => T | null): Promise<T[]> => {
      const list = (await picked(id)).map(how);
      if (!list.length || list.some((x) => x === null)) cannot(`its ${what} couldn’t be matched`);
      return list as T[];
    };
    const plane = (p: Picked): Json | null => {
      const x = planeOf(p);
      return x === 'origin' ? null : (x ?? faceOf(p));
    };
    const parts = (p: Picked): string | null => {
      const says = p.says as Json;
      const by = maker(says);
      return by && says.entityType === 'BODY' ? `f${by.id}` : null;
    };
    const scope = async (): Promise<Json> => {
      if (word('operationType') === 'NEW' || !param(f, 'booleanScope')?.queries?.length || on('defaultScope')) return {};
      return { bodies: await every('booleanScope', 'merge scope', parts) };
    };
    const push = (type: string, rest: Json, more: Partial<{ sketch: SketchResult; opposite: boolean; base: Base }> = {}) => {
      const id = next++;
      features.push({ id, name, type, ...(f.suppressed ? { suppressed: true } : {}), ...rest });
      if (!made.has(f.featureId)) made.set(f.featureId, { id, type, ...more });
      return id;
    };
    /** The sketch whose regions a feature takes. */
    const profile = async (): Promise<Json> => {
      const list = await picked('entities');
      const faces = list.map(faceOf);
      if (list.length && faces.every(Boolean)) return { faces };
      const from = new Set<number>();
      const one = new Set<string>();
      let whole = false, areas: Area[] | null = null;
      for (const p of list) {
        const s = p.region ? made.get(p.region) : maker(p.says);
        if (!s?.sketch) cannot('what it’s made from couldn’t be matched');
        from.add(s!.id);
        if (p.region) {
          whole = true;
          continue;
        }
        areas ??= await areasOf(s!.sketch!.sketch, Object.fromEntries(variables));
        const around = edgesAround(p.says, s!.sketch!);
        const area = areas && around && areaAround(areas, s!.sketch!, around);
        if (area) one.add(area.id);
        else {
          whole = true;
          note('takes the whole sketch. In Onshape it may take only some of its regions, so check it');
        }
      }
      if (from.size !== 1) cannot(from.size ? 'it takes regions from several sketches' : 'nothing is picked for it');
      const sketch = [...from][0];
      const usual = (areas ?? []).filter((a) => a.depth % 2 === 0);
      return whole || (usual.length === one.size && usual.every((a) => one.has(a.id))) ? { sketch } : { sketch, regions: [...one] };
    };

    try {
      switch (f.featureType) {
        case 'newSketch': {
          const [p] = await picked('sketchPlane');
          const where = p && planeOf(p);
          const face = p && where === null ? faceOf(p) : null;
          if (!where && !face) cannot('the plane or face it’s on couldn’t be matched');
          if (where === 'origin') cannot('it isn’t on a plane');
          const base = typeof where === 'string' ? (where as Base) : [...made.values()].find((m) => m.id === where)?.base;
          const queries = new Map<Json, Picked>();
          for (const c of f.constraints ?? []) for (const q of (c.parameters ?? []).flatMap((x: Json) => x.queries ?? [])) queries.set(q, await read(q));
          const s = convertSketch(f, variables, (q) => {
            const x = planeOf(queries.get(q)!);
            if (x === 'origin') return 'origin';
            return base && typeof x === 'string' ? (EDGE_ON[base][x as Base] ?? null) : null;
          });
          push('constrained_sketch', { plane: face ? { on_face: face } : { on_plane: where }, sketch: s.sketch }, { sketch: s });
          s.notes.forEach(note);
          break;
        }
        case 'assignVariable':
        case 'variable': {
          const key = word('name');
          if (word('mode') === 'MEASURED') cannot('it’s measured from the model');
          const kind = word('variableType').toLowerCase();
          const v = value(param(f, `${kind}Value`)?.expression ? `${kind}Value` : 'value');
          variables.set(key, v.value);
          parameters.push({ name: key, value: v.text });
          break;
        }
        case 'extrude': {
          if (word('bodyType') && word('bodyType') !== 'SOLID') cannot('it’s a surface or a thin wall');
          const mode = MODES[word('operationType')] ?? 'new_body';
          const from = await profile();
          const opposite = on('oppositeDirection');
          const rest = { ...from, mode, ...(await scope()) };
          const end = word('endBound') || 'BLIND';
          const both = on('symmetric') || end === 'SYMMETRIC';
          if (on('hasDraft')) note('its draft wasn’t carried over');
          if (end === 'BLIND' || end === 'SYMMETRIC') {
            const d = value('depth');
            if (both) push('extrude', { ...rest, start: typeof d.text === 'number' ? -d.text / 2 : `-(${d.text}) / 2`, length: d.text });
            else if (on('hasSecondDirection') && (word('secondDirectionBound') || 'BLIND') === 'BLIND') {
              const back = value('secondDirectionDepth');
              const [ahead, behind] = opposite ? [back, d] : [d, back];
              push('extrude', { ...rest, start: minus(behind), length: plus(ahead, behind) });
            } else push('extrude', { ...rest, length: d.text, ...(opposite ? { opposite } : {}) }, { opposite });
          } else if (end === 'THROUGH_ALL' || end === 'UP_TO_NEXT') {
            const way = end.toLowerCase();
            push('extrude', { ...rest, end: way, ...(opposite ? { opposite } : {}) }, { opposite });
            if (both || (on('hasSecondDirection') && word('secondDirectionBound') === end)) push('extrude', { ...rest, name: `${name} (other way)`, end: way, ...(opposite ? {} : { opposite: true }) });
          } else if (end === 'UP_TO_SURFACE' || end === 'UP_TO_FACE') {
            const [face] = await every('endBoundEntityFace', 'end', plane);
            push('extrude', { ...rest, end: { type: 'up_to_face', face }, ...(opposite ? { opposite } : {}) }, { opposite });
          } else cannot(`it ends ${end.toLowerCase().replaceAll('_', ' ')}`);
          break;
        }
        case 'thicken': {
          const from = await profile();
          const [a, b] = [value('thickness1', 0), value('thickness2', 0)];
          const mode = MODES[word('operationType')] ?? 'new_body';
          if (from.faces) push('thicken', { faces: from.faces, thickness: on('oppositeDirection') ? minus(a) : a.text, mode });
          else {
            const [ahead, behind] = on('oppositeDirection') ? [b, a] : [a, b];
            push('extrude', { ...from, start: behind.value ? minus(behind) : 0, length: plus(ahead, behind), mode, ...(await scope()) });
          }
          break;
        }
        case 'revolve': {
          if (word('bodyType') && word('bodyType') !== 'SOLID') cannot('it’s a surface or a thin wall');
          const [axis] = await every('axis', 'axis', lineOf);
          const kind = word('revolveType') || 'FULL';
          const full = kind === 'FULL' || on('fullRevolve');
          if (!full && kind !== 'ONE_DIRECTION') cannot('it turns both ways');
          const a = full ? { text: 360 } : value('angle');
          push('revolve', { ...(await profile()), axis, degrees: on('oppositeDirection') && !full ? minus(a as Amount) : a.text, mode: MODES[word('operationType')] ?? 'new_body', ...(await scope()) });
          break;
        }
        case 'fillet':
        case 'chamfer': {
          const round = f.featureType === 'fillet';
          const kind = round ? '' : word('chamferType');
          const edges = async (id: string) => (await picked(id)).map((p) => edgeOf(p) ?? (faceOf(p) ? { on_face: faceOf(p) } : null));
          const together = (l: Json[]) => (l.length > 1 ? { any: l } : l[0]);
          const list = await edges('entities');
          const matched = list.length > 0 && list.every(Boolean);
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
            size = { distance: first.text, distance2: second.text, ...(on('oppositeDirection') ? { flip: true } : {}) };
            const turned = await edges('directionOverrides');
            if (matched && turned.length && turned.every(Boolean)) size.flipped = together(turned as Json[]);
            else if (turned.length) note('has edges that go the other way round, which couldn’t be matched. Pick them again under “The other way round”');
            // Onshape's file says whether the sides are swapped, but nowhere which of them is the first to begin with.
            if (Math.abs(first.value - second.value) > 1e-9) note('has two distances, and Onshape doesn’t say which side has the first. Check it, and swap the two sides if they’re the wrong way round');
          } else {
            size = { distance: value('width').text };
            if (kind && kind !== 'EQUAL_OFFSETS') note('is an equal chamfer here, and wasn’t in Onshape');
          }
          const rest = { ...size, propagate: param(f, 'tangentPropagation')?.value !== false };
          if (matched) push(f.featureType, { edges: together(list as Json[]), ...rest });
          else {
            push(f.featureType, { edges: 'all', ...rest, suppressed: true });
            note('its edges couldn’t be matched, so it’s suppressed. Edit it, pick them again and unsuppress it');
          }
          break;
        }
        case 'shell':
          if (on('isHollow') || on('oppositeDirection')) cannot('it’s hollow, or goes outward');
          push('shell', { open: await every('entities', 'faces', faceOf), thickness: value('thickness').text });
          break;
        case 'cPlane': {
          if (word('cplaneType') !== 'OFFSET') cannot('only offset planes are carried over so far');
          const [from] = await every('entities', 'plane', plane);
          const d = value('offset', 0);
          const base = typeof from === 'string' && !from.includes(':') ? (from as Base) : undefined;
          push('plane', { plane_type: 'offset', plane: from, distance: on('oppositeDirection') ? minus(d) : d.text, ...(on('flipNormal') ? { flip: true } : {}) }, on('flipNormal') ? {} : { base });
          break;
        }
        case 'mirror':
        case 'linearPattern':
        case 'circularPattern': {
          const ids: string[] = param(f, 'instanceFunction')?.featureIds ?? [];
          const of = ids.map((x) => made.get(x)?.id);
          if (word('patternType') !== 'FEATURE' || !of.length || of.some((x) => !x)) cannot('only copies of features are carried over so far');
          const kept = scopeOfCopies(of as number[], features), scope = kept ? { bodies: kept } : {};
          if (f.featureType === 'mirror') push('mirror', { of, ...scope, plane: (await every('mirrorPlane', 'plane', plane))[0] });
          else if (f.featureType === 'linearPattern') {
            if (on('hasSecondDir') || on('isCentered')) cannot('it goes in two directions, or from the middle');
            const [direction] = await every('directionOne', 'direction', (p) => ({ top: [0, 0, 1], front: [0, -1, 0], right: [1, 0, 0] } as Json)[planeOf(p) as string] ?? lineOf(p));
            const d = value('distance');
            push('pattern', { of, ...scope, direction, count: value('instanceCount').text, spacing: on('oppositeDirection') ? minus(d) : d.text });
          } else {
            const [count, angle] = [value('instanceCount'), value('angle', 360)];
            if (Math.abs((on('equalSpace') ? angle.value : angle.value * count.value) - 360) > 1e-6) cannot('it doesn’t go all the way round');
            push('pattern', { of, ...scope, axis: (await every('axis', 'axis', lineOf))[0], count: count.text });
          }
          break;
        }
        case 'booleanBodies': {
          const operation = ({ UNION: 'union', SUBTRACTION: 'subtract', INTERSECTION: 'intersect' } as Json)[word('operationType') || 'UNION'];
          const tools = await every('tools', 'parts', parts);
          push('boolean', { operation, tools, ...(operation === 'subtract' ? { bodies: await every('targets', 'parts', parts) } : { bodies: [tools[0]] }), ...(on('keepTools') ? { keep_tools: true } : {}) });
          break;
        }
        default:
          cannot(`${String(f.featureType ?? 'this kind')} features aren’t carried over yet`);
      }
      done++;
    } catch (e) {
      if (!(e instanceof Cannot)) throw e;
      note(`was left out: ${e.message}`);
    }
  }
  return { text: JSON.stringify({ format: 'coreshape-document', version: 1, units: 'mm', next_id: next, parameters, features }), notes, done, total: given.features.length };
}
