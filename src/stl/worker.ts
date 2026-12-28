/// <reference lib="webworker" />
/** Reads an STL file and puts it together off the page, so a large one doesn't hold it up. */
import { look, put, putSimpler, written, type Put } from './prepare';
import { NotUsable } from './read';

export type Ask =
  | { do: 'look'; bytes: Uint8Array }
  /** Puts it together, and says how many faces it has. */
  | { do: 'put'; scale: number }
  /** The same with fewer, no farther off than this, or as it is again. Null if it can't be done. */
  | { do: 'simpler'; most: number | null }
  | { do: 'write'; name: string };
let held: ReturnType<typeof look> | null = null, whole: Put | null = null, chosen: Put | null = null;

self.onmessage = (e: MessageEvent<Ask>) => {
  const ask = e.data;
  try {
    if (ask.do === 'look') {
      held = look(ask.bytes);
      const { at: _at, wrong: _wrong, ...said } = held;
      self.postMessage({ result: said });
    } else if (ask.do === 'put') {
      const { at, wrong } = held!;
      held = null;
      chosen = whole = put(at, ask.scale, wrong);
      self.postMessage({ result: { faces: whole.count.faces, size: whole.m.size } });
    } else if (ask.do === 'simpler') {
      const made = ask.most === null ? whole : putSimpler(whole!, ask.most);
      if (made) chosen = made;
      self.postMessage({ result: made && { faces: made.count.faces, off: made.off } });
    } else self.postMessage({ result: written(chosen!, ask.name) });
  } catch (err) {
    self.postMessage({ error: err instanceof NotUsable ? err.message : err instanceof RangeError ? 'There isn’t enough memory for a mesh this large.' : `It couldn’t be read. ${(err as Error).message}` });
  }
};
