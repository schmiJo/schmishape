// The desktop app saves by itself: every change goes into the document's file a moment later, and a document without one
// gets one in the person's Documents. It also takes what another program, such as Claude Code, writes into that file, and
// shows it at once. Neither side is ever written over unseen: the window (desktop/main.mjs) knows how the file was when it
// was last read or written here, and what loses out is kept as a version.
import { createEffect, createRoot, createSignal, on } from 'solid-js';
import { desktop } from '../desktop';
import { booted, busy, doc, edition, setTitle, storage, takeOutside, UNTITLED } from './doc';
import { activeTab, activeTabId, setTabText, tabs, tabsSettled } from './tabs';
import { toast } from './ui';
import { storeBlob } from '../engine/blobs';
import { keepHere, keepOutside } from '../versions/branches';
import { noteInFile, place } from '../versions/graph';
import { createVersion, documentFile, fingerprint, plain, readDocument, replaced, replaceWith, sayLater, snapshot, unsaved, WAS_SAVED, withTab } from './versions';
import { finishSketch, session } from '../sketch/controller';
import { inTheWay } from '../ai/tools';
import { view } from '../viewport/instance';

const QUIET = 1500;
/** Why the last save didn't work, or null. */
export const [notSaved, setNotSaved] = createSignal<string | null>(null);

let timer = 0, took = 0;
let tail: Promise<unknown> = Promise.resolve();
/** Reading and writing the file happen one after the other. */
const inLine = <T>(f: () => Promise<T>): Promise<T> => {
  const run = tail.then(f, f);
  tail = run.catch(() => {});
  return run;
};
/** A big document takes a while to write, and is written less often. */
const soon = (ms = Math.max(QUIET, took * 10)) => {
  clearTimeout(timer);
  timer = window.setTimeout(() => void inLine(save), ms);
};

