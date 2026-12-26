import { createEffect, createMemo, createRoot, createSignal } from 'solid-js';
import { desktop } from '../desktop';

/**
 * Light or dark, or as the computer is. The styles have both colors of everything as light-dark(), which goes by the
 * page's color-scheme. What's painted on a canvas asks here instead.
 */
export type Theme = 'auto' | 'light' | 'dark';
/** public/theme.js reads it too, before the page is drawn. */
const KEY = 'schmishape.theme';
function load(): Theme {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'auto';
  } catch {
    return 'auto';
  }
}
export const [theme, setThemeSignal] = createSignal<Theme>(load());
const system = matchMedia('(prefers-color-scheme: dark)');
const [systemDark, setSystemDark] = createSignal(system.matches);
system.addEventListener('change', () => setSystemDark(system.matches));
// Chosen in another tab.
window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) setThemeSignal(load()); });

export const dark = createRoot(() => createMemo(() => (theme() === 'auto' ? systemDark() : theme() === 'dark')));
export function setTheme(t: Theme) {
  setThemeSignal(t);
  try { localStorage.setItem(KEY, t); } catch { /* It only costs remembering this for next time. */ }
}

const followers: ((dark: boolean) => void)[] = [];
/** Runs now and whenever it goes from light to dark or back, before anything is painted again. */
export function onTheme(f: (dark: boolean) => void) {
  followers.push(f);
  f(dark());
}
createRoot(() => createEffect(() => {
  const d = dark();
  document.documentElement.dataset.theme = d ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', d ? '#1B1E21' : '#E9EBEC');
  for (const f of followers) f(d);
}));
// The window itself, and what the computer draws of it, such as its file dialogs.
createRoot(() => createEffect(() => void desktop?.theme?.(theme()).catch(() => {})));
