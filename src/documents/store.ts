import { enginesAtMost } from '../engine/cores';
import { batch, createSignal } from 'solid-js';
import { dark } from '../ui/theme';
import { createStore, reconcile } from 'solid-js/store';
import { finishSketch, session } from '../sketch/controller';
import { heavyText } from '../engine/client';
import { isDocumentFile, readDocument } from '../store/versions';
import type { Tab } from '../store/tabs';
import { setDocumentsOpen, toast } from '../store/ui';
import type { Renderer } from '../viewport/renderer';
import { Apart, Ended, TookTooLong, type Shown } from './frame';
import { contentKey, empty, type Source as Looked } from './content';
import { sort } from './views';
import { findShown, keepShown } from './here';
import { findPictures, keepPicture } from './kept';
import { can, findFiles, findVersions, type Found, type Item } from './list';
import { findPictures as findTabPictures, imageOf, keepPicture as keepTabPicture, pictureOf, type TabPicture } from './pictures';
import { tabsIn } from './read';

/**
 * The list of documents: what's in it, its pictures, and the one being previewed. Documents are read here and worked out
 * in a frame apart from the open one (frame.ts), and only `openIt` of one of them changes anything.
 */

/** A document larger than this isn't read for its picture, and one larger than the other not at all. */
const PICTURE_BYTES = 25e6, PREVIEW_BYTES = 120e6;
/** How long a tab may take to build, in ms. */
export const patience = { picture: 45_000, preview: 120_000 };

export type Source = 'files' | 'versions';
export const [source, setSource] = createSignal<Source>('files');
export const [query, setQuery] = createSignal('');
export const [found, setFound] = createSignal<Record<Source, Found | null>>({ files: null, versions: null });
export const [listError, setListError] = createSignal<string | null>(null);
export interface Card { image?: string; why?: string; busy?: boolean }
export const [cards, setCards] = createStore<Record<string, Card>>({});

interface Content { title: string; saved: string | null; entries: Record<string, string>; blobs: Record<string, string>; tabs: Tab[]; first: string[]; heavy: boolean }
export interface Preview {
  item: Item;
  /** Why it can't be previewed, and if so, whether it can be opened all the same. */
  why?: string;
  broken?: boolean;
  content?: Content;
  tab?: string;
  shown?: Shown;
  /** The tab's picture as it's kept, in place of `shown` until that's there. */
  image?: TabPicture;
  /** Why this one tab can't be shown. */
  tabWhy?: string;
  /** What's being done just now. */
  busy?: string;
}
export const [preview, setPreview] = createSignal<Preview | null>(null);
/** The view that draws the preview, and the pictures of the cards. */
export const [stage, setStage] = createSignal<Renderer | null>(null);

/** Each is drawn once for light and once for dark, as the view is. */
const keyIn = (i: Item, inDark: boolean) => (i.kind === 'version' ? i.id : `${i.id}|${i.size}|${i.modified}`) + (inDark ? '|dark' : '');
export const pictureKey = (i: Item) => keyIn(i, dark());
export const matching = () => {
  const words = query().trim().toLowerCase().split(/\s+/).filter(Boolean);
  return sorted((found()[source()]?.items ?? []).filter((i) => words.every((w) => i.name.toLowerCase().includes(w))));
};
const byName = (a: Item, b: Item) => a.name.localeCompare(b.name, undefined, { numeric: true });
/** In the order that's chosen. The list comes newest first, with an open one that nothing is known of at the top. */
function sorted(list: Item[]) {
  const { by, down } = sort();
  if (by === 'name') list.sort(byName);
  if (by === 'size') list.sort((a, b) => (a.size ?? 0) - (b.size ?? 0) || byName(b, a));
  return (by === 'changed' ? !down : down) ? list.reverse() : list;
}

// ----- Reading one -----

