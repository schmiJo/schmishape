// Puts together what was done on two branches since they parted. It goes by the state they have in common: what only one
// side changed is taken from there, and only where both changed the same thing differently does somebody have to say which
// it is. That's looked at thing by thing, a feature, a variable, a mate, a dimension of a drawing, and within one field by
// field. It's texts in and texts out, without the app or the kernel, so nothing here builds anything.
import { alike, isObject, plain, type Entries } from './plain';
import { assemblyWith, drawingWith, studioWith, type World } from './renumber';

export type Kind = 'part-studio' | 'assembly' | 'drawing' | 'folder';
export type Side = 'ours' | 'theirs';
type Way = 'added' | 'gone' | 'changed';
/** One thing the other branch did. */
export interface Item {
  /** Such as `t1/features/12`, `t3` for a whole tab, or `/shared/width` for the document's own. */
  id: string;
  /** Null for the document's own. */
  tab: string | null;
  slot: string;
  how: Way;
  /** Both changed the same thing, and not to the same. Until it's decided it's as it is here. */
  clash: boolean;
  /** Both changed it, but not the same of it, so both changes are in it. */
  both: boolean;
}
export type Choices = ReadonlyMap<string, Side>;

type Slots = Map<string, any>;
interface Split { slots: Slots; lists: Map<string, string[]> }
/** The lists each kind of tab has, and what things in them go by. */
const LISTS: Record<string, Record<string, string>> = {
  'part-studio': { features: 'id', parameters: 'name', 'app.checks': 'id', 'app.remarks': 'id', 'app.configurations': 'name' },
  assembly: Object.fromEntries(['instances', 'subs', 'mates', 'groups', 'relations', 'patterns', 'replicates', 'explodes', 'positions', 'checks'].map((k) => [k, 'id'])),
  drawing: { 'drawing.views': 'id', 'drawing.dimensions': 'id', 'drawing.balloons': 'id' },
  document: { shared: 'name', tabs: 'id' },
};
/** What's taken apart by its keys, each a thing of its own. */
const APART: Record<string, string[]> = { 'part-studio': ['app', 'app.parts', 'app.variable_notes'], assembly: [], drawing: ['drawing', 'drawing.title'], document: ['notes'] };
/** Ways down are written with a bar, which none of the names has. */
const BAR = '|';

function split(d: any, kind: string): Split {
  const slots: Slots = new Map(), lists = new Map<string, string[]>();
  const go = (o: any, at: string) => {
    for (const [k, v] of Object.entries(o ?? {})) {
      const way = at ? `${at}.${k}` : k, by = LISTS[kind][way];
      if (by && Array.isArray(v)) {
        lists.set(way, v.map((x) => String(x[by])));
        for (const x of v) slots.set(`${way}${BAR}${x[by]}`, x);
      } else if (APART[kind].includes(way) && isObject(v)) {
        lists.set(way, []);
        go(v, way);
      } else slots.set(`${at}${BAR}${k}`, v);
    }
  };
  go(d, '');
  return { slots, lists };
}
function join(s: Split, kind: string): any {
  const out: any = {}, by = LISTS[kind];
  const at = (way: string) => (way ? way.split('.').reduce((o, k) => (o[k] ??= {}), out) : out);
  for (const [way, ids] of s.lists) {
    const steps = way.split('.'), last = steps.pop()!;
    if (by[way]) at(steps.join('.'))[last] = ids.flatMap((id) => { const v = s.slots.get(`${way}${BAR}${id}`); return v === undefined ? [] : [v]; });
    else at(way);
  }
  for (const [slot, v] of s.slots) {
    const [way, ...rest] = slot.split(BAR);
    if (!by[way] && v !== undefined) at(way)[rest.join(BAR)] = v;
  }
  return out;
}

// ----- One thing -----

