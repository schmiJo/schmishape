// What was done between two states of a document, in words for the Versions panel. It goes by what's kept of them alone, as
// compare.ts tells them apart, so nothing is built: sizes and volumes that follow from a change aren't told.
import { readLinks } from '../sketch/links';
import type { AssemblyData, InstanceData } from '../assembly/model';
import { parseAssembly } from '../assembly/model';
import { knownStudio } from '../assembly/parts';
import { checksIn } from '../checks/model';
import { remarksIn } from '../remarks/model';
import { parseDrawing, VIEW_NAMES, type DrawingData } from '../drawing/store';
import { defForFeature, PICK_KINDS, type FieldDef, type Values } from '../features/defs';
import { dimName } from '../sketch/dimension';
import { standardIn } from '../standard/document';
import { shortName } from '../standard/tables';
import { sameItems, readItems } from '../store/folders';
import type { Tab } from '../store/tabs';
import { FOLDERS_KEY, NOTES_KEY, notesFrom, readFolders, readNotes, readShared, SHARED_KEY, type Notes } from '../store/variables';
import { alike } from './plain';
import { differences, movedInstances, orderIn, ownVariables, partsOf, plain, tabsIn, type Entries } from './compare';

/** What a change is of, to go to it. */
export interface On { feature?: number; instance?: string; mate?: string }
export interface Change { text: string; how: 'added' | 'gone' | 'changed'; on?: On }
/** One tab's changes, or with no tab, those of the whole document. */
export interface Group { tab: string | null; name: string; kind: Tab['kind'] | 'document'; changes: Change[] }
/** Goes up when the words get better, as what's been worked out is kept. */
export const WORDS = 5;

