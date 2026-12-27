// Text to a Part Studio's document. With the document it's an edit of, whatever says the same as before stays exactly as it
// was there, digits, defaults and what the app keeps with it included, so reading a text back changes nothing.
import { BODY, CURVE, DIRECTION, FACES, FEATURE, FIELDS, SELECTION, isDefault, isFolded, TYPES, UP_TO, typeOf, typeWord } from './fields';
import { evaluateAll, expression, isNumber, type Values } from './expression';
import { Names, type CurveNames } from './names';
import { asSelection, DIRECTIONS, queryText, readQuery } from './query';
import { a as an, closing, meant, pieces, quoteEnd, Source, unquote, Wrong, type Piece, type Problem } from './scan';
import { readSketch, sorted } from './sketch';
import { keptIn, noteLine, saying, usual, type Around, type Block, type Kept, type Note } from './write';

export interface Read {
  /** The document the text says, or null if anything in it is wrong. */
  doc: any | null;
  problems: Problem[];
  /** Features with a query that has to be looked up before they can be built. */
  asks: number[];
  /** The line each feature starts in, for saying where one that can't be built is. */
  lines: Map<number, number>;
  /** Each statement as it stands in the text, by its key. */
  blocks: Map<string, Block>;
}

const WORD = '[\\p{L}_][\\p{L}\\p{N}_]*';
/** Lists of these are places and directions. */
const NUMBERS = new Set(['points', 'point', 'center', 'origin', 'direction', 'normal', 'pull', 'z', 'x', 'to', 'from']);
/** What's a word however it looks, such as 1/4-20 UNC. */
const WORDS = new Set(['size', 'name', 'color', 'material', 'text', 'points', 'point', 'line', 'path']);
const OWN_CALL = /^(between|on|near|box|parallel|radius|any|both)\(/;

export function readText(text: string, base: any | null = null, around: Around = {}): Read {
  const src = new Source(text), t = src.plain, wrong: Wrong[] = [];
  const attempt = <T>(f: () => T): T | undefined => { try { return f(); } catch (e) { if (!(e instanceof Wrong)) throw e; wrong.push(e); return undefined; } };
  const cut = (a: number, b: number, cuts: string) => { const s = pieces(src, a, b, cuts); if (s.wrong.length) throw s.wrong[0]; return s; };
  const { list, rest, wrong: torn } = pieces(src, 0, t.length, '\n', (p) => !/^part\s/.test(t.slice(p.at, p.end)));
  wrong.push(...torn);

  const was = base ? keptIn(base) : {}, notes: Record<string, Note> = {}, curves: CurveNames = {}, queries: NonNullable<Kept['queries']> = {};
  const note = (key: string, p: Piece, normal: string[]) => {
    const n: Note = {};
    if (JSON.stringify(p.before) !== JSON.stringify(normal)) n.before = p.before;
    if (p.after) n.after = p.after;
    if (Object.keys(n).length) notes[key] = { ...n, ...notes[key] };
  };

  // What there is, first: variables and features by name and number.
  interface Statement { p: Piece; kind: string; name: string; id: number; body: number; off: boolean; nameAt: number }
  const statements: Statement[] = [], own: { name: string; at: number; end: number; p: Piece }[] = [], given: typeof own = [], looks: Piece[] = [], order: { kind: string; key: string; p: Piece }[] = [];
  const baseFeatures: any[] = base?.features ?? [], baseById = new Map(baseFeatures.map((f) => [f.id, f]));
  const seen = new Map<string, number>();
  for (const p of list) attempt(() => {
    const s = t.slice(p.at, p.end);
    if (p === list[0] && /^schmishape\b/.test(s)) {
      if (!/^schmishape\s+text\s+1$/.test(s)) throw new Wrong('This app reads “schmishape text 1”.', p.at);
      order.push({ kind: 'head', key: 'head', p });
      return;
    }
    const variable = new RegExp(`^(var|shared)\\s+(${WORD})\\s*=`, 'u').exec(s);
    if (variable) {
      const pairs = variable[1] === 'var' ? [{ at: p.at + 3, end: p.end }] : cut(p.at + 6, p.end, ',').list;
      for (const q of pairs) {
        const m = new RegExp(`^\\s*(${WORD})\\s*=\\s*`, 'u').exec(t.slice(q.at, q.end));
        if (!m) throw new Wrong('A variable is written as name = value.', q.at);
        if (seen.has(m[1])) throw new Wrong(`There’s a variable ${m[1]} already, in line ${src.place(seen.get(m[1])!).line}.`, q.at);
        seen.set(m[1], q.at);
        (variable[1] === 'var' ? own : given).push({ name: m[1], at: q.at + m[0].length, end: q.end, p });
      }
      order.push({ kind: variable[1], key: `v:${variable[2]}`, p });
      return;
    }
    if (/^part\s/.test(s)) { looks.push(p); return; }
    const h = new RegExp(`^(suppressed\\s+)?(${WORD})`, 'u').exec(s);
    const word = h?.[2] ?? '';
    if (!TYPES.includes(word)) throw new Wrong(word ? `“${word}” isn’t a feature.${meant(word, [...TYPES, 'var', 'shared', 'part', 'suppressed'])}` : 'A feature, a variable (var) or a part belongs here.', p.at + (h?.[1]?.length ?? 0));
    let i = p.at + h![0].length;
    const space = () => { while (t[i] === ' ') i++; };
    space();
    const nameAt = i;
    let name = '';
    if (t[i] === '"') { const e = quoteEnd(t, i); name = unquote(t.slice(i, e), i); i = e; }
    else { const m = new RegExp(`^${WORD}`, 'u').exec(t.slice(i, p.end)); if (!m) throw new Wrong(`The ${word} needs a name, as in ${word} Plate { … }. One with spaces goes in quotes.`, i); name = m[0]; i += name.length; }
    space();
    const n = /^#(\d+)/.exec(t.slice(i, p.end));
    if (n) i += n[0].length;
    statements.push({ p, kind: typeOf(word), name, id: n ? Number(n[1]) : NaN, body: i, off: !!h![1], nameAt });
  });
  const taken = new Map<number, Statement>();
  for (const s of statements) if (!Number.isNaN(s.id)) { if (taken.has(s.id)) wrong.push(new Wrong(`#${s.id} is “${taken.get(s.id)!.name}” already, in line ${src.place(taken.get(s.id)!.p.at).line}. Leave the number out for a new feature.`, s.p.at)); else taken.set(s.id, s); }
  let next = Math.max(base?.next_id ?? 1, ...baseFeatures.map((f) => f.id + 1), ...[...taken.keys()].map((k) => k + 1), 1);
  for (const s of statements) if (Number.isNaN(s.id)) {
    // One without its number is the one of that name and kind, if there's one.
    const same = baseFeatures.filter((f) => f.name === s.name && f.type === s.kind && !taken.has(f.id));
    s.id = same.length === 1 ? same[0].id : next++;
    taken.set(s.id, s);
  }
  for (const s of statements) {
    const f = baseById.get(s.id);
    if (f && f.type !== s.kind) wrong.push(new Wrong(`#${s.id} is ${an(typeWord(f.type))}, ${f.name}, and can’t become ${an(typeWord(s.kind))}. Leave #${s.id} out for a new feature.`, s.p.at));
    order.push({ kind: 'feature', key: `f${s.id}`, p: s.p });
  }

  // Variables. Those shared by the document are only shown here, and changed where they are.
  const baseShared: string[] = base?.app?.shared ?? [], baseParameters: any[] = base?.parameters ?? [];
  const sharedNow = new Map((around.shared ?? []).map((v) => [v.name, v] as const)), variableNotes: Record<string, string> = {};
  // One of the whole document's can be used without a word, and comes in by being used.
  const variables = new Map<string, unknown>([...[...sharedNow.values()].map((v) => [v.name, v.value] as const), ...baseParameters.filter((p) => baseShared.includes(p.name)).map((p) => [p.name, p.value] as const), ...given.map((v) => [v.name, null] as const), ...own.map((v) => [v.name, null] as const)]);
  const parameters: any[] = [], shared = [...baseShared];
  for (const v of given) attempt(() => {
    const value = expression(t.slice(v.at, v.end), v.at, variables), old = baseParameters.find((p) => p.name === v.name);
    if (base && baseShared.includes(v.name)) { if (String(old?.value) !== String(value)) throw new Wrong(`${v.name} is shared by the whole document, so it isn’t changed here. Change it with the shared variables; it’s ${old?.value} now.`, v.at); return; }
    if (around.shared && String(sharedNow.get(v.name)?.value) !== String(value)) throw new Wrong(sharedNow.has(v.name) ? `${v.name} is shared by the whole document, and it’s ${sharedNow.get(v.name)!.value}.` : `The document has no shared variable ${v.name}. Write var for one of this Part Studio’s own.`, v.at);
    shared.push(v.name);
    variables.set(v.name, value);
    parameters.push({ name: v.name, value });
  });
  const mine: any[] = [];
  for (const v of own) attempt(() => {
    if (baseShared.includes(v.name)) throw new Wrong(`${v.name} is shared by the whole document. Give this one another name.`, v.p.at);
    const value = expression(t.slice(v.at, v.end), v.at, variables), old = baseParameters.find((p) => p.name === v.name);
    variables.set(v.name, value);
    mine.push(old && String(old.value) === String(value) ? old : { name: v.name, value });
  });
  // Where the shared ones stand among the others is the app's affair.
  const all = [...baseParameters.filter((p) => baseShared.includes(p.name)), ...parameters, ...mine];
  const sameOrder = base && all.length === baseParameters.length && own.map((v) => v.name).join() === baseParameters.filter((p) => !baseShared.includes(p.name)).map((p) => p.name).join();
  const params = sameOrder ? baseParameters.map((p) => all.find((x) => x.name === p.name)) : all;
  const values: Values = evaluateAll([...[...sharedNow.values()].filter((v) => !params.some((p) => p.name === v.name)), ...params]);
  const round = params.find((p) => typeof p.value === 'string' && !values.has(p.name)), roundAt = round && own.find((v) => v.name === round.name);
  if (roundAt && !wrong.length) wrong.push(new Wrong(`${round.name} doesn’t come to a number: it depends on itself, or divides by nothing.`, roundAt.at));

  // Features, from the top, each knowing the names above it.
  const names = Object.assign(new Names([], curves), { fold: true }), features: any[] = [], asks: number[] = [], lines = new Map<number, number>();
  for (const s of statements) names.later.add(s.name);

  /** Reads a value. `asked` takes a query the kernel has no selection for, with where in the feature it is. */
  const value = (a: number, b: number, key: string, path: string, asked: ((path: string, q: string, at: number) => any) | null): any => {
    while (a < b && /\s/.test(t[a])) a++;
    while (b > a && /\s/.test(t[b - 1])) b--;
    const s = t.slice(a, b);
    if (!s) throw new Wrong(`A value for ${key} is missing.`, a);
    if (s[0] === '[' && closing(t, a) === b) return cut(a + 1, b - 1, ',\n').list.map((p, i) => { const v = value(p.at, p.end, key, `${path}.${i}`, asked); return typeof v === 'string' && NUMBERS.has(key) && t[p.at] !== '"' ? expression(v, p.at, variables) : v; });
    if (s[0] === '{' && closing(t, a) === b) return object(a + 1, b - 1, path, asked);
    if (/^corner\(/.test(s)) throw new Wrong('A corner is written {faces: […], near: […]} outside a sketch.', a);
    if (SELECTION.has(key) || OWN_CALL.test(s)) {
      const q = readQuery(s, a, names, variables), sel = asSelection(q);
      if (sel) return sel;
      if (!asked) throw new Wrong('This place takes only what the kernel can look up: between, on, near, box, parallel, radius, and, or.', a);
      return asked(path, queryText(q, new Names(names.known(), {}, true)), a);
    }
    if (FACES.has(key) && /^faces\(/.test(s)) {
      const open = a + 5, close = closing(t, open), count = t.slice(close, b);
      const q = readQuery(t.slice(open + 1, close - 1) + count, open + 1, names, variables, true);
      if (!asked) throw new Wrong('A query can’t stand here.', a);
      const say = queryText({ query: q.query }, new Names(names.known(), {}, true));
      return asked(path, `faces(${say})${q.count ? queryText(q, new Names([], {}, true)).slice(queryText({ query: q.query }, new Names([], {}, true)).length) : ''}`, a);
    }
    const upTo = key === 'end' && /^(\w+)\(/.exec(s);
    if (upTo && UP_TO[upTo[1]] && closing(t, a + upTo[0].length - 1) === b) return { type: upTo[1], [UP_TO[upTo[1]]]: value(a + upTo[0].length, b - 1, UP_TO[upTo[1]], path, asked) };
    if (s === 'true' || s === 'false') return s === 'true';
    if (s === 'null') return null;
    if (DIRECTION.has(key) && DIRECTIONS[s]) return [...DIRECTIONS[s]];
    if (isNumber(s)) return Number(s);
    const plane = FEATURE.has(key) && ['top', 'front', 'right', 'origin'].includes(s);
    if (!plane && (FEATURE.has(key) || BODY.has(key) || /^(?:"(?:[^"\\]|\\.)*"|#\d+|[\p{L}_][\p{L}\p{N}_]*)(?:\.\d+)?:/u.test(s))) {
      const whole = names.take(t.slice(0, b), a, 0);
      if (whole && whole.end === b && FEATURE.has(key)) return whole.id;
      if (whole) return names.readKey(s, a);
      if (FEATURE.has(key)) throw new Wrong(`A feature or a face belongs here, not “${s}”.`, a);
    }
    if (s[0] === '"') { const e = quoteEnd(t, a); if (e !== b) throw new Wrong(`“${t.slice(e, b).trim()}” doesn’t belong after a quoted text.`, e); return unquote(s, a); }
    // A size with a sum or a unit in it, of a feature whose fields aren't known here.
    return !WORDS.has(key) && /[\s+*/()]|^[-\d.]/.test(s) ? expression(s, a, variables) : s;
  };
  const pairs = (a: number, b: number, eat: (key: string, from: number, to: number, p: Piece) => void, first?: (body: Piece[], left: string[]) => void) => {
    const { list: l, rest: r } = cut(a, b, ',\n');
    first?.(l, r);
    const had = new Set<string>();
    for (const p of l) attempt(() => {
      const s = t.slice(p.at, p.end), m = new RegExp(`^(?:(${WORD})|("(?:[^"\\\\]|\\\\.)*"))\\s*:`, 'u').exec(s);
      if (!m) throw new Wrong(`A field is written as name: value, and “${s.split('\n')[0].slice(0, 40)}” isn’t.${/^\S+\s*=/.test(s) ? ' It takes a colon, not =.' : ''}`, p.at);
      const key = m[1] ?? unquote(m[2], p.at);
      if (had.has(key)) throw new Wrong(`${key} is here twice.`, p.at);
      had.add(key);
      eat(key, p.at + m[0].length, p.end, p);
    });
    return r;
  };
  const object = (a: number, b: number, path: string, asked: any): any => {
    const out: any = {}, late: [string, number, number][] = [];
    pairs(a, b, (key, from, to) => { if (CURVE.has(key)) { out[key] = null; late.push([key, from, to]); } else out[key] = value(from, to, key, path ? `${path}.${key}` : key, asked); });
    for (const [key, from, to] of late) attempt(() => { out[key] = typeof out.sketch === 'number' ? curveValue(from, to, key, out.sketch) : value(from, to, key, `${path}.${key}`, asked); });
    return out;
  };
  /** Curves and points of a sketch by their names. */
  const curveValue = (a: number, b: number, key: string, sketch: number): any => {
    while (/\s/.test(t[a])) a++;
    const s = t.slice(a, b).trim();
    if (s[0] === '[') return cut(a + 1, a + s.length - 1, ',\n').list.map((p) => curveValue(p.at, p.end, key, sketch));
    const m = new RegExp(`^(${WORD}|\\d+)((?:\\.\\w+)?)$`, 'u').exec(s);
    if (!m) return value(a, b, key, key, null);
    const n = names.readCurve(sketch, m[1], a);
    return key === 'line' || key === 'curves' ? n : `${n}${m[2]}`;
  };

  for (const s of statements) {
    names.later.delete(s.name);
    lines.set(s.id, src.place(s.p.at).line);
    const f: any = { id: s.id, name: s.name, ...(s.off ? { suppressed: true } : {}), type: s.kind }, old = baseById.get(s.id)?.type === s.kind ? baseById.get(s.id) : null, key = `f${s.id}`;
    const mark = wrong.length;
    attempt(() => {
      let open = s.body;
      const inBraces = /^\s*on\s*(?=\{)/.exec(t.slice(open, s.p.end));
      if (inBraces) open = closing(t, open + inBraces[0].length);
      while (open < s.p.end && !(t[open] === '{' && /\s/.test(t[open - 1]) )) {
        if (t[open] === '"') open = quoteEnd(t, open); else if ('[{('.includes(t[open])) open = closing(t, open); else open++;
      }
      const head = t.slice(s.body, open);
      if (open >= s.p.end) throw new Wrong(`What the ${typeWord(s.kind)} does belongs in braces after its name: { … }.`, s.p.end);
      const close = closing(t, open);
      if (close < s.p.end) throw new Wrong(`“${t.slice(close, s.p.end).trim().split('\n')[0]}” doesn’t belong after “}”.`, close);
      // What's said behind “{” is about the whole, not about the first line in it.
      const about = src.comments.find((c) => c.at > open && c.at < close && !t.slice(open + 1, c.at).trim() && !t.slice(open + 1, c.at).includes('\n'));
      const inside = (body: Piece[], left: string[]) => {
        if (!about) return;
        const first = body[0] ? body[0].before : left;
        if (first[0] === about.text) first.shift();
        (notes[key] ??= {}).open = about.text;
      };
      if (s.kind === 'constrained_sketch') {
        const on = /^\s*on\s+/.exec(head);
        if (!on) throw new Wrong('A sketch says what it’s on, as in on top, on front, on right or on Plate:end.', s.body);
        f.plane = placement(s.body + on[0].length, open);
        const { list: body, rest: left, wrong: bad } = pieces(src, open + 1, close - 1, '\n');
        if (bad.length) throw bad[0];
        inside(body, left);
        const withs = body.filter((p) => /^with\s/.test(t.slice(p.at, p.end))), drawn = body.filter((p) => !withs.includes(p));
        for (const p of withs) { const m = /^with\s+(\w+)\s*:/.exec(t.slice(p.at, p.end)); if (m) { f[m[1]] = value(p.at + m[0].length, p.end, m[1], m[1], null); note(`${key}/${m[1]}`, p, []); } }
        const r = readSketch(drawn, { src, names, variables, values, wrong, value: (a, b, k) => value(a, b, k, k, null) }, old?.sketch ?? null, was.curves?.[s.id] ?? {});
        f.sketch = r.sketch;
        if (Object.keys(r.curves).length) curves[s.id] = r.curves;
        if (wrong.length === mark) drawn.forEach((p, i) => note(`${key}/${r.keys[i]}`, p, []));
        if (left.length) notes[`${key}/end`] = { before: left };
      } else {
        if (head.trim()) throw new Wrong(`“${head.trim()}” doesn’t belong before “{”.`, s.body + head.search(/\S/));
        const kinds = FIELDS[s.kind], late: [string, number, number][] = [];
        const asked = (path: string, q: string, at: number) => {
          const before = was.queries?.[s.id]?.[path], got = before?.q === q ? before.got : null;
          if (got === null && around.queries === false) throw new Wrong(q.startsWith('faces(') ? 'Faces can’t be asked for by what they are yet. Name them, as in [Plate:end]; faces_list has their names.' : 'This can’t be looked up yet. Edges can be asked for by between, on with a face’s name, near, box, parallel, radius, and, or, and without a count. edges_list has each edge’s select.', at);
          if (got === null && !asks.includes(s.id)) asks.push(s.id);
          (queries[s.id] ??= {})[path] = { q, got };
          return got;
        };
        const left = pairs(open + 1, close - 1, (k, from, to, p) => {
          const kind = kinds?.[k], raw = t.slice(from, to).trim(), start = from + t.slice(from, to).search(/\S/);
          if (kinds && !(k in kinds)) { const m = meant(k, Object.keys(kinds)); if (m) throw new Wrong(`${typeWord(s.kind)} has no “${k}”.${m}`, p.at); }
          note(`${key}/${k}`, p, []);
          if (kind === true) f[k] = expression(raw, raw ? start : from, variables);
          else if (Array.isArray(kind) && raw[0] !== '{' && !(k === 'end' && /^up_to_\w+\(/.test(raw))) { if (!kind.includes(raw)) throw new Wrong(`${k} is ${kind.slice(0, -1).join(', ')} or ${kind[kind.length - 1]}, not “${raw}”.${meant(raw, kind)}`, start); f[k] = raw; }
          else if (CURVE.has(k)) { f[k] = null; late.push([k, from, to]); }
          else f[k] = value(from, to, k, k, asked);
        }, inside);
        // Where the kernel wants a whole placement, not only a plane.
        for (const k of PLACED[s.kind] ?? []) if (typeof f[k] === 'string') f[k] = { on_plane: f[k] };
        for (const [k, from, to] of late) attempt(() => { f[k] = typeof f.sketch === 'number' ? curveValue(from, to, k, f.sketch) : value(from, to, k, k, asked); });
        if (left.length) notes[`${key}/end`] = { before: left };
        for (const [k, need] of Object.entries(NEEDS[s.kind] ?? {})) if (wrong.length === mark && !need.some((n) => n in f)) throw new Wrong(`The ${typeWord(s.kind)} ${s.name} needs ${k}.`, s.p.at);
      }
    });
    names.add(f);
    const whole = wrong.length > mark ? f : settled(f, old), torn = Object.keys(whole).find((k) => isFolded(whole[k]));
    if (torn) wrong.push(new Wrong(`${torn} stands for a long text that isn’t shown here, and has to stay with ${old ? old.name : 'the feature it was in'} as it was.`, s.p.at));
    features.push(whole);
  }

  function placement(a: number, b: number): any {
    const [first, ...more] = cut(a, b, ',').list;
    if (!first) throw new Wrong('What the sketch is on is missing.', a);
    const v = value(first.at, first.end, 'on_plane', '', null);
    if (v && typeof v === 'object') return v;
    if (!more.length) return { on_plane: v };
    const out: any = { origin: [0, 0, 0] };
    for (const p of more) {
      const m = /^(z|x|origin)\s+/.exec(t.slice(p.at, p.end));
      if (!m) throw new Wrong('Only z, x and origin can stand here, as in on Plate:end, z +y.', p.at);
      out[m[1]] = value(p.at + m[0].length, p.end, m[1], '', null);
    }
    if (typeof v !== 'string' || !v.includes(':')) throw new Wrong('z, x and origin go with a face. A plane has its own.', more[0].at);
    return { ...out, z: out.z ?? [0, 0, 1], on_face: v };
  }

  /** The feature as the document had it, wherever it says the same as before. Both by the names there are now, so that one that's only renamed is no change to what uses it. */
  function settled(f: any, old: any | null): any {
    if (!old) return f;
    const nowKept = { queries } as Kept, oldKept = { queries: was.queries } as Kept;
    if (saying(f, names, nowKept) === saying(old, names, oldKept) && !(f.type === 'constrained_sketch' && JSON.stringify(sorted(f.sketch)) !== JSON.stringify(sorted(old.sketch)))) return old;
    const one = (x: any, k: string, n: Names, q: Kept) => JSON.stringify(JSON.parse(saying({ id: 0, name: '', type: k === 'plane' && x.type === 'constrained_sketch' ? 'constrained_sketch' : 'x', ...(k === 'plane' && x.type === 'constrained_sketch' ? { sketch: {} } : {}), [k]: x[k], ...(k === 'points' ? { sketch: x.sketch } : {}) }, n, q)));
    const out: any = {};
    for (const k of Object.keys(old)) {
      if (k === 'id' || k === 'type') out[k] = old[k];
      else if (k === 'name') out.name = f.name;
      else if (k === 'suppressed') { if (f.suppressed) out.suppressed = true; }
      else if (k === 'app') out.app = old.app;
      else if (!(k in f)) { if (isDefault(old.type, k, old[k])) out[k] = old[k]; }
      else out[k] = k === 'sketch' && typeof f.sketch === 'object' ? (JSON.stringify(sorted(f.sketch)) === JSON.stringify(sorted(old.sketch)) ? old.sketch : f.sketch) : one(f, k, names, nowKept) === one(old, k, names, oldKept) && f[k] !== null ? old[k] : f[k];
    }
    for (const k of Object.keys(f)) if (!(k in out)) out[k] = f[k];
    // The numbers of a hole's holes go with its points, and the kernel gives new ones.
    if (old.type === 'hole' && JSON.stringify(out.points) !== JSON.stringify(old.points) && JSON.stringify(out.numbers) === JSON.stringify(old.numbers)) { delete out.numbers; delete out.gone; }
    // What the app's dialog last showed doesn't hold for something changed outside it.
    const said = (x: any) => { const { app: _a, name: _n, suppressed: _s, ...r } = x; return JSON.stringify(r); };
    if (out.app?.dialog && said(out) !== said(old)) { const { dialog: _d, ...app } = out.app; if (Object.keys(app).length) out.app = app; else delete out.app; }
    return out;
  }

  const parts: Record<string, any> = {};
  for (const p of looks) attempt(() => {
    const open = t.indexOf('{', p.at), name = t.slice(p.at + 4, open < 0 || open > p.end ? p.end : open).trim();
    if (open < 0 || open > p.end) throw new Wrong('How a part looks belongs in braces: part Plate { name: "Base plate", color: "#5b6f82" }.', p.end);
    const body = names.readKey(name, t.indexOf(name, p.at + 4)), look: any = {};
    pairs(open + 1, closing(t, open) - 1, (k, from, to) => { const raw = t.slice(from, to).trim(), start = from + t.slice(from, to).search(/\S/); look[k] = raw[0] === '"' ? unquote(raw, start) : value(from, to, k, k, null); });
    parts[body] = look;
    order.push({ kind: 'part', key: `p:${body}`, p });
  });

  order.sort((a, b) => a.p.at - b.p.at);
  let last = '';
  const blocks = new Map<string, Block>();
  for (const o of order) {
    const name = o.key.slice(2);
    if (o.kind === 'var') {
      // The comment behind a variable is what's written about it, which the app shows too.
      const old = base?.app?.variable_notes?.[name];
      if (o.p.after) variableNotes[name] = noteLine(old) === o.p.after ? old : o.p.after.replace(/^\/\/\s*/, '');
      if (!variableNotes[name]) delete variableNotes[name];
    } else if (o.kind === 'shared') {
      const known = noteLine(sharedNow.get(name)?.note);
      if (known && o.p.after && o.p.after !== known) wrong.push(new Wrong(`What’s written about ${name} belongs to the whole document, so it isn’t changed here. Change it with the shared variables.`, o.p.at));
      if (known) o.p.after = '';
    }
    let end = t.indexOf('\n', o.p.end);
    if (end < 0) end = t.length;
    blocks.set(o.key, { line: src.place(o.p.at).line, text: text.slice(o.p.at, end).trimEnd() });
    note(o.key, o.kind === 'var' ? { ...o.p, after: '' } : o.p, usual(o.kind, last));
    last = o.kind;
  }
  if (rest.length) notes.end = { before: rest };

  if (wrong.length) {
    const once = new Map(wrong.map((w) => [`${w.at} ${w.message}`, w]));
    return { doc: null, problems: [...once.values()].sort((a, b) => a.at - b.at).map((w) => src.problem(w)), asks: [], lines, blocks };
  }
  const { text: _t, parts: _p, shared: _s, variable_notes: oldNotes = {}, ...app } = base?.app ?? {};
  const text1: Kept = { ...(Object.keys(curves).length ? { curves } : {}), ...(Object.keys(queries).length ? { queries } : {}), ...(Object.keys(notes).length ? { notes } : {}) };
  // A look of a part no feature makes isn't shown in the text, so it's not taken for deleted.
  for (const [k, v] of Object.entries(base?.app?.parts ?? {})) if (!baseById.has(Number(/^f(\d+)/.exec(k)?.[1]))) parts[k] = v;
  if (Object.keys(parts).length) app.parts = JSON.stringify(sorted(parts)) === JSON.stringify(sorted(base?.app?.parts)) ? base.app.parts : parts;
  if (shared.length) app.shared = shared;
  // What's written about a variable that isn't there is left alone.
  const gone = new Set([...baseParameters.map((p) => p.name), ...own.map((v) => v.name)]), noted = { ...Object.fromEntries(Object.entries(oldNotes).filter(([n]) => !gone.has(n))), ...variableNotes };
  if (Object.keys(noted).length) app.variable_notes = JSON.stringify(sorted(noted)) === JSON.stringify(sorted(oldNotes)) ? oldNotes : noted;
  if (Object.keys(text1).length) app.text = JSON.stringify(sorted(text1)) === JSON.stringify(sorted(base?.app?.text)) ? base.app.text : text1;
  const whole = base ?? { format: 'coreshape-document', version: 1, units: 'mm' };
  // In the order the document had them, so that one that's the same is the same to the letter.
  const kept = Object.fromEntries([...Object.keys(base?.app ?? {}), ...Object.keys(app)].filter((k) => k in app).map((k) => [k, app[k]]));
  const doc: any = { ...whole, next_id: next, parameters: params, features, app: kept };
  if (!Object.keys(kept).length) delete doc.app;
  return { doc, problems: [], asks, lines, blocks };
}

const PLACED: Record<string, string[]> = { sketch: ['plane'], solid: ['at'], transform: ['from', 'to'] };

/** What a feature can't do without, each as one of some fields. */
const NEEDS: Record<string, Record<string, string[]>> = {
  extrude: { 'a sketch, or regions or faces': ['sketch', 'regions', 'faces'], 'a length, or an end': ['length', 'end'] },
  revolve: { 'a sketch, or regions': ['sketch', 'regions'] },
  fillet: { edges: ['edges'], 'a radius': ['radius'] },
  chamfer: { edges: ['edges'], 'a distance': ['distance'] },
  shell: { 'a thickness': ['thickness'] },
  hole: { 'a sketch, a plane or a face to say where': ['sketch', 'plane', 'face'] },
};
