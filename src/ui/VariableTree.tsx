import { createMemo, createSignal, For, Show, type JSX } from 'solid-js';
import { foldersAround, foldersIn, linesOf, namesUnder, pathOf, type Folder, type Line, type Place } from '../store/folders';
import { toast } from '../store/ui';
import { addFolder, addVariable, deleteFolder, fold, isFolded, itemsOf, moveItem, moveOut, renameFolder, type Scope } from '../store/varfolders';
import type { Value } from '../store/variables';
import { ColumnGrips, columnStyle } from './columns';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { Icon } from './icons';
import { NewVariable } from './Sidebar';
import './variables.css';

const fail = (e: unknown) => toast((e as Error).message, 'error');
/** The folder being renamed, after the place it's shown in: '' for the sidebar, as the variables over the whole view have the same ones. */
export const [renaming, setRenaming] = createSignal<string | null>(null);
/** The folder a new variable is being typed in, the same way. */
export const [addingIn, setAddingIn] = createSignal<string | null>(null);

const inFolder = (scope: Scope, at?: { inside?: string | null; around?: string }, place = '') => void addFolder(scope, at).then((id) => setRenaming(place + id), fail);
export const newFolder = (scope: Scope, place = '') => inFolder(scope, undefined, place);

/** Where a variable or a folder can go, for its menu. */
export function placeItems(scope: Scope, key: string, locked: boolean, place = ''): MenuItem[] {
  const items = itemsOf(scope), around = foldersAround(items, key).at(-1);
  const lines = linesOf(items), own = lines.find((l) => l.key === key)?.folder;
  const under = new Set(own ? [key, ...linesOf(own.items).map((l) => l.key)] : []);
  const beside = (around?.items ?? items).map((i) => (typeof i === 'string' ? i : `:${i.id}`)), at = beside.indexOf(key);
  const go = (to: Place) => () => void moveItem(scope, key, to).catch(fail);
  const out: MenuItem[] = [];
  if (at > 0) out.push({ label: 'Move up', disabled: locked, run: go({ on: beside[at - 1], where: 'before' }) });
  if (at < beside.length - 1) out.push({ label: 'Move down', disabled: locked, run: go({ on: beside[at + 1], where: 'after' }) });
  for (const f of foldersIn(items)) if (f !== around && !under.has(`:${f.id}`)) out.push({ label: `Move to ${pathOf(items, f)}`, disabled: locked, run: go({ on: `:${f.id}`, where: 'into' }) });
  if (around) out.push({ label: `Move out of ${around.name}`, disabled: locked, run: () => void moveOut(scope, key).catch(fail) });
  if (!own) out.push({ label: 'Move to a new folder', disabled: locked, run: () => inFolder(scope, { around: key }, place) });
  return out;
}

type Drop = Place & { scope: Scope };
export const [drop, setDrop] = createSignal<Drop | null>(null);
export const [dragged, setDragged] = createSignal<string | null>(null);
/** A drag ends in a click on the folder it started on, which shouldn't fold it. */
let justDragged = false;
export const wasDragged = () => justDragged;

export function startDrag(e: PointerEvent, scope: Scope, key: string) {
  if (e.button !== 0 || (e.target as HTMLElement).closest('input, button')) return;
  const x0 = e.clientX, y0 = e.clientY;
  const list = (e.currentTarget as HTMLElement).closest<HTMLElement>('.variables, .studio-scroll');
  let dragging = false, x = x0, y = y0, frame = 0;
  const look = () => {
    const under = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-line]');
    if (!under || under.dataset.scope !== scope) return setDrop(null);
    const on = under.dataset.line!;
    if (!on) return setDrop({ scope, on: null, where: 'after' });
    if (on === key) return setDrop(null);
    const items = itemsOf(scope), own = linesOf(items).find((l) => l.key === key)?.folder;
    if (own && linesOf(own.items).some((l) => l.key === on)) return setDrop(null);
    const b = under.getBoundingClientRect(), at = (y - b.top) / b.height;
    const f = linesOf(items).find((l) => l.key === on)?.folder;
    if (f && at > 0.25 && at < 0.75) return setDrop({ scope, on, where: 'into' });
    // Just under an open folder is the top of it.
    if (f && at >= 0.75 && f.items.length && !isFolded(scope, f.id)) return setDrop({ scope, on, where: 'first' });
    setDrop({ scope, on, where: at < 0.5 ? 'before' : 'after' });
  };
  // Held near an end of the list, it scrolls.
  const roll = () => {
    frame = requestAnimationFrame(roll);
    if (!list) return;
    const b = list.getBoundingClientRect(), by = y < b.top + 24 ? -5 : y > b.bottom - 24 ? 5 : 0, was = list.scrollTop;
    if (by) list.scrollTop += by;
    if (list.scrollTop !== was) look();
  };
  const move = (ev: PointerEvent) => {
    [x, y] = [ev.clientX, ev.clientY];
    if (!dragging) {
      if (Math.hypot(x - x0, y - y0) < 5) return;
      dragging = true;
      setDragged(`${scope}/${key}`);
      frame = requestAnimationFrame(roll);
    }
    look();
  };
  const end = (to: Drop | null) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', stop);
    window.removeEventListener('keydown', esc, true);
    cancelAnimationFrame(frame);
    setDrop(null);
    setDragged(null);
    if (!dragging) return;
    justDragged = true;
    setTimeout(() => { justDragged = false; }, 0);
    if (to) void moveItem(scope, key, to).catch(fail);
  };
  const up = () => end(drop());
  const stop = () => end(null);
  const esc = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !dragging) return;
    ev.stopImmediatePropagation();
    stop();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', stop);
  window.addEventListener('keydown', esc, true);
}

