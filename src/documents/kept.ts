// What the list of documents keeps between visits, in a store of its own: the cards' pictures, and in a browser the
// folders the person let it look in. Both are only a shortcut: without room for them pictures are made again.
const DB = 'schmishape-documents';
const PICTURES = 'pictures';
const FOLDERS = 'folders';
/** So many pictures stay, those looked at last. One is about 20 KB. */
const MOST = 400;

/** A document's picture, or why there's none. `key` says which file it's of, how large it was and when it was changed. */
export interface Picture { key: string; image?: string; why?: string; /** The app that couldn't make one: another may. */ build?: string; used: number }
/** A folder of the person's, in a browser that can keep one. */
export interface KeptFolder { id: string; handle: any }

let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { for (const s of [PICTURES, FOLDERS]) r.result.createObjectStore(s, { keyPath: s === PICTURES ? 'key' : 'id' }); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}
async function request<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const d = await db();
  if (!d) return undefined;
  return new Promise((resolve) => {
    try {
      const r = run(d.transaction(store, mode).objectStore(store));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** The pictures there are for these, by their keys. */
export async function findPictures(keys: string[]): Promise<Map<string, Picture>> {
  const wanted = new Set(keys), all = (await request<Picture[]>(PICTURES, 'readonly', (s) => s.getAll())) ?? [];
  return new Map(all.filter((p) => wanted.has(p.key) && (p.image || p.build === import.meta.url)).map((p) => [p.key, p]));
}
export async function keepPicture(p: Omit<Picture, 'used' | 'build'>) {
  await request(PICTURES, 'readwrite', (s) => s.put({ ...p, ...(p.image ? {} : { build: import.meta.url }), used: Date.now() } satisfies Picture));
  const all = (await request<Picture[]>(PICTURES, 'readonly', (s) => s.getAll())) ?? [];
  for (const old of all.sort((a, b) => b.used - a.used).slice(MOST)) void request(PICTURES, 'readwrite', (s) => s.delete(old.key));
}

export const keptFolders = async () => (await request<KeptFolder[]>(FOLDERS, 'readonly', (s) => s.getAll())) ?? [];
/** False if it can't be kept, so it's only there until the page closes. */
export const keepFolder = async (f: KeptFolder) => (await request(FOLDERS, 'readwrite', (s) => s.put(f))) !== undefined;
export const forgetFolder = (id: string) => request(FOLDERS, 'readwrite', (s) => s.delete(id));
