import { asked, loadStudio } from '../assembly/parts';
import { drawingError, rendered } from '../drawing/store';
import { storeBlob } from '../engine/blobs';
import { tidyError } from '../store/doc';
import { drawingHooks, setTabs, tabById, tabDocumentText } from '../store/tabs';
import type { Shown } from './frame';
import { tabsIn } from './read';
import { assemblyShown, studioShown, studiosIn } from './shown';

/**
 * What runs in the frame of apart.ts: it works out what a tab of the document shows, with the code that does so for the
 * open one. No tab is ever opened here, so nothing waits for a view.
 */

export async function start(blobs: Record<string, string>) {
  asked.boxes = true;
  for (const [hash, text] of Object.entries(blobs)) await storeBlob(hash, text);
  setTabs(tabsIn(localStorage.getItem('schmishape.tabs')).tabs);
}

async function read(tab: string) {
  const s = await loadStudio(tab, tabDocumentText(tab));
  if (s.error) throw new Error(tidyError(s.error));
  return s;
}

export async function show(id: string, say: (what: string) => void): Promise<Shown> {
  const t = tabById(id);
  if (!t) throw new Error('That tab isn’t in the document.');
  if (t.kind === 'part-studio') {
    say(`Building ${t.name}`);
    return studioShown(id, await read(id));
  }
  if (t.kind === 'assembly') {
    const used = studiosIn(id), notes: string[] = [];
    for (const [n, x] of used.entries()) {
      say(`Building ${tabById(x)!.name}${used.length > 1 ? `, ${n + 1} of ${used.length}` : ''}`);
      await read(x).catch((e) => notes.push(`${tabById(x)!.name} couldn’t be built. ${(e as Error).message}`));
    }
    return assemblyShown(id, notes);
  }
  if (t.kind === 'drawing') {
    say(`Drawing ${t.name}`);
    await drawingHooks.enter(id);
    drawingHooks.leave();
    const r = rendered(), wrong = drawingError();
    if (!r) throw new Error(wrong ? tidyError(wrong) : 'It can’t be drawn.');
    return { kind: 'sheet', svg: r.svg, width: r.width, height: r.height, scale: r.scale };
  }
  throw new Error('There’s nothing to show of a folder.');
}
