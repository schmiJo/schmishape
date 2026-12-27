// The unit a variable's value is in, for reading it. Variables have none themselves, so it's told by where one is used: a
// width that's typed as `bore_d + 2 * wall` is a length, and so then are both of those.
import type { Gathered } from './uses';

type Token = { name?: string; call?: string; op?: string; number?: true };
const TOKEN = /\s*(?:((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|([\p{Alphabetic}_][\p{Alphabetic}\p{N}_]*)(\s*\()?|(\S))/gyu;
/** Functions that give what they take in the unit it's in. */
const KEEPS = new Set(['min', 'max', 'abs', 'round', 'floor', 'ceil']);
/** Those that give a plain number. */
const PLAIN = new Set(['sin', 'cos', 'tan']);

/** The names in an expression whose unit has to be the whole expression's: those added up, or only times and by plain numbers. */
export function sameUnit(expression: string): string[] {
  const all: Token[] = [];
  for (const m of expression.matchAll(TOKEN)) {
    if (m[1]) all.push({ number: true });
    else if (m[2] && m[3]) all.push({ call: m[2] });
    else if (m[2]) all.push(m[2] === 'pi' ? { number: true } : { name: m[2] });
    else all.push({ op: m[4] });
  }
  let at = 0;
  /** The names a piece goes by, empty for a plain number, or null where its unit isn't known. */
  type Piece = string[] | null;
  const op = (...of: string[]) => (all[at]?.op && of.includes(all[at].op!) ? all[at++].op! : null);
  const sum = (): Piece => {
    let out = product();
    while (op('+', '-')) { const next = product(); out = out && next ? [...out, ...next] : out?.length ? out : next?.length ? next : null; }
    return out;
  };
  const product = (): Piece => {
    let out = power();
    for (let o = op('*', '/'); o; o = op('*', '/')) {
      const next = power();
      out = !out || !next || (next.length && (out.length || o === '/')) ? null : [...out, ...next];
    }
    return out;
  };
  const power = (): Piece => {
    while (op('+', '-'));
    const out = atom();
    if (!op('^')) return out;
    const by = power();
    return out && by && !out.length && !by.length ? [] : null;
  };
  const atom = (): Piece => {
    const t = all[at++];
    if (!t) return null;
    if (t.number) return [];
    if (t.name) return [t.name];
    if (t.call) {
      let out: Piece = [];
      do { const next = sum(); out = out && next ? [...out, ...next] : null; } while (op(','));
      op(')');
      return KEEPS.has(t.call) ? out : PLAIN.has(t.call) ? [] : null;
    }
    if (t.op !== '(') return null;
    const out = sum();
    op(')');
    return out;
  };
  const out = sum();
  return at >= all.length && out ? [...new Set(out)] : [];
}

/** The unit of each variable, by its place among those gathered. One that's used as two different things has none, nor has one nothing tells of. */
export function unitsOf({ sites, node }: Gathered): Map<string, string> {
  const said = new Map<string, Set<string>>();
  const say = (on: string, unit: string) => {
    const s = said.get(on) ?? said.set(on, new Set()).get(on)!;
    if (s.has(unit)) return false;
    s.add(unit);
    return true;
  };
  const ties: [string, string][] = [];
  for (const s of sites) {
    if (s.kind === 'configuration' || s.off) continue;
    for (const n of sameUnit(s.expression)) {
      if (s.kind === 'variable') ties.push([node(s.tab, s.id!), node(s.tab, n)]);
      else say(node(s.tab, n), s.unit);
    }
  }
  // What's worked out from a length is one, and so is what one is worked out from.
  for (let more = true; more;) {
    more = false;
    for (const [a, b] of ties) for (const [from, to] of [[a, b], [b, a]]) for (const u of said.get(from) ?? []) if (say(to, u)) more = true;
  }
  return new Map([...said].flatMap(([on, units]) => (units.size === 1 ? [[on, [...units][0]] as [string, string]] : [])));
}
