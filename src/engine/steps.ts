// What slow steps of a document built, kept between visits: a document that took minutes to build then opens in seconds.
// Only the kernel knows what's in the bytes, and it goes by `key`, which comes from everything the step's result depends
// on: bytes that don't fit exactly are never taken. So all that's here is a shortcut. Whatever is missing or damaged is
// built as before.
//
// Which steps to hand in for a document is said by a list for it. A list goes by what the document says, not by its name
// or tab, as the same document can come from a file, a version or the autosave.

import { createSignal } from 'solid-js';

const DB = 'schmishape-steps';
const LISTS = 'lists', ABOUT = 'about', BYTES = 'bytes';

/** How many megabytes one document's steps may take, and those of all documents together. */
export interface StepRoom { document: number; all: number }
export const USUAL_ROOM: StepRoom = { document: 200, all: 600 };
/** More than a gigabyte or two for one document would have to go through the kernel's memory as it opens. */
export const MOST_ROOM: StepRoom = { document: 2000, all: 50_000 };
const ROOM_KEY = 'schmishape.step-room';
/** What can be kept of what's asked for: whole megabytes, and never less for all than for one. */
function fitting(r: Partial<StepRoom>): StepRoom {
  const of = (k: keyof StepRoom) => (Number.isFinite(r[k]) ? Math.min(MOST_ROOM[k], Math.max(0, Math.round(r[k]!))) : USUAL_ROOM[k]);
  return { document: of('document'), all: Math.max(of('all'), of('document')) };
}
function loadRoom(): StepRoom {
  try {
    return fitting(JSON.parse(localStorage.getItem(ROOM_KEY) ?? '{}') ?? {});
  } catch {
    return USUAL_ROOM;
  }
}
const [stepRoom, setRoomSignal] = createSignal<StepRoom>(loadRoom());
export { stepRoom };

/** What tests change. `least` is the ms a step took from which on it's kept, and `after` how long it has to be quiet before. */
export const stepSettings = {
  least: 100,
  after: 4000,
  /** What one document's steps may take, and those of all documents together, in bytes. */
  room: stepRoom().document * 1e6,
  allRoom: stepRoom().all * 1e6,
  /** Another document is taken for this one, changed, if at least this part of its features is the same. */
  alike: 0.5,
};

export interface StepKey { key: string; feature: number; ms: number }
/** `line` is shared by the states one document has had. */
export interface StepList { id: string; line: string; build: string; prints: string[]; keys: StepKey[]; used: number; /** Its Part Studio was deleted, at this time. */ gone?: number }
export interface StepAbout { key: string; size: number; /** Taking it out crashed the kernel, so it isn't tried again. */ bad?: boolean }

/**
 * Beside its steps, a document's lists name where its free-form surfaces meet, as the kernel found it: it's asked again for
 * nearly every edit. There's one for all the states of a document, and it can hold some of others that were open in the
 * same kernel, so it's never part of a file.
 */
export const answersOf = (build: string, line: string) => `answers:${build}:${line}`;
export const isAnswers = (key: string) => key.startsWith('answers:');
/** What it may take, in bytes. More makes nothing quicker. */
export const ANSWERS_ROOM = 8e6;

/** States of one document whose steps are kept: the last few, for going back. */
const STATES = 3;
const LOADED = Date.now();

let opening: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore(LISTS, { keyPath: 'id' });
        r.result.createObjectStore(ABOUT, { keyPath: 'key' });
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

