// Selections: edges and faces by name, and by what they are, which the kernel looks up at every rebuild. Both are written
// the same way: on(topmost(plane)) and circle.
import { expression } from './expression';
import { quoted, type Names } from './names';
import { closing, meant, pieces, Source, unquote, Wrong } from './scan';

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
const SURFACES = ['plane', 'cylinder', 'cone', 'sphere', 'torus', 'extrusion', 'revolution', 'free_form'];
/** Those that stand by themselves, without brackets. */
const ALONE = ['all', 'line', 'circle', 'ellipse', 'traced', 'spline', 'convex', 'concave', ...SURFACES];
const FACE_WORDS = [...SURFACES, 'facing', 'radius', 'diameter', 'made_by', 'part', 'hole', 'touching', 'largest', 'smallest', 'furthest', 'any', 'both', 'all', ...Object.keys(EXTREMES)];
const EDGE_WORDS = [...OWN, 'line', 'circle', 'ellipse', 'traced', 'spline', 'convex', 'concave', 'diameter', 'length', 'made_by', 'part', 'longest', 'shortest', 'tangent_to', 'furthest', ...Object.keys(EXTREMES)];

const TAKES: Record<string, string> = { between: 'two faces', near: 'a place and how far from it', box: 'two corners', furthest: 'a direction and what to pick from' };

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
        if (!ALONE.includes(m[0])) throw new Wrong(`${m[0]} needs brackets after it, as in ${m[0]}(…).`, at + i);
        return { call: m[0], args: [], at: here };
      }
      const end = closing(t, i), from = i + 1, args = split(t, from, end - 1).map(([a, b], n) => argument(m[0], a, b, f, n));
      i = end;
      if (ALONE.includes(m[0])) throw new Wrong(`${m[0]} stands by itself, without brackets.`, here);
      const takes = m[0] === 'between' ? [2, 3] : m[0] === 'near' ? [1, 2] : ['box', 'furthest'].includes(m[0]) ? [2, 2] : ['any', 'both'].includes(m[0]) ? [1, 1000] : [1, 1];
      if (args.length < takes[0] || args.length > takes[1]) throw new Wrong(`${m[0]} takes ${TAKES[m[0]] ?? (['any', 'both'].includes(m[0]) ? 'at least one thing' : 'one thing')} in its brackets, not ${args.length}.`, here);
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
  const argument = (call: string, a: number, b: number, f: boolean, n: number): Query => {
    const s = t.slice(a, b), here = at + a;
    const named = /^(ends|nth)\s+/.exec(s);
    if (call === 'between' && named) {
      if (named[1] === 'nth') return { call: 'nth', args: [{ value: Number(s.slice(named[0].length)), at: here }], at: here };
      const o = a + named[0].length;
      return { call: 'ends', args: split(t, o + 1, closing(t, o) - 1).map(([x, y]) => ({ key: names.readKey(t.slice(x, y), at + x), at: at + x })), at: here };
    }
    if (call === 'between' || call === 'on' || call === 'touching') return sub(a, b, true);
    if (['any', 'both', 'longest', 'shortest', 'tangent_to', 'largest', 'smallest', ...Object.keys(EXTREMES)].includes(call) || (call === 'furthest' && n)) return sub(a, b, f);
    if (['facing', 'parallel', 'furthest'].includes(call)) {
      const d = DIRECTIONS[s] ?? DIRECTIONS[`+${s}`];
      if (d) return { list: d, at: here };
    }
    if (s[0] === '[') return { list: split(t, a + 1, closing(t, a) - 1).map(([x, y]) => expression(t.slice(x, y), at + x, variables)), at: here };
    if (['facing', 'parallel', 'furthest', 'box'].includes(call) || (call === 'near' && !n)) throw new Wrong(call === 'near' || call === 'box' ? 'A place belongs here, such as [10, 0, 5].' : 'A direction belongs here: +x, -y, +z or [1, 1, 0].', here);
    if (call === 'made_by') { const n = names.take(s, 0, here); if (!n || n.end < s.length) throw new Wrong('A feature’s name belongs here.', here); return { value: n.id, at: here }; }
    if (call === 'part') { const k = names.readKey(s, here); if (k.includes(':')) throw new Wrong(`“${s}” is a face. A part goes by the feature that made it, as in part(Plate).`, here); return { value: k, at: here }; }
    // A size by its name, or a number as in the hole feature's own {metric: …}.
    if (call === 'hole') return { value: (s[0] === '"' ? unquote(s, here) : /^M\d/.test(s) && !variables.has(s) ? s : { metric: expression(s, here, variables) }) as any, at: here };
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

/** The kernel's word for a call here, where it's another one. */
const CURVE_WORDS = ['line', 'circle', 'ellipse', 'traced', 'spline'];
const surfaceOf = (w: string) => w.replace('_', '-');
const half = (v: any) => (typeof v === 'number' ? v / 2 : `(${v})/2`);

/** The kernel's own plain selection for a query, if it has one that means the same. */
export function asSelection(a: Asked): unknown | null {
  if (a.count) return null;
  const one = (q: Query): any => {
    if ('op' in q) { if (q.op === 'not') return null; const of = q.of.map(one); return of.includes(null) ? null : { [q.op === 'or' ? 'any' : 'both']: of }; }
    if (!('call' in q)) return null;
    const [x, y] = q.args as any[];
    switch (q.call) {
      case 'all': return 'all';
      case 'between': {
        const faces = q.args.slice(0, 2), more = q.args[2] as any;
        if (faces.length < 2 || !faces.every((f) => 'key' in f)) return null;
        return { between: faces.map((f: any) => f.key), ...(more?.call === 'ends' ? { ends: more.args.map((k: any) => k.key) } : more?.call === 'nth' ? { nth: more.args[0].value } : {}) };
      }
      case 'on': return x && 'key' in x ? { on_face: x.key } : null;
      case 'near': return { near: x.list, tolerance: y?.value ?? 0.001 };
      case 'box': return { in_box: [x.list, y.list] };
      case 'parallel': return { parallel: x.list };
      case 'radius': return { radius: x.value };
      case 'diameter': return { radius: half(x.value) };
      case 'any': case 'both': { const of = q.args.map(one); return of.includes(null) ? null : { [q.call]: of }; }
      default: return null;
    }
  };
  // “all” is only a selection by itself.
  const s = one(a.query);
  return s && typeof s === 'object' && JSON.stringify(s).includes('"all"') ? null : s;
}

/** A query as the kernel keeps it in a feature, which looks it up at every rebuild. */
export function asKernel(a: Asked, faces: boolean): unknown {
  const face = (q: Query): any => {
    if ('key' in q) return { face: q.key };
    if ('op' in q) return q.op === 'not' ? { not: face(q.of[0]) } : { [q.op === 'or' ? 'any' : 'both']: q.of.map(face) };
    if (!('call' in q)) throw new Wrong('A way to pick faces belongs here.', q.at);
    const [x, y] = q.args as any[];
    if (EXTREMES[q.call]) return { most: EXTREMES[q.call], of: face(x) };
    switch (q.call) {
      case 'all': return 'all';
      case 'facing': return { facing: x.list };
      case 'radius': return { radius: x.value };
      case 'diameter': return { radius: half(x.value) };
      case 'made_by': return { made_by: x.value };
      case 'part': return { body: x.value };
      case 'hole': return { hole: x.value };
      case 'furthest': return { most: x.list, of: face(y) };
      case 'any': case 'both': return { [q.call]: q.args.map(face) };
      case 'touching': case 'largest': case 'smallest': return { [q.call]: face(x) };
      default: return { surface: surfaceOf(q.call) };
    }
  };
  const edge = (q: Query): any => {
    const plain = asSelection({ query: q });
    if (plain) return plain;
    if ('op' in q) return q.op === 'not' ? { not: edge(q.of[0]) } : { [q.op === 'or' ? 'any' : 'both']: q.of.map(edge) };
    if (!('call' in q)) throw new Wrong('A way to pick edges belongs here.', q.at);
    const [x, y] = q.args as any[];
    if (EXTREMES[q.call]) return { most: EXTREMES[q.call], of: edge(x) };
    switch (q.call) {
      case 'on': return { on: face(x) };
      case 'between': if (q.args.length > 2) throw new Wrong('ends and nth go with two faces by name.', q.args[2].at); return { between: [face(x), face(y)] };
      case 'any': case 'both': return { [q.call]: q.args.map(edge) };
      case 'length': return { length: x.value };
      case 'made_by': return { made_by: x.value };
      case 'part': return { body: x.value };
      case 'furthest': return { most: x.list, of: edge(y) };
      case 'convex': return { convex: true };
      case 'concave': return { convex: false };
      case 'longest': case 'shortest': case 'tangent_to': return { [q.call]: edge(x) };
      default: return { curve: q.call };
    }
  };
  return { [faces ? 'faces' : 'query']: (faces ? face : edge)(a.query), ...(a.count ? { count: a.count } : {}) };
}

/** Whether a value is a question for the kernel to look up: for edges, or for faces in place of a list of them. */
export function isAsk(v: any): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const k = Object.keys(v).sort().join();
  return k === 'query' || k === 'count,query' || ((k === 'faces' || k === 'count,faces') && !Array.isArray(v.faces));
}

