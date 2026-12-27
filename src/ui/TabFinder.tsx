import { createEffect, createMemo, createSignal, For, on, onCleanup, onMount, Show } from 'solid-js';
import { look, tabCards } from '../documents/here';
import { imageOf } from '../documents/pictures';
import { activateTab, activeTabId, folderPath, iconForTab, tabById, tabs, type Tab } from '../store/tabs';
import { documentsOpen, paletteOpen, setDocumentsOpen, setTabFinderOpen, settingsOpen, shortcutsOpen, tabFinderOpen } from '../store/ui';
import { Icon } from './icons';
import { score } from './Palette';
import { dark } from './theme';
import { typing } from '../commands';
import { isPressed, notTyped } from '../shortcuts';

const KIND: Record<string, string> = { 'part-studio': 'Part Studio', assembly: 'Assembly', drawing: 'Drawing' };
const where = (t: Tab) => folderPath(t.parent).map((f) => f.name).join(' / ');

/** The tabs that were open, the last one first. */
const [recent, setRecent] = createSignal<string[]>([]);

/** Those that match, best first. With nothing typed it's the ones used last, so Enter goes back and forth between two. */
function matches(query: string): Tab[] {
  const here = activeTabId(), all = tabs().filter((t) => t.kind !== 'folder'), used = recent();
  const age = (t: Tab) => (t.id === here ? 2e6 : used.includes(t.id) ? used.indexOf(t.id) : 1e6);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const points = (t: Tab) => words.reduce((sum, w) => {
    const s = Math.max(score(t.name, w), `${KIND[t.kind]} ${where(t)}`.toLowerCase().includes(w) ? 5 : 0);
    return s && sum ? sum + s : 0;
  }, 1);
  return all.map((t) => ({ t, p: points(t) })).filter((x) => x.p > 0).sort((a, b) => b.p - a.p || age(a.t) - age(b.t)).map((x) => x.t);
}

/** A search over the open document's tabs that goes to one, on Ctrl Space unless that was changed. */
export function TabFinder() {
  const [query, setQuery] = createSignal('');
  const [index, setIndex] = createSignal(0);
  let input: HTMLInputElement | undefined, list: HTMLDivElement | undefined;
  const found = createMemo(() => (tabFinderOpen() ? matches(query()) : []));
  createEffect(on(activeTabId, (id) => setRecent((l) => [id, ...l.filter((x) => x !== id && tabById(x))])));
  createEffect(on(tabFinderOpen, (open) => {
    if (!open) return;
    setQuery('');
    setIndex(0);
    void look().catch(() => {});
    queueMicrotask(() => input?.focus());
  }));
  const pick = (i: number) => { setIndex(i); list?.children[i]?.scrollIntoView({ block: 'nearest' }); };
  const go = (t: Tab | undefined) => {
    if (!t) return;
    setTabFinderOpen(false);
    setDocumentsOpen(false);
    void activateTab(t.id);
  };
  // It's watched before anything else, as fields keep their keys to themselves. Some desktops take Alt Space for the window's menu, so it's only the other way.
  const key = (e: KeyboardEvent) => {
    if (!isPressed(e, 'tab.find')) return;
    // A letter is for typing: in a field, and in the documents window, where it goes to the search.
    if (!notTyped(e) && (documentsOpen() || tabFinderOpen() || typing(e.target))) return;
    if (paletteOpen() || shortcutsOpen() || settingsOpen() || document.querySelector('.menu-scrim')) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) setTabFinderOpen(!tabFinderOpen());
  };
  onMount(() => window.addEventListener('keydown', key, true));
  onCleanup(() => window.removeEventListener('keydown', key, true));
  return (
    <Show when={tabFinderOpen()}>
      <div class="palette-scrim" classList={{ above: !!documentsOpen() }} onPointerDown={() => setTabFinderOpen(false)}>
        <div class="palette tab-finder" role="dialog" aria-label="Go to a tab" onPointerDown={(e) => e.stopPropagation()} data-testid="tab-finder">
          <div class="palette-input">
            <Icon name="search" size={15} />
            <input
              ref={input} placeholder="Go to a tab" aria-label="Go to a tab" value={query()}
              onInput={(e) => { setQuery(e.currentTarget.value); pick(0); }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') setTabFinderOpen(false);
                if (e.key === 'ArrowDown') { e.preventDefault(); pick(Math.min(index() + 1, found().length - 1)); }
                if (e.key === 'ArrowUp') { e.preventDefault(); pick(Math.max(index() - 1, 0)); }
                if (e.key === 'Enter') { e.preventDefault(); go(found()[index()]); }
              }}
            />
          </div>
          <div class="palette-list" role="listbox" ref={list}>
            <For each={found()}>
              {(t, i) => (
                <button role="option" aria-selected={i() === index()} classList={{ on: i() === index() }} data-tab={t.id} onPointerMove={() => setIndex(i())} onClick={() => go(t)}>
                  <span class="icon row-picture"><Show when={imageOf(tabCards[t.id]?.picture, dark())}>{(src) => <img src={src()} alt="" draggable={false} />}</Show></span>
                  <Icon name={iconForTab(t)} size={15} />
                  <span class="finder-name">{t.name}</span>
                  <span class="icon finder-about">{t.id === activeTabId() ? 'Open now' : where(t) || KIND[t.kind]}</span>
                </button>
              )}
            </For>
          </div>
          <Show when={!found().length}><p class="palette-empty">No tab matches that.</p></Show>
        </div>
      </div>
    </Show>
  );
}
