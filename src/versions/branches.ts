// Going from one branch of the document to another. Each has a present state of its own: that of the open one is the
// document as the app keeps it, and the others' are kept as they were left. Going to one puts what's here away, once all
// of it is on the disk, and opens the other one's in its place, as opening a document does.
import { createSignal } from 'solid-js';
import { desktop } from '../desktop';
import { storeBlob } from '../engine/blobs';
import { inTheWay } from '../ai/tools';
import { booted, busy, storage } from '../store/doc';
import { finish, notSaved, saveAgain, stayHere } from '../store/filed';
import { activeTabId, tabsSettled } from '../store/tabs';
import { toast } from '../store/ui';
import { createVersion, fingerprint, forgetVersions, letBe, loadVersions, openedFrom, replaced, replaceWith, sayLater, restoreVersion, settleLeft, snapshot, stayOpen, toGoBack, toSay, versionEntries, versionsOpen, withTab } from '../store/versions';
import { allVersions, branchById, branchesOf, dropBranch, dropLeft, fileOf, isMain, keepLeft, leftOf, mainOf, newId, offshoots, onOthers, place, putBranch, readGraph, readPlace, seePlace, setFileOf, setPlace, tellOthers, tipOf, versionsOn, type Branch, type VersionInfo } from './graph';

/** The branch that's open, or null until it's known. */
export const openBranch = () => { const p = place(); return p ? branchById(p.branch, p.doc) ?? null : null; };
export const branches = () => { const p = place(); return p ? branchesOf(p.doc) : []; };
/** Whether one is being gone to, made or taken away. */
export const [going, setGoing] = createSignal(false);

