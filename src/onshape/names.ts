import { copiesIn, dot, isCap, isMadeFrom, madeBy, minus, partsOf, size, type Corner, type Edge, type Face, type Model, type V3 } from './model';
import type { Json, SketchResult } from './sketch';

/** What an Onshape feature became here. */
export interface Made { id: number; type: string; sketch?: SketchResult; /** The way an extrude goes, as the ends are named by where they are. */ opposite?: boolean; /** The bodies of a split that lie behind what cut it, and what they were pieces of. */ back?: Map<string, string>; /** A hole's places, each `sketch/point`. */ places?: string[]; from?: Set<string> }

/** What was found, and whether it's the only one that fits. */
export interface Found<T> { all: T[]; sure: boolean }
const NONE = { all: [], sure: false };

/** Finds the faces, edges and bodies that Onshape's names mean, in the model as it is when they're used. */
export class Names {
  /** Which body here each of Onshape's own short ids for one is. */
  readonly bodyIds = new Map<string, string>();
  /** The ones of those that can't be any other body. */
  readonly certain = new Set<string>();
  private doubt = false;

  constructor(private readonly model: Model, private readonly made: Map<string, Made>) {}

  maker = (q: Json): Made | undefined => this.made.get(String(q?.operationId?.[0] ?? '').split('.')[0]);

  /** Every sketch curve a name goes back to, each as `sketch/curve`. */
  sources(q: Json): Set<string> {
    const out = new Set<string>();
    const walk = (x: Json) => {
      if (Array.isArray(x)) return x.forEach(walk);
      if (!x || typeof x !== 'object') return;
      if (x.queryType === 'SKETCH_ENTITY') {
        const s = this.maker(x);
        const n = s?.sketch?.ids.get(x.sketchEntityId);
        if (s && n) return void out.add(`${s.id}/${n}`);
        // A corner of a sketch is where these curves end.
        const ends = s?.sketch?.refs.get(x.sketchEntityId);
        if (s && ends?.includes('.')) for (const m of s.sketch!.meeting(ends)) out.add(`${s.id}/${m}`);
        return;
      }
      if (x.derivedFrom) walk(x.derivedFrom);
      for (const d of x.disambiguationData ?? []) {
        if (d.disambiguationType === 'ORIGINAL_DEPENDENCY') walk(d.originals);
        else if (x.queryType === 'IMPRINT' && d.disambiguationType === 'TOPOLOGY') walk(d.entities);
      }
    };
    const told = (q?.disambiguationData ?? []).some((d: Json) => d.originals?.length);
    for (const d of q?.disambiguationData ?? []) {
      // Which piece it is of what it was made from is another question.
      if (told && !d.originals) continue;
      if (d.disambiguationType === 'ORIGINAL_DEPENDENCY' || d.originals) walk(d.originals ?? []);
      if (d.disambiguationType !== 'TOPOLOGY' && !Array.isArray(d.derivedFrom)) continue;
      if (d.derivedFrom && !d.originals) walk(d.derivedFrom);
    }
    return out;
  }

  /** The ones whose curves are most nearly these. */
  private closest<T extends { from: Set<string> }>(all: T[], wanted: Set<string>): Found<T> {
    if (!all.length || !wanted.size) return { all, sure: all.length === 1 };
    const score = (x: T) => {
      let both = 0;
      for (const v of x.from) if (wanted.has(v)) both++;
      return both / (x.from.size + wanted.size - both || 1);
    };
    const best = Math.max(...all.map(score));
    if (best <= 0) return NONE;
    let top = all.filter((x) => score(x) > best - 1e-9);
    if (top.length > 1) {
      // Curves that go on along one another make one face, which is called after only one of them here.
      const covers = (x: T) => [...wanted].filter((w) => x.from.has(w) || [...x.from].some((v) => this.model.along(v, w))).length;
      const most = Math.max(...top.map(covers));
      top = top.filter((x) => covers(x) === most);
      if (top.length === 1 && most === wanted.size) return { all: top, sure: true };
    }
    return { all: top, sure: best > 0.999 || top.length === 1 };
  }

