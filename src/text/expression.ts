// The kernel's expressions, read far enough to say what's wrong and where, and to know about how large one is.
import { readUnits } from '../store/units';
import { meant, Wrong } from './scan';

const D = Math.PI / 180;
const FUNCTIONS: Record<string, (...a: number[]) => number> = {
  sin: (a) => Math.sin(a * D), cos: (a) => Math.cos(a * D), tan: (a) => Math.tan(a * D),
  asin: (a) => Math.asin(a) / D, acos: (a) => Math.acos(a) / D, atan: (a) => Math.atan(a) / D, atan2: (a, b) => Math.atan2(a, b) / D,
  sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max,
};
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
export const isNumber = (t: string) => NUMBER.test(t);

export type Values = Map<string, number>;

/**
 * A length, an angle or a count as the kernel takes it: a number, or an expression as text. Units become millimetres and
 * degrees, as in the app's own fields. `at` is where the text starts, and `names` the variables there are.
 */
export function expression(typed: string, at: number, names: { has(n: string): boolean; keys(): Iterable<string> }): number | string {
  const t = typed.trim();
  if (isNumber(t)) return Number(t);
  if (!t) throw new Wrong('A value is missing here.', at);
  const units = /[\d.)]\s*[\p{Alphabetic}°]/u.test(t) ? readUnits(t) : null;
  if (units?.why) throw new Wrong(units.why, at);
  const text = units ? units.text : t;
  if (isNumber(text)) return Number(text);
  check(t, units !== null, at, names);
  return text;
}

/** Reads an expression for what's wrong with it: names, brackets and operators, each where it stands. */
function check(t: string, units: boolean, at: number, names: { has(n: string): boolean; keys(): Iterable<string> }) {
  let i = 0;
  const skip = () => { while (/\s/.test(t[i] ?? '')) i++; };
  const sum = (): void => {
    for (;;) {
      skip();
      while (t[i] === '-' || t[i] === '+') { i++; skip(); }
      value();
      skip();
      if (units) { const u = /^(mm|cm|m|in|inch|deg|°)(?![\p{Alphabetic}\d_])/u.exec(t.slice(i)); if (u) { i += u[0].length; skip(); } }
      if (i >= t.length || t[i] === ')' || t[i] === ',') return;
      if (!'+-*/^'.includes(t[i])) throw new Wrong(`An operator such as + or * is missing before “${t.slice(i).split(/\s/)[0]}”.`, at + i);
      i++;
    }
  };
  const value = (): void => {
    const rest = t.slice(i), number = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest), name = /^[\p{Alphabetic}_][\p{Alphabetic}\p{N}_]*/u.exec(rest);
    if (number) { i += number[0].length; return; }
    if (rest[0] === '(') { const open = i++; sum(); if (t[i] !== ')') throw new Wrong('This bracket is never closed.', at + open); i++; return; }
    if (!name) throw new Wrong(rest ? `A number or a variable belongs here, not “${rest[0]}”.` : 'The expression stops where a number or a variable belongs.', at + i);
    const start = i;
    i += name[0].length;
    skip();
    if (t[i] === '(') {
      if (!FUNCTIONS[name[0]]) throw new Wrong(`There’s no function “${name[0]}”.${meant(name[0], Object.keys(FUNCTIONS))}`, at + start);
      do { i++; sum(); } while (t[i] === ',');
      if (t[i] !== ')') throw new Wrong('This bracket is never closed.', at + start);
      i++;
    } else if (name[0] !== 'pi' && !names.has(name[0])) throw new Wrong(`There’s no variable “${name[0]}”.${meant(name[0], names.keys())}`, at + start);
  };
  sum();
  if (i < t.length) throw new Wrong(`“${t[i]}” doesn’t belong here.`, at + i);
}

/** What an expression comes to, or null where that can't be told. */
export function evaluate(v: unknown, values: Values): number | null {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return null;
  let i = 0;
  const skip = () => { while (/\s/.test(v[i] ?? '')) i++; };
  const eat = (c: string) => { skip(); if (v[i] !== c) return false; i++; return true; };
  const sum = (): number => { let a = product(); for (;;) { if (eat('+')) a += product(); else if (eat('-')) a -= product(); else return a; } };
  const product = (): number => { let a = signed(); for (;;) { if (eat('*')) a *= signed(); else if (eat('/')) a /= signed(); else return a; } };
  const signed = (): number => (eat('-') ? -signed() : eat('+') ? signed() : power());
  const power = (): number => { const a = one(); return eat('^') ? a ** signed() : a; };
  const one = (): number => {
    if (eat('(')) { const a = sum(); if (!eat(')')) throw 0; return a; }
    skip();
    const m = /^(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[\p{Alphabetic}_][\p{Alphabetic}\p{N}_]*)/u.exec(v.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    if (/^[\d.]/.test(m[0])) return Number(m[0]);
    if (eat('(')) { const list = []; do list.push(sum()); while (eat(',')); if (!eat(')')) throw 0; return FUNCTIONS[m[0]](...list); }
    if (m[0] === 'pi') return Math.PI;
    const known = values.get(m[0]);
    if (known === undefined) throw 0;
    return known;
  };
  try { const a = sum(); skip(); return i === v.length && Number.isFinite(a) ? a : null; } catch { return null; }
}

/** What each variable comes to, whatever order they're in. */
export function evaluateAll(parameters: { name: string; value: unknown }[]): Values {
  const out: Values = new Map();
  for (let left = parameters; ;) {
    const next = left.filter((p) => { const v = evaluate(p.value, out); if (v !== null) out.set(p.name, v); return v === null; });
    if (!next.length || next.length === left.length) return out;
    left = next;
  }
}