const lower = (s: string) => (/^[A-Z][a-z]|^[A-Z] [a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
/** A value as it was typed, with a long number cut to what matters. */
const shown = (v: unknown) => { const n = typeof v === 'string' && v.trim() ? Number(v) : typeof v === 'number' ? v : NaN; return Number.isFinite(n) ? String(Number(n.toFixed(4))) : String(v ?? ''); };
const typed = (v: unknown) => !Number.isFinite(Number(v));
/** With its unit, but for an expression, which has its own say in that. */
const sized = (v: unknown, unit = '') => `${shown(v)}${unit && !typed(v) ? (unit === '°' ? '°' : ` ${unit}`) : ''}`;
const fromTo = (a: unknown, b: unknown, unit?: string) => `${typed(a) || typed(b) ? sized(a, unit) : shown(a)} → ${sized(b, unit)}`;
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const listing = (words: string[], most = 4) => (words.length > most ? `${words.slice(0, most).join(', ')} and ${words.length - most} more` : words.join(', '));

// ----- Features -----

const isSketch = (f: any) => f.type === 'constrained_sketch' || f.type === 'sketch';
const flat = (fields: FieldDef[]): FieldDef[] => fields.flatMap((f) => (f.kind === 'group' ? [...(f.checkable ? [f] : []), ...flat(f.fields ?? [])] : [f]));
/** What's asked for by its number, though the dialog reads it from the model that's open. */
const LIVE = new Set(['regions', 'sections', 'points', 'places']);
const RAW: Record<string, string[]> = { regions: ['sketch', 'regions', 'faces'], sections: ['sections'], points: ['sketch', 'points', 'plane'], places: ['face', 'points'] };
const same = (a: unknown, b: unknown) => plain(a) === plain(b);
const pick = (f: any, keys: string[]) => keys.map((k) => f[k] ?? null);
const read = (f: any): { fields: FieldDef[]; values: Values; id: string } | null => {
  try {
    const def = defForFeature(f);
    return def ? { fields: flat(def.fields), values: def.read(JSON.parse(JSON.stringify(f))), id: def.id } : null;
  } catch { return null; }
};
const sees = (f: FieldDef, v: Values) => { try { return !f.when || f.when(v); } catch { return false; } };
const optionOf = (f: FieldDef, v: unknown) => f.options?.find((o) => o.value === v)?.label ?? String(v ?? 'none');

/** The size a new feature is known by: a fillet's radius, a box's sides, a hole's thread. */
function sizeOf(f: any): string {
  if (isSketch(f)) return countsOf(f.sketch?.entities ?? []);
  const r = read(f);
  if (!r) return '';
  const sizes = r.fields.filter((x) => x.kind === 'expr' && x.unit && !['x', 'y', 'z'].includes(x.key) && sees(x, r.values) && r.values[x.key] !== '');
  if (f.type === 'solid') {
    if (r.id === 'box') return `${sizes.map((x) => shown(r.values[x.key])).join(' × ')} mm`;
    return sizes.slice(0, 2).map((x) => `${lower(x.label)} ${sized(r.values[x.key], x.unit)}`).join(', ');
  }
  if (r.id === 'hole' && typeof f.size === 'string') return f.size;
  const count = r.fields.find((x) => x.key === 'count' && x.kind === 'expr');
  if (count) return `${shown(r.values.count)} in all`;
  // Where it is, as a plane's offset, or how much, whichever it's asked first.
  return sizes.length ? sized(r.values[sizes[0].key], sizes[0].unit) : '';
}

const ENTITY: Record<string, [string, string]> = { line: ['line', 'lines'], circle: ['circle', 'circles'], arc: ['arc', 'arcs'], point: ['point', 'points'], spline: ['spline', 'splines'], ellipse: ['ellipse', 'ellipses'], elliptical_arc: ['elliptical arc', 'elliptical arcs'], text: ['text', 'texts'], projected_curve: ['used curve', 'used curves'], projected: ['used edge', 'used edges'] };
function countsOf(entities: any[]): string {
  const n = new Map<string, number>();
  for (const e of entities) { const k = e.from?.sketch !== undefined ? 'projected_curve' : ENTITY[e.type] ? e.type : 'other'; n.set(k, (n.get(k) ?? 0) + 1); }
  return [...n].map(([k, x]) => (k === 'other' ? many(x, 'curve') : many(x, ...ENTITY[k]))).join(', ');
}
const isDimension = (c: any) => c.value !== undefined;
/** Where its curves are, apart from what they are. */
const shape = (e: any) => { const { construction: _, ...rest } = e; return rest; };

function sketchChanges(a: any, b: any, followed: boolean): string[] {
  const out: string[] = [], was = a.sketch, is = b.sketch;
  if (!was || !is) return same(a.regions, b.regions) ? out : ['its outlines'];
  const e = partsOf<any>(was.entities, is.entities), c = partsOf<any>(was.constraints, is.constraints);
  if (e.added.length) out.push(`${countsOf(e.added)} added`);
  if (e.gone.length) out.push(`${countsOf(e.gone)} deleted`);
  const values = c.both.filter(([x, y]) => isDimension(x) && isDimension(y) && !same(x.value, y.value));
  for (const [x, y] of values.slice(0, 4)) out.push(`${lower(dimName(y))} ${fromTo(x.value, y.value, y.type === 'angle' ? '°' : 'mm')}`);
  if (values.length > 4) out.push(`${values.length - 4} more dimensions changed`);
  for (const [list, word] of [[c.added, 'added'], [c.gone, 'deleted']] as const) {
    const dims = list.filter(isDimension);
    if (dims.length === 1) out.push(`${lower(dimName(dims[0]))} ${sized(dims[0].value, dims[0].type === 'angle' ? '°' : 'mm')} ${word}`);
    else if (dims.length) out.push(`${dims.length} dimensions ${word}`);
    // Those that come with a line that's drawn are part of drawing it.
    if (list.length > dims.length && !(word === 'added' ? e.added : e.gone).length) out.push(`${many(list.length - dims.length, 'constraint')} ${word}`);
  }
  const guides = e.both.filter(([x, y]) => !!x.construction !== !!y.construction);
  if (guides.length) out.push(`${countsOf(guides.map(([, y]) => y))} made ${guides[0][1].construction ? 'construction' : 'solid'}`);
  for (const [now, word] of [[true, 'closed'], [false, 'opened']] as const) {
    const turned = e.both.filter(([x, y]) => x.type === 'spline' && y.type === 'spline' && !!x.closed !== now && !!y.closed === now);
    if (turned.length) out.push(`${countsOf(turned.map(([, y]) => y))} ${word}`);
  }
  // Curves go along with dimensions and variables, so only what was dragged by itself is worth telling.
  if (!out.length && !followed && e.both.some(([x, y]) => !same(shape(x), shape(y)))) out.push('curves moved');
  return out;
}

/** What was set in a feature, by the labels of its dialog. */
function settings(a: any, b: any, name: (id: unknown) => string): string[] {
  const x = read(a), y = read(b), out: string[] = [];
  if (!x || !y || x.id !== y.id) return [];
  const done = new Set<string>();
  for (const f of y.fields) {
    if (f.flip && !done.has(f.flip.key) && !!x.values[f.flip.key] !== !!y.values[f.flip.key]) { done.add(f.flip.key); if (sees(f, y.values)) out.push(/flip/i.test(f.flip.label) ? 'flipped' : `${lower(f.flip.label)} turned ${y.values[f.flip.key] ? 'on' : 'off'}`); }
    if (done.has(f.key) || !sees(f, y.values)) continue;
    const [was, is] = [x.values[f.key], y.values[f.key]], label = lower(f.label);
    if (LIVE.has(f.kind)) {
      if (same(pick(a, RAW[f.kind]), pick(b, RAW[f.kind]))) continue;
      done.add(f.key);
      if (f.kind === 'regions' && a.sketch !== b.sketch && b.sketch !== undefined) { out.push(`${a.sketch === undefined ? '' : `${name(a.sketch)} → `}${name(b.sketch)}`); continue; }
      const key = f.kind === 'points' && !Array.isArray(b.points) ? null : f.kind === 'places' ? 'points' : f.kind, [n, m] = key ? [a[key]?.length, b[key]?.length] : [];
      const [stood, goes] = [a, b].map((f) => (key === 'points' && Array.isArray(f.points) && f.plane !== undefined ? f.points.filter((p: unknown) => !Array.isArray(p)).length : 0));
      out.push(n && m && n !== m ? `${label} ${n} → ${m}` : goes > stood ? `${label} go along with what’s round` : goes < stood ? `${label} at fixed places` : `other ${label}`);
      continue;
    }
    if (same(was, is)) continue;
    done.add(f.key);
    if (f.kind === 'expr') out.push(was === undefined || was === '' ? `${label} ${sized(is, f.unit)}` : is === '' ? `${label} left to the model` : `${label} ${fromTo(was, is, f.unit)}`);
    else if (f.kind === 'check' || f.kind === 'group') out.push(`${label} turned ${is ? 'on' : 'off'}`);
    else if (f.kind === 'segment' || f.kind === 'tabs' || f.kind === 'select') out.push(`${label} ${optionOf(f, was)} → ${optionOf(f, is)}`);
    else if (f.kind === 'sketch') out.push(`${label} ${name(was)} → ${name(is)}`);
    else if (PICK_KINDS.has(f.kind) || f.kind === 'sketches' || f.kind === 'steps') out.push(Array.isArray(was) && Array.isArray(is) && was.length !== is.length ? `${label} ${was.length} → ${is.length}` : `other ${label}`);
  }
  return out;
}

const hidden = (f: any) => String(f.name ?? '').startsWith('~');
function featureChanges(a: any, b: any, followed: Set<string>): Change[] {
  const out: Change[] = [], [then, now]: any[][] = [a, b].map((d) => (d.features ?? []).filter((f: any) => !hidden(f)));
  const { added, gone, both } = partsOf<any>(then, now), word = (f: any) => f.name || `Feature ${f.id}`;
  const name = (id: unknown) => { const f = [...now, ...then].find((x) => x.id === Number(id)); return f ? word(f) : 'none'; };
  const other = both.filter(([x, y]) => !alike(x, y)).map(([x]) => x);
  const names = (f: any) => followed.size > 0 && [...followed].some((n) => new RegExp(`(^|[^\\p{L}\\p{N}_])${n}($|[^\\p{L}\\p{N}_])`, 'u').test(JSON.stringify(f)));
  /** Features that are different, or made from one that is: a sketch drawn from their edges or on their faces went along with them. */
  const moved = new Set<number>();
  const follows = (f: any) => { const t = JSON.stringify(f), ids = [...t.matchAll(/\bf(\d+)[:.]/g), ...t.matchAll(/"(?:sketch|on_plane|path|plane)":(\d+)/g)].map((m) => Number(m[1])); return [...ids, ...(Array.isArray(f.of) ? f.of : [])].some((id) => id !== f.id && moved.has(id)); };
  for (const f of now) { const pair = both.find(([, y]) => y === f); if (names(f) || follows(f) || (pair && !same(...pair))) moved.add(f.id); }
  const uses = (f: any) => names(f) || follows(f);
  for (const f of now) {
    const pair = both.find(([, y]) => y === f), on = { feature: f.id as number };
    if (added.includes(f) || (pair && !alike(...pair))) {
      const size = sizeOf(f);
      out.push({ text: `${word(f)} added${size ? `, ${size}` : ''}`, how: 'added', on });
      continue;
    }
    if (!pair) continue;
    const [was] = pair, d = Object.keys(differences(was, f));
    if (was.name !== f.name) out.push({ text: `${word(was)} renamed ${word(f)}`, how: 'changed', on });
    if (!!was.suppressed !== !!f.suppressed) out.push({ text: `${word(f)} ${f.suppressed ? 'suppressed' : 'unsuppressed'}`, how: 'changed', on });
    const rest = d.filter((k) => !['name', 'suppressed'].includes(k));
    if (!rest.length) continue;
    const said = isSketch(f) ? sketchChanges(was, f, uses(f)) : settings(was, f, name);
    if (isSketch(f) && rest.some((k) => /^(plane|on_plane|face|on_face)\b/.test(k))) said.push('on another plane');
    // A sketch that was only solved again isn't something that was done.
    if (!said.length && (isSketch(f) || rest.every((k) => k.startsWith('sketch.entities')))) continue;
    out.push({ text: isSketch(f) ? `${word(f)} changed: ${said.join(', ')}` : said.length ? `${word(f)}: ${said.join(', ')}` : `${word(f)} changed`, how: 'changed', on });
  }
  for (const f of [...gone, ...other]) out.push({ text: `${word(f)} deleted`, how: 'gone' });
  // Those that have to be moved to get from one order to the other, and no more.
  const from = orderIn({ features: then }, { features: now }), to = orderIn({ features: now }, { features: then });
  if (from.join() !== to.join()) {
    const stays = new Set(longestRise(to.map((id) => from.indexOf(id))).map((i) => to[i]));
    const moved = to.filter((id) => !stays.has(id));
    if (moved.length > 3) out.push({ text: `${moved.length} features moved in the list`, how: 'changed' });
    else for (const id of moved) { const at = now.findIndex((f) => f.id === id), next = now[at + 1]; out.push({ text: `${name(id)} moved ${next ? `before ${word(next)}` : 'to the end'}`, how: 'changed', on: { feature: id } }); }
  }
  return out;
}
/** Where a list goes up the longest, leaving out as few as can be. */
function longestRise(list: number[]): number[] {
  const best = list.map((_, i) => [i]);
  for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) if (list[j] < list[i] && best[j].length + 1 > best[i].length) best[i] = [...best[j], i];
  return best.reduce((a, b) => (b.length > a.length ? b : a), []);
}

// ----- Variables -----

type Var = { name: string; value: number | string };
function variableChanges(a: Var[], b: Var[], word: string): { changes: Change[]; names: Set<string> } {
  const changes: Change[] = [], names = new Set<string>(), was = new Map(a.map((v) => [v.name, v])), is = new Map(b.map((v) => [v.name, v]));
  const gone = a.filter((v) => !is.has(v.name)), added = b.filter((v) => !was.has(v.name));
  for (const v of b) {
    const old = was.get(v.name);
    if (old && !same(old.value, v.value)) { names.add(v.name); changes.push({ text: `${word} ${v.name} ${fromTo(old.value, v.value)}`, how: 'changed' }); }
  }
  for (const v of added) {
    // In the same place with the same value it's the one that was there, under another name.
    const old = gone.find((g) => a.indexOf(g) === b.indexOf(v) && same(g.value, v.value));
    if (old) { gone.splice(gone.indexOf(old), 1); changes.push({ text: `${word} ${old.name} renamed ${v.name}`, how: 'changed' }); }
    else changes.push({ text: `${word} ${v.name} added, ${shown(v.value)}`, how: 'added' });
  }
  for (const v of gone) changes.push({ text: `${word} ${v.name} deleted`, how: 'gone' });
  return { changes, names };
}

// ----- Lists of things with names -----

/** What some of their numbers are called. */
const NUMBERS: Record<string, [string, string?]> = { count: ['count'], spacing: ['spacing', 'mm'], degrees: ['angle', '°'], ratio: ['ratio'], radius: ['radius', 'mm'], perTurn: ['travel per turn', 'mm'], most: ['at most'], least: ['at least'] };
function namedChanges(a: any[] = [], b: any[] = [], word: (x: any) => string, on: (x: any) => On | undefined = () => undefined): Change[] {
  const { added, gone, both } = partsOf<any>(a, b), out: Change[] = [];
  // Many of a kind at once are told together.
  const told = (list: any[], what: 'added' | 'deleted') => {
    if (list.length > 6) out.push({ text: `${listing(list.map(word), 3)} ${what}`, how: what === 'added' ? 'added' : 'gone' });
    else for (const x of list) out.push({ text: `${word(x)} ${what}`, how: what === 'added' ? 'added' : 'gone', on: what === 'added' ? on(x) : undefined });
  };
  told(added, 'added');
  for (const [x, y] of both) {
    const { name: _, ...rest } = differences(x, y) as Record<string, any>, said: string[] = [];
    if ((x.name ?? '') !== (y.name ?? '')) out.push({ text: `${word(x)} renamed ${word(y)}`, how: 'changed', on: on(y) });
    if ('suppressed' in rest) out.push({ text: `${word(y)} ${y.suppressed ? 'suppressed' : 'unsuppressed'}`, how: 'changed', on: on(y) });
    if ('fixed' in rest) said.push(y.fixed ? 'fixed in place' : 'free to move');
    if ('hidden' in rest) said.push(y.hidden ? 'hidden' : 'shown');
    if ('type' in rest) said.push(`${String(x.type).replace(/_/g, ' ')} → ${String(y.type).replace(/_/g, ' ')}`);
    if ('flip' in rest || 'quarter' in rest || 'reverse' in rest) said.push('flipped');
    else if ('back' in rest) said.push('offset the other way');
    for (const [k, [label, unit]] of Object.entries(NUMBERS)) if (k in rest) said.push(x[k] === undefined ? `${label} ${sized(y[k], unit)}` : y[k] === undefined ? `no longer ${label}` : `${label} ${fromTo(x[k], y[k], unit)}`);
    if ('teeth' in rest || Object.keys(rest).some((k) => k.startsWith('teeth'))) said.push(`teeth ${y.teeth?.join(' and ') ?? 'no longer given'}`);
    for (const [k, label] of Object.entries({ offset: 'offset', limits: 'limits' })) if (Object.keys(rest).some((r) => r === k || r.startsWith(`${k}.`))) said.push(...withParts(label, x[k], y[k]));
    if (['ca', 'cb', 'a', 'b'].some((k) => Object.keys(rest).some((r) => r === k || r.startsWith(`${k}.`))) && y.ca) said.push('on another place');
    if (said.length) out.push({ text: `${word(y)}: ${said.join(', ')}`, how: 'changed', on: on(y) });
    else if (Object.keys(rest).some((k) => k !== 'suppressed')) out.push({ text: `${word(y)} changed`, how: 'changed', on: on(y) });
  }
  told(gone, 'deleted');
  return out;
}
/** A mate's offset along X, Y and Z, or its limits: only what's different of them. */
function withParts(label: string, a: any, b: any): string[] {
  if (!b) return [`no ${label}`];
  if (!a) return [`${label} added`];
  const words = Object.keys({ ...a, ...b }).filter((k) => !same(a[k], b[k])).map((k) => {
    const say = (v: unknown) => (Array.isArray(v) ? v.map((x) => (x === null || x === undefined ? 'none' : shown(x))).join(' to ') : v === undefined ? 'none' : typeof v === 'object' ? 'other' : shown(v));
    return `${k.length === 1 ? k.toUpperCase() : k} ${say(a[k])} → ${say(b[k])}`;
  });
  return [words.length ? `${label} ${words.join(', ')}` : `${label} changed`];
}

// ----- One tab -----

function looksChanges(a: Record<string, any>, b: Record<string, any>): Change[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((id): Change[] => {
    const x = a[id] ?? {}, y = b[id] ?? {}, name = y.name ?? x.name ?? 'A part', out: string[] = [];
    if (same(x, y)) return [];
    if (x.name !== y.name) out.push(y.name ? (x.name ? `renamed ${y.name}` : `named ${y.name}`) : 'back to its own name');
    if (x.color !== y.color) out.push(y.color ? 'another color' : 'back to its own color');
    if (x.material !== y.material) out.push(`material ${x.material ?? 'none'} → ${y.material ?? 'none'}`);
    if (!same(x.mass, y.mass)) out.push(y.mass ? 'mass given' : 'mass no longer given');
    if (!out.length) return [];
    return [{ text: `${x.name !== y.name ? x.name ?? 'A part' : name}${/^(re)?named/.test(out[0]) ? ' ' : ': '}${out.join(', ')}`, how: 'changed' }];
  });
}
const remarkWord = (r: any) => `Note “${r.text.length > 40 ? `${r.text.slice(0, 40)}…` : r.text}”`;
const checkWord = (c: any) => `Check ${c.name || c.kind}`;

/** What's written about variables that are in both, as one that's new or gone is told by itself. */
function noteChanges(a: Notes, b: Notes, both: (name: string) => boolean): Change[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((n) => a[n] !== b[n] && both(n)).map((n) => ({ text: b[n] ? `Note on ${n}: ${b[n]}` : `Note on ${n} removed`, how: b[n] ? 'changed' as const : 'gone' as const }));
}
/** Pictures behind the sketches that are in both, or came with one. */
function pictureChanges(a: any, b: any): Change[] {
  const of = (d: any, id: number) => readLinks(d.app?.sketch_links?.[id]).pictures;
  return (b.features ?? []).flatMap((f: any): Change[] => {
    const [was, is] = [of(a, f.id), of(b, f.id)], say = (what: string, how: Change['how']): Change => ({ text: `${f.name || 'Sketch'}: ${what}`, how, on: { feature: f.id } });
    if (!was.length && !is.length) return [];
    const { added, gone, both } = partsOf<any>(was, is);
    return [...added.map((p) => say(`picture ${p.name} added`, 'added')), ...gone.map((p) => say(`picture ${p.name} removed`, 'gone')), ...both.filter(([x, y]) => !same(x, y)).map(([x, y]) => say(`picture ${y.name} ${!!x.hidden !== !!y.hidden ? (y.hidden ? 'hidden' : 'shown') : 'changed'}`, 'changed'))];
  });
}
function studioChanges(a: any, b: any, shared: Set<string>): Change[] {
  const vars = variableChanges(ownVariables(a), ownVariables(b), 'Variable'), at = [a, b].map((d) => d.app ?? {});
  return [
    ...featureChanges(a, b, new Set([...vars.names, ...shared])), ...vars.changes,
    ...(sameItems(readItems(at[0].variable_folders), readItems(at[1].variable_folders)) ? [] : [{ text: 'Variables arranged in folders', how: 'changed' as const }]),
    ...noteChanges(notesFrom(at[0].variable_notes), notesFrom(at[1].variable_notes), (n) => [a, b].every((d) => ownVariables(d).some((v) => v.name === n))),
    ...looksChanges(at[0].parts ?? {}, at[1].parts ?? {}),
    ...pictureChanges(a, b),
    ...namedChanges(checksIn(a), checksIn(b), checkWord),
    ...namedChanges(remarksIn(a), remarksIn(b), remarkWord),
    ...namedChanges(...(at.map((x) => (Array.isArray(x.configurations) ? x.configurations.map((c: any) => ({ ...c, id: c.name })) : [])) as [any[], any[]]), (c) => `Configuration ${c.name}`),
  ];
}

function assemblyChanges(a: AssemblyData, b: AssemblyData, e: Entries, tabs: Tab[]): Change[] {
  const looks = new Map<string, any>();
  const partName = (i: InstanceData) => {
    const known = knownStudio(i.tab)?.parts?.find((p) => p.body === i.body)?.label;
    if (known) return known;
    if (!looks.has(i.tab)) { let l = {}; try { l = JSON.parse(e[`schmishape.document.${i.tab}`] ?? '{}').app?.parts ?? {}; } catch { /* Then it goes by its tab. */ } looks.set(i.tab, l); }
    return looks.get(i.tab)[i.body]?.name ?? tabs.find((t) => t.id === i.tab)?.name ?? 'Part';
  };
  const word = (i: InstanceData) => i.name ?? `${partName(i)} <${i.number}>`, own = (d: AssemblyData) => d.instances.filter((i) => !i.id.includes('/'));
  const plainName = (kind: string) => (x: any) => x.name || kind;
  const out = [
    ...namedChanges(own(a), own(b), word, (i) => ({ instance: i.id })),
    ...namedChanges(a.subs, b.subs, (s) => s.name ?? `${tabs.find((t) => t.id === s.tab)?.name ?? 'Subassembly'} <${s.number}>`),
    ...namedChanges(a.mates.filter((m) => !m.id.includes('/')), b.mates.filter((m) => !m.id.includes('/')), plainName('Mate'), (m) => ({ mate: m.id })),
  ];
  for (const [k, kind] of [['groups', 'Group'], ['relations', 'Relation'], ['patterns', 'Pattern'], ['replicates', 'Replicate'], ['explodes', 'Exploded view'], ['positions', 'Position']] as const) {
    const list = (d: AssemblyData) => ((d[k] ?? []) as any[]).filter((x) => !String(x.id).includes('/')).map((x) => (k === 'groups' ? { ...x, instances: Object.keys(x.poses) } : k === 'positions' && !x.joints ? { ...x, places: x.poses } : x));
    out.push(...namedChanges(list(a), list(b), (x) => (k === 'positions' ? `Position ${x.name}` : x.name || kind)));
  }
  out.push(...namedChanges(checksIn(a), checksIn(b), checkWord));
  if (!same(a.loads, b.loads)) out.push({ text: 'Loads changed', how: 'changed' });
  const moved = movedInstances(a, b);
  if (moved.length > 3) out.push({ text: `${moved.length} parts moved`, how: 'changed' });
  else for (const { was, is, turned } of moved) {
    const far = Math.hypot(...is.pose.p.map((v, i) => v - was.pose.p[i]));
    out.push({ text: `${word(is)} ${far > 1e-3 ? `moved ${shown(far.toFixed(far < 10 ? 2 : 1))} mm` : ''}${turned ? `${far > 1e-3 ? ' and ' : ''}turned` : ''}`, how: 'changed', on: { instance: is.id } });
  }
  return out;
}

const SHEET: Record<string, string> = { sheet: 'sheet', scale: 'scale', projection: 'projection', language: 'language', auto_dimensions: 'automatic dimensions', parts_list: 'parts list' };
function drawingChanges(a: DrawingData, b: DrawingData, tabs: Tab[]): Change[] {
  const out: Change[] = [], say = (text: string, how: Change['how'] = 'changed') => out.push({ text, how }), [x, y] = [a.drawing, b.drawing];
  if (a.source.tab !== b.source.tab || a.source.body !== b.source.body) say(`Now of ${tabs.find((t) => t.id === b.source.tab)?.name ?? 'something else'}`);
  const word = (v: unknown) => (v === null || v === undefined ? 'fitted' : String(v).replace(/_/g, ' '));
  const scale = (v: unknown) => (typeof v === 'number' ? (v >= 1 ? `${shown(v)}:1` : `1:${shown(1 / v)}`) : 'fitted');
  for (const [k, label] of Object.entries(SHEET)) {
    const [p, q] = [(x as any)[k], (y as any)[k]];
    if (same(p, q)) continue;
    const Label = label[0].toUpperCase() + label.slice(1);
    if (k === 'scale') say(`Scale ${scale(p)} → ${scale(q)}`);
    else if (k === 'auto_dimensions') say(`${Label} turned ${q ? 'on' : 'off'}`);
    else if (k === 'parts_list') say(q ? (p ? 'Parts list moved' : 'Parts list added') : 'Parts list taken away', q ? (p ? 'changed' : 'added') : 'gone');
    else say(`${Label} ${word(p)} → ${word(q)}`);
  }
  for (const k of new Set([...Object.keys(x.title ?? {}), ...Object.keys(y.title ?? {})])) if ((x.title as any)?.[k] !== (y.title as any)?.[k]) say(`Title block: ${k} ${(y.title as any)?.[k] ? `“${(y.title as any)[k]}”` : 'left empty'}`);
  const views = partsOf(x.views, y.views), view = (v: any) => (v.type === 'section' && v.letter ? `Section ${v.letter}-${v.letter}` : `${VIEW_NAMES[v.type as keyof typeof VIEW_NAMES] ?? 'Other'} view`);
  for (const v of views.added) say(`${view(v)} added`, 'added');
  for (const v of views.gone) say(`${view(v)} deleted`, 'gone');
  for (const [p, q] of views.both) { const d = Object.keys(differences(p, q)); if (d.length) say(`${view(q)} ${d.every((k) => k.startsWith('at')) ? 'moved' : 'changed'}`); }
  for (const [p, q, one] of [[x.dimensions, y.dimensions, 'dimension'], [x.balloons ?? [], y.balloons ?? [], 'balloon']] as const) {
    const l = partsOf<any>(p as any[], q as any[]), n = l.both.filter(([s, t]) => !same(s, t)).length;
    if (l.added.length) say(`${many(l.added.length, one)} added`, 'added');
    if (l.gone.length) say(`${many(l.gone.length, one)} deleted`, 'gone');
    if (n) say(`${many(n, one)} changed`);
  }
  return out;
}

export const KIND: Record<string, string> = { folder: 'Folder', 'part-studio': 'Part Studio', assembly: 'Assembly', drawing: 'Drawing' };
const json = (text: string | undefined) => { try { return JSON.parse(text ?? '{}') ?? {}; } catch { return {}; } };

/** What was done in one tab, or with `document`, in what's outside of them: `shared`, `notes`, `folders` and `tabs`. */
export function changesIn(kind: string, a: any, b: any, e: Entries): Change[] {
  const tabs = tabsIn(e);
  if (kind === 'part-studio') return studioChanges(a, b, new Set());
  if (kind === 'assembly') return assemblyChanges(parseAssembly(JSON.stringify(a)), parseAssembly(JSON.stringify(b)), e, tabs);
  if (kind === 'drawing') { const [x, y] = [a, b].map((d) => parseDrawing(JSON.stringify(d))); return x && y ? drawingChanges(x, y, tabs) : []; }
  const out = [...variableChanges(a.shared, b.shared, 'Shared variable').changes, ...noteChanges(notesFrom(a.notes), notesFrom(b.notes), () => true)];
  if (!same(a.folders, b.folders)) out.push({ text: 'Shared variables arranged in folders', how: 'changed' });
  for (const [x, y] of partsOf<Tab>(a.tabs, b.tabs).both) {
    if (x.name !== y.name) out.push({ text: `${x.name} renamed ${y.name}`, how: 'changed' });
    if ((x.parent ?? null) !== (y.parent ?? null)) out.push({ text: `${y.name} put ${y.parent ? `in ${b.tabs.find((t: Tab) => t.id === y.parent)?.name ?? 'a folder'}` : 'outside any folder'}`, how: 'changed' });
  }
  return out;
}

/** Lets what's on the screen go first. */
const pause = () => new Promise<void>((r) => { if ('requestIdleCallback' in window) requestIdleCallback(() => r(), { timeout: 300 }); else setTimeout(r, 0); });

/** What was done to get from one state to the other, tab by tab. */
export async function changesBetween(a: Entries, b: Entries): Promise<Group[]> {
  const out: Group[] = [], [was, is] = [tabsIn(a), tabsIn(b)], whole: Change[] = [];
  const title = (e: Entries) => e['schmishape.title'] || 'Untitled document';
  // From nothing, neither the name nor the tabs it has are something that was done.
  if (was.length && title(a) !== title(b)) whole.push({ text: `Document renamed ${title(b)}`, how: 'changed' });
  const shared = variableChanges(readShared(a[SHARED_KEY] ?? null), readShared(b[SHARED_KEY] ?? null), 'Shared variable');
  whole.push(...shared.changes);
  if (!sameItems(readFolders(a[FOLDERS_KEY] ?? null), readFolders(b[FOLDERS_KEY] ?? null))) whole.push({ text: 'Shared variables arranged in folders', how: 'changed' });
  whole.push(...noteChanges(readNotes(a[NOTES_KEY] ?? null), readNotes(b[NOTES_KEY] ?? null), (n) => [a, b].every((e) => readShared(e[SHARED_KEY] ?? null).some((v) => v.name === n))));
  const there = partsOf(was, is), order = (l: Tab[], o: Tab[]) => l.map((t) => t.id).filter((id) => o.some((t) => t.id === id)).join();
  for (const t of there.gone) whole.push({ text: `${KIND[t.kind]} ${t.name} deleted`, how: 'gone' });
  if (order(was, is) !== order(is, was)) whole.push({ text: 'Tabs in another order', how: 'changed' });
  // A standard part's own sketches and features aren't something anyone did: it's told by its name.
  const studio = (e: Entries, t: Tab) => (t.kind === 'part-studio' ? standardIn(e[`schmishape.document.${t.id}`] ?? null) : null);
  const standard = there.added.filter((t) => studio(b, t)), within = (f: Tab) => is.filter((t) => t.parent === f.id);
  if (standard.length) whole.push({ text: `${standard.length === 1 ? 'Standard part' : `${standard.length} standard parts`} added: ${standard.map((t) => shortName(studio(b, t)!)).join(', ')}`, how: 'added' });
  const told = new Set([...standard, ...there.added.filter((f) => f.kind === 'folder' && within(f).length && within(f).every((t) => standard.includes(t)))]);
  if (whole.length) out.push({ tab: null, name: 'Document', kind: 'document', changes: whole });
  for (const t of is) {
    if (told.has(t)) continue;
    const old = there.both.find(([, x]) => x === t)?.[0], changes: Change[] = [];
    const [from, to] = old ? [studio(a, old), studio(b, t)] : [null, null];
    if (from && to) {
      if (shortName(from) !== shortName(to)) out.push({ tab: t.id, name: t.name, kind: t.kind, changes: [{ text: `${shortName(from)} → ${shortName(to)}`, how: 'changed' }] });
      continue;
    }
    if (old && old.name !== t.name) changes.push({ text: `${old.name} renamed ${t.name}`, how: 'changed' });
    const key = `schmishape.${t.kind === 'part-studio' ? 'document' : t.kind}.${t.id}`;
    if (a[key] !== b[key] || !old || old.kind !== t.kind) {
      await pause();
      const then = old?.kind === t.kind ? a[key] : undefined;
      if ((!old && was.length) || (old && old.kind !== t.kind)) changes.push({ text: `${KIND[t.kind]} added`, how: 'added' });
      if (t.kind === 'part-studio') changes.push(...studioChanges(json(then), json(b[key]), shared.names));
      else if (t.kind === 'assembly') changes.push(...assemblyChanges(parseAssembly(then ?? null), parseAssembly(b[key] ?? null), b, is));
      else {
        const [x, y] = [parseDrawing(then ?? null), parseDrawing(b[key] ?? null)];
        if (x && y) changes.push(...drawingChanges(x, y, is));
      }
    }
    if (changes.length) out.push({ tab: t.id, name: t.name, kind: t.kind, changes });
  }
  return out;
}

export const countOf = (groups: Group[]) => groups.reduce((n, g) => n + g.changes.length, 0);
/** The first few of them, for one line. */
export function summaryOf(groups: Group[]): string {
  const all = groups.flatMap((g) => g.changes.map((c) => c.text));
  return all.length ? all.slice(0, 6).join(' · ') : 'Nothing changed';
}
