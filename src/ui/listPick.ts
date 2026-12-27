/**
 * Selecting in a list the way every list does: a click takes one row, Shift everything from the last one clicked, and
 * Ctrl adds or takes away a single one. The arrows step through it, with Shift taking more along, and Ctrl A takes all.
 */
export interface PickList {
  /** Which elements are its rows. */
  rows: string;
  /** What a row stands for, which is several for a row that holds others. */
  of(row: HTMLElement): string[];
  selected(): string[];
  /** The row last clicked comes last. */
  select(ids: string[]): void;
}

/** The row each list's ranges start from. */
const anchors = new Map<string, string>();
const keyOf = (l: PickList, row: HTMLElement) => l.of(row).join();
const rowsOf = (l: PickList) => [...document.querySelectorAll<HTMLElement>(l.rows)];

/** A list with its rows in the order they're shown, ending on the row that was picked, and `more` kept. */
export function range(l: PickList, row: HTMLElement, more: string[] = []) {
  const all = rowsOf(l), to = all.indexOf(row);
  let from = all.findIndex((r) => keyOf(l, r) === anchors.get(l.rows));
  // Without a row clicked before, or with it gone, from the first one selected.
  const now = new Set(l.selected());
  if (from < 0 || !l.of(all[from]).some((id) => now.has(id))) from = all.findIndex((r) => l.of(r).some((id) => now.has(id)));
  if (from < 0) from = to;
  anchors.set(l.rows, keyOf(l, all[from]));
  const taken = all.slice(Math.min(from, to), Math.max(from, to) + 1);
  if (to < from) taken.reverse();
  l.select([...new Set([...more.filter((id) => !taken.some((r) => l.of(r).includes(id))), ...taken.flatMap((r) => l.of(r))])]);
}

export function clickRow(l: PickList, e: MouseEvent) {
  const row = e.currentTarget as HTMLElement, ids = l.of(row), now = l.selected(), ctrl = e.ctrlKey || e.metaKey;
  if (e.shiftKey) return range(l, row, ctrl ? now : []);
  anchors.set(l.rows, keyOf(l, row));
  if (!ctrl) return l.select(ids);
  l.select(ids.every((id) => now.includes(id)) ? now.filter((id) => !ids.includes(id)) : [...now.filter((id) => !ids.includes(id)), ...ids]);
}

/** Whether the key was for the list. */
export function keyInList(l: PickList, e: KeyboardEvent): boolean {
  if (e.target !== e.currentTarget || e.altKey) return false;
  const all = rowsOf(l), at = all.indexOf(e.currentTarget as HTMLElement), ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'a') l.select([...new Set(all.flatMap((r) => l.of(r)))]);
  else if (!ctrl && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
    const next = e.key === 'Home' ? all[0] : e.key === 'End' ? all[all.length - 1] : all[at + (e.key === 'ArrowUp' ? -1 : 1)];
    if (next) {
      next.focus();
      next.scrollIntoView({ block: 'nearest' });
      if (e.shiftKey) range(l, next);
      else { anchors.set(l.rows, keyOf(l, next)); l.select(l.of(next)); }
    }
  } else return false;
  e.preventDefault();
  e.stopPropagation();
  return true;
}
