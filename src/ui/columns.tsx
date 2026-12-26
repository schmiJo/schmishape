import { createSignal, Show } from 'solid-js';

/** How the lists of variables share their width out: the name's part of it, and that of what an expression comes to. The rest is the expression's. */
interface Shares { name: number; worth: number }
const KEY = 'schmishape.variable-columns', USUAL: Shares = { name: 0.34, worth: 0.2 };
/** Room there always is for the expression, as a part of the whole. */
const LEAST = 0.15;
const fits = (s: Shares): Shares => {
  const name = Math.min(0.7, Math.max(0.12, s.name));
  return { name, worth: Math.min(1 - LEAST - name, 0.5, Math.max(0.1, s.worth)) };
};
function load(): Shares {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return Number.isFinite(s?.name) && Number.isFinite(s?.worth) ? fits(s) : USUAL;
  } catch { return USUAL; }
}
const [shares, setShares] = createSignal(load());
window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) setShares(load()); });
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(shares())); } catch { /* It only costs remembering this for next time. */ } };

export const columnStyle = () => ({ '--name': shares().name, '--worth': shares().worth });
/** What a row has beside its columns, as the styles say: its padding, and for the last one also the button after it. */
const PADDING = 18;

/** The lines between the columns, to drag. A double-click puts one back where it was at first. */
export function ColumnGrips(props: { worth: boolean }) {
  const grip = (which: keyof Shares, label: string) => {
    /** The name's column grows to the right, the one at the right edge to the left. */
    const way = which === 'name' ? 1 : -1;
    const to = (v: number) => {
      const s = shares();
      // One stops at the other, and doesn't push it.
      setShares(fits({ ...s, [which]: Math.min(v, 1 - LEAST - (which === 'name' ? s.worth : s.name)) }));
    };
    const start = (e: PointerEvent & { currentTarget: HTMLElement }) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const el = e.currentTarget, x0 = e.clientX, was = shares(), width = el.parentElement!.clientWidth - PADDING;
      el.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => to(was[which] + (way * (ev.clientX - x0)) / width);
      const end = () => { el.removeEventListener('pointermove', move); el.removeEventListener('lostpointercapture', end); keep(); };
      el.addEventListener('pointermove', move);
      el.addEventListener('lostpointercapture', end);
    };
    return (
      <div
        class={`variable-grip ${which}`} role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={Math.round(shares()[which] * 100)} tabIndex={0} data-column={which}
        onPointerDown={start}
        onDblClick={() => { to(USUAL[which]); keep(); }}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowRight' ? 0.02 : e.key === 'ArrowLeft' ? -0.02 : 0;
          if (!by) return;
          e.preventDefault();
          e.stopPropagation();
          to(shares()[which] + way * by);
          keep();
        }}
      />
    );
  };
  return <>{grip('name', 'Width of the names')}<Show when={props.worth}>{grip('worth', 'Width of what they come to')}</Show></>;
}
