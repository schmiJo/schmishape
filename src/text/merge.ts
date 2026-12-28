// Two edits of one Part Studio brought together, statement by statement: one made in its text, from how it was when that
// was read, and one made meanwhile in the app.
import { sorted } from './sketch';
import { keptIn, type Kept } from './write';

export interface Merged { doc: any | null; /** The statements both changed, each in its own way, by their keys. */ clashes: string[] }

const js = (v: unknown) => JSON.stringify(sorted(v ?? null));
const ids = (d: any): number[] => (d.features ?? []).map((f: any) => f.id);
const some = <T extends object>(o: T): T | undefined => (Object.keys(o).length ? o : undefined);

export function merged(base: any, mine: any, theirs: any): Merged {
  const clashes: string[] = [], [kb, km, kt] = [base, mine, theirs].map(keptIn);
  const pick = <T>(key: string, b: T, m: T, t: T): T => {
    if (js(m) === js(b)) return t;
    if (js(t) !== js(b) && js(t) !== js(m)) clashes.push(key);
    return m;
  };
  const text: Kept = {}, notes: NonNullable<Kept['notes']> = {};
  /** The comments of a statement and of what's in it. */
  const said = (k: Kept, key: string) => Object.fromEntries(Object.entries(k.notes ?? {}).filter(([n]) => n === key || n.startsWith(`${key}/`)));
  for (const key of ['head', 'end']) Object.assign(notes, pick(key, said(kb, key), said(km, key), said(kt, key)));

  // Variables, those of the whole document's as they are now.
  const sharedIn = (d: any): string[] => d.app?.shared ?? [], variable = (d: any, k: Kept, name: string) => {
    const p = (d.parameters ?? []).find((x: any) => x.name === name);
    return p ? { p, shared: sharedIn(d).includes(name), note: d.app?.variable_notes?.[name] ?? null, said: said(k, `v:${name}`) } : null;
  };
  const listOf = (d: any): string[] => (d.parameters ?? []).map((p: any) => p.name), [vb, vm, vt] = [base, mine, theirs].map(listOf);
  const both = (a: unknown[], b: unknown[]) => a.filter((x) => b.includes(x)).join();
  const varsMoved = both(vm, vb) !== both(vb, vm), first = varsMoved ? vm : vt, parameters: any[] = [], shared: string[] = [], variableNotes: Record<string, string> = { ...theirs.app?.variable_notes };
  for (const name of new Set([...first, ...(varsMoved ? vt : vm)])) {
    const v = pick(`v:${name}`, variable(base, kb, name), variable(mine, km, name), variable(theirs, kt, name));
    delete variableNotes[name];
    if (!v) continue;
    parameters.push(v.p);
    if (v.shared) shared.push(name);
    if (v.note) variableNotes[name] = v.note;
    Object.assign(notes, v.said);
  }
  for (const name of vb) if (!parameters.some((p) => p.name === name)) delete variableNotes[name];

  // Features. What the app keeps with one, such as where its dimensions stand, isn't in the text and no reason to clash.
  const curves: NonNullable<Kept['curves']> = {}, queries: NonNullable<Kept['queries']> = {}, features = new Map<number, any>();
  const feature = (d: any, k: Kept, id: number) => {
    const f = (d.features ?? []).find((x: any) => x.id === id);
    if (!f) return null;
    const { app, ...f1 } = f;
    return { is: { f: f1, said: said(k, `f${id}`), curves: k.curves?.[id] ?? null, queries: k.queries?.[id] ?? null }, app, whole: f };
  };
  for (const id of new Set([...ids(base), ...ids(theirs), ...ids(mine)])) {
    const [b, m, t] = [feature(base, kb, id), feature(mine, km, id), feature(theirs, kt, id)], is = pick(`f${id}`, b?.is, m?.is, t?.is);
    if (!is) continue;
    const app = js(m?.app) === js(b?.app) ? t?.app : m?.app, same = [t, m].find((x) => x && js(x.is.f) === js(is.f) && js(x.app) === js(app));
    features.set(id, same ? same.whole : { ...is.f, ...(app ? { app } : {}) });
    Object.assign(notes, is.said);
    if (is.curves) curves[id] = is.curves;
    if (is.queries) queries[id] = is.queries;
  }
  // The order of whoever changed it, with what only the other has after what it came after there.
  const [ob, om, ot] = [ids(base), ids(mine), ids(theirs)], moved = both(om, ob) !== both(ob, om);
  if (moved && both(ot, ob) !== both(ob, ot) && both(om, ot) !== both(ot, om)) clashes.push('order');
  const [one, other] = moved ? [om, ot] : [ot, om], order = one.filter((id) => features.has(id));
  other.forEach((id, i) => {
    if (order.includes(id) || !features.has(id)) return;
    let at = order.indexOf([...other.slice(0, i)].reverse().find((x) => order.includes(x)) ?? NaN) + 1;
    // Those new on the one side stay together, so that they aren't built again.
    while (at > 0 && at < order.length && !other.includes(order[at])) at++;
    order.splice(at, 0, id);
  });

  const parts: Record<string, any> = {}, looks = [base, mine, theirs].map((d) => d.app?.parts ?? {});
  for (const body of new Set(looks.flatMap((l) => Object.keys(l)))) {
    const [b, m, t] = looks.map((l, i) => (l[body] ? { look: l[body], said: said([kb, km, kt][i], `p:${body}`) } : null)), p = pick(`p:${body}`, b, m, t);
    if (p) { parts[body] = p.look; Object.assign(notes, p.said); }
  }
  if (clashes.length) return { doc: null, clashes };

  if (some(curves)) text.curves = curves;
  if (some(queries)) text.queries = queries;
  if (some(notes)) text.notes = notes;
  const { text: _t, parts: _p, shared: _s, variable_notes: _n, ...rest } = theirs.app ?? {};
  const app = { ...rest, ...(some(parts) ? { parts } : {}), ...(shared.length ? { shared } : {}), ...(some(variableNotes) ? { variable_notes: variableNotes } : {}), ...(some(text) ? { text } : {}) };
  // In the order the document had them, so that what's the same is the same to the letter.
  const kept = Object.fromEntries([...Object.keys(theirs.app ?? {}), ...Object.keys(app)].filter((k) => k in app).map((k) => [k, js((app as any)[k]) === js(theirs.app?.[k]) ? theirs.app[k] : (app as any)[k]]));
  const doc: any = { ...theirs, next_id: Math.max(base.next_id ?? 1, mine.next_id ?? 1, theirs.next_id ?? 1), parameters, features: order.map((id) => features.get(id)), app: kept };
  if (!some(kept)) delete doc.app;
  return { doc, clashes };
}
