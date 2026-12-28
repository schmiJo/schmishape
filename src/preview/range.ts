/**
 * Between which values a variable works: which value to work out next, and what those worked out so far say. It's plain
 * arithmetic that knows nothing of the model, and is tested alone by scripts/test-range-search.mjs. Only values that were tried
 * count. Nothing is known of one between two of them, whatever those two did.
 */

/** Unsure is where nothing was seen to break, but something couldn't be told. */
export type State = 'works' | 'breaks' | 'unsure';
export interface Tried { at: number; state: State }
/** How far to look and how fine, round the value there is now. */
export interface Reach { lo: number; hi: number; step: number; now: number }

/** The values round the one there is now up to the first on each side that breaks. `T` is whatever comes with each. */
export interface Span<T extends Tried> {
  /** The lowest and highest with nothing between them that was seen to break. */
  low: T;
  high: T;
  /** The first beyond those, which breaks, or null where none did. */
  below: T | null;
  above: T | null;
  /** The part of it round now where everything tried works for sure. */
  sure: { low: T; high: T } | null;
  /** Values further out that don't break again. */
  again: T[];
}

const inOrder = <T extends Tried>(tried: T[]) => [...tried].sort((a, b) => a.at - b.at);

/** Where it works round now, or null if everything tried breaks. If now breaks itself, it's round the nearest that doesn't. */
export function spanOf<T extends Tried>(tried: T[], now: number): Span<T> | null {
  const all = inOrder(tried), good = all.filter((x) => x.state !== 'breaks');
  if (!good.length) return null;
  const near = (a: T, b: T) => Math.abs(a.at - now) - Math.abs(b.at - now);
  const start = all.indexOf([...good].sort(near)[0]);
  const run = (from: number, holds: (x: T) => boolean) => { let i = from, j = from; while (i > 0 && holds(all[i - 1])) i--; while (j < all.length - 1 && holds(all[j + 1])) j++; return [i, j]; };
  const [i, j] = run(start, (x) => x.state !== 'breaks');
  const works = all.slice(i, j + 1).filter((x) => x.state === 'works').sort(near)[0];
  const [a, b] = works ? run(all.indexOf(works), (x) => x.state === 'works') : [0, 0];
  return { low: all[i], high: all[j], below: all[i - 1] ?? null, above: all[j + 1] ?? null, sure: works ? { low: all[a], high: all[b] } : null, again: good.filter((x) => x.at < all[i].at || x.at > all[j].at) };
}

/** To the nearest value the variable's steps have, without what counting in tenths leaves over. */
export const snap = (x: number, step: number) => Number((Math.round(x / step) * step).toPrecision(9));

/** Both ends and round numbers between them, seven to ten in all: what's thinnest or breaks need not be at an end. */
export function spread(r: Reach): number[] {
  const least = (r.hi - r.lo) / 9, ten = 10 ** Math.floor(Math.log10(least)), by = Math.max(r.step, [1, 2, 2.5, 5, 10].map((k) => k * ten).find((x) => x >= least * 0.999)!);
  const all = [r.lo, r.hi];
  // Not right beside an end, which says the same.
  for (let k = Math.ceil(r.lo / by); k * by < r.hi; k++) if (k * by - r.lo > by * 0.3 && r.hi - k * by > by * 0.3) all.push(snap(k * by, r.step));
  return [...new Set(all)];
}

/** The value halfway between one that doesn't break and one that does, or null when there's none left between them. */
function halfway(a: Tried, b: Tried | null, step: number): number | null {
  if (!b || Math.abs(a.at - b.at) <= step * 1.01) return null;
  const mid = snap((a.at + b.at) / 2, step), [lo, hi] = a.at < b.at ? [a.at, b.at] : [b.at, a.at];
  return mid > lo + step * 0.01 && mid < hi - step * 0.01 ? mid : null;
}

/**
 * What to try next, and about how many are left. From now outward over the spread ones until one breaks on each side, then
 * halving the way to those two, and at last the spread ones beyond, as it may work again there.
 * Some may be `underway` already. Then it's one beside them that has to be tried whatever comes of those, or null.
 */
export function nextValue(tried: Tried[], r: Reach, underway: number[] = []): { at: number | null; left: number } {
  const missing = spread(r).filter((v) => !tried.some((p) => Math.abs(p.at - v) < r.step / 2));
  const s = spanOf(tried, r.now), from = s ? (Math.min(Math.max(r.now, s.low.at), s.high.at)) : r.now;
  missing.sort((a, b) => Math.abs(a - from) - Math.abs(b - from));
  const edges = s ? [[s.low, s.below], [s.high, s.above]] as const : [];
  const within = (v: number) => (!s?.below || v > s.below.at) && (!s?.above || v < s.above.at), busy = (v: number) => underway.some((u) => Math.abs(u - v) < r.step / 2);
  const inside = missing.filter(within), open = (list: number[]) => list.find((v) => !busy(v));
  // The wider of the two first, so that both ends get as near as the time allows.
  const halves = edges.map(([a, b]) => ({ at: halfway(a, b, r.step), wide: b ? Math.abs(a.at - b.at) : 0 })).filter((x) => x.at !== null).sort((a, b) => b.wide - a.wide);
  const left = missing.length + halves.reduce((n, h) => n + Math.ceil(Math.log2(h.wide / r.step) - 1e-6), 0);
  // Where to halve isn't known before those that could still move the two ends are done.
  const sure = !missing.some((v) => busy(v) && (within(v) || (s && Math.abs(v - r.now) < Math.min(Math.abs(s.low.at - r.now), Math.abs(s.high.at - r.now)))));
  return { at: open(inside) ?? (sure ? open(halves.map((h) => h.at!)) : undefined) ?? open(missing) ?? null, left };
}

/** The stretches between neighbours that were both tried and came out the same. What's between others isn't known. */
export function stretches(tried: Tried[]): { from: number; to: number; state: 'works' | 'breaks' }[] {
  const all = inOrder(tried), out: ReturnType<typeof stretches> = [];
  for (let i = 1; i < all.length; i++) {
    const [a, b] = [all[i - 1], all[i]];
    if (a.state !== b.state || b.state === 'unsure') continue;
    const last = out.at(-1);
    if (last && last.to === a.at && last.state === b.state) last.to = b.at;
    else out.push({ from: a.at, to: b.at, state: b.state });
  }
  return out;
}