interface One { ours: any; theirs: any; clash: boolean }
const written = (v: unknown) => JSON.stringify(v);
/** To compare by: a file another program wrote may have the same in another order. */
const raw = (v: unknown) => JSON.stringify(v, (_, x) => (isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const withIds = (v: unknown): v is any[] => Array.isArray(v) && v.length > 0 && v.every((x) => isObject(x) && x.id !== undefined);
const list = (v: unknown) => v === undefined || (Array.isArray(v) && !v.length) || withIds(v);
const QUIET = new Set(['made', 'frame', 'phase', 'loose', 'turned', 'pose', 'poses', 'ends', 'now']);
const COUNT = new Set(['next', 'next_id', 'next_entity', 'next_constraint']);
const agreed = (v: any): One => ({ ours: v, theirs: v, clash: false });

/** A thing as it is with both sides' changes. Where they clash, it's told twice: with this side's and with the other's. */
function merged(b: any, o: any, t: any, key = '', same = plain): One {
  if (raw(o) === raw(t)) return agreed(o);
  if (COUNT.has(key)) return agreed(Math.max(o ?? 0, t ?? 0));
  if (QUIET.has(key)) return agreed(raw(o) === raw(b) ? t : o);
  const kept = same(o) === same(b), left = same(t) === same(b);
  if (kept && left) return agreed(raw(o) === raw(b) ? t : o);
  if (left || same(o) === same(t)) return agreed(o);
  if (kept) return agreed(t);
  if (isObject(o) && isObject(t) && (b === undefined || isObject(b))) {
    if (Array.isArray(o.entities) && Array.isArray(t.entities) && isObject(b)) return sketches(b, o, t);
    // Of two kinds, their fields don't go together.
    if ([o, t].every((x) => ['type', 'kind', 'mode'].every((k) => x[k] === (b as any)?.[k])) || (b === undefined && !('type' in o) && !('type' in t))) {
      const ours: any = {}, theirs: any = {};
      let clash = false;
      for (const k of new Set([...Object.keys(o), ...Object.keys(t)])) {
        const m = merged((b as any)?.[k], o[k], t[k], k);
        clash ||= m.clash;
        if (m.ours !== undefined) ours[k] = m.ours;
        if (m.theirs !== undefined) theirs[k] = m.theirs;
      }
      return { ours, theirs, clash };
    }
  } else if ([b, o, t].every(list) && Array.isArray(o) && Array.isArray(t)) {
    const [B, O, T] = [b ?? [], o, t].map((l: any[]) => new Map(l.map((x) => [String(x.id), x])));
    const each = new Map([...new Set([...O.keys(), ...T.keys()])].map((id) => [id, merged(B.get(id), O.get(id), T.get(id))]));
    const order = together([...B.keys()], [...O.keys()], [...T.keys()]), of = (side: Side) => order.flatMap((id) => { const v = each.get(id)![side]; return v === undefined ? [] : [v]; });
    return { ours: of('ours'), theirs: of('theirs'), clash: [...each.values()].some((m) => m.clash) };
  }
  return { ours: o, theirs: t, clash: true };
}

/** What a sketch is made of, without where its curves are just now, as that follows from its dimensions. A spline from before they were kept through their points gets that on opening. */
const made = (s: any) => raw({ entities: s.entities.map((e: any) => { const { geometry: _, through_at: at, ...rest } = e;
  // A spline kept through its points has one or two control points more once it's tangent at an end, and is no other for that.
  if (e.type === 'spline' && !e.closed && Array.isArray(e.points)) return { ...bare({ ...rest, knots: 0, degree: 0 }), points: (Array.isArray(at) ? at : e.points).length };
  // Which curve of which sketch it is, is what it is, where all else here is only a place.
  return e.from?.sketch !== undefined ? { ...bare(rest), from: e.from } : bare(rest); }), constraints: (s.constraints ?? []).map((c: any) => { const { value, ...rest } = c; return { ...rest, driven: value === undefined }; }) });
const bare = (v: any, key = ''): any => (typeof v === 'number' ? (key === 'id' ? v : 0) : Array.isArray(v) ? (v.every((x) => typeof x === 'number') ? v.length : v.map((x) => bare(x))) : isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, bare(x, k)])) : v);
/**
 * A sketch that both changed. New curves on both sides have the same numbers and lean on each other, so if both drew in it,
 * it's one or the other. If only one did, the other's dimensions are set in that one's.
 */
