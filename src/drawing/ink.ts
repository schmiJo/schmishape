import { base64Bytes } from '../files';
import type { V2 } from './place';

/**
 * What the app draws on a sheet itself, beside what the kernel lays out: a parts list and its balloons. It's lines, circles
 * and texts in millimetres from the sheet's bottom left, written into each of the kernel's files as that format's own.
 */
export interface Ink {
  lines: { pen: 'thin' | 'frame'; points: V2[] }[];
  circles: { at: V2; radius: number }[];
  /** Filled round, at the end of a leader. */
  dots: { at: V2; radius: number }[];
  /** `at` is the left end of its foot, and `height` its capitals', as the kernel's are. */
  texts: { at: V2; height: number; text: string }[];
}
export const noInk = (): Ink => ({ lines: [], circles: [], dots: [], texts: [] });
export const anyInk = (i: Ink) => !!(i.lines.length || i.circles.length || i.dots.length || i.texts.length);

/** Helvetica's own widths, in thousandths of its size, from a space to a tilde. The files are in it, or in one as wide. */
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
/** How wide a text is, in millimetres. An umlaut is as wide as its letter. */
export const textWidth = (text: string, height: number) => ([...text].reduce((n, c) => n + (WIDTHS[(c.normalize('NFD').codePointAt(0) ?? 0) - 32] ?? 611), 0) / 1000) * (height / 0.72);

const n3 = (x: number) => String(Number(x.toFixed(3)) || 0);
const PEN = { thin: 0.25, frame: 0.7 }, LAYER = { thin: 'THIN', frame: 'FRAME' };
/** The least a quarter circle's curve needs to look round, as every PDF writer has it. */
const ROUND = 0.5522847498;

/** How the kernel writes a text in each format. */
export interface Written { svg: (s: string) => string; pdf: (s: string) => string; dxf: (s: string) => string }

function inSvg(ink: Ink, height: number, said: Written) {
  const y = (v: number) => n3(height - v), out = ['<g fill="none" stroke="black" stroke-linecap="round" stroke-linejoin="round">'];
  for (const l of ink.lines) out.push(`<polyline points="${l.points.map((p) => `${n3(p[0])},${y(p[1])}`).join(' ')}" stroke-width="${PEN[l.pen]}"/>`);
  for (const c of ink.circles) out.push(`<circle cx="${n3(c.at[0])}" cy="${y(c.at[1])}" r="${n3(c.radius)}" stroke-width="${PEN.thin}"/>`);
  out.push('</g>', '<g fill="black" stroke="none">');
  for (const c of ink.dots) out.push(`<circle cx="${n3(c.at[0])}" cy="${y(c.at[1])}" r="${n3(c.radius)}"/>`);
  out.push('</g>', '<g font-family="Helvetica, Arial, sans-serif" fill="black">');
  for (const t of ink.texts) out.push(`<text x="${n3(t.at[0])}" y="${y(t.at[1])}" font-size="${n3(t.height / 0.72)}">${said.svg(t.text)}</text>`);
  return `${out.join('\n')}\n</g>\n`;
}

function inPdf(ink: Ink, said: Written) {
  const pt = (x: number) => n3((x * 72) / 25.4), at = ([x, y]: V2) => `${pt(x)} ${pt(y)}`, out = ['[] 0 d'];
  for (const l of ink.lines) out.push(`${pt(PEN[l.pen])} w`, ...l.points.map((p, i) => `${at(p)} ${i ? 'l' : 'm'}`), 'S');
  const round = ({ at: [x, y], radius: r }: { at: V2; radius: number }) => {
    const k = r * ROUND, curve = (...p: V2[]) => `${p.map(at).join(' ')} c`;
    return [`${at([x + r, y])} m`, curve([x + r, y + k], [x + k, y + r], [x, y + r]), curve([x - k, y + r], [x - r, y + k], [x - r, y]), curve([x - r, y - k], [x - k, y - r], [x, y - r]), curve([x + k, y - r], [x + r, y - k], [x + r, y])];
  };
  out.push(`${pt(PEN.thin)} w`);
  for (const c of ink.circles) out.push(...round(c), 'S');
  for (const c of ink.dots) out.push(...round(c), 'f');
  for (const t of ink.texts) out.push(`BT /F1 ${pt(t.height / 0.72)} Tf 1 0 0 1 ${at(t.at)} Tm (${said.pdf(t.text)}) Tj ET`);
  return `${out.join('\n')}\n`;
}

function inDxf(ink: Ink, said: Written) {
  const out: (string | number)[] = [], at = (k: number, [x, y]: V2) => out.push(10 + k, n3(x), 20 + k, n3(y), 30 + k, 0);
  for (const l of ink.lines) l.points.slice(1).forEach((p, i) => { out.push(0, 'LINE', 8, LAYER[l.pen]); at(0, l.points[i]); at(1, p); });
  for (const c of ink.circles) { out.push(0, 'CIRCLE', 8, LAYER.thin); at(0, c.at); out.push(40, n3(c.radius)); }
  // R12 fills only shapes of four corners, the last two the other way round.
  for (const c of ink.dots) {
    const p = Array.from({ length: 12 }, (_, i) => [c.at[0] + c.radius * Math.cos((i * Math.PI) / 6), c.at[1] + c.radius * Math.sin((i * Math.PI) / 6)] as V2);
    for (let i = 1; i < 11; i += 2) { out.push(0, 'SOLID', 8, LAYER.thin); [p[0], p[i], p[i + 2] ?? p[11], p[i + 1]].forEach((q, k) => at(k, q)); }
  }
  for (const t of ink.texts) { out.push(0, 'TEXT', 8, 'TEXT'); at(0, t.at); out.push(40, n3(t.height), 1, said.dxf(t.text)); }
  return `${out.join('\n')}\n`;
}

/** Puts something in just before the last place a mark is. */
function before(text: string, mark: string, more: string) {
  const at = text.lastIndexOf(mark);
  if (at < 0) throw new Error('The sheet isn\'t written as it was, so the parts list can\'t be put on it.');
  return text.slice(0, at) + more + text.slice(at);
}

export const svgWith = (svg: string, height: number, ink: Ink, said: Written) => (anyInk(ink) ? before(svg, '</svg>', inSvg(ink, height, said)) : svg);
export const dxfWith = (dxf: string, ink: Ink, said: Written) => (anyInk(ink) ? before(dxf, '0\nENDSEC\n0\nEOF', inDxf(ink, said)) : dxf);
/** On a PDF's bytes as characters. Its table of places has to be made again afterwards. */
export const pdfWith = (pdf: string, ink: Ink, said: Written) => (anyInk(ink) ? before(pdf, 'endstream', inPdf(ink, said)) : pdf);
export const characters = (base64: string) => Array.from(base64Bytes(base64), (c) => String.fromCharCode(c)).join('');
