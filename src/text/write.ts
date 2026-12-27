// A Part Studio's document as text. Always written the same way, so that the same model gives the same text, with the
// comments and empty lines kept in the document's own `app.text`.
import { FIELDS, isDefault, planeName, typeWord, usualX, valueText, quotedKey } from './fields';
import { Names, quoted, type CurveNames } from './names';
import { queryText, readQuery } from './query';
import { sketchLines, sorted } from './sketch';

export const WIDE = 110;
/** The lines before a statement, what's behind it, and what's behind its opening brace if it goes on below. */
export interface Note { before?: string[]; after?: string; open?: string }
/** What the text has that the kernel's document has no place for. It's kept under `app.text`. */
export interface Kept {
  /** Names of curves, by sketch and curve. */
  curves?: CurveNames;
  /** Queries by feature and field, each with what it came to last. */
  queries?: Record<string, Record<string, { q: string; got: unknown }>>;
  notes?: Record<string, Note>;
}
/** What there is around a Part Studio that its text goes by. */
export interface Around {
  /** The variables of the whole document, as they are now, with what's written about them. */
  shared?: { name: string; value: number; note?: string }[];
  /** Whether what only a lookup of the app's own can find may be asked for. It may, if nothing's said. */
  queries?: boolean;
  /** Writes long texts, such as an imported file, as their length and a sum. They can only be read back with the document. */
  fold?: boolean;
}
export const keptIn = (doc: any): Kept => doc.app?.text ?? {};
/** The lines before a statement if nobody said otherwise: an empty one, but between variables, or between parts. */
export const usual = (kind: string, last: string) => (!last || (kind === last && kind !== 'feature') ? [] : ['']);

export const at = (v: any, path: string) => path.split('.').reduce((x, k) => x?.[k], v);

/** A feature's fields as text, without those that go without saying. */
export function fieldTexts(f: any, names: Names, kept: Kept): [string, string][] {
  const queries = kept.queries?.[f.id] ?? {}, any = { has: () => true, keys: () => [] };
  const asked = (key: string, v: any): string => {
    const own = Object.entries(queries).filter(([path, x]) => path.split('.')[0] === key && JSON.stringify(at(f, path)) === JSON.stringify(x.got));
    const say = (x: { q: string }) => { const faces = x.q.startsWith('faces('); return faces ? `faces(${again(x.q.slice(6, x.q.lastIndexOf(')')), true)})${x.q.slice(x.q.lastIndexOf(')') + 1)}` : again(x.q, false); };
    const again = (q: string, faces: boolean) => queryText(readQuery(q, 0, new Names(names.known()), any, faces), names);
    if (own.length && own[0][0] === key) return say(own[0][1]);
    if (own.length) return `[${v.map((s: any, i: number) => { const q = queries[`${key}.${i}.edges`]; return q && own.some(([p]) => p === `${key}.${i}.edges`) ? `{edges: ${say(q)}${Object.keys(s).filter((k) => k !== 'edges').map((k) => `, ${k}: ${valueText(s[k], k, names)}`).join('')}}` : valueText(s, key, names); }).join(', ')}]`;
    return valueText(v, key, names, typeof f.sketch === 'number' ? f.sketch : null);
  };
  const order = FIELDS[f.type] ? Object.keys(FIELDS[f.type]) : [], place = (k: string) => (order.includes(k) ? order.indexOf(k) : 99);
  return Object.keys(f).filter((k) => f[k] !== undefined && !['id', 'name', 'type', 'suppressed', 'app'].includes(k) && !isDefault(f.type, k, f[k]))
    .sort((a, b) => place(a) - place(b)).map((k) => [k, asked(k, f[k])]);
}

/** Where a sketch lies, as in `top`, `Plate:end` or `Plate:end, z -y`. */
export function placeText(p: any, names: Names): string {
  const plane = planeName(p ?? 'top');
  if (plane) return plane;
  const keys = Object.keys(p);
  if (keys.length === 1 && keys[0] === 'on_plane') return valueText(p.on_plane, 'on_plane', names);
  if (typeof p.on_face === 'string' && keys.every((k) => ['origin', 'z', 'x', 'on_face'].includes(k))) {
    const z: number[] = p.z ?? [0, 0, 1], o: number[] = p.origin ?? [0, 0, 0], n = Math.hypot(...z), known = [...z, ...o].every((v) => typeof v === 'number');
    // The face says how far along its normal the sketch is, so only a place across it is worth writing.
    const along = known ? o.reduce((s, v, i) => s + (v * z[i]) / n, 0) : 0, across = known ? o.map((v, i) => v - (along * z[i]) / n) : o;
    const parts = [names.key(p.on_face), `z ${valueText(z, 'z', names)}`];
    if (p.x && JSON.stringify(p.x) !== JSON.stringify(usualX(z))) parts.push(`x ${valueText(p.x, 'x', names)}`);
    if (!known || across.some((v) => Math.abs(v) > 1e-9)) parts.push(`origin ${valueText(o, 'origin', names)}`);
    return parts.join(', ');
  }
  return valueText(p, 'place', names);
}

const behind = (...said: (string | undefined)[]) => said.map((s) => (s ? `  ${s}` : '')).join('');

