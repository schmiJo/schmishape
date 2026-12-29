// Reading what's typed or pasted for variables: what's wrong with an expression before the kernel has to say so, names like
// one that's been begun, and rows copied from a table. Plain text in and out.
import { numberOr } from './doc';
import { unitProblem } from './units';
import { namesIn, validName, type Value } from './variables';

/** The names to offer for one that's begun, those that start with it first, eight at most. */
export function near(begun: string, names: string[]): string[] {
  const w = begun.toLowerCase(), low = (n: string) => n.toLowerCase();
  const all = names.filter((n) => low(n).includes(w)).sort((a, b) => Number(low(b).startsWith(w)) - Number(low(a).startsWith(w)) || a.localeCompare(b)).slice(0, 8);
  return all.length === 1 && all[0] === begun ? [] : all;
}

/** The name begun right before the cursor, or nothing if it's inside one, or it's a unit after a number. */
export function begunName(text: string, cursor: number): string {
  if (/^[\p{Alphabetic}\p{N}_]/u.test(text.slice(cursor))) return '';
  return /(?:^|[-+*/^%(,=<>?:&|!])\s*([\p{Alphabetic}_][\p{Alphabetic}\p{N}_]*)$/u.exec(text.slice(0, cursor))?.[1] ?? '';
}
/** Whether an expression ends in the beginning of a name there is, and in none of its own. */
export function midName(text: string, names: string[]): boolean {
  const w = begunName(text, text.length);
  return !!w && !names.includes(w) && names.some((n) => n.toLowerCase().startsWith(w.toLowerCase()));
}

/** How many letters are to be changed, added or taken out to get from one word to the other. */
function apart(a: string, b: string) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((next, up, j) => [...next, j === 0 ? i : Math.min(up + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]))], []);
  return row[b.length];
}
/** The name that was likely meant, if one is close. */
function meant(name: string, names: string[]) {
  const n = name.toLowerCase(), by = names.map((x) => ({ x, d: x.toLowerCase().startsWith(n) && n.length > 1 ? 1 : apart(n, x.toLowerCase()) })).sort((a, b) => a.d - b.d)[0];
  return by && by.d <= (n.length > 4 ? 2 : 1) ? by.x : null;
}

interface Around { self: string; names: string[]; valueOf: (name: string) => Value | undefined; /** Names that are there but can't be used, as they're a Part Studio's own. */ others: string[] }
/** What's wrong with a value for a variable, in words, as far as it can be told without working it out. */
export function problemWith(value: Value, { self, names, valueOf, others }: Around): string | null {
  if (typeof value === 'number') return null;
  const unit = unitProblem(value);
  if (unit) return unit;
  for (const n of namesIn(value)) {
    if (n === self) return `${self} can’t be worked out from itself.`;
    if (n === 'pi' || names.includes(n)) continue;
    if (others.includes(n)) return `${n} is this Part Studio’s own. A shared variable can only use other shared ones.`;
    const m = meant(n, names.filter((x) => x !== self));
    return `There’s no variable ${n}.${m ? ` Did you mean ${m}?` : ''}`;
  }
  // What it uses may use it in turn.
  const seen = new Set<string>(), round = (n: string): boolean => {
    if (n === self) return true;
    if (seen.has(n)) return false;
    seen.add(n);
    return namesIn(valueOf(n)).some(round);
  };
  const by = namesIn(value).find(round);
  return by ? `${self} can’t use ${by}, as ${by} is worked out from ${self}.` : null;
}

export interface Pasted { line: number; name: string; value: Value; note: string }
/** Rows from a table or a text: a name, a value and maybe a note, with a tab between them, or as in "name = value". */
export function rowsPasted(text: string): { rows: Pasted[] } | { why: string } {
  const rows: Pasted[] = [], plain = (t = '') => t.trim().replace(/^"([\s\S]*)"$/, '$1').replace(/""/g, '"').trim();
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (const [i, l] of lines.entries()) {
    if (!l.trim()) continue;
    const apart = /^\s*([^\s=:;]+)\s*[=:;\s]\s*(.+)$/.exec(l), [name, typed, note] = (l.includes('\t') ? l.split('\t') : apart ? apart.slice(1) : [l]).map(plain);
    if (!rows.length && /^(name|names|variable|variables|parameter)$/i.test(name) && /^(value|values|expression|formula|equation|value or expression)$/i.test(typed ?? '')) continue;
    const no = (why: string) => ({ why: `Nothing was pasted. Row ${i + 1}: ${why}` });
    if (!validName(name)) return no(`“${name}” can’t be a variable’s name. Use letters, digits and _, and no digit first.`);
    if (!typed) return no(`${name} has no value. Put it after the name, with a tab or = between them.`);
    if (rows.some((r) => r.name === name)) return no(`${name} is there twice.`);
    // A formula of a spreadsheet's starts with =, and some write 12,5 for 12.5.
    rows.push({ line: i + 1, name, value: numberOr(typed.replace(/^=\s*/, '').replace(/^([-+]?\d+),(\d+)$/, '$1.$2')), note: note ?? '' });
  }
  return rows.length ? { rows } : { why: 'There’s nothing to paste. Copy rows with a name and a value first.' };
}
