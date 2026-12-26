/**
 * The colors of a wall's thickness. Pure, so that the view's shader, the legend and a test all go by the same ones.
 *
 * Under the limit it's yellow to red, and from it on dark to light blue, with a hard step between the two: blue against
 * yellow and red is told apart by those who can't tell red from green as well. What's no wall is grey.
 */
type RGB = [number, number, number];
/** At nothing, just under the limit, at the limit, and at the thick end. */
export interface Tones { none: RGB; under: RGB; over: RGB; thick: RGB }
const hex = (s: string): RGB => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as RGB;
export const TONES: { light: Tones; dark: Tones } = {
  light: { none: hex('#a81414'), under: hex('#ffa200'), over: hex('#1c569c'), thick: hex('#8fc4f2') },
  dark: { none: hex('#d62a1e'), under: hex('#ffb61e'), over: hex('#7cc0ff'), thick: hex('#1f4f86') },
};
/** The share of the legend that's under the limit. */
export const UNDER = 0.3;

const mix = (a: RGB, b: RGB, t: number) => a.map((v, i) => v + (b[i] - v) * t) as RGB;
/** The color of a thickness, up to `top`, from where on it's all the same. */
export function toneOf(t: Tones, mm: number, limit: number, top: number): RGB {
  return mm < limit ? mix(t.none, t.under, Math.max(0, mm) / limit) : mix(t.over, t.thick, Math.min(1, Math.log(mm / limit) / Math.log(top / limit)));
}
/** Where a thickness is on the legend, from 0 to 1: what's over the limit goes by its logarithm, as from 1 to 2 mm matters more than from 21 to 22. */
export const placeOf = (mm: number, limit: number, top: number) => (mm < limit ? (Math.max(0, mm) / limit) * UNDER : UNDER + (1 - UNDER) * Math.min(1, Math.log(mm / limit) / Math.log(top / limit)));

const ROUND = [1, 1.5, 2, 3, 4, 5, 6, 8, 10];
/** The next round number from `v` on. */
export function roundUp(v: number) {
  const ten = 10 ** Math.floor(Math.log10(v));
  return Number(((ROUND.find((r) => r * ten >= v * (1 - 1e-9)) ?? 10) * ten).toPrecision(3));
}
/** The thick end of the scale: a round number that most of the walls are under, well over the limit but not so far that what's near it all looks the same. */
export const topOf = (limit: number, mostly: number) => roundUp(Math.max(limit * 3, Math.min(limit * 10, mostly)));
/** The numbers under the legend: the limit, both ends, and round ones between that have room. */
export function ticksOf(limit: number, top: number): number[] {
  const out = [0, limit, top], room = (v: number) => out.every((o) => Math.abs(placeOf(o, limit, top) - placeOf(v, limit, top)) > 0.13);
  for (const by of [[1, 2, 5], [3, 1.5, 4, 6, 8]]) for (let ten = 10 ** Math.floor(Math.log10(limit)); ten <= top; ten *= 10) for (const r of by) { const v = Number((r * ten).toPrecision(3)); if (v > limit && v < top && room(v)) out.push(v); }
  return out.sort((a, b) => a - b);
}
