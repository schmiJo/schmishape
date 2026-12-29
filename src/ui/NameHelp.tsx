import { createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { doc, namedValues } from '../store/doc';
import { notStudio } from '../store/tabs';
import { shared } from '../store/variables';
import { begunName, near } from '../store/vartext';
import { shortNumber } from './Sidebar';
import './variable-studio.css';

/** The variables a value can use where one is typed now. */
const usable = () => [...new Set([...(notStudio() ? [] : doc.parameters.map((p) => p.name)), ...shared().map((v) => v.name)])];

/**
 * Offers the variables there are as a name is begun, in every input marked `data-names`. What the mark says is a name that
 * isn't offered, as a variable's own in its value. It hears the keys before the input does, and only while it offers some.
 */
export function NameHelp() {
  const [at, setAt] = createSignal<{ el: HTMLInputElement; word: string; box: DOMRect } | null>(null);
  const [picked, setPicked] = createSignal(-1);
  const offered = createMemo(() => { const a = at(); return a ? near(a.word, usable().filter((n) => n !== a.el.dataset.names)) : []; });
  const close = () => setAt(null);
  const field = (e: Event) => (e.target instanceof HTMLInputElement && e.target.dataset.names !== undefined ? e.target : null);
  const look = (e: Event) => {
    const el = field(e);
    if (!el) return;
    const word = begunName(el.value, el.selectionStart ?? el.value.length);
    setPicked(-1);
    setAt(word ? { el, word, box: (el.closest('.field-input, .step-input, .dim-edit, .size-field') ?? el).getBoundingClientRect() } : null);
  };
  const take = (name: string) => {
    const { el, word } = at()!;
    const end = el.selectionStart ?? el.value.length;
    el.setRangeText(name, end - word.length, end, 'end');
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    close();
  };
  const key = (e: KeyboardEvent) => {
    const a = at(), list = offered();
    if (!a || e.target !== a.el || !list.length || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const n = list.length, i = picked();
    const mine = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { mine(); setPicked(e.key === 'ArrowDown' ? (i + 1) % n : i <= 0 ? n - 1 : i - 1); }
    else if (e.key === 'Escape') { mine(); close(); }
    else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
      // A name that's whole is taken as it is, and one that's only begun is finished first.
      const whole = usable().includes(a.word), first = list[0].toLowerCase().startsWith(a.word.toLowerCase());
      if (i >= 0 || (!whole && first)) { mine(); take(list[Math.max(0, i)]); } else close();
    }
  };
  onMount(() => {
    const left = (e: Event) => { if (e.target === at()?.el) close(); };
    addEventListener('input', look);
    addEventListener('keydown', key, true);
    addEventListener('focusout', left);
    addEventListener('scroll', close, true);
    onCleanup(() => {
      removeEventListener('input', look);
      removeEventListener('keydown', key, true);
      removeEventListener('focusout', left);
      removeEventListener('scroll', close, true);
    });
  });
  const place = (b: DOMRect) => {
    const high = offered().length * 24 + 10, width = Math.max(180, Math.min(320, b.width));
    return { left: `${Math.min(b.left, innerWidth - width - 8)}px`, width: `${width}px`, top: `${b.bottom + high + 8 > innerHeight ? b.top - high - 2 : b.bottom + 2}px` };
  };
  return (
    <Show when={offered().length ? at() : null}>
      {(a) => (
        <Portal>
          <div class="menu studio-names" role="listbox" aria-label="Variables" data-testid="name-help" style={place(a().box)} onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onMouseDown={(e) => e.preventDefault()}>
            <For each={offered()}>{(n, i) => <button role="option" tabIndex={-1} aria-selected={picked() === i()} classList={{ on: picked() === i() }} onClick={() => take(n)}><span>{n}</span><kbd>{namedValues()[n] === undefined ? '' : shortNumber(namedValues()[n])}</kbd></button>}</For>
          </div>
        </Portal>
      )}
    </Show>
  );
}
