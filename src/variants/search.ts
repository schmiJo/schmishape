/**
 * Looks for values that make one number as small or as large as they can while everything asked for holds. It's plain
 * arithmetic: values spread evenly over the ranges first, then nearer and nearer round the best ones, a few places at
 * once so that there's more than one answer. The same question always goes the same way. It knows nothing of the model,
 * and is tested alone by scripts/test-search.mjs.
 */

/** A value that may change, from `least` to `most`. `step` is how close two values that are tried may be. */
export interface Dim { least: number; most: number; step: number; whole?: boolean }
/**
 * What came of some values: the number that counts, how far they are from holding, 0 if they do, and how many things can't
 * be told. `room` has how much each limit leaves, less than 0 where it's past, in the same order each time. One without a
 * number gives 1 or -1, and one nobody looked at null.
 */
export interface Outcome { goal: number | null; off: number; doubts: number; room?: (number | null)[] }
export interface Try<T extends Outcome> { at: number[]; out: T }

const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19];
/** So many values at most can be changed at once. */
export const MOST_DIMS = PRIMES.length;
/** The digits of `n` the other way round behind the point, which spreads counting evenly between 0 and 1. */
function halton(n: number, base: number) {
  let f = 1, r = 0;
  for (; n > 0; n = Math.floor(n / base)) { f /= base; r += f * (n % base); }
  return r;
}
/** Random numbers that are the same every time. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A round number no larger than this: 1, 2 or 5, and so many zeros. */
export const nice = (x: number) => { const p = 10 ** Math.floor(Math.log10(x) + 1e-9), m = x / p; return (m >= 5 - 1e-9 ? 5 : m >= 2 - 1e-9 ? 2 : 1) * p; };
/** The steps to try a range in, fine enough for a wall and round enough to read. */
export const stepFor = (least: number, most: number) => nice((most - least) / 200);

/** How many places are looked round at a time, and how often each gets its turn: the best one most. */
const TURNS = [0, 1, 0, 2, 0, 1, 3, 0, 1, 2, 4];
/** How different two answers are to be, as a share of a range. The first is tried first. */
const APART = [0.3, 0.2, 0.12];
export const PICKS = { least: 3, most: 5 };

export class Search<T extends Outcome> {
  readonly dims: Dim[];
  readonly tried: Try<T>[] = [];
  private most: boolean;
  private seen = new Set<string>();
  private random: () => number;
  private shift: number[];
  private count = 0;
  private turn = 0;
  private moves = 0;
  /** How far round each place is looked, by its rank. */
  private round = TURNS.map(() => 0.25);
  private best: (string | undefined)[] = [];
  /** How many are spread out before the best are looked at closer. */
  private spread: number;
  /** How many different values there are, if they can be counted. */
  private all: number;

  /** `most` is whether the number is to be large. */
  constructor(dims: Dim[], most: boolean, seed = 1) {
    this.dims = dims;
    this.most = most;
    this.random = seeded(seed);
    this.shift = dims.map(() => this.random());
    this.spread = 6 + 6 * dims.length;
    this.all = dims.reduce((n, d) => n * (Math.floor((d.most - d.least) / d.step + 1e-9) + 1), 1);
  }

  /** The nearest values that may be tried. */
  snap(at: number[]) {
    return at.map((v, i) => { const d = this.dims[i]; return Number(Math.min(d.most, Math.max(d.least, Math.round(v / d.step) * d.step)).toPrecision(9)); });
  }
  private worth(o: Outcome) { return o.goal === null ? Infinity : this.most ? -o.goal : o.goal; }
  /** Which of two is better: what holds before what may, that before what doesn't, and then by the number. */
  order = (a: Outcome, b: Outcome) => a.off - b.off || a.doubts - b.doubts || (this.worth(a) === this.worth(b) ? 0 : this.worth(a) - this.worth(b));
  /** How far apart two are: the largest share of its range that any value differs by. */
  apart(a: number[], b: number[]) { return Math.max(...this.dims.map((d, i) => Math.abs(a[i] - b[i]) / (d.most - d.least || 1))); }
  private ranked() { return [...this.tried].sort((a, b) => this.order(a.out, b.out)); }
  /** The best one, and then the best of those that differ from all taken before. */
  private different(from: Try<T>[], apart: number, most: number, to: Try<T>[] = []) {
    const out = [...to];
    for (const t of from) {
      if (out.length >= most) break;
      if (out.every((x) => this.apart(x.at, t.at) >= apart - 1e-9)) out.push(t);
    }
    return out;
  }

