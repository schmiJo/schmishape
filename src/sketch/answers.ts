// What the kernel said of sketches, their solved curves and the areas they close, kept between visits: a Part Studio with
// dozens of sketches asks for them one after another as it opens, which takes longer than building it. An answer is found
// by what was asked and all it follows from, and only by the same build of the app, so it's never one of anything else.
// They're a shortcut and never the only copy: whatever is missing is asked again.
const DB = 'schmishape-answers', ABOUT = 'about', TEXTS = 'texts';
/** All of them together may take about this much. Past that, those used longest ago go first. */
const ROOM = 100e6;
/** As many wait to be written at most: dragging a size asks for thousands that nobody comes back to. */
const WAITING = 600;
/** Nothing new for so long before they're written, in ms. */
const QUIET = 5000;
const BUILD = import.meta.env?.PROD ? import.meta.url : null;

interface About { key: string; build: string; size: number; used: number }

let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(ABOUT, { keyPath: 'key' }); r.result.createObjectStore(TEXTS); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

/** Those not written yet, the newest last, and those written that were used again. */
const fresh = new Map<string, string>(), used = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined, turn: Promise<void> = Promise.resolve();
const soon = () => { clearTimeout(timer); timer = setTimeout(() => void writeAnswers(), QUIET); };

export async function savedAnswer(key: string): Promise<string | undefined> {
  const waits = fresh.get(key);
  if (waits !== undefined) return waits;
  const d = BUILD ? await db() : null;
  if (!d) return undefined;
  const text = await new Promise<string | undefined>((resolve) => {
    try {
      const r = d.transaction(TEXTS).objectStore(TEXTS).get(`${BUILD} ${key}`);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
  if (text !== undefined) { used.add(key); soon(); }
  return text;
}

export function saveAnswer(key: string, text: string) {
  if (!BUILD) return;
  fresh.delete(key);
  fresh.set(key, text);
  if (fresh.size > WAITING) fresh.delete(fresh.keys().next().value!);
  soon();
}

/** Writes what's waiting, and lets go of what's too much. */
export function writeAnswers(): Promise<void> {
  return (turn = turn.then(async () => {
    clearTimeout(timer);
    const d = BUILD ? await db() : null, now = Date.now(), list = [...fresh], again = [...used];
    fresh.clear();
    used.clear();
    if (!d || (!list.length && !again.length)) return;
    await new Promise<void>((resolve) => {
      try {
        const t = d.transaction([ABOUT, TEXTS], 'readwrite'), about = t.objectStore(ABOUT), texts = t.objectStore(TEXTS);
        t.oncomplete = t.onabort = () => resolve();
        for (const [k, text] of list) {
          const key = `${BUILD} ${k}`;
          texts.put(text, key);
          about.put({ key, build: BUILD!, size: text.length, used: now } satisfies About);
        }
        for (const k of again) {
          const r = about.get(`${BUILD} ${k}`);
          r.onsuccess = () => { if (r.result) about.put({ ...r.result, used: now }); };
        }
        const r = about.getAll();
        r.onsuccess = () => {
          const all = (r.result as About[]).sort((a, b) => b.used - a.used);
          let held = 0;
          for (const a of all) if (a.build !== BUILD || (held += a.size) > ROOM) { about.delete(a.key); texts.delete(a.key); }
        };
      } catch {
        resolve();
      }
    });
  }).catch(() => {}));
}
