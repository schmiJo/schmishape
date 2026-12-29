import { apply } from '../assembly/solver';
import { checks } from '../checks/store';
import { fmtNum } from '../features/words';
import { tabs, type Tab } from '../store/tabs';
import type { V3 } from '../viewport/math';
import type { State } from './range';
import { same, type Item, type Scene, type Seen } from './scene';

/** What `whatIf` answers, put into words for a person, with where in the view each belongs. */

/**
 * Something that would break. `kind` is what `whatIf` calls it: feature, mate, relation, instance, dimension and so on. One
 * of a kind that isn't known here, as a rule the document should keep, is told all the same, and where only if it says.
 */
export interface Broken { kind: string; id: string; name: string; why: string; where: string; /** What of the model shows it, if it has no place itself. */ on?: string }
/** Bad is broken, mind keeps a size of its own although things round it change, and plain only changes. */
export type Tone = 'bad' | 'mind' | 'plain';
/** One label: a few things that change alike are one. Without `spots` there's no place for it in the view. */
export interface Note { tone: Tone; names: string[]; text: string; spots: V3[]; where: string; count?: number }

export const num = (v: number) => (v !== 0 && Math.abs(v) < 1 ? String(Number(v.toPrecision(3))) : fmtNum(v));
const sentence = (s: string) => { const t = s.charAt(0).toUpperCase() + s.slice(1); return !t || /[.!?]$/.test(t) ? t : `${t}.`; };
const NBSP = '\u00a0';
const arrow = (a: string, b: string) => `${a}${NBSP}→${NBSP}${b}`;
/** Its number in the kernel's or the app's list, such as f6 or m14, and its name. */
const named = (s: string) => { const m = /^([a-z]\d+) (.*)$/s.exec(s); return m ? { id: m[1], name: m[2] } : { id: '', name: s }; };
/** A check goes by its tab's id and its own, such as "t3.c1 Wall". */
function checkNamed(s: string) {
  const m = /^(([^. ]+)\.\S+) (.*)$/s.exec(s);
  return m ? { id: m[1], name: m[3], where: tabs().find((t) => t.id === m[2])?.name ?? '' } : { id: '', name: s, where: '' };
}
const UNSEEN = /^check (\S+ .*), (as .*)$/s;
/** Checks nobody can say hold with these values: they weren't looked at, or it couldn't be told. */
export const openChecks = (r: any): { id: string; name: string; where: string; why: string }[] => [
  ...(r?.checks?.would_not_be_known ?? []).map((c: any) => ({ ...checkNamed(c.check), why: sentence(c.why ?? 'It can’t be told.') })),
  ...(r?.not_looked_at ?? []).flatMap((x: string) => { const m = UNSEEN.exec(x); return m ? [{ ...checkNamed(m[1]), why: sentence(`not looked at, ${m[2]}`) }] : []; }),
];
/** What else wasn't looked at. */
export const unseenOf = (r: any): string[] => (r?.not_looked_at ?? []).filter((x: string) => !UNSEEN.test(x));
const all = (r: any): any[] => [...(r?.part_studios ?? []), ...(r?.assemblies ?? []), ...(r?.drawings ?? [])];

export function breaksOf(r: any): Broken[] {
  // Promises the document makes and wouldn't keep any more. One broken already isn't the new value's doing.
  const promised = [r?.checks?.would_break ?? []].flat().filter((c: any) => c.before !== 'broken already').map((c: any): Broken => ({ kind: 'check', ...checkNamed(c.check), why: `${sentence(c.why ?? '')}${c.before === 'not checked' ? ' It wasn’t checked before.' : ''}` }));
  return [...promised, ...all(r).flatMap((x) => (x.breaks ?? []).map((b: any): Broken => {
    if (typeof b === 'string') {
      const m = /^(view|dimension) (\d+): (.*)$/s.exec(b);
      return m ? { kind: m[1], id: m[2], name: `${m[1] === 'view' ? 'View' : 'Dimension'} ${m[2]}`, why: sentence(m[3]), where: x.tab } : { kind: 'drawing', id: '', name: x.tab, why: sentence(b), where: x.tab };
    }
    const kind = Object.keys(b).find((k) => k !== 'why' && typeof b[k] === 'string');
    // Variables that can't be worked out say why themselves.
    if (kind === 'variables') return { kind, id: '', name: x.tab, why: sentence(b.variables), where: x.tab };
    return { kind: kind ?? 'studio', ...named(kind ? b[kind] : x.tab), why: sentence(b.why ?? ''), where: x.tab, ...(b.on ? { on: b.on } : {}) };
  }))];
}

