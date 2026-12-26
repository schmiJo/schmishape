import { fullName, headHeight, isScrew, KINDS, minorDiameter, specProblem, TABLES, THREADS, type StandardKind, type StandardSpec } from './tables';

/**
 * Each standard part as an ordinary Part Studio's document, worked with as any other. Its axis is Z. A screw, nut or
 * washer has the face it rests on at zero, facing down, with the head or the nut above it; a countersunk screw has the
 * top of its head there; a bearing has one side there. The features have the same ids for every size of a kind, so the
 * faces have the same names, and a mate on one holds when the size is changed.
 */
export const SEAT = { rests: 'f2:start', bearing: { outer: 'f2:side.0', inner: 'f4:side.0' }, countersunk: 'f2:side.4' };

// Written out as the kernel writes them, so that one saved again is still the same: see `standardIn`.
const at = (z: number) => ({ origin: [0, 0, z], x: [1, 0, 0], z: [0, 0, 1] });
const circle = (d: number) => ({ type: 'circle', cx: 0, cy: 0, r: round(d / 2) });
/** Its flats this far apart. */
const hexagon = (s: number) => ({ type: 'polygon', points: Array.from({ length: 6 }, (_, i) => { const a = (Math.PI / 3) * i, r = s / Math.sqrt(3); return [r * Math.cos(a), r * Math.sin(a)].map((v) => Math.round(v * 1e9) / 1e9); }) });
const sketch = (id: number, name: string, outer: object, z = 0, holes: object[] = []) => ({ id, name, type: 'sketch', plane: at(z), regions: [{ outer, ...(holes.length ? { holes } : {}) }] });
const round = (v: number) => Math.round(v * 1e6) / 1e6;
/** Turned about Z: x is the distance from it, and y the height. */
const turned = (id: number, name: string, points: number[][]) => ({ id, name, type: 'sketch', plane: at(0), regions: [{ outer: { type: 'polygon', points: points.map((p) => p.map(round)) } }] });

/** `length` is from zero to the tip, wherever the shank starts. */
function shank(id: number, d: number, pitch: number, length: number, from = 0) {
  return [
    sketch(id, 'Shank sketch', circle(d), from),
    { id: id + 1, name: 'Shank', type: 'extrude', sketch: id, start: 0, length: round(length + from), opposite: true, mode: 'add' },
    { id: id + 2, name: 'Tip', type: 'chamfer', edges: { between: [`f${id + 1}:start`, `f${id + 1}:side.0`] }, distance: round(Math.min(0.6 * pitch, length / 4)), propagate: true },
  ];
}
function socket(id: number, s: number, t: number, top: number) {
  return [sketch(id, 'Socket sketch', hexagon(s), top), { id: id + 1, name: 'Socket', type: 'extrude', sketch: id, start: 0, length: t, opposite: true, mode: 'remove' }];
}

function features(s: StandardSpec): object[] {
  const thread = THREADS[s.size];
  if (s.kind === 'iso4762') {
    const { dk, k, s: across, t, v } = TABLES.iso4762[s.size];
    return [
      sketch(1, 'Head sketch', circle(dk)), { id: 2, name: 'Head', type: 'extrude', sketch: 1, start: 0, length: k, mode: 'new_body' },
      { id: 3, name: 'Head edge', type: 'chamfer', edges: { between: ['f2:end', 'f2:side.0'] }, distance: v, propagate: true },
      ...socket(4, across, t, k), ...shank(6, thread.d, thread.pitch, s.length!),
    ];
  }
  if (s.kind === 'iso4017') {
    const { k, s: across } = TABLES.iso4017[s.size];
    return [sketch(1, 'Head sketch', hexagon(across)), { id: 2, name: 'Head', type: 'extrude', sketch: 1, start: 0, length: k, mode: 'new_body' }, ...shank(6, thread.d, thread.pitch, s.length!)];
  }
  if (s.kind === 'iso10642') {
    const { cone, dk, s: across, t } = TABLES.iso10642[s.size], land = (cone - dk) / 2, k = headHeight(s.size);
    return [
      turned(1, 'Head sketch', [[0, 0], [0, -k], [thread.d / 2, -k], [dk / 2, -land], [dk / 2, 0]].reverse()), { id: 2, name: 'Head', type: 'revolve', sketch: 1, degrees: 360, mode: 'new_body' },
      ...socket(4, across, t, 0), ...shank(6, thread.d, thread.pitch, s.length!, -k),
    ];
  }
  if (s.kind === 'iso4032') {
    const { m, s: across } = TABLES.iso4032[s.size];
    return [sketch(1, 'Nut sketch', hexagon(across), 0, [circle(minorDiameter(s.size))]), { id: 2, name: 'Nut', type: 'extrude', sketch: 1, start: 0, length: m, mode: 'new_body' }];
  }
  if (s.kind === 'iso7089') {
    const { d1, d2, h } = TABLES.iso7089[s.size];
    return [sketch(1, 'Washer sketch', circle(d2), 0, [circle(d1)]), { id: 2, name: 'Washer', type: 'extrude', sketch: 1, start: 0, length: h, mode: 'new_body' }];
  }
  return bearing(s.size);
}