/** One transaction. Gives what `run`'s request found once it's all written, or null when anything went wrong. */
async function change<T>(stores: string[], mode: IDBTransactionMode, run: (of: (name: string) => IDBObjectStore) => IDBRequest<T> | void): Promise<{ found: T | undefined } | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((resolve) => {
    try {
      const t = d.transaction(stores, mode), r = run((n) => t.objectStore(n));
      t.oncomplete = () => resolve({ found: r ? r.result : undefined });
      t.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** A short number of a text. Two that come to the same only cost offering steps the kernel won't take. */
function hash(s: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** What a document is known by: each feature, and all of it together. Names and what the app keeps with it change no shape. */
export function printsOf(text: string): { id: string; prints: string[] } | null {
  try {
    const d = JSON.parse(text);
    if (!Array.isArray(d.features) || !d.features.length) return null;
    const prints = d.features.map((f: any) => {
      const { name: _, app: __, ...rest } = f;
      // A large text is there whole in a file, and only named in what the page keeps.
      if (rest.text !== undefined) rest.text = typeof rest.text === 'string' ? rest.text.length : rest.text?.bytes;
      return `${f.id}:${hash(JSON.stringify(rest))}`;
    });
    return { id: hash(JSON.stringify([d.parameters ?? [], prints])), prints };
  } catch {
    return null;
  }
}

const allLists = async () => (await change<StepList[]>([LISTS], 'readonly', (s) => s(LISTS).getAll()))?.found ?? [];
export const listSteps = async () => ({
  lists: await allLists(),
  about: (await change<StepAbout[]>([ABOUT], 'readonly', (s) => s(ABOUT).getAll()))?.found ?? [],
});

/**
 * The list for this document, or without one that of the document most like it, as when it was changed in its last moments
 * or somewhere else. Which are for another build isn't said here: the kernel doesn't take those.
 */
export async function findList(text: string, build: string): Promise<StepList | null> {
  const is = printsOf(text);
  if (!is) return null;
  const all = (await allLists()).filter((l) => l.build === build);
  let best = all.find((l) => l.id === `${build}/${is.id}`) ?? null;
  if (!best) {
    const own = new Set(is.prints);
    let most = 0;
    for (const l of all) {
      const same = l.prints.filter((p) => own.has(p)).length;
      if (same >= stepSettings.alike * Math.max(l.prints.length, own.size) && (same > most || (same === most && l.used > best!.used))) { most = same; best = l; }
    }
  }
  if (best) {
    const { id } = best;
    // Only if it's still there: another window may have made room meanwhile.
    await change([LISTS], 'readwrite', (s) => {
      const r = s(LISTS).get(id);
      r.onsuccess = () => { if (r.result) { const { gone: _, ...l } = r.result; s(LISTS).put({ ...l, used: Date.now() }); } };
    });
  }
  return best;
}

/** Those steps' bytes, one after the other, as together they can be a hundred megabytes and more. */
export async function* stepBytes(keys: string[]): AsyncGenerator<{ key: string; bytes: Uint8Array<ArrayBuffer> }> {
  for (const key of keys) {
    const bytes = (await change<ArrayBuffer | undefined>([BYTES], 'readonly', (s) => s(BYTES).get(key)))?.found;
    if (bytes) yield { key, bytes: new Uint8Array(bytes) };
  }
}

/** Which of these are kept, and how large each is. Those that can't be are there too. */
export async function knownSteps(keys: string[]): Promise<Map<string, StepAbout>> {
  const want = new Set(keys);
  return new Map(((await change<StepAbout[]>([ABOUT], 'readonly', (s) => s(ABOUT).getAll()))?.found ?? []).filter((a) => want.has(a.key)).map((a) => [a.key, a]));
}

export async function keepStep(key: string, bytes: Uint8Array<ArrayBuffer>): Promise<boolean> {
  return (await change([ABOUT, BYTES], 'readwrite', (s) => {
    s(ABOUT).put({ key, size: bytes.length } satisfies StepAbout);
    s(BYTES).put(bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer, key);
  })) !== null;
}
export const neverStep = (key: string) => change([ABOUT, BYTES], 'readwrite', (s) => { s(ABOUT).put({ key, size: 0, bad: true } satisfies StepAbout); s(BYTES).delete(key); });

export async function dropSteps(keys: string[]) {
  if (keys.length) await change([ABOUT, BYTES], 'readwrite', (s) => { for (const k of keys) { s(ABOUT).delete(k); s(BYTES).delete(k); } });
}

export const keepList = async (l: Omit<StepList, 'used'>) => (await change([LISTS], 'readwrite', (s) => { s(LISTS).put({ ...l, used: Date.now() } satisfies StepList); })) !== null;

/**
 * What has to go: lists of other builds and of what was deleted, states of a document past the last few or past its room,
 * the documents used longest ago when all is too much, and then every step no list names any more.
 */
export function spare(lists: StepList[], about: StepAbout[], builds: string[], { room, allRoom } = stepSettings): { lists: string[]; keys: string[] } {
  const size = new Map(about.map((a) => [a.key, a.size])), gone: string[] = [], kept: StepList[] = [];
  // What was deleted in this visit can still be put back.
  const good = lists.filter((l) => builds.includes(l.build) && !(l.gone && l.gone < LOADED)).sort((a, b) => b.used - a.used);
  const fresh = new Set(good);
  gone.push(...lists.filter((l) => !fresh.has(l)).map((l) => l.id));
  const lines = new Map<string, { states: number; keys: Set<string>; size: number }>(), all = new Set<string>();
  let total = 0;
  for (const l of good) {
    const of = lines.get(l.line) ?? { states: 0, keys: new Set(), size: 0 }, sum = (known: Set<string>) => l.keys.reduce((n, k) => n + (known.has(k.key) ? 0 : size.get(k.key) ?? 0), 0);
    const more = sum(of.keys), moreInAll = sum(all);
    if (of.states >= STATES || (of.states && of.size + more > room) || (kept.length && total + moreInAll > allRoom)) { gone.push(l.id); continue; }
    of.states++;
    of.size += more;
    total += moreInAll;
    for (const { key } of l.keys) { of.keys.add(key); all.add(key); }
    lines.set(l.line, of);
    kept.push(l);
  }
  return { lists: gone, keys: about.filter((a) => !all.has(a.key)).map((a) => a.key) };
}

/** Lets go of what's too much, all in one transaction, so that a list another window writes meanwhile keeps its steps. */
export async function tidySteps(builds: string[]) {
  await change([LISTS, ABOUT, BYTES], 'readwrite', (s) => {
    const lists = s(LISTS).getAll();
    lists.onsuccess = () => {
      const about = s(ABOUT).getAll();
      about.onsuccess = () => {
        const out = spare(lists.result, about.result, builds);
        for (const id of out.lists) s(LISTS).delete(id);
        for (const k of out.keys) { s(ABOUT).delete(k); s(BYTES).delete(k); }
      };
    };
  });
}

/**
 * A Part Studio was deleted: its steps go, at once or, while it can still be put back, on the next visit. Not if one of
 * `others`, the document's other Part Studios, is a state of the same one, as a copy is.
 */
export async function forgetSteps(text: string, others: string[], atOnce: boolean) {
  const is = printsOf(text);
  if (!is) return;
  const all = await allLists(), lines = (ids: string[]) => new Set(all.filter((l) => ids.includes(l.id.split('/')[1])).map((l) => l.line));
  const mine = lines([is.id]), theirs = lines(others.flatMap((t) => printsOf(t)?.id ?? []));
  const go = all.filter((l) => mine.has(l.line) && !theirs.has(l.line));
  if (!go.length) return;
  await change([LISTS], 'readwrite', (s) => { for (const l of go) if (atOnce) s(LISTS).delete(l.id); else s(LISTS).put({ ...l, gone: Date.now() }); });
  if (atOnce) await tidySteps([...new Set(all.map((l) => l.build))]);
}

const roomListeners: (() => void)[] = [];
/** Calls back when the room is changed, here or in another window. */
export const onStepRoom = (f: () => void) => { roomListeners.push(f); };
function takeRoom(r: StepRoom) {
  setRoomSignal(r);
  stepSettings.room = r.document * 1e6;
  stepSettings.allRoom = r.all * 1e6;
  roomListeners.forEach((f) => f());
}
/** Changes the room. With less than before, what's too much goes at once, the quickest steps of a document first. */
export async function setStepRoom(given: Partial<StepRoom>): Promise<StepRoom> {
  // Whichever is said counts, and the other makes way.
  const all = given.all ?? stepRoom().all, r = fitting({ all, document: given.document ?? Math.min(stepRoom().document, all) });
  try {
    if (r.document === USUAL_ROOM.document && r.all === USUAL_ROOM.all) localStorage.removeItem(ROOM_KEY);
    else localStorage.setItem(ROOM_KEY, JSON.stringify(r));
  } catch { /* It only costs remembering this for next time. */ }
  takeRoom(r);
  const { lists, about } = await listSteps(), size = new Map(about.map((a) => [a.key, a.size]));
  const less = lists.flatMap((l) => {
    let sum = 0;
    const keys = l.keys.filter((k) => { const n = size.get(k.key) ?? 0; if (sum + n > stepSettings.room) return false; sum += n; return true; });
    return keys.length < l.keys.length ? [{ ...l, keys }] : [];
  });
  if (less.length) await change([LISTS], 'readwrite', (s) => { for (const l of less) s(LISTS).put(l); });
  await tidySteps([...new Set(lists.map((l) => l.build))]);
  return r;
}
/** How many megabytes are taken now. */
export const stepsUsed = async () => (await listSteps()).about.reduce((n, a) => n + a.size, 0) / 1e6;
// Changed in another window, which lets go of what's too much.
window.addEventListener('storage', (e) => { if (e.key === ROOM_KEY || e.key === null) takeRoom(loadRoom()); });