/** Whether a check is known by now to be broken as it is. It may have been looked at only after the values were. */
const brokenNow = (b: { id: string }) => checks().some((c) => c.key === b.id && c.state === 'broken');
/** What's broken with these values, but was before. It's told apart, as it needn't be this variable's doing. */
const alreadyOf = (r: any): Broken[] => [
  ...[r?.checks?.would_break ?? []].flat().filter((c: any) => c.before === 'broken already' || (c.before === 'not checked' && brokenNow(checkNamed(c.check)))).map((c: any): Broken => ({ kind: 'check', ...checkNamed(c.check), why: sentence(c.why ?? '') })),
  ...(r?.part_studios ?? []).flatMap((x: any) => (x.failing_already ?? []).map((f: string): Broken => ({ kind: 'feature', ...named(f), why: 'It’s broken as it is.', where: x.tab }))),
];
const keyOf = (b: Pick<Broken, 'kind' | 'id' | 'where'>) => `${b.kind} ${b.where} ${b.id}`;
/** What's broken now and wouldn't be with these values. */
const mendedOf = (r: any): Broken[] => [
  ...[...(r?.checks?.would_hold_again ?? []), ...(r?.checks?.would_hold_but_not_checked_as_it_is ?? []).filter((c: string) => brokenNow(checkNamed(c)))].map((c: string): Broken => ({ kind: 'check', ...checkNamed(c), why: '' })),
  ...(r?.part_studios ?? []).flatMap((x: any) => (x.mended ?? []).map((f: string): Broken => ({ kind: 'feature', ...named(f), why: '', where: x.tab }))),
];
/** A Part Studio that takes minutes to build is left out, and then nobody knows. */
const LEFT_OUT = /its large import takes minutes/;

/** A value that was worked out, for its variable's range: what breaks at it, and what can't be told. */
export interface Judged { at: number; state: State; broken: Broken[]; unsure: string[]; /** What's gone from the shape although everything builds: a face of a feature, or a part. */ altered: string[] }
const facesWord = (n: number) => (n === 1 ? 'a face' : `${n} faces`);
/** What isn't there any more with these values, such as "a face of Arm socket". Nothing has failed, but it may be the end of what makes sense. */
export const goneOf = (r: any): string[] => (r?.part_studios ?? []).flatMap((x: any) => [
  ...(Array.isArray(x.parts) ? x.parts : []).filter((p: any) => p.gone).map((p: any) => `the part ${p.part}`),
  ...(x.faces_gone ?? []).map((g: any) => `${facesWord(g.faces)} of ${named(g.feature).name}`),
]);
/** That these disappear, the first two of them by name. */
export const goneWords = (list: string[]): string => {
  const some = list.length > 2 ? `${list.slice(0, 2).join(', ')} and more` : list.join(' and ');
  return `${some} ${list.length === 1 && !/^\d/.test(list[0]) ? 'disappears' : 'disappear'}`;
};
/**
 * What became of values that were worked out, together, as one says something of another: what's broken already counts as
 * broken only if some value mends it. Then it depends on the variable, and the value there is now is among those that
 * break. `here` has the document's checks as they stand, or is null if how it is isn't one of these values.
 */