function sketches(b: any, o: any, t: any): One {
  const drawn = [o, t].map((s) => made(s) !== made(b));
  if (drawn[0] && drawn[1]) return made(o) === made(t) ? valued(b, o, t) : { ours: o, theirs: t, clash: true };
  return drawn[1] ? flip(valued(b, t, o)) : valued(b, o, t);
}
const flip = (m: One): One => ({ ours: m.theirs, theirs: m.ours, clash: m.clash });
/** `mine` with what the other one's dimensions were set to. */
function valued(b: any, mine: any, other: any): One {
  const [was, now] = [b, other].map((s) => new Map((s.constraints ?? []).map((c: any) => [c.id, c.value])));
  let clash = false, set = false;
  const with_ = (mineFirst: boolean) => ({
    ...mine,
    constraints: (mine.constraints ?? []).map((c: any) => {
      if (c.value === undefined || !was.has(c.id) || !now.has(c.id) || raw(now.get(c.id)) === raw(was.get(c.id))) return c;
      if (raw(c.value) !== raw(was.get(c.id)) && raw(c.value) !== raw(now.get(c.id))) { clash = true; if (mineFirst) return c; }
      set = true;
      return { ...c, value: now.get(c.id) };
    }),
  });
  const ours = with_(true), theirs = with_(false);
  // Neither side's dimensions nor curves say anything new, so it was only dragged.
  if (!set && !clash && raw(mine.entities) === raw(b.entities)) return agreed({ ...ours, entities: other.entities });
  return { ours, theirs, clash };
}

/** The ids of both, in this side's order: what's new on the other one goes behind all it's behind there, and behind what's new here. */
export function together(b: string[], o: string[], t: string[]): string[] {
  const out = [...o], known = new Set(b), here = new Set(o);
  t.forEach((id, i) => {
    if (here.has(id)) return;
    let at = -1;
    // Behind all of what's before it there, as it may be made from any of that.
    for (let k = 0; k < i; k++) at = Math.max(at, out.indexOf(t[k]));
    at++;
    while (at < out.length && !known.has(out[at]) && here.has(out[at])) at++;
    out.splice(at, 0, id);
  });
  return out;
}

// ----- One tab -----

/** An assembly's groups and positions count by what's in them, though where that is doesn't. */
const saysOf = (slot: string) => (/^groups\|/.test(slot) ? (v: any) => plain(v && { ...v, of: Object.keys(v.poses ?? {}).sort() }) : /^positions\|/.test(slot) ? (v: any) => plain(v && (v.joints ? v : { ...v, places: v.poses })) : /^shared\|/.test(slot) ? (v: any) => plain(v && { value: v.value }) : plain);
/** What follows from the rest, and is brought up to date once it's all together. */
const FOLLOWS = /^(\||.*\|)(next|next_id|version|format|units|active)$|^app\|shared$/;

