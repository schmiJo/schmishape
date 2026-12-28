// Where a variable is used, and how: every expression in the document that names it, or that names another variable whose
// value does. It's read from the documents' texts, so it's there for tabs that aren't open too.
import { createSignal } from 'solid-js';
import { assemblyOf, assemblyText } from '../assembly/source';
import { checksIn, KIND_NAMES } from '../checks/model';
import { defForFeature, type FieldDef } from '../features/defs';
import { bareExpression, dimName } from '../sketch/dimension';
import { conHidden, readLinks } from '../sketch/links';
import { edition, storage } from './doc';
import { standardOf } from '../standard/parts';
import { SIZE_WORDS, type SizeKey } from '../standard/sized';
import { shortName } from '../standard/tables';
import { activeTabId, tabById, tabDocumentText, tabs } from './tabs';
import { copiesIn, eachExpression, eachLimit, namesIn, shared, type Value } from './variables';
import type { Scope } from './varfolders';
import { valueOf, workedOut, type Env } from './worked';

export type UseKind = 'feature' | 'dimension' | 'variable' | 'check' | 'mate' | 'relation' | 'pattern' | 'position' | 'standard' | 'configuration';
/** One expression: where it is, what of that it is, and what it says. `tab` is null for a shared variable's value. */
export interface Site {
  key: string; tab: string | null; kind: UseKind; where: string; what: string; expression: string; unit: string;
  feature?: number; /** The feature's type and what else its icon goes by. */ look?: { type?: string; shape?: string; direction?: unknown; app?: unknown }; dim?: number; id?: string; instances?: string[]; off?: boolean;
}
/** `through` are the variables between, nearest the use last, and empty for a direct one. */
export interface Use extends Site { through: string[] }
/** A tab that shows what a use changes, without an expression of its own that says so. */
export interface Follower { tab: string; name: string; kind: 'assembly' | 'drawing' }
export interface Uses { uses: Use[]; followers: Follower[] }