export function judge(now: number, here: { key: string; state: string }[] | null, tried: { at: number; result: any; error?: string }[]): { all: Judged[]; already: Broken[] } {
  const mended = new Map(tried.flatMap((t) => mendedOf(t.result).map((b) => [keyOf(b), b] as const))), was = new Map(tried.flatMap((t) => alreadyOf(t.result).map((b) => [keyOf(b), b] as const)));
  const already = [...was].filter(([k]) => !mended.has(k)).map(([, b]) => b), failing = already.some((b) => b.kind === 'feature');
  const FAILS = 'something is broken already, so what comes after it isn’t built';
  const all = tried.map(({ at, result, error }): Judged => {
    const broken = error ? [{ kind: 'studio', id: '', name: 'It', why: sentence(error), where: '' }] : [...breaksOf(result).filter((b) => b.kind !== 'check' || !was.has(keyOf(b))), ...alreadyOf(result).filter((b) => mended.has(keyOf(b)))];
    const unsure = [...openChecks(result).map((c) => `${c.name}: ${c.why}`), ...(result?.not_looked_at ?? []).filter((x: string) => LEFT_OUT.test(x)), ...(failing ? [FAILS] : [])];
    return { at, state: broken.length ? 'breaks' : unsure.length ? 'unsure' : 'works', broken, unsure, altered: broken.length ? [] : goneOf(result) };
  });
  // One that can only be looked at in the open assembly, and is broken there, isn't known of the other values.
  const unseen = new Set(tried.flatMap((t) => openChecks(t.result).map((c) => c.id))), open = (here ?? []).filter((c) => c.state === 'stale' || c.state === 'unsure' || (c.state === 'broken' && unseen.has(c.key))).length;
  const own = [...mended].map(([k, b]) => was.get(k) ?? { ...b, why: 'It’s broken as it is.' }), doubt = [...(open ? [`${open} ${open === 1 ? 'check isn’t' : 'checks aren’t'} known to hold as it is`] : []), ...(failing ? [FAILS] : [])];
  if (here && !all.some((x) => x.at === now)) all.push({ at: now, state: own.length ? 'breaks' : doubt.length ? 'unsure' : 'works', broken: own, unsure: doubt, altered: [] });
  return { all: all.sort((a, b) => a.at - b.at), already };
}
/** What breaks, by name, the first two of them. */
export function breaksWords(list: Broken[]): string {
  const one = (b: Broken) => (b.kind === 'feature' ? `${b.name} fails` : b.kind === 'sketch' ? `${b.name} isn’t closed` : b.kind === 'check' ? `the check ${b.name} breaks` : ['mate', 'relation', 'pattern'].includes(b.kind) ? `${b.name} can’t hold` : `${b.name} breaks`);
  const all = [...new Set(list.map(one))];
  return `${all.slice(0, 2).join(' and ')}${all.length > 2 ? ` and ${all.length - 2} more` : ''}`;
}

/** What keeps the size typed for it. */
export interface Stay { where: string; id: string; name: string; says: string }
export function staysOf(r: any): Stay[] {
  // A tab's name can have a comma in it, so it's looked for among them, the longest first.
  const names = tabs().map((t) => t.name).sort((a, b) => b.length - a.length);
  return (r?.stays_as_it_is ?? []).map((s: string) => {
    const where = names.find((n) => s.startsWith(`${n}, `)) ?? '', rest = where ? s.slice(where.length + 2) : s;
    const m = /^(.*): (.*)$/s.exec(rest);
    const says = (m?.[2] ?? '').replace(/(\w+ )?(\w+) \[([^\]]*)\]/g, (_, a, b, list) => `${a ?? ''}${b} ${list.split(',').map((x: string) => (Number.isFinite(Number(x)) && x !== 'null' ? num(Number(x)) : 'any')).join(a === 'limit ' ? ' to ' : ', ')}`);
    return { where, ...named(m ? m[1] : rest), says };
  });
}

const seenOf = (i: Item) => (i.now ?? i.was)!;
/** The point of a part's edges nearest to one, as the middle or a corner of its box can be in the air beside it. */
function onEdge({ part, pose }: Seen, to: V3): V3 {
  const { segments: p } = part;
  let best = to, least = Infinity;
  for (let i = 0; i + 2 < p.length; i += 3) {
    const far = (p[i] - to[0]) ** 2 + (p[i + 1] - to[1]) ** 2 + (p[i + 2] - to[2]) ** 2;
    if (far < least) { least = far; best = [p[i], p[i + 1], p[i + 2]]; }
  }
  return apply(pose, best);
}
const top = (s: Seen): V3 => { const { min, max } = s.part; return onEdge(s, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, max[2]]); };
const corner = (s: Seen): V3 => { const { min, max } = s.part; return onEdge(s, [max[0], max[1], (min[2] + max[2]) / 2]); };