const megabytes = (n: number) => `${(n / 1e6).toFixed(0)} MB`;
const sourceOf = (c: Pick<Content, 'tabs' | 'entries'>): Looked => ({ tabs: c.tabs, read: (key) => c.entries[key] ?? null });
/** What's in a file. The errors are for reading. */
export function contentOf(text: string, name: string): Content {
  let d: Pick<Content, 'title' | 'saved' | 'entries' | 'blobs'>;
  if (isDocumentFile(text) || /\.schmishape$/i.test(name)) d = readDocument(text);
  else {
    // One Part Studio, which is shown as a document with nothing else in it.
    let part: any = null;
    try { part = JSON.parse(text); } catch { throw new Error('It’s damaged or cut short.'); }
    if (!Array.isArray(part?.features)) throw new Error('It isn’t a CoreShape part.');
    d = { title: '', saved: null, blobs: {}, entries: { 'schmishape.tabs': JSON.stringify({ tabs: [{ id: 't1', kind: 'part-studio', name: name.replace(/\.[^.]+$/, ''), parent: null }], active: 't1' }), 'schmishape.document.t1': text } };
  }
  const { tabs, active } = tabsIn(d.entries['schmishape.tabs']);
  if (!tabs.some((t) => t.kind !== 'folder')) throw new Error('It has no tabs in it.');
  // The one that was open last says most of it, and else an assembly.
  const rank = (t: Tab) => (t.id === active ? 0 : t.kind === 'assembly' ? 1 : t.kind === 'part-studio' ? 2 : 3);
  const first = tabs.filter((t) => !empty(sourceOf({ tabs, entries: d.entries }), t)).sort((a, b) => rank(a) - rank(b)).map((t) => t.id);
  return { ...d, tabs, first, heavy: Object.values(d.entries).some(heavyText) };
}

/** Why a file can't be read, without what the desktop app's window puts before it. */
function unread(e: Error): never {
  const why = e.message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, '');
  throw new Error(/ENOENT|could not be found/.test(why) || e.name === 'NotFoundError' ? 'It isn’t there any more.' : `It can’t be read. ${why}`);
}

// ----- Pictures -----

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A picture is kept, and that there's none only if finding out took long: anything else may be better next time. */
function settle(item: Item, card: Card, keep = !!card.image) {
  const key = pictureKey(item);
  setCards(key, reconcile(card));
  // Without its date there's no telling whether it's still the same file next time.
  if (keep && item.modified !== null) void keepPicture({ key, ...card });
}

/** The same picture for light and for dark, whichever it is now. */
function settlePicture(item: Item, p: TabPicture) {
  const now = pictureKey(item);
  for (const inDark of [false, true]) {
    const image = imageOf(p, inDark), key = keyIn(item, inDark);
    if (!image) continue;
    if (key === now) setCards(key, reconcile({ image }));
    else setCards(key, { image, why: undefined, busy: false });
    if (item.modified !== null) void keepPicture({ key, image });
  }
}
/** Draws what a tab of a document shows and keeps it by its content, for this list and for when it's open. */
async function draw(content: Content, tab: string, shown: Shown): Promise<TabPicture | null> {
  const from = sourceOf(content), key = contentKey(from, tab), full = contentKey(from, tab, true), drawn = await pictureOf(shown, stage()).catch((e) => { if (shown.kind === 'model') throw e; return null; });
  const p = drawn && { key: (await key) ?? '', ...drawn };
  if (p?.key) await keepTabPicture(p);
  await keepShown(await full, shown);
  return p;
}
const kept = async (content: Content, tab: string) => { const key = await contentKey(sourceOf(content), tab), p = key ? (await findTabPictures([key])).get(key) : undefined; return p && !p.why ? p : null; };

