// The parts read from Part Studios, kept between visits: reading one builds it from nothing, which for a gearbox's
// housing takes longer than all the rest of its assembly. They're found by the whole text they were read from, and only
// by the same build of the app. They're a shortcut and never the only copy, so whatever is missing is read again.
import type { StudioParts } from './parts';

const DB = 'schmishape-parts';
const ABOUT = 'about';
const PARTS = 'parts';
/** All of them together may take about this much. Past that, those used longest ago go first. */
const ROOM = 200e6;
/** The built app's own file, whose name changes with anything in it, the engine too. While it's worked on nothing is kept. */
const BUILD = import.meta.env?.PROD ? import.meta.url : null;

interface About { key: string; build: string; size: number; used: number }

let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(ABOUT, { keyPath: 'key' }); r.result.createObjectStore(PARTS); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

/** One transaction over both stores. Gives what `run`'s request found, or undefined when anything went wrong. */
async function change<T>(mode: IDBTransactionMode, run: (about: IDBObjectStore, parts: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const d = await db();
  if (!d) return undefined;
  return new Promise((resolve) => {
    try {
      const t = d.transaction([ABOUT, PARTS], mode), r = run(t.objectStore(ABOUT), t.objectStore(PARTS));
      t.oncomplete = () => resolve(r ? r.result : undefined);
      t.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

async function keyOf(text: string): Promise<string | null> {
  try {
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

export async function findParts(text: string): Promise<StudioParts | null> {
  const key = BUILD && (await keyOf(text));
  if (!key) return null;
  const about = await change<About | undefined>('readonly', (a) => a.get(key));
  if (about?.build !== BUILD) return null;
  const found = await change<Omit<StudioParts, 'text'> | undefined>('readonly', (_, p) => p.get(key));
  if (!found) return null;
  void change('readwrite', (a) => { a.put({ ...about, used: Date.now() }); });
  return { ...found, text };
}

const bytes = (s: StudioParts) => s.parts.reduce((t, p) => t + p.positions.byteLength + p.normals.byteLength + p.faceIds.byteLength + p.indices.byteLength + p.segments.byteLength + p.segmentIds.byteLength + 500 * (p.faces.length + p.edges.length), 1000);

export async function keepParts(text: string, studio: StudioParts) {
  const key = BUILD && (await keyOf(text)), size = bytes(studio);
  if (!key || size > ROOM / 2) return;
  const all = ((await change<About[]>('readonly', (a) => a.getAll())) ?? []).filter((x) => x.key !== key);
  const gone = all.filter((x) => x.build !== BUILD), left = all.filter((x) => x.build === BUILD).sort((x, y) => x.used - y.used);
  for (let held = left.reduce((t, x) => t + x.size, 0); left.length && held + size > ROOM;) { held -= left[0].size; gone.push(left.shift()!); }
  const { text: _, ...rest } = studio;
  await change('readwrite', (a, p) => {
    for (const x of gone) { a.delete(x.key); p.delete(x.key); }
    a.put({ key, build: BUILD, size, used: Date.now() } as About);
    p.put(rest, key);
  });
}
