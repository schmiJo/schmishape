import type { Json } from './sketch';

export type V3 = [number, number, number];
/** The engine the features are tried out in, one after the other, so that what a later one names can be looked up. */
export type Kernel = (name: string, args: Json) => Promise<{ ok: boolean; text: string }>;

export interface Face {
  name: string; key: string; body: string; surface: string; center: V3; normal?: V3; radius?: number; axis?: { point: V3; direction: V3 };
  /** The sketch curves it was swept from, each as `sketch/curve`. */
  from: Set<string>;
}
export interface Edge { select: Json; body: string; curve: string; start?: V3; end?: V3; midpoint: V3; center?: V3; radius?: number; axis?: V3; length: number; start_vertex?: Json; end_vertex?: Json; faces: Face[]; from: Set<string> }
export interface Corner { vertex: Json; at: V3; body: string; from: Set<string> }
export interface Frame { origin: V3; normal: V3; x: V3; y: V3 }

export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const minus = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const size = (a: V3) => Math.hypot(...a);
export const times = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const plus = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const crossed = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3) => times(a, 1 / size(a));
const clean = (a: V3): V3 => a.map((v) => (Math.abs(v) < 1e-12 ? 0 : Math.abs(v - Math.round(v)) < 1e-12 ? Math.round(v) : v)) as V3;

/**
 * Where a sketch on a flat face has its origin and which way its x goes, in Onshape and here: the world's origin seen
 * along the face, with x along the world's on a level face, and on any other level, to the right as you look at it.
 */
export function frameOn(point: V3, normal: V3): Frame {
  const n = clean(unit(normal));
  const x = clean(Math.abs(n[2]) > Math.SQRT1_2 ? unit(minus([1, 0, 0], times(n, n[0]))) : unit([-n[1], n[0], 0]));
  return { origin: clean(times(n, dot(point, n))), normal: n, x, y: clean(crossed(n, x)) };
}
/** A place in space as a sketch in this frame has it, and how far off its plane it is. */
export const into = (f: Frame, p: V3): [number, number, number] => {
  const d = minus(p, f.origin);
  return [dot(d, f.x), dot(d, f.y), dot(d, f.normal)];
};
export const outOf = (f: Frame, [u, v]: [number, number]): V3 => plus(f.origin, plus(times(f.x, u), times(f.y, v)));

/** Whether a place in a sketch is on this line, arc or circle. */
function runsThrough(g: Json, [u, v]: [number, number]): boolean {
  if (g?.start && g.end && !g.center) {
    const [dx, dy] = [g.end[0] - g.start[0], g.end[1] - g.start[1]], l = Math.hypot(dx, dy) || 1, [px, py] = [u - g.start[0], v - g.start[1]], along = (px * dx + py * dy) / l;
    return Math.abs(px * dy - py * dx) / l < 1e-4 && along > -1e-4 && along < l + 1e-4;
  }
  return !!g?.center && Math.abs(Math.hypot(u - g.center[0], v - g.center[1]) - (g.radius ?? Math.hypot(g.start[0] - g.center[0], g.start[1] - g.center[1]))) < 1e-4;
}
/** `f2:side.3@f5.1` is `f2:side.3`, in copy 1 of f5. */
export const copiesIn = (key: string) => [...key.replace(/[[{].*[\]}]/g, '').matchAll(/@f(\d+)\.(\d+)/g)].map((m) => ({ by: Number(m[1]), number: Number(m[2]) }));
/** A face's name without what tells it from the other pieces of the same one, which is given in braces: `f2:side.3[f1:end]{f4:side.1}`. */
const whole = (key: string) => {
  let out = '', deep = 0, square = 0;
  for (const c of key) {
    if (!deep) square += c === '[' ? 1 : c === ']' ? -1 : 0;
    if (c === '{' && !square) deep++;
    if (!deep) out += c;
    if (c === '}' && deep) deep--;
  }
  return out;
};
/** What a face was made from, as its name has it in square brackets. */
export const partsOf = (key: string) => /\[(.*)\]/.exec(whole(key))?.[1].split('|') ?? [];
/** Whether a face was made from others of the model, as a shell's inside is. */
export const isMadeFrom = (key: string) => partsOf(key).length > 0;
export const madeBy = (name: string) => Number(/^f(\d+)/.exec(name)?.[1] ?? 0);
export const isCap = (name: string) => /^f\d+:(start|end)$/.test(name);