let wanted: Item[] = [], lanes = 0, opened = 0;
/** The frames pictures are being made in. */
const making = new Set<Apart>();
const stopMaking = () => { for (const m of [...making]) m.end(); };
/** Says which cards are in sight, so that those get their pictures: as many at a time as there may be engines. */
export function want(items: Item[]) {
  wanted = items;
  work();
}
const previewBusy = () => { const p = preview(); return !!p && !p.why && (!p.content || !!p.busy); };
/** What's being previewed comes first. */
const nextWanted = () => (opened && current && !previewBusy() ? wanted.find((i) => !cards[pictureKey(i)]) : undefined);
function work() {
  while (lanes < enginesAtMost() && nextWanted()) void lane();
}
async function lane() {
  lanes++;
  const mine = opened;
  try {
    // A card is taken by being marked as busy, which `makePicture` does before it waits for anything.
    for (let next; mine === opened && lanes <= enginesAtMost() && (next = nextWanted());) {
      await makePicture(next);
      await wait(30);
    }
  } finally {
    lanes--;
    work();
  }
}

async function makePicture(item: Item) {
  const key = pictureKey(item), mine = opened;
  setCards(key, { busy: true });
  let last: Error | null = null, frame: Apart | null = null;
  try {
    if ((item.size ?? 0) > PICTURE_BYTES) throw new Error(`It’s ${megabytes(item.size!)}, too large for a picture here.`);
    const text = await item.read().catch(unread);
    if (mine !== opened) return;
    const content = contentOf(text, item.name);
    // One that was open here, or looked at, has it by what's in it.
    const there = content.first[0] ? await kept(content, content.first[0]) : null;
    if (mine !== opened) return;
    if (there) return settlePicture(item, there);
    if (content.heavy) throw new Error('Its large import takes minutes to build.');
    if (previewBusy()) throw new Ended();
    frame = new Apart(content.entries, content.blobs);
    making.add(frame);
    for (const tab of content.first.slice(0, 3)) {
      try {
        const p = await draw(content, tab, await frame.show(tab, patience.picture));
        if (p) return settlePicture(item, p);
      } catch (e) {
        if (e instanceof Ended || e instanceof TookTooLong) throw e;
        last = e as Error;
      }
    }
    settle(item, { why: last ? last.message : 'There’s nothing in it to show.' });
  } catch (e) {
    if (mine !== opened) return;
    // It makes way for a preview, and has its turn again after that.
    if (e instanceof Ended) setCards(key, undefined!);
    else if (e instanceof TookTooLong) settle(item, { why: 'It takes too long to build for a picture.' }, true);
    else settle(item, { why: (e as Error).message });
  } finally {
    if (frame) { frame.end(); making.delete(frame); }
  }
}

// ----- The preview -----

let apart: Apart | null = null, turn = 0;
let seen = new Map<string, Shown>();
const change = (more: Partial<Preview>) => setPreview((p) => p && { ...p, ...more });

function endPreview() {
  turn++;
  apart?.end();
  apart = null;
  seen = new Map();
}
export function dropPreview() {
  endPreview();
  setPreview(null);
  work();
}

/** Previews a document. With `soon` it waits a moment, as the arrow keys go past many. */
export async function choose(item: Item, soon = false) {
  if (preview()?.item === item) return;
  endPreview();
  const mine = turn;
  setPreview({ item });
  stopMaking();
  if (soon) await wait(200);
  if (mine !== turn) return;
  try {
    if ((item.size ?? 0) > PREVIEW_BYTES) return change({ why: `It’s ${megabytes(item.size!)}, too large to preview. It can still be opened.` });
    const text = await item.read().catch(unread);
    if (mine !== turn) return;
    const content = contentOf(text, item.name), tab = content.first[0] ?? content.tabs.find((t) => t.kind !== 'folder')!.id;
    change({ content });
    await showTab(tab);
  } catch (e) {
    if (mine === turn) change({ why: (e as Error).message, broken: true });
  } finally {
    work();
  }
}

