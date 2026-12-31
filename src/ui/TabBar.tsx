import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { arrivingTab, opens } from '../store/doc';
import { activateTab, activeTabId, childrenOf, createTab, deleteTab, deleteTabs, duplicateTab, duplicateTabs, folderPath, going, iconForTab, isInside, moveTab, moveToFolder, openFolder, renameTab, renamingTab, setOpenFolder, setRenamingTab, tabById, tabs, unpackFolder, type Tab } from '../store/tabs';
import { showTabs } from '../documents/level';
import { documentsOpen } from '../store/ui';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { TabFaultSign } from './Faults';
import { Icon } from './icons';
import { VariablesTab } from './VariablesTab';
import { keysOf } from '../shortcuts';

type Menu = { x: number; y: number; items: (MenuItem | null)[] };
const [menu, setMenu] = createSignal<Menu | null>(null);
export const menuAt = (x: number, y: number, items: (MenuItem | null)[]) => setMenu({ x, y, items });
/** The right-click menu of a tab and the one of +, for the bar and the window with all tabs. */
export const TabMenu = () => <Show when={menu()}>{(m) => <ContextMenu {...m()} close={() => setMenu(null)} />}</Show>;

/** `several` are the tabs selected with it, which the menu is for then. */
export function tabMenu(t: Tab, x: number, y: number, several: Tab[] = []) {
  if (several.length > 1) {
    const ids = several.map((s) => s.id), into = (folder: string | null) => () => { for (const id of ids) moveToFolder(id, folder); };
    const to: MenuItem[] = tabs().filter((f) => f.kind === 'folder' && several.some((s) => s.parent !== f.id)).map((f) => ({ label: `Move to ${f.name}`, run: into(f.id) }));
    if (several.some((s) => s.parent)) to.push({ label: 'Move out of all folders', run: into(null) });
    return void setMenu({ x, y, items: [{ label: `Duplicate ${ids.length} tabs`, run: () => duplicateTabs(ids) }, ...to, null, { label: `Delete ${ids.length} tabs`, keys: 'Delete', danger: true, run: () => deleteTabs(ids) }] });
  }
  const rename = { label: 'Rename', run: () => setRenamingTab(t.id) };
  const folders = tabs().filter((f) => f.kind === 'folder' && f.id !== t.parent && f.id !== t.id && !(t.kind === 'folder' && isInside(f.id, t.id)));
  const moves: MenuItem[] = folders.map((f) => ({ label: `Move to ${f.name}`, run: () => moveToFolder(t.id, f.id) }));
  if (t.parent) moves.push({ label: 'Move to parent folder', run: () => moveToFolder(t.id, tabById(t.parent)?.parent ?? null) });
  const items: (MenuItem | null)[] = t.kind === 'folder'
    ? [rename, ...moves, null, { label: 'Unpack folder', run: () => unpackFolder(t.id) }]
    : [rename, { label: 'Duplicate', run: () => duplicateTab(t.id) }, ...moves, null, { label: 'Delete', danger: true, run: () => deleteTab(t.id) }];
  setMenu({ x, y, items });
}

/** What a tab is waited for, for its tip, or nothing. */
const busyTab = (id: string) => {
  if (going() === id && !(id === activeTabId() && !opens())) return 'Opening';
  return arrivingTab(id) && id !== activeTabId() ? 'Still being built, in the background' : undefined;
};
const openTab = (t: Tab) => (t.kind === 'folder' ? setOpenFolder(t.id) : void activateTab(t.id));

/** A tab's name, or a field for it while it's renamed: in the window with all tabs if that's open, or else in the bar. */
export function TabName(props: { tab: Tab; inWindow?: boolean }) {
  return (
    <Show when={renamingTab() === props.tab.id && !!props.inWindow === (documentsOpen() === 'tabs')} fallback={<span class="tab-name">{props.tab.name}</span>}>
      <input
        class="tab-rename"
        value={props.tab.name}
        aria-label="Tab name"
        spellcheck={false}
        ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onBlur={(e) => {
          renameTab(props.tab.id, e.currentTarget.value);
          setRenamingTab(null);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') { e.currentTarget.value = props.tab.name; e.currentTarget.blur(); }
        }}
      />
    </Show>
  );
}

