// What the fields of features hold, for writing them short and for finding mistakes in them. The names are the kernel's own,
// so its guide to them is the guide to the text too. A field or a feature that isn't here goes through as it is.
import { askText, direction, isAsk, isSelection, selectionText } from './query';
import { type Names } from './names';
import { isNumber } from './expression';
import { sum } from './scan';

/** Where a number is a feature's. */
export const FEATURE = new Set(['sketch', 'guide', 'guides', 'of', 'on_plane', 'sections', 'plane', 'planes', 'reference', 'neutral', 'face']);
/** Where “f2” is a part. */
export const BODY = new Set(['bodies', 'tools', 'tool', 'part', 'body']);
/** Where a direction can be written as +z. */
export const DIRECTION = new Set(['z', 'x', 'axis', 'direction', 'normal', 'pull']);
export const SELECTION = new Set(['edges', 'bend_edges', 'edge']);
export const FACES = new Set(['faces', 'open']);
/** Where a placement can be one of the three planes by name. */
const PLACE = new Set(['plane', 'at', 'from', 'to']);
/** Curves of the sketch that's named beside them. */
export const CURVE = new Set(['line', 'point', 'points', 'curves']);

/** The kernel's types under other names here: nearly every sketch is a constrained one. */
export const typeWord = (t: string) => (t === 'constrained_sketch' ? 'sketch' : t === 'sketch' ? 'shapes' : t);
export const typeOf = (w: string) => (w === 'sketch' ? 'constrained_sketch' : w === 'shapes' ? 'sketch' : w);
export const TYPES = ['sketch', 'shapes', 'plane', 'extrude', 'revolve', 'loft', 'sweep', 'helix', 'solid', 'pattern', 'mirror', 'fillet', 'chamfer', 'fillet_radii', 'full_round', 'import_step', 'import_step_parts', 'transform',
  'delete_bodies', 'boolean', 'delete_face', 'thicken', 'fill', 'copy_faces', 'sew', 'rib', 'hole', 'gear', 'split', 'trim', 'extend', 'mutual_trim', 'offset', 'shell', 'draft', 'sheet_metal', 'flange', 'hem', 'tab', 'bend', 'convert', 'join', 'rip'];

const MODES = ['add', 'remove', 'intersect', 'new_body', 'surface'];
const ENDS = ['blind', 'through_all', 'up_to_next'];
/** `true` for a length, an angle or a count, a list for one of some words, and `null` for what's only passed on. */
type Kinds = Record<string, true | string[] | null>;
export const FIELDS: Record<string, Kinds> = {
  extrude: { sketch: null, regions: null, faces: null, start: true, length: true, mode: MODES, end: ENDS, opposite: null, thin: null },
  revolve: { sketch: null, regions: null, degrees: true, mode: MODES, axis: null, thin: null },
  fillet: { edges: null, radius: true, propagate: null },
  chamfer: { edges: null, distance: true, propagate: null },
  shell: { thickness: true, open: null },
  pattern: { of: null, direction: null, count: true, spacing: true, center: null, axis: null, degrees: true, mode: ['new_body'] },
  mirror: { of: null, plane: null, point: null, normal: null, mode: ['new_body'] },
  boolean: { operation: ['union', 'subtract', 'intersect'], tools: null, keep_tools: null },
  hole: { sketch: null, points: null, plane: null, face: null, style: ['simple', 'counterbore', 'countersink', 'spot_face', 'counterdrill'], size: null, fit: ['close', 'normal', 'loose'], tapped: null, diameter: true,
    cbore_diameter: true, cbore_depth: true, csink_diameter: true, csink_angle: true, tip_angle: true, end: ENDS, depth: true, from_sketch: null, opposite: null, numbers: null, gone: null },
};
for (const k of Object.values(FIELDS)) k.bodies = null;

const DEFAULTS: Record<string, Record<string, unknown>> = {
  extrude: { start: 0, mode: 'add' }, revolve: { degrees: 360, mode: 'add' }, sweep: { mode: 'add' }, loft: { mode: 'add' }, helix: { mode: 'add', left_handed: false },
  pattern: { center: [0, 0, 0], degrees: 360 }, mirror: {}, fillet: { propagate: true }, chamfer: { propagate: true }, rib: { direction: 'parallel', flip: false, extend: true },
  hole: { style: 'simple', end: 'blind' }, boolean: { keep_tools: false }, transform: { copy: false }, solid: { mode: 'add', at: 'top' }, thicken: { mode: 'add' }, draft: { pull: [0, 0, 1], neutral: [0, 0, 0] },
};
/** Fields that go without saying, which the text leaves out. */
export const isDefault = (type: string, key: string, v: unknown) => {
  const d = DEFAULTS[type]?.[key];
  return d !== undefined && (JSON.stringify(d) === JSON.stringify(v) || (d === 'top' && planeName(v) === 'top'));
};