/** Whether the two faces beside an edge run on into each other there, as a round wall does into a flat one. */
export function isSmooth(e: Edge): boolean {
  if (e.faces.length !== 2) return false;
  const ways = e.faces.map((f): V3 | null => {
    if (f.surface === 'plane') return f.normal ?? null;
    if (f.surface !== 'cylinder' || !f.axis) return null;
    const d = minus(e.midpoint, f.axis.point), out = minus(d, times(f.axis.direction, dot(d, f.axis.direction)));
    return size(out) > 1e-9 ? times(out, 1 / size(out)) : null;
  });
  return !!ways[0] && !!ways[1] && size(crossed(ways[0], ways[1])) < 1e-5;
}

/** The model as it has been built so far. What it lists is asked for once for each step. */
export class Model {
  features: Json[] = [];
  /** What the engine said of features that failed, which is never shown. */
  refusals: { feature: string; why: string }[] = [];
  /** The sketches each feature takes its areas from, in order. */
  readonly profiles = new Map<number, number[]>();
  /** Curves that a wall is from as well, where a loft became an extrude: those of its second section. */
  readonly also = new Map<string, string[]>();
  /** Every face there has been, as it was first and as it was last. */
  private readonly past = new Map<string, Face>();
  private faceList: Promise<Face[]> | null = null;
  private edgeList: Promise<Edge[]> | null = null;
  private cornerList: Promise<Corner[]> | null = null;
  private bodyList: Promise<string[]> | null = null;
  private frames: Promise<Map<Json, Frame>> | null = null;

  constructor(private readonly kernel: Kernel) {}

  async ask(name: string, args: Json = {}): Promise<Json | null> {
    const r = await this.kernel(name, args);
    if (!r.ok) return null;
    try { return JSON.parse(r.text); } catch { return null; }
  }
  start = () => this.kernel('document_new', {});
  parameter = async (name: string, value: Json) => (await this.kernel('parameter_set', { name, value })).ok;

  /** Adds a feature, or says why it can't be built, in which case it's kept suppressed. */
  async add(feature: Json): Promise<string | null> {
    const { id, name, suppressed, ...rest } = feature;
    await this.remember();
    const r = await this.kernel('feature_add', { id, name, feature: rest, mass: false });
    let why: string | null = null;
    if (!r.ok) why = r.text;
    // One that's to be suppressed is only kept for its settings.
    else if (suppressed) await this.kernel('feature_suppress', { id, suppressed: true });
    else {
      const last = JSON.parse(r.text.slice(r.text.indexOf('{'))).features.find((f: Json) => f.id === id);
      if (last?.error || last?.state === 'failed') why = String(last.error?.message ?? last.error ?? 'failed');
      if (why) await this.kernel('feature_suppress', { id, suppressed: true });
    }
    // One that couldn't even be read isn't in the engine's history, and is written into the document all the same.
    if (r.ok) this.features.push(why ? { ...feature, suppressed: true } : feature);
    this.bodyList = this.faceList = this.edgeList = this.cornerList = this.frames = null;
    if (why) this.refusals.push({ feature: name, why });
    return why;
  }
  async drop(id: number) {
    if ((await this.kernel('feature_delete', { id })).ok) this.features = this.features.filter((f) => f.id !== id);
    this.bodyList = this.faceList = this.edgeList = this.cornerList = this.frames = null;
  }

  /** Where a sketch's point is in space, by the name constraints have for it. */
  pointOf(frame: Frame, sketch: Json, ref: string): V3 | null {
    const [id, which] = ref.split('.'), e = sketch.entities.find((x: Json) => `${x.id}` === id), g = e?.type === 'projected' ? e.geometry : e;
    const p = g?.[which ?? 'at'];
    return Array.isArray(p) ? outOf(frame, p as [number, number]) : null;
  }

