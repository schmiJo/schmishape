import type { HoleInfo } from '../store/doc';
import { length, sub } from '../viewport/math';
import { knownPlace, level, parallel, sightOf, type Hole, type Model } from './follow';
import { instanceOf } from './views';
import type { DrawingDim, DrawingView, KernelDrawing } from './store';

/**
 * What a drawing says of the holes that hole features made, from what the kernel knows of each: a tapped one by its thread,
 * as in 4× M5, where its circle alone would only say the drill's size. A text someone typed wins, and is held against the hole.
 */

/** The coarse pitches, which a thread's size stands for by itself. */
const COARSE: Record<string, number> = { 'M1.6': 0.35, M2: 0.4, 'M2.5': 0.45, M3: 0.5, M4: 0.7, M5: 0.8, M6: 1, M8: 1.25, M10: 1.5, M12: 1.75, M14: 2, M16: 2, M20: 2.5, M24: 3, M30: 3.5, M36: 4 };
/** As German sheets write a number, with a comma. */
const comma = (s: string) => s.replace(/(\d)\.(?=\d)/g, '$1,');
const plain = (x: number) => String(Number(x.toFixed(2)));
const N = '(\\d+(?:[.,]\\d+)?)';
const numbers = (s: string, r: string) => [...s.matchAll(new RegExp(r, 'g'))].map((x) => x[1]);

/** A hole's screw size, tapped or for clearance, if it was made by one. */
const sizeOf = (h: HoleInfo) => h.thread?.size ?? /^(.+?) clearance\b/.exec(h.callout)?.[1];
/** The hole a diameter names, if a hole feature made it. */
const holeOf = (d: Pick<DrawingDim, 'type' | 'near'>, m: Model): Hole | undefined => {
  if (d.type !== 'diameter' || !d.near || Array.isArray(d.near) || !('face' in d.near)) return undefined;
  const { face, instance } = d.near, id = instanceOf(instance);
  return m.holes.find((h) => h.round.key === face && (m.named ? id === undefined : h.round.piece.id === id));
};
/** The holes like one: the same feature's, on the same part, going the same way and with the same said of them. */
const likeIt = (h: Hole, m: Model) => m.holes.filter((x) => x.info.feature === h.info.feature && x.round.piece === h.round.piece && x.info.callout === h.info.callout && parallel(x.round.axis, h.round.axis));

/**
 * The kernel's callout in its parts: the hole itself, which goes through or so deep, and the wider place it starts with, if
 * it does, as in "\u23003.4 through, counterbore \u23006.5 9 deep". Each has a depth of its own.
 */
function partsOf(h: HoleInfo) {
  const at = h.callout.search(/, (?:counter|spot face)/), bore = at < 0 ? h.callout : h.callout.slice(0, at), top = at < 0 ? '' : h.callout.slice(at + 2).split(', ')[0];
  return { through: !/\u2300[\d.]+ [\d.]+ deep/.test(bore), depths: numbers(bore, `${N} deep`), deep: /\u2300[\d.]+ ([\d.]+) deep/.exec(bore)?.[1], top, topDepths: numbers(top, `${N} deep`), topWide: /\u2300([\d.]+)/.exec(top)?.[1] };
}
/** The wider places a hole can start with, as German sheets call them. */
const TOPS: [RegExp, string][] = [[/^counterbore/, 'Zylindersenkung'], [/^countersink/, 'Kegelsenkung'], [/^spot face/, 'Anspiegelung'], [/^counterdrill/, 'Stufenbohrung']];

/** What the sheet says at a tapped or a clearance hole, with <> for the number it measures, or nothing for any other. */
export function sayHole(h: HoleInfo, count: number, german: boolean): string | undefined {
  if (!sizeOf(h)) return undefined;
  const t = h.thread, coarse = !t || !/^M[\d.]+$/.test(t.size) || Math.abs((COARSE[t.size] ?? 0) - t.pitch) < 1e-6;
  const p = partsOf(h), deep = t ? (typeof t.depth === 'number' ? plain(t.depth) : undefined) : p.deep;
  // A through hole's only said to be one where there's another depth it could be mistaken to have.
  const goes = deep ? `, ${deep} ${german ? 'tief' : 'deep'}` : p.top && p.through ? ` ${german ? 'durchgehend' : 'through'}` : '';
  const top = german ? TOPS.reduce((x, [word, is]) => x.replace(word, is), p.top).replace(/ deep/g, ' tief') : p.top;
  const said = `${count > 1 ? `${count}\u00d7 ` : ''}${t ? `${t.size}${coarse ? '' : `\u00d7${plain(t.pitch)}`}` : '<>'}${goes}${top ? `, ${top.replace(/\u2300/g, '\u00d8')}` : ''}`;
  return german ? comma(said) : said;
}
/** What a diameter says by itself, if it's on such a hole. */
export function calloutOf(d: DrawingDim, m: Model, german: boolean) {
  const h = d.text === undefined ? holeOf(d, m) : undefined;
  return h && sayHole(h.info, likeIt(h, m).length, german);
}

/**
 * Among the automatic dimensions, the kernel gives each circle its diameter. A tapped hole's is given its thread instead, by a
 * dimension of the app's own there. `scales` is each view's on the sheet, as a hole too small to dimension isn't given one.
 */
