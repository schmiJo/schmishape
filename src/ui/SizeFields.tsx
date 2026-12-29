import { createEffect, For, Index, Show } from 'solid-js';
import { fmtNum } from '../features/words';
import { session } from '../sketch/controller';
import { view } from '../viewport/instance';
import type { Sizing } from '../sketch/session';

/** The boxes beside what was just drawn, for its sizes: a number goes to the first, Tab to the next, and Enter sets them. */
export function SizeFields() {
  const sizing = () => session()?.sizing[0]() ?? null;
  return <Show when={sizing()}>{(s) => <Boxes s={s()} />}</Show>;
}

function Boxes(props: { s: Sizing }) {
  const inputs: HTMLInputElement[] = [];
  createEffect(() => {
    const at = props.s.begun;
    if (at === null) return;
    const el = inputs[at];
    if (!el) return;
    if (el.value !== props.s.items[at].text) el.value = props.s.items[at].text;
    if (document.activeElement === el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
  const waiting = () => props.s.begun === null && session()?.draft?.kind === 'line';
  return (
    <Index each={props.s.items}>
      {(x, i) => {
        const spot = () => session()?.sizeSpots[0]()[i] ?? [0, 0];
        return (
          <label class="size-field" classList={{ waiting: waiting() }} style={{ left: `${spot()[0]}px`, top: `${spot()[1]}px` }} data-size={x().label.toLowerCase()} data-tip={`${x().label}: type a number or a variable’s name, then Enter`} onPointerDown={(e) => e.stopPropagation()}>
            <input
              ref={inputs[i]}
              data-names=""
              placeholder={fmtNum(x().now)}
              aria-label={x().label}
              spellcheck={false}
              onFocus={() => session()?.focusSize(i)}
              onInput={(e) => session()?.typeSize(i, e.currentTarget.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') { e.preventDefault(); void session()?.setSizes(); }
                if (e.key === 'Escape') session()?.sizing[1](null);
                if (e.key === 'Tab') {
                  e.preventDefault();
                  const n = props.s.items.length;
                  session()?.focusSize((i + (e.shiftKey ? n - 1 : 1)) % n);
                }
              }}
            />
          </label>
        );
      }}
    </Index>
  );
}

/** Sizes that can't all be: which they are, and a way out from here. They're red in the sketch meanwhile. */
export function SizeClash() {
  const clash = () => session()?.clash[0]() ?? null;
  const point = (id: number | null) => { const s = session(); if (s) { s.hover = id === null ? null : `c${id}`; view.renderer?.invalidate(); } };
  return (
    <Show when={clash()}>
      {(c) => (
        <div class="size-clash" role="alertdialog" aria-label="Sizes that don’t fit" data-testid="size-clash" onPointerDown={(e) => e.stopPropagation()}>
          <p>{c().extra ? 'This size already follows from the others. Make one of them driven, so that it only shows, or delete one.' : !c().rows.some((r) => r.typed) ? 'That doesn’t fit the sizes there are. Let one only follow the rest, or delete one.' : c().rows.length > 1 ? 'These sizes don’t fit together. Let one only follow the rest, or delete one.' : 'This size doesn’t fit the constraints there are. Let it only follow them, or delete it.'}</p>
          <For each={c().rows}>
            {(r) => (
              <div class="clash-row" data-clash={r.id} onPointerEnter={() => point(r.id)} onPointerLeave={() => point(null)}>
                <span class="clash-size">{r.name} <b>{r.text}</b>{r.typed ? ', just typed' : ''}</span>
                <button class="btn" onClick={() => session()?.settleClash(r.id, 'drive')}>Make driven</button>
                <button class="btn" onClick={() => session()?.settleClash(r.id, 'delete')}>Delete</button>
              </div>
            )}
          </For>
          <button class="link" onClick={() => session()?.clash[1](null)}>Leave it as it was</button>
        </div>
      )}
    </Show>
  );
}
