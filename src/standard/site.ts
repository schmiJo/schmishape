/**
 * Where a standard part goes: the hole or shaft a face belongs to, what it's made for, and which face of it takes the
 * mate. All of it in the part's own coordinates, and worked out from its faces, so it's the same for an imported part.
 */
import { adjacentFaces, connectorAt, faceSpots } from '../assembly/connectors';
import type { ConnectorRef } from '../assembly/model';
import type { EdgeData, FaceData, PartMesh } from '../assembly/parts';
import type { HoleInfo } from '../store/doc';
import { add, cross, dot, normalize, scale, sub, type V3 } from '../viewport/math';
import { isScrew, minorDiameter, sizesOf, TABLES, THREADS, type StandardKind, type StandardSpec } from './tables';

/** One round face of a hole or shaft: where along its axis, and its radius at each end. */
export interface Segment { face: string; surface: 'cylinder' | 'cone'; from: number; to: number; r: [number, number] }
/** Round faces about one axis, one after another, as a counterbore and its bore are. */
export interface Chain {
  hollow: boolean;
  origin: V3;
  /** `from` and `to` are measured along this. */
  axis: V3;
  segments: Segment[];
  from: number;
  to: number;
  /** Whether nothing's in the way past each end: a hole's floor, or a shaft's shoulder. */
  open: [boolean, boolean];
}

const EPS = 1e-4;
const edgesOf = (part: PartMesh, f: FaceData): EdgeData[] => part.edges.filter((e) => e && adjacentFaces(part, e).includes(f));

const known = new WeakMap<PartMesh, Chain[]>();
/** Every hole and shaft a part has. */
export function chainsOf(part: PartMesh): Chain[] {
  const have = known.get(part);
  if (have) return have;
  const pieces: { hollow: boolean; origin: V3; axis: V3; segment: Segment; stops: [boolean, boolean] }[] = [];
  const seen = new Set<string>();
  part.faces.forEach((f, i) => {
    if (!f || (f.surface !== 'cylinder' && f.surface !== 'cone') || !f.axis || !f.radius || seen.has(f.key)) return;
    seen.add(f.key);
    const spots = faceSpots(part, i), axis = spots[0]?.frame.z ?? normalize(f.axis.direction), origin = f.axis.point;
    const along = (p: V3) => dot(sub(p, origin), axis);
    const out = sub(f.center, add(origin, scale(axis, along(f.center))));
    const rims = edgesOf(part, f).filter((e) => e.center && e.radius && Math.hypot(...sub(sub(e.center, origin), scale(axis, along(e.center)))) < EPS);
    let ends: { t: number; r: number }[];
    if (f.surface === 'cylinder') ends = spots.filter((s) => s.how !== 'axis-mid').map((s) => ({ t: along(s.frame.o), r: f.radius! }));
    else {
      ends = rims.map((e) => ({ t: along(e.center!), r: e.radius! })).sort((a, b) => a.t - b.t);
      if (!ends.length) return;
      ends = [ends[0], ends[ends.length - 1]];
      // The bottom a drill leaves goes on to a point.
      if (ends[1].t - ends[0].t < EPS) ends[1] = { t: ends[0].t + (along(f.center) > ends[0].t ? 1 : -1) * ends[0].r, r: 0 };
    }
    if (ends.length < 2) return;
    ends.sort((a, b) => a.t - b.t);
    /** A flat face square to the axis that faces back along it from an end: a floor, or a shoulder. */
    const stopped = (t: number, way: number) => edgesOf(part, f).some((e) => e.center && Math.abs(along(e.center) - t) < EPS && adjacentFaces(part, e).some((x) => x.surface === 'plane' && dot(x.normal, axis) * way < -0.9));
    pieces.push({
      hollow: dot(f.normal, out) < 0, origin, axis,
      segment: { face: f.key, surface: f.surface, from: ends[0].t, to: ends[1].t, r: [ends[0].r, ends[1].r] },
      stops: [ends[0].r === 0 || stopped(ends[0].t, -1), ends[1].r === 0 || stopped(ends[1].t, 1)],
    });
  });
  const chains: Chain[] = [];
  const stops = new Map<Segment, [boolean, boolean]>();
  for (const p of pieces) stops.set(p.segment, p.stops);
  for (const p of pieces) {
    const at = (c: Chain) => dot(sub(p.origin, c.origin), c.axis);
    const mine = chains.filter((c) => c.hollow === p.hollow && Math.abs(dot(c.axis, p.axis)) > 1 - 1e-8 && Math.hypot(...sub(sub(p.origin, c.origin), scale(c.axis, at(c)))) < EPS
      && p.segment.from + at(c) <= c.to + EPS && p.segment.to + at(c) >= c.from - EPS);
    const joined: Chain = { hollow: p.hollow, origin: p.origin, axis: p.axis, segments: [p.segment], from: p.segment.from, to: p.segment.to, open: [true, true] };
    for (const c of mine) {
      const d = dot(sub(c.origin, p.origin), p.axis);
      for (const s of c.segments) {
        s.from += d;
        s.to += d;
        joined.segments.push(s);
      }
      joined.from = Math.min(joined.from, c.from + d);
      joined.to = Math.max(joined.to, c.to + d);
      chains.splice(chains.indexOf(c), 1);
    }
    chains.push(joined);
  }
  for (const c of chains) {
    c.segments.sort((a, b) => a.from - b.from || a.to - b.to);
    c.open = [!c.segments.some((s) => Math.abs(s.from - c.from) < EPS && stops.get(s)![0]), !c.segments.some((s) => Math.abs(s.to - c.to) < EPS && stops.get(s)![1])];
  }
  known.set(part, chains);
  return chains;
}

