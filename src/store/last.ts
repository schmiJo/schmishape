// A Part Studio's shape as it was last on show, kept between visits: opening one has the kernel build every feature again,
// which for a long one takes minutes. Its shape is there at once meanwhile, to be looked at. It's found by the whole text
// it was built from, with the values of the shared variables in it, and where the rollback bar was, and only in the same
// build of the app, so it's never the shape of anything else. Nothing is ever changed or saved from it: see `opens` in
// doc.ts. src/assembly/kept.ts keeps it, beside the parts read for assemblies.
import { createEffect, on } from 'solid-js';
import { find, keep, setNote } from '../assembly/kept';
import { activeDef } from '../features/dialog';
import { solvedNow } from '../sketch/regions';
import { session } from '../sketch/controller';
import { alsoFrom, busy, doc, documentText, lastTime, listsNow, mesh, onSynced, opens, openText, shownNow, standsIn, waiting, type EdgeInfo, type FaceInfo, type Shown } from './doc';
import { activeTab, activeTabId } from './tabs';
import { hiddenParts } from './ui';

export interface LastShape extends Shown {
  text: string;
  solved: ReturnType<typeof solvedNow>;
  /** If they had been asked for: without them the names of faces and what's measured wait for the kernel. */
  faces: FaceInfo[] | null;
  edges: EdgeInfo[] | null;
  /** The kernel's names of the parts that were hidden. */
  hidden: string[];
}

/** What opens in less than this, in ms, is there soon enough by itself. Half a second is still a wait, each time the app starts. */
const WORTH = 250;
/** Nothing has happened for so long before a shape is kept, in ms. */
const QUIET = 3000;
/** All the shapes together take no more than this, and one no more than half of it. */
const ROOM = 100e6;

const kindOf = (rollback: number | null) => `shape:${rollback ?? ''}:`;
const hiddenNow = () => [...hiddenParts()].flatMap((i) => mesh()?.parts[i]?.name ?? []);

export async function findLast(text: string, rollback: number | null): Promise<LastShape | null> {
  const found = await find<Omit<LastShape, 'hidden'>>(kindOf(rollback), text);
  return found && { ...found.kept, hidden: Array.isArray(found.note) ? found.note : [] };
}

const bytes = (s: Omit<LastShape, 'hidden'>) => {
  const m = s.mesh!, points = [...s.regions.values()].flat().reduce((n, r) => n + r.points.length, 0);
  return m.positions.byteLength + m.normals.byteLength + m.faceIds.byteLength + m.indices.byteLength + m.segments.byteLength + m.segmentIds.byteLength + 500 * ((s.faces?.length ?? 0) + (s.edges?.length ?? 0)) + 100 * points + 2 * s.text.length + 1000;
};

/** Keeps the shape of one that hasn't been open yet, so that it's there at once the first time too. */
export function keepShape(text: string, shown: Shown, solved: ReturnType<typeof solvedNow>) {
  const what = { ...shown, text, solved, faces: null, edges: null };
  return shown.mesh?.indices.length ? keep(kindOf(null), text, what, bytes(what), { room: ROOM, note: [] }) : Promise.resolve();
}

/** About how long each Part Studio takes to open, in ms, and how many features it had then. */
const taken = new Map<string, { ms: number; features: number }>();
let timer = 0, noting = 0, last = '';

function soon() {
  clearTimeout(timer);
  if ((taken.get(activeTabId())?.ms ?? 0) >= WORTH) timer = window.setTimeout(keepNow, QUIET);
}
function keepNow() {
  if (activeTab()?.kind !== 'part-studio' || standsIn() || !mesh()?.indices.length) return;
  // A dialog's preview or a sketch halfway isn't the model yet.
  if (opens() || lastTime() || busy() || waiting() || session() || activeDef()) return soon();
  const text = documentText(), lists = listsNow(), id = `${doc.rollback}|${text}`;
  if (id === last) return;
  last = id;
  const what = { ...shownNow(), text, solved: solvedNow(), faces: lists?.faces ?? null, edges: lists?.edges ?? null };
  void keep(kindOf(doc.rollback), text, what, bytes(what), { room: ROOM, note: hiddenNow(), also: doc.rollback === null ? alsoFrom() : undefined });
}

/** Keeps the open Part Studio's shape from now on, whenever it's quiet. */
export function watchShape() {
  onSynced((ms) => {
    if (activeTab()?.kind !== 'part-studio') return;
    const id = activeTabId(), was = taken.get(id), features = doc.features.length;
    // Features added one by one are all built when it's opened. What a change of one took says how long those after it do.
    taken.set(id, { ms: was && features > was.features ? was.ms + ms : Math.max(was?.ms ?? 0, ms), features });
    soon();
  });
  // Hiding a part changes nothing else, so it's only noted.
  createEffect(on(hiddenParts, () => {
    clearTimeout(noting);
    noting = window.setTimeout(() => {
      const text = openText();
      if (text && activeTab()?.kind === 'part-studio' && !standsIn() && (!opens() || lastTime()) && mesh()) void setNote(kindOf(doc.rollback), text, hiddenNow());
    }, 500);
  }, { defer: true }));
}
