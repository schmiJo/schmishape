// Units in what's typed. The kernel's expressions are in millimetres and degrees and have no units, so "10 cm" becomes 100
// before it goes there, and that's what the document keeps.

export type UnitKind = 'length' | 'angle';
const UNITS: Record<string, { kind: UnitKind; by: number }> = {
  mm: { kind: 'length', by: 1 },
  cm: { kind: 'length', by: 10 },
  m: { kind: 'length', by: 1000 },
  in: { kind: 'length', by: 25.4 },
  inch: { kind: 'length', by: 25.4 },
  '"': { kind: 'length', by: 25.4 },
  '”': { kind: 'length', by: 25.4 },
  '″': { kind: 'length', by: 25.4 },
  deg: { kind: 'angle', by: 1 },
  '°': { kind: 'angle', by: 1 },
};
const KNOWN = 'Use mm, cm, m, in or " for a length, and ° or deg for an angle.';

interface Read { text: string; kinds: Set<UnitKind>; why: string | null }
type Token = { t: string; number?: boolean; name?: boolean; unit?: boolean };

const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const NAME = /[\p{Alphabetic}_][\p{Alphabetic}\p{N}_]*/uy;
const UNIT = /\s*([\p{Alphabetic}_µ][\p{Alphabetic}\p{N}_]*|["”″°])/uy;
/** Without the last digits that turning units into others leaves behind, such as 25.400000000000002. */
const tidy = (n: number) => String(Number(n.toPrecision(12)));

/** What's typed as the kernel takes it, in millimetres and degrees, and what's wrong with a unit in it. */
export function readUnits(typed: string): Read {
  const out: Token[] = [];
  const kinds = new Set<UnitKind>();
  let why: string | null = null;
  let i = 0;
  const take = (re: RegExp) => {
    re.lastIndex = i;
    const m = re.exec(typed);
    if (m) i += m[0].length;
    return m;
  };
  /** The unit after a number or a bracket, if there's one. */
  const unit = (after: string) => {
    const at = i, m = take(UNIT);
    if (!m) return null;
    const u = UNITS[m[1]] ?? UNITS[m[1].toLowerCase()];
    if (!u) {
      why ??= `“${m[1]}” isn’t a unit. ${KNOWN}${/^[\p{Alphabetic}_]/u.test(m[1]) && !m[1].startsWith('µ') ? ` If it’s a variable, write ${after} * ${m[1]}.` : ''}`;
      i = at;
      return null;
    }
    if (/^\s*\^/.test(typed.slice(i))) why ??= 'A power goes on a number without a unit.';
    kinds.add(u.kind);
    return u.by;
  };
  /** The place of the last thing before one that isn't a space. */
  const before = (at: number) => { let k = at - 1; while (k >= 0 && !out[k].t.trim()) k--; return k; };
  while (i < typed.length) {
    const number = take(NUMBER);
    if (number) {
      const by = unit(number[0]);
      if (by === null) { out.push({ t: number[0], number: true }); continue; }
      const n = Number(number[0]);
      // "1/2 in" is half an inch, and "1 1/2 in" one and a half.
      const slash = before(out.length), top = slash > 0 && out[slash].t === '/' ? before(slash) : -1;
      if (top >= 0 && out[top].number && !out[top].unit) {
        const prior = before(top), whole = prior >= 0 && out[prior].number && !out[prior].unit;
        const first = whole ? prior : top, lead = before(first);
        if (n && (lead < 0 || /^[-+(,]$/.test(out[lead].t))) {
          const value = (whole ? Number(out[prior].t) : 0) + Number(out[top].t) / n;
          out.splice(first);
          out.push({ t: tidy(value * by), number: true, unit: true });
          continue;
        }
      }
      out.push({ t: by === 1 ? number[0] : tidy(n * by), number: true, unit: true });
      continue;
    }
    const name = take(NAME);
    if (name) { out.push({ t: name[0], name: true }); continue; }
    const c = typed[i++];
    out.push({ t: c });
    if (c !== ')') continue;
    const by = unit('(…)');
    if (by === null || by === 1) continue;
    let k = out.length - 1, depth = 0;
    for (; k >= 0; k--) {
      if (out[k].t === ')') depth++;
      if (out[k].t === '(' && !--depth) break;
    }
    if (k < 0) continue;
    if (k > 0 && out[k - 1].name) k--;
    out.splice(k, 0, { t: '(' });
    out.push({ t: `*${by})` });
  }
  return { text: out.map((x) => x.t).join(''), kinds, why };
}

/** Whether there's anything to do with units in a text, without reading it. */
const mayHave = (t: string) => /[\d.)]\s*[\p{Alphabetic}_µ"”″°]/u.test(t);

/** What's typed in millimetres and degrees. One with a unit that isn't known stays as it is, for the kernel to refuse. */
export function withoutUnits(typed: string): string {
  if (!mayHave(typed)) return typed;
  const r = readUnits(typed);
  return r.why ? typed : r.text;
}

/** What's wrong with the units in a text, in words, for a field that takes a length or an angle, or either. */
export function unitProblem(typed: string, takes?: UnitKind): string | null {
  if (!mayHave(typed)) return null;
  const r = readUnits(typed);
  if (r.why) return r.why;
  if (takes === 'angle' && r.kinds.has('length')) return 'This is an angle, in degrees, so it can’t be a length.';
  if (takes === 'length' && r.kinds.has('angle')) return 'This is a length, so it can’t be an angle.';
  return null;
}

/** Whether what's typed so far may be on the way to a unit: the m of mm is a thousand times as long. */
export const midUnit = (typed: string) => /[\d.)]\s*(m|c|i|inc|d|de)$/i.test(typed);

/** What the kernel finds wrong with an expression, as a person would put it. */
const WRONG: [RegExp, (e: string, ...m: string[]) => string][] = [
  [/^the expression ended early/, (e) => `“${e}” isn’t finished.`],
  [/^missing '\)'/, (e) => `“${e}” has a bracket that isn’t closed.`],
  [/^expected ',' or '\)' in the call to (\w+)/, (e, f) => `The bracket after ${f} isn’t closed in “${e}”.`],
  [/^unexpected '(.)'/u, (e, c) => (c === ')' ? `“${e}” closes a bracket that isn’t open.` : `“${c}” can’t be where it is in “${e}”.`)],
  [/^division by zero/, (e) => `“${e}” divides by zero.`],
  [/^there is no function named "([^"]*)"/, (_, f) => `There’s no function ${f}. There are sin, cos, tan, asin, acos, atan, atan2, sqrt, abs, floor, ceil, round, min and max.`],
  [/^(\w+) takes (\d+) arguments?/, (e, f, n) => `${f} takes ${n === '1' ? 'one number' : 'two numbers, with a comma between them'}, unlike in “${e}”.`],
  [/^(\w+) takes at least one argument/, (e, f) => `${f} needs at least one number, unlike in “${e}”.`],
  [/^nested too deeply/, (e) => `“${e}” has too many brackets inside each other.`],
  [/^"([^"]*)" is not a number/, (_, n) => `“${n}” isn’t a number.`],
];

/** An error of the kernel's in plainer words, where it's an expression it stumbled over. */
export function plainUnits(message: string): string {
  const m = /in the expression "([\s\S]*)": ([\s\S]*)$/.exec(message);
  if (!m) return message.replace(/the expression "([\s\S]*)" has no finite value/, '“$1” doesn’t come to a number');
  const unit = unitProblem(m[1]);
  if (unit) return unit;
  for (const [what, say] of WRONG) {
    const found = what.exec(m[2]);
    if (found) return say(m[1], ...found.slice(1));
  }
  return message;
}
