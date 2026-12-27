import { createSignal } from 'solid-js';
import type { Refiner } from './refine';
import type { Renderer } from './renderer';

/** The one viewport. Set when it mounts. */
export const view: { renderer: Renderer | null; refiner: Refiner | null; redraw: () => void; redrawCube: () => void } = { renderer: null, refiner: null, redraw: () => {}, redrawCube: () => {} };

/** Counts the pictures drawn, for what lies over the view in HTML and has to go along with it. */
export const [frame, setFrame] = createSignal(0);