const words = (key: string) => { const t = key.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
const flat = (fields: FieldDef[]): FieldDef[] => fields.flatMap((f) => (f.fields ? [f, ...flat(f.fields)] : [f]));

/** Lengths by the kernel's name for them, for what a dialog works out from its fields and shows in none, as where a symmetric extrude starts. */
const LENGTHS = /(^|_)(start|length|distance|radius|thickness|width|height|depth|diameter|offset|pitch|spacing|d[xyz]|r[12])$/;

/** What the feature's own dialog calls each number, by the text in it. */
function labels(f: any): (e: string, key: string) => { what: string; unit: string } {
  let fields: { field: FieldDef; text: string }[] = [];
  try {
    const def = defForFeature(f);
    if (def) {
      const v = def.read(f);
      fields = flat(def.fields).filter((x) => x.kind === 'expr' && (!x.when || x.when(v))).map((field) => ({ field, text: String(v[field.key]) }));
    }
  } catch { /* It's named by its key then. */ }
  return (e, key) => {
    const fits = fields.filter((x) => x.text === e), found = fits.find((x) => x.field.key === key) ?? fits[0];
    // Two with the same text are taken one after the other.
    if (found) fields.splice(fields.indexOf(found), 1);
    return found ? { what: found.field.label, unit: found.field.unit ?? '' } : { what: words(key), unit: /angle|degrees/.test(key) || (f.type === 'revolve' && key === 'start') ? '°' : LENGTHS.test(key) ? 'mm' : '' };
  };
}

function studioSites(tab: string, d: any): Site[] {
  const out: Site[] = [], copies = copiesIn(d);
  for (const f of d.features ?? []) {
    if ((f.name ?? '').startsWith('~')) continue;
    const base = { tab, where: f.name ?? `Feature ${f.id}`, feature: f.id as number, look: { type: f.type, shape: f.shape, direction: f.direction, app: f.app?.tab ? { tab: true } : undefined }, ...(f.suppressed ? { off: true } : {}) };
    const label = labels(f), links = readLinks(d.app?.sketch_links?.[String(f.id)]);
    eachExpression(JSON.parse(JSON.stringify({ ...f, app: undefined })), (e, path) => {
      const key = `${tab}/f${f.id}/${path.join('.')}`;
      if (path[0] === 'sketch' && path[1] === 'constraints') {
        const c = f.sketch.constraints[path[2] as number];
        // One that keeps a copy in step says the same as the dimension that shows.
        if (path[3] === 'value' && !conHidden(links, c)) out.push({ ...base, key, kind: 'dimension', what: dimName(c), expression: bareExpression(e), unit: c.type === 'angle' ? '°' : 'mm', dim: c.id });
        return e;
      }
      if (path[0] === 'name') return e;
      const last = [...path].reverse().find((x) => typeof x === 'string') as string;
      out.push({ ...base, key, kind: 'feature', expression: e, ...label(e, last) });
      return e;
    });
  }
  for (const p of d.parameters ?? []) if (typeof p.value === 'string' && !copies.includes(p.name)) out.push({ key: `${tab}/v/${p.name}`, tab, kind: 'variable', where: p.name, what: '', id: p.name, expression: p.value, unit: '' });
  for (const c of Array.isArray(d.app?.configurations) ? d.app.configurations : [])
    for (const [k, v] of Object.entries(c.values ?? {})) if (typeof v === 'string') out.push({ key: `${tab}/c/${c.name}/${k}`, tab, kind: 'configuration', where: `Configuration ${c.name}`, what: k, id: c.name, expression: v, unit: '' });
  return [...out, ...checkSites(tab, d)];
}

function checkSites(tab: string, d: any): Site[] {
  return checksIn(d).flatMap((c) => {
    const out: Site[] = [], unit = c.kind === 'volume' ? 'mm³' : c.kind === 'mass' ? 'g' : c.kind === 'measure' ? '' : 'mm';
    const add = (what: string, v: unknown, u = unit) => { if (typeof v === 'string') out.push({ key: `${tab}/k${c.id}/${what}`, tab, kind: 'check', where: c.name || KIND_NAMES[c.kind], what, id: c.id, expression: v, unit: u }); };
    add('At least', c.least);
    add('At most', c.most);
    (c.box ?? []).forEach((v, i) => add(`Most along ${'XYZ'[i]}`, v));
    if (c.over?.mate) { const u = c.over.along === 'turn' ? '°' : 'mm'; add('From', c.over.from, u); add('To', c.over.to, u); }
    return out;
  });
}

function assemblySites(tab: string): Site[] {
  const d = assemblyOf(tab), out: Site[] = [];
  const add = (x: { id: string; name: string; suppressed?: boolean; typed?: Record<string, string> }, kind: UseKind, instances: string[], say: (key: string) => [string, string]) => {
    for (const [k, e] of Object.entries(x.typed ?? {})) {
      const [what, unit] = say(k);
      out.push({ key: `${tab}/${x.id}/${k}`, tab, kind, where: x.name, what, id: x.id, expression: e, unit, instances, ...(x.suppressed ? { off: true } : {}) });
    }
  };
  const joint = (k: string) => (k === 'turn' ? '°' : 'mm');
  // Those of one size that go by the same are told once, as are a bearing's two rings.
  const alike = new Map<string, typeof d.instances>();
  for (const i of d.instances) if (i.typed) { const key = `${i.tab} ${JSON.stringify(i.typed)}`; alike.set(key, [...(alike.get(key) ?? []), i]); }
  for (const list of alike.values()) { const [i] = list, spec = standardOf(i.tab); if (spec) add({ id: i.id, name: i.name ?? shortName(spec), typed: i.typed }, 'standard', list.map((x) => x.id), (k) => [SIZE_WORDS[k as SizeKey] ?? words(k), 'mm']); }
  const ends = new Map(d.mates.map((m) => [m.id, [m.a, m.b]]));
  for (const m of d.mates) add(m, 'mate', [m.a, m.b], (k) => {
    const [a, b, end] = k.split('.');
    return a === 'offset' ? [b === 'turn' ? 'Offset angle' : `Offset ${b.toUpperCase()}`, joint(b)] : [`${end === '0' ? 'Least' : 'Most'} ${b}`, joint(b)];
  });
  for (const r of d.relations ?? []) add(r, 'relation', [...new Set([...(ends.get(r.first) ?? []), ...(ends.get(r.second) ?? [])])], (k) =>
    k === 'teeth.0' ? ['Teeth of the first', ''] : k === 'teeth.1' ? ['Teeth of the second', ''] : k === 'radius' ? ['Pitch radius', 'mm'] : k === 'perTurn' ? ['Per turn', 'mm'] : ['Ratio', '']);
  for (const p of d.patterns ?? []) add(p, 'pattern', p.of, (k) => (k === 'count' ? ['Count', ''] : k === 'spacing' ? ['Spacing', 'mm'] : ['Angle', '°']));
  for (const p of d.positions ?? []) add({ ...p, name: p.name }, 'position', [], (k) => { const [mate, along] = k.split('.'); return [d.mates.find((m) => m.id === mate)?.name ?? words(along), joint(along)]; });
  return [...out, ...checkSites(tab, d)];
}

const read = new Map<string, { text: string; links: string; sites: Site[]; own: { name: string; value: Value }[] }>();
/** Every expression in a tab, read again only when its text has changed. */
function readTab(id: string) {
  const t = tabById(id), assembly = t?.kind === 'assembly';
  const text = (assembly ? assemblyText(id) : t?.kind === 'part-studio' ? tabDocumentText(id) : null) ?? '';
  const was = read.get(id);
  if (was?.text === text) return was;
  let sites: Site[] = [], own: { name: string; value: Value }[] = [];
  if (text && assembly) sites = assemblySites(id);
  else if (text) {
    const d = JSON.parse(text), copies = copiesIn(d);
    sites = studioSites(id, d);
    own = (d.parameters ?? []).filter((p: any) => !copies.includes(p.name));
  }
  const now = { text, links: '', sites, own };
  read.set(id, now);
  return now;
}

/** Every expression a list's variables can be used in, by the name it uses, so that all of them can be looked up at once. */
export interface Gathered { scope: Scope; home: string; sites: Site[]; order: Map<Site, number>; at: Map<string, Site[]>; node: (tab: string | null, name: string) => string }
export function gatherUses(scope: Scope, home = activeTabId()): Gathered {
  edition();
  const all = tabs();
  for (const id of read.keys()) if (!all.some((t) => t.id === id)) read.delete(id);
  const inTabs = scope === 'own' ? [home] : [...all].filter((t) => t.kind === 'part-studio' || t.kind === 'assembly').map((t) => t.id).sort((a, b) => Number(b === activeTabId()) - Number(a === activeTabId()));
  const sites: Site[] = [
    ...(scope === 'shared' ? shared().filter((v) => typeof v.value === 'string').map((v): Site => ({ key: `shared/${v.name}`, tab: null, kind: 'variable', where: v.name, what: '', id: v.name, expression: v.value as string, unit: '' })) : []),
    ...inTabs.flatMap((id) => readTab(id).sites),
  ];
  // A name in a Part Studio means its own variable if it has one, and the shared one if not.
  const node = (tab: string | null, n: string) => (tab !== null && readTab(tab).own.some((p) => p.name === n) ? `${tab}/${n}` : `/${n}`);
  const at = new Map<string, Site[]>(), order = new Map(sites.map((s, i) => [s, i]));
  for (const s of sites) for (const k of new Set(namesIn(s.expression).map((n) => node(s.tab, n)))) {
    const there = at.get(k);
    if (there) there.push(s); else at.set(k, [s]);
  }
  return { scope, home, sites, order, at, node };
}
/** What of it uses one variable, direct uses first in the order the document has them. */
export function usesIn({ scope, home, order, at, node }: Gathered, name: string): Use[] {
  const start = scope === 'own' ? `${home}/${name}` : `/${name}`;
  const found = new Map<Site, Use>(), queue: { on: string; through: string[] }[] = [{ on: start, through: [] }], seen = new Set([start]);
  for (const { on, through } of queue) for (const s of at.get(on) ?? []) {
    if (found.has(s)) continue;
    found.set(s, { ...s, through });
    if (s.kind !== 'variable') continue;
    const next = node(s.tab, s.id!);
    if (!seen.has(next)) { seen.add(next); queue.push({ on: next, through: [...through, s.id!] }); }
  }
  return [...found].sort(([a, x], [b, y]) => Number(!!x.through.length) - Number(!!y.through.length) || order.get(a)! - order.get(b)!).map(([, u]) => u);
}

/** Every use of a variable, direct ones first in the order the document has them, and the tabs that only show what they change. */
export function usesOf(scope: Scope, name: string, home = activeTabId()): Uses {
  const all = tabs(), uses = usesIn(gatherUses(scope, home), name);
  // What's made from a tab that a use changes shows it.
  const changed = new Set(uses.filter((u) => u.tab && !u.off && u.kind !== 'variable' && u.kind !== 'check' && u.kind !== 'configuration' && u.kind !== 'position').map((u) => u.tab!)), followers: Follower[] = [];
  for (let more = true; more;) {
    more = false;
    for (const t of all) if (t.kind === 'assembly' && !changed.has(t.id) && assemblyOf(t.id).instances.some((i) => changed.has(i.tab))) { changed.add(t.id); more = true; }
  }
  for (const t of all) {
    if (t.kind === 'assembly' && changed.has(t.id) && !uses.some((u) => u.tab === t.id)) followers.push({ tab: t.id, name: t.name, kind: 'assembly' });
    if (t.kind !== 'drawing') continue;
    let of = '';
    try { of = JSON.parse(storage.get(`schmishape.drawing.${t.id}`) ?? '').source.tab; } catch { /* It's of nothing yet. */ }
    if (changed.has(of)) followers.push({ tab: t.id, name: t.name, kind: 'drawing' });
  }
  return { uses, followers };
}

/** What a tab's names come to: the shared ones, and a Part Studio's own over them. `waiting` gets those that aren't known yet. */
export function envOf(tab: string | null, waiting = new Set<string>()): Env {
  workedOut();
  const env: Env = Object.fromEntries(shared().map((v) => [v.name, v.now]));
  if (tab === null) return env;
  const left = [...readTab(tab).own];
  for (const p of left) delete env[p.name];
  for (let more = true; more && left.length;) {
    more = false;
    for (const p of [...left]) {
      if (typeof p.value === 'string' && namesIn(p.value).some((n) => left.some((x) => x.name === n))) continue;
      const v = typeof p.value === 'number' ? p.value : namesIn(p.value).some((n) => waiting.has(n)) ? undefined : valueOf(p.value, env);
      left.splice(left.indexOf(p), 1);
      more = true;
      if (typeof v === 'number') env[p.name] = v;
      else if (v === undefined) waiting.add(p.name);
    }
  }
  return env;
}
/** What a use comes to now: null if it can't be worked out, and undefined until it's known. */
export function worth(u: Site): number | null | undefined {
  workedOut();
  const waiting = new Set<string>(), env = envOf(u.tab, waiting);
  return namesIn(u.expression).some((n) => waiting.has(n)) ? undefined : valueOf(u.expression, env);
}

/** The variable whose uses are on show. An own one goes with the Part Studio it's in. */
export interface Shown { scope: Scope; name: string; tab: string }
export const [usesShown, setUsesShown] = createSignal<Shown | null>(null);
export const openUses = (scope: Scope, name: string) => void setUsesShown({ scope, name, tab: activeTabId() });
