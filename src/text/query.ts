// Selections: what the kernel can look up itself, and queries by meaning, which come to a selection of the kernel's once the
// model before the feature is built. Both are written the same way: on(topmost(plane)) and circle.
import { evaluate, expression, type Values } from './expression';
import { quoted, type Names } from './names';
import { closing, meant, pieces, Source, Wrong } from './scan';

type V3 = [number, number, number];
/** A query: a call with what's in its brackets, a face's or feature's name, a number, a place or a direction. */
export type Query =
  | { call: string; args: Query[]; at: number }
  | { op: 'and' | 'or' | 'not'; of: Query[]; at: number }
  | { key: string; at: number }
  | { value: number | string; at: number }
  | { list: (number | string)[]; at: number };
export interface Asked { query: Query; count?: [number, number] }

export const DIRECTIONS: Record<string, V3> = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };
export const direction = (v: unknown): string | null => (Array.isArray(v) ? Object.entries(DIRECTIONS).find(([, d]) => d.every((x, i) => x === v[i]))?.[0] ?? null : null);

/** What the kernel's own selections are called. */
const OWN = ['between', 'on', 'near', 'box', 'parallel', 'radius', 'any', 'both', 'all'];
const EXTREMES: Record<string, V3> = { topmost: [0, 0, 1], bottommost: [0, 0, -1], rightmost: [1, 0, 0], leftmost: [-1, 0, 0], backmost: [0, 1, 0], frontmost: [0, -1, 0] };
const SURFACES = ['plane', 'cylinder', 'cone', 'sphere', 'torus'];
const FACE_WORDS = [...SURFACES, 'facing', 'radius', 'diameter', 'made_by', 'part', 'hole', 'touching', 'largest', 'smallest', 'all', ...Object.keys(EXTREMES)];
const EDGE_WORDS = [...OWN, 'line', 'circle', 'diameter', 'length', 'made_by', 'part', 'longest', 'shortest', ...Object.keys(EXTREMES)];

const num = (v: unknown) => String(v);
const nums = (v: unknown[]) => `[${v.map(num).join(', ')}]`;

/** Whether an object is one of the kernel's edge selections. */
export function isSelection(v: any): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const k = Object.keys(v).sort().join();
  return ['between', 'between,ends', 'between,nth', 'on_face', 'near', 'near,tolerance', 'in_box', 'parallel', 'radius', 'any', 'both'].includes(k);
}

/** A selection of the kernel's as text. */
export function selectionText(s: any, names: Names, inside = false): string {
  if (s === 'all') return 'all';
  if (s.between) return `between(${s.between.map((k: string) => names.key(k)).join(', ')}${s.ends ? `, ends [${s.ends.map((k: string) => names.key(k)).join(', ')}]` : ''}${s.nth !== undefined ? `, nth ${s.nth}` : ''})`;
  if (s.on_face) return `on(${names.key(s.on_face)})`;
  if (s.near) return `near(${nums(s.near)}${s.tolerance === undefined || s.tolerance === 0.001 ? '' : `, ${s.tolerance}`})`;
  if (s.in_box) return `box(${s.in_box.map(nums).join(', ')})`;
  if (s.parallel) return `parallel(${direction(s.parallel) ?? nums(s.parallel)})`;
  if (s.radius !== undefined) return `radius(${s.radius})`;
  const list: any[] = s.any ?? s.both;
  if (list.length < 2) return `${s.any ? 'any' : 'both'}(${list.map((x) => selectionText(x, names)).join(', ')})`;
  const text = list.map((x) => selectionText(x, names, true)).join(s.any ? ' or ' : ' and ');
  return inside ? `(${text})` : text;
}

