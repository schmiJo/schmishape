// What was made from Part Studios, kept between visits: their parts for assemblies, as reading one builds it from nothing,
// which for a gearbox's housing takes longer than all the rest of its assembly, and their shape as it was last on show
// (src/store/last.ts). They're found by the whole text they were made from, and only by the same build of the app.
// They're a shortcut and never the only copy, so whatever is missing is made again.
import { fasterVolumes } from '../engine/measuring';
import type { StudioParts } from './parts';

const DB = 'schmishape-parts';
const ABOUT = 'about';
const PARTS = 'parts';
/** All of them together may take about this much. Past that, those used longest ago go first. */
const ROOM = 200e6;
/** The built app's own file, whose name changes with anything in it, the engine too. While it's worked on nothing is kept. */
const BUILD = import.meta.env?.PROD ? import.meta.url : null;

interface About { key: string; build: string; size: number; used: number; /** What's kept is under this key, as another text comes to the same. */ of?: string; /** A little more, which can change by itself. */ note?: unknown }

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

/** What was measured the slower way is kept beside what was measured the faster one, as they differ in the last digits. */
const ofWay = (kind: string) => (fasterVolumes() ? kind : `${kind}before:`);

/** What's kept of a text. `kind` tells apart what's made from the same one. */
export async function find<T>(kind: string, text: string): Promise<{ kept: T; note: unknown } | null> {
  kind = ofWay(kind);
  const sum = BUILD && (await keyOf(text));
  if (!sum) return null;
  const get = (key: string) => change<About | undefined>('readonly', (a) => a.get(key));
  let about = await get(kind + sum);
  if (about?.of && about.build === BUILD) about = await get(about.of);
  if (!about || about.build !== BUILD) return null;
  const { key } = about, kept = await change<T | undefined>('readonly', (_, p) => p.get(key));
  if (!kept) return null;
  // Only if it's still there: another window may have made room meanwhile.
  void change('readwrite', (a) => { const r = a.get(key); r.onsuccess = () => { if (r.result) a.put({ ...r.result, used: Date.now() }); }; });
  return { kept, note: about.note };
}

/**
 * Keeps what was made from a text, and from `also`, another one that comes to the same. All of its kind may take `room`,
 * and what was used longest ago goes first.
 */
export async function keep(kind: string, text: string, what: object, size: number, { room = ROOM, note, also }: { room?: number; note?: unknown; also?: string } = {}) {
  kind = ofWay(kind);
  const sum = BUILD && (await keyOf(text)), other = also !== undefined && also !== text ? await keyOf(also) : null;
  if (!sum || size > room / 2) return;
  const key = kind + sum, mine = kind.split(':')[0];
  const all = ((await change<About[]>('readonly', (a) => a.getAll())) ?? []).filter((x) => x.key !== key);
  const gone = all.filter((x) => x.build !== BUILD);
  let left = all.filter((x) => x.build === BUILD).sort((x, y) => x.used - y.used);
  const drop = (from: About[], most: number) => {
    for (let held = from.reduce((t, x) => t + x.size, 0); from.length && held + size > most;) { const x = from.shift()!; held -= x.size; gone.push(x); }
    left = left.filter((x) => !gone.includes(x));
  };
  if (room < ROOM) drop(left.filter((x) => (x.key.includes(':') ? x.key.split(':')[0] : '') === mine), room);
  drop([...left], ROOM);
  gone.push(...left.filter((x) => x.of && x.of !== key && !left.some((y) => y.key === x.of)));
  await change('readwrite', (a, p) => {
    for (const x of gone) { a.delete(x.key); p.delete(x.key); }
    a.put({ key, build: BUILD, size, used: Date.now(), note } as About);
    p.put(what, key);
    if (other) a.put({ key: kind + other, build: BUILD, size: 0, used: Date.now(), of: key } as About);
  });
}

/** Changes the note of what's kept of a text, if anything is. */
export async function setNote(kind: string, text: string, note: unknown) {
  kind = ofWay(kind);
  const sum = BUILD && (await keyOf(text));
  if (sum) await change('readwrite', (a) => { const r = a.get(kind + sum); r.onsuccess = () => { if (r.result?.build === BUILD && !r.result.of) a.put({ ...r.result, note }); }; });
}

export async function findParts(text: string): Promise<StudioParts | null> {
  const found = await find<Omit<StudioParts, 'text'>>('', text);
  return found && { ...found.kept, text };
}

const bytes = (s: StudioParts) => s.parts.reduce((t, p) => t + p.positions.byteLength + p.normals.byteLength + p.faceIds.byteLength + p.indices.byteLength + p.segments.byteLength + p.segmentIds.byteLength + 500 * (p.faces.length + p.edges.length), 1000);

export async function keepParts(text: string, studio: StudioParts) {
  const { text: _, ...rest } = studio;
  await keep('', text, rest, bytes(studio));
}
