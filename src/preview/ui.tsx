import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { checks } from '../checks/store';
import { numberOr } from '../store/doc';
import { activeTab } from '../store/tabs';
import { Icon } from '../ui/icons';
import { covered } from '../ui/layout';
import { frame, view } from '../viewport/instance';
import { AddVariable } from './add';
import { place, type P2, type Placed, type Rect } from './place';
import { cornersOf, drawnOf, meshOf, type Seen } from './scene';
import { stretches } from './range';
import { addRow, applyFailed, applying, applyTried, changed, checkRange, closePreview, followDocument, hiddenHere, hold, numberFor, previewOpen, rangeOf, removeRow, rows, searching, setReach, shown, slideTo, stale, stopRange, timeLeft, touched, tried, typeValue, unfinished, usualTime, wanted, working, type Mark, type Range, type Row } from './store';
import { closeFinding, finding, setFinding, slidersHidden } from '../variants/store';
import { VariantsPart } from '../variants/ui';
import { breaksWords, goneOf, goneWords, lookedAt, notesOf, num, openChecks, staysOf, titleOf, unseenOf, type Note } from './words';

/** Whether the labels that only tell of changes show. Broken ones always do. */
const [labelsOn, setLabelsOn] = createSignal(true);
/** The list folded out in the panel. */
const [listed, setListed] = createSignal<'changes' | 'stays' | 'not' | null>(null);
/** Labels there's no room for in the view. */
const [leftOver, setLeftOver] = createSignal<Note[]>([]);
const notes = createMemo(() => { const p = shown(), t = activeTab(); return p?.result && t ? notesOf(p.result, p.scene, t) : []; });
const MOST = 8, WIDTH = 190;

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const ofWhole = (r: Row) => (v: number) => (r.step >= 1 ? String(Math.round(v)) : num(v));
const lasting = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${Math.max(1, s)} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`; };

/** Between which values it works, by those really tried, in the few words there's room for beside the slider. */
function verdict(r: Row, { points, span, left }: Range): { bad: boolean; text: string } {
  const n = points.length, say = ofWhole(r);
  if (n < 2) return { bad: false, text: '' };
  if (!span) return { bad: true, text: left ? `Breaks at all ${n} so far` : `Breaks at all ${n} tried` };
  const { low, high, below, above, sure } = span, to = (a: Mark, b: Mark) => (a === b ? `at ${say(a.at)}` : `${say(a.at)} to ${say(b.at)}`);
  if (!sure) return { bad: false, text: `Unsure ${to(low, high)}` };
  // With something gone from the shape it builds, and whether it works is for whoever looks at it to say.
  return { bad: false, text: `${points.some((p) => p.altered.length && p.at >= sure.low.at && p.at <= sure.high.at) ? 'Builds' : 'Works'} ${to(sure.low, sure.high)}${left && !(below && above) ? ' so far' : ''}` };
}
const first = (s: string) => s.split(/(?<=\.) /)[0];
/** What's at one end of the range: what breaks there and at which value that was, or that nothing did as far as the slider goes. */
function endOf(r: Row, { span, left }: Range, side: 'low' | 'high'): { text: string; why: string; bad: boolean } | null {
  if (!span) return null;
  const say = ofWhole(r), at = span[side], past = side === 'low' ? span.below : span.above, word = side === 'low' ? 'Below' : 'Above', end = side === 'low' ? r.lo : r.hi;
  if (past) return { text: `${word} ${say(at.at)}, ${breaksWords(past.broken)} (tried ${say(past.at)}).`, why: past.broken.map((b) => `${b.name}: ${b.why}`).join('\n'), bad: true };
  return Math.abs(at.at - end) < r.step / 2 ? { text: `Everything builds ${side === 'low' ? 'down' : 'up'} to ${say(at.at)}, the slider’s end.`, why: '', bad: false } : left ? { text: `${word} ${say(at.at)} isn’t known yet.`, why: '', bad: false } : null;
}
/** What breaks at each end of a range, under its slider, and how much of it is known. */
function Ends(props: { row: Row; range: Range }) {
  const r = () => props.row, g = () => props.range, say = (v: number) => ofWhole(r())(v), span = () => g().span;
  const ends = () => (['low', 'high'] as const).flatMap((side) => endOf(r(), g(), side) ?? []);
  /** The first of the values at one side of what works that can't be told, with why. */
  const doubt = () => { const s = span(); return s ? g().points.find((p) => p.open && p.at >= s.low.at && p.at <= s.high.at) : undefined; };
  /** Outward from now, the first value on each side at which something is gone from the shape, and the last before it with all of it there. */
  const gone = () => { const s = span(); return !s ? [] : [-1, 1].flatMap((way) => {
    const out = g().points.filter((p) => !p.bad && (p.at - r().now) * way > 0 && p.at >= s.low.at && p.at <= s.high.at).sort((a, b) => (a.at - b.at) * way), i = out.findIndex((p) => p.altered.length);
    return i < 0 ? [] : [`${way < 0 ? 'Below' : 'Above'} ${say(i ? out[i - 1].at : r().now)}, ${goneWords(out[i].altered)} (tried ${say(out[i].at)}).`];
  }); };
  const all = () => g().points.filter((p) => p.bad), again = () => span()?.again.filter((p) => !p.open) ?? [];
  return (
    <div class="preview-ends" data-testid="preview-ends">
      <For each={ends()}>{(e) => <span classList={{ bad: e.bad }} data-tip={e.why || undefined}>{e.text}</span>}</For>
      <For each={gone()}>{(x) => <span class="open" data-testid="preview-gone">{x}</span>}</For>
      <Show when={!span() && all().length}><span class="bad" data-tip={all().map((p) => `${say(p.at)}: ${p.broken.map((b) => `${b.name}: ${first(b.why)}`).join(' ')}`).join('\n')}>{sentence(breaksWords(all()[0].broken))} at {say(all()[0].at)}.</span></Show>
      <Show when={again().length}><span>Past that it works again at {again().map((p) => say(p.at)).slice(0, 3).join(', ')}.</span></Show>
      <Show when={doubt()}>{(p) => <span class="open" data-tip={p().unsure.join('\n')}>Not everything can be told at {say(p().at)}.</span>}</Show>
      <Show when={g().already.length}><span data-tip={g().already.map((b) => `${b.name}: ${b.why}`).join('\n')}>{g().already.length === 1 ? g().already[0].name : `${g().already.length} things`} {g().already.length === 1 ? 'is' : 'are'} broken whatever it is, and not counted.</span></Show>
      <Show when={g().points.length > 1}><span>Only the {g().points.length} marked values were worked out, and nothing is proven between them.</span></Show>
      <Show when={g().unseen.length}><span data-tip={g().unseen.map((x) => sentence(x)).join('\n')}>Not everything is looked at{g().unseen.some((x) => /in the same place/.test(x)) ? ', such as parts that run into each other' : ''}.</span></Show>
    </div>
  );
}

function Track(props: { row: Row }) {
  const r = () => props.row, range = createMemo(() => rangeOf(r()));
  const pc = (v: number) => `${Math.max(0, Math.min(100, ((v - r().lo) / (r().hi - r().lo)) * 100))}%`;
  const inside = () => range().points.filter((p) => p.at >= r().lo - 1e-9 && p.at <= r().hi + 1e-9);
  const at = () => numberFor(r()) ?? r().now;
  const moved = () => tried()[r().name] !== r().value;
  const told = createMemo(() => verdict(r(), range()));
  const going = () => range().left > 0 && !range().waits;
  const tip = () => {
    const { waits, left, points } = range(), t = timeLeft(left);
    return waits ? `${waits === 'slow' ? 'One value takes long, so it’s only done when you ask' : waits === 'time' ? 'It stopped, as it had its time' : 'You stopped it'}. ${t.least ? 'At least' : 'About'} ${lasting(t.ms)} for ${left} more ${left === 1 ? 'value' : 'values'}, while you go on working` : points.length > 1 ? 'With the other variables as they stand' : undefined;
  };
  const end = (which: 'lo' | 'hi') => (
    <input
      class="preview-end" classList={{ hi: which === 'hi' }} value={num(r()[which])} aria-label={`${which === 'lo' ? 'Least' : 'Most'} for the ${r().name} slider`} spellcheck={false} disabled={searching()}
      onChange={(e) => { setReach(r().name, which, Number(e.currentTarget.value)); e.currentTarget.value = num(r()[which]); }}
      onKeyDown={(e) => fieldKey(e, num(r()[which]))}
    />
  );
  return (
    <>
    <div class="preview-row" data-preview={r().name}>
      <span class="variable-name" data-tip={typeof r().value === 'string' ? `${r().name} = ${r().value}` : undefined}>{r().name}</span>
      {end('lo')}
      <div class="preview-rail">
        <div class="preview-line" />
        <For each={stretches(inside())}>{(s) => <div class={s.state === 'works' ? 'preview-works' : 'preview-bad'} style={{ left: pc(s.from), right: `calc(100% - ${pc(s.to)})` }} />}</For>
        <For each={inside()}>{(p) => <i classList={{ bad: p.bad, open: p.open || p.altered.length > 0 }} style={{ left: pc(p.at) }} data-at={p.at} />}</For>
        <div class="preview-now" style={{ left: pc(r().now) }} />
        <div class="preview-thumb" classList={{ moved: moved() }} style={{ left: pc(at()) }} />
        <input
          type="range" min={r().lo} max={r().hi} step={r().step} value={at()} aria-label={`Try ${r().name}`} disabled={applying() || searching()}
          onPointerDown={() => hold(true)} onPointerUp={() => hold(false)} onPointerCancel={() => hold(false)} onLostPointerCapture={() => hold(false)}
          onInput={(e) => slideTo(r().name, e.currentTarget.valueAsNumber)}
        />
      </div>
      {end('hi')}
      <span class="preview-was">{num(r().now)}{'\u00a0'}→</span>
      <input
        class="preview-value" value={String(tried()[r().name])} aria-label={`Value to try for ${r().name}`} spellcheck={false} autocomplete="off" disabled={applying() || searching()}
        onChange={(e) => { const v = numberOr(e.currentTarget.value); if (v === '') e.currentTarget.value = String(tried()[r().name]); else typeValue(r().name, v); }}
        onKeyDown={(e) => fieldKey(e, String(tried()[r().name]))}
      />
      <span class="preview-verdict" classList={{ bad: told().bad }} data-testid="preview-verdict" data-tip={tip()}>
        <Show when={going()}><button class="preview-going" aria-label={`Stop looking for ${r().name}’s range`} data-tip={`Stop looking for its range. ${range().points.length} of about ${range().points.length + range().left} values are done`} data-testid="preview-stop" disabled={searching()} onClick={() => stopRange(r().name)}><i /></button></Show>
        <span>{told().text}</span>
        <Show when={range().waits}><button class="link preview-ask" data-testid="preview-ask" disabled={searching()} onClick={() => checkRange(r().name)}>{range().points.length > 1 ? 'Go on' : 'Find the range'}</button></Show>
      </span>
      <button class="mini" aria-label={`Leave ${r().name} as it is`} data-tip="Leave as it is" disabled={searching()} onClick={() => removeRow(r().name)}><Icon name="minus" size={13} /></button>
    </div>
    <Show when={touched() === r().name && range().points.length > 1}><Ends row={r()} range={range()} /></Show>
    </>
  );
}
/** Escape in a box takes back what was typed in it, and only outside one ends the preview. */
function fieldKey(e: KeyboardEvent & { currentTarget: HTMLInputElement }, was: string) {
  e.stopPropagation();
  if (e.key === 'Enter') e.currentTarget.blur();
  if (e.key === 'Escape') { e.currentTarget.value = was; e.currentTarget.blur(); }
}

const listValues = (v: Record<string, unknown>) => Object.entries(v).map(([k, x]) => `${k} ${typeof x === 'number' ? num(x) : x}`).join(', ');

/** What's being worked out, for how long already, and what the view shows until then. */
function Waiting() {
  const [now, setNow] = createSignal(performance.now());
  const clock = setInterval(() => setNow(performance.now()), 500);
  onCleanup(() => clearInterval(clock));
  const on = () => { const w = working(); return w?.key === wanted() ? w : null; };
  const ready = () => { now(); return on()?.ready() ?? 0; };
  const spent = () => { const w = on(); return w ? now() - w.since : 0; };
  return (
    <p class="preview-says" role="status" data-testid="preview-waiting">
      <span class="spinner" />
      <span>
        Working out {listValues(changed())}<Show when={spent() > 2000}>, {lasting(spent())}<Show when={usualTime() > 3000}> of about {lasting(usualTime())}</Show></Show>.{' '}
        <Show when={spent() > 4000 && ready()}>{ready()} {ready() === 1 ? 'Part Studio' : 'Part Studios'} ready. </Show>
        <span class="preview-soft">{shown() ? `The view still shows ${listValues(shown()!.values)}.` : 'The view still shows the model as it is.'}</span>
      </span>
    </p>
  );
}

/** The checks of what's shown are still going on, for how long already if that's worth saying. */
function Checking() {
  const [now, setNow] = createSignal(performance.now());
  const clock = setInterval(() => setNow(performance.now()), 500);
  onCleanup(() => clearInterval(clock));
  const spent = () => { const w = working(); return w?.key === wanted() ? now() - w.since : 0; };
  return <span class="preview-soft" data-testid="preview-checking">{[...(shown()?.result ? [] : ['Changes …']), ...(checks().length ? ['Checks …'] : [])].join(' ')}<Show when={spent() > 4000}>{' '}{lasting(spent())}<Show when={usualTime() > 3000}> of about {lasting(usualTime())}</Show></Show></span>;
}

function Told() {
  const pending = () => !!shown()?.pending;
  const r = () => shown()?.result;
  const broken = () => notes().filter((n) => n.tone === 'bad'), stays = createMemo(() => staysOf(r()));
  const count = () => shown()?.breaks.length ?? 0;
  const elsewhere = () => broken().filter((n) => !n.spots.length || leftOver().includes(n));
  const changes = () => notes().filter((n) => n.tone === 'plain');
  const not = () => (pending() ? [] : unseenOf(r())), open = createMemo(() => openChecks(r()));
  const gone = () => goneOf(r());
  const holds = () => (lookedAt(r()) ? `Everything builds in the ${lookedAt(r())} looked at${gone().length ? `, but ${goneWords(gone())}` : ''}.` : r()?.checks ? 'No check that was looked at breaks.' : not().length || open().length ? 'Nothing could be looked at.' : 'Nothing uses what would change.');
  const here = () => activeTab()?.name ?? '';
  const unseen = () => (shown()?.scene ? '' : not().some((x) => x.startsWith(`${here()}, as not all its parts`)) ? `${here()} is drawn as it is, as not all its parts could be built.` : `Nothing in ${here()} looks different.`);
  const fold = (which: 'changes' | 'stays' | 'not', text: string) => <button class="preview-fold" aria-expanded={listed() === which} data-list={which} onClick={() => setListed(listed() === which ? null : which)}>{text}<Icon name="caret" size={11} /></button>;
  const lines = (): { b: string; where: string; text: string }[] =>
    listed() === 'changes' ? changes().map((n) => ({ b: titleOf(n), where: n.where === here() ? '' : n.where, text: n.text }))
      : listed() === 'stays' ? stays().map((x) => ({ b: x.name, where: x.where, text: x.says }))
        : listed() === 'not' ? [...open().map((x) => ({ b: x.name, where: x.where, text: x.why })), ...not().map((x) => ({ b: '', where: '', text: x.charAt(0).toUpperCase() + x.slice(1) }))] : [];
  return (
    <>
      <div class="preview-says" data-testid="preview-says">
        <Show when={!pending()} fallback={<Checking />}>
          <Show when={count()} fallback={<span>{holds()}</span>}>
            <b class="preview-count">{count()} {count() === 1 ? 'thing breaks' : 'things break'}</b>
          </Show>
        </Show>
        <Show when={open().length}><span class="preview-open">{open().length} {open().length === 1 ? 'check isn’t' : 'checks aren’t'} known to hold.</span></Show>
        <Show when={lookedAt(r()) && unseen()}><span class="preview-soft">{unseen()}</span></Show>
        <span class="preview-folds">
          <Show when={changes().length}>{fold('changes', `${changes().length} ${changes().length === 1 ? 'change' : 'changes'}`)}</Show>
          <Show when={stays().length}>{fold('stays', `${stays().length} ${stays().length === 1 ? 'keeps its' : 'keep their'} own size`)}</Show>
          <Show when={not().length + open().length}>{fold('not', `${not().length + open().length} not checked`)}</Show>
        </span>
      </div>
      <Show when={elsewhere().length}>
        <div class="preview-list" data-testid="preview-elsewhere"><For each={elsewhere()}>{(n) => <p class="preview-broken"><b>{titleOf(n)}</b><span>{n.where}</span>{n.text}</p>}</For></div>
      </Show>
      <Show when={lines().length}>
        <div class="preview-list" data-testid="preview-list"><For each={lines()}>{(l) => <p><Show when={l.b}><b>{l.b}</b></Show><Show when={l.where}><span>{l.where}</span></Show>{l.text}</p>}</For></div>
      </Show>
    </>
  );
}

/** The panel over the tools: a slider for each variable, and what has no place in the view. */
export function PreviewPanel() {
  followDocument();
  const nothing = () => !Object.keys(changed()).length;
  /** Variables that can't be worked out aren't taken, so there's no use in asking. */
  const refused = () => !stale() && (!!shown()?.error || !!shown()?.breaks.some((b) => b.kind === 'variables'));
  return (
    <Show when={previewOpen()}>
      <section class="preview-panel" aria-label="Preview other values" data-testid="preview-panel">
        <header class="flat-head">
          <h2>Preview other values</h2>
          <button class="mini preview-eye" classList={{ on: labelsOn() }} aria-pressed={labelsOn()} aria-label="Labels for what changes" data-tip={labelsOn() ? 'Only label what breaks' : 'Label what changes too'} onClick={() => setLabelsOn(!labelsOn())}><Icon name={labelsOn() ? 'eye' : 'eye-off'} /></button>
          <button class="mini preview-eye" classList={{ on: finding() }} aria-pressed={finding()} aria-label="Find variants" data-tip={finding() ? 'Put the search for variants away' : 'Find variants: values that make something least or most while the checks hold'} data-testid="variants-toggle" disabled={searching()} onClick={() => (finding() ? closeFinding() : setFinding(true))}><Icon name="variants" /></button>
          <button class="btn" data-testid="preview-discard" disabled={applying()} onClick={closePreview}>Discard</button>
          <button class="btn primary" data-testid="preview-apply" disabled={applying() || searching() || nothing() || refused()} data-tip={stale() ? 'Not worked out yet. It can be undone.' : unfinished() ? 'Not checked yet. It can be undone.' : undefined} onClick={() => void applyTried()}>Apply</button>
        </header>
        <div class="preview-body">
          <Show when={!slidersHidden()}>
          <For each={rows().map((r) => r.name)}>{(name) => <Show when={rows().find((r) => r.name === name)}>{(r) => <Track row={r()} />}</Show>}</For>
          <AddVariable />
          </Show>
          <Show when={rows().length}>
            <div class="preview-told" classList={{ first: slidersHidden() }} aria-live="polite">
              <Show when={applyFailed()}><p class="preview-says preview-error" role="alert">{applyFailed()}</p></Show>
              <Show when={!applying()} fallback={<p class="preview-says"><span class="spinner" />Applying.</p>}>
                <Show when={!nothing()} fallback={<p class="preview-says preview-soft">These are the values the model has.</p>}>
                  <Show when={!stale()} fallback={<Waiting />}>
                    <Show when={!shown()?.error} fallback={<p class="preview-says preview-error" data-testid="preview-error">{shown()!.error}</p>}><Told /></Show>
                  </Show>
                </Show>
              </Show>
            </div>
          </Show>
          <VariantsPart />
        </div>
      </section>
    </Show>
  );
}

/** The other model in the view, and the labels beside it. */
export function PreviewMarks() {
  const scene = () => (previewOpen() ? shown()?.scene ?? null : null);
  const hidden = createMemo(hiddenHere);
  // What's measured and checked comes in later, and leaves the parts as they are.
  const alike = (a: Seen[] | null, b: Seen[] | null) => a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x.part === b[i].part && x.pose === b[i].pose));
  const drawn = createMemo(() => { const s = scene(); return s && drawnOf(s, hidden()); }, null, { equals: alike });
  createEffect(() => { const parts = drawn(); view.renderer?.setOther(parts && meshOf(parts)); });
  const told = createMemo(() => (scene() ? notes().filter((n) => n.spots.length && (labelsOn() || n.tone === 'bad')) : []));
  const chosen = createMemo(() => told().slice(0, MOST));
  const [laid, setLaid] = createSignal<{ at: (Placed | null)[]; more: Placed | null } | null>(null);
  const els = new Map<Note, HTMLElement>();

  const layOut = () => {
    const cam = view.renderer?.camera, s = scene(), list = chosen();
    if (!cam || !s || !list.length) { setLaid(null); setLeftOver([]); return; }
    const [left, top, right] = covered(), tools = document.querySelector('.toolbar')?.getBoundingClientRect();
    const room: Rect = { x: left + 10, y: top + 8, w: cam.width - left - right - 20, h: (tools?.top ?? cam.height) - top - 16 };
    const blocked = [...document.querySelectorAll('.preview-panel, .cube-wrap, .readout, .over-top > *, .toasts > *, .panel-opener')].map((e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; }).filter((b) => b.w && b.h);
    const model = s.items.flatMap((i) => (hidden()(i) || !i.now ? [] : cornersOf(i.now).map((c) => cam.project(c))));
    if (!model.length) model.push([cam.width / 2, cam.height / 2]);
    const boxes = list.map((n) => ({ from: n.spots.map((p) => cam.project(p)), h: els.get(n)?.offsetHeight ?? 48 }));
    const pill = { from: [[1e5, 1e5] as P2], h: 24 };
    let more = told().length > list.length;
    let at = place(more ? [pill, ...boxes] : boxes, WIDTH, room, blocked, model);
    if (!more && at.includes(null)) { more = true; at = place([pill, ...boxes], WIDTH, room, blocked, model); }
    const own = more ? at.slice(1) : at, end = more ? at[0] : null;
    // Right under the last label of its column.
    const under = own.flatMap((p, i) => (end && p?.x === end.x ? [p.y + boxes[i].h + 8] : []));
    if (end && under.length) end.y = Math.max(...under);
    setLaid({ at: own, more: end });
    setLeftOver([...list.filter((_, i) => !own[i]), ...told().slice(MOST)]);
  };
  // Labels stay where they are while the view turns, and only their lines follow. They're put in order once it rests.
  let last = '', rest: ReturnType<typeof setTimeout> | undefined;
  createEffect(on([chosen, () => rows().length, listed, stale], () => { requestAnimationFrame(layOut); }));
  createEffect(on(frame, () => {
    const c = view.renderer?.camera;
    if (!c || !chosen().length) return;
    const is = JSON.stringify([c.target, c.rot, c.halfH, c.width, c.height]);
    if (is === last) return;
    last = is;
    clearTimeout(rest);
    rest = setTimeout(layOut, 140);
  }));
  // The panel, the dock and the sidebar grow and shrink on their own.
  const seen = new ResizeObserver(() => { if (chosen().length) layOut(); });
  createEffect(() => {
    if (!previewOpen()) return;
    queueMicrotask(() => { for (const e of document.querySelectorAll('.preview-panel, .dock, .left-panel')) seen.observe(e); });
    onCleanup(() => seen.disconnect());
  });
  const project = (p: [number, number, number]) => { frame(); return view.renderer!.camera.project(p); };
  return (
    <Show when={chosen().length}>
      <div class="marks" classList={{ stale: stale() }} data-testid="preview-marks">
        <svg aria-hidden="true">
          <For each={chosen()}>
            {(n, i) => {
              const at = () => laid()?.at[i()], pts = () => n.spots.map(project);
              const from = () => { const p = at()!, x = p.right ? p.x : p.x + WIDTH, y = p.y + 14; const [a, b] = pts().reduce((m, q) => (Math.hypot(q[0] - x, q[1] - y) < Math.hypot(m[0] - x, m[1] - y) ? q : m)); return `M${a} ${b}L${x} ${y}`; };
              return <Show when={at()}><g class={n.tone}><path d={from()} /><For each={pts()}>{(p) => <circle cx={p[0]} cy={p[1]} r="3.5" />}</For></g></Show>;
            }}
          </For>
        </svg>
        <For each={chosen()}>
          {(n, i) => {
            const at = () => laid()?.at[i()];
            onCleanup(() => els.delete(n));
            return <div class={`mark ${n.tone}`} ref={(el) => els.set(n, el)} data-mark={n.tone} style={{ width: `${WIDTH}px`, visibility: at() ? 'visible' : 'hidden', transform: `translate(${at()?.x ?? 0}px, ${at()?.y ?? 0}px)` }}><b>{titleOf(n)}</b><span>{n.tone === 'bad' ? n.text.split(/(?<=\.) /)[0] : n.text}</span></div>;
          }}
        </For>
        <Show when={laid()?.more}>{(m) => <button class="mark-more" data-testid="preview-more" style={{ transform: `translate(${m().x}px, ${m().y}px)` }} onClick={() => setListed(leftOver().every((n) => n.tone === 'mind') ? 'stays' : 'changes')}>{leftOver().length} more</button>}</Show>
      </div>
    </Show>
  );
}
