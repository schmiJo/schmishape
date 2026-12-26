import { TITLE_FIELDS, VIEW_NAMES, type DrawingDim } from './store';

/**
 * What a drawing's views and dimensions may hold. An AI's edit is checked here before any of it is kept, and an old file's
 * drawing each time it's shown, as what the kernel and the panels would do with a wrong value ranges up to a crash.
 */
const number = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const place = (x: unknown) => Array.isArray(x) && x.length === 3 && x.every(number);
const thing = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const whole = (x: unknown) => number(x) && Number.isInteger(x) && x > 0;
const said = (x: unknown) => (x === undefined ? 'missing' : (JSON.stringify(x) ?? String(x)).slice(0, 80));

const POINT = '[x, y, z], a corner {"faces": ["f1:end", ...], "near": [x, y, z]}, a sketch\'s point {"sketch": 2, "point": "1"}, a face {"face": "f3:side.1"}, or an edge {"edge": its select from edges_list}';
/** Fields that only take a point, as a chamfer's do, and an angle's where it has a corner. */
const onlyPoints = (d: Record<string, unknown>, key: string) => d.type === 'chamfer' || (d.type === 'angle' && (d.vertex !== undefined || key !== 'a' && key !== 'b' || d[`${key}2`] !== undefined));
const instance = (x: unknown): boolean => (Array.isArray(x) ? x.length > 0 && x.every((y) => !Array.isArray(y) && instance(y)) : whole(x) || (typeof x === 'string' && !!x));
/** What's wrong with a point, or nothing. */
function wrongSpot(s: unknown): string | null {
  if (Array.isArray(s)) return place(s) ? null : 'a place is three numbers, [x, y, z]';
  if (!thing(s)) return `a point is ${POINT}`;
  if (s.instance !== undefined && !instance(s.instance)) return 'an "instance" is the id of one of the assembly\'s, or a list of them';
  const keys = Object.keys(s).filter((k) => k !== 'instance');
  if ('face' in s) return typeof s.face === 'string' && s.face && keys.length === 1 ? null : 'a face is {"face": its key in quotes, like "f3:side.1"}';
  if ('edge' in s) return thing(s.edge) && keys.length === 1 ? null : 'an edge is {"edge": its select from edges_list}';
  if ('faces' in s) {
    if (!Array.isArray(s.faces) || !s.faces.length || !s.faces.every((f) => typeof f === 'string' && f)) return 'a corner\'s "faces" is a list of face names';
    if (s.near !== undefined && !place(s.near)) return 'a corner\'s "near" is three numbers, [x, y, z]';
    return keys.every((k) => k === 'faces' || k === 'near') ? null : 'a corner has only "faces" and "near"';
  }
  if ('sketch' in s) {
    if (!whole(s.sketch) || typeof s.point !== 'string' || !s.point) return 'a sketch\'s point is {"sketch": its number, "point": its name in quotes, like "1" or "7.start"}';
    return keys.every((k) => k === 'sketch' || k === 'point') ? null : 'a sketch\'s point has only "sketch" and "point"';
  }
  return `a point is ${POINT}`;
}

const others = (x: Record<string, unknown>, known: string[], what: string) => {
  const k = Object.keys(x).find((y) => !known.includes(y));
  return k === undefined ? null : `.${k} isn't something ${what} has. It has ${known.join(', ')}`;
};

