import { createSignal } from 'solid-js';
import { openInTab } from '../store/tabs';
import { Engine } from '../engine/client';
import { convertStudio, type Note } from './convert';

export const [onshapeOpen, setOnshapeOpen] = createSignal(false);

/** `done` and `total` are features, or for an assembly its parts and for a Variable Studio its variables. */
export interface Brought { name: string; kind?: 'assembly' | 'variables'; mates?: number; done: number; total: number; notes: Note[]; error?: string }
/** What came of the last import, a Part Studio each. */
export const [brought, setBrought] = createSignal<Brought[]>([]);

/** What an Onshape document's address says, and its tab's if it's of one. */
export function linkIn(address: string) {
  const m = /^https:\/\/((?:[\w-]+\.)+onshape\.com)\/documents\/(\w+)\/([wvm])\/(\w+)(?:\/e\/(\w+))?(?!\w)/.exec(address.trim());
  return m && { host: m[1], did: m[2], wvm: m[3], wvmid: m[4], eid: m[5] as string | undefined };
}

/** Opens each answer from Onshape's API as a Part Studio of its own. */
export async function openAnswers(answers: { name: string; text: string }[]) {
  setBrought([]);
  // One of its own to build them in, so that what's open stays as it is.
  const engine = new Engine();
  for (const { name, text } of answers) {
    try {
      const c = await convertStudio(text, (tool, args) => engine.call(tool, args));
      await openInTab(c.text, name);
      setBrought([...brought(), { name, done: c.done, total: c.total, notes: c.notes }]);
    } catch (e) {
      setBrought([...brought(), { name, done: 0, total: 0, notes: [], error: (e as Error).message }]);
    }
  }
  engine.dispose();
}
