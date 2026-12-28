// What's done beside an open dialog, such as adding a variable or hiding a sketch. The dialog's own feature is in the
// document only as a preview, so the text its Cancel goes back to, and the texts undo goes back to, don't have it: each
// change made beside it is made to the text without it as well.
import { appNaming, copiesIn } from './variables';

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Makes the change from `from` to `to` in a third text, which has what it has otherwise: what differs between the two is
 * taken from `to`, and all else stays. A feature that `into` has in another form than `from`, or not at all, stays so.
 */
export function carried(into: string, from: string, to: string): string {
  if (into === from) return to;
  if (from === to) return into;
  const x = JSON.parse(into), a = JSON.parse(from), b = JSON.parse(to);
  const byId = (d: any) => new Map<number, any>((d.features ?? []).map((f: any) => [f.id, f]));
  const [xs, as, bs] = [byId(x), byId(a), byId(b)];
  const out: any[] = [];
  for (const f of b.features ?? []) {
    const here = xs.get(f.id), was = as.get(f.id);
    if (was && !here) continue;
    out.push(!here || (same(here, was) && !same(was, f)) ? f : here);
  }
  // One that only this text has keeps its place after the one before it.
  (x.features ?? []).forEach((f: any, i: number) => {
    if (as.has(f.id) || bs.has(f.id)) return;
    let at = -1;
    for (let j = i - 1; j >= 0 && at < 0; j--) at = out.findIndex((y) => y.id === x.features[j].id);
    out.splice(at + 1, 0, f);
  });
  x.features = out;

  // Variables, with the marks that say which are copies of shared ones.
  const values = (d: any) => new Map<string, any>((d.parameters ?? []).map((p: any) => [p.name, p]));
  const [xp, ap, bp] = [values(x), values(a), values(b)], copies = new Set(copiesIn(x)), marked = copiesIn(b);
  for (const [name, p] of bp) if (!same(ap.get(name), p) || copiesIn(a).includes(name) !== marked.includes(name)) {
    xp.set(name, p);
    if (marked.includes(name)) copies.add(name); else copies.delete(name);
  }
  for (const name of ap.keys()) if (!bp.has(name)) { xp.delete(name); copies.delete(name); }
  if (xp.size) x.parameters = [...xp.values()]; else if (x.parameters) x.parameters = [];

  const app = { ...(x.app ?? {}) }, was = a.app ?? {}, now = b.app ?? {};
  for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (k === 'shared' || same(was[k], now[k])) continue;
    if (k in now) app[k] = now[k]; else delete app[k];
  }
  const kept = appNaming(app, [...copies].filter((n) => xp.has(n)));
  if (kept) x.app = kept; else delete x.app;
  return JSON.stringify(x, null, 2);
}

/** The text without a feature, for a preview that comes out again. */
export function without(text: string, id: number): string {
  const d = JSON.parse(text);
  d.features = (d.features ?? []).filter((f: any) => f.id !== id);
  return JSON.stringify(d, null, 2);
}
