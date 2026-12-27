import { createEffect, createRoot, untrack } from 'solid-js';
import { Engine, heavyText } from '../engine/client';
import { onMeasuring } from '../engine/measuring';
import { activeDef } from '../features/dialog';
import { session } from '../sketch/controller';
import { busy, giveVolume, measureHere, serial, volumeOf, volumeWanted, waiting } from './doc';

/**
 * The volume of a part that takes a while to measure, by a kernel beside the page's own, so that nobody waits for it. It's
 * looked at once nothing has been done for a moment, and dropped as soon as the part is another.
 */
const QUIET = 700;
let beside: Engine | null = null, working = false, timer = 0, letGo = 0, held = false, changedAt = 0;
window.addEventListener('pointerdown', () => { held = true; }, true);
for (const e of ['pointerup', 'pointercancel', 'blur', 'wheel', 'keydown']) window.addEventListener(e, () => { if (e !== 'wheel' && e !== 'keydown') held = false; changedAt = performance.now(); }, { capture: true, passive: true });

function drop() {
  beside?.dispose();
  beside = null;
}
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
  clearTimeout(letGo);
  try {
    const upto = job.upto !== null ? { upto: job.upto } : {};
    // A large import would take minutes and gigabytes to build once more, so it's measured where it is.
    if (heavyText(job.text)) await serial(async () => { if (volumeWanted() === job) await measureHere(job); });
    else {
      beside ??= Object.assign(new Engine(), { measures: true });
      const opened = await beside.call('document_open', { text: job.text });
      if (opened.ok && job.upto !== null) await beside.call('rebuild', upto);
      giveVolume(job, opened.ok ? await volumeOf(beside) : null);
    }
  } catch {
    // Another change stopped it, or it can't be measured. Whoever needs it still can ask the page's own kernel.
    if (volumeWanted() === job) giveVolume(job, null);
  } finally {
    working = false;
    // What it has built makes the next one quick.
    letGo = window.setTimeout(drop, 20_000);
    if (volumeWanted()) wake(QUIET);
  }
}
createRoot(() => createEffect(() => {
  const job = volumeWanted();
  changedAt = performance.now();
  // It's measuring a part that isn't there any more.
  if (working) drop();
  if (job) wake(QUIET);
}));
onMeasuring(drop);