  private inCopy = (key: string, copies: { by: number; number: number }[]) => {
    const has = copiesIn(key);
    return copies.every((c) => has.some((h) => h.by === c.by && h.number === c.number)) && has.every((h) => h.number === 0 || copies.some((c) => c.by === h.by && c.number === h.number));
  };

  /** Of walls that fit a name as well as each other, those with no neighbours it leaves out: a loft's walls are named with the curves of the ones beside them. */
  private async beside<T extends Face | Edge>(found: Found<T>, wanted: Set<string>): Promise<Found<T>> {
    if (found.all.length < 2 || wanted.size < 3) return found;
    const of = new Set([...wanted].map((w) => w.split('/')[0])), edges = await this.model.edges();
    const stray = (x: T) => {
      const walls = 'select' in x ? (x as Edge).faces.filter((f) => !isCap(f.name)) : [x as Face];
      const near = walls.flatMap((w) => edges.filter((e) => e.faces.includes(w)).flatMap((e) => e.faces)).filter((f) => !isCap(f.name) && madeBy(f.name) === madeBy(walls[0].name));
      return new Set(near.flatMap((f) => [...f.from]).filter((c) => of.has(c.split('/')[0]) && !wanted.has(c))).size;
    };
    const marks = found.all.map(stray), least = Math.min(...marks), top = found.all.filter((_, i) => marks[i] === least);
    return top.length < found.all.length ? { all: top, sure: top.length === 1 } : found;
  }

