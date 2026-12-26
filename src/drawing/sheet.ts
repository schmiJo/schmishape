import { dot, type V3 } from '../viewport/math';
import type { Laid } from './follow';
import { anyInk, characters, dxfWith, pdfWith, svgWith, type Ink, type Written } from './ink';
import { toSheet, type PlacedView, type V2 } from './place';

/**
 * The texts on a sheet: which dimension each belongs to, what a file of it says where that's another than the kernel wrote,
 * and what lies over something else or past the sheet.
 */

/** One text of the sheet, in the order the kernel writes them. `said` is the kernel's, and `shown` what the sheet has instead. */
export interface SheetText { at: V2; height: number; angle: number; said: string; shown: string; dim?: number; block?: boolean }

const TEXT = /<text x="([^"]*)" y="([^"]*)" font-size="([^"]*)" transform="rotate\(([^ ]*) [^>]*>([^<]*)<\/text>/g;
const read = (s: string) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&');
const written = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
/** What the sheet says beside what may be out of date, so that a print says it too. */
export const CHECK = '(check)';
/** Private characters, one a dimension, on a line of their own under its text, to find it again in the SVG. */
export const TAG = 0xe000;

/**
 * Reads the texts out of the kernel's SVG, and each dimension's number, which the kernel may say itself in `measured`. The SVG it gives
 * back is without the tags, and with a mark at the label of each view in `doubted`, by its letter.
 */
export function readSheet(svg: string, laid: Laid, doubted: string[], measured?: { dimension: number; values: number[] }[]): { svg: string; texts: SheetText[] } {
  const found = new Map<number, string[]>(), texts: SheetText[] = [];
  let block = false;
  const height = Number(/viewBox="0 0 [\d.]+ ([\d.]+)"/.exec(svg)?.[1] ?? 0);
  const clean = svg.replace(TEXT, (all, x, y, size, turned, inside: string) => {
    const raw = read(inside), tagged = /^([^\n]*)\n([\ue000-\uf8ff])([^]*)$/.exec(raw), said = tagged ? tagged[1] : raw;
    const t: SheetText = { at: [Number(x), height - Number(y)], height: Number(size) * 0.72, angle: -Number(turned), said, shown: said };
    const tag = tagged && laid.tags[tagged[2].charCodeAt(0) - TAG];
    // The title block comes last, and starts with a label smaller than anything else.
    block ||= t.height < 2.5;
    if (tag) {
      const { text } = tag;
      t.dim = tag.id;
      if (laid.own.has(tag.id)) { t.shown = said; texts.push(t); return all.replace(`>${inside}<`, () => `>${written(said)}<`); }
      const [before, after] = text === undefined || tagged[3] ? ['', ''] : text.split('<>'), whole = tagged[3] || said;
      const number = whole.slice(before.length, whole.length - after.length);
      // A German sheet has commas, which aren't another number.
      found.set(tag.id, [...(found.get(tag.id) ?? []), number.replace(/(\d),(?=\d)/g, '$1.')]);
    } else if (block) {
      t.block = true;
    } else {
      const letter = /^(?:SECTION|SCHNITT|DETAIL|EINZELHEIT) (.+?)(?:-\1)?(?: \([\d.,]+:[\d.,]+\))?$/.exec(said)?.[1];
      if (letter !== undefined && t.height > 4 && doubted.includes(letter)) t.shown += ` ${CHECK}`;
    }
    texts.push(t);
    return all.replace(`>${inside}<`, () => `>${written(t.shown)}<`);
  });
  for (const [id, sizes] of found) {
    const state = laid.states.get(id);
    if (!state) continue;
    const values = sizes.map((x) => { const n = Number(x.replace(/^[\u00d8R]|\u00b0$/g, '')); return Number.isFinite(n) ? n : x; });
    Object.assign(state, { size: sizes[0], value: sizes.length > 1 ? values : values[0] });
  }
  for (const { dimension, values } of measured ?? []) {
    const state = laid.states.get(dimension), neat = values.map((x) => Number(x.toFixed(6)) || 0);
    if (state && neat.length) state.value = neat.length > 1 ? neat : neat[0];
  }
  return { svg: clean, texts };
}

/** A text as the kernel writes it in a PDF and in a DXF. */
const inPdf = (s: string) => [...s].map((c) => { const n = c === '\u2300' ? 0xd8 : c.codePointAt(0)!; return /[()\\]/.test(c) ? `\\${c}` : n >= 0x20 && n < 0x80 ? c : `\\${(n >= 0xa0 && n <= 0xff ? n : 63).toString(8).padStart(3, '0')}`; }).join('');
const DXF: Record<string, string> = { '\u00d8': '%%c', '\u2300': '%%c', '\u00b0': '%%d', '\u00b1': '%%p', '\u00d7': 'x' };
const inDxf = (s: string) => [...s].map((c) => { const n = c.codePointAt(0)!; return DXF[c] ?? (n < 0x80 ? c : n < 0x10000 ? `\\U+${n.toString(16).toUpperCase().padStart(4, '0')}` : '?'); }).join('');

export const WRITTEN: Written = { svg: written, pdf: inPdf, dxf: inDxf };

/** Each text the kernel wrote in turn, and what the sheet shows there. One the sheet hasn't got stays as it is. */
function inTurn(texts: SheetText[], as: (s: string) => string) {
  let next = 0;
  return (said: string) => {
    const i = texts.findIndex((t, k) => k >= next && as(t.said) === said);
    if (i < 0) return said;
    next = i + 1;
    return as(texts[i].shown);
  };
}

/** A PDF's own table of where its objects are, made again after one has changed its length. */
function pdfAgain(pdf: string) {
  const from = pdf.indexOf('stream\n') + 7, to = pdf.lastIndexOf('endstream');
  pdf = `${pdf.slice(0, from).replace(/\/Length \d+/, `/Length ${to - from}`)}${pdf.slice(from)}`;
  const table = pdf.lastIndexOf('xref\n0 '), at = [...pdf.slice(0, table).matchAll(/^\d+ 0 obj$/gm)].map((x) => x.index);
  let k = 0;
  return pdf.slice(0, table) + pdf.slice(table).replace(/^\d{10} 00000 n /gm, () => `${String(at[k++]).padStart(10, '0')} 00000 n `).replace(/startxref\n\d+/, `startxref\n${table}`);
}

/** Whether the sheet says anything another way than the kernel writes it. */
export const says = (texts: SheetText[]) => texts.some((t) => t.shown !== t.said);

/** A file the kernel wrote, saying what the sheet on show says and with what the app draws on it. A PNG is drawn from that sheet instead. */
export function fileAs(format: 'svg' | 'pdf' | 'dxf', data: string, texts: SheetText[], ink: Ink, height: number): string {
  const same = !says(texts);
  if (same && !anyInk(ink)) return data;
  if (format === 'svg') { const turn = inTurn(texts, written); return svgWith(same ? data : data.replace(TEXT, (all, ...m) => all.replace(`>${m[4]}<`, () => `>${turn(m[4])}<`)), height, ink, WRITTEN); }
  if (format === 'dxf') { const turn = inTurn(texts, inDxf); return dxfWith(same ? data : data.replace(/^(TEXT\n8\nTEXT\n10\n.*\n20\n.*\n30\n.*\n40\n.*\n1\n)(.*)$/gm, (_, head, said) => head + turn(said)), ink, WRITTEN); }
  const turn = inTurn(texts, inPdf), pdf = characters(data);
  return btoa(pdfAgain(pdfWith(same ? pdf : pdf.replace(/\(((?:\\.|[^\\()])*)\) Tj/g, (_, said) => `(${turn(said)}) Tj`), ink, WRITTEN)));
}

/** The sheet as a picture, in base64. */
export async function pictureOf(svg: string, width: number, height: number, dpi: number): Promise<string> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [width, height].map((x) => Math.round((x * dpi) / 25.4));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png').split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ----- What lies over what -----

/** Roughly how wide a sans serif's letters are, to their size. */
const wide = (c: string) => (/[\d<>+=\u00d7\u00b1]/.test(c) ? 0.56 : /[.,:;il|!' \-()tfrI/]/.test(c) ? 0.3 : /[mwMW]/.test(c) ? 0.85 : /[A-Z\u00d8]/.test(c) ? 0.68 : 0.53);
const widthOf = (t: SheetText) => ([...t.shown].reduce((n, c) => n + wide(c), 0) * t.height) / 0.72;
export function boxOf(t: SheetText): V2[] {
  const a = (t.angle * Math.PI) / 180, [c, s] = [Math.cos(a), Math.sin(a)], w = widthOf(t);
  return ([[0, 0], [w, 0], [w, t.height], [0, t.height]] as V2[]).map(([x, y]) => [t.at[0] + x * c - y * s, t.at[1] + x * s + y * c]);
}
/** How deep two shapes without dents are in each other, or 0 if they aren't. */
export function depth(a: V2[], b: V2[]) {
  let least = Infinity;
  for (const shape of [a, b]) {
    for (let i = 0; i < shape.length; i++) {
      const p = shape[i], q = shape[(i + 1) % shape.length], n = [q[1] - p[1], p[0] - q[0]], l = Math.hypot(n[0], n[1]);
      if (l < 1e-9) continue;
      const span = (s: V2[]) => { const d = s.map((v) => (v[0] * n[0] + v[1] * n[1]) / l); return [Math.min(...d), Math.max(...d)]; };
      const [a0, a1] = span(a), [b0, b1] = span(b);
      least = Math.min(least, a1 - b0, b1 - a0);
      if (least <= 0) return 0;
    }
  }
  return least === Infinity ? 0 : least;
}
/** The outline round some places, without dents. */
function hull(points: V2[]): V2[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: V2[]) => { const out: V2[] = []; for (const q of list) { while (out.length > 1 && turn(out[out.length - 2], out[out.length - 1], q) <= 1e-9) out.pop(); out.push(q); } out.pop(); return out; };
  return p.length < 3 ? p : [...half(p), ...half(p.reverse())];
}
const turn = (a: V2, b: V2, c: V2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export const rect = ([x0, y0]: V2, [x1, y1]: V2): V2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** The frame round the sheet and the title block in its corner, where the kernel draws them, in millimetres. */
export const FRAME = { left: 20, edge: 10 }, BLOCK = { width: 180, height: 40 };
/** As far as two things can lie over each other and still not be said to. */
const TEXTS = 0.4, VIEWS = 1;

export const blockOf = (width: number) => rect([width - FRAME.edge - BLOCK.width, FRAME.edge], [width - FRAME.edge, FRAME.edge + BLOCK.height]);
/** Whether any view's box is in another's, the title block's or the parts list's, so that it takes the model to say if they meet. */
export const crossing = (views: PlacedView[], width: number, tables: V2[][] = []) => views.some((v, i) => [blockOf(width), ...tables, ...views.slice(i + 1).map((w) => rect(...w.box))].some((b) => depth(rect(...v.box), b) > VIEWS));

export interface Doubt { view?: number; dimension?: number; text: string }

/**
 * What of a sheet lies over something else or past its frame: views by their outlines, for which `points` gives places all over
 * the model, and dimensions by their texts. `own` are the dimensions the app added, which nobody can move.
 */
export function crowded(sheet: { width: number; height: number; views: PlacedView[]; texts: SheetText[]; tables?: V2[][] }, own: Set<number>, points: () => V3[], label: (view: number) => string): Doubt[] {
  const { width, height, views, texts, tables = [] } = sheet, out: Doubt[] = [];
  const block = blockOf(width);
  const past = (p: V2[]) => {
    const over = (l: number, b: number, r: number, t: number) => p.some(([x, y]) => x < l || y < b || x > r || y > t);
    return over(-0.5, -0.5, width + 0.5, height + 0.5) ? 'hangs off the sheet' : over(FRAME.left - 0.5, FRAME.edge - 0.5, width - FRAME.edge + 0.5, height - FRAME.edge + 0.5) ? 'goes past the sheet\'s frame' : '';
  };
  const box = (v: PlacedView) => rect(...v.box);
  // An isometric view's corners are empty, so where two boxes meet it's their outlines that count.
  const outlines = new Map<number, V2[]>();
  let all: V3[] | null = null;
  const outline = (v: PlacedView) => {
    let o = outlines.get(v.id);
    if (!o) {
      all ??= points();
      const cut = dot(v.center, v.toward);
      const seen = v.type === 'detail' || v.type === 'flat' ? [] : all.filter((p) => v.type !== 'section' || dot(p, v.toward) < cut + 1e-6);
      o = v.type === 'detail' && v.circle ? Array.from({ length: 32 }, (_, k) => [v.at[0] + v.circle! * Math.cos((k * Math.PI) / 16), v.at[1] + v.circle! * Math.sin((k * Math.PI) / 16)] as V2) : hull(seen.map((p) => toSheet(v, p)));
      if (o.length < 3) o = box(v);
      outlines.set(v.id, o);
    }
    return o;
  };
  const meet = (v: PlacedView, b: V2[], shape: () => V2[]) => depth(box(v), b) > VIEWS && depth(outline(v), shape()) > VIEWS;
  views.forEach((v, i) => {
    const off = past(box(v));
    if (off) out.push({ view: v.id, text: `it ${off}` });
    if (meet(v, block, () => block)) out.push({ view: v.id, text: 'it lies over the title block' });
    if (tables.some((t) => meet(v, t, () => t))) out.push({ view: v.id, text: 'it lies over the parts list' });
    for (const w of views.slice(i + 1)) if (meet(v, box(w), () => outline(w))) out.push({ view: v.id, text: `it lies over ${label(w.id)}` });
  });
  const free = texts.filter((t) => !t.block && t.shown.trim()).map((t) => ({ t, box: boxOf(t), mine: t.dim !== undefined && !own.has(t.dim) ? t.dim : undefined }));
  const seen = new Set<string>();
  const say = (d: Doubt) => { const k = `${d.dimension} ${d.text}`; if (!seen.has(k)) { seen.add(k); out.push(d); } };
  free.forEach(({ t, box, mine }, i) => {
    const about = (text: string) => say(mine === undefined ? { text: `"${t.shown}" ${text}` } : { dimension: mine, text: `its text, "${t.shown}", ${text}` });
    const off = past(box);
    if (off) about(off);
    if (depth(box, block) > TEXTS) about('lies over the title block');
    if (tables.some((x) => depth(box, x) > TEXTS)) about('lies over the parts list');
    for (const o of free.slice(i + 1)) {
      if ((t.dim !== undefined && t.dim === o.t.dim) || depth(box, o.box) <= TEXTS) continue;
      // The one somebody can move is the one it's said of.
      if (mine === undefined && o.mine !== undefined) say({ dimension: o.mine, text: `its text, "${o.t.shown}", lies over "${t.shown}"` });
      else about(`lies over ${o.mine === undefined ? '' : `dimension ${o.mine}'s, `}"${o.t.shown}"`);
    }
  });
  return out;
}
/** Which of the app's own callouts lie over another text, by their numbers. */
export function clashing(texts: SheetText[], own: Set<number>): number[] {
  const free = texts.filter((t) => !t.block && t.shown.trim()).map((t) => ({ t, box: boxOf(t) }));
  return free.filter((a) => a.t.dim !== undefined && own.has(a.t.dim) && free.some((b) => b !== a && depth(a.box, b.box) > TEXTS)).map((a) => a.t.dim!);
}