/** Where a dragged tab would land: beside a tab, into a folder, or at a level of the folder path. */
type Drop = { on: string; where: 'before' | 'after' | 'into' } | { level: string | null };
const [drop, setDrop] = createSignal<Drop | null>(null);
export const dropClass = (id: string) => {
  const d = drop();
  return d && 'on' in d && d.on === id ? `drop-${d.where}` : '';
};
/** A drag ends in a click on whatever it started on, which shouldn't open anything. */
let justDragged = false;
export const wasDragged = () => justDragged;

/** `along` are those that go with it, itself among them, in their order. */
export function startDrag(e: PointerEvent, t: Tab, axis: 'x' | 'y', along: () => string[] = () => [t.id]) {
  if (e.button !== 0 || renamingTab() === t.id) return;
  const x0 = e.clientX, y0 = e.clientY;
  let dragging = false;
  const move = (ev: PointerEvent) => {
    if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
    dragging = true;
    const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-tab],[data-tab-level]');
    if (under?.dataset.tabLevel !== undefined) return setDrop({ level: under.dataset.tabLevel || null });
    const target = under ? tabById(under.dataset.tab!) : undefined;
    if (!target || target.id === t.id || along().includes(target.id)) return setDrop(null);
    const b = under!.getBoundingClientRect();
    const at = (under!.dataset.axis ?? axis) === 'x' ? (ev.clientX - b.left) / b.width : (ev.clientY - b.top) / b.height;
    if (target.kind === 'folder' && at > 0.25 && at < 0.75 && !(t.kind === 'folder' && isInside(target.id, t.id))) setDrop({ on: target.id, where: 'into' });
    else setDrop({ on: target.id, where: at < 0.5 ? 'before' : 'after' });
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    const d = drop();
    setDrop(null);
    if (!dragging) return;
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 0);
    if (!d) return;
    const ids = along();
    if ('level' in d) for (const id of ids) moveToFolder(id, d.level);
    else for (const id of d.where === 'after' ? ids.reverse() : ids) moveTab(id, d.on, d.where);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

export const keyMenu = (e: KeyboardEvent, t: Tab) => {
  if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
    e.preventDefault();
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    tabMenu(t, b.left + 12, b.top);
  }
};

/** Highlights a level of the folders that a tab is dragged to. */
export const levelClass = (level: string | null) => {
  const d = drop();
  return d && 'level' in d && d.level === level ? 'drop-into' : '';
};
/** What + offers in a folder, or in the one the bar shows. `then` hears of a tab that opens. */
export function insertItems(folder?: string | null, then?: () => void): MenuItem[] {
  const make = (kind: Tab['kind']) => () => { if (kind !== 'folder') then?.(); return createTab(kind, folder); };
  return [
    { label: 'Create Part Studio', command: 'tab.part-studio', run: make('part-studio') },
    { label: 'Create Assembly', command: 'tab.assembly', run: make('assembly') },
    { label: 'Create Drawing', command: 'tab.drawing', disabled: !tabs().some((t) => t.kind === 'part-studio'), run: make('drawing') },
    { label: 'Create folder', command: 'tab.folder', run: make('folder') },
  ];
}
export function insertMenu(e: MouseEvent & { currentTarget: HTMLElement }, folder?: string | null, then?: () => void) {
  const b = e.currentTarget.getBoundingClientRect();
  menuAt(b.left, b.bottom + 8, insertItems(folder, then));
}

/** Holds the active tab, somewhere inside it. */
const holdsActive = (t: Tab) => t.kind === 'folder' && isInside(activeTabId(), t.id);