  /** The faces of the model that a name means. Where they've been joined to others since, it's those they lie in. */
  async faces(q: Json, copies: { by: number; number: number }[] = []): Promise<Found<Face>> {
    if (!q || typeof q !== 'object') return NONE;
    const live = await this.model.faces();
    const by = this.maker(q);
    switch (q.queryType) {
      case 'MERGE': {
        const found = await Promise.all([q.derivedFrom ?? []].flat().map((d: Json) => this.faces(d, copies)));
        // They're all in one face now, or in pieces of one, so what most of them come to is meant.
        const told = found.filter((f) => f.all.length), all = [...new Set(told.flatMap((f) => f.all))];
        const votes = all.map((x) => told.filter((f) => f.all.some((y) => sameSurface(x, y))).reduce((n, f) => n + (f.sure ? 1 : 0.1), 0)), most = Math.max(0, ...votes);
        const top = all.filter((_, i) => votes[i] > most - 1e-9);
        return { all: top, sure: top.length > 0 && told.some((f) => f.sure) && (told.length < 2 || top.every((x) => x === top[0] || sameSurface(x, top[0]))) };
      }
      case 'COPY': {
        const number = Number(q.instanceName);
        const more = by && ['mirror', 'pattern'].includes(by.type) && Number.isFinite(number) ? [...copies, { by: by.id, number }] : copies;
        return this.faces([q.derivedFrom].flat()[0], more);
      }
      case 'SPLIT_SURFACE_INTERSECT': {
        // The cut that a split left, on the piece that's meant.
        if (!by) return NONE;
        const cut = live.filter((x) => madeBy(x.name) === by.id), side = by.back ? cut.filter((x) => by.back!.has(x.body) === (q.isFromBackBody === true)) : cut;
        const beside = await Promise.all([q.derivedFrom ?? []].flat().map((d: Json) => this.faces(d, copies)));
        const edges = await this.model.edges();
        const fit = side.filter((x) => beside.every((l) => !l.all.length || l.all.some((y) => edges.some((e) => e.faces.includes(x) && e.faces.includes(y)))));
        const all = fit.length ? fit : side;
        return { all, sure: all.length === 1 };
      }
      case 'SPLIT': {
        let f = await this.faces([q.derivedFrom].flat()[0], copies);
        if (by?.back && f.all.length > 1) {
          const side = f.all.filter((x) => by.back!.has(x.body) === (q.isFromBackBody === true));
          if (side.length) f = { all: side, sure: f.sure };
        }
        const beside = (q.disambiguationData ?? []).filter((d: Json) => d.disambiguationType === 'TOPOLOGY').flatMap((d: Json) => d.entities ?? []);
        if (f.all.length > 1 && beside.length) {
          const near = (await Promise.all(beside.map((e: Json) => this.faces(Array.isArray(e) ? e[0] : e)))).map((x) => x.all);
          const edges = await this.model.edges();
          const score = (x: Face) => near.filter((l) => l.some((y: Face) => edges.some((e) => e.faces.includes(x) && e.faces.includes(y)))).length;
          const best = Math.max(...f.all.map(score)), top = f.all.filter((x) => score(x) === best);
          return { all: top, sure: top.length === 1 };
        }
        return f;
      }
    }
    if (!by) return NONE;
    const wanted = this.sources(q);
    const fits = (f: Face) => {
      if (madeBy(f.name) !== by.id) return false;
      if (q.queryType === 'CAP_FACE') {
        const start = q.isStart === true || q.capType === 'START';
        // An extrude's ends are named here by where they are, and in Onshape by which came first.
        return f.name === `f${by.id}:${start !== !!by.opposite ? 'start' : 'end'}`;
      }
      if (q.queryType === 'SWEPT_FACE') return !isCap(f.name);
      if (q.queryType === 'OFFSET_FACE') return true;
      // What a fillet or chamfer put in the place of an edge.
      if (q.queryType === 'BLEND_FACE') return true;
      if (q.queryType === 'HOLE_FACE') return f.name.startsWith(`f${by.id}:${q.faceName === 'shaft' ? 'bore' : ''}`);
      return false;
    };
    const pick = (list: Face[]): Found<Face> => {
      let all = list.filter((f) => fits(f) && this.inCopy(f.key, copies));
      if (q.queryType === 'HOLE_FACE') {
        const at = this.holeOf(q, by);
        if (at >= 0) all = all.filter((f) => f.name.endsWith(`.${at}`));
        return { all, sure: all.length > 0 };
      }
      const wall = q.queryType === 'CAP_FACE' ? null : this.model.lofted(wanted);
      if (wall) {
        const held = all.filter((f) => !isCap(f.name) && this.model.holds(f, wall[0]));
        if (held.length) return { all: held, sure: held.length === 1 || held.every((f) => sameSurface(f, held[0])) };
      }
      if (q.queryType === 'SWEPT_FACE' && !all.some((f) => f.from.size === wanted.size && [...wanted].every((w) => f.from.has(w)))) {
        const along = this.model.alongLoft(all, wanted);
        // It's worked out and not named, so it's to be checked.
        if (along.length) return { all: along, sure: false };
      }
      const found = this.closest(all, wanted);
      // An end that a shell went along is said with it.
      if (q.queryType === 'OFFSET_FACE') {
        const capped = (x: Json): Json => (x?.queryType === 'CAP_FACE' ? x : [x?.derivedFrom ?? []].flat().map(capped).find(Boolean));
        const cap = (q.disambiguationData ?? []).filter((d: Json) => d.disambiguationType === 'TRUE_DEPENDENCY').flatMap((d: Json) => [d.derivedFrom ?? []].flat()).map(capped).find(Boolean), of = cap && this.maker(cap);
        const end = of && `f${of.id}:${(cap.isStart === true || cap.capType === 'START') !== !!of.opposite ? 'start' : 'end'}`;
        const along = end ? all.filter((f) => f.key.includes(`[${end}`)) : [];
        // It's worked out and not named, so it's to be checked.
        if (along.length) return { all: along, sure: false };
      }
      // Two ends that are called alike can't be told apart.
      const ends = q.queryType === 'OFFSET_FACE' && found.all.length === 1 && isCap(found.all[0].name) ? all.filter((f) => isCap(f.name) && [...wanted].every((w) => f.from.has(w))) : [];
      return ends.length > 1 ? { all: ends, sure: false } : found;
    };
    /** Of the pieces that one curve's wall is in, the one between the walls of these others. */
    const piece = async (f: Found<Face>): Promise<Found<Face>> => {
      const ends = (q.disambiguationData ?? []).filter((d: Json) => !d.originals).flatMap((d: Json) => [d.derivedFrom ?? []].flat()).flatMap((d: Json) => (d.disambiguationData ?? []).flatMap((x: Json) => x.entities ?? []));
      if (f.all.length < 2 || !ends.length) return f;
      const near = ends.map((e: Json) => { const out = new Set<string>(); for (const x of [(Array.isArray(e) ? e[0] : e)?.derivedFrom ?? []].flat()) for (const s of this.sources({ disambiguationData: [{ originals: [x] }] })) if (!wanted.has(s)) out.add(s); return out; });
      const edges = await this.model.edges();
      const score = (x: Face) => near.filter((l: Set<string>) => edges.some((e) => e.faces.includes(x) && e.faces.some((y) => y !== x && [...y.from].some((s) => l.has(s))))).length;
      const best = Math.max(...f.all.map(score)), top = f.all.filter((x) => score(x) === best);
      return { all: top, sure: f.sure && top.length === 1 };
    };
    const now = await this.beside(await piece(pick(live)), wanted);
    if (now.all.length) return now;
    // It isn't there by its own name any more: it was joined to another face, on the same surface.
    const was = pick(this.model.gone());
    const lies = was.all.length ? live.filter((f) => was.all.some((w) => sameSurface(f, w))) : [];
    const within = lies.filter((f) => was.all.some((w) => w.body === f.body));
    return { all: within.length ? within : lies, sure: was.sure && (within.length || lies.length) === 1 };
  }