/** One at a time, and only when nothing is half done. */
export async function alone<T>(f: () => Promise<T>): Promise<T> {
  if (going() || replaced) throw new Error('Another branch is being opened. Try again in a moment.');
  setGoing(true);
  try {
    for (let i = 0; busy() && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
    if (inTheWay()) throw new Error('Finish what’s open first: a dialog, a sketch or an import.');
    if (busy() || !booted()) throw new Error('The model is still being worked on. Try again in a moment.');
    await tabsSettled();
    await loadVersions();
    return await f();
  } finally {
    setGoing(false);
  }
}
const here = () => { const b = openBranch(); if (!b) throw new Error('This browser has no room for versions here. Save the document to a file instead.'); return b; };

/** Why a branch can't have this name, or null. */
export function wrongName(name: string, but?: string): string | null {
  if (!name.trim()) return 'Give it a name.';
  return branches().some((b) => b.id !== but && b.name.toLowerCase() === name.trim().toLowerCase()) ? `There’s a branch ${name.trim()} already.` : null;
}
function named(name: string, but?: string) {
  const wrong = wrongName(name, but);
  if (wrong) throw new Error(wrong);
  return name.trim();
}

/** Puts the open branch's state away as it is. False if it changed meanwhile. */
export async function keepHere(): Promise<boolean> {
  const b = here(), now = snapshot(), mark = fingerprint(now);
  await settleLeft(b, now);
  await keepLeft(branchById(b.id, b.doc) ?? b, now);
  await readGraph();
  return fingerprint() === mark;
}

/** Leaves the open branch as it is and opens another one with what's given. */
async function go(to: Branch, entries: Record<string, string>, took: string | undefined, said: string) {
  if (desktop?.fileState) {
    // What's open goes into the file first. Another program may have been there, and then that comes first.
    const from = place()?.open, done = await finish();
    if (replaced) return;
    if ((!done && !notSaved()) || place()?.open !== from) throw new Error('The document’s file is being changed just now. Try again in a moment.');
  }
  if (!(await keepHere())) throw new Error('The document changed just now. Try again in a moment.');
  const title = storage.get('schmishape.title');
  // The name is the document's, whichever branch it was given on.
  const next = { ...entries, 'schmishape.tabs': withTab(entries['schmishape.tabs'], activeTabId()), ...(title ? { 'schmishape.title': title } : {}) };
  if (versionsOpen()) stayOpen();
  stayHere();
  sayLater(said);
  tellOthers();
  await replaceWith(next, null, {}, openedFrom() ?? undefined, false, { doc: to.doc, branch: to.id, name: to.name, took, inFile: place()?.inFile });
}

export const openThe = (id: string) => alone(async () => {
  const b = branches().find((x) => x.id === id);
  if (!b) throw new Error('That branch is gone.');
  if (b.id === here().id) return;
  const left = await leftOf(b.id), tip = tipOf(b);
  if (!left && !tip) throw new Error(`Nothing is kept of ${b.name}.`);
  await go(b, left?.entries ?? (await versionEntries(tip!.id)), left?.stamp, `The branch ${b.name} is open.`);
});

/** A new branch that goes off a version, or off the document as it is now, and is open from then on. */
export const branchOff = (from: VersionInfo | null, name: string) => alone(async () => {
  const b = here(), tip = tipOf(b), word = named(name), now = snapshot();
  const same = tip && fingerprint(now) === fingerprint(await versionEntries(tip.id));
  const made: Branch = { id: newId(), doc: b.doc, name: word, from: from?.id ?? null, created: Date.now() };
  if (from && !(same && from.id === tip.id)) {
    const entries = await versionEntries(from.id);
    await putBranch(made);
    await readGraph();
    return go(made, entries, undefined, `The branch ${word} is open. It begins with ${from.name}.`);
  }
  // Going on from what's open needs nothing opened, and what can be undone stays so. This branch stays where it is.
  const at = same ? tip : await createVersion(`Start of ${word}`, '', true, now);
  await putBranch({ ...made, from: at.id });
  await readGraph();
  setPlace({ ...place()!, branch: made.id, name: word, took: undefined });
  tellOthers();
  saveAgain();
  toast(`The branch ${word} is open. ${b.name} stays as it is.`);
});

export async function renameBranch(id: string, name: string) {
  const b = branches().find((x) => x.id === id), word = named(name, id);
  if (!b || b.name === word) return;
  await putBranch({ ...b, name: word });
  await readGraph();
  if (place()?.branch === id) { setPlace({ ...place()!, name: word }); saveAgain(); }
  tellOthers();
}

/** Why a branch has to stay, or null. */
export function whyStay(b: Branch): string | null {
  if (isMain(b)) return 'The main branch stays.';
  if (b.id === place()?.branch) return 'It’s open. Open another branch first.';
  const off = offshoots(b);
  return off.length ? `${off.map((x) => x.name).join(' and ')} ${off.length === 1 ? 'goes' : 'go'} off it. Delete ${off.length === 1 ? 'that' : 'those'} first.` : null;
}
export async function removeBranch(id: string) {
  await loadVersions();
  const b = branches().find((x) => x.id === id);
  if (!b) return;
  const why = whyStay(b);
  if (why) throw new Error(why);
  await forgetVersions(await dropBranch(b));
  await readGraph();
  tellOthers();
}

/** Another program changed the file while it still had another branch in it. It's that one's present state then. */
export async function keepOutside(of: { doc: string; branch: string }, entries: Record<string, string>, blobs: Record<string, string>): Promise<string> {
  await loadVersions();
  for (const [hash, text] of Object.entries(blobs)) await storeBlob(hash, text);
  const b = branchById(of.branch, of.doc) ?? { id: of.branch, doc: of.doc, name: 'branch', from: null, created: Date.now() };
  await settleLeft(b, entries, `Before ${b.name} was changed from outside`);
  await keepLeft(branchById(b.id, b.doc) ?? b, entries);
  await readGraph();
  tellOthers();
  return b.name;
}

/** A copy of a document's file is a document of its own, so that the two don't write into one graph. */
async function tellCopies() {
  const p = place(), file = await desktop!.fileState?.();
  if (!p || !file) return;
  const was = await fileOf(p.doc);
  if (was && was !== file.name) {
    const there = (await desktop!.documents?.())?.files.some((f) => f.name === was);
    if (there) {
      const doc = newId();
      setPlace({ doc, branch: mainOf(doc), name: 'main', open: p.open });
      await setFileOf(doc, file.name);
      saveAgain();
      if (allVersions().some((v) => v.doc === p.doc)) toast(`This is a copy of ${was}. Its versions begin here, and those from before stay with ${was}.`, 'info');
      return;
    }
  }
  if (was !== file.name) await setFileOf(p.doc, file.name);
}

/** Once the document is open. */
export async function bootBranches() {
  const said = toSay();
  const back = toGoBack();
  if (said) toast(said, 'info', back ? { label: 'Go back', run: () => void restoreVersion(back).catch((e) => toast((e as Error).message, 'error')) } : undefined);
  onOthers(() => void loadVersions());
  // Every page of a browser has the same document. When one of them opens something else, the others go along.
  await loadVersions();
  const opened = place()?.open;
  if (!desktop) window.addEventListener('storage', (e) => {
    if (e.key !== 'schmishape.branch' || replaced) return;
    if (readPlace()?.open !== opened) { letBe(); location.reload(); } else seePlace();
  });
  if (desktop) await tellCopies().catch(() => { /* Then they share one. */ });
  const b = openBranch(), p = place();
  if (!b || !p || !booted()) return;
  // It's open here now, so what was kept of it while it wasn't has done its work.
  if (b.left && b.left.stamp === p.took) await dropLeft(b, b.left.stamp);
  else if (b.left) await settleLeft(b, snapshot());
  await readGraph();
}

/** What goes with a branch: how many versions, and whether it was changed since the last of them. */
export async function whatGoes(b: Branch) {
  const left = await leftOf(b.id), tip = tipOf(b);
  return { versions: versionsOn(b.id).length, loose: !!left && !(tip && fingerprint(left.entries) === fingerprint(await versionEntries(tip.id))) };
}
