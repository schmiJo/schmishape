import { createMemo, createRoot, createSignal } from 'solid-js';
import { desktop } from './desktop';

/**
 * Every shortcut that can be changed, what it is by default, and what the person made of it. The key handlers, tooltips,
 * menus, the search and both lists of shortcuts ask here, so what's shown is what works. A command's own default is in
 * src/commands.ts, which hands them over; the rest is below.
 *
 * Keys are written as they're shown: Ctrl, Alt, Shift and then the key, as in "Ctrl Shift Z". Ctrl is Cmd too.
 */
export type Place = 'part' | 'sketch' | 'assembly' | 'drawing';
export interface Shortcut {
  id: string;
  name: string;
  /** Where it works. The same key can mean something else in another place. */
  in: Place[];
  keys: string[];
}

const P: Place[] = ['part'], S: Place[] = ['sketch'], A: Place[] = ['assembly'], D: Place[] = ['drawing'];
const MODEL: Place[] = ['part', 'assembly'], VIEW: Place[] = ['part', 'sketch', 'assembly'], OUTSIDE: Place[] = ['part', 'assembly', 'drawing'];
const ALL: Place[] = ['part', 'sketch', 'assembly', 'drawing'];
/** The groups the lists have, in their order. */
export const PLACES: { name: string; in: Place[] }[] = [
  { name: 'Part Studio', in: P }, { name: 'Sketch', in: S }, { name: 'Assembly', in: A }, { name: 'Drawing', in: D },
  { name: 'Part Studio and assembly', in: MODEL }, { name: '3D view', in: VIEW }, { name: 'Outside a sketch', in: OUTSIDE }, { name: 'Everywhere', in: ALL },
];
const one = (id: string, name: string, at: Place[], ...keys: string[]): Shortcut => ({ id, name, in: at, keys });

/** Those that aren't commands. */
const OTHERS: Shortcut[] = [
  one('rename', 'Rename the feature or part selected', P, 'F2'),
  one('tool.line', 'Line', S, 'L'),
  one('tool.rect', 'Corner rectangle', S, 'G'),
  one('tool.rect-center', 'Center rectangle', S, 'R'),
  one('tool.circle', 'Center circle', S, 'C'),
  one('tool.circle-3pt', '3-point circle', S, 'Shift C'),
  one('tool.arc', '3-point arc', S, 'A'),
  one('tool.arc-center', 'Center arc', S),
  one('tool.arc-tangent', 'Tangent arc', S, 'Shift A'),
  one('tool.slot', 'Straight slot', S),
  one('tool.polygon', 'Inscribed polygon', S, 'Shift P'),
  one('tool.ellipse', 'Ellipse', S),
  one('tool.spline', 'Spline', S, 'S'),
  one('tool.point', 'Point', S, 'Shift S'),
  one('tool.text', 'Text', S),
  one('tool.picture', 'Picture to draw over', S),
  one('tool.trim', 'Trim', S, 'M'),
  one('tool.extend', 'Extend', S, 'X'),
  one('tool.sketch-fillet', 'Round a corner', S, 'Shift F'),
  one('tool.offset', 'Offset curves', S, 'O'),
  one('tool.mirror', 'Mirror curves', S),
  one('tool.sketch-linear', 'Linear pattern of curves', S),
  one('tool.sketch-circular', 'Circular pattern of curves', S),
  one('sketch.construction', 'Construction geometry', S, 'Q'),
  one('sketch.use', 'Use edges and curves', S, 'U'),
  one('tool.dimension', 'Dimension', S, 'D'),
  one('constraint.coincident', 'Coincident', S, 'I'),
  one('constraint.horizontal', 'Horizontal', S, 'H'),
  one('constraint.vertical', 'Vertical', S, 'V'),
  one('constraint.parallel', 'Parallel', S, 'B'),
  one('constraint.perpendicular', 'Perpendicular', S, 'Shift L'),
  one('constraint.equal', 'Equal', S, 'E'),
  one('constraint.tangent', 'Tangent', S, 'T'),
  one('constraint.concentric', 'Concentric', S, 'Shift O'),
  one('constraint.midpoint', 'Midpoint', S, 'Shift M'),
  one('constraint.symmetric', 'Symmetric', S, 'Shift Q'),
  one('constraint.fix', 'Fix in place', S, 'Shift J'),
  one('sketch.snaps', 'Snapping on or off', S, 'J'),
  one('sketch.finish', 'Finish the sketch', S, 'Ctrl Enter'),
  one('sketch.extrude', 'Finish the sketch and extrude it', S, 'Shift E'),
  one('sketch.revolve', 'Finish the sketch and revolve it', S, 'Shift W'),
  one('mate.flip', 'Flip the primary axis, while mating', A, 'A'),
  one('mate.turn', 'Reorient the secondary axis, while mating', A, 'Q'),
  one('drawing.section', 'Section view', D),
  one('drawing.detail', 'Detail view', D),
  one('drawing.auxiliary', 'Auxiliary view', D),
  one('drawing.break', 'Break view', D),
  one('drawing.dimension', 'Dimension', D),
  one('drawing.balloon', 'Balloons', D),
  one('drawing.list', 'Parts list on the sheet', D),
  one('drawing.fit', 'Fit sheet', D),
  one('drawing.export.pdf', 'Export PDF', D),
  one('select.clear', 'Clear the selection', MODEL, 'Space'),
  one('hide', 'Hide the selected parts', MODEL, 'Y'),
  one('hide.others', 'Hide the other parts', MODEL, 'Shift I'),
  one('hide.none', 'Show all parts', MODEL, 'Shift Y'),
  one('zoom.out', 'Zoom out', VIEW, 'Z'),
  one('zoom.in', 'Zoom in', VIEW, 'Shift Z'),
];
/** What those do, and the commands that do something else on their key. Filled in by who can do it. */
export const does: Record<string, (e: KeyboardEvent) => void> = {};