/** The line where what's dragged would land, beside a row. */
export const landing = (scope: Scope, key: string) => { const d = drop(); return d && d.scope === scope && d.on === key && d.where !== 'into' ? (d.where === 'before' ? 'drop-before' : 'drop-after') : ''; };

export function FolderRow(props: { scope: Scope; folder: Folder; locked: () => boolean; place?: string }) {
  const [menu, setMenu] = createSignal<{ x: number; y: number; items: (MenuItem | null)[] } | null>(null);
  const id = props.folder.id, place = props.place ?? '', named = place + id;
  const shut = () => isFolded(props.scope, id);
  const open = (x: number, y: number) => setMenu({
    x, y, items: [
      { label: 'Rename', disabled: props.locked(), run: () => setRenaming(named) },
      { label: 'Add a variable here', run: () => { fold(props.scope, id, false); setAddingIn(named); } },
      { label: 'New folder inside', disabled: props.locked(), run: () => inFolder(props.scope, { inside: id }, place) },
      null,
      ...placeItems(props.scope, `:${id}`, props.locked(), place),
      null,
      { label: 'Delete folder, keep its variables', disabled: props.locked(), run: () => void deleteFolder(props.scope, id).catch(fail) },
    ],
  });
  const finish = (el: HTMLInputElement, keep: boolean) => {
    if (renaming() !== named) return;
    setRenaming(null);
    if (keep) void renameFolder(props.scope, id, el.value).catch(fail);
  };
  return (
    <>
      <Show when={menu()}>{(m) => <ContextMenu {...m()} close={() => setMenu(null)} />}</Show>
      <div
        class="tab-row variable-folder"
        classList={{ 'drop-into': drop()?.scope === props.scope && drop()?.on === `:${id}` && drop()?.where === 'into' }}
        role="button"
        tabIndex={0}
        aria-expanded={!shut()}
        data-folder={props.folder.name}
        data-tip={props.folder.name.length > 24 ? props.folder.name : undefined}
        onClick={(e) => { if (renaming() !== named && !justDragged && e.detail < 2) fold(props.scope, id); }}
        onDblClick={() => { if (!props.locked()) { fold(props.scope, id); setRenaming(named); } }}
        onContextMenu={(e) => { e.preventDefault(); if (!menu()) open(e.clientX, e.clientY); }}
        onKeyDown={(e) => {
          if (renaming() === named) return;
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fold(props.scope, id); }
          if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
            e.preventDefault();
            const b = e.currentTarget.getBoundingClientRect();
            open(b.left + 12, b.top);
          }
        }}
      >
        <span class="tab-caret" classList={{ closed: shut() }}><Icon name="caret" size={13} /></span>
        <Icon name="folder" />
        <Show when={renaming() === named} fallback={<><span class="variable-folder-name">{props.folder.name}</span><span class="variable-count">{namesUnder(props.folder.items).length}</span></>}>
          <input
            class="tab-rename"
            value={props.folder.name}
            aria-label="Folder name"
            spellcheck={false}
            ref={(el) => queueMicrotask(() => { el.focus(); el.select(); el.scrollIntoView({ block: 'nearest' }); })}
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => finish(e.currentTarget, true)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') finish(e.currentTarget, false);
            }}
          />
        </Show>
      </div>
    </>
  );
}

/** A list of variables in its folders. `row` is a variable's own row, and `locked` says when names and places have to stay. */
export function VariableTree(props: { scope: Scope; /** Whether any of them is an expression, and so has what it comes to beside it. */ worked: boolean; row: (name: string) => JSX.Element; locked: () => boolean }) {
  const lines = createMemo(() => linesOf(itemsOf(props.scope), (id) => isFolded(props.scope, id)));
  const byKey = createMemo(() => new Map(lines().map((l) => [l.key, l])));
  // By key, so that a row that only moves stays the same row, with what's being typed in it.
  return (
    <div class="variable-list" style={columnStyle()}>
      <Show when={lines().some((l) => !l.folder)}><ColumnGrips worth={props.worked} /></Show>
      <For each={lines().map((l) => l.key)}>
        {(key) => {
          const line = createMemo<Line>((was) => byKey().get(key) ?? was, byKey().get(key)!);
          return (
            <>
              <div
                class={`variable-line ${landing(props.scope, key)}`}
                classList={{ dragged: dragged() === `${props.scope}/${key}` }}
                style={{ '--in': Math.min(line().depth, 5) }}
                data-line={key}
                data-scope={props.scope}
                onPointerDown={(e) => { if (!props.locked()) startDrag(e, props.scope, key); }}
              >
                <Show when={line().folder} fallback={props.row(key)}>{(f) => <FolderRow scope={props.scope} folder={f()} locked={props.locked} />}</Show>
              </div>
              <Show when={line().folder && addingIn() === line().folder!.id}>
                <div class="variable-line" style={{ '--in': Math.min(line().depth + 1, 5) }}>
                  <NewVariable what={props.scope === 'own' ? 'variable' : 'shared variable'} add={(name, value: Value) => addVariable(props.scope, name, value, line().folder!.id)} close={() => setAddingIn(null)} />
                </div>
              </Show>
            </>
          );
        }}
      </For>
      <Show when={dragged()?.startsWith(`${props.scope}/`)}>
        <div class="variable-end" classList={{ 'drop-before': drop()?.scope === props.scope && drop()?.on === null }} data-line="" data-scope={props.scope} />
      </Show>
    </div>
  );
}
