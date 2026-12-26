import { createSignal } from 'solid-js';

const SAVE_KEY = 'schmishape.panel';
const saved = () => { try { return localStorage.getItem(SAVE_KEY) !== 'closed'; } catch { return true; } };

/** Whether the left panel is open, or put away behind its button. */
export const [panelOpen, setOpen] = createSignal(saved());
export function setPanelOpen(open: boolean) {
  setOpen(open);
  try { localStorage.setItem(SAVE_KEY, open ? 'open' : 'closed'); } catch { /* It only costs remembering this for next time. */ }
}

/**
 * How much of each side of the view panels cover: left, top, right, bottom, in pixels. Fitting keeps clear of it.
 * Read from what's on screen, so it's right whatever is open.
 */
export function covered(): [number, number, number, number] {
  const box = (sel: string) => {
    const b = document.querySelector(sel)?.getBoundingClientRect();
    return b && b.width && b.height ? b : null;
  };
  const left = box('.left-panel'), top = box('.bar'), tools = box('.toolbar'), panel = box('.preview-panel');
  const docked = [...document.querySelectorAll('.dock > *')].some((e) => e.getBoundingClientRect().height > 0 && !e.classList.contains('floating'));
  const dock = docked ? box('.dock') : null;
  return [left?.right ?? 0, top?.bottom ?? 0, dock ? innerWidth - dock.left : 0, tools ? innerHeight - Math.min(tools.top, panel?.top ?? Infinity) : 0];
}