/** Where a feature is: on what it made, in the model as it was if it isn't there any more. */
function featureSpot(s: Scene, tab: string, id: string): V3[] {
  for (const which of ['now', 'was'] as const) for (const i of s.items) {
    const x = i.tab === tab ? i[which] : undefined;
    const faces = x?.part.faces.filter((f) => f?.name.startsWith(`${id}:`)) ?? [];
    // The middle of a hole's faces is inside the part, so its mouth is what's pointed at.
    if (x && faces.length) return [apply(x.pose, s.holes(tab).find((h) => `f${h.feature}` === id)?.start ?? (faces.find((f) => f.surface === 'plane') ?? faces[0]).center)];
  }
  return [];
}
function mateSpot(s: Scene, id: string): V3[] {
  const m = s.assembly?.mates.find((x) => x.id === id);
  for (const [i, c] of m ? [[m.a, m.ca], [m.b, m.cb]] as const : []) { const x = s.items.find((y) => y.id === i); if (x) return [apply(seenOf(x).pose, c.frame.o)]; }
  return [];
}
/** What a check is about: the instances of a gap, the faces of a measure, or the part. No place is known for collisions. */
function checkSpot(s: Scene, key: string): V3[] {
  const c = checks().find((x) => x.key === key), about = c?.check;
  if (!c || !about) return [];
  if (c.tab.kind === 'assembly') return [about.a?.[0], about.b?.[0]].flatMap((id) => { const i = s.items.find((x) => x.id === id); return i ? [top(seenOf(i))] : []; });
  const items = s.items.filter((i) => i.tab === c.tab.id);
  const faces = (about.things ?? []).flatMap((t) => ('face' in t ? [t.face] : []));
  if (about.kind === 'measure') return faces.flatMap((key) => {
    for (const which of ['now', 'was'] as const) for (const i of items) { const x = i[which], f = x?.part.faces.find((y) => y?.key === key); if (x && f) return [apply(x.pose, f.center)]; }
    return [];
  });
  const i = items.find((x) => !about.body || x.kernel === about.body);
  return i ? [corner(seenOf(i))] : [];
}
function spotOf(s: Scene, where: Tab | undefined, here: Tab, kind: string, id: string): V3[] {
  if (kind === 'check') return checkSpot(s, id);
  if (kind === 'feature' && where) return featureSpot(s, where.id, id);
  if (where !== here) return [];
  if (kind === 'relation') { const r = s.assembly?.relations?.find((x) => x.id === id); return r ? [...new Set([r.first, r.second])].flatMap((m) => mateSpot(s, m)) : []; }
  if (kind === 'instance') { const i = s.items.find((x) => x.id === id); return i ? [top(seenOf(i))] : []; }
  return kind === 'mate' ? mateSpot(s, id) : [];
}

/** Alike ones become one note. */
function join(notes: Note[]): Note[] {
  const out: Note[] = [];
  for (const n of notes) {
    const like = out.find((x) => x.tone === n.tone && x.text === n.text && !x.spots.length === !n.spots.length && (n.spots.length > 0 || x.where === n.where));
    if (!like) out.push({ ...n, names: [...n.names], spots: [...n.spots] });
    else {
      like.names.push(...n.names.filter((x) => !like.names.includes(x)));
      like.spots.push(...n.spots);
      if (n.count || like.count) like.count = (like.count ?? 1) + (n.count ?? 1);
    }
  }
  return out;
}
export const titleOf = (n: Note) => `${n.names.length > 3 ? `${n.names.slice(0, 2).join(', ')} and ${n.names.length - 2} more` : n.names.join(', ')}${n.names.length === 1 && (n.count ?? 1) > 1 ? ` × ${n.count}` : ''}`;

