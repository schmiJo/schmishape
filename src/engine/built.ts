// What the kernel built from a large import, kept between visits: a new engine takes minutes to build one from its STEP
// text and moments to read it back. Only the kernel knows what's in the bytes. They're a shortcut and never the only copy,
// so whatever is missing, damaged or from another version is let go of, and the import is built from its text as before.

const DB = 'schmishape-built';
const ABOUT = 'about';
const BYTES = 'bytes';

/** All of it together may take this much, compressed. Past that, what was opened longest ago goes first. */
export const BUILT_ROOM = 400e6;

/**
 * What's known of an entry without unpacking it. `key` is the kernel's, of everything the import was built from: its
 * text, and also its id and options, so one text imported twice is two entries. `text` is the text's SHA-256 alone,
 * which is what a document being opened names. `version` is the kernel's number for how it writes these bytes.
 */
export interface BuiltAbout { key: string; text: string; version: number; size: number; used: number }

let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore(ABOUT, { keyPath: 'key' }).createIndex('text', 'text');
        r.result.createObjectStore(BYTES);
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

/**
 * Runs one transaction over both stores, so an entry and its bytes come and go together. Gives what `run`'s request
 * found once it's all written, or null when anything went wrong, no room included.
 */
async function change<T>(mode: IDBTransactionMode, run: (about: IDBObjectStore, bytes: IDBObjectStore) => IDBRequest<T> | void): Promise<{ found: T | undefined } | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    try {
      const t = d.transaction([ABOUT, BYTES], mode);
      const r = run(t.objectStore(ABOUT), t.objectStore(BYTES));
      t.oncomplete = () => resolve({ found: r ? r.result : undefined });
      t.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const through = (from: Blob, by: CompressionStream | DecompressionStream) => new Response(from.stream().pipeThrough(by as ReadableWritablePair));

export async function listBuilt(): Promise<BuiltAbout[]> {
  return (await change<BuiltAbout[]>('readonly', (about) => about.getAll()))?.found ?? [];
}

export async function dropBuilt(keys: string[]) {
  if (!keys.length) return;
  await change('readwrite', (about, bytes) => {
    for (const k of keys) {
      about.delete(k);
      bytes.delete(k);
    }
  });
}

/** Which entries have to go for `size` more bytes to fit: those of another version, then the ones used longest ago. */
export function makeRoom(all: BuiltAbout[], size: number, version: number, room = BUILT_ROOM): string[] {
  const gone = all.filter((e) => e.version !== version).map((e) => e.key);
  const left = all.filter((e) => e.version === version).sort((a, b) => a.used - b.used);
  let held = left.reduce((n, e) => n + e.size, 0);
  while (left.length && held + size > room) {
    const e = left.shift()!;
    held -= e.size;
    gone.push(e.key);
  }
  return gone;
}

/** Keeps what was built from an import. Says whether it's kept: without room for it, it isn't, and nothing is lost. */
export async function keepBuilt(of: { key: string; text: string; version: number }, bytes: Uint8Array<ArrayBuffer>, room = BUILT_ROOM): Promise<boolean> {
  let packed: Blob;
  try {
    packed = await through(new Blob([bytes]), new CompressionStream('gzip')).blob();
  } catch {
    return false;
  }
  if (packed.size > room) return false;
  await dropBuilt(makeRoom((await listBuilt()).filter((e) => e.key !== of.key), packed.size, of.version, room));
  const about: BuiltAbout = { key: of.key, text: of.text, version: of.version, size: packed.size, used: Date.now() };
  const done = await change('readwrite', (a, b) => {
    a.put(about);
    b.put(packed, of.key);
  });
  return done !== null;
}

/**
 * Everything built from these texts that's kept in the version the kernel reads, unpacked one at a time: a large one is
 * a hundred megabytes and more, so each should be handed on and let go of before the next. What can't be used is dropped,
 * and those in `skip` are left alone.
 */
export async function* findBuilt(texts: string[], version: number, skip: ReadonlySet<string> = new Set()): AsyncGenerator<{ key: string; bytes: Uint8Array<ArrayBuffer> }> {
  for (const text of new Set(texts)) {
    const entries = (await change<BuiltAbout[]>('readonly', (a) => a.index('text').getAll(text)))?.found ?? [];
    for (const { key, version: v } of entries) {
      if (skip.has(key)) continue;
      const bytes = v === version ? await unpack(key) : null;
      if (!bytes) {
        await dropBuilt([key]);
        continue;
      }
      // Only if it's still there: another window may have made room meanwhile.
      await change('readwrite', (a) => {
        const r = a.get(key);
        r.onsuccess = () => { if (r.result) a.put({ ...r.result, used: Date.now() }); };
      });
      yield { key, bytes };
    }
  }
}

async function unpack(key: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const packed = (await change<Blob | undefined>('readonly', (_, b) => b.get(key)))?.found;
  if (!packed) return null;
  try {
    // gzip carries a checksum of its own, so bytes that were damaged or cut short fail here.
    return new Uint8Array(await through(packed, new DecompressionStream('gzip')).arrayBuffer());
  } catch {
    return null;
  }
}