  /** A sketch as its constraints put it. Those that can't all be met are left out, and if nothing helps, all of them. */
  async solve(sketch: Json, context: Json, parameters: Json): Promise<{ sketch: Json; dropped: Json[] }> {
    const dropped: Json[] = [];
    let now = sketch;
    const one = async (s: Json) => {
      const r = await this.kernel('sketch_solve', { sketch: s, context, parameters });
      try { return { ok: r.ok, says: JSON.parse(r.text) as Json }; } catch { return { ok: false, says: null as Json }; }
    };
    const without = (s: Json, ids: number[]) => ({ ...s, constraints: s.constraints.filter((c: Json) => !ids.includes(c.id)) });
    for (let tries = 0; tries < 12; tries++) {
      const r = await one(now);
      if (r.ok) return { sketch: r.says.sketch, dropped };
      const among: Json[] = now.constraints.filter((c: Json) => (r.says?.constraints ?? []).includes(c.id));
      if (!among.length) break;
      // A place that's only held goes first, then what holds to something outside, then a constraint, and a dimension last,
      // since it's what was asked for.
      const outside = new Set(now.entities.filter((e: Json) => e.type === 'projected').map((e: Json) => `${e.id}`));
      const rank = (c: Json) => (c.type === 'fix' ? 0 : c.value !== undefined ? 3 : [c.a, c.b, c.about, c.point, c.line].some((x) => outside.has(String(x))) ? 1 : 2);
      among.sort((a, b) => rank(a) - rank(b) || b.id - a.id);
      let left: Json | null = null;
      for (const c of among.slice(0, 12)) if ((await one(without(now, [c.id]))).ok) { left = c; break; }
      left ??= among[0];
      dropped.push(left);
      now = without(now, [left!.id]);
    }
    const r = await one({ ...sketch, constraints: [] });
    return { sketch: r.ok ? r.says.sketch : { ...sketch, constraints: [] }, dropped: sketch.constraints };
  }

  /** Whether two curves of a sketch, each as `sketch/curve`, lie on one line or circle. */
  along(a: string, b: string): boolean {
    const [s, m] = a.split('/'), [t, n] = b.split('/');
    if (s !== t) return false;
    const all: Json[] = this.features.find((f) => f.id === Number(s))?.sketch?.entities ?? [];
    const [p, q] = [m, n].map((x) => { const e = all.find((y) => `${y.id}` === x); return e?.type === 'projected' ? e.geometry : e; });
    if (!p || !q) return false;
    if (p.center && q.center) return Math.hypot(p.center[0] - q.center[0], p.center[1] - q.center[1]) < 1e-6 && Math.abs(p.radius - q.radius) < 1e-6;
    if (!p.start || !q.start || p.center || q.center) return false;
    const [dx, dy] = [p.end[0] - p.start[0], p.end[1] - p.start[1]], l = Math.hypot(dx, dy);
    return l > 0 && [q.start, q.end].every((c) => Math.abs(dx * (c[1] - p.start[1]) - dy * (c[0] - p.start[0])) / l < 1e-6);
  }