/** Where a command works, by its group, and the ones that differ from their group. */
const GROUPS: Record<string, Place[]> = { Model: P, 'Sheet metal': P, Surface: P, Assembly: A, File: OUTSIDE, Edit: ALL, Inspect: MODEL, View: VIEW };
const APART: Record<string, Place[]> = {
  save: P, import: P, 'export.dxf': P, 'export.step': MODEL, 'export.stl': MODEL, 'export.3mf': MODEL, 'export.urdf': A, mass: P, 'view.section': MODEL,
  'window.new': ALL, claude: ALL, settings: ALL, 'settings.shortcuts': ALL, shortcuts: ALL, palette: ALL, 'tab.find': ALL, 'tab.manager': ALL,
};
/** Other keys commands have by default, beside the one that's shown. */
const ALSO: Record<string, string[]> = { redo: ['Ctrl Y'], palette: ['Alt C'], 'tab.find': ['Alt Space'] };

const [list, setList] = createSignal<Shortcut[]>(OTHERS);
export const shortcuts = list;

/** Takes in the commands. From then on what each says its keys are is what they are now. */
export function takeCommands(commands: { id: string; title: string; group: string; keys?: string }[]) {
  setList([...commands.map((c) => one(c.id, c.title, APART[c.id] ?? GROUPS[c.group] ?? ALL, ...(c.keys ? [c.keys] : []), ...(ALSO[c.id] ?? []))), ...OTHERS]);
  for (const c of commands) Object.defineProperty(c, 'keys', { get: () => keysOf(c.id), enumerable: true });
}

// Keys that can't be taken