const bare = new WeakMap<Segment, number>();
/** The widest angle about its axis that a round face leaves open: none for a hole, half a turn for a slot's end, and more for a rounding. */
function openAngle(part: PartMesh, c: Chain, s: Segment): number {
  const had = bare.get(s);
  if (had !== undefined) return had;
  const faces = new Set(part.faces.flatMap((f, i) => (f?.key === s.face ? [i] : []))), u = normalize(cross(Math.abs(c.axis[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], c.axis)), v = cross(c.axis, u), at: number[] = [];
  for (let i = 0; i < part.faceIds.length; i++) if (faces.has(part.faceIds[i])) { const d = sub([part.positions[i * 3], part.positions[i * 3 + 1], part.positions[i * 3 + 2]], c.origin); at.push(Math.atan2(dot(d, v), dot(d, u))); }
  at.sort((a, b) => a - b);
  let most = at.length ? at[0] + 2 * Math.PI - at[at.length - 1] : 2 * Math.PI;
  for (let i = 1; i < at.length; i++) most = Math.max(most, at[i] - at[i - 1]);
  bare.set(s, most);
  return most;
}
/** Whether a hole goes all the way round somewhere, and isn't only a slot's end or a rounding. */
export const goesRound = (part: PartMesh, c: Chain) => c.segments.some((s) => openAngle(part, c, s) < 1.75);

const pieces = new WeakMap<Chain, Chain[]>();
/** A chain without what only runs along a side of it, as the hollow between two holes in a fork does: each of those holes by itself. */
export function stretches(part: PartMesh, c: Chain): Chain[] {
  const had = pieces.get(c);
  if (had) return had;
  const all = c.segments.map((s) => openAngle(part, c, s) < 3.5), out: Chain[] = [];
  c.segments.forEach((s, i) => {
    if (!all[i]) return;
    const last = out[out.length - 1];
    if (last && s.from <= last.to + EPS) { last.segments.push(s); last.to = Math.max(last.to, s.to); } else out.push({ ...c, segments: [s], from: s.from, to: s.to });
  });
  const made = out.length === 1 && all.every(Boolean) ? [c] : out.map((x): Chain => ({ ...x, open: [x.from > c.from + EPS || c.open[0], x.to < c.to - EPS || c.open[1]] }));
  pieces.set(c, made);
  return made;
}

/** A hole or shaft, seen from one of its ends. `way` is 1 where that's its `to` end, so along its axis, and otherwise -1. */
export interface Mouth { chain: Chain; way: 1 | -1 }

/** The hole or shaft a round face belongs to, from the open end that faces `toward`. */
export function mouthOf(part: PartMesh, face: string, toward: V3 | null): Mouth | null {
  const chain = chainsOf(part).find((c) => c.segments.some((s) => s.face === face));
  if (!chain) return null;
  const facing = toward ? dot(chain.axis, toward) : 0;
  if (chain.open[0] !== chain.open[1]) return { chain, way: chain.open[1] ? 1 : -1 };
  if (Math.abs(facing) > 1e-6) return { chain, way: facing > 0 ? 1 : -1 };
  // Without a side to go by, the wide end of a counterbore or countersink, and otherwise the end that faces up.
  const first = chain.segments[0], last = chain.segments[chain.segments.length - 1];
  if (chain.hollow && Math.abs(first.r[0] - last.r[1]) > EPS) return { chain, way: last.r[1] > first.r[0] ? 1 : -1 };
  const [x, y, z] = chain.axis, up = Math.abs(z) > 1e-6 ? z : Math.abs(y) > 1e-6 ? y : x;
  return { chain, way: up > 0 ? 1 : -1 };
}

/** The holes and shafts that come out at a flat face, each with where its rim's center is. */
export function mouthsOn(part: PartMesh, face: number): { mouth: Mouth; center: V3; radius: number; /** The round face there. */ face: string }[] {
  const f = part.faces[face];
  if (f?.surface !== 'plane') return [];
  const out: ReturnType<typeof mouthsOn> = [];
  for (const e of edgesOf(part, f)) {
    if (!e.center || !e.radius || out.some((o) => Math.hypot(...sub(o.center, e.center!)) < EPS)) continue;
    for (const round of adjacentFaces(part, e)) {
      const mouth = round.surface === 'plane' ? null : mouthOf(part, round.key, f.normal);
      if (mouth) { out.push({ mouth: { chain: mouth.chain, way: dot(mouth.chain.axis, f.normal) > 0 ? 1 : -1 }, center: e.center, radius: e.radius, face: round.key }); break; }
    }
  }
  return out;
}

/** Whether a round face is a hole's, or null if it's neither a hole's nor a shaft's. */
export const isHollow = (part: PartMesh, face: string) => chainsOf(part).find((x) => x.segments.some((s) => s.face === face))?.hollow ?? null;

/** What a hole is like from a place on it outward, to tell a counterbored or countersunk one, or one that ends there, from a plain one. */
export function outerShape(part: PartMesh, face: string, spot: V3): string {
  const c = chainsOf(part).find((x) => x.segments.some((s) => s.face === face)), s = c?.segments.find((x) => x.face === face);
  if (!c || !s) return '';
  const t = dot(sub(spot, c.origin), c.axis), up = Math.abs(t - s.to) < Math.abs(t - s.from), way = up ? 1 : -1, z = c.axis.map((v) => Math.round(v * way * 1e6) / 1e6 + 0);
  const beyond = c.segments.filter((x) => (up ? x.from > t - EPS : x.to < t + EPS)).map((x) => [x.surface, ...(up ? x.r : [x.r[1], x.r[0]]), x.to - x.from]);
  return JSON.stringify([c.hollow, z, c.open[up ? 1 : 0], (up ? beyond : beyond.reverse()).map((x) => x.map((v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v)))]);
}

/** Its faces from the mouth inward, with each one's radius at the near end and the far one, and how deep those are. */
function inward({ chain, way }: Mouth) {
  const list = chain.segments.map((s) => ({ face: s.face, surface: s.surface, near: way > 0 ? chain.to - s.to : s.from - chain.from, far: way > 0 ? chain.to - s.from : s.to - chain.from, r0: s.r[way > 0 ? 1 : 0], r1: s.r[way > 0 ? 0 : 1] }));
  return list.sort((a, b) => a.near - b.near);
}
const at = ({ chain, way }: Mouth, deep: number): V3 => add(chain.origin, scale(chain.axis, way > 0 ? chain.to - deep : chain.from + deep));
export const outwardOf = ({ chain, way }: Mouth): V3 => scale(chain.axis, way);
/** The narrowest cylinder of a hole, which says what it's for. */
const boreOf = (m: Mouth) => inward(m).filter((s) => s.surface === 'cylinder').sort((a, b) => a.r0 - b.r0)[0];

export interface Purpose { size: string | null; /** Told from its thread or the hole table, for the person. */ words: string; tapped: boolean; /** What a screw's head finds there. */ head: 'counterbore' | 'countersink' | null }

/** Clearance holes by ISO 273, from the least that's a close fit to a loose one, and the drill for a coarse thread: as the kernel's hole table has them. */
const CLEARANCE: Record<string, [number, number]> = { M2: [2.2, 2.6], 'M2.5': [2.7, 3.1], M3: [3.2, 3.6], M4: [4.3, 4.8], M5: [5.3, 5.8], M6: [6.4, 7], M8: [8.4, 10], M10: [10.5, 12], M12: [13, 14.5] };
const DRILL: Record<string, number> = { M2: 1.6, 'M2.5': 2.05, M3: 2.5, M4: 3.3, M5: 4.2, M6: 5, M8: 6.8, M10: 8.5, M12: 10.2 };

/** Whether these screws go in a thread: they have the coarse pitch, and a taper thread takes none. */
const isCoarse = (t: { size: string; pitch: number; tapered?: boolean }) => !t.tapered && !!THREADS[t.size] && Math.abs(THREADS[t.size].pitch - t.pitch) < 1e-6;

/** Which size a hole takes, by what its hole feature says, and otherwise by its diameter. */
export function purposeOf(m: Mouth, holes: HoleInfo[] = []): Purpose {
  const list = inward(m), bore = boreOf(m), none: Purpose = { size: null, words: '', tapped: false, head: null };
  if (!bore || !m.chain.hollow) return { ...none, words: bore ? `⌀${mm(2 * bore.r0)} shaft` : '' };
  const info = holes.find((h) => h.bore === bore.face), first = list[0], d = 2 * bore.r0;
  const head = first.surface === 'cone' && first.r0 > first.r1 + EPS ? 'countersink' as const : first.surface === 'cylinder' && first.r0 > bore.r0 * 1.25 ? 'counterbore' as const : null;
  const known = info?.thread?.size ?? /^(M[\d.]+) clearance/.exec(info?.callout ?? '')?.[1];
  if (info?.thread && !isCoarse(info.thread)) return { ...none, words: `${info.callout.split(',')[0]}, which none of these screws fits`, tapped: true, head };
  const size = known ?? Object.keys(CLEARANCE).find((s) => d >= CLEARANCE[s][0] - 0.02 && d <= CLEARANCE[s][1] + 0.02) ?? Object.keys(DRILL).find((s) => Math.abs(DRILL[s] - d) < 0.02);
  const tapped = !!info?.thread, drilled = !known && size && d < THREADS[size].d;
  const what = tapped ? `${size} tapped` : known ? `${size} clearance, ⌀${mm(d)}` : drilled ? `⌀${mm(d)}, the drill for ${size}` : size ? `⌀${mm(d)}, clear of ${size}` : `⌀${mm(d)}`;
  return { size: size && THREADS[size] ? size : null, words: `${what}${head ? `, ${head === 'counterbore' ? 'counterbored' : 'countersunk'}` : ''}`, tapped, head };
}
const mm = (v: number) => String(Math.round(v * 1000) / 1000);

/** A bearing that fits a hole by its outside or a shaft by its bore, nearest to where it goes in, if just one row here has it, and otherwise the first that does. */
export function bearingFor(m: Mouth): string | null {
  for (const { surface, r0 } of inward(m)) {
    const fits = surface === 'cylinder' && sizesOf('bearing').find((s) => Math.abs(2 * r0 - TABLES.bearing[s][m.chain.hollow ? 'D' : 'd']) < 0.06);
    if (fits) return fits;
  }
  return null;
}

/** A counterbore for a socket head, as the hole table has them: one of these isn't a seat for a bearing. */
const COUNTERBORE: Record<string, number> = { M2: 4.4, 'M2.5': 5.5, M3: 6.5, M4: 8, M5: 10, M6: 11, M8: 15, M10: 18, M12: 20 };

/** The kind and size to offer for a hole or shaft, given what's chosen now. */
export function suggest(m: Mouth, holes: HoleInfo[] | undefined, now: StandardKind): { kind: StandardKind; size: string } | null {
  const p = purposeOf(m, holes), ring = bearingFor(m);
  const seat = ring && 2 * boreOf(m).r0 < TABLES.bearing[ring].D - 0.1 && !/clearance|tapped/.test(p.words) && Math.abs(TABLES.bearing[ring].D - (COUNTERBORE[p.size ?? ''] ?? 0)) > 0.1;
  if (ring && (now === 'bearing' || !p.size || !m.chain.hollow || seat)) return { kind: 'bearing', size: ring };
  if (!p.size) return null;
  const kind: StandardKind = now === 'bearing' || isScrew(now) ? (p.head === 'countersink' ? 'iso10642' : p.head === 'counterbore' || now === 'bearing' || now === 'iso10642' ? 'iso4762' : now) : now;
  return { kind: sizesOf(kind).includes(p.size) ? kind : 'iso4762', size: p.size };
}

/** Where a part's own connector goes: the face of the hole or shaft, which way out of the part its face there has to look, and how far out it stays. */
export interface Seat { connector: ConnectorRef; /** The way the standard part's face looks when it's in place. */ look: V3; /** Along that. */ offset: number; /** Where the part's face ends up, and the way the hole goes from there. */ from: V3; into: V3; /** For a bearing: which of its rings is held. */ ring?: 'outer' | 'inner'; note?: string }

/** The widest a part is where it rests, across corners. */
function wide(s: StandardSpec) {
  if (s.kind === 'iso4762') return TABLES.iso4762[s.size].dk;
  if (s.kind === 'iso7089') return TABLES.iso7089[s.size].d2;
  return ((TABLES[s.kind] as Record<string, { s: number }>)[s.size].s * 2) / Math.sqrt(3);
}

/** Where a part sits in a hole or on a shaft, or why it can't. */
export function seatFor(part: PartMesh, m: Mouth, spec: StandardSpec): Seat | string {
  const list = inward(m), out = outwardOf(m), into = scale(out, -1);
  /** A connector on one of these faces, at its near end or its far one. */
  const on = (s: ReturnType<typeof inward>[number], deep: number): ConnectorRef => {
    const spots = faceSpots(part, part.faces.findIndex((f) => f?.key === s.face)).filter((x) => x.how !== 'axis-mid'), p = at(m, deep);
    const spot = spots.reduce((a, b) => (Math.hypot(...sub(b.frame.o, p)) < Math.hypot(...sub(a.frame.o, p)) ? b : a));
    return connectorAt(spot);
  };
  if (spec.kind === 'bearing') {
    const row = TABLES.bearing[spec.size], want = m.chain.hollow ? row.D : row.d, ring = m.chain.hollow ? 'outer' as const : 'inner' as const;
    const s = list.filter((x) => x.surface === 'cylinder').sort((a, b) => Math.abs(2 * a.r0 - want) - Math.abs(2 * b.r0 - want))[0];
    if (!s) return 'A bearing goes in a round hole or on a round shaft.';
    // Against the hole's floor or the shaft's shoulder, or where there's none, level with the end.
    const i = list.indexOf(s), solid = (r: number | undefined) => r !== undefined && (m.chain.hollow ? r < s.r0 - EPS : r > s.r0 + EPS);
    const deepEnd = solid(list[i + 1]?.r0) || (i === list.length - 1 && !m.chain.open[m.way > 0 ? 0 : 1]);
    const nearEnd = !deepEnd && (solid(list[i - 1]?.r1) || (i === 0 && !m.chain.open[m.way > 0 ? 1 : 0]));
    const deep = deepEnd ? s.far : s.near, look = deepEnd ? into : out, off = 2 * s.r0 - want;
    return { connector: on(s, deep), look, offset: 0, from: at(m, deep), into: scale(look, -1), ring, ...(Math.abs(off) > 0.06 ? { note: `The ${ring === 'outer' ? 'hole' : 'shaft'} is ⌀${mm(2 * s.r0)}, and this bearing’s ${ring === 'outer' ? 'outside' : 'bore'} is ⌀${want}.` } : !deepEnd && !nearEnd ? { note: `There’s no ${ring === 'outer' ? 'floor' : 'shoulder'} to rest on, so it’s level with the end.` } : {}) };
  }
  if (!m.chain.hollow) return 'Pick a hole. A screw, nut or washer goes on the face around one.';
  if (spec.kind === 'iso10642') {
    const { cone } = TABLES.iso10642[spec.size], sink = list.find((s) => s.surface === 'cone' && s.r0 > s.r1 + EPS && Math.abs((s.r0 - s.r1) / (s.far - s.near) - 1) < 0.02), s = sink ?? list[0];
    // The two cones touch, so the head is as far down as the hole is wide.
    const offset = Math.round((cone / 2 - s.r0) * 1e6) / 1e6;
    return { connector: on(s, s.near), look: out, offset, from: add(at(m, s.near), scale(out, offset)), into, ...(sink ? {} : { note: 'This hole has no 90° countersink, so the head stands out of it.' }) };
  }
  // Down a counterbore, as far as the head fits.
  let i = 0;
  while (i + 1 < list.length && list[i].surface === 'cylinder' && list[i].r0 >= wide(spec) / 2 - EPS && list[i + 1].r0 < list[i].r0 - EPS && list[i + 1].near >= list[i].far - EPS) i++;
  const s = list[i], through = THREADS[spec.size].d, note = boreOf(m).r0 < through / 2 - EPS && Math.abs(2 * boreOf(m).r0 - DRILL[spec.size]) > 0.02 ? `The hole is ⌀${mm(2 * boreOf(m).r0)}, too narrow for ${spec.size}.` : s.r0 > wide(spec) / 2 ? `The hole is ⌀${mm(2 * s.r0)}, wider than this is.` : undefined;
  return { connector: on(s, s.near), look: into, offset: 0, from: at(m, s.near), into, ...(note ? { note } : {}) };
}

/** A stretch of thread a part has: where its axis is, from where and how far, and the diameter of the hole that's there. */
export interface Thread { size: string; from: V3; along: V3; length: number; bore: number }

/** The tapped holes of a part, by its Part Studio's hole features, and a standard nut's own. */
export function threadsOf(part: PartMesh, holes: HoleInfo[] | undefined, spec: StandardSpec | null): Thread[] {
  if (spec?.kind === 'iso4032') return [{ size: spec.size, from: [0, 0, 0], along: [0, 0, 1], length: TABLES.iso4032[spec.size].m, bore: minorDiameter(spec.size) }];
  return (holes ?? []).flatMap((h): Thread[] => {
    if (!h.thread || !isCoarse(h.thread)) return [];
    const chain = chainsOf(part).find((c) => c.segments.some((s) => s.face === h.bore)), s = chain?.segments.find((x) => x.face === h.bore);
    if (!chain || !s) return [];
    const way = dot(chain.axis, h.direction) > 0 ? 1 : -1, near = way > 0 ? s.from : s.to, whole = s.to - s.from;
    // Its depth is told from where the hole starts, which for a counterbored one isn't where its thread does.
    const length = typeof h.thread.depth === 'number' ? Math.min(whole, h.thread.depth - Math.max(0, dot(sub(add(chain.origin, scale(chain.axis, near)), h.start), h.direction))) : whole;
    return length > EPS ? [{ size: h.thread.size, from: add(chain.origin, scale(chain.axis, near)), along: scale(chain.axis, way), length, bore: 2 * s.r[0] }] : [];
  });
}

/** What's along a screw's line, from under its head: a hole that's clear of it, or a thread of its size. In mm from there. */
export interface Along { from: number; to: number; /** Whether the hole comes out at the far side. */ open: boolean; thread?: { from: number; to: number } }
export function alongLine(part: PartMesh, threads: Thread[], size: string, from: V3, into: V3): Along[] {
  const d = THREADS[size].d;
  return chainsOf(part).flatMap((c): Along[] => {
    if (!c.hollow || Math.abs(dot(c.axis, into)) < 1 - 1e-6) return [];
    const off = sub(c.origin, from), t = dot(off, into), side = dot(c.axis, into) > 0 ? 1 : -1;
    if (Math.hypot(...sub(off, scale(into, t))) > 0.05) return [];
    const [a, b] = side > 0 ? [t + c.from, t + c.to] : [t - c.to, t - c.from];
    if (b < EPS) return [];
    const mine = threads.find((x) => x.size === size && dot(x.along, into) > 1 - 1e-6 && Math.hypot(...sub(sub(x.from, from), scale(into, dot(sub(x.from, from), into)))) < 0.05 && dot(sub(x.from, from), into) > a - EPS && dot(sub(x.from, from), into) < b + EPS)
      ?? threads.find((x) => x.size === size && dot(x.along, into) < -1 + 1e-6 && Math.hypot(...sub(sub(x.from, from), scale(into, dot(sub(x.from, from), into)))) < 0.05 && dot(sub(x.from, from), into) > a - EPS && dot(sub(x.from, from), into) < b + EPS);
    if (mine) {
      const s = dot(sub(mine.from, from), into), e = s + (dot(mine.along, into) > 0 ? mine.length : -mine.length);
      return [{ from: a, to: b, open: c.open[side > 0 ? 1 : 0], thread: { from: Math.min(s, e), to: Math.max(s, e) } }];
    }
    return c.segments.some((s) => Math.min(...s.r) < d / 2 - EPS && s.surface === 'cylinder') ? [{ from: a, to: b, open: false }] : [{ from: a, to: b, open: c.open[side > 0 ? 1 : 0] }];
  });
}

/** How many of its own diameters a screw goes on over nothing, to the next hole. As far as from one side of a fork to the other, and not from one wall of a box to the opposite one. */
const ACROSS = 5;
/**
 * The length for a screw: the shortest that's a whole diameter in its thread and no longer than the thread is, or that
 * reaches through everything and a nut, with a turn of thread to spare. Everything is what has a hole on its line, over
 * the gaps between them too, as from one side of a fork through what's in it to the other. Null where neither can be told,
 * as where the hole ends at solid material, which `blocked` tells.
 */
export function lengthFor(lengths: number[], size: string, along: Along[], blocked: (at: number) => boolean): { length: number; words: string } | null {
  const { d, pitch } = THREADS[size], left = [...along].sort((a, b) => a.from - b.from);
  const through = (reach: number) => {
    if (!(reach > 0) || blocked(reach + 0.05)) return null;
    const nut = TABLES.iso4032[size].m, length = lengths.find((l) => l >= reach + nut + pitch - EPS);
    return length === undefined ? null : { length, words: `through ${mm(reach)} mm, and a nut` };
  };
  /** Whether nothing solid is on the line from one place to another. */
  const clear = (from: number, to: number) => { for (let t = from + 0.05; t < to; t += 0.5) if (blocked(t)) return false; return true; };
  let reach = 0, near: ReturnType<typeof through> = null;
  while (left.length) {
    const next = left.shift()!;
    if (next.to <= reach + EPS && !next.thread) continue;
    if (next.from > reach + 0.1) {
      // What's on this side of the gap can be all there is to it, if it can't go on past it.
      const far = !(reach > 0) || next.from - reach > ACROSS * d || !clear(reach, next.from);
      near = through(reach) ?? near;
      if (far) return near;
    }
    if (next.thread) {
      const { from, to } = next.thread, blind = !next.open;
      const length = lengths.find((l) => l >= from + d - EPS && (!blind || l <= to + EPS));
      return length === undefined ? near : { length, words: `${mm(Math.min(length, to) - Math.max(0, from))} mm of it in the ${size} thread` };
    }
    if (!next.open) return near;
    reach = Math.max(reach, next.to);
  }
  return through(reach) ?? near;
}

/** Whether a point is in a part's material, by how often a line from it goes through its mesh. */
export function isInside(part: PartMesh, p: V3): boolean {
  if (p.some((v, k) => v < part.min[k] || v > part.max[k])) return false;
  // A direction that runs along no edge a part is likely to have.
  const d = normalize([0.5773, 0.3137, 0.7539]);
  let n = 0;
  const P = part.positions, I = part.indices, vertex = (i: number): V3 => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
  for (let t = 0; t < I.length; t += 3) {
    const a = vertex(I[t]), e1 = sub(vertex(I[t + 1]), a), e2 = sub(vertex(I[t + 2]), a), h = cross(d, e2), det = dot(e1, h);
    if (Math.abs(det) < 1e-12) continue;
    const s = sub(p, a), u = dot(s, h) / det, q = cross(s, e1), v = dot(d, q) / det;
    if (u >= 0 && v >= 0 && u + v <= 1 && dot(e2, q) / det > 0) n++;
  }
  return n % 2 === 1;
}