export function holeCallouts(d: KernelDrawing, m: Model, views: DrawingView[], scales: Map<number, number>, offsets: Map<string, number>): { key: string; dim: Omit<DrawingDim, 'id'> }[] {
  const out: { key: string; dim: Omit<DrawingDim, 'id'> }[] = [];
  if (!d.auto_dimensions || !m.holes.some((h) => h.info.thread)) return out;
  for (const v of views) {
    const s = ['front', 'back', 'top', 'bottom', 'left', 'right'].includes(v.type) ? sightOf(v, views) : null, scale = scales.get(v.id) ?? Infinity;
    if (!s) continue;
    // Where there's a diameter already.
    const taken = d.dimensions.filter((x) => x.view === v.id && (x.type === 'diameter' || x.type === 'radius') && x.near).flatMap((x) => { const p = knownPlace(m, x.near!); return p ? [level(s, p)] : []; });
    for (const h of m.holes) {
      const { round: r, info } = h, at = level(s, r.from);
      if (!info.thread || !parallel(r.axis, s.frame.toward) || r.radius * scale < 1.5 || taken.some((p) => length(sub(p, at)) < r.radius)) continue;
      taken.push(at);
      const key = `${v.id} ${r.piece.id} ${r.key}`;
      out.push({ key, dim: { view: v.id, type: 'diameter', near: { face: r.key, ...(m.named ? {} : { instance: r.piece.id }) }, text: sayHole(info, 1, d.language === 'de'), offset: offsets.get(key) ?? 5 } });
    }
  }
  return out;
}

const number = (s: string) => Number(s.replace(',', '.'));
/** Whether a typed number is what's measured, to as many places as it was typed with. */
const same = (typed: string, x: number) => Math.abs(number(typed) - x) <= 0.5 * 10 ** -(typed.split(/[.,]/)[1]?.length ?? 0) + 1e-9;

/** A typed text in the pieces that are of the hole itself and of the wider place it starts with, which come after its word or its diameter. */
function saidOf(text: string, wide: string | undefined, value: unknown): { said: string; top: boolean }[] {
  let after = false;
  return text.split(/(?=[\u00d8\u2300\u2205]|counter|c'?bore|spot ?face|(?<![a-z])[a-z]*senkung|anspiegel|stufenbohr)/i).map((said) => {
    after ||= /^(?:counter|c'?bore|spot|[a-z]*senkung|anspiegel|stufenbohr)/i.test(said);
    const d = new RegExp(`^[\\u00d8\\u2300\\u2205] ?${N}`).exec(said)?.[1];
    return { said, top: after || (!!d && !!wide && same(d, Number(wide)) && !(typeof value === 'number' && same(d, value))) };
  });
}

/** What a text someone typed says that isn't so: another thread, size, depth or number of holes than there are, or a number other than the measured one. */
export function typedDoubt(d: DrawingDim, m: Model | null, value: number | string | number[] | undefined): string | undefined {
  if (!d.text) return undefined;
  const text = d.text, h = m ? holeOf(d, m) : undefined;
  if (h) {
    const size = sizeOf(h.info), t = h.info.thread, callout = h.info.callout;
    // The x of "4xM5" isn't a word the M is in the middle of.
    const threads = [...text.matchAll(/(?<![A-WYZa-wyz])M ?(\d+(?:[.,]\d+)?)(?: ?[x\u00d7] ?(\d+(?:[.,]\d+)?))?/g)];
    if (size && threads.length && !threads.some((x) => size === `M${number(x[1])}`)) return `its text says M${threads[0][1]}, and the hole is ${t ? '' : 'for '}${size}`;
    // A small number after the size is a pitch, and any other a length.
    const pitch = t && threads.find((x) => x[2] && number(x[2]) < t.major / 3 && !same(x[2], t.pitch));
    if (pitch) return `its text says a pitch of ${pitch[2]}, and the hole's is ${plain(t.pitch)}`;
    const own = partsOf(h.info), depths = [...own.depths, ...(typeof t?.depth === 'number' ? [String(t.depth)] : [])];
    for (const { said, top } of saidOf(text, own.topWide, value)) {
      const deep = numbers(said, `${N} ?(?:mm )?(?:deep|tief)`), are = top ? own.topDepths : depths;
      if (top && !own.top) continue;
      if (deep.length && !deep.some((x) => are.some((y) => same(x, Number(y))))) return `its text says ${deep[0]} deep, and ${top ? `its ${/^\D+?(?= \u2300)/.exec(own.top)?.[0] ?? 'top'}` : 'the hole'} ${are.length ? `is ${are[0]} deep` : top ? 'has no depth given' : 'goes through'}`;
    }
    const count = /^\s*(\d+) ?[x\u00d7] ?(?=[M<\u00d8\u2300\u2205])/.exec(text)?.[1], alike = m!.holes.filter((x) => x.info.callout === callout).length;
    if (count && Number(count) > alike) return `its text says ${count}\u00d7, and there ${alike > 1 ? `are ${alike} such holes` : 'is one such hole'}`;
  }
  if (typeof value !== 'number' || text.includes('<>')) return undefined;
  if (d.type === 'diameter') {
    const typed = numbers(text, `[\u00d8\u2300\u2205] ?${N}`), known = [value, ...(h ? numbers(h.info.callout, `\u2300${N}`).map(Number) : [])];
    if (typed.length && !typed.some((x) => known.some((y) => same(x, y)))) return `its text says \u00d8${typed[0]}, and it measures \u00d8${plain(value)}`;
  }
  // Only a number, maybe with its tolerance or fit, is a measurement someone wrote themselves.
  const only = new RegExp(`^[(\\u00d8\\u2300\\u2205R\\s]*${N}\\s*(?:mm|\\u00b0)?\\)?(?:\\s*(?:\\u00b1|[+-]|[A-Za-z]{1,2}\\d).*)?$`).exec(text.trim())?.[1];
  if (only && !same(only, value)) return `its text says ${only}, and it measures ${plain(value)}`;
  return undefined;
}
