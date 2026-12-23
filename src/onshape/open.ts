import { createSignal } from 'solid-js';
import { openInTab } from '../store/tabs';
import { convertStudio, type Note } from './convert';

export const [onshapeOpen, setOnshapeOpen] = createSignal(false);

export interface Brought { name: string; done: number; total: number; notes: Note[]; error?: string }
/** What came of the last import, a Part Studio each. */
export const [brought, setBrought] = createSignal<Brought[]>([]);

/** The ids in an Onshape tab's address, which its API Explorer asks for. */
export function idsIn(address: string) {
  const m = /^https:\/\/[\w-]+(?:\.[\w-]+)*\.onshape\.com\/documents\/(\w+)\/([wvm])\/(\w+)\/e\/(\w+)/.exec(address.trim());
  return m && { did: m[1], wvm: m[2], wvmid: m[3], eid: m[4] };
}

/** Opens each answer from Onshape's API as a Part Studio of its own. */
export async function openAnswers(answers: { name: string; text: string }[]) {
  setBrought([]);
  for (const a of answers) {
    // The API Explorer names every download "response_" and a number.
    const name = /^response/i.test(a.name) ? 'From Onshape' : a.name.replace(/\.\w+$/, '');
    try {
      const c = await convertStudio(a.text);
      await openInTab(c.text, name);
      setBrought([...brought(), { name, done: c.done, total: c.total, notes: c.notes }]);
    } catch (e) {
      setBrought([...brought(), { name: a.name, done: 0, total: 0, notes: [], error: (e as Error).message }]);
    }
  }
}
