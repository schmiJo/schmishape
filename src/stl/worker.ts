/// <reference lib="webworker" />
/** Reads an STL file and puts it together off the page, so a large one doesn't hold it up. */
import { look, prepare } from './prepare';
import { NotUsable } from './read';

export type Ask = { do: 'look'; bytes: Uint8Array } | { do: 'make'; scale: number; name: string };
let held: ReturnType<typeof look> | null = null;

self.onmessage = (e: MessageEvent<Ask>) => {
  const ask = e.data;
  try {
    if (ask.do === 'look') {
      held = look(ask.bytes);
      const { at: _at, wrong: _wrong, ...said } = held;
      self.postMessage({ result: said });
    } else {
      const { at, wrong } = held!;
      held = null;
      self.postMessage({ result: prepare(at, ask.scale, ask.name, wrong) });
    }
  } catch (err) {
    self.postMessage({ error: err instanceof NotUsable ? err.message : err instanceof RangeError ? 'There isn’t enough memory for a mesh this large.' : `It couldn’t be read. ${(err as Error).message}` });
  }
};