interface Tab { kind: string; b: Split; o: Split; t: Split; items: Item[]; make: (choices: Choices) => any }
function tabOf(tab: string | null, kind: string, base: any, ours: any, theirs: any): Tab {
  const [b, o, t] = [base, ours, theirs].map((d) => split(d, kind)), items: Item[] = [], ways = new Map<string, One>();
  // Copies of shared variables are the document's.
  const copies = new Set([base, ours, theirs].flatMap((d) => d?.app?.shared ?? []).map((n: string) => `parameters${BAR}${n}`));
  for (const slot of new Set([...o.slots.keys(), ...t.slots.keys()])) {
    const [B, O, T] = [b, o, t].map((s) => s.slots.get(slot)), same = saysOf(slot);
    if (slot === `app${BAR}shared`) { ways.set(slot, agreed([...new Set([...(O ?? []), ...(T ?? [])])])); continue; }
    // What's in a group is one thing: half of each would be a third one.
    const whole = /^(groups|positions)\|/.test(slot) && [[O, T], [O, B], [T, B]].every(([x, y]) => same(x) !== same(y));
    const m = whole ? { ours: O, theirs: T, clash: true } : merged(B, O, T, slot.split(BAR).pop(), same);
    ways.set(slot, m);
    if (FOLLOWS.test(slot) || copies.has(slot) || (!m.clash && same(m.theirs) === same(O))) { if (copies.has(slot)) ways.set(slot, agreed(O ?? T)); continue; }
    items.push({ id: `${tab ?? ''}/${slot}`, tab, slot, how: O === undefined ? 'added' : T === undefined ? 'gone' : 'changed', clash: m.clash, both: !m.clash && same(O) !== same(B) });
  }
  // The order of what all three have, where it says something.
  const orders = new Map<string, One>();
  for (const [way, there] of Object.entries(LISTS[kind]).flatMap(([w]) => (o.lists.has(w) || t.lists.has(w) ? [[w, [b, o, t].map((s) => s.lists.get(w) ?? [])] as const] : []))) {
    const [B, O, T] = there, all = B.filter((id) => O.includes(id) && T.includes(id)), at = there.map((l) => l.filter((id) => all.includes(id)));
    const moved = way === 'features' || way === 'tabs' ? merged(...(at as [any, any, any])) : agreed(at[1]), slot = `order${BAR}${way}`;
    orders.set(way, { ours: together(B, O, T), theirs: raw(at[1]) === raw(at[2]) ? together(B, O, T) : together(B, T, O), clash: moved.clash });
    if (raw(moved.theirs) !== raw(at[1])) items.push({ id: `${tab ?? ''}/${slot}`, tab, slot, how: 'changed', clash: moved.clash, both: false });
  }
  const make = (choices: Choices) => {
    const out: Split = { slots: new Map(), lists: new Map() };
    const side = (id: string, clash: boolean) => choices.get(id) ?? (clash ? 'ours' : 'theirs'), listed = new Map(items.map((i) => [i.slot, i]));
    for (const [slot, m] of ways) {
      const item = listed.get(slot), take = item ? side(item.id, item.clash) : m.clash ? 'ours' : 'theirs';
      // Without the other side's change, and nothing to decide between, it stays just as it is here.
      const v = take === 'theirs' ? m.theirs : m.clash ? m.ours : o.slots.get(slot);
      if (v !== undefined) out.slots.set(slot, v);
    }
    for (const way of new Set([...o.lists.keys(), ...t.lists.keys()])) {
      const item = listed.get(`order${BAR}${way}`);
      out.lists.set(way, orders.get(way)?.[item && side(item.id, item.clash) === 'theirs' ? 'theirs' : 'ours'] ?? []);
    }
    return join(out, kind);
  };
  return { kind, b, o, t, items, make };
}

// ----- Numbers -----

const json = (text: string | undefined) => { try { return JSON.parse(text ?? '{}') ?? {}; } catch { return {}; } };
const tabsOf = (e: Entries): any[] => json(e['schmishape.tabs']).tabs ?? [];
export const keyOf = (kind: string, tab: string) => `schmishape.${kind === 'part-studio' ? 'document' : kind}.${tab}`;
const placesOf = (tab: string) => `schmishape.dimension-places.${tab}`;
const idsIn = (d: any): any[] => Object.keys(LISTS.assembly).flatMap((k) => d[k] ?? []);

