import { createEffect, createMemo, createResource, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { activateTab, activeTabId, childrenOf, deleteTabs, folderPath, iconForTab, lastDeleted, renamingTab, restoreTab, setRenamingTab, tabById, tabs, type Tab } from '../store/tabs';
import { documentsOpen, setDocumentsOpen } from '../store/ui';
import { TabFaultSign } from '../ui/Faults';
import { dropClass, insertItems, insertMenu, keyMenu, levelClass, menuAt, startDrag, tabMenu, TabMenu, TabName, wasDragged } from '../ui/TabBar';
import { Icon } from '../ui/icons';
import { clickRow, range, type PickList } from '../ui/listPick';
import { dark } from '../ui/theme';
import { WindowHead } from './head';
import { shownOf, tabCards } from './here';
import { windowKeys, type Way } from './keys';
import { inFolder, showTabs } from './level';
import { ModelView, SheetView } from './looks';
import { view, viewItems, ViewSwitch } from './views';
import { imageOf } from './pictures';

const KIND: Record<Tab['kind'], string> = { 'part-studio': 'Part Studio', assembly: 'Assembly', drawing: 'Drawing', folder: 'Folder' };
const [query, setQuery] = createSignal('');
/** Those selected, the last one clicked last. */
const [picked, setPicked] = createSignal<string[]>([]);
/** Whether somebody selected them, and not just the window as it opened. */
let byHand = false;
/** The one Enter goes to. */
const chosen = () => picked().at(-1) ?? '';
const setChosen = (id: string) => { byHand = false; setPicked(id ? [id] : []); };
const picks: PickList = {
  rows: '.tabs-list .tab-card[data-tab]',
  of: (row) => [row.dataset.tab!],
  selected: picked,
  select: (ids) => { byHand = true; setPicked(ids); },
};
/** Those selected if this is one of them, or just this, in the document's order. */
const along = (t: Tab) => { const ids = picked().includes(t.id) ? picked() : [t.id]; return tabs().filter((x) => ids.includes(x.id)); };
const severalKeys = (e: MouseEvent) => e.shiftKey || e.ctrlKey || e.metaKey;
/** A click goes to the tab, or selects it where it's shown beside the list. With Shift or Ctrl it always selects. */
function click(e: MouseEvent, t: Tab, selects = false) {
  if (wasDragged() || renamingTab() === t.id) return;
  if (selects || severalKeys(e)) clickRow(picks, e);
  else go(t.id);
}
function rightClick(e: MouseEvent, t: Tab) {
  e.preventDefault();
  if (!picked().includes(t.id)) setChosen(t.id);
  tabMenu(t, e.clientX, e.clientY, along(t));
}
/** Folders folded up, until the page closes. */
const [folded, setFolded] = createSignal<ReadonlySet<string>>(new Set<string>());
const fold = (id: string) => { const next = new Set(folded()); if (!next.delete(id)) next.add(id); setFolded(next); };

const isTab = (t: Tab) => t.kind !== 'folder';
/** All in a folder, as they're shown: its own tabs, then its folders one by one. */
const under = (folder: string | null): Tab[] => [...childrenOf(folder).filter(isTab), ...childrenOf(folder).filter((t) => !isTab(t)).flatMap((f) => (folded().has(f.id) ? [] : under(f.id)))];
/** Those with all the words in their name or their folders', or null while nothing is searched for. */
function find(): Tab[] | null {
  const words = query().trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const within = folderPath(inFolder()).length;
  return tabs().filter((t) => {
    if (!isTab(t)) return false;
    const path = folderPath(t.parent);
    if (inFolder() && path[within - 1]?.id !== inFolder()) return false;
    const name = [...path.slice(within), t].map((x) => x.name).join(' ').toLowerCase();
    return words.every((w) => name.includes(w));
  });
}

function go(id: string) {
  if (!tabById(id)) return;
  setDocumentsOpen(false);
  void activateTab(id);
}

function TabCardOf(props: { tab: Tab; folder?: boolean }) {
  let el!: HTMLDivElement;
  const t = () => props.tab, card = () => tabCards[t().id], image = () => imageOf(card()?.picture, dark()), on = () => picked().includes(t().id);
  createEffect(() => { if (chosen() === t().id) el.scrollIntoView({ block: 'nearest' }); });
  return (
    <div
      ref={el} class={`document tab-card ${on() ? 'on' : ''} ${card()?.old ? 'old' : ''} ${dropClass(t().id)}`} role="option" aria-selected={on()} data-tab={t().id} data-kind={t().kind}
      title={card()?.old ? `${t().name}\nChanged since this picture` : t().name}
      onPointerDown={(e) => startDrag(e, t(), 'x', () => along(t()).map((x) => x.id))}
      onClick={(e) => click(e, t())}
      onContextMenu={(e) => rightClick(e, t())}
    >
      <span class="document-picture">
        <Show when={image()} fallback={<Show when={card()?.why} fallback={<Icon name={iconForTab(t())} />}>{(why) => <span class="document-why">{why()}</span>}</Show>}>
          {(src) => <img src={src()} alt="" draggable={false} />}
        </Show>
        <Show when={card()?.busy}><span class="spinner" /></Show>
        <Show when={t().id === activeTabId()}><span class="document-open">Open now</span></Show>
      </span>
      <span class="tab-card-name"><Icon name={iconForTab(t())} size={14} /><TabName tab={t()} inWindow /><TabFaultSign tab={t()} /></span>
      <span class="document-about"><span>{KIND[t().kind]}</span><Show when={props.folder && t().parent}>{(f) => <span class="document-folder">{tabById(f())?.name}</span>}</Show></span>
    </div>
  );
}

/** The same as a row, which goes to the tab in the list, and beside the picture shows it there first. */
function TabRowOf(props: { tab: Tab; folder?: boolean }) {
  let el!: HTMLDivElement;
  const t = () => props.tab, on = () => picked().includes(t().id), image = () => imageOf(tabCards[t().id]?.picture, dark());
  createEffect(() => { if (chosen() === t().id) el.scrollIntoView({ block: 'nearest' }); });
  return (
    <div
      ref={el} class={`tab-card tab-row ${on() ? 'on' : ''} ${dropClass(t().id)}`} role="option" aria-selected={on()} data-tab={t().id} data-kind={t().kind} data-axis="y" title={t().name}
      onPointerDown={(e) => startDrag(e, t(), 'y', () => along(t()).map((x) => x.id))}
      onClick={(e) => click(e, t(), view() === 'folders')}
      onDblClick={(e) => { if (renamingTab() !== t().id && !severalKeys(e)) go(t().id); }}
      onContextMenu={(e) => rightClick(e, t())}
    >
      <Show when={view() === 'list'}><span class="row-picture"><Show when={image()}>{(src) => <img src={src()} alt="" draggable={false} />}</Show></span></Show>
      <Icon name={iconForTab(t())} size={14} /><TabName tab={t()} inWindow /><TabFaultSign tab={t()} />
      <Show when={t().id === activeTabId()}><span class="tree-open">Open now</span></Show>
      <Show when={view() === 'list'}><span class="row-kind">{KIND[t().kind]}</span></Show>
      <Show when={view() === 'list' && props.folder}><span class="row-folder">{tabById(t().parent)?.name}</span></Show>
    </div>
  );
}
const Tabs = (props: { all: Tab[]; folder?: boolean }) => (
  <div classList={{ 'tab-cards': view() === 'cards', 'tab-rows': view() !== 'cards' }}>
    <For each={props.all}>{(t) => <Show when={view() === 'cards'} fallback={<TabRowOf tab={t} folder={props.folder} />}><TabCardOf tab={t} folder={props.folder} /></Show>}</For>
  </div>
);

/** The chosen tab, large: its model to turn, its sheet, or its picture as long as there's neither. */
function TabPane() {
  const t = () => tabById(chosen()), card = () => tabCards[chosen()];
  // Its picture is there once it has been looked at, and with that what's in it.
  const [shown] = createResource(() => t() && { id: chosen(), key: card()?.key }, async ({ id }) => ({ id, is: await shownOf(id, () => chosen() === id && view() === 'folders' && documentsOpen() === 'tabs').catch(() => null) }));
  const now = () => (shown.latest?.id === chosen() ? shown.latest?.is ?? undefined : undefined);
  const sheet = () => { const s = now(); return s?.kind === 'sheet' ? s : null; };
  const empty = () => { const s = now(); return s?.kind === 'model' && !s.mesh.indices.length; };
  return (
    <section class="documents-preview" aria-label="Preview" data-testid="tabs-preview">
      <Show when={t()} fallback={<p class="documents-hint">Select a tab to look at it here.</p>}>
        {(x) => (
          <header><h3>{x().name}</h3><p>{[KIND[x().kind], ...folderPath(x().parent).map((f) => f.name)].join(' in ')}</p></header>
        )}
      </Show>
      <div class="documents-view" classList={{ none: !t() }}>
        <ModelView shown={now()} />
        <Show when={sheet()}>{(s) => <SheetView sheet={s()} />}</Show>
        <Show when={!now() && imageOf(card()?.picture, dark())}>{(src) => <img class="documents-image" src={src()} alt="" draggable={false} />}</Show>
        <Show when={t() && ((!now() && !imageOf(card()?.picture, dark())) || empty())}><p class="documents-says">{card()?.busy ? <><span class="spinner" />Making its picture</> : card()?.why ?? 'There’s nothing in this tab yet.'}</p></Show>
      </div>
      <Show when={t()}><footer><span class="documents-kept" /><button class="btn primary" data-testid="tabs-go" onClick={() => go(chosen())}>{chosen() === activeTabId() ? 'Go back to it' : 'Open'}</button></footer></Show>
    </section>
  );
}

/** What a right click beside the tabs offers, for the folder it's in. */
function emptyMenu(e: MouseEvent) {
  const el = e.target as HTMLElement;
  if (e.defaultPrevented || el.closest('.tab-card, .tab-folder, .documents-preview')) return;
  e.preventDefault();
  const folder = el.closest<HTMLElement>('[data-tab-level]')?.dataset.tabLevel || inFolder(), gone = lastDeleted();
  menuAt(e.clientX, e.clientY, [...insertItems(folder, () => setDocumentsOpen(false)), ...(gone ? [null, { label: `Bring back ${gone.name}`, run: () => restoreTab() }] : []), null, ...viewItems()]);
}

/** The tabs in a folder, or at the top of the document, and then each folder in it with its own. */
function Group(props: { folder: string | null }) {
  const own = () => childrenOf(props.folder).filter(isTab), folders = () => childrenOf(props.folder).filter((t) => !isTab(t));
  return (
    <div class={`tab-group ${levelClass(props.folder)}`} data-tab-level={props.folder ?? ''}>
      <Show when={own().length} fallback={<Show when={!folders().length}><p class="tab-group-empty">This folder is empty. Drag tabs onto it, or create one with +.</p></Show>}>
        <Tabs all={own()} />
      </Show>
      <For each={folders()}>{(f) => (
        <section aria-label={f.name}>
          <div class={`tab-folder ${dropClass(f.id)}`} data-tab={f.id} data-kind="folder" data-axis="y" onPointerDown={(e) => startDrag(e, f, 'y')} onContextMenu={(e) => { e.preventDefault(); tabMenu(f, e.clientX, e.clientY); }}>
            <button class="tab-caret" classList={{ closed: folded().has(f.id) }} aria-label={folded().has(f.id) ? `Unfold ${f.name}` : `Fold ${f.name}`} aria-expanded={!folded().has(f.id)} onClick={() => fold(f.id)}><Icon name="caret" size={13} /></button>
            <Show when={renamingTab() === f.id} fallback={<button class="tab-folder-name" data-tip="Only this folder" onClick={() => { if (!wasDragged()) showTabs(f.id); }} onKeyDown={(e) => keyMenu(e, f)}><Icon name="folder" size={14} /><span class="tab-name">{f.name}</span></button>}>
              <Icon name="folder" size={14} /><TabName tab={f} inWindow /><TabFaultSign tab={f} />
            </Show>
            <span class="tab-folder-count">{childrenOf(f.id).length}</span>
          </div>
          <Show when={!folded().has(f.id)}><Group folder={f.id} /></Show>
        </section>
      )}</For>
    </div>
  );
}

/** The tabs of the open document as pictures. A click goes to one. */
export function TabsLevel(props: { box: () => HTMLElement }) {
  let search!: HTMLInputElement, list!: HTMLDivElement;
  setQuery('');
  setChosen(activeTabId());
  // Only while the window is open, and inside what notices when the app stops.
  const found = createMemo(find), shown = createMemo(() => found() ?? under(inFolder()));
  // The first one found is the one Enter goes to.
  createEffect(on(shown, (now) => {
    const still = picked().filter((id) => now.some((t) => t.id === id));
    if (!still.length) setChosen(now[0]?.id ?? '');
    else if (still.length < picked().length) setPicked(still);
  }));
  createEffect(on(query, (q) => { if (q) setChosen(shown()[0]?.id ?? ''); }, { defer: true }));
  createEffect(on(activeTabId, setChosen, { defer: true }));
  onCleanup(() => { if (renamingTab()) setRenamingTab(null); });

  const cardOf = (id: string) => list.querySelector<HTMLElement>(`.tab-card[data-tab="${id}"]`);
  /** The next one to a side, by where they are, as folders make rows of their own. */
  const move = (way: Way, more: boolean) => {
    const to = (id = '') => { const row = more && cardOf(id); if (row) range(picks, row); else setChosen(id); };
    const all = shown(), at = all.findIndex((t) => t.id === chosen()), now = cardOf(chosen())?.getBoundingClientRect();
    if (view() !== 'cards' && (way === 'left' || way === 'right')) return;
    if (view() !== 'cards' || way === 'left' || way === 'right' || !now) return to((all[at + (way === 'left' || way === 'up' ? -1 : 1)] ?? all[Math.max(at, 0)])?.id);
    const rows = all.map((t) => ({ id: t.id, b: cardOf(t.id)!.getBoundingClientRect() })).filter(({ b }) => (way === 'down' ? b.top >= now.bottom : b.bottom <= now.top));
    const nearest = Math.min(...rows.map(({ b }) => Math.abs(b.top - now.top)));
    const row = rows.filter(({ b }) => Math.abs(b.top - now.top) < nearest + 4).sort((a, b) => Math.abs(a.b.left - now.left) - Math.abs(b.b.left - now.left));
    if (row[0]) to(row[0].id);
  };
  const more = (e: KeyboardEvent) => {
    const t = tabById(chosen()), card = t && cardOf(t.id);
    if (e.key === 'Escape' && picked().length > 1) { setChosen(chosen()); return true; }
    // In the search it's for the letters there.
    if (e.key === 'Delete' && byHand && picked().length && !(e.target === search && search.value)) { void deleteTabs(picked()); return true; }
    if (e.key === 'F2' && t) { setRenamingTab(t.id); return true; }
    if ((e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) && card && (e.target as HTMLElement).tagName !== 'BUTTON') { const b = card.getBoundingClientRect(); tabMenu(t, b.left + 12, b.top + 24, along(t)); return true; }
    return false;
  };
  windowKeys({ box: props.box, search: () => search, enter: () => { if (shown().length) go(chosen()); }, move, more, all: () => picks.select(shown().map((t) => t.id)) });

  return (
    <>
      <WindowHead search={(el) => { search = el; }} placeholder="Search tabs" query={query()} onQuery={setQuery} testid="tabs-search">
        <ViewSwitch />
        <button class="mini" aria-label="Insert new tab" aria-haspopup="menu" data-tip="Insert new tab" data-testid="tabs-insert" onClick={(e) => insertMenu(e, inFolder(), () => setDocumentsOpen(false))}><Icon name="plus" /></button>
      </WindowHead>
      <div class="tabs-list" classList={{ few: shown().length <= 8, beside: view() === 'folders' }} onContextMenu={emptyMenu} ref={list} role="listbox" aria-multiselectable="true" aria-label="Tabs" data-testid="tabs-list">
        <Show when={found()} fallback={<Group folder={inFolder()} />}>
          {(all) => (
            <Show when={all().length} fallback={<p class="documents-nothing">No tab’s name has “{query().trim()}” in it.</p>}>
              <div class="tab-group"><Tabs all={all()} folder /></div>
            </Show>
          )}
        </Show>
      </div>
      <Show when={view() === 'folders'}><TabPane /></Show>
      <TabMenu />
    </>
  );
}
