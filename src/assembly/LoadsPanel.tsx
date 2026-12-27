import { createEffect, createMemo, For, on, onCleanup, Show } from 'solid-js';
import { gramsIn } from '../features/mass';
import { fmtNum } from '../features/words';
import { toast } from '../store/ui';
import { Icon } from '../ui/icons';
import { askLoads, DOWNS, downWords, forgetLoads, goToWorst, LEFT_OUT, loads, loadsAsked, looking, mateOf, motorIn, NONE, refreshLoads, searched, setLoadsOpen, type JointLoad } from './holding';
import type { LoadsData } from './model';
import { goTo } from './motion';
import { asm, instanceName, partOf, reading, selectedInstances, selectedMate, setSelectedMate } from './store';

const three = (v: number) => Math.abs(v).toLocaleString('en', { maximumSignificantDigits: 3 });
export const force = (j: { turns: boolean }, v: number) => `${Math.abs(v) < NONE ? '0' : three(v)} ${j.turns ? 'N·m' : 'N'}`;
/** The same as servos' sheets have it, or as a weight. */
const other = (j: JointLoad, v: number) => (j.turns ? `${three((v * 100) / 9.81)} kg·cm` : `${three(v / 9.81)} kg`);
const far = (turns: boolean, v: number) => (turns ? `${fmtNum(Math.round(v * 10) / 10 || 0)}°` : `${fmtNum(Math.round(v * 100) / 100 || 0)} mm`);

