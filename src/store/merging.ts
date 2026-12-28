// Whether a merge is being looked at over the whole view, and what's been decided in it. Nothing of the document changes
// until it's accepted, so it can be closed and come back to: what was decided stays for as long as both branches do.
import { batch, createSignal } from 'solid-js';
import type { Side } from '../versions/merge';
import { accept, NothingNew, prepare, type Prepared } from '../versions/joining';
import { closeStudio } from './studio';
import { toast } from './ui';

const [shown, setShown] = createSignal<Prepared | null>(null);
/** The merge that's on show, or null. */
export const mergeShown = shown;
export const [choices, setChoices] = createSignal<ReadonlyMap<string, Side>>(new Map());
/** What Claude says of a merge it prepared. */
export const [mergeNote, setMergeNote] = createSignal<string | null>(null);
export const [merging, setMerging] = createSignal(false);
const markOf = (p: Prepared) => `${p.from.id} ${p.marks.ours} ${p.marks.theirs}`;
let kept = '';

export function showMerge(p: Prepared, preset?: { choices: ReadonlyMap<string, Side>; note: string | null }) {
  batch(() => {
    if (preset) setChoices(preset.choices);
    else if (kept !== markOf(p)) setChoices(new Map());
    if (preset || kept !== markOf(p)) setMergeNote(preset?.note ?? null);
    kept = markOf(p);
    closeStudio();
    setShown(p);
  });
}
export const closeMerge = () => { setShown(null); };

/** Looks at what merging a branch into the open one would do. */
export async function openMerge(id: string) {
  try {
    showMerge(await prepare(id));
  } catch (e) {
    toast((e as Error).message, e instanceof NothingNew ? 'info' : 'error');
  }
}
/** What's decided for something: a change that fits comes in unless it's left out, and where both did something it's open. */
export const sideOf = (l: { id: string; clash: boolean }): Side | undefined => choices().get(l.id) ?? (l.clash ? undefined : 'theirs');
export const choose = (ids: string[], side: Side) => setChoices((m) => new Map([...m, ...ids.map((id) => [id, side] as const)]));

export async function acceptMerge() {
  const p = shown();
  if (!p || merging()) return;
  setMerging(true);
  try {
    await accept(p, choices(), mergeNote() ?? '');
  } catch (e) {
    toast((e as Error).message, 'error');
    // It may be another one by now.
    if (/meanwhile|just now/.test((e as Error).message)) await openMerge(p.from.id);
  } finally {
    setMerging(false);
  }
}
