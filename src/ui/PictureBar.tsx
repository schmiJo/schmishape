import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { fmtNum } from '../features/words';
import { session } from '../sketch/controller';
import type { SketchSession } from '../sketch/session';
import { namedValues, numberOr } from '../store/doc';
import { toast } from '../store/ui';
import { unitProblem, type UnitKind } from '../store/units';
import { evaluate } from '../store/variables';
import { Icon } from './icons';

/** What was typed as a number. Expressions and variables count, though only what they come to now is kept. */
async function numberFrom(typed: string, takes: UnitKind): Promise<number> {
  const wrong = unitProblem(typed, takes);
  if (wrong) throw new Error(wrong);
  // As it's written in the field itself, 1,250.5.
  const v = numberOr(typed.replace(/(\d),(?=\d{3}(\D|$))/g, '$1'));
  if (typeof v === 'number') return v;
  if (!v) throw new Error('Type a number.');
  const name = 'picture_value', known = Object.entries(namedValues()).map(([n, value]) => ({ name: n, value }));
  return (await evaluate([...known, { name, value: v }])).get(name) ?? NaN;
}

function Field(props: { label: string; unit: string; takes: UnitKind; value: number; set: (v: number) => boolean | void; testid: string; focus?: boolean }) {
  let input!: HTMLInputElement, given = false;
  const back = () => { input.value = fmtNum(props.value); };
  const take = async () => {
    if (given || !input.isConnected || input.value === fmtNum(props.value)) return;
    given = true;
    try {
      const v = await numberFrom(input.value, props.takes);
      if (!Number.isFinite(v) || props.set(v) === false) throw new Error('It has to be more than nothing.');
    } catch (e) {
      toast((e as Error).message, 'error');
      if (input.isConnected) back();
    } finally {
      given = false;
    }
  };
  createEffect(on(() => props.value, back));
  createEffect(() => { if (props.focus) queueMicrotask(() => { input.focus({ preventScroll: true }); input.select(); }); });
  return (
    <label class="pattern-field" style={{ width: '136px' }}>
      <span class="pattern-label">{props.label}</span>
      <input
        ref={input}
        aria-label={props.label}
        data-testid={props.testid}
        onKeyDown={(e) => {
          e.stopPropagation();
          // As it stands, it's right as well.
          if (e.key === 'Enter') { if (input.value === fmtNum(props.value)) props.set(props.value); else void take(); }
          if (e.key === 'Escape') { back(); input.blur(); session()?.pictures.stop(); }
        }}
        onChange={() => void take()}
      />
      <span class="unit">{props.unit}</span>
    </label>
  );
}

function Bar(props: { s: SketchSession }) {
  const t = () => props.s.pictures, p = () => t().current();
  const [clicked, setClicked] = createSignal(0);
  createEffect(on(() => t().scaling[0]()?.length, (n) => setClicked(n ?? 0)));
  return (
    <div class="section-bar pattern-bar" role="toolbar" aria-label="Picture" data-testid="picture-bar" onPointerDown={(e) => e.stopPropagation()}>
      <span class="section-title">Picture</span>
      <Show when={t().list().length > 1}>
        <For each={t().list().map((x) => x.id)}>
          {(id) => { const x = () => t().list().find((o) => o.id === id); return <button class="link picture-name" classList={{ on: t().chosen[0]() === id }} title={x()?.name} data-picture={id} onClick={() => { t().stop(); t().chosen[1](id); props.s.redraw(); }}>{x()?.name}</button>; }}
        </For>
      </Show>
      <Show when={p()} fallback={<span class="pattern-picked">{t().reading[0]() ? 'Reading the picture…' : t().list().length ? 'Click a picture' : 'Drop, paste or add a picture'}</span>}>
        {(at) => (
          <Show
            when={t().scaling[0]()}
            fallback={
              <>
                <button class="btn" data-tip="Click two points, then type how far apart they really are" data-testid="picture-scale" onClick={() => t().startScale()}>Set scale</button>
                <Field label="Width" unit="mm" takes="length" value={at().w * at().scale} set={(v) => (v > 0 ? t().set({ scale: v / at().w }) : false)} testid="picture-width" />
                <Field label="Angle" unit="°" takes="angle" value={at().angle} set={(v) => t().set({ angle: v })} testid="picture-angle" />
                <input
                  class="section-slider" type="range" min="0.05" max="1" step="0.05" value={at().opacity} aria-label="How solid it is" data-tip="How solid it is" data-testid="picture-opacity"
                  onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }}
                  onInput={(e) => t().slide({ opacity: Number(e.currentTarget.value) })} onChange={() => t().slid()}
                />
                <button class="mini" aria-label={at().hidden ? 'Show the picture' : 'Hide the picture'} data-tip={at().hidden ? 'Show the picture' : 'Hide the picture'} data-testid="picture-eye" onClick={() => t().set({ hidden: at().hidden ? undefined : true })}><Icon name={at().hidden ? 'eye-off' : 'eye'} /></button>
                <button class="mini" aria-label="Remove the picture" data-tip="Remove the picture (Delete)" data-testid="picture-remove" onClick={() => t().remove()}><Icon name="trash" /></button>
              </>
            }
          >
            <Show when={clicked() === 2 && t().span()} fallback={<span class="pattern-picked" data-testid="picture-clicks">{clicked() ? 'Click the second point' : 'Click the first of two points'}</span>}>
              {(now) => <Field label="Distance" unit="mm" takes="length" value={now()} set={(v) => t().scaleTo(v)} testid="picture-distance" focus />}
            </Show>
            <button class="btn" onPointerDown={(e) => e.preventDefault()} onClick={() => t().stop()}>Cancel</button>
          </Show>
        )}
      </Show>
      <button class="mini" aria-label="Add a picture" data-tip="Add a picture" disabled={t().reading[0]()} data-testid="picture-add" onClick={() => void t().choose()}><Icon name="plus" /></button>
      <button class="mini" aria-label="Close" data-tip="Close (Esc)" data-testid="picture-close" onClick={() => props.s.setTool('select')}><Icon name="close" /></button>
    </div>
  );
}

/** The pictures behind a sketch, across the top of the view while the Picture tool is out. */
export function PictureBar() {
  return <Show when={session()?.tool[0]() === 'picture' && session()} keyed>{(s) => <Bar s={s as SketchSession} />}</Show>;
}