/** Reads a query, with `count 4` or `count 2..6` behind it. Its names become the kernel's. */
export function readQuery(text: string, at: number, names: Names, variables: { has(n: string): boolean; keys(): Iterable<string> }, faces = false): Asked {
  let t = text, count: Asked['count'];
  const c = /\s+count\s+(\S.*)$/.exec(t);
  if (c) {
    const n = /^(\d+)(?:\.\.(\d+))?$/.exec(c[1]);
    if (!n) throw new Wrong('A count is a number, or two such as 2..6.', at + c.index + c[0].length - c[1].length);
    count = [Number(n[1]), Number(n[2] ?? n[1])];
    t = t.slice(0, c.index);
  }
  let i = 0;
  const skip = () => { while (/\s/.test(t[i] ?? '')) i++; };
  const word = (w: string) => { skip(); if (!new RegExp(`^${w}(?![\\p{L}\\p{N}_:(])`, 'u').test(t.slice(i)) && !(w === 'not' && /^not\s*\(/.test(t.slice(i)))) return false; i += w.length; return true; };
  const or = (f: boolean): Query => many('or', () => many('and', () => not(f)));
  const many = (op: 'and' | 'or', next: () => Query): Query => {
    const first = next(), of = [first];
    while (word(op)) of.push(next());
    return of.length > 1 ? { op, of, at: first.at } : first;
  };
  const not = (f: boolean): Query => { skip(); const start = at + i; return word('not') ? { op: 'not', of: [not(f)], at: start } : one(f); };
  const one = (f: boolean): Query => {
    skip();
    const start = i, here = at + i;
    if (t[i] === '(') {
      const end = closing(t, i), inner = i + 1;
      i = inner;
      const q = or(f);
      skip();
      if (i !== end - 1) throw new Wrong(`“and”, “or” or “)” belongs here.`, at + i);
      i = end;
      return q;
    }
    const m = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(t.slice(i));
    if (m && !/^\s*[:]/.test(t.slice(i + m[0].length))) {
      const words = f ? FACE_WORDS : EDGE_WORDS;
      if (!words.includes(m[0])) throw new Wrong(`“${m[0]}” isn’t a way to pick ${f ? 'faces' : 'edges'}.${meant(m[0], words) || ` There’s ${words.join(', ')}.`}`, here);
      i += m[0].length;
      if (t[i] !== '(') {
        if (!['all', 'line', 'circle', ...SURFACES].includes(m[0])) throw new Wrong(`${m[0]} needs brackets after it, as in ${m[0]}(…).`, at + i);
        return { call: m[0], args: [], at: here };
      }
      const end = closing(t, i), from = i + 1, args = split(t, from, end - 1).map(([a, b]) => argument(m[0], a, b, f));
      i = end;
      return { call: m[0], args, at: here };
    }
    if (!f) throw new Wrong(m || /^["#]/.test(t[i] ?? '') ? 'This is a face, and edges belong here. Write on(…) for the edges around it.' : 'A selection belongs here, such as on(Plate:end), between(Plate:end, Plate:side.1) or all.', here);
    // A face by its name, up to the end of the key.
    let k = i;
    for (; k < t.length && !/[\s,)]/.test(t[k]); k++) if (t[k] === '"') { const e = t.indexOf('"', k + 1); if (e < 0) break; k = e; } else if ('[{'.includes(t[k])) k = closing(t, k) - 1;
    if (k === i) throw new Wrong('A face belongs here, such as Plate:end or topmost(plane).', here);
    const key = names.readKey(t.slice(i, k), here);
    if (!key.includes(':')) throw new Wrong(`“${t.slice(i, k)}” is a feature. For a face, say which: ${t.slice(start, k)}:end, or made_by(${t.slice(start, k)}).`, here);
    i = k;
    return { key, at: here };
  };
  const sub = (a: number, b: number, f: boolean): Query => {
    const [ti, tt] = [i, t];
    t = tt.slice(0, b);
    i = a;
    const q = or(f);
    skip();
    if (i < b) throw new Wrong(`“and” or “or” belongs here, not “${t.slice(i).trim()}”.`, at + i);
    [i, t] = [ti, tt];
    return q;
  };
  const argument = (call: string, a: number, b: number, f: boolean): Query => {
    const s = t.slice(a, b), here = at + a;
    const named = /^(ends|nth)\s+/.exec(s);
    if (call === 'between' && named) {
      if (named[1] === 'nth') return { call: 'nth', args: [{ value: Number(s.slice(named[0].length)), at: here }], at: here };
      const o = a + named[0].length;
      return { call: 'ends', args: split(t, o + 1, closing(t, o) - 1).map(([x, y]) => ({ key: names.readKey(t.slice(x, y), at + x), at: at + x })), at: here };
    }
    if (call === 'between' || call === 'on' || call === 'touching') return sub(a, b, true);
    if (['any', 'both', 'longest', 'shortest', 'largest', 'smallest', ...Object.keys(EXTREMES)].includes(call)) return sub(a, b, f);
    if (call === 'facing' || call === 'parallel') {
      const d = DIRECTIONS[s] ?? DIRECTIONS[`+${s}`];
      if (d) return { list: d, at: here };
    }
    if (s[0] === '[') return { list: split(t, a + 1, closing(t, a) - 1).map(([x, y]) => expression(t.slice(x, y), at + x, variables)), at: here };
    if (call === 'facing' || call === 'parallel') throw new Wrong('A direction belongs here: +x, -y, +z or [1, 1, 0].', here);
    if (call === 'made_by') { const n = names.take(s, 0, here); if (!n || n.end < s.length) throw new Wrong('A feature’s name belongs here.', here); return { value: n.id, at: here }; }
    if (call === 'part' || call === 'hole') return { value: s[0] === '"' ? JSON.parse(s) : s, at: here };
    return { value: expression(s, here, variables), at: here };
  };
  const query = or(faces);
  skip();
  if (i < t.length) throw new Wrong(`“and”, “or” or “count” belongs here, not “${t.slice(i).trim()}”.`, at + i);
  return { query, ...(count ? { count } : {}) };
}

function split(t: string, a: number, b: number): [number, number][] {
  const src = new Source(t);
  const { list, wrong } = pieces(src, a, b, ',');
  if (wrong.length) throw wrong[0];
  return list.map((p) => [p.at, p.end]);
}

/** A query as text again, with the names features have now. */
export function queryText(a: Asked, names: Names): string {
  const say = (q: Query, inside = false): string => {
    if ('op' in q) {
      if (q.op === 'not') return `not ${say(q.of[0], true)}`;
      const s = q.of.map((x) => say(x, true)).join(` ${q.op} `);
      return inside ? `(${s})` : s;
    }
    if ('key' in q) return names.key(q.key);
    if ('list' in q) return direction(q.list) ?? nums(q.list);
    if ('value' in q) return String(q.value);
    if (q.call === 'made_by') return `made_by(${names.feature((q.args[0] as any).value)})`;
    if (q.call === 'part' || q.call === 'hole') return `${q.call}(${quoted(String((q.args[0] as any).value))})`;
    if (q.call === 'ends') return `ends [${q.args.map((x) => say(x)).join(', ')}]`;
    if (q.call === 'nth') return `nth ${say(q.args[0])}`;
    return q.args.length ? `${q.call}(${q.args.map((x) => say(x)).join(', ')})` : q.call;
  };
  return say(a.query) + (a.count ? ` count ${a.count[0] === a.count[1] ? a.count[0] : a.count.join('..')}` : '');
}

/** The kernel's own selection for a query, if it has one that means the same. */
export function asSelection(a: Asked): unknown | null {
  if (a.count) return null;
  const one = (q: Query): any => {
    if ('op' in q) { if (q.op === 'not') return null; const of = q.of.map(one); return of.includes(null) ? null : { [q.op === 'or' ? 'any' : 'both']: of }; }
    if (!('call' in q)) return null;
    const keys = () => (q.args.every((x) => 'key' in x) ? q.args.map((x: any) => x.key) : null);
    const [x, y] = q.args as any[];
    switch (q.call) {
      case 'all': return 'all';
      case 'between': {
        const faces = q.args.slice(0, 2), more = q.args[2] as any;
        if (faces.length < 2 || !faces.every((f) => 'key' in f)) return null;
        return { between: faces.map((f: any) => f.key), ...(more?.call === 'ends' ? { ends: more.args.map((k: any) => k.key) } : more?.call === 'nth' ? { nth: more.args[0].value } : {}) };
      }
      case 'on': return keys() ? { on_face: x.key } : null;
      case 'near': return x && 'list' in x ? { near: x.list, tolerance: y?.value ?? 0.001 } : null;
      case 'box': return { in_box: [x.list, y.list] };
      case 'parallel': return { parallel: x.list };
      case 'radius': return { radius: x.value };
      case 'any': case 'both': { const of = q.args.map(one); return of.includes(null) ? null : { [q.call]: of }; }
      default: return null;
    }
  };
  // “all” is only a selection by itself.
  const s = one(a.query);
  return s && typeof s === 'object' && JSON.stringify(s).includes('"all"') ? null : s;
}

export interface Face { name: string; key: string; surface: string; area: number; center: V3; normal: V3; radius?: number; body: string; at: number }
export interface Edge { name: string; select: any; length: number; midpoint: V3; start: V3; end: V3; curve: string; radius?: number; body: string; at: number; faces: Face[] }
/** The model as it stands before the feature that asks. */
export interface Model { faces: Face[]; edges: Edge[]; features: any[]; parts: Record<string, { name?: string }>; values: Values }

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export class Finder {
  /** What each piece of the query found, for saying where one came out empty. */
  private said: string[] = [];
  private m: Model;
  private names: Names;
  constructor(m: Model, names: Names) { this.m = m; this.names = names; }

  /** The edges or faces a query finds, or what's wrong with what it finds, in words. */
  find(a: Asked, faces: boolean): { found: (Edge | Face)[] } | { error: string } {
    this.said = [];
    let found: (Edge | Face)[];
    try { found = [...(faces ? this.faces(a.query) : this.edges(a.query))]; } catch (e) { return { error: (e as Error).message }; }
    // A rim is one edge to a person and to the kernel's selections, though it's listed in halves.
    const seen = new Set<string>(), once = found.filter((x) => { const k = 'select' in x ? JSON.stringify(x.select) : x.key; if (seen.has(k)) return false; seen.add(k); return true; });
    const what = (n: number) => `${n} ${faces ? 'face' : 'edge'}${n === 1 ? '' : 's'}`, q = queryText({ query: a.query }, this.names);
    if (!once.length) return { error: `${q} finds no ${faces ? 'face' : 'edge'}.${this.said.length ? ` ${[...new Set(this.said)].join(' ')}` : ''}` };
    if (a.count && (once.length < a.count[0] || once.length > a.count[1])) {
      const list = once.slice(0, 6).map((x) => ('select' in x ? selectionText(x.select, this.names) : this.names.key(x.key))).join(', ');
      return { error: `${q} finds ${what(once.length)}, where count says ${a.count[0] === a.count[1] ? a.count[0] : a.count.join(' to ')}: ${list}${once.length > 6 ? ', …' : ''}.` };
    }
    return { found: once };
  }

  private number(q: Query) { const v = evaluate((q as any).value, this.m.values); if (v === null) throw new Error(`${(q as any).value} doesn’t come to a number.`); return v; }
  private vector(q: Query): V3 { const v = (q as any).list.map((x: unknown) => evaluate(x, this.m.values) ?? 0) as V3, n = Math.hypot(...v) || 1; return v.map((x) => x / n) as V3; }

  private combine<T>(q: Extract<Query, { op: string }>, all: T[], one: (x: Query) => Set<T>): Set<T> {
    const of = q.of.map((x) => { const s = one(x); if (!s.size && q.op === 'and') this.said.push(`Of it, ${queryText({ query: x }, this.names)} finds none.`); return s; });
    if (q.op === 'not') return new Set(all.filter((x) => !of[0].has(x)));
    return new Set(q.op === 'or' ? of.flatMap((s) => [...s]) : [...of[0]].filter((x) => of.every((s) => s.has(x))));
  }
  /** Those that lie furthest along a direction: all of each, so that an upright edge that only reaches the top isn't at it. */
  private extreme<T>(of: Set<T>, reach: (x: T) => number) {
    const most = Math.max(...[...of].map(reach));
    return new Set([...of].filter((x) => reach(x) > most - 1e-4));
  }
  private bodies(q: Query): Set<string> {
    const name = String((q as any).value), all = [...new Set(this.m.faces.map((f) => f.body))];
    const named = all.filter((b) => this.m.parts[b]?.name === name), made = this.m.features.filter((f) => f.name === name || `f${f.id}` === name).map((f) => f.id);
    const hit = named.length ? named : all.filter((b) => made.includes(Number(/^f(\d+)/.exec(b)![1])));
    if (!hit.length) throw new Error(`There’s no part called “${name}”.${meant(name, all.map((b) => this.m.parts[b]?.name ?? this.m.features.find((f) => b.startsWith(`f${f.id}`))?.name ?? b))}`);
    return new Set(hit);
  }

  faces(q: Query): Set<Face> {
    const all = this.m.faces, where = (f: (x: Face) => boolean) => new Set(all.filter(f));
    if ('op' in q) return this.combine(q, all, (x) => this.faces(x));
    if ('key' in q) { const hit = where((f) => f.key === q.key || f.name === q.key); if (!hit.size) this.said.push(`There’s no face ${this.names.key(q.key)} at this step.`); return hit; }
    if (!('call' in q)) throw new Error('A way to pick faces belongs here.');
    const [a] = q.args;
    if (EXTREMES[q.call]) { const d = EXTREMES[q.call]; return this.extreme(this.faces(a), (f) => dot(f.center, d)); }
    switch (q.call) {
      case 'all': return new Set(all);
      case 'facing': { const d = this.vector(a); return where((f) => f.surface === 'plane' && dot(f.normal, d) > 1 - 1e-6); }
      case 'radius': case 'diameter': { const r = this.number(a) / (q.call === 'radius' ? 1 : 2); return where((f) => f.radius !== undefined && Math.abs(f.radius - r) < 1e-6 * Math.max(1, r)); }
      case 'made_by': return where((f) => f.name.startsWith(`f${(a as any).value}:`));
      case 'part': { const b = this.bodies(a); return where((f) => b.has(f.body)); }
      case 'hole': {
        const size = String((a as any).value), made = this.m.features.filter((f) => f.type === 'hole' && (f.size === size || (evaluate(f.size?.metric, this.m.values) !== null && `M${evaluate(f.size.metric, this.m.values)}` === size)));
        if (!made.length) { const sizes = [...new Set(this.m.features.flatMap((f) => (typeof f.size === 'string' ? [f.size] : [])))]; this.said.push(`No hole above this has the size ${size}${sizes.length ? `; there are ${sizes.join(', ')}` : ''}.`); }
        return where((f) => made.some((h) => f.name.startsWith(`f${h.id}:bore.`)));
      }
      case 'touching': { const of = this.faces(a); return new Set(this.m.edges.filter((e) => e.faces.some((f) => of.has(f))).flatMap((e) => e.faces.filter((f) => !of.has(f)))); }
      case 'largest': return this.extreme(this.faces(a), (f) => f.area);
      case 'smallest': return this.extreme(this.faces(a), (f) => -f.area);
      default: return where((f) => f.surface === q.call);
    }
  }

  edges(q: Query): Set<Edge> {
    const all = this.m.edges, where = (f: (x: Edge) => boolean) => new Set(all.filter(f));
    if ('op' in q) return this.combine(q, all, (x) => this.edges(x));
    if (!('call' in q)) throw new Error('A way to pick edges belongs here.');
    const [a, b] = q.args, low = (d: V3) => (e: Edge) => Math.min(...[e.start, e.end, e.midpoint].map((p) => dot(p, d)));
    if (EXTREMES[q.call]) return this.extreme(this.edges(a), low(EXTREMES[q.call]));
    switch (q.call) {
      case 'all': return new Set(all);
      case 'on': { const of = this.faces(a); return where((e) => e.faces.some((f) => of.has(f))); }
      case 'between': {
        if (q.args.length !== 2) throw new Error('Inside a query, between takes two faces and nothing else.');
        const [x, y] = [this.faces(a), this.faces(b)];
        return where((e) => e.faces.some((f, i) => x.has(f) && e.faces.some((g, j) => i !== j && y.has(g))));
      }
      case 'any': return new Set(q.args.flatMap((x) => [...this.edges(x)]));
      case 'both': return this.combine({ op: 'and', of: q.args, at: q.at }, all, (x) => this.edges(x));
      case 'near': { const p = (a as any).list as V3, d = b ? this.number(b) : 0.001; return where((e) => Math.hypot(...e.midpoint.map((v, i) => v - p[i])) <= d); }
      case 'box': { const [p, r] = [(a as any).list as V3, (b as any).list as V3]; return where((e) => e.midpoint.every((v, i) => v >= Math.min(p[i], r[i]) && v <= Math.max(p[i], r[i]))); }
      case 'parallel': { const d = this.vector(a); return where((e) => e.curve === 'line' && Math.abs(dot(e.end.map((v, i) => v - e.start[i]) as V3, d)) > (1 - 1e-6) * e.length); }
      case 'radius': case 'diameter': { const r = this.number(a) / (q.call === 'radius' ? 1 : 2); return where((e) => e.radius !== undefined && Math.abs(e.radius - r) < 1e-6 * Math.max(1, r)); }
      case 'length': { const l = this.number(a); return where((e) => Math.abs(e.length - l) < 1e-6 * Math.max(1, l)); }
      case 'line': return where((e) => e.curve === 'line');
      case 'circle': return where((e) => e.radius !== undefined && e.curve !== 'line');
      case 'made_by': return where((e) => e.faces.some((f) => f.name.startsWith(`f${(a as any).value}:`)));
      case 'part': { const p = this.bodies(a); return where((e) => p.has(e.body)); }
      case 'longest': return this.extreme(this.edges(a), (e) => e.length);
      case 'shortest': return this.extreme(this.edges(a), (e) => -e.length);
      default: throw new Error(`“${q.call}” isn’t a way to pick edges.`);
    }
  }
}
