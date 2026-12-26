import type { PartsRow } from '../assembly/rows';
import { noInk, textWidth, type Ink } from './ink';
import type { V2 } from './place';
import { blockOf, FRAME, rect } from './sheet';

/**
 * An assembly's parts list on its drawing, as ISO 7573 has one: above the title block with its head at the foot, so that it grows
 * upwards, or, put elsewhere, with its head at the top. It's made again from the assembly each time the drawing is.
 */
const WIDTH = 180, ROW = 6, MORE = 4.2, HEAD = 6, TEXT = 3, PAD = 1.5;

const GERMAN: Record<string, string> = { Steel: 'Stahl', 'Stainless steel': 'Edelstahl', 'Aluminum 6061': 'Aluminium 6061', Brass: 'Messing', Copper: 'Kupfer', Titanium: 'Titan', 'Wood (oak)': 'Eiche' };
/** A material as a sheet calls it, and a part nobody has named, which the app calls Part 2. */
export const materialOn = (name: string, german: boolean) => (german ? GERMAN[name] ?? name : name);
export const partOn = (label: string, german: boolean) => (german ? label.replace(/^Part (\d+)$/, 'Teil $1') : label);

/** A mass in grams as people say it, in kilograms from one on. */
function massOf(g: number, german: boolean) {
  const [x, unit] = g >= 1000 ? [g / 1000, 'kg'] : [g, 'g'], text = `${x >= 100 ? Math.round(x) : Number(x.toPrecision(3))} ${unit}`;
  return german ? text.replace('.', ',') : text;
}

/** A text over as many lines as it takes to be no wider. A word that's wider by itself is cut. */
export function wrapped(text: string, width: number, height: number): string[] {
  const out: string[] = [];
  let line = '';
  const fits = (s: string) => textWidth(s, height) <= width;
  for (let word of text.split(/\s+/)) {
    if (line && fits(`${line} ${word}`)) { line += ` ${word}`; continue; }
    if (line) out.push(line);
    while (!fits(word) && word.length > 1) {
      let n = word.length - 1;
      while (n > 1 && !fits(word.slice(0, n))) n--;
      out.push(word.slice(0, n));
      word = word.slice(n);
    }
    line = word;
  }
  return [...out, line];
}

/** The list drawn, and each piece of it that's in one: a long one goes on beside itself. */
export function drawList(rows: PartsRow[], sheet: { width: number; height: number }, at: V2 | undefined, german: boolean): { ink: Ink; boxes: V2[][] } {
  const ink = noInk(), boxes: V2[][] = [], weighed = rows.some((r) => r.mass !== null);
  const heads = german ? ['POS.', 'MENGE', 'BENENNUNG', 'WERKSTOFF', 'MASSE JE STÜCK'] : ['ITEM', 'QTY', 'NAME', 'MATERIAL', 'MASS EACH'];
  const cells = rows.map((r, i) => [String(i + 1), String(r.count), partOn(r.name, german), r.material ? materialOn(r.material, german) : '', r.mass === null ? '' : massOf(r.mass, german)]);
  const wide = (k: number, least: number, most: number) => Math.min(most, Math.max(least, ...cells.map((c) => textWidth(c[k], TEXT) + 2 * PAD)));
  const columns = [12, 15, 0, wide(3, 25, 60), weighed ? wide(4, 25, 30) : 0];
  columns[2] = WIDTH - columns.reduce((a, b) => a + b);
  const made = cells.map((c) => c.map((x, k) => (columns[k] ? wrapped(x, columns[k] - 2 * PAD, TEXT) : [])));
  const tall = made.map((c) => ROW + MORE * (Math.max(1, ...c.map((x) => x.length)) - 1));
  // Its head is at the foot, over the title block, and each piece goes on to the left. Put elsewhere, it's at the top and goes on to the right.
  const up = !at, x0 = at ? at[0] : sheet.width - FRAME.edge - WIDTH, y0 = at ? at[1] : FRAME.edge + 40;
  const room = Math.max(up ? sheet.height - FRAME.edge - y0 : y0 - FRAME.edge, HEAD + Math.max(ROW, ...tall));
  let from = 0, piece = 0;
  do {
    let to = from, high = HEAD;
    while (to < rows.length && high + tall[to] <= room + 1e-6) high += tall[to++];
    const left = x0 + (up ? -piece : piece) * WIDTH, [foot, top] = up ? [y0, y0 + high] : [y0 - high, y0], right = left + WIDTH;
    boxes.push(rect([left, foot], [right, top]));
    ink.lines.push({ pen: 'frame', points: [[left, foot], [right, foot], [right, top], [left, top], [left, foot]] });
    const head = up ? foot : top - HEAD;
    let y = up ? foot + HEAD : top - HEAD;
    ink.lines.push({ pen: 'frame', points: [[left, y], [right, y]] });
    const starts = columns.map((_, k) => left + columns.slice(0, k).reduce((a, b) => a + b, 0));
    columns.forEach((w, k) => {
      if (!w) return;
      if (k) ink.lines.push({ pen: 'thin', points: [[starts[k], foot], [starts[k], top]] });
      ink.texts.push({ at: [starts[k] + PAD, head + 2.1], height: 1.8, text: heads[k] });
    });
    for (let i = from; i < to; i++) {
      const base = up ? y : y - tall[i];
      made[i].forEach((lines, k) => lines.forEach((text, n) => { if (text) ink.texts.push({ at: [starts[k] + PAD, base + tall[i] - ROW + 1.5 - n * MORE], height: TEXT, text }); }));
      y = up ? base + tall[i] : base;
      if (i + 1 < to) ink.lines.push({ pen: 'thin', points: [[left, y], [right, y]] });
    }
    from = to;
    piece++;
  } while (from < rows.length);
  return { ink, boxes };
}

/** Whether it's over the title block, or hangs out of the frame. */
export function listDoubt(boxes: V2[][], sheet: { width: number; height: number }): string | undefined {
  const [x0, y0] = blockOf(sheet.width)[0];
  if (boxes.some((b) => b[1][0] > x0 + 0.5 && b[0][1] < y0 + 40 - 0.5 && b[0][0] < sheet.width - FRAME.edge)) return 'it lies over the title block';
  return boxes.some((b) => b[0][0] < FRAME.left - 0.5 || b[0][1] < FRAME.edge - 0.5 || b[2][0] > sheet.width - FRAME.edge + 0.5 || b[2][1] > sheet.height - FRAME.edge + 0.5) ? 'it goes past the sheet\'s frame' : undefined;
}