const VIEW_KEYS: Record<string, string[]> = { section: ['point', 'normal', 'letter', 'whole'], detail: ['of', 'center', 'radius', 'letter'], auxiliary: ['of', 'normal', 'letter'] };
/** What's wrong with a view, starting with the field it's in, or nothing. */
export function wrongView(v: unknown, views: unknown[]): string | null {
  if (!thing(v)) return ' has to be a view, like {"type": "front"}';
  const type = v.type as string;
  if (typeof type !== 'string' || !Object.hasOwn(VIEW_NAMES, type)) return `.type is ${said(type)}, and a view is ${Object.keys(VIEW_NAMES).join(', ')}`;
  const own = VIEW_KEYS[type] ?? [];
  const extra = others(v, ['id', 'type', ...own, 'at', 'scale', 'hidden', 'breaks', 'made'], `a ${type} view`);
  if (extra) return extra;
  if (!whole(v.id)) return `.id is ${said(v.id)}, and has to be a whole number, or left out for a new view`;
  if (views.some((x) => x !== v && thing(x) && x.id === v.id)) return `.id is ${v.id}, which another view has`;
  if (own.includes('normal') && !place(v.normal)) return `.normal is ${said(v.normal)}, and has to be three numbers, [x, y, z]`;
  for (const k of ['point', 'center']) {
    if (!own.includes(k) || (k === 'point' && v[k] === undefined)) continue;
    const why = wrongSpot(v[k]);
    if (why) return `.${k} is ${said(v[k])}, and ${why}`;
  }
  if (own.includes('normal') && Math.hypot(...(v.normal as number[])) < 1e-9) return '.normal is [0, 0, 0], which is no direction';
  if (own.includes('radius') && !(number(v.radius) && v.radius > 0)) return `.radius is ${said(v.radius)}, and has to be a number above 0`;
  if (own.includes('of') && !views.some((x) => x !== v && thing(x) && x.id === v.of)) return `.of is ${said(v.of)}, and has to be the id of another view`;
  if (v.letter !== undefined && typeof v.letter !== 'string') return `.letter is ${said(v.letter)}, and has to be text, like "A"`;
  if (v.at !== undefined && v.at !== null && !(Array.isArray(v.at) && v.at.length === 2 && v.at.every(number))) return `.at is ${said(v.at)}, and has to be [x, y], in millimetres from the sheet's bottom left`;
  if (v.scale !== undefined && v.scale !== null && !(number(v.scale) && v.scale > 0)) return `.scale is ${said(v.scale)}, and has to be a number above 0 that the sheet's scale is multiplied by: 2 for twice as large as the sheet's`;
  if (v.hidden !== undefined && v.hidden !== null && typeof v.hidden !== 'boolean') return `.hidden is ${said(v.hidden)}, and has to be true or false`;
  if (v.whole !== undefined && !(Array.isArray(v.whole) && v.whole.every((x) => typeof x === 'string'))) return `.whole is ${said(v.whole)}, and has to be a list of the instances it doesn't cut, like ["screws", "i3"], where "screws" is all standard screws, nuts and washers`;
  if (v.breaks !== undefined) {
    if (!Array.isArray(v.breaks)) return `.breaks is ${said(v.breaks)}, and has to be a list`;
    const i = v.breaks.findIndex((b) => !thing(b) || (b.along !== 'horizontal' && b.along !== 'vertical') || wrongSpot(b.from) !== null || wrongSpot(b.to) !== null);
    if (i >= 0) return `.breaks[${i}] is ${said(v.breaks[i])}, and has to be {"along": "horizontal" or "vertical", "from": [x, y, z], "to": [x, y, z]}, whose ends can be corners or other points of the model too`;
  }
  return null;
}

const namesOne = (s: unknown) => thing(s) && ('face' in s || 'edge' in s);
/** The points each kind of dimension takes, and which of them it can do without. */
const SPOTS: Record<DrawingDim['type'], { need: string[]; may?: string[] }> = {
  distance: { need: ['a', 'b'] },
  diameter: { need: ['near'] },
  radius: { need: ['near'] },
  angle: { need: ['a', 'b'], may: ['vertex', 'a2', 'b2'] },
  chamfer: { need: ['a', 'b'], may: ['edge'] },
  ordinate: { need: ['origin'] },
};

/** What's wrong with a dimension, starting with the field it's in, or nothing. */
export function wrongDimension(d: unknown, views: unknown[]): string | null {
  if (!thing(d)) return ' has to be a dimension, like {"view": 1, "type": "distance", "a": [x, y, z], "b": [x, y, z]}';
  const type = d.type as DrawingDim['type'];
  if (typeof type !== 'string' || !Object.hasOwn(SPOTS, type)) return `.type is ${said(type)}, and a dimension is ${Object.keys(SPOTS).join(', ')}`;
  const { need, may = [] } = SPOTS[type];
  const alongs = type === 'distance' ? ['horizontal', 'vertical', 'aligned'] : type === 'ordinate' ? ['horizontal', 'vertical'] : [];
  const extra = others(d, ['id', 'view', 'type', ...need, ...may, ...(type === 'ordinate' ? ['points'] : []), ...(alongs.length ? ['along'] : []), 'offset', 'text', 'made'], `a ${type}`);
  if (extra) return extra;
  if (!whole(d.id)) return `.id is ${said(d.id)}, and has to be a whole number, or left out for a new dimension`;
  if (!views.some((v) => thing(v) && v.id === d.view)) return `.view is ${said(d.view)}, and has to be the id of one of the views, ${views.filter(thing).map((v) => v.id).join(', ')}`;
  for (const k of [...need, ...may]) {
    if (d[k] === undefined && may.includes(k)) continue;
    const why = wrongSpot(d[k]);
    if (why) return `.${k} is ${said(d[k])}, and ${why}`;
    if (d[k] !== undefined && namesOne(d[k]) && onlyPoints(d, k)) return `.${k} is ${said(d[k])}, and has to be a point there, not a face or an edge`;
  }
  if (type === 'angle' && d.vertex === undefined && ['a', 'b'].some((k) => d[`${k}2`] === undefined && !namesOne(d[k]))) return '.vertex is missing. An angle has "vertex", "a" and "b", or its two lines as "a", "a2" and "b", "b2", or each as a face or an edge';
  if (type === 'ordinate') {
    if (!Array.isArray(d.points) || !d.points.length) return `.points is ${said(d.points)}, and has to be a list of points`;
    for (const [i, p] of d.points.entries()) { const why = wrongSpot(p); if (why) return `.points[${i}] is ${said(p)}, and ${why}`; }
  }
  if (d.along !== undefined && !alongs.includes(d.along as string)) return `.along is ${said(d.along)}, and has to be ${alongs.join(' or ')}`;
  if (d.offset !== undefined && !number(d.offset)) return `.offset is ${said(d.offset)}, and has to be a number, in millimetres on the sheet`;
  if (d.text !== undefined && typeof d.text !== 'string') return `.text is ${said(d.text)}, and has to be text`;
  return null;
}

