import { createSignal } from 'solid-js';
import type { Plane } from './geometry';

/** Whether sketches that lie in one plane cut each other's areas, for what can be clicked. What features took stays as it is. */
const KEY = 'schmishape.sketches-cut';
function load(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}
const [sketchesCut, setSignal] = createSignal(load());
export { sketchesCut };
export function setSketchesCut(on: boolean) {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, 'off');
  } catch { /* It only costs remembering this for next time. */ }
  setSignal(on);
}
// Chosen in another window.
window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) setSignal(load()); });

/** Whether two sketches lie in one plane, whichever way they're turned and whichever side they face. The kernel looks closer. */
export function inOnePlane(a: Plane, b: Plane) {
  const along = a.z[0] * b.z[0] + a.z[1] * b.z[1] + a.z[2] * b.z[2];
  const off = [0, 1, 2].reduce((n, k) => n + a.z[k] * (b.origin[k] - a.origin[k]), 0);
  return Math.abs(along) > 1 - 1e-12 && Math.abs(off) < 1e-7;
}

/** A place in one sketch, in another in the same plane. */
export function fromTo(a: Plane, b: Plane, [u, v]: [number, number]): [number, number] {
  const d = [0, 1, 2].map((k) => a.origin[k] + a.x[k] * u + a.y[k] * v - b.origin[k]);
  return [d[0] * b.x[0] + d[1] * b.x[1] + d[2] * b.x[2], d[0] * b.y[0] + d[1] * b.y[1] + d[2] * b.y[2]];
}
