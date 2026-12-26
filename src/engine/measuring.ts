import { createSignal } from 'solid-js';

/** How volumes, areas and meshes of hollowed free-form parts are worked out: the faster way, unless someone chose the other. */
const KEY = 'schmishape.faster-volumes';
function load(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}
const [fasterVolumes, setSignal] = createSignal(load());
export { fasterVolumes };
const listeners: (() => void)[] = [];
/** Calls back when it's changed, here or in another window, for what was measured the other way to be let go of. */
export const onMeasuring = (f: () => void) => { listeners.push(f); };
function change(on: boolean) {
  if (on === fasterVolumes()) return;
  setSignal(on);
  listeners.forEach((f) => f());
}
export function setFasterVolumes(on: boolean) {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, 'off');
  } catch { /* It only costs remembering this for next time. */ }
  change(on);
}
// Chosen in another window.
window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) change(load()); });
