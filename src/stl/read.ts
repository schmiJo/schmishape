/**
 * Reading an STL file, binary or text. It's anyone's file, so nothing in it is believed before it's been checked: how many
 * triangles it says it has is held against how long it is, and nothing is made that's larger than the file allows.
 */

/** The most triangles that are read at all. A file with more takes gigabytes to work through. */
export const MOST_READ = 2_000_000;

/** Why a file can't be used, in words for whoever opened it. */
export class NotUsable extends Error {}

export interface Triangles {
  /** Nine numbers for each triangle. */
  at: Float64Array;
  name: string;
  binary: boolean;
  /** Triangles left out, as one of their numbers isn't one. */
  wrong: number;
}

const TOO_MANY = (n: number) => new NotUsable(`It has ${n.toLocaleString('en')} triangles. Up to ${MOST_READ.toLocaleString('en')} can be read.`);
const clean = (s: string) => s.replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
/** Farther out than this a coordinate can't be meant. */
const FAR = 1e9;

export function readStl(bytes: Uint8Array): Triangles {
  if (!bytes.length) throw new NotUsable('The file is empty.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const says = bytes.length >= 84 ? view.getUint32(80, true) : -1, room = Math.floor((bytes.length - 84) / 50);
  // Some binary files start with "solid" as text ones do, so what tells them apart is whether the length fits.
  if (says >= 0 && 84 + says * 50 === bytes.length) return binary(view, bytes, says);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  if (/^[\s\uFEFF\u00EF\u00BB\u00BF]*solid\b/i.test(head) && (/\bfacet\b/i.test(head) || /\bendsolid\b/i.test(head) || !/[\x00-\x08]/.test(head))) return text(bytes);
  if (bytes.length < 84 || /[\s\S]{40}/.test(head) && !/[\x00-\x08]/.test(head)) throw new NotUsable('This isn’t an STL file.');
  if (says > room) throw new NotUsable(`The file is cut short: it says it has ${says.toLocaleString('en')} triangles, and there’s only room for ${Math.max(0, room).toLocaleString('en')} in it.`);
  // A little after the last triangle does no harm.
  return binary(view, bytes, says);
}

function kept(at: Float64Array, count: number, wrong: number, name: string, isBinary: boolean): Triangles {
  if (!count) throw new NotUsable(wrong ? 'None of its triangles have usable coordinates.' : 'There are no triangles in it.');
  return { at: count * 9 === at.length ? at : at.slice(0, count * 9), name, binary: isBinary, wrong };
}

function binary(view: DataView, bytes: Uint8Array, n: number): Triangles {
  if (n > MOST_READ) throw TOO_MANY(n);
  const at = new Float64Array(n * 9);
  let k = 0, wrong = 0;
  for (let i = 0; i < n; i++) {
    let ok = true;
    for (let j = 0; j < 9; j++) {
      const v = view.getFloat32(84 + i * 50 + 12 + j * 4, true);
      if (!(Math.abs(v) < FAR)) ok = false;
      at[k * 9 + j] = v;
    }
    if (ok) k++; else wrong++;
  }
  const said = clean(new TextDecoder('latin1').decode(bytes.subarray(0, 80))).replace(/^solid\s*/i, '');
  return kept(at, k, wrong, said, true);
}

function text(bytes: Uint8Array): Triangles {
  let at = new Float64Array(9 * 1024), k = 0, wrong = 0, corners = 0, ok = true, name = '';
  const line = (s: string) => {
    const t = s.trim();
    if (/^vertex\b/i.test(t)) {
      const v = t.split(/\s+/);
      if (corners < 3) for (let j = 0; j < 3; j++) {
        // `Number('')` would be 0.
        const x = v[j + 1] ? Number(v[j + 1]) : NaN;
        if (!(Math.abs(x) < FAR)) ok = false;
        at[k * 9 + corners * 3 + j] = x;
      }
      corners++;
    } else if (/^endfacet\b/i.test(t)) {
      if (corners === 3 && ok) k++; else wrong++;
      corners = 0;
      ok = true;
      if (k > MOST_READ) throw TOO_MANY(k);
      if ((k + 1) * 9 > at.length) { const more = new Float64Array(at.length * 2); more.set(at); at = more; }
    } else if (!name && /^solid\b/i.test(t)) name = clean(t.slice(5));
  };
  // In pieces, as a string has a longest length.
  const decoder = new TextDecoder('latin1');
  let rest = '';
  for (let from = 0; from < bytes.length; from += 1 << 20) {
    const lines = (rest + decoder.decode(bytes.subarray(from, from + (1 << 20)), { stream: true })).split(/[\r\n]+/);
    rest = lines.pop()!;
    if (rest.length > 1 << 16) throw new NotUsable('This isn’t an STL file.');
    lines.forEach(line);
  }
  line(rest);
  if (corners) wrong++;
  return kept(at, k, wrong, name, false);
}
