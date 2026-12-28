// The pictures of tabs, kept between visits by the content they show (content.ts), so the open document's tabs, and those
// of any file with the same in it, have theirs at once. All windows share them. They're only a shortcut: whatever is
// missing is made again.
import type { V3 } from '../viewport/math';
import { DARK, LIGHT, type Renderer } from '../viewport/renderer';
import type { Shown } from './frame';

const DB = 'schmishape-pictures';
const PICTURES = 'pictures';
const ABOUT = 'about';
/** All of them together may take about this much, those looked at last. One takes 10 to 40 KB, in light and in dark. */
const ROOM = 40e6;
const SIZE: [number, number] = [600, 400];

/** A tab's picture, or why there's none. A drawing's paper is white either way. */
export interface TabPicture { key: string; light?: string; dark?: string; sheet?: string; why?: string; /** The app that couldn't make one: another may. */ build?: string }
interface About { key: string; size: number; used: number }

export const imageOf = (p: TabPicture | undefined, dark: boolean) => p && (p.sheet ?? (dark ? p.dark : p.light));

let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { for (const s of [PICTURES, ABOUT]) r.result.createObjectStore(s, { keyPath: 'key' }); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}
async function change<T>(mode: IDBTransactionMode, run: (pictures: IDBObjectStore, about: IDBObjectStore) => IDBRequest<T>[] | void): Promise<T[]> {
  const d = await db();
  if (!d) return [];
  return new Promise((resolve) => {
    try {
      const t = d.transaction([PICTURES, ABOUT], mode), r = run(t.objectStore(PICTURES), t.objectStore(ABOUT)) ?? [];
      t.oncomplete = () => resolve(r.map((x) => x.result));
      t.onabort = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/** The pictures there are for these keys. */
export async function findPictures(keys: Iterable<string>): Promise<Map<string, TabPicture>> {
  const wanted = [...new Set(keys)];
  if (!wanted.length) return new Map();
  const found = (await change<TabPicture | undefined>('readonly', (p) => wanted.map((k) => p.get(k)))).filter((p): p is TabPicture => !!p && (!p.why || p.build === import.meta.url));
  if (found.length) void change('readwrite', (_, a) => { for (const { key } of found) { const r = a.get(key); r.onsuccess = () => { if (r.result) a.put({ ...r.result, used: Date.now() }); }; } });
  return new Map(found.map((p) => [p.key, p]));
}

export async function keepPicture(p: TabPicture) {
  const size = [p.light, p.dark, p.sheet].reduce((n, x) => n + (x?.length ?? 0), 200), [all = []] = await change<About[]>('readonly', (_, a) => [a.getAll()]);
  let held = size;
  const gone = all.filter((x) => x.key !== p.key).sort((x, y) => y.used - x.used).filter((x) => (held += x.size) > ROOM);
  await change('readwrite', (pictures, about) => {
    for (const x of gone) { pictures.delete(x.key); about.delete(x.key); }
    pictures.put(p.why ? { ...p, build: import.meta.url } : p);
    about.put({ key: p.key, size, used: Date.now() } satisfies About);
  });
}

async function sheetPicture(s: Shown & { kind: 'sheet' }): Promise<string> {
  const url = URL.createObjectURL(new Blob([s.svg], { type: 'image/svg+xml' })), [w, h] = SIZE;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas'), k = Math.min(w / s.width, h / s.height), g = c.getContext('2d')!;
    c.width = Math.round(s.width * k);
    c.height = Math.round(s.height * k);
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/webp', 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Draws what a tab shows, for light and for dark. Null if there's nothing to see. The renderer's own view stays as it is. */
export async function pictureOf(s: Shown, r: Renderer | null): Promise<Omit<TabPicture, 'key'> | null> {
  if (s.kind === 'sheet') return { sheet: await sheetPicture(s) };
  if (!s.mesh.indices.length) return null;
  if (!r) throw new Error('This window can’t draw 3D.');
  const draw = (shades: typeof LIGHT) => r.drawn({ model: { mesh: s.mesh, colors: new Map<number, V3>(s.colors) }, points: s.mesh.positions, rot: r.camera.viewRot('iso'), size: SIZE, shades }).toDataURL('image/webp', 0.9);
  const light = draw(LIGHT);
  // A large one takes a moment each, and the page goes on in between.
  await new Promise((r) => setTimeout(r));
  return { light, dark: draw(DARK) };
}