/** Mods in their order, and a letter, a digit, a sign or one of the keys with a name. */
const WRITTEN = /^(Ctrl )?(Alt )?(Shift )?(\S|Space|Enter|Insert|PageUp|PageDown|F([1-9]|1\d|2[0-4]))$/u;
const FIXED: Record<string, string> = {
  Esc: 'Esc cancels and closes, so it stays as it is.', Enter: 'Enter accepts what’s open, so it stays as it is.', Tab: 'Tab goes from one field to the next.',
  Delete: 'Delete removes what’s selected, so it stays as it is.', Backspace: 'Backspace removes what’s selected, so it stays as it is.',
  '↑': 'The arrows turn the view and step through lists.', '↓': 'The arrows turn the view and step through lists.', '←': 'The arrows turn the view and step through lists.', '→': 'The arrows turn the view and step through lists.',
  Home: 'Home and End step through lists.', End: 'Home and End step through lists.', ContextMenu: 'That key opens the menu of what’s selected.',
};
const EDITING: Record<string, string> = {
  'Ctrl A': 'Ctrl A selects everything, in lists and sketches too.', 'Ctrl C': 'Ctrl C copies, everywhere.', 'Ctrl V': 'Ctrl V pastes, everywhere.', 'Ctrl X': 'Ctrl X cuts, in every field.',
  'Shift F10': 'Shift F10 opens the menu of what’s selected.', 'Alt F4': 'The computer closes the window with that.', 'Alt Space': 'The computer keeps that for the window’s menu.',
};
const BROWSER: [RegExp, string][] = [
  [/^Ctrl (Shift )?[WTNQ]$|^Ctrl F4$/, 'The browser keeps that for its own tabs and windows.'],
  [/^Ctrl (\d|PageUp|PageDown)$/, 'The browser keeps that for its tabs and zooming.'],
  [/^Ctrl [+\-=]$/, 'The browser zooms with that.'],
  [/^(Ctrl (Shift )?R|(Ctrl |Shift )?F5)$/, 'The browser reloads the page with that.'],
];

