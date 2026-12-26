import { createSignal } from 'solid-js';

/** How many cores this computer has, as far as the browser says. */
export const CORES = Math.max(1, navigator.hardwareConcurrency || 4);
const KEY = 'schmishape.cores';
function load(): number | null {
  try {
    const n = Number(localStorage.getItem(KEY));
    return Number.isInteger(n) && n >= 1 ? Math.min(n, CORES) : null;
  } catch {
    return null;
  }
}
const [cores, setSignal] = createSignal<number | null>(load());
/** How many cores may be used at once where work can be shared out, or null for as many as seems right. */
export { cores };
export function setCores(n: number | null) {
  setSignal(n);
  try {
    if (n === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, String(n));
  } catch { /* It only costs remembering this for next time. */ }
}
// Chosen in another window.
window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) setSignal(load()); });

/** At most this many engines when nobody has said, as each takes memory of its own. */
const USUAL = 3;
export const enginesAtMost = () => cores() ?? Math.min(USUAL, Math.max(1, Math.floor(CORES / 2)));
