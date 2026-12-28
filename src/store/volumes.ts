import { createEffect, createRoot, untrack } from 'solid-js';
import { Engine, engine, heavyText } from '../engine/client';
import { onMeasuring } from '../engine/measuring';
import { activeDef } from '../features/dialog';
import { session } from '../sketch/controller';
import { busy, giveVolume, measureHere, onBodyVolumes, serial, volumeOf, volumesIn, volumeWanted, waiting } from './doc';

/**
 * The volume of a part that takes a while to measure, by a kernel beside the page's own, so that nobody waits for it. It's
 * looked at once nothing has been done for a moment, and dropped as soon as the part is another.
 */
const QUIET = 700;
let beside: Engine | null = null, working = false, timer = 0, letGo = 0, held = false, changedAt = 0;
window.addEventListener('pointerdown', () => { held = true; }, true);
for (const e of ['pointerup', 'pointercancel', 'blur', 'wheel', 'keydown']) window.addEventListener(e, () => { if (e !== 'wheel' && e !== 'keydown') held = false; changedAt = performance.now(); }, { capture: true, passive: true });

/** What it has built, and whoever is asking it something: one at a time. */
let built = '', line: Promise<unknown> = Promise.resolve(), asking = 0;
function drop() {
  beside?.dispose();
  beside = null;
  built = '';
}
/** Asks the kernel beside the page's own about a document built up to a place, or null if it can't open it. */
function ask<T>(text: string, upto: number | null, what: (e: Engine) => Promise<T>): Promise<T | null> {
  asking++;
  clearTimeout(letGo);
  const answer = line.then(async () => {
    const e = (beside ??= Object.assign(new Engine(), { measures: true })), key = `${upto} ${text}`;
    if (built !== key) {
      built = '';
      if (!(await e.call('document_open', { text })).ok) return null;
      if (upto !== null && beside === e) await e.call('rebuild', { upto });
      // Dropped just now, it would never answer.
      if (beside !== e) return null;
      built = key;
    }
    return what(e);
  });
  line = answer.catch(() => {}).then(() => {
    // What it has built makes the next one quick.
    if (!--asking) letGo = window.setTimeout(drop, 20_000);
  });
  return answer;
}
// A large import would take minutes and gigabytes to build once more, so it's measured where it is.
onBodyVolumes((text, upto) => (heavyText(text) ? serial(async () => volumesIn(engine)) : ask(text, upto, volumesIn)));
function wake(ms: number) {
  clearTimeout(timer);
  timer = window.setTimeout(() => void untrack(measure), ms);
}
async function measure() {
  const job = volumeWanted();
  if (!job || working) return;
  const quiet = performance.now() - changedAt;
  if (held || busy() || waiting() || activeDef() || session() || quiet < QUIET) return wake(Math.max(150, QUIET - quiet));
  working = true;
  let got: Awaited<ReturnType<typeof volumeOf>> = null, here = false;
  try {
    // A large import would take minutes and gigabytes to build once more, so it's measured where it is.
    if (heavyText(job.text)) await serial(async () => { here = true; if (volumeWanted() === job) await measureHere(job); });
    else got = await ask(job.text, job.upto, volumeOf);
  } catch {
    // Another change stopped it, or it can't be measured. Whoever needs it still can ask the page's own kernel.
    here = false;
  }
  // Before it's given, or taking it would look like a change that stops this.
  working = false;
  if (!here) giveVolume(job, got);
  if (volumeWanted()) wake(QUIET);
}
createRoot(() => createEffect(() => {
  const job = volumeWanted();
  changedAt = performance.now();
  // It's measuring a part that isn't there any more.
  if (working) drop();
  if (job) wake(QUIET);
}));
onMeasuring(drop);
