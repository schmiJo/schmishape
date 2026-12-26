import type { InstanceData } from '../assembly/model';
import { standardOf } from './parts';
import { isScrew, kindOf, lengthsOf, sameSpec, shortName, sizesOf, TABLES, THREADS, type StandardKind, type StandardSpec } from './tables';

/**
 * A standard part's size given by expressions of the shared variables: a screw's by its thread and length, a bearing's by
 * its bore and what's round it. An instance has the expressions under `typed`, what they came to under `wants`, and the size
 * a person had picked under `picked`. It follows them to the size that's made with just those numbers. If there's none it
 * keeps the one it had, which is said: nobody asked for another.
 */
export type SizeKey = 'thread' | 'length' | 'bore' | 'outside' | 'width';
export const SIZE_WORDS: Record<SizeKey, string> = { thread: 'Thread', length: 'Length', bore: 'Bore', outside: 'Outside', width: 'Width' };
/** What a kind's size can go by. */
export const sizedBy = (kind: StandardKind): SizeKey[] => (kind === 'bearing' ? ['bore', 'outside', 'width'] : isScrew(kind) ? ['thread', 'length'] : ['thread']);
const numberOf = (kind: StandardKind, size: string, k: SizeKey) => (kind === 'bearing' ? TABLES.bearing[size][k === 'bore' ? 'd' : k === 'outside' ? 'D' : 'B'] : THREADS[size].d);
/** One of a part's own numbers, as an expression would have to come to. */
export const sizeNumber = (s: StandardSpec, k: SizeKey) => (k === 'length' ? s.length ?? 0 : numberOf(s.kind, s.size, k));

/** Bearings whose numbers start the same are made alike: 6000 and 6001, or 608, 624 and 6200. */
const series = (size: string) => size.slice(0, 2);
const NEAR = 1e-3, close = (a: number, b: number) => Math.abs(a - b) < NEAR;
const mm = (v: number) => String(Math.round(v * 1000) / 1000 + 0);
export const sizeWords = (s: StandardSpec) => (s.kind === 'bearing' ? `${s.size} (${(['bore', 'outside', 'width'] as const).map((k) => numberOf(s.kind, s.size, k)).join(' × ')})` : `${s.size}${s.length === undefined ? '' : `×${s.length}`}`);

export type Fit = { spec: StandardSpec } | { why: string; nearest: StandardSpec[] };
/** The size with these numbers, whatever its length. Among several it's the one in `pick`, or else the only one of its series. */
export function sizeAcross(pick: Pick<StandardSpec, 'kind' | 'size'>, wants: Partial<Record<SizeKey, number>>): { size: string } | { why: string; nearest: string[] } {
  const { kind } = pick, keys = sizedBy(kind).filter((k) => k !== 'length' && wants[k] !== undefined), all = sizesOf(kind);
  if (!keys.length) return { size: pick.size };
  const fits = all.filter((s) => keys.every((k) => close(numberOf(kind, s, k), wants[k]!))), alike = fits.filter((s) => series(s) === series(pick.size));
  if (fits.includes(pick.size)) return { size: pick.size };
  if (kind === 'bearing' && alike.length === 1) return { size: alike[0] };
  if (fits.length === 1) return { size: fits[0] };
  const numbers = kind === 'bearing' ? keys.map((k) => `${mm(wants[k]!)} mm ${{ thread: '', length: '', bore: 'inside', outside: 'outside', width: 'wide' }[k]}`).join(' and ') : `M${mm(wants.thread!)}`;
  if (fits.length) return { why: `Several are ${numbers}, and it can’t be told which.`, nearest: fits };
  // By how far off all the numbers are together.
  const off = (size: string) => Math.hypot(...keys.map((k) => numberOf(kind, size, k) - wants[k]!));
  return { why: `No ${kind === 'bearing' ? 'bearing' : kindOf(kind).name.toLowerCase()} here is ${numbers}.`, nearest: [...all].sort((a, b) => off(a) - off(b)).slice(0, 2) };
}
/** The part that has these numbers. What they leave open is as in `pick`. */
export function sizeFor(pick: StandardSpec, wants: Partial<Record<SizeKey, number>>): Fit {
  const { kind } = pick, across = sizeAcross(pick, wants), to = wants.length ?? pick.length ?? 0;
  if ('why' in across) return { why: across.why, nearest: across.nearest.map((size) => { const l = lengthsOf(kind, size); return { kind, size, ...(l.length ? { length: l.reduce((a, b) => (Math.abs(b - to) < Math.abs(a - to) ? b : a)) } : {}) }; }) };
  const { size } = across, lengths = lengthsOf(kind, size);
  if (!lengths.length) return { spec: { kind, size } };
  const length = lengths.find((l) => close(l, to));
  if (length !== undefined) return { spec: { kind, size, length } };
  const beside = [[...lengths].reverse().find((l) => l < to), lengths.find((l) => l > to)].filter((l) => l !== undefined);
  return { why: `${kindOf(kind).standard} ${size} isn’t made ${mm(to)} mm long.`, nearest: beside.map((length) => ({ kind, size, length })) };
}
/** Why there's none, with what there is. */
export const fitWords = (f: { why: string; nearest: StandardSpec[] }) => `${f.why}${f.nearest.length ? ` ${/^Several/.test(f.why) ? 'They are' : f.nearest.length > 1 ? 'The nearest are' : 'The nearest is'} ${f.nearest.map(sizeWords).join(' and ')}` : ''}`;

export interface Sizing { typed?: Record<string, string>; wants?: Partial<Record<SizeKey, number>>; picked?: { size: string; length?: number } }
/** What an instance's size should be by its expressions, or null if it has none or isn't a standard part. */
export function wantedSize(i: InstanceData): { is: StandardSpec; fit: Fit } | null {
  const is = i.typed && standardOf(i.tab);
  return is ? { is, fit: sizeFor({ ...is, ...i.picked }, i.wants ?? {}) } : null;
}
/** The other size it's to have now, if there's one. */
export function nextSize(i: InstanceData): StandardSpec | null {
  const w = wantedSize(i);
  return w && 'spec' in w.fit && !sameSpec(w.is, w.fit.spec) ? w.fit.spec : null;
}
/** Why an instance hasn't the size its expressions ask for, and which sizes come nearest. `untold` has expressions that can't be worked out. */
export function sizeTrouble(i: InstanceData, untold?: ReadonlyMap<string, string>): { why: string; nearest: string[] } | null {
  const w = wantedSize(i);
  if (!w) return null;
  const still = `It stays ${sizeWords(w.is).split(' ')[0]}.`, lost = Object.values(i.typed!).find((e) => untold?.has(e));
  if (lost) return { why: `“${lost}” can’t be worked out. ${still} ${untold!.get(lost)}`, nearest: [] };
  if ('spec' in w.fit) return sameSpec(w.is, w.fit.spec) ? null : { why: `${shortName(w.fit.spec)} couldn’t be made. ${still}`, nearest: [] };
  const by = Object.values(i.typed!).map((e) => `“${e}”`), near = w.fit.nearest.map(sizeWords);
  return { why: `${w.fit.why.replace(/\.$/, '')}, as ${by.join(' and ')} ${by.length > 1 ? 'ask' : 'asks'} for. ${near.length ? `${/^Several/.test(w.fit.why) ? 'They are' : 'Nearest are'} ${near.join(' and ')}. ` : ''}${still}`, nearest: w.fit.nearest.map((s) => (s.kind === 'bearing' || s.length === undefined ? s.size : `${s.size}×${s.length}`)) };
}
