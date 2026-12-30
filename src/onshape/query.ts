// Onshape names a picked face or edge by how it was made: "the edge swept from this sketch's line by that extrude". A
// feature list holds these packed into one string, `qCompressed(1.0, "…", id)`, and this unpacks them.

export type Packed = string | number | boolean | null | Packed[] | { [key: string]: Packed };

/**
 * The packed form. Each value starts with a letter: `S` a string after its length (several lengths for an id's parts, run
 * together), `M` a map, `A` a list, `B` a named type and then its value, `C` a type named before, and `R` a value given
 * before. `T` and `F` are yes and no, and `D` is a number written out, such as `-1`. Other numbers are lowercase
 * hexadecimal. A part of an id that came up before is given as `-n`, the nth word so far from 0, counting types' names
 * too, and an id of several parts once more as a whole.
 */
function unpack(s: string): Packed {
  let i = 0;
  const seen: Packed[] = [];
  const words: string[] = [];
  const hex = () => {
    const from = i;
    while (i < s.length && /[0-9a-f]/.test(s[i])) i++;
    if (i === from) throw new Error(`no number at ${i} of ${s.length}`);
    return parseInt(s.slice(from, i), 16);
  };
  const take = (n: number) => {
    if (i + n > s.length) throw new Error('it ends too soon');
    return s.slice(i, (i += n));
  };
  const word = (n: number) => {
    const w = take(n);
    words.push(w);
    return w;
  };
  /** A part's length, or which word it is if it's one from before. That may be one earlier in the same id, so it's looked up when its turn comes. */
  const part = (): { length?: number; before?: number } => {
    if (s[i] !== '-') return { length: hex() };
    i++;
    return { before: hex() };
  };
  const earlier = (n: number) => {
    const w = words[n];
    if (w === undefined) throw new Error('it repeats a word that isn’t there');
    return w;
  };
  const keep = <T extends Packed>(v: T): T => {
    seen.push(v);
    return v;
  };
  const value = (): Packed => {
    const tag = s[i++];
    switch (tag) {
      case 'S': {
        const parts = [part()];
        while (s[i] === '.') {
          i++;
          parts.push(part());
        }
        i++; // $
        const whole = parts.map((p) => (p.before !== undefined ? earlier(p.before) : word(p.length!))).join('.');
        if (parts.length > 1) words.push(whole);
        return keep(whole);
      }
      case 'B': {
        const n = hex();
        i++; // $
        word(n);
        return value();
      }
      case 'C':
        hex();
        return value();
      case 'R': {
        const at = hex();
        if (!(at in seen)) throw new Error(`nothing is number ${at}`);
        return seen[at];
      }
      case 'T':
      case 'F':
        return tag === 'T';
      case 'D': {
        const n = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(s.slice(i))?.[0];
        if (!n) throw new Error(`no number at ${i} of ${s.length}`);
        i += n.length;
        return keep(Number(n));
      }
      case 'A': {
        const n = hex();
        const list: Packed[] = [];
        for (let k = 0; k < n; k++) list.push(value());
        return keep(list);
      }
      case 'M': {
        const n = hex();
        const map: { [key: string]: Packed } = {};
        for (let k = 0; k < n; k++) {
          const key = value();
          map[String(key)] = value();
        }
        return keep(map);
      }
      default:
        throw new Error(`"${tag}" at ${i - 1} isn't known`);
    }
  };
  const out = value();
  if (i !== s.length) throw new Error(`${s.length - i} characters are left over`);
  return out;
}

async function inflate(base64: string): Promise<string> {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).text();
}

/** What a feature list's query says, or null if it isn't one of the packed kind. One that can't be read throws. */
export async function readQuery(query: string): Promise<Packed> {
  const m = /qCompressed\(\s*[\d.]+\s*,\s*"([^"]*)"/.exec(query);
  if (!m) return null;
  let text = m[1];
  if (text[0] === '&') text = await inflate(text.slice(text.indexOf('$') + 1));
  return unpack(text[0] === '%' ? text.slice(1) : text);
}
