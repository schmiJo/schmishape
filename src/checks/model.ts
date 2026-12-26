/**
 * Promises: what has to hold in a document, said once and checked after every change. Each is kept with the tab it's
 * about, a Part Studio's in its app data and an assembly's beside its mates, so undo, versions, files and a duplicated tab
 * have it with the rest. This file has what one is and what makes it hold. It's pure, so a test can check it without the app.
 */
type Value = number | string;

export type CheckKind = 'measure' | 'size' | 'volume' | 'mass' | 'wall' | 'gap' | 'collisions';
/** A face by its key, or an edge by its selection, as features name them. */
export type Thing = { face: string } | { edge: unknown };
/** A joint's way, from limit to limit if it isn't said, or the way between two named positions, by their ids. */
export type Over = { mate: string; along: 'turn' | 'travel'; from?: Value; to?: Value; places: number } | { mate?: undefined; from: string; to: string; places: number };

export interface CheckData {
  id: string;
  name: string;
  kind: CheckKind;
  /** The least and the most it may be: numbers, or expressions of the variables. */
  least?: Value;
  most?: Value;
  /** For a size, the most along X, Y and Z, with null for any. */
  box?: (Value | null)[];
  /** For a measure, one or two things, and which of what the Measure tool says of them, by its label. */
  things?: Thing[];
  what?: string;
  /** For a size, volume, mass or wall in a Part Studio, the kernel's name of the part. All of them if it's left out. */
  body?: string;
  /** For a wall, that narrow tips, as of teeth, don't matter. */
  tips?: 'any';
  /** For a gap, the instances on either side. A pattern's copies go with their instances. */
  a?: string[];
  b?: string[];
  /** For collisions, pairs of instances that may be in the same place, such as a pin pressed into its hole. */
  except?: [string, string][];
  /** Where the parts are, if it's left out. */
  over?: Over;
}

export const KIND_NAMES: Record<CheckKind, string> = { measure: 'Measure', size: 'Outer size', volume: 'Volume', mass: 'Mass', wall: 'Thinnest wall', gap: 'Smallest gap', collisions: 'No collisions' };
export const KINDS_IN: Record<'part-studio' | 'assembly', CheckKind[]> = { 'part-studio': ['measure', 'size', 'volume', 'mass', 'wall'], assembly: ['gap', 'collisions', 'mass'] };

/** What was found: it holds, it's broken, or it can't be told, which is never taken for holding. */
export interface Verdict {
  state: 'holds' | 'broken' | 'unsure';
  /** What it is now, short, for the row. */
  now?: string;
  /** What's wrong, or why it can't be told, in a sentence. */
  why?: string;
  /** Where: the instances, and the place on the way as the joints have it, with where every part is there. */
  instances?: string[];
  at?: string;
  poses?: Map<string, { p: [number, number, number]; q: [number, number, number, number] }>;
  /** What was measured, for a search to go by: its number, or a size's along each axis. */
  value?: Between;
  sizes?: Between[];
  /** If it's broken, how far it is from holding, as a share of what's asked: 0.1 is a tenth too much. */
  by?: number;
  /** How much its limits leave, by the same measure, and less than 0 where it's past them. */
  room?: number;
  /** What was left out of it, to be told whatever it found. */
  note?: string;
  /** Pairs found in the same place, for letting them be. */
  pairs?: [string, string][];
}

/** A size that's somewhere between two numbers. */
export interface Between { least: number; most: number }

/** Whether something between two numbers is within limits. What's left over by rounding, `slack`, is let go. */
export function judge(v: Between, least: number | null, most: number | null, slack: number): Verdict['state'] {
  const lo = (least ?? -Infinity) - slack, hi = (most ?? Infinity) + slack;
  if (!(v.least <= v.most)) return 'unsure';
  if (v.most < lo || v.least > hi) return 'broken';
  return v.least >= lo && v.most <= hi ? 'holds' : 'unsure';
}

/** How far something is past its limits, as a share of them. */
export const past = (v: Between, least: number | null, most: number | null) => Math.max(0, -room(v, least, most));
/** How much something has left to its limits, as a share of them: less than 0 if it's past one. */
export function room(v: Between, least: number | null, most: number | null) {
  const by = (limit: number, left: number) => left / Math.max(Math.abs(limit), Math.abs(v.least), 1e-9);
  return Math.min(least === null ? Infinity : by(least, v.most - least), most === null ? Infinity : by(most, most - v.least));
}

export const num = (v: number) => String(Number(v.toFixed(3)));
/** "2.4 mm", or "0.047 ± 0.016 mm" when it isn't known closely. */
export function amount({ least, most }: Between, unit: string) {
  const off = (most - least) / 2;
  return `${num((least + most) / 2)}${off >= 5e-4 ? ` ± ${num(off)}` : ''}${unit}`;
}
export function limitWords(least: number | null, most: number | null, unit: string) {
  if (least !== null && most !== null) return `from ${num(least)} to ${num(most)}${unit}`;
  return least !== null ? `at least ${num(least)}${unit}` : `at most ${num(most ?? 0)}${unit}`;
}

/** The checks a Part Studio's or an assembly's text has. */
export function checksIn(data: any): CheckData[] {
  const list = data?.app?.checks ?? data?.checks;
  return Array.isArray(list) ? list.filter((c) => typeof c?.id === 'string' && Object.hasOwn(KIND_NAMES, c.kind)) : [];
}
