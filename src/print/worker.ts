// Works a part's print check out off the page's thread: a large part takes a second or two. It keeps the last part it was
// given, and what doesn't change with which way is up.
import type { V3 } from '../viewport/math';
import { layPart, waysToLay, type Lay, type LaySettings, type Overhang, type Way } from './lay';
import { ray, solidOf, type PartShape, type Solid } from './solid';
import { threeMf, turnedUp, type Place } from './threemf';
import { findWalls, isClosed, type Tip, type Wall, type Walls } from './walls';

/** From where a place can be seen, if from anywhere: the way toward whoever looks. */
export type Seen = { look: V3 | null };
export interface Checked { walls: Omit<Walls, 'places' | 'tips'> & { places: (Wall & Seen)[]; tips: (Tip & Seen)[] }; lay: Omit<Lay, 'overhangs'> & { overhangs: (Overhang & Seen)[] }; ways: Way[]; ms: number }
export interface CheckAsk { do: 'check'; key: string; shape?: PartShape; wall: number; lay: LaySettings; up: V3 }
export interface MfAsk { do: '3mf'; parts: { name: string; color?: string; shape: PartShape; at?: Place[]; up?: V3 }[] }

/** Only how thin a part gets, for a check that it stays over `wall`. */
export interface WallAsk { do: 'wall'; key: string; shape?: PartShape; wall: number }
export interface Thinnest { least: number; most: number; span: number; closed: boolean; at: Wall | null; tips: Tip[] }

let held: { key: string; shape: PartShape; solid: Solid; walls: Map<string, Checked['walls']>; ways: Map<string, Way[]> } | null = null;

const AROUND: V3[] = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z): V3 => [x, y, z]))).filter((v) => v.some(Boolean)).map((v) => { const l = Math.hypot(...v); return [v[0] / l, v[1] / l, v[2] / l]; });
/** A way to look at a point on the surface with nothing before it, best at a slant to its normal. */
function seenFrom(s: Solid, places: { p: V3; n: V3 }[]): V3 | null {
  let best: V3 | null = null, least = Infinity;
  for (const { p, n } of places) for (const d of AROUND) {
    const c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2], off = Math.abs(c - 0.8) + (d[2] < -0.1 ? 0.15 : 0);
    if (c < 0.2 || off >= least) continue;
    if (ray(s, [p[0] + n[0] * 0.01, p[1] + n[1] * 0.01, p[2] + n[2] * 0.01], d)) continue;
    best = d;
    least = off;
  }
  return best;
}

/** A way to look at a sharp edge or a point, which has no side of its own: one with nothing before it, from above if that's free. */
function pointSeen(s: Solid, p: V3): V3 | null {
  let best: V3 | null = null, least = Infinity;
  for (const d of AROUND) {
    const off = Math.abs(d[2] - 0.58) + (d[2] < -0.1 ? 0.5 : 0);
    if (off < least && !ray(s, [p[0] + d[0] * 0.02, p[1] + d[1] * 0.02, p[2] + d[2] * 0.02], d)) { best = d; least = off; }
  }
  return best;
}

/** How many places of an area are looked at from each way, to tell how much of it is seen from there. */
const SAMPLES = 40;
/**
 * The way to look at an area that shows the most of it, as wide as it can: a ceiling inside a bell is only seen from
 * straight below, though a ray from its middle gets out at a slant too. `marks` are its triangles, `n` where it faces.
 */