/** Other numbers for what's in a document, all by the tab it had before. */
export interface Renames { tabs: Map<string, string>; features: Map<string, Map<number, number>>; things: Map<string, Map<string, string>>; own: Map<string, Map<number, number>>; checks: Map<string, Map<string, string>> }
const PARTS = ['features', 'things', 'own', 'checks'] as const;
export const noRenames = (): Renames => ({ tabs: new Map(), features: new Map(), things: new Map(), own: new Map(), checks: new Map() });
type Any = Map<any, any>;
/** Every number still means one thing: what took another's number gives it its own, or the one that one gave up. */
function closed(m: Any): Any {
  const out = new Map([...m].filter(([a, b]) => a !== b)), taken = new Map([...out].map(([a, b]) => [b, a]));
  for (const b of [...taken.keys()]) if (!out.has(b)) { let a = b; while (taken.has(a)) a = taken.get(a); out.set(b, a); }
  return out;
}
const after = (a: Any = new Map(), b: Any = new Map()): Any => new Map([...new Set([...a.keys(), ...b.keys()])].map((k) => [k, a.get(k) ?? k]).map(([k, x]) => [k, b.get(x) ?? x]).filter(([k, x]) => k !== x) as [any, any][]);
const back = (m: Any): Any => new Map([...m].map(([a, b]) => [b, a]));
const filledIn = (m: Any) => new Map([...m].filter(([, x]) => x.size));
/** First the one and then the other. */
export function composed(a: Renames, b: Renames): Renames {
  const tabs = after(a.tabs, b.tabs), out: any = { tabs }, from = back(a.tabs);
  for (const k of PARTS) {
    const all = new Set([...a[k].keys(), ...[...b[k].keys()].map((t) => from.get(t) ?? t)]);
    out[k] = filledIn(new Map([...all].map((t) => [t, after(a[k].get(t), b[k].get(a.tabs.get(t) ?? t))])));
  }
  return out;
}
export function reversed(a: Renames): Renames {
  const out: any = { tabs: back(a.tabs) };
  for (const k of PARTS) out[k] = new Map([...a[k]].map(([t, m]) => [a.tabs.get(t) ?? t, back(m)]));
  return out;
}
/** As it's kept with a version, or nothing if there's nothing to keep. */
export const packed = (r: Renames): string | undefined => (r.tabs.size || PARTS.some((k) => r[k].size) ? written({ tabs: [...r.tabs], ...Object.fromEntries(PARTS.map((k) => [k, [...r[k]].map(([t, m]) => [t, [...m]])])) }) : undefined);
export function unpacked(text: string | undefined): Renames {
  if (!text) return noRenames();
  const d = json(text), out: any = { tabs: new Map(d.tabs ?? []) };
  for (const k of PARTS) out[k] = new Map((d[k] ?? []).map(([t, m]: any) => [t, new Map(m)]));
  return out;
}

/** The document with other numbers. */
export function renumbered(e: Entries, to: Renames): Entries {
  if (!to.tabs.size && !PARTS.some((k) => [...to[k].values()].some((m) => m.size))) return e;
  const kinds = new Map<string, string>(tabsOf(e).map((t) => [t.id, t.kind])), of = new Map<string, any>();
  const read = (tab: string) => { if (!of.has(tab)) of.set(tab, json(e[keyOf('assembly', tab)])); return of.get(tab); };
  const world: World = {
    features: to.features, tabs: to.tabs, things: new Map([...kinds].filter(([, k]) => k === 'assembly').map(([t]) => [t, to.things.get(t) ?? new Map<string, string>()])),
    subs: (tab, id) => read(tab).subs?.find((s: any) => s.id === id)?.tab,
    partOf: (tab, id) => read(tab).instances?.find((i: any) => i.id === id)?.tab,
  };
  const out: Entries = {}, named = (id: string) => to.tabs.get(id) ?? id;
  for (const [key, text] of Object.entries(e)) {
    const [, what, tab] = /^schmishape\.(document|assembly|drawing|dimension-places)\.(.+)$/.exec(key) ?? [];
    if (key === 'schmishape.tabs') { const d = json(text); out[key] = written({ ...d, tabs: d.tabs.map((t: any) => ({ ...t, id: named(t.id), ...(t.parent ? { parent: named(t.parent) } : {}) })) }); continue; }
    if (!what || !kinds.has(tab)) { out[key] = text; continue; }
    const now = `schmishape.${what}.${named(tab)}`, numbers = to.features.get(tab) ?? new Map<number, number>();
    if (what === 'document') {
      const marks = to.checks.get(tab);
      if (!numbers.size && !marks) { out[now] = text; continue; }
      const d = studioWith(json(text), numbers);
      out[now] = written(marks && d.app?.checks ? { ...d, app: { ...d.app, checks: d.app.checks.map((c: any) => ({ ...c, id: marks.get(c.id) ?? c.id })) } } : d);
    } else if (what === 'assembly') out[now] = written(assemblyWith(json(text), tab, world));
    else if (what === 'drawing') out[now] = written(drawingWith(json(text), world, to.own.get(tab)));
    else out[now] = written(Object.fromEntries(Object.entries(json(text)).map(([f, v]) => [numbers.get(Number(f)) ?? f, v])));
  }
  return out;
}