  /** Which of a hole feature's holes a name is of. */
  private holeOf(q: Json, by: Made): number {
    let at = -1;
    const walk = (x: Json): void => {
      if (Array.isArray(x)) return x.forEach(walk);
      if (!x || typeof x !== 'object') return;
      if (x.queryType === 'SKETCH_ENTITY' && x.entityType === 'VERTEX') {
        const s = this.maker(x), ref = s?.sketch?.refs.get(x.sketchEntityId);
        if (s && ref) at = Math.max(at, by.places?.indexOf(`${s.id}/${ref}`) ?? -1);
        return;
      }
      Object.values(x).forEach(walk);
    };
    walk(q.disambiguationData);
    return at;
  }

  /** The edges a name means. */
  async edges(q: Json, copies: { by: number; number: number }[] = []): Promise<Found<Edge>> {
    if (!q || typeof q !== 'object') return NONE;
    const all = await this.model.edges();
    const by = this.maker(q);
    const between = (a: Face[], b: Face[]) => all.filter((e) => e.faces.length === 2 && ((a.includes(e.faces[0]) && b.includes(e.faces[1])) || (a.includes(e.faces[1]) && b.includes(e.faces[0]))));
    switch (q.queryType) {
      case 'COPY':
      case 'SPLIT':
      case 'MERGE': {
        const number = Number(q.instanceName);
        const more = q.queryType === 'COPY' && by && ['mirror', 'pattern'].includes(by.type) && Number.isFinite(number) ? [...copies, { by: by.id, number }] : copies;
        const found = await Promise.all([q.derivedFrom ?? []].flat().map((d: Json) => this.edges(d, more)));
        if (q.queryType === 'SPLIT' && by?.back && found[0]?.all.length > 1) {
          const side = found[0].all.filter((e) => by.back!.has(e.body) === (q.isFromBackBody === true));
          if (side.length) return { all: side, sure: side.length === 1 };
        }
        return { all: [...new Set(found.flatMap((f) => f.all))], sure: found.some((f) => f.sure) };
      }
      case 'INTERSECT': {
        const beside = await Promise.all([q.derivedFrom ?? []].flat().map((d: Json) => this.faces(d, copies)));
        let [a, b] = beside;
        // Where one of the two is made of several that are one face now, it's between any two of them.
        if (beside.length > 2 && !between(a.all, b.all).length) for (const [i, x] of beside.entries()) for (const y of beside.slice(i + 1)) if (!between(a.all, b.all).length) [a, b] = [x, y];
        const e = a && b ? between(a.all, b.all) : [];
        // Where only one of the two is sure, it is as long as that meets the other in one edge.
        return { all: e, sure: e.length > 0 && ((a.sure && b.sure) || (e.length === 1 && (a.sure || b.sure))) };
      }
      case 'SPLIT_SURFACE_INTERSECT': {
        if (!by) return NONE;
        const beside = (await Promise.all([q.derivedFrom ?? []].flat().map((d: Json) => this.faces(d, copies)))).flatMap((f) => f.all);
        const e = between(beside, (await this.model.faces()).filter((f) => madeBy(f.name) === by.id));
        const side = by.back ? e.filter((x) => by.back!.has(x.body) === (q.isFromBackBody === true)) : e;
        return { all: side, sure: side.length === 1 };
      }
      case 'BLEND_EDGE': {
        // Where a fillet or chamfer ran out into one of the faces beside it.
        if (!by) return NONE;
        const into = await Promise.all([q.blendedInto ?? []].flat().map((d: Json) => this.faces(d, copies)));
        let e = between(into.flatMap((f) => f.all), (await this.model.faces()).filter((f) => madeBy(f.name) === by.id));
        if (e.length > 1) {
          // Of several that ran out into that face, it's the one in the place of the edge it says: what it was made from is in its name.
          const lay = await Promise.all([q.blendedFrom ?? []].flat().flatMap((d: Json) => [d.derivedFrom ?? []].flat()).filter((d: Json) => d?.entityType === 'FACE').map(async (d: Json) => (await this.faces(d, copies)).all));
          const score = (x: Edge) => lay.filter((l) => l.some((f) => x.faces.some((y) => madeBy(y.name) === by.id && partsOf(y.key).includes(f.name)))).length;
          const most = Math.max(...e.map(score));
          e = e.filter((x) => score(x) === most);
        }
        return { all: e, sure: e.length === 1 && into.some((f) => f.sure) };
      }
      case 'CAP_EDGE': {
        if (!by) return NONE;
        const cap = await this.faces({ ...q, queryType: 'CAP_FACE', disambiguationData: [] }, copies);
        const wanted = this.sources(q);
        if (!cap.all.length && typeof q.isStart === 'boolean' && wanted.size && this.plain(by.id)) {
          // The end is part of another face, as with a corner. Of the wall's level edges, the one it starts from is where it's drawn.
          const walls = (await this.faces({ ...q, queryType: 'SWEPT_FACE' }, copies)).all, from = [...wanted][0].split('/')[0], n = this.model.normalOf(from), o = this.model.endsOf([...wanted][0])?.[0];
          const up = (p: V3) => (n && o ? dot(minus(p, o), n) : NaN);
          const level = all.filter((e) => e.faces.some((f) => walls.includes(f)) && Math.abs(up(e.start ?? e.midpoint) - up(e.end ?? e.midpoint)) < 1e-6 && Math.abs(up(e.start ?? e.midpoint)) < 1e-6 === q.isStart);
          if (level.length) return { all: level, sure: level.length === 1 };
        }
        const round = all.filter((e) => e.faces.some((f) => cap.all.includes(f)));
        const wall = this.model.lofted(wanted), held = wall ? round.filter((e) => e.faces.some((f) => !cap.all.includes(f) && this.model.holds(f, wall[0]))) : [];
        if (held.length) return { all: held, sure: held.length === 1 };
        const e = await this.beside(this.closest(round, wanted), wanted);
        return e;
      }
      case 'SWEPT_EDGE': {
        if (!by) return NONE;
        const wanted = this.sources(q);
        const walls = all.filter((e) => e.faces.length === 2 && e.faces.every((f) => !isCap(f.name) && this.inCopy(f.key, copies)) && e.faces.some((f) => madeBy(f.name) === by.id));
        // What was made from its walls since, such as a shell's inside, isn't one of them.
        const held = this.betweenLofted(all.filter((e) => e.faces.every((f) => !isMadeFrom(f.key))), wanted, copies);
        return held.length ? { all: held, sure: held.length === 1 } : this.closest(walls, wanted);
      }
      case 'OFFSET_EDGE': {
        if (!by) return NONE;
        const wanted = this.sources(q), own = all.filter((e) => e.faces.some((f) => madeBy(f.name) === by.id));
        const held = this.betweenLofted(own.filter((e) => e.faces.every((f) => madeBy(f.name) === by.id)), wanted, copies);
        if (held.length) return { all: held, sure: held.length === 1 };
        const found = this.closest(own, wanted);
        return found.sure ? found : (this.byEnd(own, wanted) ?? found);
      }
    }
    return NONE;
  }
  /** Three sides of the drawing a loft starts or ends on are the end that they go round. These are the edges of that, by what's left of the name. */
  private byEnd(edges: Edge[], wanted: Set<string>): Found<Edge> | null {
    for (const l of this.model.features.filter((f) => f.type === 'loft')) for (const [at, end] of [[0, 'start'], [-1, 'end']] as const) {
      const s = l.sections?.at(at), sketch = `${typeof s === 'object' ? s?.sketch : s}/`, rest = new Set([...wanted].filter((w) => !w.startsWith(sketch)));
      if (wanted.size - rest.size < 3 || !rest.size) continue;
      // What's in braces only says which piece of a face it is.
      const its = (f: Face) => f.key.replace(/\{.*\}/g, '').includes(`f${l.id}:${end}`);
      const on = edges.filter((e) => e.faces.some(its) && e.faces.some((f) => !its(f) && [...f.from].some((c) => rest.has(c))));
      if (on.length) return { all: on, sure: on.length === 1 };
    }
    return null;
  }
  /** All the edges a fillet or chamfer left, as Onshape doesn't say which where only one of them can be meant. */
  async blended(q: Json): Promise<Edge[]> {
    const by = this.maker(q);
    return by ? (await this.model.edges()).filter((e) => e.faces.some((f) => madeBy(f.name) === by.id)) : [];
  }
  /** The edges between two walls of a loft that a name gives the curves of. */
  private betweenLofted(edges: Edge[], wanted: Set<string>, copies: { by: number; number: number }[]): Edge[] {
    const two = this.model.lofted(wanted, true);
    if (!two) return [];
    const has = (f: Face, c: string) => !isCap(f.name) && this.inCopy(f.key, copies) && this.model.holds(f, c);
    return edges.filter((e) => e.faces.length === 2 && [[0, 1], [1, 0]].some(([i, j]) => has(e.faces[0], two[i]) && has(e.faces[1], two[j])));
  }