/** A question of the kernel's as text. Null if there's something in it that this app doesn't know. */
export function askText(v: any, names: Names): string | null {
  class Unknown extends Error {}
  const value = (x: any) => (typeof x === 'object' ? bad() : String(x)), bad = (): never => { throw new Unknown(); };
  const way = (d: any) => direction(d) ?? (Array.isArray(d) ? nums(d) : bad());
  const list = (word: string, of: any[], say: (x: any, inside?: boolean) => string, inside: boolean) => {
    if (of.length < 2) return `${word}(${of.map((x) => say(x)).join(', ')})`;
    const t = of.map((x) => say(x, true)).join(word === 'any' ? ' or ' : ' and ');
    return inside ? `(${t})` : t;
  };
  const most = (q: any, say: (x: any) => string) => { const e = Object.entries(EXTREMES).find(([, d]) => d.every((x, i) => x === q.most[i])); return e ? `${e[0]}(${say(q.of)})` : `furthest(${way(q.most)}, ${say(q.of)})`; };
  const face = (q: any, inside = false): string => {
    if (q === 'all') return 'all';
    if (!q || typeof q !== 'object') return bad();
    if ('most' in q) return most(q, face);
    const [k, ...more] = Object.keys(q), x = q[k];
    if (more.length) return bad();
    switch (k) {
      case 'face': return names.key(x);
      case 'surface': return SURFACES.includes(x.replace('-', '_')) ? x.replace('-', '_') : bad();
      case 'facing': return `facing(${way(x)})`;
      case 'radius': return `radius(${value(x)})`;
      case 'made_by': return `made_by(${names.feature(x)})`;
      case 'body': return `part(${names.key(x)})`;
      case 'hole': return `hole(${typeof x === 'string' ? quoted(x) : value(x.metric)})`;
      case 'any': case 'both': return list(k, x, face, inside);
      case 'not': return `not ${face(x, true)}`;
      case 'touching': case 'largest': case 'smallest': return `${k}(${face(x)})`;
      default: return bad();
    }
  };
  const edge = (q: any, inside = false): string => {
    if (q === 'all') return 'all';
    if (!q || typeof q !== 'object') return bad();
    if ('most' in q) return most(q, edge);
    if ('between' in q && !q.between.every((x: any) => typeof x === 'string' && x !== 'all')) return `between(${q.between.map((x: any) => (typeof x === 'string' && x !== 'all' ? names.key(x) : face(x))).join(', ')})`;
    if (Array.isArray(q.any) || Array.isArray(q.both)) return list(q.any ? 'any' : 'both', q.any ?? q.both, edge, inside);
    if (isSelection(q)) return selectionText(q, names, inside);
    const [k, ...more] = Object.keys(q), x = q[k];
    if (more.length) return bad();
    switch (k) {
      case 'on': return `on(${face(x)})`;
      case 'curve': return CURVE_WORDS.includes(x) ? x : bad();
      case 'length': return `length(${value(x)})`;
      case 'made_by': return `made_by(${names.feature(x)})`;
      case 'body': return `part(${names.key(x)})`;
      case 'convex': return x ? 'convex' : 'concave';
      case 'not': return `not ${edge(x, true)}`;
      case 'longest': case 'shortest': case 'tangent_to': return `${k}(${edge(x)})`;
      default: return bad();
    }
  };
  try {
    const count = v.count ? ` count ${v.count[0] === v.count[1] ? v.count[0] : v.count.join('..')}` : '';
    return 'query' in v ? edge(v.query) + count : `faces(${face(v.faces)})${count}`;
  } catch (e) { if (e instanceof Unknown) return null; throw e; }
}

