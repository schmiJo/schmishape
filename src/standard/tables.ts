/**
 * The standard parts there are, with their sizes, in mm. Every number here was read in two places: see README.md. Where a
 * standard gives a least and a most, it's the nominal size, or for a head's diameter and height the most it can be, so
 * that a part drawn round one leaves room for any of them.
 */
export type StandardKind = 'iso4762' | 'iso4017' | 'iso10642' | 'iso4032' | 'iso7089' | 'bearing';
export interface StandardSpec { kind: StandardKind; /** "M5", or a bearing's number such as "608". */ size: string; /** Of a screw. */ length?: number }

const LENGTHS = [2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 80, 90, 100, 110, 120];

/** Thread size: nominal diameter and coarse pitch, ISO 261. */
export const THREADS: Record<string, { d: number; pitch: number }> = {
  M2: { d: 2, pitch: 0.4 }, 'M2.5': { d: 2.5, pitch: 0.45 }, M3: { d: 3, pitch: 0.5 }, M4: { d: 4, pitch: 0.7 }, M5: { d: 5, pitch: 0.8 },
  M6: { d: 6, pitch: 1 }, M8: { d: 8, pitch: 1.25 }, M10: { d: 10, pitch: 1.5 }, M12: { d: 12, pitch: 1.75 },
};

