// A picture to trace: read from a file nobody vouches for, and kept small. Its kind and size are read from its first
// bytes before anything decodes it. What's kept is drawn anew from its pixels, so nothing else that was in the file, such
// as where a photo was taken, gets into the document. It's kept apart by its hash, as the imports' texts are.
import { storeBlob, storedText } from '../engine/blobs';
import { toast } from '../store/ui';

/** The most a file may have, in bytes and in pixels, which take four bytes each once it's decoded. */
export const MOST_BYTES = 40e6;
export const MOST_PIXELS = 80e6;
/** The longest side that's kept. An A4 page scanned at 300 dots per inch has 3508. */
const LONGEST = 4096;
/** As a web address with the bytes in it, a third longer than they are. */
const KEPT = /^data:image\/(webp|png|jpeg);base64,/;

export type Kind = 'PNG' | 'JPG' | 'WebP';
export interface Head { kind: Kind; w: number; h: number }

/** What the first bytes of a file say it is, or null if it's none of the three. */
export function headOf(b: Uint8Array): Head | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), word = (at: number) => String.fromCharCode(...b.subarray(at, at + 4));
  const head = (kind: Kind, w: number, h: number): Head | null => (w > 0 && h > 0 ? { kind, w, h } : null);
  if (b.length < 30) return null;
  if (v.getUint32(0) === 0x89504e47 && v.getUint32(4) === 0x0d0a1a0a) return word(12) === 'IHDR' ? head('PNG', v.getUint32(16), v.getUint32(20)) : null;
  if (word(0) === 'RIFF' && word(8) === 'WEBP') {
    const three = (at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
    if (word(12) === 'VP8X') return head('WebP', three(24) + 1, three(27) + 1);
    if (word(12) === 'VP8L') { const n = v.getUint32(21, true); return head('WebP', (n & 0x3fff) + 1, ((n >>> 14) & 0x3fff) + 1); }
    if (word(12) === 'VP8 ') return head('WebP', v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff);
    return null;
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  // From one marker to the next, until the one with the size.
  for (let at = 2; at + 9 < b.length;) {
    if (b[at] !== 0xff) return null;
    const m = b[at + 1];
    if (m === 0xff) { at++; continue; }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { at += 2; continue; }
    if (m === 0xd9 || m === 0xda) return null;
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return head('JPG', v.getUint16(at + 7), v.getUint16(at + 5));
    const long = v.getUint16(at + 2);
    if (long < 2) return null;
    at += 2 + long;
  }
  return null;
}

const mega = (n: number) => Math.round(n / 1e6);
/** The bytes as something to decode, or an error in words. */
function checked(bytes: Uint8Array): { blob: Blob; head: Head } {
  const head = headOf(bytes);
  if (!head) throw new Error('It isn’t a PNG, JPG or WebP picture.');
  if (head.w * head.h > MOST_PIXELS) throw new Error(`It has ${mega(head.w * head.h)} megapixels, and up to ${mega(MOST_PIXELS)} can be read.`);
  return { blob: new Blob([bytes as BlobPart], { type: { PNG: 'image/png', JPG: 'image/jpeg', WebP: 'image/webp' }[head.kind] }), head };
}
const decoded = (b: Blob, o: ImageBitmapOptions = {}) => createImageBitmap(b, o).catch(() => { throw new Error('It’s damaged or cut short.'); });

export interface Prepared { hash: string; w: number; h: number }
/** Reads a picture and keeps it. */
export async function keepPicture(f: Blob): Promise<Prepared> {
  if (f.size > MOST_BYTES) throw new Error(`It has ${mega(f.size)} MB, and up to ${mega(MOST_BYTES)} can be read.`);
  const { blob, head } = checked(new Uint8Array(await f.arrayBuffer())), image = await decoded(blob);
  const k = Math.min(1, LONGEST / Math.max(image.width, image.height)), w = Math.max(1, Math.round(image.width * k)), h = Math.max(1, Math.round(image.height * k));
  const canvas = new OffscreenCanvas(w, h), g = canvas.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, 0, 0, w, h);
  image.close();
  const out = await canvas.convertToBlob({ type: 'image/webp', quality: head.kind === 'PNG' ? 0.95 : 0.88 });
  const text = await new Promise<string>((done, failed) => {
    const r = new FileReader();
    r.onload = () => done(r.result as string);
    r.onerror = () => failed(new Error('It couldn’t be read.'));
    r.readAsDataURL(out);
  });
  const hash = await hashOf(text);
  await storeBlob(hash, text);
  return { hash, w, h };
}

async function hashOf(text: string) {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...sum].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Told once each, or every look at a sketch would say it again. */
const told = new Set<string>();
/** A kept picture, to draw, or null, which it says. */
export async function openPicture(hash: string, longest?: number): Promise<ImageBitmap | null> {
  const image = await readKept(hash, longest);
  if (!image && !told.has(hash)) toast('A picture behind a sketch is missing or damaged. Only its frame is left, in the Picture tool.', 'error');
  if (!image) told.add(hash);
  return image;
}
/** A document may come from anyone, so it's looked at as closely as a new one. */
async function readKept(hash: string, longest = LONGEST): Promise<ImageBitmap | null> {
  const text = await storedText(hash);
  if (!text || text.length > MOST_BYTES * 1.4 || !KEPT.test(text.slice(0, 40))) return null;
  try {
    const bytes = Uint8Array.from(atob(text.slice(text.indexOf(',') + 1)), (c) => c.charCodeAt(0)), { blob, head } = checked(bytes);
    const most = Math.min(longest, LONGEST), k = most / Math.max(head.w, head.h);
    return await decoded(blob, { premultiplyAlpha: 'premultiply', ...(k < 1 ? { resizeWidth: Math.max(1, Math.round(head.w * k)), resizeHeight: Math.max(1, Math.round(head.h * k)), resizeQuality: 'high' } : {}) });
  } catch {
    return null;
  }
}

/** A Part Studio's own file has its pictures in it. They're taken out and kept, and the document names them again. */
export async function withoutPictures(text: string): Promise<string> {
  if (!/"picture_sha256"/.test(text) || !/"data"\s*:\s*"data:image\//.test(text)) return text;
  let doc: any;
  try { doc = JSON.parse(text); } catch { return text; }
  for (const l of Object.values<any>(doc.app?.sketch_links ?? {})) for (const p of Array.isArray(l?.pictures) ? l.pictures : []) {
    if (typeof p?.data !== 'string') continue;
    if (KEPT.test(p.data.slice(0, 40)) && (await hashOf(p.data)) === p.picture_sha256) await storeBlob(p.picture_sha256, p.data);
    delete p.data;
  }
  return JSON.stringify(doc);
}
