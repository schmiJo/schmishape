import { onCleanup, onMount } from 'solid-js';
import { setDocumentsOpen } from '../store/ui';
import { goDown, goUp } from './level';

export type Way = 'up' | 'down' | 'left' | 'right';

/** The keys of the window, at either level. They're taken before anything of the app hears of them, as nothing there may. */
export function windowKeys(o: { box: () => HTMLElement; search: () => HTMLInputElement; enter: () => void; move: (way: Way, along: boolean) => void; more?: (e: KeyboardEvent) => boolean; /** Ctrl A, unless there's text to select. */ all?: () => void }) {
  const key = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement, search = o.search(), typing = el === search, ctrl = e.ctrlKey || e.metaKey;
    // An open menu and a name being typed have keys of their own.
    if (document.querySelector('.menu-scrim') || el.classList.contains('tab-rename')) return;
    e.stopImmediatePropagation();
    if (e.altKey && !ctrl && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      // The browser would leave the page.
      e.preventDefault();
      return e.key === 'ArrowLeft' ? goUp() : goDown();
    }
    if (ctrl && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a' && o.all && !(typing && search.value)) { e.preventDefault(); return o.all(); }
    if (ctrl || e.altKey) {
      // The browser's own of these would act on the page behind.
      if (ctrl && (!typing || ['s', 'o', 'k', 'p', 'f'].includes(e.key.toLowerCase())) && !['r', 'c', 'w', 't'].includes(e.key.toLowerCase())) e.preventDefault();
      return;
    }
    if (o.more?.(e)) return e.preventDefault();
    if (e.key === 'Escape') { e.preventDefault(); return void setDocumentsOpen(false); }
    if (e.key === 'Enter') {
      if (el.tagName === 'BUTTON' && !el.classList.contains('document')) return;
      e.preventDefault();
      return o.enter();
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return o.move(e.key === 'ArrowDown' ? 'down' : 'up', e.shiftKey); }
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !(typing && search.value)) { e.preventDefault(); return o.move(e.key === 'ArrowRight' ? 'right' : 'left', e.shiftKey); }
    if (e.key === 'Tab') {
      const all = [...o.box().querySelectorAll<HTMLElement>('button, input')].filter((x) => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled && x.offsetParent), at = all.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      all[(at + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
      return;
    }
    // Any letter goes to the search, wherever the mouse has been.
    if (!typing && e.key.length === 1 && e.key !== ' ') search.focus();
  };
  onMount(() => {
    window.addEventListener('keydown', key, true);
    onCleanup(() => window.removeEventListener('keydown', key, true));
    o.search().focus();
  });
}