const spot = (x: unknown) => Array.isArray(x) && x.length === 2 && x.every(number);
/** What's wrong with a balloon, starting with the field it's in, or nothing. */
export function wrongBalloon(b: unknown, views: unknown[]): string | null {
  if (!thing(b)) return ' has to be a balloon, like {"view": 1, "instance": "i3"}';
  const extra = others(b, ['id', 'view', 'instance', 'at'], 'a balloon');
  if (extra) return extra;
  if (!whole(b.id)) return `.id is ${said(b.id)}, and has to be a whole number, or left out for a new balloon`;
  if (!views.some((v) => thing(v) && v.id === b.view)) return `.view is ${said(b.view)}, and has to be the id of one of the views, ${views.filter(thing).map((v) => v.id).join(', ')}`;
  if (typeof b.instance !== 'string' || !b.instance) return `.instance is ${said(b.instance)}, and has to be the id of one of the assembly's, like "i3"`;
  return b.at === undefined || spot(b.at) ? null : `.at is ${said(b.at)}, and has to be [x, y], in millimetres on the sheet from the middle of its view`;
}
/** What's wrong with where the parts list is, or nothing. */
export function wrongList(x: unknown): string | null {
  if (!thing(x)) return ` is ${said(x)}, and has to be true, false, or {"at": [x, y]}`;
  return others(x, ['at'], 'a parts list') ?? (x.at === undefined || spot(x.at) ? null : `.at is ${said(x.at)}, and has to be [x, y], its top left corner in millimetres from the sheet's bottom left`);
}

/** What's wrong with the rest of an edit: its sheet and title block. */
export function wrongSheet(a: Record<string, unknown>): string | null {
  if (a.sheet !== undefined && typeof a.sheet !== 'string') return `sheet is ${said(a.sheet)}, and has to be a size, like "A3"`;
  if (a.projection !== undefined && a.projection !== 'first_angle' && a.projection !== 'third_angle') return `projection is ${said(a.projection)}, and has to be first_angle or third_angle`;
  if (a.language !== undefined && a.language !== 'en' && a.language !== 'de') return `language is ${said(a.language)}, and has to be en or de`;
  if (a.scale !== undefined && a.scale !== null && !(number(a.scale) && a.scale > 0)) return `scale is ${said(a.scale)}, and has to be a number above 0, 0.5 for 1:2, or null to fit`;
  if (a.auto_dimensions !== undefined && typeof a.auto_dimensions !== 'boolean') return `auto_dimensions is ${said(a.auto_dimensions)}, and has to be true or false`;
  for (const k of ['views', 'dimensions'] as const) if (a[k] !== undefined && !Array.isArray(a[k])) return `${k} is ${said(a[k])}, and has to be the whole list`;
  if (a.title === undefined) return null;
  if (!thing(a.title)) return `title is ${said(a.title)}, and has to be the fields that change, like {"material": "S235"}`;
  for (const [k, v] of Object.entries(a.title)) {
    if (!(TITLE_FIELDS as readonly string[]).includes(k)) return `title.${k} isn't in the title block. It has ${TITLE_FIELDS.join(', ')}`;
    if (typeof v !== 'string') return `title.${k} is ${said(v)}, and has to be text`;
  }
  return null;
}