  /** Whether a place is where all of these curves of one sketch meet, or `straight` above or below that. */
  private whereMet(curves: Set<string>, at: V3, straight: boolean): boolean {
    if (curves.size < 2) return false;
    const ends = [...curves].map((c) => this.model.endsOf(c));
    const met = ends[0]?.filter((p) => ends.every((e) => e?.some((q) => size(minus(p, q)) < 1e-6))) ?? [], n = this.model.normalOf([...curves][0].split('/')[0]);
    return !!n && met.some((p) => { const d = minus(at, p), up = dot(d, n); return size(minus(d, straight ? [n[0] * up, n[1] * up, n[2] * up] : [0, 0, 0])) < 1e-5; });
  }
  /** Whether it's an extrude that starts on what it's drawn on. */
  private plain(id: number): boolean {
    const f = this.model.features.find((x) => x.id === id);
    return f?.type === 'extrude' && !f.start && !f.symmetric;
  }
  /** Where corners of several features have become one, each of their names is its. What one can't tell, as its faces are part of others now, another may. */
  private async sameCorner(names: Json[], copies: { by: number; number: number }[]): Promise<Found<Corner>> {
    const found = await Promise.all(names.map((d) => this.corners(d, copies)));
    const sure = found.filter((x) => x.sure && x.all.length === 1);
    if (sure.length) return sure.every((x) => size(minus(x.all[0].at, sure[0].all[0].at)) < 1e-6) ? sure[0] : { all: sure.flatMap((x) => x.all), sure: false };
    const some = found.filter((x) => x.all.length), both = (some[0]?.all ?? []).filter((c) => some.every((x) => x.all.some((d) => size(minus(c.at, d.at)) < 1e-6)));
    return some.length > 1 && both.length === 1 ? { all: both, sure: true } : some[0] ?? NONE;
  }