  /**
   * The answers: the best one that holds, and up to four that differ from it and from each other. What can't be told only
   * fills up when too few hold. `beyond` is the number there is now, if it holds: nothing worse is an answer.
   */
  picks(beyond: number | null = null): Try<T>[] {
    const good = this.ranked().filter((t) => t.out.off === 0 && t.out.goal !== null && (beyond === null || this.worth(t.out) < this.worth({ ...t.out, goal: beyond }) - 1e-9 * Math.abs(beyond)));
    const sure = good.filter((t) => !t.out.doubts), rest = good.filter((t) => t.out.doubts);
    let out: Try<T>[] = [];
    for (const list of [[], rest]) for (const apart of APART) {
      const some = this.different(list, apart, PICKS.most, this.different(sure, apart, PICKS.most));
      if (some.length > out.length) out = some;
      if (out.length >= PICKS.least) return out;
    }
    return out;
  }

  /** Whether anything's left to try. */
  get done() { return this.seen.size >= this.all; }
  /** The next values to try, `n` at most, or none when there are no more worth trying. */
  next(n: number): number[][] {
    const out: number[][] = [];
    const add = (at: number[] | null) => {
      if (!at) return false;
      const to = this.snap(at), key = to.join();
      if (this.seen.has(key)) return false;
      this.seen.add(key);
      out.push(to);
      return true;
    };
    // The same places again and again come from a range with few values.
    for (let idle = 0; out.length < n && this.count < this.spread && idle < 200 && !this.done;) {
      this.count++;
      if (!add(this.dims.map((d, i) => d.least + ((halton(this.count, PRIMES[i]) + this.shift[i]) % 1) * (d.most - d.least)))) { idle++; this.spread += this.spread < 400 ? 1 : 0; }
    }
    if (out.length || !this.tried.length) return out;
    this.widen();
    const places = this.different(this.ranked().filter((t) => Number.isFinite(t.out.off)), APART[0], Math.max(...TURNS) + 1);
    for (let idle = 0; out.length < n && idle < 400 && places.length && !this.done; idle++) {
      const i = TURNS[this.turn++ % TURNS.length];
      if (i >= places.length) continue;
      const to = this.near(places[i], this.round[i]);
      // Closer to a better one, it would only be found again from there.
      if (to && places.slice(0, i).every((p) => this.apart(p.at, this.snap(to)) >= APART[0] - 1e-9)) add(to);
    }
    // With few values left, those left out are gone through.
    if (!out.length && this.all <= 1000) for (let k = 0; k < this.all && out.length < n; k++) {
      let rest = k;
      add(this.dims.map((d) => { const m = Math.floor((d.most - d.least) / d.step + 1e-9) + 1, v = rest % m; rest = Math.floor(rest / m); return d.least + v * d.step; }));
    }
    return out;
  }
  /** What came of some values, asked for or known already. */
  tell(at: number[], out: T) {
    this.seen.add(at.join());
    this.tried.push({ at, out });
  }

  /** Looks further round a place that has got better, and closer round one that hasn't. */
  private widen() {
    this.different(this.ranked().filter((t) => Number.isFinite(t.out.off)), APART[0], TURNS.length).forEach((p, i) => {
      const key = p.at.join();
      if (this.best[i] !== undefined) this.round[i] = this.best[i] === key ? Math.max(this.round[i] * 0.8, 0.004) : Math.min(this.round[i] * 1.2, 0.3);
      // As close as it gets, it starts over in case there's something further off.
      if (this.round[i] <= 0.004) this.round[i] = 0.15;
      this.best[i] = key;
    });
  }

