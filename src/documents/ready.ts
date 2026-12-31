// Tabs that came in together, as from Onshape, made ready to open: each is built once in the background, and what it
// takes to have it back is kept. Its shape is on show at once then, its slow steps needn't be built again, assemblies
// have its parts, and the list of tabs its picture. All of that is only a shortcut, so nothing is said where it fails.
import { createSignal } from 'solid-js';
import { loadBy, loadStudio } from '../assembly/parts';
import { Engine, engineTab, heavyText } from '../engine/client';
import { buildersAtMost, inLanes } from '../engine/lanes';
import { shownBy } from '../store/doc';
import { writeAnswers } from '../sketch/answers';
import { keepShape } from '../store/last';
import { tabById, tabDocumentText } from '../store/tabs';
import { replaced } from '../store/versions';
import { studiosIn } from './shown';
import { pictureOfTab } from './here';

/** How many of how many are ready, while it goes on. */
export const [readying, setReadying] = createSignal<{ done: number; of: number } | null>(null);
let turn: Promise<void> = Promise.resolve();

async function studio(id: string, e: Engine) {
  const text = tabDocumentText(id);
  // What's open is being built already, and a large import takes gigabytes.
  if (!text || engineTab() === id || heavyText(text)) return;
  if (!(await e.call('document_open', { text })).ok) return;
  const got = await shownBy(e, text);
  if (got) await keepShape(text, got.shown, got.solved!);
  await writeAnswers();
  await loadBy(e, id, text);
  await e.stepsNow();
}

/** Makes these tabs ready, those that take longest first and assemblies last, as they're made from the others. */
export function makeReady(ids: string[]): Promise<void> {
  return (turn = turn.then(async () => {
    const there = (kind: string) => ids.filter((id) => tabById(id)?.kind === kind), size = (id: string) => tabDocumentText(id)?.length ?? 0;
    const studios = there('part-studio').sort((a, b) => size(b) - size(a)), assemblies = there('assembly');
    let done = 0;
    const one = async (id: string, work: () => Promise<unknown>) => {
      if (replaced) return;
      try { if (tabById(id)) { await work(); await pictureOfTab(id); } } catch { /* It's built when it's opened, as any other. */ }
      setReadying({ done: ++done, of: studios.length + assemblies.length });
    };
    setReadying({ done, of: studios.length + assemblies.length });
    try {
      // One core less than an import takes, as the person may be opening one of them by now.
      await inLanes(studios, Math.max(1, buildersAtMost() - 1), () => new Engine(), (id, e) => one(id, () => studio(id, e)), (e) => e.dispose());
      for (const id of assemblies) await one(id, () => Promise.all(studiosIn(id).map((x) => loadStudio(x, tabDocumentText(x)))));
    } finally {
      setReadying(null);
    }
  }).catch(() => {}));
}