  /** Where each sketch is, as it was brought over: its own plane may only say which one it's on. */
  readonly placedAt = new Map<number, Frame>();
  private frameOf(sketch: number): Frame | null {
    const p = this.features.find((x) => x.id === sketch)?.plane;
    if ([p?.origin, p?.x, p?.z].every((v) => Array.isArray(v))) return { origin: p.origin, normal: p.z, x: p.x, y: crossed(p.z, p.x) };
    return this.placedAt.get(sketch) ?? null;
  }
  normalOf = (sketch: string): V3 | null => this.frameOf(Number(sketch))?.normal ?? null;
  /** Where a sketch's curve has its two ends in space. */
  endsOf(curve: string): V3[] | null {
    const [s, m] = curve.split('/'), f = this.features.find((x) => x.id === Number(s));
    const e = f?.sketch?.entities?.find((x: Json) => `${x.id}` === m), g = e?.type === 'projected' ? e.geometry : e;
    if (!g?.start || !g.end || g.center) return null;
    const frame = this.frameOf(Number(s));
    if (!frame) return null;
    return [outOf(frame, g.start), outOf(frame, g.end)];
  }
  /** Whether a face goes back to this curve: by its name, or as the flat face the curve lies in, when what was made from it became part of that. */
  holds(face: Face, curve: string): boolean {
    if (face.from.has(curve)) return true;
    const ends = this.endsOf(curve);
    if (!ends) return false;
    const was = partsOf(face.key).map((k) => this.past.get(k)).filter(Boolean) as Face[];
    return [face, ...was].some((f) => f.surface === 'plane' && f.normal && ends.every((e) => Math.abs(dot(f.normal!, minus(e, f.center))) < 1e-5));
  }
  /** The features behind a face: the one that made it, and those that made what it was made from. */
  private lineage(key: string, seen = new Set<string>()): Set<number> {
    const out = new Set([madeBy(key)]);
    if (seen.has(key)) return out;
    seen.add(key);
    const was = this.past.get(key) ?? this.gone().find((f) => f.name === key.replace(/[@~#{[].*$/, ''));
    for (const k of [...partsOf(key), ...(was && was.key !== key ? [was.key] : [])]) this.lineage(k, seen).forEach((n) => out.add(n));
    return out;
  }
  /** Of these walls, the ones along a loft, if that's what the name gives: the curves round the face a loft ends on, all together. */
  alongLoft(walls: Face[], wanted: Set<string>): Face[] {
    for (const f of this.features) {
      if (f.type !== 'loft' || f.suppressed) continue;
      for (const part of f.sections ?? []) {
        const on = this.features.find((x) => x.id === (part?.sketch ?? part));
        if (!on?.plane?.on_face || on.sketch?.entities?.length) continue;
        // By now it may have lost some of its own curves to what it was joined to.
        const round = this.gone().find((x) => x.key === on.plane.on_face || x.name === on.plane.on_face);
        if (!round || wanted.size < 3 || round.from.size < 2 || ![...round.from].every((w) => wanted.has(w))) continue;
        const along = walls.filter((w) => partsOf(w.key).some((k) => !isCap(k.replace(/[@~#{[].*$/, '')) && this.lineage(k).has(f.id)));
        if (along.length) return along;
      }
    }
    return [];
  }
  /** What a loft's wall is called after in the section it starts from, given with the curves beside it: that one alone. For an edge between two walls, both. */
  lofted(wanted: Set<string>, edge = false): string[] | null {
    for (const f of this.features) {
      if (f.type !== 'loft' || f.suppressed) continue;
      for (const part of f.sections ?? []) {
        const id = part?.sketch ?? part, own = [...wanted].filter((w) => w.startsWith(`${id}/`));
        if (own.length === wanted.size) continue;
        if (edge && own.length === 2) return own;
        if (edge || own.length !== 3) continue;
        const ends = own.map((c) => this.endsOf(c));
        const meet = (a: V3[] | null, b: V3[] | null) => !!a && !!b && a.some((x) => b.some((y) => size(minus(x, y)) < 1e-4));
        const middle = own.filter((_, i) => ends.every((e, j) => j === i || meet(ends[i], e)));
        if (middle.length === 1) return middle;
      }
    }
    return null;
  }

  /** Notes for a loft which curves of its other sections each wall ends on, as its walls are called after the first section only. */
  async follow(id: number, sections: { id: number; frame: Frame; solved: Json }[]) {
    const own = (f: Face) => madeBy(f.name) === id;
    for (const e of await this.edges()) {
      const wall = e.faces.find((f) => own(f) && !isCap(f.name)), cap = e.faces.find((f) => own(f) && isCap(f.name));
      if (!wall || !cap) continue;
      for (const s of sections) {
        const [u, v, off] = into(s.frame, e.midpoint);
        if (Math.abs(off) > 1e-4) continue;
        for (const x of s.solved.entities as Json[]) {
          const g = x.type === 'projected' ? x.geometry : x;
          if (x.construction || !runsThrough(g, [u, v])) continue;
          const has = this.also.get(wall.name) ?? [], name = `${s.id}/${x.id}`;
          if (!has.includes(name)) this.also.set(wall.name, [...has, name]);
        }
      }
    }
    this.faceList = this.edgeList = this.cornerList = null;
  }

  private async remember() {
    for (const f of await this.faces()) this.past.set(f.key, f);
  }
  /** Faces there were once, each as it was last. */
  gone = () => [...this.past.values()];

  /** The curves behind a face's name. */
  private behind(name: string, key: string, seen: Set<string>): string[] {
    if (seen.has(name + key)) return [];
    seen.add(name + key);
    const by = madeBy(name), on = this.profiles.get(by) ?? [];
    const side = /:(?:inner\.)?(?:region\.(\d+)\.)?(?:hole\.\d+\.)?side\.(\d+)$/.exec(name);
    if (side && on.length) return [`${on[Number(side[1] ?? 0)] ?? on[0]}/${side[2]}`];
    const other = /sketch_wall\.\d+\[f(\d+):side\.(\d+)/.exec(key);
    if (other) return [`${other[1]}/${other[2]}`];
    const known = partsOf(key).map((k) => {
      const plain = k.replace(/[@~#{[].*$/, '');
      const was = this.past.get(k) ?? [...this.past.values()].find((f) => f.key === k || f.name === plain);
      return { cap: isCap(plain), from: was ? [...was.from] : this.behind(plain, k, seen) };
    });
    // Along an end of an extrude an edge is its side's, and between two sides it's of both.
    const sides = known.filter((k) => !k.cap);
    return (sides.length && known.length > 1 ? sides : known).flatMap((k) => k.from);
  }

  faces(): Promise<Face[]> {
    return (this.faceList ??= this.ask('faces_list').then(async (list) => {
      const one = await this.only();
      const faces: Face[] = (list ?? []).map((f: Json) => ({ body: one, ...f, from: new Set<string>() }));
      for (const f of faces) for (const x of [...this.behind(f.name, f.key, new Set()), ...(this.also.get(f.name) ?? [])]) f.from.add(x);
      const edges = faces.some((f) => isCap(f.name)) ? await this.edgesOf(faces) : [];
      for (const f of faces) {
        if (!isCap(f.name)) continue;
        const was = this.past.get(f.key.replace(/@f\d+\.\d+/g, ''));
        if (was?.from.size) { was.from.forEach((x) => f.from.add(x)); continue; }
        for (const e of edges) if (e.faces.includes(f)) for (const o of e.faces) if (o !== f && madeBy(o.name) === madeBy(f.name)) o.from.forEach((x) => f.from.add(x));
        // Its own sides may all have gone on into those of an earlier feature.
        if (!f.from.size) for (const e of edges) if (e.faces.includes(f)) for (const o of e.faces) if (o !== f && !isCap(o.name)) o.from.forEach((x) => f.from.add(x));
      }
      return faces;
    }));
  }

  private raw: { faces: Face[]; edges: Edge[] } | null = null;
  private async edgesOf(faces: Face[]): Promise<Edge[]> {
    if (this.raw?.faces === faces) return this.raw.edges;
    const one = await this.only(), list: Json[] = ((await this.ask('edges_list')) ?? []).map((e: Json) => ({ body: one, ...e }));
    const named = (body: string, k: Json) => faces.filter((f) => f.body === body && (f.key === k || f.name === k));
    // Several faces may have one name. The edge is of the one it lies in, and of those in one plane of the nearest.
    const at = (l: Face[], p: V3) => {
      if (l.length < 2 || !p) return l[0];
      const on = l.filter((f) => f.surface !== 'plane' || !f.normal || Math.abs(dot(minus(p, f.center), f.normal)) < 1e-3), far = (f: Face) => size(minus(f.center, p));
      return (on.length ? on : l).reduce((x, f) => (far(f) < far(x) ? f : x));
    };
    const edges = list.map((e) => {
      const near = (Array.isArray(e.select?.between) ? e.select.between : []).map((k: Json) => at(named(e.body, k), e.midpoint)).filter(Boolean) as Face[];
      // A round one comes without its axis, which half a circle has all the same, and a whole one has from the face it's round.
      const arm = e.curve === 'circle' && !e.axis && e.center && e.start ? crossed(minus(e.start, e.center), minus(e.midpoint, e.center)) : null;
      const axis = e.axis ?? (arm && size(arm) > 1e-9 ? unit(arm) : e.curve === 'circle' ? near.map((f) => f.axis?.direction ?? f.normal).find(Boolean) : undefined);
      return { ...e, ...(axis ? { axis } : {}), faces: near, from: new Set<string>() } as Edge;
    });
    this.raw = { faces, edges };
    return edges;
  }
  edges(): Promise<Edge[]> {
    return (this.edgeList ??= this.faces().then((f) => this.edgesOf(f)).then((edges) => {
      for (const e of edges) {
        const sides = e.faces.filter((f) => !isCap(f.name));
        for (const f of sides.length ? sides : e.faces) f.from.forEach((x) => e.from.add(x));
      }
      return edges;
    }));
  }
  corners(): Promise<Corner[]> {
    return (this.cornerList ??= Promise.all([this.faces(), this.ask('vertices_list'), this.only()]).then(([faces, list, one]) => (list ?? []).map((given: Json) => {
      const v = { body: one, ...given };
      const from = new Set<string>();
      for (const k of v.vertex?.faces ?? []) {
        const f = faces.find((x) => x.body === v.body && (x.key === k || x.name === k));
        if (f && !isCap(f.name)) f.from.forEach((x) => from.add(x));
      }
      return { ...v, from };
    })));
  }
  bodies(): Promise<string[]> {
    return (this.bodyList ??= this.ask('bodies_list').then((l) => (l ?? []).map((b: Json) => b.body)));
  }
  /** The only part, as the lists leave its name out. */
  private only = async () => { const l = await this.bodies(); return l.length === 1 ? l[0] : ''; };
  /** Where a plane or a sketch is, by the engine's number for it or by name for the first three. */
  async frame(of: Json): Promise<Frame | null> {
    this.frames ??= this.ask('planes_list').then((list) => new Map((list ?? []).filter((p: Json) => p.origin).map((p: Json) => [p.id ?? p.plane, { origin: p.origin, normal: p.normal, x: p.x, y: p.y }])));
    return (await this.frames).get(of) ?? null;
  }
}
