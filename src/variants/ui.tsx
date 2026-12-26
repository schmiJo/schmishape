import './variants.css';
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { asm } from '../assembly/store';
import { checks } from '../checks/store';
import { Mark } from '../checks/ui';
import { cornersOf, meshOf, type Scene, type Seen } from '../preview/scene';
import { applying, hiddenHere, isTried, pointFor, previewOpen, rows, searching, tryAll } from '../preview/store';
import { num } from '../preview/words';
import { mesh } from '../store/doc';
import { tabs } from '../store/tabs';
import { shared } from '../store/variables';
import { Icon } from '../ui/icons';
import { dark } from '../ui/theme';
import { view } from '../viewport/instance';
import type { Judged } from './find';
import { atEnds, canGoOn, change, checksOf, choice, choices, closeFinding, failed, far, findVariants, finding, foldedUp, forget, found, inTheWay, keepUp, make, said, seconds, setFoldedUp, setMake, setPicked, setSeconds, stopSearch } from './store';

const SIZE: [number, number] = [264, 176];
const TIMES = [[20, '20 s'], [60, '1 min'], [180, '3 min'], [600, '10 min']] as const;

/** How a search is going: time, tries and the best so far. */
function Going() {
  const [now, setNow] = createSignal(performance.now()), clock = setInterval(() => setNow(performance.now()), 250);
  onCleanup(() => clearInterval(clock));
  const f = () => far()!, spent = () => Math.max(0, now() - f().since);
  return (
    <div class="variants-going" role="status" data-testid="variants-going">
      <span class="spinner" />
      <span class="variants-told">
        <Show when={f().ready} fallback="Working out how it is now.">
          Tried {f().tried}, {f().holding || 'none'} {f().holding === 1 ? 'holds' : 'hold'}{f().best === null ? '.' : `. Best so far ${said(f().best, choice()?.unit ?? '')}.`}
        </Show>
        <span class="preview-soft"> {Math.round(spent() / 1000)} s of {Math.round(f().ms / 1000)} s at most.</span>
      </span>
      <button class="btn stop" data-testid="variants-stop" onClick={stopSearch}>Stop</button>
      <div class="variants-bar" style={{ width: `${Math.min(100, (spent() / f().ms) * 100)}%` }} />
    </div>
  );
}

/** The pictures, all from the same side and to the same scale, by each one's values, and of the model as it is under ''. */
function usePictures() {
  const [pictures, setPictures] = createSignal<Record<string, string>>({});
  const scenes = createMemo(() => (found()?.picks ?? []).map((p) => ({ key: JSON.stringify(p.values), scene: pointFor(p.values as Record<string, number>)?.scene ?? null })), undefined, { equals: (a, b) => a.length === b.length && a.every((x, i) => x.key === b[i].key && x.scene === b[i].scene) });
  // Again in the other colors when it goes from light to dark, all of them, or none of the old ones stays.
  createEffect(on([scenes, dark], ([list], was) => {
    if (was && was[1] !== dark()) setPictures({});
    const r = view.renderer, ready = list.filter((x): x is { key: string; scene: Scene } => !!x.scene);
    if (!list.length) return void setPictures({});
    if (!r || !ready.length) return;
    const hidden = hiddenHere(), of = (s: Scene, which: 'was' | 'now') => s.items.filter((i) => !hidden(i)).map((i) => i[which]).filter((x): x is Seen => !!x);
    const all = [{ key: '', parts: of(ready[0].scene, 'was') }, ...ready.map((x) => ({ key: x.key, parts: of(x.scene, 'now') }))];
    const points = new Float32Array(all.flatMap((x) => x.parts.flatMap((p) => cornersOf(p).flat())));
    if (points.length) setPictures({ ...pictures(), ...Object.fromEntries(all.filter((x) => x.parts.length).map((x) => [x.key, `data:image/png;base64,${r.picture({ model: meshOf(x.parts), points, rot: r.camera.viewRot('iso'), size: SIZE })}`])) });
  }));
  return pictures;
}

function Card(props: { of: Judged; n: number; picture?: string; now?: boolean }) {
  const f = () => found()!, v = () => props.of.values as Record<string, number>;
  const held = () => checksOf(props.of), point = () => (props.now ? undefined : pointFor(v()));
  // Drawings and what else the preview looks at aren't looked at while searching.
  const besides = () => point()?.breaks.filter((b) => b.kind !== 'check').length ?? 0;
  const value = (name: string) => v()[name] ?? rows().find((r) => r.name === name)?.now ?? NaN;
  const by = () => change(props.of.goal, f().now.goal);
  return (
    <button
      class="variant" classList={{ on: isTried(props.now ? {} : v()) }} aria-pressed={isTried(props.now ? {} : v())} disabled={searching() || applying()} data-variant={props.n}
      aria-label={props.now ? 'As it is now' : `Variant ${props.n}`} onClick={() => tryAll(props.now ? {} : v())}
    >
      <span class="variant-picture"><Show when={props.picture} fallback={<Show when={!props.now && !point()}><span class="spinner" /></Show>}>{(src) => <img src={src()} alt="" draggable={false} />}</Show></span>
      <span class="variant-goal"><b>{said(props.of.goal, f().choice.unit)}</b><span>{props.now ? 'now' : by()}</span></span>
      <span class="variant-values"><For each={f().free}>{(x) => <><span>{x.name}</span><b classList={{ same: !props.now && Math.abs(value(x.name) - (rows().find((r) => r.name === x.name)?.now ?? NaN)) < 1e-9 }}>{num(value(x.name))}</b></>}</For></span>
      <span class={`variant-checks ${held().state ?? ''}`} data-tip={held().tip || undefined}><Show when={held().state}>{(s) => <Mark state={s()} />}</Show>{held().words}</span>
      <Show when={besides()}><span class="variant-breaks" data-tip={point()!.breaks.filter((b) => b.kind !== 'check').map((b) => `${b.name}: ${b.why}`).join('\n')}>{besides()} {besides() === 1 ? 'thing breaks' : 'things break'}</span></Show>
    </button>
  );
}