function areaSeen(s: Solid, marks: Float32Array, n: V3): V3 | null {
  const all: { p: V3; a: number }[] = [];
  for (let i = 0; i < marks.length; i += 9) {
    const c = marks.subarray(i, i + 9), u = [c[3] - c[0], c[4] - c[1], c[5] - c[2]], v = [c[6] - c[0], c[7] - c[1], c[8] - c[2]];
    const a = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
    all.push({ p: [0, 1, 2].map((k) => (c[k] + c[k + 3] + c[k + 6]) / 3) as V3, a });
  }
  const total = all.reduce((t, x) => t + x.a, 0), places: V3[] = [];
  // One in every so much area, so that a few large pieces and many small ones count alike.
  let sum = 0;
  for (const { p, a } of all) { sum += a; while (places.length < SAMPLES && sum >= ((places.length + 0.5) * total) / SAMPLES) places.push(p); }
  let best: V3 | null = null, most = 0;
  for (const d of [n, ...AROUND]) {
    const c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
    if (c < 0.2) continue;
    const seen = places.filter((p) => !ray(s, [p[0] + n[0] * 0.01, p[1] + n[1] * 0.01, p[2] + n[2] * 0.01], d)).length / places.length;
    // At a slant is easier to make out than square on, if as much of it shows.
    const worth = seen * (1 - 0.5 * Math.abs(c - 0.8));
    if (worth > most + 1e-9) { best = d; most = worth; }
  }
  return best;
}

function hold(a: CheckAsk | WallAsk) {
  if (held?.key !== a.key) held = { key: a.key, shape: a.shape!, solid: solidOf(a.shape!), walls: new Map(), ways: new Map() };
  return held;
}
function thinnest(a: WallAsk): Thinnest {
  const { solid } = hold(a), { least, most, span, places, tips } = findWalls(solid, a.wall);
  return { least, most, span, closed: isClosed(solid), at: places[0] ?? null, tips };
}
function check(a: CheckAsk): Checked {
  const t = performance.now(), held = hold(a);
  const { solid: s, shape } = held, wall = String(a.wall), how = JSON.stringify(a.lay);
  if (!held.walls.has(wall)) {
    const w = findWalls(s, a.wall);
    const out = (x: Tip) => { const g = x.from.map((v, k) => v - x.to[k]) as V3, l = Math.hypot(...g); return l > 1e-6 ? g.map((v) => v / l) as V3 : null; };
    held.walls.set(wall, { ...w, tips: w.tips.map((x, i) => {
      const d = out(x);
      return { ...x, look: i < 200 && d ? seenFrom(s, [{ p: x.from, n: d }, { p: x.to, n: [-d[0], -d[1], -d[2]] }]) : i < 200 ? pointSeen(s, x.from) : null };
    }), places: w.places.map((x, i) => {
      const d = [0, 1, 2].map((k) => x.from[k] - x.to[k]) as V3, l = Math.hypot(...d);
      // A long list is only gone through by its beginning.
      return { ...x, look: i < 200 && l > 0 ? seenFrom(s, [{ p: x.from, n: [d[0] / l, d[1] / l, d[2] / l] }, { p: x.to, n: [-d[0] / l, -d[1] / l, -d[2] / l] }]) : null };
    }) });
  }
  if (!held.ways.has(how)) held.ways.set(how, waysToLay(shape, s, a.lay));
  const lay = layPart(s, a.up, a.lay);
  return { walls: held.walls.get(wall)!, lay: { ...lay, overhangs: lay.overhangs.map((o, i) => ({ ...o, look: i < 200 ? areaSeen(s, o.marks, [-lay.up[0], -lay.up[1], -lay.up[2]]) : null })) }, ways: held.ways.get(how)!, ms: performance.now() - t };
}

self.onmessage = async (e: MessageEvent<{ id: number; ask: CheckAsk | WallAsk | MfAsk }>) => {
  const { id, ask } = e.data;
  try {
    const result = ask.do === 'check' ? check(ask) : ask.do === 'wall' ? thinnest(ask) : await threeMf(ask.parts.map(({ shape, up, ...p }) => { const solid = solidOf(shape); return { ...p, solid, ...(up ? { at: [turnedUp(solid, up)] } : {}) }; }));
    self.postMessage({ id, result });
  } catch (err) {
    self.postMessage({ id, error: (err as Error).message || String(err) });
  }
};