const sizes = ([a, b]: [number[], number[]]) => a.flatMap((x, i) => (Math.abs(x - b[i]) > 5e-4 ? [`${'XYZ'[i]}${NBSP}${arrow(num(x), num(b[i]))}`] : []));

/** What to say about some values, the most important first. `here` is the tab on show. */
export function notesOf(r: any, s: Scene | null, here: Tab): Note[] {
  const byName = (n: string) => tabs().find((t) => t.name === n);
  const bad = breaksOf(r).map((b): Note => ({ tone: 'bad', names: [b.name], text: b.why, spots: s ? spotOf(s, byName(b.where), here, b.on ? 'feature' : b.kind, b.on ?? b.id) : [], where: b.where }));
  const mind = staysOf(r).map((x): Note => {
    const kind = x.id.startsWith('f') ? 'feature' : x.id.startsWith('m') ? 'mate' : x.id ? 'relation' : '';
    // Nearly every mate has an offset that's meant to stay. Those are in the panel's list, not in the view.
    const quiet = kind === 'mate' && !/limit/.test(x.says);
    return { tone: 'mind', names: [x.name], text: `${sentence(x.says).replace(/\.$/, '')} stays`, spots: s && kind && !quiet ? spotOf(s, byName(x.where), here, kind, x.id) : [], where: x.where };
  });
  // A standard part's size stays as it is where its seat's follows a variable, unless it goes by one itself and there's one that size.
  for (const a of r?.assemblies ?? []) for (const x of a.standard_parts_left_behind ?? []) {
    const { id, name } = named(x.instance);
    mind.push({ tone: 'mind', names: [name], text: x.no_size ? x.why : 'Would no longer fit', spots: s ? spotOf(s, byName(a.tab), here, 'instance', id) : [], where: a.tab });
  }
  const plain: Note[] = [];
  for (const x of r?.part_studios ?? []) for (const g of x.faces_gone ?? []) {
    const { id, name } = named(g.feature), tab = byName(x.tab);
    // Where it was, as it isn't there to be pointed at.
    const spots = (s?.items ?? []).flatMap((i): V3[] => { const f = i.tab === tab?.id ? i.was?.part.faces.find((y) => y && g.names.includes(y.name)) : null; return f ? [apply(i.was!.pose, f.center)] : []; }).slice(0, 1);
    plain.push({ tone: 'plain', names: [name], text: `${g.faces === 1 ? 'A face disappears' : `${g.faces} faces disappear`}`, spots: spots.length ? spots : s ? spotOf(s, tab, here, 'feature', id) : [], where: x.tab });
  }
  for (const a of r?.assemblies ?? []) for (const x of a.standard_parts_resized ?? []) {
    const { id, name } = named(x.instance);
    plain.push({ tone: 'plain', names: [name], text: `Size ${arrow(x.size[0], x.size[1])}`, spots: s ? spotOf(s, byName(a.tab), here, 'instance', id) : [], where: a.tab });
  }
  const moves = new Map<string, number>();
  for (const a of r?.assemblies ?? []) if (a.tab === here.name) for (const m of a.moved ?? []) moves.set(named(m.instance).id, Math.hypot(...m.position[0].map((x: number, k: number) => m.position[1][k] - x)));
  const said = new Set<string>();
  // One nobody named is told from the others by its Part Studio.
  const naming = (part: string, where: string, alone: boolean) => (where === here.name || !/^Part \d+$/.test(part) ? part : alone ? where : `${where}: ${part}`);
  const label = (items: Item[], where: string) => naming(seenOf(items[0]).part.label, where, !s!.items.some((i) => i.tab === items[0].tab && i.kernel !== items[0].kernel));
  /** One part, or all the instances of it. */
  const tell = (items: Item[], own: string[], where: string) => {
    items.forEach((i) => said.add(i.id));
    const far = items.flatMap((i) => (moves.has(i.id) ? [moves.get(i.id)!] : [])), least = Math.min(...far), most = Math.max(...far);
    const went = !far.length ? [] : most < 1e-3 ? ['turns'] : [`moves ${most - least > 0.01 ? `${num(least)} to ` : ''}${num(most)}${NBSP}mm`];
    const lines = [...own, ...went];
    if (!lines.length) return;
    const text = lines.join(', '), marked = far.length ? items.filter((i) => moves.has(i.id)) : items.slice(0, 1);
    plain.push({ tone: 'plain', names: [label(items, where)], text: text.charAt(0).toUpperCase() + text.slice(1), spots: marked.map((i) => (far.length ? top : corner)(seenOf(i))), where, count: far.length || items.length });
  };
  for (const x of r?.part_studios ?? []) for (const p of Array.isArray(x.parts) ? x.parts : []) {
    const own = p.gone ? ['would be gone'] : p.new ? ['new'] : sizes(p.size);
    if (!p.gone && !p.new && !own.length) own.push(`volume ${arrow(num(p.volume[0]), num(p.volume[1]))}${NBSP}mm³`);
    const items = s?.items.filter((i) => i.tab === byName(x.tab)?.id && i.kernel === p.body) ?? [];
    if (items.length) tell(items, own, x.tab);
    else { const text = own.join(', '); plain.push({ tone: 'plain', names: [naming(p.part, x.tab, false)], text: text.charAt(0).toUpperCase() + text.slice(1), spots: [], where: x.tab }); }
  }
  // Parts that stay as they are but go somewhere else.
  const only = new Map<string, Item[]>();
  for (const i of s?.items ?? []) if (moves.has(i.id) && !said.has(i.id) && !same(i)) only.set(`${i.tab} ${i.kernel}`, [...(only.get(`${i.tab} ${i.kernel}`) ?? []), i]);
  for (const items of only.values()) tell(items, [], tabs().find((t) => t.id === items[0].tab)?.name ?? here.name);
  for (const a of r?.assemblies ?? []) for (const f of a.follows ?? []) {
    const { id, name } = named(f.mate ?? f.relation), kind = f.mate ? 'mate' : 'relation';
    for (const [k, [was, now]] of Object.entries(f).filter(([k]) => k !== 'mate' && k !== 'relation') as [string, [unknown, unknown]][]) {
      const say = (v: unknown) => [v].flat().map((x) => (typeof x === 'number' ? num(x) : 'any')).join(k === 'teeth' ? ' and ' : ' to ');
      plain.push({ tone: 'plain', names: [name], text: `${sentence(k.replaceAll('_', ' ')).replace(/\.$/, '')} ${arrow(say(was), say(now))}`, spots: s ? spotOf(s, byName(a.tab), here, kind, id) : [], where: a.tab });
    }
  }
  const again: Note[] = (r?.checks?.would_hold_again ?? []).map((x: string) => ({ tone: 'plain', names: [checkNamed(x).name], text: 'Would hold again', spots: s ? checkSpot(s, checkNamed(x).id) : [], where: checkNamed(x).where }));
  const more: Note[] = (r?.drawings ?? []).flatMap((d: any) => (d.dimensions?.length ? [{ tone: 'plain', names: [d.tab], text: `${d.dimensions.length} ${d.dimensions.length === 1 ? 'dimension changes' : 'dimensions change'}`, spots: [], where: d.tab }] : []));
  // A thread that keeps its size is what's most often forgotten, then a limit. The rest come after what changes.
  const often = (n: Note) => /^(Size|Limit)/.test(n.text), kept = join(mind);
  return [...join(bad), ...kept.filter(often).sort((a, b) => Number(/^Size/.test(b.text)) - Number(/^Size/.test(a.text))), ...again, ...join(plain), ...kept.filter((n) => !often(n)), ...more];
}

/** What was looked at, for saying what "everything builds" goes by. */
export function lookedAt(r: any): string {
  const some = ([['part_studios', 'Part Studio'], ['assemblies', 'assembly'], ['drawings', 'drawing']] as const).flatMap(([k, word]) => { const n = r?.[k]?.length ?? 0; return n ? [`${n} ${n === 1 ? word : word === 'assembly' ? 'assemblies' : `${word}s`}`] : []; });
  return some.length > 1 ? `${some.slice(0, -1).join(', ')} and ${some.at(-1)}` : some[0] ?? '';
}
