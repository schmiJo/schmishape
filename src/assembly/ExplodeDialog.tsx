import { createSignal, Index, Show } from 'solid-js';
import { Icon } from '../ui/icons';
import { chooseStep, chosenStep, explodeAll, exploding, moveStep, partsList, partsWords, play, playing, removeStep, scrub, selectedToMove, setSpread, shiftNow, shiftWords, spreadDone, stopPlaying, typeShift } from './exploding';
import type { ExplodeData } from './model';
import { asm, asmRedo, asmUndo, shownExplode } from './store';
import { NumberField } from './ui';

/** The button that plays an exploded view's steps, and the slider that goes through them by hand. */
export function PlayButton(props: { id: string; testid: string }) {
  const on = () => playing() === props.id;
  return <button class="mini" aria-label={on() ? 'Stop' : 'Play'} data-tip={on() ? 'Stop here' : 'Play the steps'} data-testid={props.testid} onClick={(e) => { e.stopPropagation(); if (on()) stopPlaying(); else play(props.id); }} onDblClick={(e) => e.stopPropagation()}><Icon name={on() ? 'stop' : 'play'} size={13} /></button>;
}
export function PlaySlider(props: { id: string; name: string; testid: string }) {
  return <input type="range" min="0" max="1" step="0.005" value={shownExplode()?.id === props.id ? shownExplode()!.amount : 0} aria-label={`How far ${props.name} is exploded`} data-testid={props.testid} onInput={(e) => scrub(props.id, Number(e.currentTarget.value))} />;
}

/** The steps in their order. A click chooses one, and dragging one puts it elsewhere. */
function Steps(props: { steps: ExplodeData['steps'] }) {
  const [drag, setDrag] = createSignal<{ from: number; to: number } | null>(null);
  let list!: HTMLDivElement;
  const start = (e: PointerEvent, from: number) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const row = e.currentTarget as HTMLElement, y0 = e.clientY;
    row.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!drag() && Math.abs(ev.clientY - y0) < 5) return;
      const middles = [...list.children].map((r) => { const b = r.getBoundingClientRect(); return b.top + b.height / 2; });
      const at = middles.findIndex((y) => ev.clientY < y);
      setDrag({ from, to: at < 0 ? middles.length : at });
    };
    const end = (ev: PointerEvent) => {
      row.removeEventListener('pointermove', move);
      row.removeEventListener('pointerup', end);
      row.removeEventListener('pointercancel', end);
      const d = drag();
      setDrag(null);
      if (ev.type !== 'pointerup') return;
      if (d) moveStep(d.from, d.to > d.from ? d.to - 1 : d.to);
      else chooseStep(from);
    };
    row.addEventListener('pointermove', move);
    row.addEventListener('pointerup', end);
    row.addEventListener('pointercancel', end);
  };
  /** Where the dragged one would go in, as a line above a row or under the last. */
  const into = (at: number) => { const d = drag(); return !!d && d.to === at && d.to !== d.from && d.to !== d.from + 1; };
  return (
    <div class="explode-steps" ref={list} data-testid="explode-steps">
      <Index each={props.steps}>
        {(s, i) => (
          <div
            class="explode-step"
            classList={{ on: chosenStep() === i, dragging: drag()?.from === i, 'drop-above': into(i), 'drop-below': i === props.steps.length - 1 && into(i + 1) }}
            data-step={i}
            tabIndex={0}
            role="button"
            aria-pressed={chosenStep() === i}
            data-tip={partsList(s().instances)}
            onPointerDown={(e) => start(e, i)}
            onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); chooseStep(i); } }}
          >
            <span class="explode-number">{i + 1}</span>
            <span class="feature-name">{partsWords(s().instances)}</span>
            <Show when={chosenStep() === i} fallback={<span class="explode-far">{shiftWords(s().shift)}</span>}>
              <button class="mini" aria-label={`Step ${i + 1} earlier`} data-tip="Earlier" disabled={i === 0} onClick={() => moveStep(i, i - 1)}><span class="explode-up"><Icon name="caret" size={12} /></span></button>
              <button class="mini" aria-label={`Step ${i + 1} later`} data-tip="Later" disabled={i === props.steps.length - 1} onClick={() => moveStep(i, i + 1)}><Icon name="caret" size={12} /></button>
              <button class="mini" aria-label={`Remove step ${i + 1}`} data-tip="Remove" data-keys="Delete" onClick={() => removeStep(i)}><Icon name="minus" size={13} /></button>
            </Show>
          </div>
        )}
      </Index>
    </div>
  );
}

/** Ctrl Z in a field with nothing typed in it takes back the last change to the steps, as it does outside. */
function undoTyped(e: KeyboardEvent) {
  const box = e.target as HTMLInputElement, key = e.key.toLowerCase();
  if (!(e.ctrlKey || e.metaKey) || (key !== 'z' && key !== 'y') || Number(box.value) !== shiftNow()['xyz'.indexOf(box.dataset.testid?.at(-1) ?? 'x')]) return;
  e.preventDefault();
  e.stopPropagation();
  void (key === 'y' || e.shiftKey ? asmRedo() : asmUndo());
}

/** What an exploded view's dialog holds: having it worked out, how far what's selected goes, and the steps. */
export function ExplodeFields() {
  const x = () => exploding()!;
  const some = () => (chosenStep() === null ? selectedToMove() : []);
  const parts = () => asm().instances.filter((i) => !i.hidden).length;
  return (
    <>
      <button class="btn explode-all" classList={{ primary: !x().steps.length }} data-testid="explode-all" data-tip={x().steps.length ? 'Works all the steps out again, in place of these' : undefined} onClick={() => explodeAll()}><Icon name="explode" />{x().steps.length ? 'Explode all parts again' : `Explode all ${parts()} parts`}</button>
      <Show when={some().length}>
        <button class="btn explode-all" data-testid="explode-some" onClick={() => explodeAll(some())}>{some().length === 1 ? 'Only the selected part' : `Only the ${some().length} selected`}</button>
      </Show>
      <Show when={!x().steps.length}>
        <p class="field-hint" data-testid="explode-how">{some().length ? 'Drag an arrow to move the selected parts, or let it be worked out.' : 'Works out where each part goes. Or click a part and drag its arrows.'}</p>
      </Show>
      <Show when={selectedToMove().length}>
        <div class="explode-move" data-testid="explode-move">
          <div class="pick-head"><span class="pick-label" data-tip={partsList(selectedToMove())}>{partsWords(selectedToMove())}</span><span class="explode-far">mm</span></div>
          <div class="explode-shift" ref={(el) => el.addEventListener('keydown', undoTyped, true)}>
            <Index each={['x', 'y', 'z']}>{(k, i) => <NumberField label={k().toUpperCase()} value={shiftNow()[i]} testid={`explode-${k()}`} set={(v) => typeShift(i, v)} />}</Index>
          </div>
        </div>
      </Show>
      <Show when={x().steps.length}>
        <Steps steps={x().steps} />
        <label class="field explode-slide"><span class="field-label">Spacing</span><input type="range" min="0.25" max="3" step="0.05" value={x().spread ?? 1} data-testid="explode-spread" data-tip="How far apart everything goes" onInput={(e) => setSpread(Number(e.currentTarget.value))} onChange={spreadDone} /></label>
        <div class="field explode-slide"><span class="field-label explode-play">Play<PlayButton id={x().id} testid="explode-play" /></span><PlaySlider id={x().id} name={x().name} testid="explode-preview" /></div>
        <p class="field-hint">Only the view moves. The parts stay where their mates put them.</p>
      </Show>
    </>
  );
}
