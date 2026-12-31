import { CORES, cores } from './cores';

/** For work in the background with kernels of its own that end with it, so more are fine than are kept around otherwise. */
export const buildersAtMost = () => cores() ?? Math.min(6, Math.max(1, CORES >> 1));

/** Goes through a list with several at work, each with something of its own to work with. */
export async function inLanes<T, W>(list: T[], most: number, own: () => W, work: (t: T, own: W) => Promise<void>, end: (own: W) => void = () => {}) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(most, list.length) }, async () => {
    const mine = own();
    try { while (next < list.length) await work(list[next++], mine); } finally { end(mine); }
  }));
}
