// Names in place of the kernel's numbers: “Plate” for feature 2, “Plate:side.right” for the face its line 3 made. The kernel's
// own way, f2:side.3, is read too, and #2 always means feature 2, for names that several features have or that mean something else.
import { meant, quoteEnd, unquote, Wrong } from './scan';

/** Words that mean something where a feature's name could stand. */
const TAKEN = /^(top|front|right|origin|all|true|false|null|on|off|x_axis|y_axis|f\d+)$/;
const BARE = /^[\p{L}_][\p{L}\p{N}_]*$/u;
export const quoted = (s: string) => (BARE.test(s) && !TAKEN.test(s) ? s : JSON.stringify(s));

export type CurveNames = Record<string, Record<string, string>>;
interface Known { id: number; name: string; sketch?: unknown; type?: string }

export class Names {
  private byId = new Map<number, Known>();
  private byName = new Map<string, number[]>();
  /** Names of features that come after the one being read. */
  readonly later = new Set<string>();
  readonly curves: CurveNames;
  private plain: boolean;
  /** Whether long texts are written as their length and a sum. */
  fold = false;
  /** With `plain`, everything is written by number, as a text that outlives a change of names. */
  constructor(features: Known[], curves: CurveNames = {}, plain = false) { this.curves = curves; this.plain = plain; for (const f of features) this.add(f); }

  add(f: Known) {
    this.byId.set(f.id, f);
    this.later.delete(f.name);
    this.byName.set(f.name, [...(this.byName.get(f.name) ?? []), f.id]);
  }
  has(id: number) { return this.byId.has(id); }
  type(id: number) { return this.byId.get(id)?.type; }
  all() { return [...this.byName.keys()]; }
  known() { return [...this.byId.values()]; }

  feature(id: number): string {
    const f = this.byId.get(id);
    return this.plain || !f || !f.name || this.byName.get(f.name)!.length > 1 ? `#${id}` : quoted(f.name);
  }

  /** Reads a name at `i` of a text, and gives the feature and where the name ends. Null if there's none. */
  take(t: string, i: number, at: number): { id: number; end: number } | null {
    const c = t[i];
    if (c === '"') {
      const end = quoteEnd(t, i), name = unquote(t.slice(i, end), at + i);
      return { id: this.find(name, at + i), end };
    }
    const m = /^(?:#(\d+)|([\p{L}_][\p{L}\p{N}_]*))/u.exec(t.slice(i));
    if (!m) return null;
    const end = i + m[0].length;
    if (m[1]) {
      if (!this.has(Number(m[1]))) throw new Wrong(`There’s no feature #${m[1]} above this.`, at + i);
      return { id: Number(m[1]), end };
    }
    const kernels = /^f(\d+)$/.exec(m[2]);
    if (kernels && !this.byName.has(m[2])) {
      if (!this.has(Number(kernels[1]))) throw new Wrong(`There’s no feature ${m[2]} above this.`, at + i);
      return { id: Number(kernels[1]), end };
    }
    return { id: this.find(m[2], at + i), end };
  }

  find(name: string, at: number): number {
    const ids = this.byName.get(name);
    if (!ids && this.later.has(name)) throw new Wrong(`“${name}” comes further down, and a feature can only use what’s above it.`, at);
    if (!ids) throw new Wrong(`There’s no feature called “${name}” above this.${meant(name, this.all())}`, at);
    if (ids.length > 1) throw new Wrong(`${ids.length} features are called “${name}”. Say which by its number: ${ids.map((i) => `#${i}`).join(' or ')}.`, at);
    return ids[0];
  }

  /** The sketch whose curves a feature's sides are named after. */
  private drawnIn(id: number): number | null { const s = this.byId.get(id)?.sketch; return typeof s === 'number' ? s : null; }

  curve(sketch: number | null, entity: string | number): string {
    const n = sketch === null || this.plain ? undefined : this.curves[sketch]?.[entity];
    return n ?? String(entity);
  }
  readCurve(sketch: number | null, label: string, at: number): number {
    if (/^\d+$/.test(label)) return Number(label);
    const own = sketch === null ? {} : this.curves[sketch] ?? {}, hit = Object.entries(own).find(([, n]) => n === label);
    if (!hit) throw new Wrong(`The sketch has no curve called “${label}”.${meant(label, Object.values(own))}`, at);
    return Number(hit[0]);
  }

  /** A face's name or key, or a part's name, with features by name. */
  key(k: string): string {
    return k.replace(/(^|[{[|,@])f(\d+)(?::([^{}[\]|,@~#]*))?/g, (_, lead: string, n: string, slot?: string) => {
      const id = Number(n), side = slot?.replace(/^((?:.*\.)?side)\.(\d+)$/, (__, s: string, e: string) => `${s}.${this.curve(this.drawnIn(id), e)}`);
      return `${lead}${this.feature(id)}${side === undefined ? '' : `:${side}`}`;
    });
  }

  readKey(t: string, at: number): string {
    let i = 0;
    const one = (): string => {
      const n = this.take(t, i, at);
      if (!n) throw new Wrong(`A feature’s name belongs here, as in Plate:end.`, at + i);
      i = n.end;
      let out = `f${n.id}`;
      const part = /^\.\d+/.exec(t.slice(i));
      if (part) { out += part[0]; i += part[0].length; }
      if (t[i] === ':') {
        const start = ++i, m = /^[\p{L}_][\p{L}\p{N}_.]*/u.exec(t.slice(i));
        if (!m) throw new Wrong('A face’s name belongs after the colon, such as end, start or side.3.', at + i);
        i += m[0].length;
        const s = /^((?:.*\.)?side)\.([^.]+)$/.exec(m[0]);
        out += `:${s ? `${s[1]}.${this.readCurve(this.drawnIn(n.id), s[2], at + start + s[1].length + 1)}` : m[0]}`;
      }
      for (;;) {
        const c = t[i], close = c === '[' ? ']' : c === '{' ? '}' : null;
        if (close) {
          out += c;
          do { i++; while (t[i] === ' ') i++; out += (/[[{|,]$/.test(out) ? '' : c === '[' ? '|' : ',') + one(); while (t[i] === ' ') i++; } while (t[i] === '|' || t[i] === ',');
          if (t[i] !== close) throw new Wrong(`“${close}” belongs here.`, at + i);
          out += close;
          i++;
        } else if (c === '@') {
          const copy = this.take(t, ++i, at), k = copy && /^\.\d+/.exec(t.slice(copy.end));
          if (!copy || !k) throw new Wrong('A copy is said by its pattern or mirror and its number, as in @Row.2.', at + i);
          out += `@f${copy.id}${k[0]}`;
          i = copy.end + k[0].length;
        } else if (c === '~' || c === '#') {
          const k = /^[~#]\d+/.exec(t.slice(i));
          if (!k) return out;
          out += k[0];
          i += k[0].length;
        } else return out;
      }
    };
    const out = one();
    if (i < t.length) throw new Wrong(`“${t.slice(i)}” doesn’t belong after a name.`, at + i);
    return out;
  }
}