const NAMED = { top: [[0, 0, 1], [1, 0, 0]], front: [[0, -1, 0], [1, 0, 0]], right: [[1, 0, 0], [0, 1, 0]] };
const same = (a: unknown, b: unknown) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i] || (x === 0 && b[i] === 0));
/** A placement that is one of the three planes. The app writes them out in numbers. */
export function planeName(p: any): string | null {
  if (typeof p === 'string') return p in NAMED ? p : null;
  if (!p || typeof p !== 'object') return null;
  const keys = Object.keys(p);
  if (keys.length === 1 && typeof p.on_plane === 'string') return p.on_plane in NAMED ? p.on_plane : null;
  if (keys.some((k) => !['origin', 'z', 'x'].includes(k)) || (p.origin && !same(p.origin, [0, 0, 0]))) return null;
  const z = p.z ?? [0, 0, 1];
  return Object.entries(NAMED).find(([, [n, x]]) => same(z, n) && same(p.x ?? usualX(z), x))?.[0] ?? null;
}
/** The x a placement has if it doesn't say: along X, or along Y where X is its normal. */
export const usualX = (z: unknown[]) => (Array.isArray(z) && Math.abs(Number(z[0])) === 1 ? [0, 1, 0] : [1, 0, 0]);

/** A word or an expression, in quotes only where it would read as something else without. */
export function scalar(s: string): string {
  if (!s || s !== s.trim() || isNumber(s) || /^(true|false|null|[+-][xyz])$/.test(s) || /^\d+[\p{L}_]/u.test(s) || /["#\n{}[\]:]|\/\//.test(s) || (/\s/.test(s) && !/[-+*/^(]/.test(s))) return JSON.stringify(s);
  let depth = 0;
  for (const c of s) {
    if (c === '(') depth++;
    if (c === ')' && --depth < 0) return JSON.stringify(s);
    if (c === ',' && !depth) return JSON.stringify(s);
  }
  return depth ? JSON.stringify(s) : s;
}

/** From here on a text, such as an imported file, is folded. */
const LONG = 1000;
/** What stands for a folded text. */
export const isFolded = (v: any) => !!v && typeof v === 'object' && typeof v.characters === 'number' && typeof v.sum === 'string' && Object.keys(v).length === 2;

/** A field's value as text. `sketch` is the sketch whose curves a name beside it means. */
export function valueText(v: any, key: string, names: Names, sketch: number | null = null): string {
  if (typeof v === 'number') return FEATURE.has(key) && names.has(v) ? names.feature(v) : key === 'line' || key === 'curves' ? names.curve(sketch, v) : String(v);
  if (v === null || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') {
    if (names.fold && v.length > LONG) return valueText({ characters: v.length, sum: sum(v) }, key, names);
    if (SELECTION.has(key) && v === 'all') return 'all';
    if (/^f\d+:/.test(v) || (BODY.has(key) && /^f\d+(\.\d+)?$/.test(v))) return names.key(v);
    if ((key === 'points' || key === 'point') && sketch !== null) return pointText(v, sketch, names);
    return scalar(v);
  }
  if (Array.isArray(v)) return (DIRECTION.has(key) && direction(v)) || `[${v.map((x) => valueText(x, key, names, sketch)).join(', ')}]`;
  if (isAsk(v) && ('query' in v || FACES.has(key))) { const t = askText(v, names); if (t !== null) return t; }
  if (isSelection(v) && (SELECTION.has(key) || !('radius' in v || 'parallel' in v))) return selectionText(v, names);
  const plane = PLACE.has(key) ? planeName(v) : null;
  if (plane) return plane;
  // An end at something reads as what it does: up_to_face(Plate:start).
  if (key === 'end' && UP_TO[v.type] && Object.keys(v).length === 2 && UP_TO[v.type] in v) return `${v.type}(${valueText(v[UP_TO[v.type]], UP_TO[v.type], names, sketch)})`;
  const own = typeof v.sketch === 'number' ? v.sketch : sketch;
  return `{${Object.entries(v).map(([k, x]) => `${quotedKey(k)}: ${valueText(x, k, names, own)}`).join(', ')}}`;
}
export const UP_TO: Record<string, string> = { up_to_face: 'face', up_to_part: 'part', up_to_vertex: 'vertex' };
export const quotedKey = (k: string) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(k) ? k : JSON.stringify(k));

/** A point of a sketch: a curve's end or center, or a point by itself. */
export function pointText(ref: string, sketch: number | null, names: Names): string {
  const m = /^(\d+)(\..+)?$/.exec(ref);
  return m ? `${names.curve(sketch, m[1])}${m[2] ?? ''}` : ref;
}