/** Puts what's here into the file. True if everything is in it then. */
async function save(): Promise<boolean> {
  if (replaced) return true;
  try {
    if (!unsaved()) return true;
    let file = await desktop!.fileState!();
    if (!file) { await desktop!.fileMake!(doc.title || UNTITLED); file = await desktop!.fileState!(); }
    if (file?.changed && !(await meet(file.known))) return false;
    if (replaced || !unsaved()) return true;
    const from = performance.now(), mark = fingerprint();
    if ((await desktop!.fileWrite!(await documentFile())) === 'changed') { soon(300); return false; }
    took = performance.now() - from;
    storage.set(WAS_SAVED, mark);
    noteInFile();
    setNotSaved(null);
    if (fingerprint() !== mark) soon();
    return true;
  } catch (e) {
    const why = (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    if (notSaved() !== why) toast(`The document couldn’t be saved, and stays kept in the app. ${why}`, 'error');
    setNotSaved(why);
    soon(15_000);
    return false;
  }
}

/** The file isn't as it was left. False if that can't be dealt with just now, and is tried again. */
async function meet(known: boolean): Promise<boolean> {
  if (busy() || inTheWay()) { soon(700); return false; }
  const { text, stamp, name } = await desktop!.fileRead!();
  let d;
  try { d = readDocument(text); } catch (e) {
    throw new Error(`Another program changed ${name}, and it can’t be read any more. ${(e as Error).message}`);
  }
  // The file may have another branch in it than the one that's open here.
  const here = place(), held = here?.inFile, says = d.graph && { doc: d.graph.document, branch: d.graph.branch };
  const is = (a: { doc: string; branch: string } | null | undefined, b: typeof a) => !!a && !!b && a.doc === b.doc && a.branch === b.branch;
  if (here && known && held && !is(held, here) && (!says || is(says, held))) {
    // It was changed before this branch got into it, so that's the other one's, which has it when it's opened next.
    const name = await keepOutside(held, d.entries, d.blobs);
    await desktop!.fileTook!(stamp);
    storage.set(WAS_SAVED, 'not');
    toast(`The file was changed by another program while it still had the branch ${name} in it. That’s kept on ${name}.`, 'info');
    return true;
  }
  const own = unsaved(), same = fingerprint(d.entries) === fingerprint();
  if (here && known && says && !is(says, here)) {
    // Somebody opened another branch of it, or put another document there.
    if (!(await keepHere())) { soon(300); return false; }
    await desktop!.fileTook!(stamp);
    sayLater(`${name} was changed by another program, and has the branch ${d.graph!.name} in it now.`);
    stayHere();
    await replaceWith({ ...d.entries, 'schmishape.tabs': withTab(d.entries['schmishape.tabs'], activeTabId()) }, null, d.blobs, undefined, true, { ...says, name: d.graph!.name });
    return true;
  }
  if (same) { await desktop!.fileTook!(stamp); storage.set(WAS_SAVED, fingerprint()); noteInFile(); return true; }
  if (own && !known) {
    // From before the app watched files, it can't tell which is newer. What's on the screen stays.
    if (fingerprint(d.entries) !== storage.get(WAS_SAVED)) await createVersion(`${name} as the file had it`, '', true, d.entries);
    await desktop!.fileTook!(stamp);
    return true;
  }
  if (own) await createVersion(`Before ${name} was changed from outside`, '', true);
  await desktop!.fileTook!(stamp);
  await take(d.entries, d.blobs);
  toast(own ? `${name} was changed by another program. What you had is in Versions.` : `${name} was changed by another program, and is up to date here.`, 'info');
  return true;
}

const alike = (a: string | undefined, b: string | undefined) => {
  if (a === b) return true;
  try { return JSON.stringify(plain(JSON.parse(a!))) === JSON.stringify(plain(JSON.parse(b!))); } catch { return false; }
};
const TEXT = /^schmishape\.document\.([^.]+)$/;
/** Shows another state of this document. Changes in Part Studios are made where they are, and can be undone. Anything else opens it anew, in the same tab and view. */
async function take(entries: Record<string, string>, blobs: Record<string, string>) {
  await tabsSettled();
  const now = snapshot(), here = activeTabId();
  const ours = (k: string) => (k === 'schmishape.tabs' ? withTab(now[k], '') : now[k]), theirs = (k: string) => (k === 'schmishape.tabs' ? withTab(entries[k], '') : entries[k]);
  const other = [...new Set([...Object.keys(now), ...Object.keys(entries)])].filter((k) => !k.startsWith('schmishape.dimension-places') && !alike(ours(k), theirs(k)));
  const inPlace = activeTab()?.kind === 'part-studio' && other.every((k) => TEXT.test(k) && k in now && k in entries);
  if (inPlace) {
    for (const [hash, text] of Object.entries(blobs)) await storeBlob(hash, text);
    try {
      for (const k of other) {
        const tab = TEXT.exec(k)![1];
        if (tab === here) await takeOutside(entries[k]);
        else setTabText(tab, entries[k]);
      }
      storage.set(WAS_SAVED, fingerprint());
      noteInFile();
      return;
    } catch { /* Then it's opened anew, which says what's wrong with it. */ }
  }
  stayHere();
  await replaceWith({ ...entries, 'schmishape.tabs': withTab(entries['schmishape.tabs'], here) }, null, blobs, undefined, true);
}
/** Has the page open again in the same tab, looking at it from the same side. */
export function stayHere() {
  const cam = view.renderer?.camera;
  if (cam) try { sessionStorage.setItem(STAY, JSON.stringify({ tab: activeTabId(), camera: { target: cam.target, rot: cam.rot, halfH: cam.halfH } })); } catch { /* Then the view fits the model. */ }
}
const STAY = 'schmishape.stay';
/** Writes the file although nothing in the document changed, as another branch of it is open. */
export function saveAgain() {
  if (!desktop?.fileState) return;
  storage.set(WAS_SAVED, 'not');
  soon(300);
}

/** Before the window closes: all that's here goes into the file. True if it's there. */
export async function finish(): Promise<boolean> {
  if (!desktop?.fileState) return !unsaved();
  if (session()) await finishSketch().catch(() => {});
  clearTimeout(timer);
  return inLine(save);
}

/** Where the document's file is, as the person would look for it, or null if it has none yet or is kept in a browser. */
export async function savedAs(): Promise<string | null> {
  const file = await desktop?.fileState?.();
  return file?.folder ? `${file.folder}/${file.name}` : file?.name ?? null;
}
/** Gives the document another name, and its file too if the app named that. Another file of that name is left alone: this one gets a number. */
export async function nameDocument(title: string): Promise<string | null> {
  setTitle(title);
  if (!desktop?.fileState) return null;
  await inLine(async () => { await desktop!.fileName?.(title); await save(); });
  return savedAs();
}

/** Once the document is open. */
export async function bootFiled() {
  try {
    const stay = JSON.parse(sessionStorage.getItem(STAY) ?? 'null');
    sessionStorage.removeItem(STAY);
    if (stay && stay.tab === activeTabId() && view.renderer) { view.renderer.camera.animateTo(stay.camera, 0); view.renderer.invalidate(); }
  } catch { /* It stays fitted. */ }
  if (!desktop?.fileState || !booted()) return;
  const look = () => void inLine(async () => {
    const file = await desktop!.fileState!();
    if (file?.changed && !replaced) await meet(file.known);
  }).catch((e) => toast((e as Error).message, 'error'));
  desktop.onFileChanged!(look);
  createRoot(() => {
    createEffect(on([edition, tabs], () => soon(), { defer: true }));
    // The name is in the file as well.
    createEffect(on(() => doc.title, () => soon(), { defer: true }));
    // A file that was named by the app goes by the document's name.
    createEffect(on(() => doc.title, (t) => { if (t) void inLine(() => desktop!.fileName!(t)).catch(() => {}); }, { defer: true }));
  });
  look();
  soon();
}
