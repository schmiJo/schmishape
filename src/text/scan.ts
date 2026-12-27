// The lowest layer of the model as text: places, comments, and cutting a text into its pieces. Everything above works on a
// copy where each comment is blanks of the same length, so a place in it is a place in what was written.

export interface Problem { line: number; column: number; message: string }

/** What's wrong at a place in the text, in words. */
export class Wrong extends Error {
  at: number;
  constructor(message: string, at: number) { super(message); this.at = at; }
}

interface Comment { at: number; end: number; text: string }

export class Source {
  readonly text: string;
  readonly plain: string;
  readonly comments: Comment[] = [];
  private lines: number[] = [0];

  constructor(text: string) {
    this.text = text;
    let out = '', i = 0;
    while (i < text.length) {
      const c = text[i];
      if (c === '"') {
        const end = quoteEnd(text, i);
        out += text.slice(i, end);
        i = end;
      } else if (c === '/' && text[i + 1] === '/') {
        let end = text.indexOf('\n', i);
        if (end < 0) end = text.length;
        this.comments.push({ at: i, end, text: text.slice(i, end).trimEnd() });
        out += ' '.repeat(end - i);
        i = end;
      } else { out += c === '\r' || c === '\t' ? ' ' : c; i++; }
    }
    this.plain = out;
    for (let k = 0; k < text.length; k++) if (text[k] === '\n') this.lines.push(k + 1);
  }

  place(at: number): { line: number; column: number } {
    let line = this.lines.length - 1;
    while (line > 0 && this.lines[line] > at) line--;
    return { line: line + 1, column: at - this.lines[line] + 1 };
  }

  problem(e: Wrong): Problem { return { ...this.place(Math.min(e.at, this.text.length)), message: e.message }; }
}

/** The end of a quoted text that starts at `at`. One that isn't closed ends with its line. */
export function quoteEnd(text: string, at: number) {
  let i = at + 1;
  while (i < text.length && text[i] !== '\n') {
    if (text[i] === '\\') i += 2;
    else if (text[i++] === '"') return i;
  }
  return Math.min(i, text.length);
}

export const a = (word: string) => `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`;
export function unquote(text: string, at: number): string {
  try { return JSON.parse(text); } catch { throw new Wrong('This quoted text isn’t closed, or has a \\ that means nothing.', at); }
}

/** A stretch of the text, without the space around it, and the comments that belong to it. */
export interface Piece { at: number; end: number; before: string[]; after: string }

const CLOSES: Record<string, string> = { '{': '}', '[': ']', '(': ')' };

/** The end of the bracket that opens at `at`, just after it. */
export function closing(t: string, at: number, end = t.length): number {
  const open: number[] = [];
  for (let i = at; i < end; i++) {
    const c = t[i];
    if (c === '"') { i = quoteEnd(t, i) - 1; continue; }
    if (CLOSES[c]) open.push(i);
    else if (c === '}' || c === ']' || c === ')') {
      const o = open.pop()!;
      if (CLOSES[t[o]] !== c) throw new Wrong(`“${t[o]}” is never closed: there’s a “${c}” before its “${CLOSES[t[o]]}”.`, o);
      if (!open.length) return i + 1;
    }
  }
  throw new Wrong(`This “${t[at]}” is never closed.`, at);
}

/**
 * Cuts a stretch at the given characters where no bracket is open. A comment belongs to the piece on its line if there's
 * something before it there, and otherwise to the next piece. What's left over at the end comes back as `rest`.
 * Comments inside a piece go before it, but for pieces that see to their `own`.
 */
export function pieces(src: Source, from: number, to: number, cuts: string, own: (p: Piece) => boolean = () => false): { list: Piece[]; rest: string[]; wrong: Wrong[] } {
  const t = src.plain, list: Piece[] = [], wrong: Wrong[] = [];
  const push = (a: number, b: number) => {
    while (a < b && /\s/.test(t[a])) a++;
    while (b > a && /\s/.test(t[b - 1])) b--;
    if (b > a) list.push({ at: a, end: b, before: [], after: '' });
  };
  let start = from;
  for (let i = from; i < to; i++) {
    const c = t[i];
    if (cuts.includes(c)) { push(start, i); start = i + 1; }
    else if (c === '"') i = quoteEnd(t, i) - 1;
    else if (CLOSES[c]) {
      try { i = closing(t, i, to) - 1; }
      catch (e) {
        // Goes on at the next line that starts at the margin, so that the rest is read too.
        wrong.push(e as Wrong);
        const next = /\n(?=[^\s}\])])/g;
        next.lastIndex = i;
        const m = next.exec(t);
        if (!m || m.index >= to) return { list, rest: [], wrong };
        start = i = m.index;
      }
    } else if (c === '}' || c === ']' || c === ')') { wrong.push(new Wrong(`This “${c}” closes nothing.`, i)); start = i + 1; }
  }
  push(start, to);

  const rest: string[] = [];
  const blanks = (a: number, b: number) => (t.slice(a, b).match(/\n/g)?.length ?? 0) - 1;
  let k = 0, last = from;
  const mine = src.comments.filter((c) => c.at >= from && c.at < to);
  for (const p of list) {
    for (; k < mine.length && mine[k].at < p.at; k++) {
      if (blanks(last, mine[k].at) > 0 && last > 0) p.before.push('');
      p.before.push(mine[k].text);
      last = mine[k].end;
    }
    if (blanks(last, p.at) > 0 && last > 0) p.before.push('');
    for (; k < mine.length && mine[k].at < p.end; k++) if (!own(p)) p.before.push(mine[k].text);
    last = p.end;
    // Behind it on the same line, with at most the comma between.
    if (k < mine.length && !/[^\s,]|\n/.test(t.slice(p.end, mine[k].at))) { p.after = mine[k].text; last = mine[k].end; k++; }
  }
  for (; k < mine.length; k++) {
    if (blanks(last, mine[k].at) > 0 && last > from) rest.push('');
    rest.push(mine[k].text);
    last = mine[k].end;
  }
  return { list, rest, wrong };
}

/** The closest of some words to one that isn't among them, as “ Did you mean x?”, or nothing. */
export function meant(word: string, among: Iterable<string>): string {
  const w = word.toLowerCase();
  let best = '', off = Math.max(1, Math.floor(word.length / 3)) + 1;
  for (const a of among) {
    const b = a.toLowerCase();
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= w.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (w[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    if (row[b.length] < off) { off = row[b.length]; best = a; }
  }
  return best ? ` Did you mean ${best}?` : '';
}

/** A short sum of a text, to know it again by. */
export function sum(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
