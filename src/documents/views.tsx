import { createSignal, For } from 'solid-js';
import { Icon } from '../ui/icons';
import type { MenuItem } from '../ui/ContextMenu';

/** How the window shows documents and tabs: as pictures, as a list with columns, or by their folders beside the one that's chosen. */
export type View = 'cards' | 'list' | 'folders';
export type SortBy = 'name' | 'changed' | 'size';
interface Sort { by: SortBy; down: boolean }

const KEY = 'schmishape.documents-view';
const VIEWS: Record<View, [string, string]> = { cards: ['As pictures', 'view-cards'], list: ['As a list', 'view-list'], folders: ['By folder', 'view-folders'] };
/** What each is sorted by first: names from A, and otherwise the newest or largest. */
export const SORTS: Record<SortBy, boolean> = { name: false, changed: true, size: true };
export const sortWords = (by: SortBy) => ({ name: 'name', changed: 'date', size: 'size' })[by];

function saved(): { view: View; sort: Sort } {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { view: s.view in VIEWS ? s.view : 'cards', sort: s.sort?.by in SORTS ? { by: s.sort.by, down: !!s.sort.down } : { by: 'changed', down: true } };
  } catch {
    return { view: 'cards', sort: { by: 'changed', down: true } };
  }
}
const first = saved();
const [view, putView] = createSignal<View>(first.view);
const [sort, putSort] = createSignal<Sort>(first.sort);
export { view, sort };
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ view: view(), sort: sort() })); } catch { /* It only costs remembering this for next time. */ } };
export function setView(v: View) {
  putView(v);
  keep();
}
/** Sorts by something, or the other way round if it's sorted by that already. */
export function setSort(by: SortBy) {
  putSort((s) => ({ by, down: s.by === by ? !s.down : SORTS[by] }));
  keep();
}

/** The views as a menu has them. */
export const viewItems = (): MenuItem[] => (Object.keys(VIEWS) as View[]).map((v) => ({ label: VIEWS[v][0], on: view() === v, run: () => setView(v) }));

export const ViewSwitch = () => (
  <div class="segment documents-views" role="group" aria-label="View">
    <For each={Object.entries(VIEWS) as [View, [string, string]][]}>{([v, [name, icon]]) => <button classList={{ on: view() === v }} aria-pressed={view() === v} aria-label={name} data-tip={name} data-view={v} onClick={() => setView(v)}><Icon name={icon} size={14} /></button>}</For>
  </div>
);