  /** The corners a name means. */
  async corners(q: Json, copies: { by: number; number: number }[] = []): Promise<Found<Corner>> {
    if (!q || typeof q !== 'object') return NONE;
    const by = this.maker(q), all = await this.model.corners();
    const on = (c: Corner, list: Face[]) => list.some((f) => c.body === f.body && c.vertex.faces?.some((k: string) => k === f.key || k === f.name));
    if (['COPY', 'SPLIT', 'MERGE'].includes(q.queryType)) {
      const number = Number(q.instanceName);
      const more = q.queryType === 'COPY' && by && ['mirror', 'pattern'].includes(by.type) && Number.isFinite(number) ? [...copies, { by: by.id, number }] : copies;
      return this.sameCorner([q.derivedFrom ?? []].flat(), more);
    }
    // Where a plane splits a part in a corner that was there already, it's that corner.
    if (q.queryType === 'SPLIT_SURFACE_INTERSECT' && [q.derivedFrom ?? []].flat().some((d: Json) => d.entityType === 'VERTEX')) return this.sameCorner([q.derivedFrom].flat().filter((d: Json) => d.entityType === 'VERTEX'), copies);
    if (q.queryType === 'SPLIT_SURFACE_INTERSECT' && by && [q.derivedFrom ?? []].flat().length > 1) {
      // Where the cut goes through the edge between two faces: a corner of both of them, on what the cut made.
      const faces = await Promise.all([q.derivedFrom].flat().map(async (d: Json) => (await this.faces(d, copies)).all));
      const both = all.filter((x) => faces.every((l) => on(x, l))), c = both.filter((x) => (x.vertex.faces ?? []).some((k: string) => madeBy(k) === by.id));
      return { all: c.length ? c : both, sure: (c.length ? c : both).length === 1 };
    }
    if (q.queryType === 'INTERSECT') {
      const faces = await Promise.all([q.derivedFrom ?? []].flat().map(async (d: Json) => (/EDGE$/.test(d.queryType) || d.entityType === 'EDGE' ? (await this.edges(d, copies)).all.flatMap((e) => e.faces) : (await this.faces(d, copies)).all)));
      const c = all.filter((x) => faces.length > 1 && faces.every((l) => on(x, l)));
      return { all: c, sure: c.length === 1 };
    }
    if (!by) return NONE;
    const mine = all.filter((c) => (c.vertex.faces ?? []).every((k: string) => this.inCopy(k, copies)));
    if (q.queryType === 'CAP_VERTEX') {
      const cap = await this.faces({ ...q, queryType: 'CAP_FACE', disambiguationData: [] }, copies);
      const wanted = this.sources(q);
      // An end that became part of another face at once, as that's just as high, never had a name. A plain extrude starts where
      // it's drawn, so its start is there and its end is what else is above where the curves meet.
      if (!cap.all.length && typeof q.isStart === 'boolean' && wanted.size > 1 && this.plain(by.id)) {
        const flat = mine.filter((c) => this.whereMet(wanted, c.at, false)), those = q.isStart ? flat : mine.filter((c) => !flat.includes(c) && this.whereMet(wanted, c.at, true));
        return { all: those, sure: those.length === 1 };
      }
      const found = this.closest(mine.filter((c) => on(c, cap.all)), wanted);
      if (found.sure || found.all.length < 2) return found;
      // A wall that has become part of another isn't in the corner's name any more. It's still where its curves meet in the sketch,
      // or right above that. Of a copy, what it's a copy of is.
      const bare = (c: Corner) => (c.vertex.faces ?? []).map((k: string) => copies.reduce((n, { by: b, number }) => n.replace(new RegExp(`@f${b}\\.${number}(?!\\d)`), ''), k.replace(/@f(\d+)\.\d+/g, (m, f) => (copies.some((x) => x.by === Number(f)) ? `@f${f}.${copies.find((x) => x.by === Number(f))!.number}` : m)))).sort().join();
      for (const straight of [false, true]) {
        const there = (c: Corner) => all.some((x) => bare(x) === bare(c) && this.whereMet(wanted, x.at, straight)), those = found.all.filter(there);
        if (those.length === 1) return { all: those, sure: true };
      }
      return found;
    }
    return this.closest(mine.filter((c) => (c.vertex.faces ?? []).some((k: string) => madeBy(k) === by.id)), this.sources(q));
  }

