import { createEffect, Index, Show } from 'solid-js';
import { fmtNum } from '../features/words';
import { session } from '../sketch/controller';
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
          <label class="size-field" classList={{ waiting: waiting() }} style={{ left: `${spot()[0]}px`, top: `${spot()[1]}px` }} data-size={x().label.toLowerCase()} data-tip={`${x().label}: type a number, then Enter`} onPointerDown={(e) => e.stopPropagation()}>
            <input
              ref={inputs[i]}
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