  /** A plane through what's known of a number, which goes by those near `at` most: its height there, and how it rises along each range. */
  private plane(at: number[], of: (o: Outcome) => number | null | undefined): number[] | null {
    const n = this.dims.length + 1, A = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (i === j ? 1e-7 : 0)));
    let known = 0;
    for (const t of this.tried) {
      const v = of(t.out);
      if (v === null || v === undefined || !Number.isFinite(v)) continue;
      known++;
      const row = [1, ...this.shares(at, t.at), v], weight = 1 / (0.03 + this.apart(at, t.at)) ** 3;
      for (let i = 0; i < n; i++) for (let j = 0; j <= n; j++) A[i][j] += weight * row[i] * row[j];
    }
    if (known <= n) return null;
    for (let i = 0; i < n; i++) {
      let p = i;
      for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
      [A[i], A[p]] = [A[p], A[i]];
      if (Math.abs(A[i][i]) < 1e-12) return null;
      for (let k = 0; k < n; k++) if (k !== i) { const f = A[k][i] / A[i][i]; for (let j = i; j <= n; j++) A[k][j] -= f * A[i][j]; }
    }
    return A.map((r, i) => r[n] / r[i]);
  }
  /** How far it is from one to another along each range, as a share of it. */
  private shares(from: number[], to: number[]) { return this.dims.map((d, i) => (to[i] - from[i]) / (d.most - d.least || 1)); }

  /** Some values near a place, in one of a few ways by turns. Null if this way has nothing there. */
  private near({ at, out }: Try<T>, r: number): number[] | null {
    // One that counts goes a whole one on at least, however closely it's looked.
    const wide = this.dims.map((d) => (d.whole ? Math.max(1, d.step / (d.most - d.least || 1) / r) : 1));
    const move = (by: (i: number) => number) => at.map((v, i) => { const d = this.dims[i]; return Math.min(d.most, Math.max(d.least, v + by(i) * wide[i] * (d.most - d.least))); });
    const any = () => (this.random() * 2 - 1) * r;
    switch (this.moves++ % 4) {
      // Where it should be best, if the number and every limit went on as straight as they are near here.
      case 0: case 2: {
        const goal = this.plane(at, (o) => (o.goal === null ? null : this.worth(o))), limits = (out.room ?? []).flatMap((_, k) => this.plane(at, (o) => o.room?.[k]) ?? []);
        // Whether it can be built at all is one more.
        if (this.tried.some((t) => !Number.isFinite(t.out.off))) limits.push(...this.plane(at, (o) => (Number.isFinite(o.off) ? 1 : -1)) ?? []);
        if (!goal) return null;
        const n = this.dims.length + 1, value = (p: number[], from: number, x: number[]) => x.reduce((s, v, i) => s + v * p[from + i + 1], p[from]);
        let best: number[] | null = null, least = [Infinity, Infinity];
        for (let k = 0; k < 400; k++) {
          // Some of its values at the end of their ranges, or as far as it looks, as the best are often there.
          const to = move(() => { const x = this.random(); return x < 0.3 ? -r : x < 0.6 ? r : any(); }), x = this.shares(at, to);
          let past = 0;
          for (let l = 0; l < limits.length; l += n) past += Math.max(0, -value(limits, l, x));
          const now = [past < 1e-9 ? 0 : past, value(goal, 0, x)];
          if ((now[0] - least[0] || now[1] - least[1]) < 0 && !this.seen.has(this.snap(to).join())) { best = to; least = now; }
        }
        return best;
      }
      // Halfway to one that would be better if it held, which closes in on where it stops holding.
      case 1: {
        const better = this.tried.filter((t) => t.at !== at && (out.off ? t.out.off === 0 : t.out.off > 0 && (t.out.goal === null || this.worth(t.out) < this.worth(out)))).map((t) => ({ t, d: this.apart(t.at, at) })).sort((a, b) => a.d - b.d);
        for (const { t } of better.slice(0, 6)) {
          const mid = at.map((v, j) => (v + t.at[j]) / 2);
          if (!this.seen.has(this.snap(mid).join())) return mid;
        }
        return null;
      }
      default: return move(any);
    }
  }
}

/** What keeps a search going: how many tries at most, how many at once, and whether it's to end. */
export interface Budget { tries: number; at_once: number; over: () => boolean }
/**
 * Searches until there's nothing left or it's to end. `judge` works out some values together, and gives none for one it
 * was stopped in, which is tried again if the search goes on. Always as many at once, so that it goes the same way on any computer.
 */
export async function run<T extends Outcome>(s: Search<T>, judge: (at: number[][]) => Promise<(T | null)[]>, { tries, at_once, over }: Budget, open: number[][] = []): Promise<{ left: number[][]; ended: 'all' | 'tries' | 'stopped' }> {
  for (;;) {
    if (over()) return { left: open, ended: 'stopped' };
    if (!open.length) {
      if (s.tried.length >= tries) return { left: [], ended: 'tries' };
      open = s.next(Math.min(at_once, tries - s.tried.length));
      if (!open.length) return { left: [], ended: 'all' };
    }
    const found = await judge(open);
    // Told in their order, whichever was ready first.
    const left = open.filter((_, i) => !found[i]);
    open.forEach((at, i) => { if (found[i]) s.tell(at, found[i]!); });
    open = left;
  }
}
