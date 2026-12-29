// A sketch as text and back: a line for each curve, with what holds it by itself behind it, and then what ties curves
// together. Coordinates are only where the solver starts, so they're written to a ten-thousandth of a millimetre, and one
// that isn't touched keeps all its digits.
import { evaluate, expression, isNumber, type Values } from './expression';
import { type Names } from './names';
import { pointText, quotedKey, valueText } from './fields';
import { a as an, closing, meant, pieces, Wrong, type Source } from './scan';
import { chordSpots, keptAs, settles, splineRound, splineThrough } from '../sketch/curves';
import { asSelection, readQuery, selectionText } from './query';

type P = [number, number];
const round = (v: number) => Number(v.toFixed(4)) + 0;
const at = (p: P) => `[${p.map((v) => (typeof v === 'number' ? round(v) : v)).join(', ')}]`;

/** A spline written by the points it goes through stays on them, as one that's drawn does. */
const onItsPoints = (e: any) => {
  if (e.type !== 'spline' || e.points || !Array.isArray(e.through) || !e.through.every((p: any) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) return e;
  const { through, ...rest } = e, loop = e.closed === true ? splineRound(through) : null, s = e.closed === true ? loop?.shape : splineThrough(through), u = loop?.u ?? chordSpots(through);
  return s && settles(s, u) ? { ...rest, ...keptAs(s, u) } : e;
};

/** What each constraint is between, and those where the order says nothing. */
const BETWEEN: Record<string, string[]> = {
  coincident: ['a', 'b'], horizontal: ['a', 'b'], vertical: ['a', 'b'], parallel: ['a', 'b'], perpendicular: ['a', 'b'], tangent: ['a', 'b'], equal: ['a', 'b'], midpoint: ['point', 'line'],
  concentric: ['a', 'b'], symmetric: ['a', 'b', 'about'], normal: ['a', 'b'],
};
const SIZES: Record<string, string[]> = {
  distance: ['a', 'b'], horizontal_distance: ['a', 'b'], vertical_distance: ['a', 'b'], radius: ['of'], diameter: ['of'], angle: ['a', 'b'], major_radius: ['of'], minor_radius: ['of'],
};
const SHORT: Record<string, string> = { horizontal_distance: 'dx', vertical_distance: 'dy' };
const LONG: Record<string, string> = Object.fromEntries(Object.entries(SHORT).map(([a, b]) => [b, a]));
const EITHER = new Set(['coincident', 'horizontal', 'vertical', 'parallel', 'perpendicular', 'tangent', 'equal', 'concentric']);
const needs = (type: string) => (['horizontal', 'vertical', 'distance', 'angle'].includes(type) ? 1 : (BETWEEN[type] ?? SIZES[type]).length);

/** The points a curve is written by, in the order they're written. */
const SLOTS: Record<string, string[]> = { line: ['start', 'end'], arc: ['start', 'end', 'center'], circle: ['center'], point: ['at'] };
const slotRef = (e: any, slot: string) => (e.type === 'point' ? String(e.id) : `${e.id}.${slot}`);
const KNOWN_KEYS: Record<string, string[]> = { line: [], arc: ['radius'], circle: ['radius'], point: [] };
const simple = (e: any) => SLOTS[e.type] && Object.keys(e).every((k) => ['id', 'type', 'construction', ...SLOTS[e.type], ...KNOWN_KEYS[e.type]].includes(k));

/** What tells a constraint from others: what it is and what it's between. */
export const between = (c: any) => {
  const of = (BETWEEN[c.type] ?? SIZES[c.type] ?? []).map((k) => c[k] ?? '');
  return `${c.type}(${(EITHER.has(c.type) ? of.sort() : c.type === 'symmetric' ? [...of.slice(0, 2).sort(), of[2]] : of).join()})${BETWEEN[c.type] || SIZES[c.type] ? '' : JSON.stringify({ ...c, id: 0 })}`;
};

export interface Line { key: string; text: string }

/** The lines of a sketch's body. */
export function sketchLines(s: any, id: number, names: Names, wide: number): Line[] {
  const out: Line[] = [], entities: any[] = s.entities ?? [], constraints: any[] = s.constraints ?? [];
  const written = new Set<any>(), placed = new Set(['origin']);
  const label = (e: any) => { const n = names.curve(id, e.id); return n === String(e.id) ? n : `${n} #${e.id}`; };
  const ref = (r: string) => pointText(r, id, names);
  for (const e of entities) {
    const parts: string[] = [];
    const take = (f: (c: any) => boolean) => { const c = constraints.find((x) => !written.has(x) && !x.reference && f(x)); if (c) written.add(c); return c; };
    if (simple(e)) {
      const slots = SLOTS[e.type].map((slot) => {
        const own = slotRef(e, slot), c = take((x) => x.type === 'coincident' && ((x.a === own && placed.has(x.b)) || (x.b === own && placed.has(x.a))));
        return c ? ref(c.a === own ? c.b : c.a) : at(e[slot]);
      });
      SLOTS[e.type].forEach((slot) => placed.add(slotRef(e, slot)));
      parts.push(e.type === 'line' ? `${slots[0]} -> ${slots[1]}` : e.type === 'arc' ? `${slots[0]} -> ${slots[1]}, center ${slots[2]}` : slots[0]);
      for (const w of ['horizontal', 'vertical']) if (e.type === 'line' && take((c) => c.type === w && c.a === String(e.id) && !c.b)) parts.push(w);
      if (e.type === 'line') { const c = take((x) => x.type === 'distance' && x.a === String(e.id) && !x.b); if (c) parts.push(`length = ${c.value}`); }
      if (e.type === 'arc' || e.type === 'circle') {
        const c = take((x) => (x.type === 'radius' || x.type === 'diameter') && x.of === String(e.id));
        if (c) parts.push(`${c.type} = ${c.value}`);
        else if (e.type === 'circle') parts.push(`radius ~${round(e.radius)}`);
      }
      if (e.construction) parts.push('construction');
      out.push({ key: `e${e.id}`, text: `${e.type} ${label(e)}: ${parts.join(', ')}` });
    } else if (e.type === 'projected' && e.from && (Object.keys(e.from).length === 1 || (Object.keys(e.from).length === 2 && names.type(e.from.sketch) === 'constrained_sketch' && e.from.entity !== undefined)) && Object.keys(e).every((k) => ['id', 'type', 'from', 'geometry', 'construction'].includes(k))) {
      const from = e.from.sketch !== undefined ? `${names.feature(e.from.sketch)}.${pointText(String(e.from.entity), e.from.sketch, names)}` : e.from.edge ? selectionText(e.from.edge, names) : `corner(${[...e.from.vertex.faces?.map((f: string) => names.key(f)) ?? [], ...(e.from.vertex.near ? [`near [${e.from.vertex.near.join(', ')}]`] : [])].join(', ')})`;
      out.push({ key: `e${e.id}`, text: `${e.construction === false ? 'use' : 'guide'} ${label(e)}: ${from}` });
    } else {
      const { id: _i, type, ...rest } = e;
      out.push({ key: `e${e.id}`, text: `${type} ${label(e)}: ${valueText(rest, '', names, id)}` });
    }
  }
  const groups = new Map<string, any[]>(), sizes: any[] = [], others: any[] = [];
  for (const c of constraints) {
    if (written.has(c)) continue;
    const keys = Object.keys(c), plain = [...(BETWEEN[c.type] ?? SIZES[c.type] ?? []), 'id', 'type', ...(SIZES[c.type] ? ['value', 'reference'] : [])];
    if (keys.some((k) => !plain.includes(k)) || !(BETWEEN[c.type] || SIZES[c.type])) others.push(c);
    else if (SIZES[c.type]) sizes.push(c);
    else groups.set(c.type, [...(groups.get(c.type) ?? []), c]);
  }
  const args = (c: any) => `(${(BETWEEN[c.type] ?? SIZES[c.type]).filter((k) => c[k] !== undefined).map((k) => ref(c[k])).join(', ')})`;
  for (const [type, list] of groups) {
    let line = '', first = list[0];
    for (const c of list) {
      const a = args(c);
      if (line && line.length + a.length + 1 > wide) { out.push({ key: between(first), text: line }); line = ''; }
      if (!line) { line = type + a; first = c; } else line += ` ${a}`;
    }
    out.push({ key: between(first), text: line });
  }
  // Where a point is from the origin, both ways at once.
  const from = (type: string, of: string) => sizes.find((c) => c.type === type && c.a === 'origin' && c.b === of && !c.reference);
  const pairs = new Map<any, any>();
  for (const c of sizes) if (c.type === 'horizontal_distance' && c === from(c.type, c.b)) { const y = from('vertical_distance', c.b); if (y) pairs.set(c, y); }
  const paired = new Set(pairs.values());
  for (const c of sizes) if (pairs.has(c)) out.push({ key: between(c), text: `at(${ref(c.b)}) = [${c.value}, ${pairs.get(c).value}]` }); else if (!paired.has(c)) out.push({ key: between(c), text: `${SHORT[c.type] ?? c.type}${args(c)}${c.reference ? ' measured' : ` = ${c.value}`}` });
  for (const c of others) { const { id: _i, ...rest } = c; out.push({ key: between(c), text: `constraint ${valueText(rest, '', names, id)}` }); }
  for (const [k, v] of Object.entries(s)) if (!['format', 'version', 'entities', 'constraints', 'next_entity', 'next_constraint'].includes(k)) out.push({ key: k, text: `${quotedKey(k)}: ${valueText(v, k, names, id)}` });
  return out;
}

export interface SketchRead { sketch: any; curves: Record<string, string>; keys: string[] }
interface Reader { src: Source; names: Names; variables: { has(n: string): boolean; keys(): Iterable<string> }; values: Values; wrong: Wrong[]; value(a: number, b: number, key: string): any }

/** Reads a sketch's lines. `had` is the sketch as the document has it, for numbers and digits the text doesn't show. */
export function readSketch(list: { at: number; end: number }[], r: Reader, had: any | null, hadCurves: Record<string, string>): SketchRead {
  const t = r.src.plain, curves: Record<string, string> = {}, entities: any[] = [], constraints: any[] = [], keys: string[] = [], more: Record<string, any> = {};
  const old = new Map<number, any>((had?.entities ?? []).map((e: any) => [e.id, e]));
  let next = Math.max(had?.next_entity ?? 1, ...[...old.keys()].map((k) => k + 1), 1);
  const lineOf = new Map<number, number>();
  const places = new Map<string, P>([['origin', [0, 0]]]), shifted = new Set<string>();
  const heads = new Map<{ at: number; end: number }, { id: number; type: string; body: number }>();

  // The curves' numbers first, as a constraint can stand above a curve it's about.
  const word = '[\\p{L}_][\\p{L}\\p{N}_]*';
  const head = new RegExp(`^(${word})\\s+(?:(${word})(?:\\s*#(\\d+))?|#?(\\d+))\\s*:`, 'u');
  for (const p of list) {
    const m = head.exec(t.slice(p.at, p.end));
    if (!m) continue;
    let id = Number(m[3] ?? m[4] ?? NaN);
    if (Number.isNaN(id)) id = Number(Object.entries(hadCurves).find(([k, n]) => n === m[2] && !lineOf.has(Number(k)))?.[0] ?? next);
    if (lineOf.has(id)) { r.wrong.push(new Wrong(`There’s a curve ${id} already, in line ${r.src.place(lineOf.get(id)!).line}.`, p.at)); continue; }
    if (m[2] && Object.values(curves).includes(m[2])) r.wrong.push(new Wrong(`There’s a curve called “${m[2]}” already.`, p.at));
    next = Math.max(next, id + 1);
    lineOf.set(id, p.at);
    if (m[2]) curves[id] = m[2];
    heads.set(p, { id, type: m[1], body: p.at + m[0].length });
  }
  const label = (s: string, where: number): number => {
    if (/^\d+$/.test(s)) { if (!lineOf.has(Number(s))) throw new Wrong(`This sketch has no curve ${s}.`, where); return Number(s); }
    const hit = Object.entries(curves).find(([, n]) => n === s);
    if (!hit) throw new Wrong(`This sketch has no curve called “${s}”.${meant(s, Object.values(curves))}`, where);
    return Number(hit[0]);
  };
  const reference = (s: string, where: number): string => {
    if (['origin', 'x_axis', 'y_axis'].includes(s)) return s;
    const m = new RegExp(`^(${word}|\\d+)(\\.(?:start|end|center|major|[pt]\\d+))?$`, 'u').exec(s);
    if (!m) throw new Wrong(`“${s}” isn’t a curve or a point of one, such as 3, 3.start, 3.center or origin.`, where);
    return `${label(m[1], where)}${m[2] ?? ''}`;
  };
  const split = (a: number, b: number, cut = ',') => { const s = pieces(r.src, a, b, cut); if (s.wrong.length) throw s.wrong[0]; return s.list; };
  const attempt = (f: () => void) => { try { f(); } catch (e) { if (!(e instanceof Wrong)) throw e; r.wrong.push(e); } };
  const size = (s: string, where: number) => expression(s, where, r.variables);

  const said = (ref: string) => curves[Number(ref)] ?? ref;
  const kindOf = new Map([...heads.values()].map((h) => [String(h.id), h.type]));
  /** Kept from the kernel, whose word for it would be a number nobody sees here. */
  const points = (word: string, refs: [string, number][]) => {
    for (const [ref, where] of refs) if (ref !== 'origin' && !ref.includes('.') && kindOf.get(ref) !== 'point') {
      const kind = kindOf.get(ref), name = said(ref);
      throw new Wrong(kind === 'line' ? `${word} is between points, and ${name} is a line. Write ${name}.start, or distance(origin, ${name}) for how far off the line is.` : `${word} is between points, and ${name} ${kind ? `is ${an(kind)}. Write ${name}.center or an end of it` : 'isn’t one'}.`, where);
    }
  };
  for (const p of list) attempt(() => {
    const h = heads.get(p), text = t.slice(p.at, p.end);
    if (h) {
      keys.push(`e${h.id}`);
      try { return curve(h, p); } catch (e) {
        // What starts from it isn't wrong for that.
        for (const x of ['', '.start', '.end', '.center']) if (!places.has(h.id + x)) places.set(h.id + x, [0, 0]);
        throw e;
      }
    }
    const field = new RegExp(`^(${word})\\s*:`, 'u').exec(text);
    if (field) { keys.push(field[1]); more[field[1]] = r.value(p.at + field[0].length, p.end, field[1]); return; }
    const raw = /^constraint\s+/.exec(text);
    if (raw) { const c = r.value(p.at + raw[0].length, p.end, ''); keys.push(between(c)); constraints.push(c); return; }
    const m = /^([\p{L}_]+)\s*(?=\()/u.exec(text), type = m && (LONG[m[1]] ?? m[1]);
    if (!m || !type || !(BETWEEN[type] || SIZES[type] || type === 'at')) {
      const first = (/^[^\s(:]+/.exec(text)?.[0] ?? text[0]), all = [...Object.keys(SLOTS), 'use', 'guide', 'spline', 'ellipse', ...Object.keys(BETWEEN), ...Object.keys(SIZES), 'dx', 'dy', 'at'];
      throw new Wrong(SLOTS[first] ? `A ${first} needs a number or a name and a colon, as in ${first} ${next}: …` : `“${first}” isn’t a curve or a constraint.${meant(first, all)}`, p.at);
    }
    let i = p.at + m[0].length, first = true;
    if (type === 'at') {
      const close = t.indexOf(')', i), eq = /^\)\s*=\s*(?=\[)/.exec(t.slice(close, p.end));
      if (close < 0 || !eq || closing(t, close + eq[0].length) !== p.end) throw new Wrong('A point is held in its place as in at(1.start) = [20, width / 2].', p.at);
      const b = reference(t.slice(i + 1, close).trim(), i + 1), xy = split(close + eq[0].length + 1, p.end - 1);
      if (xy.length !== 2) throw new Wrong('A place in a sketch is two values, [x, y].', close + eq[0].length);
      points('at', [[b, i + 1]]);
      ['horizontal_distance', 'vertical_distance'].forEach((w, k) => constraints.push({ type: w, a: 'origin', b, value: size(t.slice(xy[k].at, xy[k].end), xy[k].at) }));
      keys.push(between(constraints[constraints.length - 2]));
      return;
    }
    while (t[i] === '(') {
      const open = i;
      let close = t.indexOf(')', i);
      if (close < 0 || close >= p.end) throw new Wrong('This bracket is never closed.', i);
      const args = split(i + 1, close), of = BETWEEN[type] ?? SIZES[type];
      if (args.length < needs(type) || args.length > of.length) throw new Wrong(`${m[1]} is between ${needs(type) === of.length ? of.length : `${needs(type)} or ${of.length}`} things, and here ${args.length === 1 ? 'is 1' : `are ${args.length}`}.`, open);
      const c: any = { type };
      args.forEach((a, k) => { c[of[k]] = reference(t.slice(a.at, a.end), a.at); });
      if (type === 'horizontal_distance' || type === 'vertical_distance') points(m[1], args.map((a, k) => [c[of[k]], a.at]));
      if (first) keys.push(between(c));
      first = false;
      constraints.push(c);
      i = close + 1;
      while (i < p.end && t[i] === ' ') i++;
      if (!SIZES[type]) continue;
      if (t[i] === '=') { let v = i + 1; while (t[v] === ' ') v++; c.value = size(t.slice(v, p.end), v); return; }
      if (t.slice(i, p.end) === 'measured') { c.reference = true; return; }
      throw new Wrong(`A size belongs here, as in ${m[1]}(…) = 20, or “measured” for one that only shows what it is.`, Math.min(i, p.end));
    }
    if (i < p.end) throw new Wrong(`“${t.slice(i, p.end)}” doesn’t belong here.${SIZES[type] ? '' : ' Only sizes have a value.'}`, i);
  });

  function curve(h: { id: number; type: string; body: number }, p: { at: number; end: number }) {
    const { id, type } = h, before = old.get(id), was = before?.type === type ? before : null, slots = SLOTS[type];
    if (type === 'use' || type === 'guide') {
      let a = h.body;
      while (t[a] === ' ') a++;
      const s = t.slice(a, p.end), corner = /^corner\(/.exec(s);
      // A curve of a sketch, or a point of one, as in Outline.bottom.end.
      const other = /^("(?:[^"\\]|\\.)*"|[\p{L}_][\p{L}\p{N}_]*|#\d+)\.([^\s().]+)(\.\w+)?$/u.exec(s), of = other && r.names.take(s, 0, a);
      let from: any;
      if (of && r.names.type(of.id) === 'constrained_sketch') {
        const n = other![2] === 'origin' ? 'origin' : r.names.readCurve(of.id, other![2], a + of.end + 1);
        from = { sketch: of.id, entity: other![3] ? `${n}${other![3]}` : n };
      } else if (corner) {
        const faces: string[] = [];
        let near: any;
        for (const x of split(a + corner[0].length, p.end - 1)) { const w = t.slice(x.at, x.end); if (w.startsWith('near')) near = r.value(x.at + 4, x.end, 'near'); else faces.push(r.names.readKey(w, x.at)); }
        from = { vertex: { ...(faces.length ? { faces } : {}), ...(near ? { near } : {}) } };
      } else {
        const edge = asSelection(readQuery(s, a, r.names, r.variables));
        if (!edge) throw new Wrong('A sketch takes an edge by its faces here, as in between(Plate:end, Plate:side.1), or a curve of a sketch above it, as in Outline.bottom.', a);
        from = { edge };
      }
      const o = before?.type === 'projected' ? before : null, same = o && JSON.stringify(o.from) === JSON.stringify(from);
      entities.push(same && (o.construction === false) === (type === 'use') ? o : { id, type: 'projected', from, ...(same && o.geometry ? { geometry: o.geometry } : {}), ...(type === 'use' ? { construction: false } : {}) });
      return;
    }
    if (!slots || /^\s*\{/.test(t.slice(h.body, p.end))) {
      if (!/^\s*\{/.test(t.slice(h.body, p.end))) throw new Wrong(`“${type}” isn’t a curve written this way.${meant(type, [...Object.keys(SLOTS), 'use', 'guide'])} Others are written with their fields, as in spline 4: {through: [[0, 0], [5, 4], [10, 0]]}.`, p.at);
      const e = onItsPoints({ id, type, ...r.value(h.body, p.end, '') });
      entities.push(before && JSON.stringify(sorted(before)) === JSON.stringify(sorted(e)) ? before : e);
      return;
    }
    const e: any = { id, type }, held = (c: any) => constraints.push(c);
    let moved = !was;
    const place = (slot: string, a: number, b: number) => {
      while (t[a] === ' ') a++;
      const s = t.slice(a, b).trim(), own = slotRef(e, slot);
      if (!s) throw new Wrong('A place belongs here, such as [10, 0] or the end of another curve, 1.end.', a);
      if (s[0] === '[') {
        const xy = split(a + 1, a + s.length - 1).map((x) => { const v = t.slice(x.at, x.end); if (!isNumber(v)) throw new Wrong('A curve’s place is in numbers, as it’s only where it starts from. Hold it where it belongs with dx(origin, …) = … and dy(origin, …) = …', x.at); return Number(v); });
        if (xy.length !== 2) throw new Wrong('A place in a sketch is two numbers, [x, y].', a);
        const o = was?.[slot] as P | undefined, still = o && o.every((v, i) => round(v) === round(xy[i]));
        if (!still) { moved = true; shifted.add(own); }
        e[slot] = still ? o : xy;
      } else {
        const to = reference(s, a), there = places.get(to);
        if (!there) throw new Wrong(`${s} isn’t a point whose place is known yet. Write its place as [x, y] here, and coincident(${curves[id] ?? id}${slot === 'at' ? '' : `.${slot}`}, ${s}) below.`, a);
        const tied = (had?.constraints ?? []).some((c: any) => c.type === 'coincident' && ((c.a === own && c.b === to) || (c.b === own && c.a === to)));
        const still = tied && was?.[slot] && !shifted.has(to);
        if (!still) { moved = true; shifted.add(own); }
        e[slot] = still ? was[slot] : [...there];
        held({ type: 'coincident', a: own, b: to });
      }
      places.set(own, e[slot]);
    };
    const [first, ...rest] = split(h.body, p.end);
    if (!first) throw new Wrong(`Where the ${type} is belongs after the colon.`, h.body);
    let ends = false, radius: number | null = null;
    if (type === 'line' || type === 'arc') {
      const arrow = t.slice(first.at, first.end).indexOf('->');
      if (arrow < 0) throw new Wrong(`A${type === 'arc' ? 'n arc' : ' line'} goes from one place to another, as in [0, 0] -> [10, 0].`, first.at);
      place('start', first.at, first.at + arrow);
      place('end', first.at + arrow + 2, first.end);
    } else place(slots[0], first.at, first.end);
    for (const x of rest) {
      const s = t.slice(x.at, x.end), sized = /^(length|radius|diameter)\s*=\s*/.exec(s), about = /^radius\s*~\s*/.exec(s);
      if (type === 'arc' && /^center\s/.test(s)) { place('center', x.at + 6, x.end); ends = true; }
      else if (s === 'construction') e.construction = true;
      else if ((s === 'horizontal' || s === 'vertical') && type === 'line') held({ type: s, a: String(id) });
      else if (sized && (sized[1] === 'length') === (type === 'line') && type !== 'point') {
        const value = size(s.slice(sized[0].length), x.at + sized[0].length), n = evaluate(value, r.values);
        held(sized[1] === 'length' ? { type: 'distance', a: String(id), value } : { type: sized[1], of: String(id), value });
        if (n !== null && sized[1] !== 'length') radius = sized[1] === 'radius' ? n : n / 2;
      } else if (about && type === 'circle' && isNumber(s.slice(about[0].length))) {
        const v = Number(s.slice(about[0].length));
        radius = was && round(was.radius) === round(v) ? was.radius : v;
        if (radius !== was?.radius) moved = true;
      } else throw new Wrong(/^radius\s+[\d.]/.test(s) ? `Write radius = ${s.slice(6).trim()} to hold it at that, or radius ~${s.slice(6).trim()} for where it starts.` : `“${s}” doesn’t go with a ${type}.${meant(s.split(/[\s=~]/)[0], ['horizontal', 'vertical', 'construction', 'length', 'radius', 'diameter', 'center'])}`, x.at);
    }
    if (type === 'arc') {
      if (!ends) throw new Wrong('An arc needs its center, as in center [0, 0]. It runs counterclockwise from its first end to its second.', p.at);
      e.radius = moved ? Math.hypot(e.start[0] - e.center[0], e.start[1] - e.center[1]) : was.radius;
    }
    if (type === 'circle') {
      if (radius === null && !was) throw new Wrong('A circle needs a size: diameter = 8 to hold it, or radius ~4 for where it starts.', p.at);
      e.radius = was && !/~/.test(t.slice(p.at, p.end)) ? was.radius : radius ?? was.radius;
    }
    // As it was, down to the order its fields are kept in, if nothing about it changed.
    entities.push(was && JSON.stringify(sorted(was)) === JSON.stringify(sorted(e)) ? was : e);
  }

  // Constraints keep the numbers they had, by what they're between, as the places of their labels go by them.
  const free = [...(had?.constraints ?? [])], kept: any[] = [], fresh: any[] = [];
  const claim = (f: (c: any) => boolean) => { const i = free.findIndex(f); return i < 0 ? null : free.splice(i, 1)[0]; };
  const left = constraints.filter((c) => { const o = claim((x) => between(x) === between(c) && !!x.reference === !!c.reference && (x.reference || String(x.value) === String(c.value))); if (o) kept.push(o); return !o; });
  let number = Math.max(had?.next_constraint ?? 1, ...(had?.constraints ?? []).map((c: any) => c.id + 1), 1);
  for (const c of left) { const o = claim((x) => between(x) === between(c)); if (o) { const { value: _v, reference: _r, ...rest } = o; kept.push({ ...rest, ...(c.value === undefined ? {} : { value: c.value }), ...(c.reference ? { reference: true } : {}) }); } else fresh.push({ id: number++, ...c }); }
  const order = new Map<number, number>((had?.constraints ?? []).map((c: any, i: number) => [c.id, i]));
  kept.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  // Where a part's edge was when the sketch was drawn says which side of it things are on, so it goes with the places of the
  // curves. With none of those left as they were, they're drawn beside the edge as it is now, and the kernel puts that in.
  const drawn = entities.filter((e) => e.type !== 'projected'), where = (e: any) => { const { construction: _, ...rest } = e ?? {}; return JSON.stringify(sorted(rest)); };
  if (drawn.length && !drawn.some((e) => old.has(e.id) && where(e) === where(old.get(e.id)))) entities.forEach((e, i) => { if (e.type === 'projected' && e.geometry) { const { geometry: _, ...rest } = e; entities[i] = rest; } });
  const all = [...kept, ...fresh], base = had ?? { format: 'coreshape-sketch', version: 1 }, sketch: any = {};
  for (const k of ['format', 'version']) sketch[k] = base[k];
  if (had?.next_entity !== undefined) sketch.next_entity = next;
  if (had?.next_constraint !== undefined) sketch.next_constraint = number;
  return { sketch: { ...sketch, entities, constraints: all, ...more }, curves, keys };
}

export const sorted = (v: any): any => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