  /** The body a name means, or that has the short id it was given by before. */
  async body(q: Json, id?: string): Promise<string | null> {
    const live = await this.model.bodies();
    const known = id ? this.bodyIds.get(id) : undefined;
    this.doubt = false;
    const said = await this.named(q, live);
    const body = said && live.includes(said) ? (known && known !== said && live.includes(known) ? known : said) : known && live.includes(known) ? known : null;
    if (body && id) {
      if (known !== body) this.certain.delete(id);
      if (body === said && !this.doubt) this.certain.add(id);
      this.bodyIds.set(id, body);
    }
    return body;
  }
  private async named(q: Json, live: string[], copies: { by: number; number: number }[] = []): Promise<string | null> {
    const by = this.maker(q);
    if (!by) return null;
    if (q.queryType === 'COPY' && ['mirror', 'pattern'].includes(by.type)) {
      const own = live.filter((b) => madeBy(b) === by.id);
      if (own.length < 2) return own[0] ?? null;
      const wanted = this.sources([q.derivedFrom].flat()[0]);
      return this.fullest(own, wanted, (await this.model.faces()).filter((f) => copiesIn(f.key).some((c) => c.by === by.id && c.number === Number(q.instanceName))));
    }
    if (q.queryType === 'SPLIT') {
      const whole = await this.named([q.derivedFrom].flat()[0], live, copies);
      if (!by.back || q.isFromBackBody !== true) return whole;
      const piece = [...by.back].filter(([b, of]) => of === whole && live.includes(b)).map(([b]) => b);
      if (piece.length !== 1) this.doubt = true;
      return piece[0] ?? [...by.back.keys()].find((b) => live.includes(b)) ?? null;
    }
    if (q.queryType === 'MERGE' || q.queryType === 'COPY') return this.named([q.derivedFrom].flat()[0], live, copies);
    const own = live.filter((b) => madeBy(b) === by.id);
    if (own.length < 2) return own[0] ?? null;
    return this.fullest(own, this.sources(q), await this.model.faces());
  }
  private fullest(bodies: string[], wanted: Set<string>, faces: Face[]): string | null {
    const score = (b: string) => faces.filter((f) => f.body === b && !isCap(f.name) && [...f.from].some((x) => wanted.has(x))).length;
    const best = [...bodies].sort((a, b) => score(b) - score(a));
    if (best[1] && score(best[1])) this.doubt = true;
    return score(best[0]) > (best[1] ? score(best[1]) : 0) ? best[0] : null;
  }
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-5;
/** Whether two faces lie on one surface. */
export function sameSurface(a: Face, b: Face): boolean {
  if (a.surface !== b.surface) return false;
  if (a.surface === 'plane' && a.normal && b.normal) return dot(a.normal, b.normal) > 1 - 1e-9 && near(dot(a.normal, minus(a.center, b.center)), 0);
  if (a.surface === 'cylinder' && a.axis && b.axis) {
    const d = minus(a.axis.point, b.axis.point), along = dot(d, b.axis.direction);
    return near(a.radius ?? 0, b.radius ?? 0) && Math.abs(dot(a.axis.direction, b.axis.direction)) > 1 - 1e-9 && near(size(d) ** 2 - along ** 2, 0);
  }
  return false;
}