/** What the kernel says of a question whose answer won't do, in the words of the text. Null if it can't be put in them. */
export function faultText(fault: any, error: string, names: Names): string | null {
  const faces = /finds (?:no|\d+) face/.test(error), say = (x: any) => askText(faces ? { faces: x } : { query: x }, names), q = say(fault.query);
  if (!q) return null;
  const thing = faces ? 'face' : 'edge', which = (fault.which ?? []).slice(0, 6).map((x: any) => (typeof x === 'string' ? names.key(x) : askText({ query: x }, names) ?? '?')).join(', ');
  if (fault.found) return `the query ${q} finds ${fault.found} ${thing}${fault.found === 1 ? '' : 's'}${fault.expected ? `, where count says ${fault.expected[0] === fault.expected[1] ? fault.expected[0] : fault.expected.join(' to ')}` : ''}: ${which}${fault.found > 6 ? ', …' : ''}`;
  // What the kernel knows of the reason, but for what only repeats the question in its own way of writing.
  const why = [...error.matchAll(/(?:finds none, as|finds no (?:face|edge):) ([^;{}]+)(?=;|$)/g)].map((m) => m[1]), empty = (fault.empty ?? []).map(say).filter((x: any) => x && x !== q);
  return `the query ${q} finds no ${thing}${empty.length ? `: ${empty.join(' and ')} finds none by itself` : ''}${why.length ? `${empty.length ? ', as ' : ': '}${why.join('; ')}` : ''}`;
}
