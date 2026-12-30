import { createEffect, For, type JSX } from 'solid-js';

/**
 * A list to tick things in, with a box over it for all of them. Shift ticks everything from the one clicked last, or
 * unticks it. One that's `held` is as it is: it's shown ticked and doesn't count.
 */
export function Ticks<T extends { id: string; name: string }>(props: {
  label: string; of: T[]; ticked: string[]; setTicked: (ids: string[]) => void; says: (t: T) => JSX.Element; disabled?: boolean; held?: (t: T) => boolean;
  /** What marks a row, for the tests. */ mark: string;
}) {
  let all: HTMLInputElement | undefined, from: string | null = null;
  const free = () => props.of.filter((t) => !props.held?.(t)), on = () => free().filter((t) => props.ticked.includes(t.id)).length;
  createEffect(() => { const some = on() > 0 && on() < free().length; if (all) all.indeterminate = some; });
  const tick = (e: MouseEvent & { currentTarget: HTMLInputElement }, t: T) => {
    const list = free(), a = e.shiftKey ? list.findIndex((x) => x.id === from) : -1, b = list.indexOf(t), put = e.currentTarget.checked;
    const ids = (a < 0 ? [t] : list.slice(Math.min(a, b), Math.max(a, b) + 1)).map((x) => x.id);
    from = t.id;
    props.setTicked(put ? [...new Set([...props.ticked, ...ids])] : props.ticked.filter((x) => !ids.includes(x)));
  };
  return (
    <div class="ticks" role="group" aria-label={props.label} onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}>
      <label class="check ticks-all">
        <input type="checkbox" ref={all} data-all={props.mark} aria-label={`All ${props.label}`} checked={free().length ? on() === free().length : props.of.length > 0} disabled={props.disabled || !free().length} onChange={(e) => { props.setTicked(e.currentTarget.checked ? [...new Set([...props.ticked, ...free().map((t) => t.id)])] : props.ticked.filter((x) => !free().some((t) => t.id === x))); }} />
        <span class="onshape-name">Select all</span><span class="onshape-when">{free().length ? `${on()} of ${free().length}` : ''}</span>
      </label>
      <For each={props.of}>
        {(t) => (
          <label class="check">
            <input type="checkbox" {...{ [`attr:data-${props.mark}`]: t.id }} checked={!!props.held?.(t) || props.ticked.includes(t.id)} disabled={props.disabled || !!props.held?.(t)} onClick={(e) => tick(e, t)} />
            <span class="onshape-name">{t.name}</span><span class="onshape-when">{props.says(t)}</span>
          </label>
        )}
      </For>
    </div>
  );
}