function BarTab(props: { tab: Tab }) {
  let el!: HTMLDivElement;
  createEffect(() => {
    if (activeTabId() === props.tab.id) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  return (
    <div
      ref={el}
      class={`tab ${activeTabId() === props.tab.id ? 'on' : ''} ${holdsActive(props.tab) ? 'holds' : ''} ${dropClass(props.tab.id)}`}
      role="tab"
      tabIndex={0}
      aria-selected={activeTabId() === props.tab.id}
      data-tab={props.tab.id}
      data-kind={props.tab.kind}
      aria-busy={busyTab(props.tab.id) ? 'true' : undefined}
      data-tip={busyTab(props.tab.id)}
      onPointerDown={(e) => startDrag(e, props.tab, 'x')}
      onClick={(e) => {
        // Keys are for the app after a click, so the tab shouldn't keep a focus ring.
        e.currentTarget.blur();
        if (!justDragged) openTab(props.tab);
      }}
      onDblClick={() => { if (props.tab.kind !== 'folder') setRenamingTab(props.tab.id); }}
      onContextMenu={(e) => { e.preventDefault(); tabMenu(props.tab, e.clientX, e.clientY); }}
      onKeyDown={(e) => {
        if (renamingTab() === props.tab.id) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openTab(props.tab); }
        keyMenu(e, props.tab);
      }}
    >
      {/* It's on its way, or it was left as it was opened and goes on in the background. */}
      <Show when={busyTab(props.tab.id)} fallback={<Icon name={iconForTab(props.tab)} />}><span class="tab-busy"><span class="spinner" /></span></Show>
      <TabName tab={props.tab} />
      <TabFaultSign tab={props.tab} />
    </div>
  );
}

/** A document's Part Studios, Assemblies and folders, beside its name. */
export function TabBar() {
  let strip!: HTMLDivElement;
  // The open tab stays in sight when the window narrows, as when it's switched to.
  onMount(() => {
    const ro = new ResizeObserver(() => strip.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    ro.observe(strip);
    onCleanup(() => ro.disconnect());
  });
  const shown = createMemo(() => childrenOf(openFolder()));
  return (
    <nav class="tabbar" aria-label="Document tabs" data-testid="tabbar">
      <button class="tab-tool" classList={{ held: documentsOpen() === 'tabs' }} aria-label="Tabs of this document" aria-haspopup="dialog" data-tip="Tabs of this document" data-keys={keysOf('tab.manager')} onClick={() => showTabs()} data-testid="tab-manager-toggle"><Icon name="tab-manager" /></button>
      <Show when={openFolder()}>
        <button class={`tab-tool ${levelClass(null)}`} aria-label="All tabs" data-tip="All tabs" data-tab-level="" onClick={() => setOpenFolder(null)} data-testid="all-tabs"><Icon name="all-tabs" /></button>
        <For each={folderPath(openFolder())}>
          {(f) => (
            <button class={`tab-crumb ${f.id === openFolder() ? 'here' : ''} ${levelClass(f.id)}`} data-tab-level={f.id} onClick={() => setOpenFolder(f.id)} onContextMenu={(e) => { e.preventDefault(); tabMenu(f, e.clientX, e.clientY); }}>
              <Icon name="folder" />
              <span class="tab-name">{f.name}</span>
            </button>
          )}
        </For>
      </Show>
      <div class="tabs" role="tablist" ref={strip}>
        <For each={shown()}>{(t) => <BarTab tab={t} />}</For>
        <Show when={openFolder() && !shown().length}><span class="tabs-empty">This folder is empty. Drag tabs onto it, or create one here with +.</span></Show>
      </div>
      <VariablesTab />
      <button
        class="tab-tool"
        aria-label="Insert new tab"
        aria-haspopup="menu"
        data-tip="Insert new tab"
        data-testid="tab-insert"
        onClick={(e) => insertMenu(e)}
      ><Icon name="plus" /></button>
      <Show when={!documentsOpen()}><TabMenu /></Show>
    </nav>
  );
}