/**
 * Two parts, as its inner ring has to turn. The balls and their cage aren't drawn: a shield on each side, fixed to the outer
 * ring, hides where they'd be. How thick the rings and shields are isn't in a standard, and is chosen so that a bearing
 * weighs about what the makers' lists say.
 */
function bearing(size: string): object[] {
  const { d, D, B, r } = TABLES.bearing[size], ring = 0.28 * (D - d) / 2, plate = 0.125 * B, back = 0.05 * B, gap = 0.1;
  const i = d / 2, o = D / 2, in1 = i + ring, out1 = o - ring, near = in1 + gap;
  return [
    turned(1, 'Outer ring sketch', [
      [out1, 0], [o - r, 0], [o, r], [o, B - r], [o - r, B], [out1, B], [out1, B - back], [near, B - back], [near, B - back - plate], [out1, B - back - plate], [out1, back + plate], [near, back + plate], [near, back], [out1, back],
    ]),
    { id: 2, name: 'Outer ring', type: 'revolve', sketch: 1, degrees: 360, mode: 'new_body' },
    turned(3, 'Inner ring sketch', [[i + r, 0], [in1, 0], [in1, B], [i + r, B], [i, B - r], [i, r]]),
    { id: 4, name: 'Inner ring', type: 'revolve', sketch: 3, degrees: 360, mode: 'new_body' },
  ];
}

// While one is only being picked, or tried with another value of a variable, it has no tab and goes by an id that says what it is.
const TRIAL = 'std:';
export const trialTab = (s: StandardSpec) => `${TRIAL}${s.kind}:${s.size}:${s.length ?? ''}`;
export const isTrial = (tab: string) => tab.startsWith(TRIAL);
export function trialSpec(tab: string): StandardSpec {
  const [kind, size, length] = tab.slice(TRIAL.length).split(':');
  return { kind: kind as StandardKind, size, ...(length ? { length: Number(length) } : {}) };
}

/** A standard part's document. */
export function standardText(s: StandardSpec): string {
  const list = features(s) as { id: number }[], name = fullName(s), id = Math.max(...list.map((f) => f.id)) + 1;
  const look = (n: string) => ({ name: n, material: 'Steel' });
  return JSON.stringify({
    format: 'coreshape-document', version: 1, units: 'mm', next_id: id,
    app: { parts: s.kind === 'bearing' ? { f2: look(`${name}, outer ring`), f4: look(`${name}, inner ring`) } : { f2: look(name) }, standard: { kind: s.kind, size: s.size, ...(isScrew(s.kind) ? { length: s.length } : {}) } },
    parameters: [], features: list,
  });
}

const sorted = (x: unknown): unknown => (Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : x);

/** Which standard part a Part Studio's document is, if it's one. One whose features were changed by hand isn't any more. */
export function standardIn(text: string | null): StandardSpec | null {
  if (!text?.includes('"standard"')) return null;
  try {
    const { app, features: list } = JSON.parse(text), s = app?.standard;
    if (!KINDS.some((k) => k.kind === s?.kind) || specProblem(s)) return null;
    const spec: StandardSpec = { kind: s.kind, size: s.size, ...(isScrew(s.kind) ? { length: s.length } : {}) };
    return JSON.stringify(sorted(list)) === JSON.stringify(sorted(features(spec))) ? spec : null;
  } catch {
    return null;
  }
}