function Results() {
  const f = () => found()!, pictures = usePictures();
  const ends = () => atEnds(f(), f().free), light = () => f().make === 'least';
  const later = () => f().now.checks.filter((c) => c.state === 'later');
  const said = () => {
    const n = f().picks.length, sure = f().picks.filter((p) => !p.doubts).length, tried = `Tried ${f().tried} in ${Math.round(f().spent / 1000)} s, ${f().holding || 'none'} ${f().holding === 1 ? 'holds' : 'hold'}${f().unsure ? `, ${f().unsure} not known` : ''}.`;
    if (!n) return f().holding || f().unsure ? `${tried} None is better than now.` : tried;
    return `${tried}${!sure ? ' None is known to hold.' : f().now.off || f().now.wrong ? ' What there is now doesn’t hold, so a variant’s number can be worse.' : n < 3 ? ` Only ${n === 1 ? 'one is' : `${n} are`} better than now and clearly different.` : ''}`;
  };
  return (
    <>
      <Show when={f().picks.length}>
        <div class="variants-list" data-testid="variants-list">
          <Card of={f().now} n={0} now picture={pictures()['']} />
          <For each={f().picks}>{(p, i) => <Card of={p} n={i() + 1} picture={pictures()[JSON.stringify(p.values)]} />}</For>
        </div>
      </Show>
      <div class="variants-says" data-testid="variants-says">
        <span>{said()}</span>
        <Show when={!f().picks.length && !f().holding && !f().unsure}><For each={inTheWay(f())}>{(x) => <p class="preview-broken">{x}</p>}</For></Show>
        <Show when={f().picks.length}>
          <span class="preview-soft">
            {ends().length ? ` In the first, ${ends().join(' and ')}.` : ''}
            {light() ? ' Strength isn’t worked out: only the checks and the ranges keep it from getting thinner.' : ''}
          </span>
        </Show>
        <Show when={later().length}><span class="preview-open">{later().map((c) => c.name).join(', ')} {later().length === 1 ? 'is' : 'are'} over a travel, which can’t be looked at beforehand.</span></Show>
      </div>
    </>
  );
}

/** Under the sliders: what to make better, and what was found. */
export function VariantsPart() {
  createEffect(on([mesh, shared, asm, tabs, rows, searching], () => keepUp(), { defer: true }));
  createEffect(on(previewOpen, (open) => { if (!open) closeFinding(); }, { defer: true }));
  onCleanup(forget);
  const groups = createMemo(() => { const out = new Map<string, ReturnType<typeof choices>>(); for (const c of finding() ? choices() : []) out.set(c.group, [...(out.get(c.group) ?? []), c]); return [...out]; });
  // A check over a travel, or of a tab nothing here reaches, is told of with what was found.
  const holds = () => checks().length;
  return (
    <Show when={finding()}>
      <div class="variants" data-testid="variants">
        <div class="variants-ask">
          <select class="select" aria-label="Least or most" value={make()} disabled={searching()} onChange={(e) => setMake(e.currentTarget.value as 'least')}><option value="least">Least</option><option value="most">Most</option></select>
          <select class="select variants-what" aria-label="What to make better" disabled={searching()} onChange={(e) => setPicked(e.currentTarget.value)}>
            <For each={groups()}>{([group, list]) => <optgroup label={group}><For each={list}>{(c) => <option value={c.key} selected={c.key === choice()?.key}>{c.label}</option>}</For></optgroup>}</For>
          </select>
          <span class="variants-held" data-tip={holds() ? checks().map((c) => c.check.name).join('\n') : 'Say what has to hold with Checks, in the panel on the left'}>
            {!rows().length ? 'Add a variable that may change' : holds() ? `with ${holds()} ${holds() === 1 ? 'check' : 'checks'} holding` : 'with no checks, so only the ranges limit it'}
          </span>
          <select class="select variants-time" aria-label="How long to search" data-tip="How long to search at most" disabled={searching()} onChange={(e) => setSeconds(Number(e.currentTarget.value))}><For each={TIMES}>{([s, word]) => <option value={s} selected={s === seconds()}>{word}</option>}</For></select>
          <Show when={found()?.picks.length}><button class="preview-fold" aria-expanded={!foldedUp()} data-testid="variants-ranges" data-tip="The sliders and their ranges" onClick={() => setFoldedUp(!foldedUp())}>Ranges<Icon name="caret" size={11} /></button></Show>
          <button class="btn" data-testid="variants-find" disabled={searching() || applying() || !rows().length || !choice()} data-tip="Tries values between the ends of each slider, on a copy" onClick={() => void findVariants()}>{canGoOn() ? 'Go on' : 'Find variants'}</button>
        </div>
        <Show when={searching() && far()}><Going /></Show>
        <Show when={failed()}><p class="preview-says preview-error" role="alert" data-testid="variants-failed">{failed()}</p></Show>
        <Show when={found()}><Results /></Show>
      </div>
    </Show>
  );
}
