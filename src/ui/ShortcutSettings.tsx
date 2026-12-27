import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { allKeysOf, changed, holders, isModifier, keepShortcuts, ownShortcuts, PLACES, pressed, refusal, setKeys, shortcuts, type Shortcut } from '../shortcuts';
import { Icon } from './icons';

/** The shortcut waiting for keys: which of its keys they replace, or a new one after the last, and what came of those pressed. */
interface Waiting {
  of: Shortcut;
  at: number;
  /** Ctrl, Alt and Shift while only they are held. */
  held?: string;
  why?: string;
  /** Keys something else has, to be taken over or not. */
  wants?: string[];
}
const [waiting, setWaiting] = createSignal<Waiting | null>(null);

function finish(s: Shortcut, keys: string[]) {
  setKeys(s, keys);
  setWaiting(null);
}
const remove = (s: Shortcut, at: number) => finish(s, allKeysOf(s.id).filter((_, i) => i !== at));
/** All of its keys, with these in the place of the one that's being changed. */
const withNew = (w: Waiting, k: string) => { const keys = [...allKeysOf(w.of.id)]; keys[w.at] = k; return keys; };
function takeOver() {
  const w = waiting();
  if (w?.wants) finish(w.of, w.at < 0 ? w.of.keys : withNew(w, w.wants[0]));
}
function putBack(s: Shortcut) {
  const wants = s.keys.filter((k) => holders(k, s).length);
  if (wants.length) setWaiting({ of: s, at: -1, wants });
  else finish(s, s.keys);
}

/**
 * Takes a key press while a shortcut waits for one, which the settings ask first of anything in the app. True if it did.
 */
export function takeKey(e: KeyboardEvent): boolean {
  const w = waiting();
  if (!w) return false;
  e.preventDefault();
  if (e.repeat) return true;
  if (e.key === 'Escape') setWaiting(null);
  else if (e.key === 'Enter' && w.wants && !e.ctrlKey && !e.metaKey && !e.altKey) takeOver();
  else if (w.at < 0) { /* Only whether to take its default over is asked. */ }
  else if (e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.altKey) remove(w.of, w.at);
  else if (isModifier(e)) hold(e);
  else {
    const k = pressed(e), why = k === null ? 'That key can’t be used by itself.' : refusal(k, w.of);
    if (why) setWaiting({ of: w.of, at: w.at, why });
    else if (holders(k!, w.of).length) setWaiting({ of: w.of, at: w.at, wants: [k!] });
    else finish(w.of, withNew(w, k!));
  }
  return true;
}
function hold(e: KeyboardEvent) {
  const w = waiting();
  if (!w || w.at < 0) return;
  const held = [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean).join(' ');
  if (held || w.held) setWaiting({ ...w, held });
}

