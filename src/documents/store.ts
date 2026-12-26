import { batch, createSignal } from 'solid-js';
import { dark } from '../ui/theme';
import { createStore, reconcile } from 'solid-js/store';
import { finishSketch, session } from '../sketch/controller';
import { heavyText } from '../engine/client';
import { isDocumentFile, readDocument } from '../store/versions';
import type { Tab } from '../store/tabs';
import { setDocumentsOpen, toast } from '../store/ui';
import type { Renderer } from '../viewport/renderer';
import type { V3 } from '../viewport/math';
import { Apart, Ended, TookTooLong, type Shown } from './frame';
import { findPictures, keepPicture } from './kept';
import { can, findFiles, findVersions, type Found, type Item } from './list';
import { tabsIn } from './read';

/**
 * The list of documents: what's in it, its pictures, and the one being previewed. Documents are read here and worked out
 * in a frame apart from the open one (frame.ts), and only `openIt` of one of them changes anything.
 */

/** A document larger than this isn't read for its picture, and one larger than the other not at all. */
const PICTURE_BYTES = 25e6, PREVIEW_BYTES = 120e6;
/** How long a tab may take to build, in ms. */
export const patience = { picture: 45_000, preview: 120_000 };
export const PICTURE_SIZE: [number, number] = [360, 240];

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
  /** Why this one tab can't be shown. */
  tabWhy?: string;
  /** What's being done just now. */
  busy?: string;
}
export const [preview, setPreview] = createSignal<Preview | null>(null);
/** The view that draws the preview, and the pictures of the cards. */
export const [stage, setStage] = createSignal<Renderer | null>(null);

/** Each is drawn once for light and once for dark, as the view is. */
export const pictureKey = (i: Item) => (i.kind === 'version' ? i.id : `${i.id}|${i.size}|${i.modified}`) + (dark() ? '|dark' : '');
export const matching = () => {
  const words = query().trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (found()[source()]?.items ?? []).filter((i) => words.every((w) => i.name.toLowerCase().includes(w)));
};

// ----- Reading one -----

const megabytes = (n: number) => `${(n / 1e6).toFixed(0)} MB`;
/** A tab with nothing in it, which there's no use in showing first. */
function empty(t: Tab, entries: Record<string, string>) {
  if (t.kind === 'folder') return true;
  if (t.kind === 'drawing') return !entries[`schmishape.drawing.${t.id}`];
  try {
    const d = JSON.parse(entries[`schmishape.${t.kind === 'assembly' ? 'assembly' : 'document'}.${t.id}`]);
    return !(t.kind === 'assembly' ? d.instances : d.features)?.length;
  } catch {
    return true;
  }
}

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
  const first = tabs.filter((t) => !empty(t, d.entries)).sort((a, b) => rank(a) - rank(b)).map((t) => t.id);
  return { ...d, tabs, first, heavy: Object.values(d.entries).some(heavyText) };
}

/** Why a file can't be read, without what the desktop app's window puts before it. */
function unread(e: Error): never {
  const why = e.message.replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, '');
  throw new Error(/ENOENT|could not be found/.test(why) || e.name === 'NotFoundError' ? 'It isn’t there any more.' : `It can’t be read. ${why}`);
}

// ----- Pictures -----

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sheetPicture(s: Shown & { kind: 'sheet' }): Promise<string> {
  const url = URL.createObjectURL(new Blob([s.svg], { type: 'image/svg+xml' })), [w, h] = PICTURE_SIZE;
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
    return c.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
async function pictureOf(s: Shown): Promise<string | null> {
  if (s.kind === 'sheet') return sheetPicture(s);
  const r = stage();
  if (!s.mesh.indices.length) return null;
  if (!r) throw new Error('This window can’t draw 3D.');
  return `data:image/png;base64,${r.picture({ model: { mesh: s.mesh, colors: new Map<number, V3>(s.colors) }, points: s.mesh.positions, rot: r.camera.viewRot('iso'), size: PICTURE_SIZE })}`;
}
/** A picture is kept, and that there's none only if finding out took long: anything else may be better next time. */
function settle(item: Item, card: Card, keep = !!card.image) {
  const key = pictureKey(item);
  setCards(key, reconcile(card));
  // Without its date there's no telling whether it's still the same file next time.
  if (keep && item.modified !== null) void keepPicture({ key, ...card });
}

let wanted: Item[] = [], working = false, making: Apart | null = null, opened = 0;
/** Says which cards are in sight, so that those get their pictures, one after the other. */
export function want(items: Item[]) {
  wanted = items;
  void work();
}
const previewBusy = () => { const p = preview(); return !!p && !p.why && (!p.content || !!p.busy); };
async function work() {
  if (working) return;
  working = true;
  const mine = opened;
  try {
    // What's being previewed comes first.
    for (let next; mine === opened && current && !previewBusy() && (next = wanted.find((i) => !cards[pictureKey(i)]));) {
      await makePicture(next);
      await wait(30);
    }
  } finally {
    working = false;
    // The list was closed and opened again meanwhile.
    if (mine !== opened && opened) void work();
  }
}

async function makePicture(item: Item) {
  const key = pictureKey(item), mine = opened;
  setCards(key, { busy: true });
  let last: Error | null = null;
  try {
    if ((item.size ?? 0) > PICTURE_BYTES) throw new Error(`It’s ${megabytes(item.size!)}, too large for a picture here.`);
    const text = await item.read().catch(unread);
    if (mine !== opened) return;
    const content = contentOf(text, item.name);
    if (content.heavy) throw new Error('Its large import takes minutes to build.');
    if (previewBusy()) throw new Ended();
    making = new Apart(content.entries, content.blobs);
    for (const tab of content.first.slice(0, 3)) {
      try {
        const image = await pictureOf(await making.show(tab, patience.picture));
        if (image) return settle(item, { image });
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
    making?.end();
    making = null;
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
  void work();
}

/** Previews a document. With `soon` it waits a moment, as the arrow keys go past many. */
export async function choose(item: Item, soon = false) {
  if (preview()?.item === item) return;
  endPreview();
  const mine = turn;
  setPreview({ item });
  making?.end();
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
    void work();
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
  change({ tab, shown: known, tabWhy: undefined, busy: known ? undefined : 'Reading' });
  if (known) return;
  try {
    if (!apart || apart.gone) apart = new Apart(content.entries, content.blobs);
    const shown = await apart.show(tab, patience.preview, (busy) => { if (mine === turn && preview()?.tab === tab) change({ busy }); });
    if (mine !== turn) return;
    seen.set(tab, shown);
    if (preview()?.tab !== tab) return;
    change({ shown, busy: undefined });
    if (tab === content.first[0] && !cards[pictureKey(item)]?.image) {
      const image = await pictureOf(shown).catch(() => null);
      if (image && mine === turn) settle(item, { image });
    }
  } catch (e) {
    if (mine !== turn || e instanceof Ended || preview()?.tab !== tab) return;
    change({ tabWhy: (e as Error).message, busy: undefined });
  } finally {
    void work();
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
    batch(() => {
      for (const [key, p] of kept) if (!cards[key]) setCards(key, p.image ? { image: p.image } : { why: p.why });
      setFound((f) => ({ ...f, [which]: list }));
    });
    current = true;
    void work();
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
  making?.end();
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
