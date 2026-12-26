import { createMemo, createSignal, For, onCleanup, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { Icon } from '../ui/icons';
import { addRow, others, othersByFolder, rows, searching, typedOf, nowOf } from './store';

/** As the lists of variables say it. */
const shortNumber = (n: number) => Number(n.toFixed(3));
const WIDTH = 340, MOST = 360;

/** Picks a variable to try: a list to search, in the folders they're in, each with its expression and what it comes to. */
export function AddVariable() {
  const [at, setAt] = createSignal<{ left: number; top?: string; bottom?: string; height: number } | null>(null);
  let button!: HTMLButtonElement;
  const close = () => { setAt(null); button.focus(); };
  const open = () => {
    const b = button.getBoundingClientRect(), above = b.top - 12, below = innerHeight - b.bottom - 12, up = above > below;
    setAt({ left: Math.max(8, Math.min(b.left, innerWidth - WIDTH - 8)), ...(up ? { bottom: `${innerHeight - b.top + 4}px` } : { top: `${b.bottom + 4}px` }), height: Math.min(MOST, up ? above : below) });
  };
  return (
    <Show when={others().length}>
      <button ref={button} class="preview-add" aria-haspopup="listbox" aria-expanded={!!at()} disabled={searching()} data-testid="preview-add" onClick={() => (at() ? close() : open())}>
        <Icon name="plus" size={13} />{rows().length ? 'Add a variable' : 'Choose a variable'}
      </button>
      <Show when={at()}>{(p) => <Portal><List {...p()} close={close} /></Portal>}</Show>
    </Show>
  );
}

function List(props: { left: number; top?: string; bottom?: string; height: number; close: () => void }) {
  const [query, setQuery] = createSignal(''), [index, setIndex] = createSignal(0);
  let list!: HTMLDivElement;
  const groups = createMemo(() => {
    const words = query().trim().toLowerCase().split(/\s+/).filter(Boolean);
    return othersByFolder().map((g) => ({ ...g, names: g.names.filter((n) => words.every((w) => `${g.folder} ${n}`.toLowerCase().includes(w))) })).filter((g) => g.names.length);
  });
  const names = createMemo(() => groups().flatMap((g) => g.names));
  const go = (i: number) => {
    setIndex(Math.max(0, Math.min(names().length - 1, i)));
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  const pick = (name?: string) => { if (!name) return; addRow(name); props.close(); };
  const resized = () => props.close();
  window.addEventListener('resize', resized);
  onCleanup(() => window.removeEventListener('resize', resized));
  return (
    <>
      <div class="menu-scrim" onPointerDown={(e) => { e.preventDefault(); props.close(); }} />
      <div class="menu variable-pick" data-testid="variable-pick" style={{ left: `${props.left}px`, top: props.top, bottom: props.bottom, width: `${WIDTH}px`, 'max-height': `${props.height}px` }}>
        <div class="palette-input">
          <Icon name="search" size={14} />
          <input
            ref={(el) => queueMicrotask(() => el.focus())} placeholder="Search variables" aria-label="Search variables" spellcheck={false} autocomplete="off"
            role="combobox" aria-expanded="true" aria-controls="variable-pick-list" aria-activedescendant={names()[index()] ? `pick-${names()[index()]}` : undefined}
            onInput={(e) => { setQuery(e.currentTarget.value); go(0); }}
            onKeyDown={(e) => {
              e.stopPropagation();
              const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
              if (by) { e.preventDefault(); go(index() + by); }
              if (e.key === 'Enter') { e.preventDefault(); pick(names()[index()]); }
              if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); props.close(); }
            }}
          />
        </div>
        <div class="variable-pick-list" id="variable-pick-list" role="listbox" aria-label="Variables" ref={list} onPointerDown={(e) => { if (e.target !== list) e.preventDefault(); }}>
          <For each={groups()}>{(g, i) => (
            <>
              <Show when={g.folder} fallback={<Show when={i()}><div class="menu-rule" /></Show>}><h3>{g.folder}</h3></Show>
              <For each={g.names}>{(n) => {
                const typed = typedOf(n);
                return (
                  <button id={`pick-${n}`} role="option" tabIndex={-1} aria-selected={names()[index()] === n} classList={{ on: names()[index()] === n }} data-pick={n} onPointerMove={() => setIndex(names().indexOf(n))} onClick={() => pick(n)}>
                    <span class="pick-name">{n}</span>
                    <span class="pick-typed">{typeof typed === 'string' ? typed : ''}</span>
                    <span class="pick-now">{shortNumber(nowOf(n))}</span>
                  </button>
                );
              }}</For>
            </>
          )}</For>
          <Show when={!names().length}><p class="palette-empty">No variable matches that.</p></Show>
        </div>
      </div>
    </>
  );
}