/** What each joint has to hold against gravity, beside the assembly, to choose motors by. */
export function LoadsPanel() {
  const asked = loadsAsked;
  // Where the parts are isn't in it: the worst case doesn't go by that, but for what a loop keeps still.
  const signature = createMemo(() => { const a = asm(); return JSON.stringify([a.instances.map((i) => [i.id, i.tab, i.body, i.fixed]), a.mates.map(({ turned: _, ...m }) => m), a.relations, a.groups, a.patterns, a.replicates, a.positions, a.loads?.down, a.loads?.payload]); });
  const meshes = createMemo(() => asm().instances.map(partOf), undefined, { equals: (a, b) => a.length === b.length && a.every((x, i) => x === b[i]) });
  let made = 0;
  const parts = createMemo(on(meshes, () => ++made));
  createEffect(on([asm, signature, parts, reading], () => { if (!reading()) void refreshLoads(`${parts()} ${signature()}`, JSON.stringify(asm().instances.map((i) => i.pose))); }));
  onCleanup(forgetLoads);
  const ask = (to: Partial<LoadsData>) => askLoads({ ...asked(), ...to });
  const at = () => { const p = asked().payload; return !p ? '' : 'mate' in p.at ? `m:${p.at.mate}` : `i:${p.at.instance}`; };
  const places = createMemo(() => ({ mates: asm().mates.filter((m) => !m.suppressed), parts: asm().instances.filter((i) => partOf(i)) }));
  /** Where a payload goes until it's said: what's selected, or else the last mate there is. */
  const first = (): string => (selectedInstances().length === 1 ? `i:${selectedInstances()[0]}` : places().mates.length ? `m:${places().mates[places().mates.length - 1].id}` : places().parts.length ? `i:${places().parts[places().parts.length - 1].id}` : '');
  const put = (grams: number, on: string) => { if (on) ask({ payload: { grams, at: on.startsWith('m:') ? { mate: on.slice(2) } : { instance: on.slice(2) } } }); };
  const typeGrams = (e: HTMLInputElement) => {
    const v = gramsIn(e.value);
    if (!e.value.trim()) ask({ payload: undefined });
    else if (v === null) toast('A payload is like 500, 500 g or 1.2 kg.', 'error');
    else put(v, at() || first());
    e.value = String(asked().payload?.grams ?? '');
  };
  const typeMotor = (j: JointLoad, e: HTMLInputElement) => {
    const v = motorIn(e.value, j.turns), { [j.key]: was, ...rest } = asked().motors ?? {};
    if (!e.value.trim()) { if (was !== undefined) ask({ motors: rest }); }
    else if (v === null) toast(j.turns ? 'What a motor gives is like 2, 2 N·m or 20 kg·cm.' : 'What a motor gives is like 50 or 50 N.', 'error');
    else if (v !== was) ask({ motors: { ...rest, [j.key]: v } });
    e.value = String(asked().motors?.[j.key] ?? '');
  };
  const limit = (j: JointLoad) => asked().motors?.[j.key];
  const over = (j: JointLoad, v: number) => limit(j) !== undefined && Math.abs(v) > limit(j)! * (1 + 1e-9);
  const tip = (j: JointLoad, v: number, more = '') => [other(j, v), limit(j) !== undefined ? `${fmtNum(Math.round((Math.abs(v) / limit(j)!) * 100))} % of its motor` : '', j.copies ? `The most of ${j.copies + 1}, each with a motor of its own` : '', more].filter(Boolean).join('. ');
  const keys = (e: KeyboardEvent & { currentTarget: HTMLInputElement }) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); };
  return (
    <section class="mass-panel" aria-label="Joint loads" aria-busy={looking()} data-testid="loads-panel" data-card="loads">
      <header class="flat-head">
        <h2>Joint loads</h2>
        <button class="mini" aria-label="Close joint loads" data-tip="Close" onClick={() => setLoadsOpen(false)}><Icon name="close" /></button>
      </header>
      <div class="mass-body sim-body">
        <label class="field">
          <span class="field-label">Gravity</span>
          <select class="select" data-testid="loads-down" value={Array.isArray(asked().down) ? 'own' : (asked().down as string) ?? '-z'} onChange={(e) => ask({ down: e.currentTarget.value as '-z' })}>
            <For each={DOWNS}>{(d) => <option value={d} selected={(asked().down ?? '-z') === d}>{downWords(d)}</option>}</For>
            <Show when={Array.isArray(asked().down)}><option value="own" selected>{downWords(asked().down)}</option></Show>
          </select>
        </label>
        <div class="field" role="group" aria-label="Payload">
          <span class="field-label" data-tip="A weight at a mate or in the middle of a part">Payload</span>
          <span class="field-control loads-payload">
            <span class="field-input"><input data-testid="loads-grams" aria-label="Payload" placeholder="None" value={asked().payload?.grams ?? ''} onKeyDown={keys} onChange={(e) => typeGrams(e.currentTarget)} /><span class="unit">g</span></span>
            <select class="select" data-testid="loads-at" aria-label="Where the payload is" disabled={!asked().payload} value={at()} onChange={(e) => put(asked().payload!.grams, e.currentTarget.value)}>
              <Show when={!asked().payload}><option value="" selected>nowhere</option></Show>
              <optgroup label="Mates"><For each={places().mates}>{(m) => <option value={`m:${m.id}`} selected={at() === `m:${m.id}`}>{m.name}</option>}</For></optgroup>
              <optgroup label="Parts"><For each={places().parts}>{(i) => <option value={`i:${i.id}`} selected={at() === `i:${i.id}`}>{instanceName(i)}</option>}</For></optgroup>
            </select>
          </span>
        </div>
        <Show when={loads()?.joints.length} fallback={<p class="flat-empty">{loads() ? 'Nothing turns or slides here. Add a revolute, slider or cylindrical mate.' : 'Working them out…'}</p>}>
          <div class="sim-joints" data-testid="loads-joints">
            <For each={loads()!.joints}>
              {(j) => (
                <div class="load-joint" classList={{ on: selectedMate() === mateOf(j.key) }} data-joint={j.name}>
                  <button class="load-name" data-tip="Select it" onClick={() => setSelectedMate(mateOf(j.key))}>{j.name}</button>
                  <Show when={j.now !== null}><span class="field-input load-motor" data-tip={j.turns ? 'The most its motor gives, like 2 or 20 kg·cm' : 'The most its motor gives'}><input aria-label={`The most the motor of ${j.name} gives`} data-testid="load-motor" placeholder="Motor" value={limit(j) ?? ''} onKeyDown={keys} onChange={(e) => typeMotor(j, e.currentTarget)} /><span class="unit">{j.turns ? 'N·m' : 'N'}</span></span></Show>
                  <Show when={j.now !== null} fallback={<p class="load-why">{j.why}</p>}>
                    <span class="load-what">Now</span><span class="load-is" classList={{ over: over(j, j.now!) }} data-load="now" data-tip={tip(j, j.now!)}>{force(j, j.now!)}</span>
                    <For each={j.places}>
                      {(p) => (
                        <button class="load-go" data-tip={`Go to ${p.name}`} onClick={() => void goTo(p.id)}><span class="load-what">{p.name}</span><span class="load-is" classList={{ over: over(j, p.load) }} data-load={p.name}>{force(j, p.load)}</span></button>
                      )}
                    </For>
                    <Show when={j.worst} fallback={<><span class="load-what">Worst</span><span class="load-is">{looking() ? '…' : '–'}</span></>}>
                      {(w) => (
                        <button class="load-go" data-testid="load-worst" disabled={!w().go.size} data-tip={tip(j, w().load, w().sure ? (w().go.size ? 'Go there' : 'The same everywhere') : `The most of ${fmtNum(w().tried)} places tried. Go there`)} onClick={() => void goToWorst(w())}>
                          <span class="load-what">Worst</span>
                          <span class="load-is" classList={{ over: over(j, w().load) }} data-load="worst">{w().sure ? '' : '~ '}{force(j, w().load)}</span>
                          <Show when={w().joints.length}><span class="load-at">{w().joints.map((x) => `${x.name} ${far(x.turns, x.value)}`).join(', ')}</span></Show>
                        </button>
                      )}
                    </Show>
                    <Show when={j.with.length}><p class="load-why">One motor holds it and {j.with.join(', ')}. This is what it takes here.</p></Show>
                  </Show>
                </div>
              )}
            </For>
          </div>
          <Show when={!loads()!.sure}><p class="report-note" data-testid="loads-searched">{searched}</p></Show>
          <For each={loads()!.notes}>{(n) => <p class="report-note" data-testid="loads-note">{n}</p>}</For>
          <p class="report-note" data-testid="loads-left-out">{LEFT_OUT}</p>
        </Show>
      </div>
    </section>
  );
}
