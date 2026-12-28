import { createEffect, createRoot, createSignal, onCleanup, untrack } from 'solid-js';
import { Engine, engine, personBusy, tryNative } from '../engine/client';
import { inWasm, mayBeNative, mayComeBack, notNative } from '../engine/place';
import { working } from '../ai/bridge';
import { activeDef } from '../features/dialog';
import { previewOpen } from '../preview/store';
import { session } from '../sketch/controller';
import { busy, goOnIn, lastTime, openHere, opens, standsIn, waiting } from './doc';
import { importRunning } from './imports';

/**
 * Goes back to the desktop app's own kernel after one couldn't start for how busy the computer was. It's tried now and then,
 * and once it's there it opens the document beside the engine in use and takes its place while nothing is being done.
 */
const TRIES = [5_000, 10_000, 20_000, 40_000], LOOKS = 1000;
/** It may be a moment only, which nobody needs to hear of. */
const WORTH_SAYING = 10_000;

/** Whether the app has been on the slower kernel for a while. */
const [slowerKernel, setSlowerKernel] = createSignal(false);
export { slowerKernel };

/** Whether nothing is open or under way that another engine, or the list of features made anew, would be in the way of. */
function quiet() {
  const at = document.activeElement;
  return !(personBusy() || busy() || engine.busy || waiting() || opens() || lastTime() || standsIn() || activeDef() || session() || previewOpen() || importRunning() || working()
    || at?.matches('input:not([type=checkbox]), textarea, select, [contenteditable]') || document.querySelector('[role=dialog], [role=menu], .menu-scrim'));
}

let timer = 0, tried = 0, at = false;
/** The one that's to take over, and what it has open. */
let next: Engine | null = null, has: ReturnType<typeof openHere> | null = null;
/** It can't be opened there, so it stays where it is until it's another. */
let refused: string | null = null;

function drop() {
  next?.dispose();
  next = has = null;
}
const soon = (ms: number) => {
  clearTimeout(timer);
  timer = window.setTimeout(() => void untrack(look), ms);
};

async function look() {
  if (at || !inWasm() || !mayComeBack()) return;
  at = true;
  let wait = LOOKS;
  try {
    if (notNative() !== null) {
      drop();
      if (!(await tryNative())) wait = TRIES[Math.min(tried++, TRIES.length - 1)];
    } else if (quiet() && openHere().text !== refused) await change();
  } finally {
    at = false;
    if (inWasm()) soon(wait);
    else {
      tried = 0;
      drop();
    }
  }
}

async function change() {
  const here = openHere();
  try {
    next ??= new Engine();
    await next.ready;
    // It had to make do with the other kind again.
    if (!next.native) return drop();
    if (!has || has.text !== here.text || has.bar.upto !== here.bar.upto) {
      has = null;
      if (here.text) {
        if (!(await next.call('document_open', { text: here.text })).ok) throw new Error('It can’t be opened');
        // What the page asks for then is there already.
        await next.call('rebuild', here.bar);
        await next.mesh(here.bar.upto ?? null);
      }
      has = here;
    }
    if (await goOnIn(next, has, quiet)) next = has = null;
  } catch {
    if (next !== engine) drop();
    else next = has = null;
    refused = here.text;
  }
}

if (mayBeNative) createRoot(() => createEffect(() => {
  if (!inWasm()) return void setSlowerKernel(false);
  const t = setTimeout(() => setSlowerKernel(true), WORTH_SAYING);
  onCleanup(() => clearTimeout(t));
  untrack(() => soon(TRIES[0]));
}));