/** The other numbers that what's new on both sides under the same one needs: for the other side, and for what they have in common. */
function clashes(base: Entries, ours: Entries, theirs: Entries): { base: Renames; theirs: Renames } {
  const to = noRenames(), was = noRenames(), all = [base, ours, theirs];
  const [bt, ot, tt] = all.map((e) => new Map(tabsOf(e).map((t) => [t.id, t])));
  let next = Math.max(...all.map((e) => json(e['schmishape.tabs']).next ?? 1), ...[...ot.keys(), ...tt.keys()].map((id) => Number(/^t(\d+)$/.exec(id)?.[1] ?? 0) + 1));
  for (const [id, t] of tt) if (ot.has(id) && !bt.has(id) && !(plain(ot.get(id)) === plain(t) && ours[keyOf(t.kind, id)] === theirs[keyOf(t.kind, id)])) to.tabs.set(id, `t${next++}`);
  /** New ones on both sides that go by the same. */
  const same = (b: any[], o: any[], t: any[]) => { const B = new Set(b.map((x) => x.id)), O = new Map(o.map((x) => [x.id, x])); return t.filter((x) => O.has(x.id) && !B.has(x.id) && plain(O.get(x.id)) !== plain(x)).map((x) => x.id); };
  for (const [id, t] of tt) {
    // Nothing else has this tab, so what's in it has its numbers to itself.
    if (to.tabs.has(id) || !ot.has(id) || ot.get(id).kind !== t.kind) continue;
    const [b, o, d] = all.map((e) => json(e[keyOf(t.kind, id)])), three = [b, o, d];
    if (t.kind === 'part-studio') {
      const m = new Map<number, number>(), gone = new Map<number, number>(), [B, O] = [b, o].map((x) => new Map<number, any>((x.features ?? []).map((f: any) => [f.id, f])));
      let n = Math.max(...three.map((x) => x.next_id ?? 1), ...three.flatMap((x) => (x.features ?? []).map((f: any) => f.id + 1)));
      // One that's gone here gave its number to another, so what it was goes by a new one.
      for (const [k, f] of B) if (O.has(k) && !alike(f, O.get(k))) gone.set(k, n++);
      for (const f of d.features ?? []) {
        const [x, y] = [B.get(f.id), O.get(f.id)];
        if (x && alike(x, f)) { if (gone.has(f.id)) m.set(f.id, gone.get(f.id)!); } else if (x || (y && plain(y) !== plain(f))) m.set(f.id, n++);
      }
      to.features.set(id, m);
      was.features.set(id, gone);
      const checks = three.map((x) => x.app?.checks ?? []), marks = same(...(checks as [any[], any[], any[]])), used = new Set(checks.flat().map((c: any) => c.id));
      let c = 1;
      to.checks.set(id, new Map(marks.map((k) => { while (used.has(`c${c}`)) c++; used.add(`c${c}`); return [k, `c${c}`]; })));
    } else if (t.kind === 'assembly') {
      let n = Math.max(...three.map((x) => x.next ?? 1), ...three.flatMap(idsIn).map((x) => Number(/(\d+)$/.exec(String(x.id))?.[1] ?? 0) + 1));
      // Parts of a subassembly have its id before their own, and go along with it.
      to.things.set(id, new Map(same(...(three.map((x) => idsIn(x).filter((i) => !String(i.id).includes('/'))) as [any[], any[], any[]])).map((x) => [x, `${/^\D*/.exec(x)![0]}${n++}`])));
    } else if (t.kind === 'drawing') {
      const lists = three.map((x) => ['views', 'dimensions', 'balloons'].flatMap((k) => x.drawing?.[k] ?? []));
      let n = Math.max(...three.map((x) => x.drawing?.next_id ?? 1), ...lists.flat().map((x) => x.id + 1));
      to.own.set(id, new Map(same(...(lists as [any[], any[], any[]])).map((x) => [x, n++])));
    }
  }
  return { base: was, theirs: to };
}