/** Socket head, ISO 4762: head diameter (plain) and height, socket across flats and depth, chamfer of the head's edge, shortest and longest. */
const ISO4762: Record<string, { dk: number; k: number; s: number; t: number; v: number; from: number; to: number }> = {
  M2: { dk: 3.8, k: 2, s: 1.5, t: 1, v: 0.2, from: 3, to: 20 },
  'M2.5': { dk: 4.5, k: 2.5, s: 2, t: 1.1, v: 0.25, from: 4, to: 25 },
  M3: { dk: 5.5, k: 3, s: 2.5, t: 1.3, v: 0.3, from: 5, to: 30 },
  M4: { dk: 7, k: 4, s: 3, t: 2, v: 0.4, from: 6, to: 40 },
  M5: { dk: 8.5, k: 5, s: 4, t: 2.5, v: 0.5, from: 8, to: 50 },
  M6: { dk: 10, k: 6, s: 5, t: 3, v: 0.6, from: 10, to: 60 },
  M8: { dk: 13, k: 8, s: 6, t: 4, v: 0.8, from: 12, to: 80 },
  M10: { dk: 16, k: 10, s: 8, t: 5, v: 1, from: 16, to: 100 },
  M12: { dk: 18, k: 12, s: 10, t: 6, v: 1.2, from: 20, to: 120 },
};
/** Hex head threaded to the head, ISO 4017: head height, across flats, and shortest and longest. */
const ISO4017: Record<string, { k: number; s: number; from: number; to: number }> = {
  M2: { k: 1.4, s: 4, from: 4, to: 20 },
  'M2.5': { k: 1.7, s: 5, from: 5, to: 25 },
  M3: { k: 2, s: 5.5, from: 6, to: 30 },
  M4: { k: 2.8, s: 7, from: 8, to: 40 },
  M5: { k: 3.5, s: 8, from: 10, to: 50 },
  M6: { k: 4, s: 10, from: 12, to: 60 },
  M8: { k: 5.3, s: 13, from: 16, to: 80 },
  M10: { k: 6.4, s: 16, from: 20, to: 100 },
  M12: { k: 7.5, s: 18, from: 25, to: 120 },
};
/** Countersunk 90° with a socket, ISO 10642: the cone's diameter where it would come to an edge, the head's own least, socket across flats and depth. The standard starts at M3. */
const ISO10642: Record<string, { cone: number; dk: number; s: number; t: number; from: number; to: number }> = {
  M3: { cone: 6.72, dk: 5.54, s: 2, t: 1.1, from: 8, to: 30 },
  M4: { cone: 8.96, dk: 7.53, s: 2.5, t: 1.5, from: 8, to: 40 },
  M5: { cone: 11.2, dk: 9.43, s: 3, t: 1.9, from: 8, to: 50 },
  M6: { cone: 13.44, dk: 11.34, s: 4, t: 2.2, from: 8, to: 60 },
  M8: { cone: 17.92, dk: 15.24, s: 5, t: 3, from: 10, to: 80 },
  M10: { cone: 22.4, dk: 19.22, s: 6, t: 3.6, from: 12, to: 100 },
  M12: { cone: 26.88, dk: 23.12, s: 8, t: 4.3, from: 20, to: 100 },
};
/** Hex nut, ISO 4032: height and across flats. */
const ISO4032: Record<string, { m: number; s: number }> = {
  M2: { m: 1.6, s: 4 }, 'M2.5': { m: 2, s: 5 }, M3: { m: 2.4, s: 5.5 }, M4: { m: 3.2, s: 7 }, M5: { m: 4.7, s: 8 }, M6: { m: 5.2, s: 10 }, M8: { m: 6.8, s: 13 }, M10: { m: 8.4, s: 16 }, M12: { m: 10.8, s: 18 },
};
/** Plain washer, ISO 7089: hole, outside and thickness. */
const ISO7089: Record<string, { d1: number; d2: number; h: number }> = {
  M2: { d1: 2.2, d2: 5, h: 0.3 }, 'M2.5': { d1: 2.7, d2: 6, h: 0.5 }, M3: { d1: 3.2, d2: 7, h: 0.5 }, M4: { d1: 4.3, d2: 9, h: 0.8 }, M5: { d1: 5.3, d2: 10, h: 1 }, M6: { d1: 6.4, d2: 12, h: 1.6 }, M8: { d1: 8.4, d2: 16, h: 1.6 }, M10: { d1: 10.5, d2: 20, h: 2 }, M12: { d1: 13, d2: 24, h: 2.5 },
};
/** Deep groove ball bearings: bore, outside, width and the least corner radius. */
const BEARINGS: Record<string, { d: number; D: number; B: number; r: number }> = {
  623: { d: 3, D: 10, B: 4, r: 0.15 }, 624: { d: 4, D: 13, B: 5, r: 0.2 }, 625: { d: 5, D: 16, B: 5, r: 0.3 }, 626: { d: 6, D: 19, B: 6, r: 0.3 }, 608: { d: 8, D: 22, B: 7, r: 0.3 },
  6000: { d: 10, D: 26, B: 8, r: 0.3 }, 6001: { d: 12, D: 28, B: 8, r: 0.3 }, 6002: { d: 15, D: 32, B: 9, r: 0.3 }, 6003: { d: 17, D: 35, B: 10, r: 0.3 }, 6004: { d: 20, D: 42, B: 12, r: 0.6 }, 6005: { d: 25, D: 47, B: 12, r: 0.6 }, 6006: { d: 30, D: 55, B: 13, r: 1 },
  6200: { d: 10, D: 30, B: 9, r: 0.6 }, 6201: { d: 12, D: 32, B: 10, r: 0.6 }, 6202: { d: 15, D: 35, B: 11, r: 0.6 }, 6203: { d: 17, D: 40, B: 12, r: 0.6 }, 6204: { d: 20, D: 47, B: 14, r: 1 }, 6205: { d: 25, D: 52, B: 15, r: 1 }, 6206: { d: 30, D: 62, B: 16, r: 1 },
  6800: { d: 10, D: 19, B: 5, r: 0.3 }, 6801: { d: 12, D: 21, B: 5, r: 0.3 }, 6802: { d: 15, D: 24, B: 5, r: 0.3 }, 6803: { d: 17, D: 26, B: 5, r: 0.3 }, 6804: { d: 20, D: 32, B: 7, r: 0.3 }, 6805: { d: 25, D: 37, B: 7, r: 0.3 }, 6806: { d: 30, D: 42, B: 7, r: 0.3 },
};
/** In the order they're listed, as an object puts numbers in theirs. */
const BEARING_SIZES = ['623', '624', '625', '626', '608', '6000', '6001', '6002', '6003', '6004', '6005', '6006', '6200', '6201', '6202', '6203', '6204', '6205', '6206', '6800', '6801', '6802', '6803', '6804', '6805', '6806'];