/** Why a shortcut can't have these keys, or null if it can. Its own default it always can. */
export function refusal(k: string, s: Shortcut): string | null {
  if (s.keys.includes(k)) return null;
  const key = k.split(' ').pop()!;
  if (key === 'Enter' && k.startsWith('Ctrl ') && s.in.every((p) => p === 'sketch')) return null;
  if (FIXED[key]) return FIXED[key];
  if (EDITING[k]) return EDITING[k];
  if (/(^| )F1[12]$/.test(k)) return `${desktop ? 'The window' : 'The browser'} keeps ${key} for ${key === 'F11' ? 'the full screen' : 'its tools'}.`;
  if (!desktop) for (const [which, why] of BROWSER) if (which.test(k)) return why;
  if (s.in.includes('sketch') && /^[\d.(]$/.test(k)) return 'In a sketch, numbers are for the size of what was just drawn.';
  if (s.in.includes('sketch') && /^[+\-=]$/.test(k)) return 'In a sketch, + and − are for a polygon’s sides and a pattern’s copies.';
  return WRITTEN.test(k) ? null : 'That key can’t be used.';
}

// What the person changed

const KEY = 'schmishape.shortcuts';
type Own = Record<string, string[]>;
/** Whatever of it can't be read is left out. An id that isn't known stays: a later version may have it. */
function read(text: string | null): Own {
  try {
    const v = JSON.parse(text ?? '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const own: Own = Object.create(null);
    for (const [id, keys] of Object.entries(v)) if (Array.isArray(keys) && keys.every((k) => typeof k === 'string' && WRITTEN.test(k))) own[id] = [...new Set(keys as string[])].slice(0, 4);
    return own;
  } catch {
    return {};
  }
}
const load = () => { try { return read(localStorage.getItem(KEY)); } catch { return {}; } };
const [own, setOwn] = createSignal<Own>(load());
// Changed in another window.
window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) setOwn(load()); });
function keep(next: Own) {
  setOwn(next);
  try {
    if (Object.keys(next).length) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch { /* It only costs remembering this for next time. */ }
}
/** All that's changed, to have it back after putting back all. */
export const ownShortcuts = own;
export const keepShortcuts = keep;

const meet = (a: Shortcut, b: Shortcut) => a.in.some((p) => b.in.includes(p));
const same = (a: string[], b: string[]) => a.length === b.length && a.every((k, i) => k === b[i]);

/** The keys each has now. No key does two things in one place: what the person set goes before a default. */
const current = createRoot(() => createMemo(() => {
  const all = list(), mine = own(), out = new Map<string, string[]>(), taken = new Map<string, Shortcut[]>();
  const give = (s: Shortcut, keys: string[]) => out.set(s.id, keys.filter((k) => {
    const has = taken.get(k) ?? [];
    if (refusal(k, s) || has.some((o) => meet(o, s))) return false;
    taken.set(k, [...has, s]);
    return true;
  }));
  for (const s of all) if (mine[s.id]) give(s, mine[s.id]);
  for (const s of all) if (!mine[s.id]) give(s, s.keys);
  return out;
}));

export const allKeysOf = (id: string): string[] => current().get(id) ?? [];
/** What a tooltip or a menu shows for it: the first of its keys. */
export const keysOf = (id: string): string | undefined => allKeysOf(id)[0];
/** For a sentence, what to use: the keys, or the words if it has none. */
export const keysOr = (id: string, words: string) => keysOf(id) ?? words;
export const shortcutOf = (id: string) => list().find((s) => s.id === id);
export const changed = (s: Shortcut) => !same(allKeysOf(s.id), s.keys);
export const worksIn = (id: string, place: Place) => !!shortcutOf(id)?.in.includes(place);

/** What has these keys now where this one works. */
export const holders = (k: string, s: Shortcut) => list().filter((o) => o.id !== s.id && meet(o, s) && allKeysOf(o.id).includes(k));

const withKeys = (o: Own, s: Shortcut, keys: string[]): Own => {
  const { [s.id]: _, ...rest } = o;
  return same(keys, s.keys) ? rest : { ...rest, [s.id]: keys };
};
/** Gives a shortcut its keys, and takes them from whatever else has them. A default gives way by itself, and is there again once they're free. */
export function setKeys(s: Shortcut, keys: string[]) {
  let next = own();
  for (const k of keys) for (const h of holders(k, s)) if (next[h.id]) next = withKeys(next, h, next[h.id].filter((x) => x !== k));
  keep(withKeys(next, s, [...new Set(keys)]));
}

// Reading keys

const NAMED: Record<string, string> = { Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
export const isModifier = (e: KeyboardEvent) => ['Shift', 'Control', 'Alt', 'Meta', 'OS', 'AltGraph', 'CapsLock', 'NumLock', 'ScrollLock', 'Fn', 'Hyper', 'Super'].includes(e.key);
/** Whether AltGr made the sign, which some computers report as Ctrl and Alt. */
const graph = (e: KeyboardEvent) => !!e.getModifierState?.('AltGraph');

/**
 * What was pressed, as it's written. Letters go by what the key types, so that Z is where the keyboard has it. A digit
 * with Shift goes by the key's place, as Shift 7 is a / on some keyboards, and a letter with Alt does where Alt types
 * something else. A sign is just that, as whether it takes Shift depends on the keyboard.
 */
export function pressed(e: KeyboardEvent): string | null {
  if (isModifier(e)) return null;
  const typed = graph(e), ctrl = (e.ctrlKey || e.metaKey) && !typed, alt = e.altKey && !typed;
  const digit = /^Digit(\d)$/.exec(e.code)?.[1];
  let key = e.key, shift = e.shiftKey;
  if (e.code === 'Space' || key === ' ') {
    // With Cmd it's the computer's own search.
    if (e.metaKey) return null;
    key = 'Space';
  } else if (digit && (shift || alt)) key = digit;
  else if ([...key].length === 1) {
    if (alt && !/^[a-z]$/i.test(key)) key = /^Key([A-Z])$/.exec(e.code)?.[1] ?? key;
    const upper = key.toUpperCase();
    if (upper !== key.toLowerCase()) key = [...upper].length === 1 ? upper : key;
    else if (!/^\d$/.test(key)) shift = false;
  } else if (key === 'Dead' || key === 'Unidentified' || key === 'Process') return null;
  else key = NAMED[key] ?? key;
  return `${ctrl ? 'Ctrl ' : ''}${alt ? 'Alt ' : ''}${shift ? 'Shift ' : ''}${key}`;
}

export const isPressed = (e: KeyboardEvent, id: string) => { const k = pressed(e); return k !== null && allKeysOf(id).includes(k); };
export const pressedIn = (e: KeyboardEvent, place: Place) => { const k = pressed(e); return k === null ? undefined : list().find((s) => s.in.includes(place) && allKeysOf(s.id).includes(k)); };
/** Whether this can be a shortcut while a field has the keyboard, and isn't a letter or a sign to type. */
export const notTyped = (e: KeyboardEvent) => !graph(e) && (e.ctrlKey || e.metaKey || (e.altKey && e.code === 'Space') || /^F\d+$/.test(e.key));

/** Which page the settings open on. */
export const [settingsPage, setSettingsPage] = createSignal<'general' | 'shortcuts'>('general');