const inWords = (s: Shortcut) => `${s.name}${s.in.length === 1 ? { part: ' in a Part Studio', sketch: ' in a sketch', assembly: ' in an assembly', drawing: ' in a drawing' }[s.in[0]] : ''}`;
const and = (words: string[]) => (words.length < 2 ? words.join() : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
/** What has the keys that were asked for. */
const taken = (w: Waiting) => {
  const others = [...new Set(w.wants!.flatMap((k) => holders(k, w.of)))];
  return `${and(others.length > 1 ? others.map(inWords) : others.map((o) => o.name))} ${others.length > 1 ? 'have' : 'has'} ${and(w.wants!)} now.`;
};

function Row(props: { of: Shortcut }) {
  const s = props.of;
  const mine = () => { const w = waiting(); return w?.of.id === s.id ? w : null; };
  const wait = (at: number) => setWaiting({ of: s, at });
  const Asking = () => (
    <span class="key-wait" role="status" data-testid="key-wait">
      <span>{mine()!.wants?.[0] ?? (mine()!.held || 'Press the keys')}</span>
      <Show when={mine()!.at < allKeysOf(s.id).length}><button tabIndex={-1} aria-label={`Take the shortcut away from ${s.name}`} data-tip="Take it away" data-keys="Backspace" onClick={() => remove(s, mine()!.at)}><Icon name="close" size={11} /></button></Show>
    </span>
  );
  return (
    <div class="key-row" classList={{ open: !!mine() }} role="group" aria-label={s.name} data-shortcut={s.id}>
      <span class="key-name">{s.name}</span>
      <span class="key-set">
        <For each={allKeysOf(s.id)}>
          {(k, i) => (
            <Show when={mine()?.at !== i()} fallback={<Asking />}>
              <span class="key-one">
                <button class="key-keys" aria-label={`${s.name}, ${k}. Change it`} onClick={() => wait(i())}>{k}</button>
                <button class="key-less" tabIndex={-1} aria-label={`Take ${k} away from ${s.name}`} data-tip="Take it away" onClick={() => remove(s, i())}><Icon name="close" size={11} /></button>
              </span>
            </Show>
          )}
        </For>
        <Show when={mine()?.at === allKeysOf(s.id).length} fallback={
          <Show when={!mine() && allKeysOf(s.id).length < 3}><button class="key-more" classList={{ bare: !allKeysOf(s.id).length }} aria-label={`${allKeysOf(s.id).length ? 'Another' : 'A'} shortcut for ${s.name}`} data-tip={allKeysOf(s.id).length ? 'Another shortcut' : 'Set a shortcut'} onClick={() => wait(allKeysOf(s.id).length)}><Icon name="plus" size={12} /></button></Show>
        }><Asking /></Show>
      </span>
      <Show when={changed(s)}>
        <button class="mini key-back" aria-label={`Put back the default of ${s.name}`} data-tip={s.keys.length ? `Back to ${and(s.keys)}` : 'Back to none'} onClick={() => putBack(s)}><Icon name="undo" size={13} /></button>
      </Show>
      <Show when={mine()?.why}><p class="key-says" role="alert">{mine()!.why}</p></Show>
      <Show when={mine()?.wants}>
        <p class="key-says" role="alert"><span>{taken(mine()!)}</span> <button class="link" data-testid="key-take" onClick={takeOver}>Take over</button> <button class="link" onClick={() => setWaiting(null)}>Leave it</button></p>
      </Show>
    </div>
  );
}

/** The settings' page where each shortcut can be given other keys. */
export function ShortcutSettings() {
  const [query, setQuery] = createSignal('');
  /** What was set before all was put back, until something is changed again. */
  const [before, setBefore] = createSignal<ReturnType<typeof ownShortcuts> | null>(null);
  let list!: HTMLDivElement;
  const groups = createMemo(() => {
    const asked = query().trim().toLowerCase().replace(/[\s+]+(?=\S)/g, ' '), words = asked.split(' ');
    // Keys as they're written, such as "shift e", or words of the name and of where it works.
    const fits = (s: Shortcut, place: string) => allKeysOf(s.id).some((k) => k.toLowerCase().startsWith(asked)) || words.every((w) => `${s.name} ${place}`.toLowerCase().includes(w));
    return PLACES.map((p) => ({ name: p.name, all: shortcuts().filter((s) => s.in === p.in && fits(s, p.name)) })).filter((g) => g.all.length);
  });
  const some = () => shortcuts().some(changed);
  createEffect(() => { if (some()) setBefore(null); });
  createEffect(() => { query(); list.scrollTop = 0; });
  // A press anywhere else leaves it as it was.
  const press = (e: PointerEvent) => { if (waiting() && !(e.target as Element).closest?.('.key-row.open')) setWaiting(null); };
  const up = (e: KeyboardEvent) => { if (isModifier(e)) hold(e); };
  onMount(() => { window.addEventListener('pointerdown', press, true); window.addEventListener('keyup', up, true); });
  onCleanup(() => { window.removeEventListener('pointerdown', press, true); window.removeEventListener('keyup', up, true); setWaiting(null); });
  return (
    <div class="keys-page">
      <div class="keys-head">
        <label class="keys-search"><Icon name="search" size={13} /><input type="text" placeholder="Search by name or keys" aria-label="Search shortcuts" spellcheck={false} value={query()} onInput={(e) => setQuery(e.currentTarget.value)} data-testid="keys-search" /></label>
        <Show when={before()} fallback={<button class="link" disabled={!some()} data-testid="keys-reset" onClick={() => { const was = ownShortcuts(); keepShortcuts({}); setBefore(was); }}>Put back all defaults</button>}>
          <span class="setting-note">All as they were.</span><button class="link" data-testid="keys-again" onClick={() => { keepShortcuts(before()!); setBefore(null); }}>Undo</button>
        </Show>
      </div>
      <div class="keys-list" ref={list} data-testid="keys-list">
        <For each={groups()}>{(g) => <section aria-label={g.name}><h3>{g.name}</h3><For each={g.all}>{(s) => <Row of={s} />}</For></section>}</For>
        <Show when={!groups().length}><p class="palette-empty">No shortcut matches that.</p></Show>
      </div>
    </div>
  );
}