export const TABLES = { iso4762: ISO4762, iso4017: ISO4017, iso10642: ISO10642, iso4032: ISO4032, iso7089: ISO7089, bearing: BEARINGS };
export const KINDS: { kind: StandardKind; /** What it's called. */ name: string; standard: string; group: string }[] = [
  { kind: 'iso4762', name: 'Socket head screw', standard: 'ISO 4762', group: 'Screws' },
  { kind: 'iso4017', name: 'Hex head screw', standard: 'ISO 4017', group: 'Screws' },
  { kind: 'iso10642', name: 'Countersunk screw', standard: 'ISO 10642', group: 'Screws' },
  { kind: 'iso4032', name: 'Hex nut', standard: 'ISO 4032', group: 'Nuts and washers' },
  { kind: 'iso7089', name: 'Washer', standard: 'ISO 7089', group: 'Nuts and washers' },
  { kind: 'bearing', name: 'Deep groove ball bearing', standard: '', group: 'Bearings' },
];
export const kindOf = (kind: StandardKind) => KINDS.find((k) => k.kind === kind)!;
export const isScrew = (kind: StandardKind) => kindOf(kind).group === 'Screws';
export const sizesOf = (kind: StandardKind): string[] => (kind === 'bearing' ? BEARING_SIZES : Object.keys(TABLES[kind]));
export function lengthsOf(kind: StandardKind, size: string): number[] {
  if (!isScrew(kind)) return [];
  const row = (TABLES[kind] as Record<string, { from: number; to: number }>)[size];
  return row ? LENGTHS.filter((l) => l >= row.from && l <= row.to) : [];
}

/** Why there's no such part, or null. */
export function specProblem(s: { kind: StandardKind; size: string; length?: number }): string | null {
  const sizes = sizesOf(s.kind), k = kindOf(s.kind);
  if (!sizes.includes(s.size)) return `There’s no ${k.name.toLowerCase()} ${s.size} here. Its sizes are ${sizes.join(', ')}.`;
  const lengths = lengthsOf(s.kind, s.size);
  if (!lengths.length) return s.length === undefined ? null : `A ${k.name.toLowerCase()} has no length.`;
  return s.length !== undefined && lengths.includes(s.length) ? null : `${k.standard} ${s.size} comes in lengths ${lengths.join(', ')}${s.length === undefined ? '' : `, not ${s.length}`}.`;
}

/** "ISO 4762 M5×16", or "Bearing 608": its tab's name, and what it's called in lists where room is short. */
export const shortName = (s: StandardSpec) => (s.kind === 'bearing' ? `Bearing ${s.size}` : `${kindOf(s.kind).standard} ${s.size}${s.length === undefined ? '' : `×${s.length}`}`);
/** "Socket head screw ISO 4762 M5×16", as the parts list has it. */
export const fullName = (s: StandardSpec) => (s.kind === 'bearing' ? `Deep groove ball bearing ${s.size}` : `${kindOf(s.kind).name} ${shortName(s)}`);
export const sameSpec = (a: StandardSpec, b: StandardSpec) => a.kind === b.kind && a.size === b.size && a.length === b.length;

/** Its main sizes, by the letters its standard uses, for the picker and for Claude. */
export function mainSizes(s: StandardSpec): { letter: string; what: string; value: number }[] {
  const row = (TABLES[s.kind] as Record<string, Record<string, number>>)[s.size], x = (letter: string, what: string, value: number) => ({ letter, what, value });
  if (s.kind === 'iso4762') return [x('dk', 'Head ⌀', row.dk), x('k', 'Head height', row.k), x('s', 'Hex key', row.s)];
  if (s.kind === 'iso4017') return [x('s', 'Across flats', row.s), x('k', 'Head height', row.k)];
  if (s.kind === 'iso10642') return [x('dk', 'Head ⌀', row.dk), x('k', 'Head height', headHeight(s.size)), x('s', 'Hex key', row.s)];
  if (s.kind === 'iso4032') return [x('s', 'Across flats', row.s), x('m', 'Height', row.m)];
  if (s.kind === 'iso7089') return [x('d1', 'Hole ⌀', row.d1), x('d2', 'Outside ⌀', row.d2), x('h', 'Thickness', row.h)];
  return [x('d', 'Bore ⌀', row.d), x('D', 'Outside ⌀', row.D), x('B', 'Width', row.B)];
}
/** A countersunk head's height, which its cone and the thread give. */
export const headHeight = (size: string) => Math.round((ISO10642[size].cone - THREADS[size].d) * 500) / 1000;
/** A nut's bore, the thread's basic minor diameter by ISO 724. */
export const minorDiameter = (size: string) => Math.round((THREADS[size].d - 1.082532 * THREADS[size].pitch) * 1000) / 1000;
