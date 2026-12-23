// Onshape's expressions, such as `#width / 2 + 1 in`, as the kernel writes them: millimetres, degrees and plain names.

const UNITS: Record<string, number> = {
  mm: 1, millimeter: 1, cm: 10, centimeter: 10, m: 1000, meter: 1000, in: 25.4, inch: 25.4, ft: 304.8, foot: 304.8, yd: 914.4, yard: 914.4,
  deg: 1, degree: 1, rad: 180 / Math.PI, radian: 180 / Math.PI,
};
const sind = (d: number) => Math.sin((d * Math.PI) / 180);
const cosd = (d: number) => Math.cos((d * Math.PI) / 180);
const FUNCTIONS: Record<string, (...a: number[]) => number> = {
  sin: sind, cos: cosd, tan: (d) => sind(d) / cosd(d),
  asin: (x) => (Math.asin(x) * 180) / Math.PI, acos: (x) => (Math.acos(x) * 180) / Math.PI, atan: (x) => (Math.atan(x) * 180) / Math.PI,
  atan2: (y, x) => (Math.atan2(y, x) * 180) / Math.PI,
  sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max,
};

export interface Amount {
  /** For the document: a number, or an expression over its variables. */
  text: string | number;
  /** What it comes to now. */
  value: number;
}

export const tidy = (n: number) => Number(n.toPrecision(12));

/** Reads an expression, or gives null for one the kernel has no way to write or whose variables aren't there. */
export function readExpression(source: string, variables: Map<string, number>): Amount | null {
  const raw = source.match(/#?[A-Za-z_]\w*|(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|\S/g);
  if (!raw) return null;
  const out: (string | number)[] = [];
  for (const t of raw) {
    const before = out[out.length - 1];
    if (/^[\d.]/.test(t)) {
      const n = Number(t);
      if (Number.isNaN(n)) return null;
      out.push(n);
    } else if (t[0] === '#') {
      if (!variables.has(t.slice(1))) return null;
      out.push(t.slice(1));
    } else if (Object.hasOwn(UNITS, t)) {
      // A number takes its unit in, so that `10 in / 2 in` is 5.
      if (typeof before === 'number') out[out.length - 1] = before * UNITS[t];
      else {
        if (before === ')' || (typeof before === 'string' && /^\w/.test(before))) out.push('*');
        out.push(UNITS[t]);
      }
    } else if (Object.hasOwn(FUNCTIONS, t) || t === 'pi' || /^[-+*/^(),]$/.test(t)) out.push(t);
    else return null;
  }

  let i = 0;
  const bad = () => new Error('not an expression');
  const atom = (): number => {
    const t = out[i++];
    if (typeof t === 'number') return t;
    if (t === '-') return -power();
    if (t === '+') return power();
    if (t === '(') {
      const v = sum();
      if (out[i++] !== ')') throw bad();
      return v;
    }
    if (t === undefined || !/^\w/.test(t)) throw bad();
    if (out[i] === '(' && Object.hasOwn(FUNCTIONS, t)) {
      const args: number[] = [];
      do {
        i++;
        args.push(sum());
      } while (out[i] === ',');
      if (out[i++] !== ')') throw bad();
      return FUNCTIONS[t](...args);
    }
    if (variables.has(t)) return variables.get(t)!;
    if (t === 'pi') return Math.PI;
    throw bad();
  };
  const power = (): number => {
    const base = atom();
    if (out[i] !== '^') return base;
    i++;
    return base ** power();
  };
  const product = (): number => {
    let v = power();
    while (out[i] === '*' || out[i] === '/') v = out[i++] === '*' ? v * power() : v / power();
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (out[i] === '+' || out[i] === '-') v = out[i++] === '+' ? v + product() : v - product();
    return v;
  };
  try {
    const value = sum();
    if (i !== out.length || !Number.isFinite(value)) return null;
    const words = out.map((t) => (typeof t === 'number' ? String(tidy(t)) : t));
    return { text: out.some((t) => typeof t === 'string' && variables.has(t)) ? words.join(' ') : tidy(value), value };
  } catch {
    return null;
  }
}