// ----- The whole document -----

export interface Merge {
  base: Entries;
  ours: Entries;
  /** With the numbers it has in the result. */
  theirs: Entries;
  items: Item[];
  /** What its numbers became, to be kept with the result for the next time. */
  names: Renames;
  /** What comes out of it. Whatever isn't decided is as it is here where it clashes, and else as it is there. */
  result: (choices: Choices) => Entries;
  /** A tab's text before and after one side's change of one thing, all else being as that side has it. */
  alone: (item: Item, side: Side) => { kind: string; was: any; is: any } | null;
}
const SHARED = 'schmishape.variables', NOTES = 'schmishape.variable-notes', FOLDERS = 'schmishape.variable-folders';
/** What the document has that isn't in a tab, as if it were a tab as well. */
function wholeOf(e: Entries, folders: boolean) {
  const list = json(e[SHARED]);
  return { shared: Array.isArray(list) ? list : [], notes: json(e[NOTES]), ...(folders && e[FOLDERS] ? { folders: json(e[FOLDERS]) } : {}), tabs: tabsOf(e) };
}

/**
 * `ways` are the numbers by which what they have in common, and the other side, go here already, from when the two were
 * merged before.
 */
export function mergeOf(base0: Entries, ours: Entries, theirs0: Entries, ways: { base: Renames; theirs: Renames } = { base: noRenames(), theirs: noRenames() }): Merge {
  const [base1, theirs1] = [renumbered(base0, ways.base), renumbered(theirs0, ways.theirs)], fresh = clashes(base1, ours, theirs1), base = renumbered(base1, fresh.base), theirs = renumbered(theirs1, fresh.theirs);
  const settled = composed(ways.theirs, fresh.theirs), names: Renames = { tabs: closed(settled.tabs), features: filledIn(new Map([...settled.features].map(([t, m]) => [t, closed(m)]))), things: filledIn(new Map([...settled.things].map(([t, m]) => [t, closed(m)]))), own: filledIn(new Map([...settled.own].map(([t, m]) => [t, closed(m)]))), checks: filledIn(new Map([...settled.checks].map(([t, m]) => [t, closed(m)]))) };
  const all = [base, ours, theirs];
  const whole = tabOf(null, 'document', ...(all.map((e) => wholeOf(e, true)) as [any, any, any])), tabs = new Map<string, Tab>(), items: Item[] = [];
  const [bt, ot, tt] = all.map((e) => new Map(tabsOf(e).map((t) => [t.id as string, t])));
  const textOf = (e: Entries, t: any) => e[keyOf(t.kind, t.id)];
  const told = (e: Entries, t: any) => plain({ ...json(textOf(e, t)), next: 0, next_id: 0 });
  /** Whole tabs that one side has and the other hasn't. */
  const wholeTabs = new Map<string, Item>();
  for (const i of whole.items) {
    const id = i.slot.startsWith(`tabs${BAR}`) ? i.slot.slice(5) : null;
    if (id === null || (ot.has(id) && tt.has(id))) { items.push(i); continue; }
    const item: Item = { ...i, id, tab: id, slot: '' };
    // Gone there, and changed here meanwhile.
    if (ot.has(id) && bt.has(id) && !item.clash) item.clash = told(ours, ot.get(id)) !== told(base, bt.get(id));
    items.push(item);
    wholeTabs.set(id, item);
  }
  // Gone here, and changed there meanwhile.
  for (const [id, t] of tt) if (bt.has(id) && !ot.has(id) && !wholeTabs.has(id) && t.kind !== 'folder' && told(theirs, t) !== told(base, bt.get(id))) {
    const item: Item = { id, tab: id, slot: '', how: 'added', clash: true, both: false };
    items.push(item);
    wholeTabs.set(id, item);
  }
  for (const [id, t] of ot) {
    const u = tt.get(id), b = bt.get(id);
    if (!u || t.kind === 'folder' || t.kind !== u.kind || textOf(ours, t) === textOf(theirs, u)) continue;
    const tab = tabOf(id, t.kind, json(b && textOf(base, b)), json(textOf(ours, t)), json(textOf(theirs, u)));
    tabs.set(id, tab);
    items.push(...tab.items);
  }
  const result = (choices: Choices): Entries => {
    const out: Entries = { ...ours }, w = whole.make(new Map([...choices].map(([id, s]) => [wholeTabs.has(id) ? `/tabs${BAR}${id}` : id, s]))), list: any[] = [];
    const takes = (i: Item) => (choices.get(i.id) ?? (i.clash ? 'ours' : 'theirs')) === 'theirs';
    const order = together([...bt.keys()], together([...bt.keys()], w.tabs.map((t: any) => t.id), [...ot.keys()]), [...tt.keys()]);
    for (const id of order) {
      const item = wholeTabs.get(id), t = item ? (takes(item) ? tt.get(id) : ot.get(id)) : w.tabs.find((x: any) => x.id === id);
      if (!t) { if (ot.has(id)) { delete out[keyOf(ot.get(id).kind, id)]; delete out[placesOf(id)]; } continue; }
      list.push(t);
      if (item && !ot.has(id)) {
        if (textOf(theirs, t) !== undefined) out[keyOf(t.kind, id)] = textOf(theirs, t);
        if (theirs[placesOf(id)]) out[placesOf(id)] = theirs[placesOf(id)];
      } else if (tabs.has(id)) {
        const m = tabs.get(id)!;
        // Untouched, its text is the same to the letter, and nothing that's kept of it is lost.
        if (m.items.some((i) => (choices.get(i.id) ?? (i.clash ? 'ours' : 'theirs')) === 'theirs' || i.clash)) out[keyOf(t.kind, id)] = written(m.make(choices));
        if (theirs[placesOf(id)]) { const [a, b] = [json(ours[placesOf(id)]), json(theirs[placesOf(id)])]; out[placesOf(id)] = written(Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((f) => [f, { ...b[f], ...a[f] }]))); }
      }
    }
    // A tab in a folder that isn't there is outside any.
    const there = new Set(list.map((t) => t.id)), were = json(ours['schmishape.tabs']);
    out['schmishape.tabs'] = written({ ...were, tabs: list.map((t) => (t.parent && !there.has(t.parent) ? { ...t, parent: null } : t)), next: Math.max(were.next ?? 1, json(theirs['schmishape.tabs']).next ?? 1, ...list.map((t) => Number(/^t(\d+)$/.exec(t.id)?.[1] ?? 0) + 1)) });
    const put = (key: string, v: any, empty: boolean) => { if (!empty) out[key] = written(v); else delete out[key]; };
    put(SHARED, w.shared, !w.shared?.length && !ours[SHARED]);
    put(NOTES, w.notes, !Object.keys(w.notes ?? {}).length);
    put(FOLDERS, w.folders, !w.folders?.length);
    return out;
  };
  const alone = (item: Item, side: Side) => {
    if (!item.slot) return null;
    const m = item.tab === null ? whole : tabs.get(item.tab)!, is = side === 'ours' ? m.o : m.t, was: Split = { slots: new Map(is.slots), lists: new Map(is.lists) };
    if (item.slot.startsWith(`order${BAR}`)) return null;
    const before = m.b.slots.get(item.slot), [way] = item.slot.split(BAR);
    if (before === undefined) was.slots.delete(item.slot);
    else {
      was.slots.set(item.slot, before);
      if (LISTS[m.kind][way]) was.lists.set(way, together(is.lists.get(way) ?? [], is.lists.get(way) ?? [], m.b.lists.get(way) ?? []).filter((id) => is.slots.has(`${way}${BAR}${id}`) || item.slot === `${way}${BAR}${id}`));
    }
    return { kind: m.kind, was: join(was, m.kind), is: join(is, m.kind) };
  };
  return { base, ours, theirs, items, names, result, alone };
}