const headText = (f: any, names: Names) => `${f.suppressed ? 'suppressed ' : ''}${typeWord(f.type)} ${quoted(f.name)} #${f.id}${f.type === 'constrained_sketch' ? ` on ${placeText(f.plane, names)}` : ''}`;

/** What a feature says, without its comments: two features that say the same are the same. */
export const saying = (f: any, names: Names, kept: Kept) => JSON.stringify(f.type === 'constrained_sketch'
  ? [headText(f, names), sketchLines(f.sketch, f.id, names, WIDE).map((l) => l.text).sort(), fieldTexts({ ...f, sketch: undefined, plane: undefined }, names, kept)]
  : [headText(f, names), fieldTexts(f, names, kept)]);

/** What's written about a variable, as the comment behind it. */
export const noteLine = (note: unknown) => (typeof note === 'string' && note.trim() ? `// ${note.trim().replace(/\s*\n\s*/g, ' ')}` : undefined);

/** A statement as it stands in the text, without what's above it, and the line it starts in. */
export interface Block { line: number; text: string }

export const writeText = (doc: any, around: Around = {}): string => writeBlocks(doc, around).text;

export function writeBlocks(doc: any, around: Around = {}): { text: string; blocks: Map<string, Block> } {
  const kept = keptIn(doc), notes = kept.notes ?? {}, out: string[] = [], features: any[] = doc.features ?? [], names = new Names(features, kept.curves), blocks = new Map<string, Block>();
  names.fold = !!around.fold;
  const variableNotes = doc.app?.variable_notes ?? {}, block = (key: string, from: number) => { blocks.set(key, { line: from + 1, text: out.slice(from).join('\n') }); };
  let last = '';
  const line = (key: string, text: string, indent = '', kind = '', after = notes[key]?.after) => {
    for (const b of notes[key]?.before ?? (kind ? usual(kind, last) : [])) out.push(b && indent + b);
    out.push(`${indent}${text}${behind(notes[key]?.open, after)}`);
    if (kind) { last = kind; block(key, out.length - 1); }
  };
  line('head', 'schmishape text 1', '', 'head');

  const shared: string[] = doc.app?.shared ?? [], parameters: any[] = doc.parameters ?? [];
  let row = '', first = '';
  const flush = () => { if (row) line(`v:${first}`, row, '', 'shared'); row = ''; };
  for (const p of parameters.filter((x) => shared.includes(x.name))) {
    const s = `${p.name} = ${p.value}`, note = noteLine(around.shared?.find((v) => v.name === p.name)?.note);
    // One that something's written about has a line for itself.
    if (note) { flush(); line(`v:${p.name}`, `shared ${s}`, '', 'shared', note); continue; }
    if (row && row.length + s.length + 2 > WIDE) flush();
    if (row) row += `, ${s}`; else { row = `shared ${s}`; first = p.name; }
  }
  flush();
  for (const p of parameters) if (!shared.includes(p.name)) line(`v:${p.name}`, `var ${p.name} = ${p.value}`, '', 'var', noteLine(variableNotes[p.name]));

  for (const f of features) {
    const key = `f${f.id}`, inner = Object.keys(notes).some((k) => k.startsWith(`${key}/`)), head = headText(f, names);
    const sketch = f.type === 'constrained_sketch';
    const fields = fieldTexts(sketch ? Object.fromEntries(Object.entries(f).filter(([k]) => k !== 'sketch' && k !== 'plane')) : f, names, kept);
    const body = [...fields.map(([k, v]) => ({ key: k, text: `${sketch ? 'with ' : ''}${quotedKey(k)}: ${v}` })), ...(sketch ? sketchLines(f.sketch, f.id, names, WIDE) : [])];
    const short = `${head} { ${body.map((b) => b.text).join(', ')} }`;
    if (!sketch && !inner && short.length <= WIDE) { line(key, body.length ? short : `${head} {}`, '', 'feature'); continue; }
    const { after, before, open } = notes[key] ?? {};
    for (const b of before ?? usual('feature', last)) out.push(b);
    last = 'feature';
    const from = out.length;
    out.push(`${head} {${behind(open)}`);
    for (const b of body) line(`${key}/${b.key}`, b.text, '  ');
    // What was said about a line that's gone now is still worth having, at the end of what it was in.
    const said = new Set(body.map((b) => `${key}/${b.key}`));
    for (const [k, n] of Object.entries(notes)) if (k.startsWith(`${key}/`) && k !== `${key}/end` && !said.has(k)) for (const c of [...(n.before ?? []), n.open, n.after]) if (c) out.push(`  ${c}`);
    for (const b of notes[`${key}/end`]?.before ?? []) out.push(b && `  ${b}`);
    out.push(`}${after ? `  ${after}` : ''}`);
    block(key, from);
  }
  for (const [body, look] of Object.entries<any>(doc.app?.parts ?? {})) {
    if (!names.has(Number(/^f(\d+)/.exec(body)?.[1]))) continue;
    line(`p:${body}`, `part ${names.key(body)} { ${Object.entries(look).map(([k, v]) => `${quotedKey(k)}: ${typeof v === 'string' ? quoted(v) : valueText(v, k, names)}`).join(', ')} }`, '', 'part');
  }
  for (const b of notes.end?.before ?? []) out.push(b);
  return { text: `${out.join('\n')}\n`, blocks };
}
export { sorted };
