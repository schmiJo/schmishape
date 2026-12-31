import { createMemo, createSignal, For, Show } from 'solid-js';
import { dropFolder, freeName, inside, keepPlaces, keyOf, moveFolder, moveTabs, placesKept, wholePlaces, type Places } from '../onshape/places';
import type { TabThere } from '../onshape/project';
import type { MenuItem } from './ContextMenu';
import { Icon } from './icons';
import { clickRow, keyInList, type PickList } from './listPick';
import { menuAt } from './TabBar';

type Row = { key: string; depth: number; name: string; path: string[]; tab?: TabThere };
const words = (n: number) => (n === 1 ? 'it' : `the ${n}`);

/**
 * The tabs as they'll be in the document, to put into folders before they come over: dragged there, or with a new folder
 * made of what's selected. It starts out as it is in Onshape where that's saved.
 */
export function OnshapeFolders(props: { did: string; tabs: TabThere[]; there: Map<string, string[]>; disabled: boolean }) {
  let list!: HTMLDivElement;
  const [picked, setPicked] = createSignal<string[]>([]), [renaming, setRenaming] = createSignal<string | null>(null), [shut, setShut] = createSignal<string[]>([]);
  /** The folder that what's dragged would go into, by its key. */
  const [over, setOver] = createSignal<string | null>(null);
  const places = createMemo(() => placesKept(props.did) ?? wholePlaces(props.there));
  /** The rows are made anew when anything changes, and the keys go on working on the one that had them. */
  const refocus = () => { if (list.contains(document.activeElement)) setTimeout(() => { if (!renaming()) list.querySelector<HTMLElement>(`[data-key="${CSS.escape(picked().at(-1) ?? "")}"]`)?.focus(); }); };
  const put = (p: Places) => { refocus(); keepPlaces(props.did, p); };
  const rows = createMemo(() => {
    const out: Row[] = [], p = places();
    const level = (path: string[]) => {
      for (const f of p.folders.filter((x) => x.length === path.length + 1 && inside(x, path))) {
        out.push({ key: `f${keyOf(f)}`, depth: path.length, name: f.at(-1)!, path: f });
        if (!shut().includes(keyOf(f))) level(f);
      }
      for (const t of props.tabs) if (keyOf(p.of[t.id] ?? []) === keyOf(path)) out.push({ key: `t${t.id}`, depth: path.length, name: t.name, path, tab: t });
    };
    level([]);
    return out;
  });
  const byKey = (key: string) => rows().find((r) => r.key === key);
  /** What's selected and in sight, without what's in a selected folder, as that goes along with it. */
  const chosen = (keys = picked()) => {
    const all = keys.map(byKey).filter((r) => !!r), folders = all.filter((r) => !r.tab);
    return all.filter((r) => !folders.some((f) => f !== r && inside(r.path, f.path)));
  };
  const picks: PickList = { rows: '.onshape-tree .onshape-row', of: (row) => [row.dataset.key!], selected: picked, select: setPicked };

  const move = (what: Row[], to: string[]) => {
    let p = places();
    const now: string[] = [];
    for (const r of what) {
      if (r.tab) { now.push(r.key); continue; }
      if (keyOf(r.path.slice(0, -1)) === keyOf(to)) continue;
      p = moveFolder(p, r.path, to);
    }
    p = moveTabs(p, what.flatMap((r) => (r.tab ? [r.tab.id] : [])), to);
    setShut(shut().filter((k) => k !== keyOf(to)));
    put(p);
    setPicked(now);
  };
  /** A new folder where the first of what's selected is, with all of it in it, and its name ready to be typed. */
  const make = (what = chosen()) => {
    const first = what[0], parent = !first ? [] : first.tab ? first.path : first.path.slice(0, -1), path = [...parent, freeName(places(), parent, 'New folder')];
    put(wholePlaces(places().of, [...places().folders, path]));
    if (what.length) move(what, path);
    setPicked([`f${keyOf(path)}`]);
    setRenaming(keyOf(path));
  };
  const rename = (path: string[], text: string) => {
    if (renaming() !== keyOf(path)) return;
    setRenaming(null);
    const name = text.trim();
    if (!name || name === path.at(-1)) return;
    const to = [...path.slice(0, -1), freeName(places(), path.slice(0, -1), name, path)];
    put(moveFolder(places(), path, path.slice(0, -1), name));
    setPicked([`f${keyOf(to)}`]);
  };
  const remove = (what: Row[]) => { let p = places(); for (const r of what.filter((x) => !x.tab)) p = dropFolder(p, r.path); put(p); setPicked([]); };
  const menu = (r: Row, x: number, y: number) => {
    if (!picked().includes(r.key)) setPicked([r.key]);
    const what = chosen(), n = what.length, folders = what.filter((w) => !w.tab);
    const to = places().folders.filter((f) => !folders.some((w) => inside(f, w.path)) && what.some((w) => keyOf(w.tab ? w.path : w.path.slice(0, -1)) !== keyOf(f)));
    const items: (MenuItem | null)[] = [
      { label: `New folder with ${words(n)}`, run: () => make(what) },
      ...to.map((f) => ({ label: `Move to ${f.join(' / ')}`, run: () => move(what, f) })),
      ...(what.some((w) => (w.tab ? w.path.length : w.path.length > 1)) ? [{ label: 'Move out of all folders', run: () => move(what, []) }] : []),
      ...(folders.length === 1 && n === 1 ? [null, { label: 'Rename', keys: 'F2', run: () => setRenaming(keyOf(r.path)) }] : []),
      ...(folders.length ? [{ label: folders.length === 1 ? 'Remove the folder, keep what’s in it' : 'Remove the folders, keep what’s in them', keys: 'Delete', run: () => remove(what) }] : []),
    ];
    menuAt(x, y, items);
  };

  let dragged = false;
  const drag = (e: PointerEvent, r: Row) => {
    if (e.button !== 0 || props.disabled || renaming()) return;
    const x0 = e.clientX, y0 = e.clientY;
    let what: Row[] | null = null, to: string[] | null = null, scroll = 0;
    const stop = () => { clearInterval(scroll); scroll = 0; };
    const moved = (ev: PointerEvent) => {
      if (!what) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        if (!picked().includes(r.key)) setPicked([r.key]);
        what = chosen();
        document.body.classList.add('onshape-dragging');
      }
      const b = list.getBoundingClientRect(), way = ev.clientX < b.left || ev.clientX > b.right ? 0 : ev.clientY < b.top + 18 ? -1 : ev.clientY > b.bottom - 18 ? 1 : 0;
      stop();
      if (way) scroll = window.setInterval(() => { list.scrollTop += way * 8; }, 30);
      const under = document.elementFromPoint(ev.clientX, ev.clientY), row = under?.closest<HTMLElement>('.onshape-row'), at = row && byKey(row.dataset.key!);
      to = at ? at.path : under?.closest('.onshape-tree') ? [] : null;
      if (to && what.some((w) => !w.tab && inside(to!, w.path))) to = null;
      setOver(to ? keyOf(to) : null);
    };
    const end = (ev: Event) => {
      window.removeEventListener('pointermove', moved);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      stop();
      setOver(null);
      document.body.classList.remove('onshape-dragging');
      if (!what) return;
      dragged = true;
      setTimeout(() => { dragged = false; }, 0);
      if (to && ev.type === 'pointerup') move(what, to);
    };
    window.addEventListener('pointermove', moved);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const shutOrOpen = (path: string[]) => { const k = keyOf(path); refocus(); setShut(shut().includes(k) ? shut().filter((x) => x !== k) : [...shut(), k]); };

  return (
    <div class="onshape-folders" data-testid="onshape-folders">
      <div class="onshape-folders-head">
        <h3>Folders</h3>
        <Show when={placesKept(props.did)}><button class="link" data-testid="onshape-folders-reset" disabled={props.disabled} onClick={() => { keepPlaces(props.did, null); setPicked([]); }}>{props.there.size ? 'As in Onshape' : 'Start over'}</button></Show>
        <button class="mini" aria-label="New folder" data-testid="onshape-folder-new" data-tip={chosen().length ? `New folder with ${words(chosen().length)} selected` : 'New folder. Select tabs first to have them in it'} disabled={props.disabled} onClick={() => make()}><Icon name="folder" size={14} /></button>
      </div>
      <div class="onshape-tree" ref={list} role="tree" aria-label="Tabs and their folders" classList={{ into: over() === '[]' }} onClick={(e) => { if (e.target === e.currentTarget && !dragged) setPicked([]); }}>
        <For each={rows()}>
          {(r) => (
            <div
              class="onshape-row" role="treeitem" tabIndex={0} data-key={r.key} data-name={r.name} aria-selected={picked().includes(r.key)} aria-expanded={r.tab ? undefined : !shut().includes(keyOf(r.path))}
              classList={{ selected: picked().includes(r.key), into: over() !== null && over() !== '[]' && over() === keyOf(r.path) }} style={{ 'padding-left': `${6 + r.depth * 14}px` }}
              onPointerDown={(e) => drag(e, r)}
              onClick={(e) => { if (!dragged) clickRow(picks, e); }}
              onDblClick={() => { if (!r.tab && !props.disabled) setRenaming(keyOf(r.path)); }}
              onContextMenu={(e) => { e.preventDefault(); if (!props.disabled) menu(r, e.clientX, e.clientY); }}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget || keyInList(picks, e) || props.disabled) return;
                if (e.key === 'F2' && !r.tab) setRenaming(keyOf(r.path));
                else if (e.key === 'Delete' && chosen().some((w) => !w.tab)) remove(chosen());
                else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { if (!r.tab && shut().includes(keyOf(r.path)) === (e.key === 'ArrowRight')) shutOrOpen(r.path); }
                else return;
                e.preventDefault();
                e.stopPropagation();
              }}
            >
              <Show when={!r.tab} fallback={<span class="onshape-fold" />}>
                <button class="onshape-fold" tabIndex={-1} aria-label={shut().includes(keyOf(r.path)) ? 'Open' : 'Close'} onPointerDown={(e) => e.stopPropagation()} onDblClick={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); shutOrOpen(r.path); }}><i classList={{ shut: shut().includes(keyOf(r.path)) }} /></button>
              </Show>
              <Icon name={!r.tab ? 'folder' : r.tab.elementType === 'ASSEMBLY' ? 'assembly' : 'part-studio'} />
              <Show when={!r.tab && renaming() === keyOf(r.path)} fallback={<span class="onshape-name">{r.name}</span>}>
                <input
                  type="text" value={r.name} aria-label="Folder name" spellcheck={false} ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
                  onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDblClick={(e) => e.stopPropagation()} onBlur={(e) => rename(r.path, e.currentTarget.value)}
                  onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = r.name; e.currentTarget.blur(); } }}
                />
              </Show>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}