/** Shows another tab of the document being previewed. */
export async function showTab(tab: string) {
  const p = preview(), mine = turn;
  if (!p?.content || (p.tab === tab && !p.tabWhy)) return;
  const { content, item } = p;
  // One that's still being built for a tab that isn't wanted any more is ended.
  if (p.busy) { apart?.end(); apart = null; }
  const known = seen.get(tab);
  change({ tab, shown: known, image: undefined, tabWhy: undefined, busy: known ? undefined : 'Reading' });
  if (known) return;
  const still = () => mine === turn && preview()?.tab === tab;
  try {
    // What was looked at before is there at once, as long as nothing it's made from has changed.
    const from = sourceOf(content), image = kept(content, tab), before = await findShown(await contentKey(from, tab, true));
    if (before && mine === turn) seen.set(tab, before);
    if (!still()) return;
    if (before) {
      change({ shown: before, busy: undefined });
      const p = tab === content.first[0] && !cards[pictureKey(item)]?.image ? await image : null;
      if (p && mine === turn) settlePicture(item, p);
      return;
    }
    const p = await image;
    if (!still()) return;
    if (p) change({ image: p });
    if (!apart || apart.gone) apart = new Apart(content.entries, content.blobs);
    const shown = await apart.show(tab, patience.preview, (busy) => { if (still()) change({ busy }); });
    if (mine !== turn) return;
    seen.set(tab, shown);
    if (preview()?.tab === tab) change({ shown, busy: undefined });
    const drawn = await draw(content, tab, shown).catch(() => null);
    if (drawn && mine === turn && tab === content.first[0] && !cards[pictureKey(item)]?.image) settlePicture(item, drawn);
  } catch (e) {
    if (mine !== turn || e instanceof Ended || preview()?.tab !== tab) return;
    change({ tabWhy: (e as Error).message, busy: undefined });
  } finally {
    work();
  }
}

// ----- The list -----

let loading = 0, current = false;
/** Looks for the documents again. */
export async function load(which: Source = source()) {
  const mine = ++loading;
  current = false;
  setListError(null);
  try {
    const list: Found = which === 'files' ? await findFiles() : { items: await findVersions(), folders: [], cut: false };
    const kept = await findPictures(list.items.map(pictureKey));
    if (mine !== loading) return;
    // What's listed already stays the same card, so that nothing flickers.
    const before = new Map((found()[which]?.items ?? []).map((i) => [`${pictureKey(i)}|${i.open}|${i.folder}`, i]));
    list.items = list.items.map((i) => { const was = before.get(`${pictureKey(i)}|${i.open}|${i.folder}`); return was && i.modified !== null ? Object.assign(was, { read: i.read, openIt: i.openIt, show: i.show }) : i; });
    // And a folder the same row, so that a click on it as the list comes in isn't lost.
    const places = found()[which]?.folders ?? [];
    list.folders = list.folders.map((f) => places.find((p) => p.id === f.id && p.path === f.path && p.state === f.state) ?? f);
    batch(() => {
      for (const [key, p] of kept) if (!cards[key]) setCards(key, p.image ? { image: p.image } : { why: p.why });
      setFound((f) => ({ ...f, [which]: list }));
    });
    current = true;
    work();
  } catch (e) {
    if (mine !== loading) return;
    setFound((f) => ({ ...f, [which]: { items: [], folders: [], cut: false } }));
    setListError((e as Error).message);
  }
}
export function switchTo(which: Source) {
  if (which === source()) return;
  dropPreview();
  setSource(which);
  void load(which);
}

export function openList() {
  opened++;
  setQuery('');
  setSource(can() === 'no-picker' ? 'versions' : 'files');
  void load();
}
/** Ends whatever is going on for the list, its frames and engines too. */
export function closeList() {
  opened++;
  loading++;
  wanted = [];
  stopMaking();
  endPreview();
  setPreview(null);
  // One that was being made, or couldn't be, has its turn when it's opened again.
  for (const [key, c] of Object.entries(cards)) if (c.busy || c.why) setCards(key, undefined!);
}

/** Opens the one that's chosen, in place of the open document, which is kept as a version first. */
export async function openChosen() {
  const p = preview();
  if (!p || p.broken) return;
  setDocumentsOpen(false);
  if (p.item.open) return;
  // Going on to another document keeps a sketch, as going to another tab does.
  if (session()) {
    await finishSketch();
    if (session()) return;
  }
  try {
    await p.item.openIt();
  } catch (e) {
    toast(`${p.item.name} couldn't be opened. ${(e as Error).message}`, 'error');
  }
}
