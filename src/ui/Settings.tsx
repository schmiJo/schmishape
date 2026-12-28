import { createResource, createSignal, For, onCleanup, Show, type JSX } from 'solid-js';
import { bridgeState, setClaudeOpen, turnBridge } from '../ai/bridge';
import { command, typing } from '../commands';
import { CORES, cores, setCores } from '../engine/cores';
import { fasterVolumes, setFasterVolumes } from '../engine/measuring';
import { mayBeNative, mayComeBack, notNative } from '../engine/place';
import { MOST_ROOM, setStepRoom, stepRoom, stepsUsed, USUAL_ROOM, type StepRoom } from '../engine/steps';
import { displayMode, geometryHidden, setDefaultPlanesHidden, setDisplayMode, setPaletteOpen, setSettingsOpen, setShortcutsOpen, settingsOpen, snapsOn, toggleGeometry, toggleSnaps, type DisplayMode } from '../store/ui';
import { isPressed, notTyped, setSettingsPage, settingsPage } from '../shortcuts';
import { setSketchesCut, sketchesCut } from '../sketch/cuts';
import { Icon } from './icons';
import { ShortcutSettings, takeKey } from './ShortcutSettings';
import { goesToUses, setGoesToUses } from './showuse';
import { setTheme, theme, type Theme } from './theme';

const THEMES: [Theme, string][] = [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']];
const DISPLAYS: DisplayMode[] = ['shaded', 'no-edges', 'hidden-edges', 'hidden-removed', 'translucent', 'wireframe'];
/** With Ctrl, what the browser would do itself if the app didn't. Reloading and zooming stay the browser's. */
const TAKEN = new Set(['a', 'k', 'o', 's', 'y', 'z']);

let sheet: HTMLDivElement | undefined;
/** What had the keyboard before, which gets it back. */
let before: HTMLElement | null = null;

function show(open: boolean) {
  if (open === settingsOpen()) return;
  if (open) {
    setSettingsPage('general');
    setPaletteOpen(false);
    setShortcutsOpen(false);
  }
  setSettingsOpen(open);
}

function onKey(e: KeyboardEvent) {
  const ctrl = e.ctrlKey || e.metaKey, open = settingsOpen();
  // While a shortcut is being set, every key is for that.
  if (open && takeKey(e)) return e.stopImmediatePropagation();
  if (isPressed(e, 'settings') && (notTyped(e) || !typing(e.target))) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) show(!open);
    return;
  }
  if (!open) return;
  // Everything else stays here, so that nothing happens to the model behind it.
  e.stopImmediatePropagation();
  if (e.key === 'Escape') {
    e.preventDefault();
    show(false);
  } else if (e.key === 'Tab') {
    const all = [...(sheet?.querySelectorAll<HTMLElement>('button, select, input') ?? [])].filter((x) => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled), at = all.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    all[(at < 0 ? (e.shiftKey ? all.length - 1 : 0) : at + (e.shiftKey ? all.length - 1 : 1)) % all.length]?.focus();
  } else if (ctrl && TAKEN.has(e.key.toLowerCase())) e.preventDefault();
}

/** Watches for the settings' own key, Ctrl , by default, ahead of everything else, as fields and dialogs keep keys to themselves. Called before any of them. */
export function watchSettingsKeys() {
  window.addEventListener('keydown', onKey, true);
  onCleanup(() => window.removeEventListener('keydown', onKey, true));
}

function Line(props: { label: string; children: JSX.Element }) {
  return <div class="setting" role="group" aria-label={props.label}><span class="setting-label">{props.label}</span><div class="setting-value">{props.children}</div></div>;
}

const megabytes = (n: number) => (n < 10 ? n.toFixed(1).replace('.0', '') : Math.round(n).toLocaleString('en'));

/** How much of what slow steps built is kept on the computer. */
function Room() {
  const [used, { refetch }] = createResource(stepRoom, () => stepsUsed().catch(() => 0));
  const put = async (el: HTMLInputElement, which: keyof StepRoom) => {
    const n = Number(el.value.trim().replace(',', '.'));
    if (el.value.trim() && Number.isFinite(n) && n >= 0) await setStepRoom({ [which]: n });
    el.value = String(stepRoom()[which]);
    void refetch();
  };
  const field = (which: keyof StepRoom, label: string, after: string) => (
    <label class="setting-room"><input class="input" inputMode="numeric" spellcheck={false} aria-label={label} data-testid={`setting-room-${which}`} data-tip={`Up to ${MOST_ROOM[which].toLocaleString('en')} MB`} value={stepRoom()[which]} onChange={(e) => void put(e.currentTarget, which)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />{after}</label>
  );
  const usual = () => stepRoom().document === USUAL_ROOM.document && stepRoom().all === USUAL_ROOM.all;
  return (
    <Line label="Saved steps">
      {field('document', 'Megabytes for each document', 'MB for each document')}
      {field('all', 'Megabytes for all documents', 'MB for all together')}
      <span class="setting-note" data-testid="setting-room-used">{`What slow steps built is kept, so that documents open quickly again. ${megabytes(used.latest ?? 0)} MB in use.`}</span>
      <Show when={!usual()}><button class="link" data-testid="setting-room-usual" onClick={() => void setStepRoom(USUAL_ROOM).then(() => refetch())}>{`Back to ${USUAL_ROOM.document} and ${USUAL_ROOM.all} MB`}</button></Show>
    </Line>
  );
}

function Sheet() {
  before = document.activeElement as HTMLElement | null;
  onCleanup(() => {
    if (before?.isConnected && before !== document.body) before.focus();
    before = null;
  });
  const [explained, explain] = createSignal(false);
  const planes = () => [1, 2, 3].some((p) => !geometryHidden().has(p));
  const goTo = (open: (v: boolean) => void) => { before = null; show(false); open(true); };
  return (
    <div class="palette-scrim" onPointerDown={() => show(false)}>
      <div class="settings" classList={{ keys: settingsPage() === 'shortcuts' }} role="dialog" aria-modal="true" aria-label="Settings" data-testid="settings" tabIndex={-1} ref={(e) => { sheet = e; queueMicrotask(() => e.focus()); }} onPointerDown={(e) => e.stopPropagation()}>
        <header class="settings-head"><h2>Settings</h2>
          <div class="segment" role="tablist" aria-label="Pages">
            <For each={[['general', 'General'], ['shortcuts', 'Shortcuts']] as const}>{([p, name]) => <button role="tab" aria-selected={settingsPage() === p} classList={{ on: settingsPage() === p }} data-settings-page={p} onClick={() => setSettingsPage(p)}>{name}</button>}</For>
          </div>
          <button class="mini" aria-label="Close settings" data-tip="Close" data-keys="Esc" onClick={() => show(false)}><Icon name="close" /></button></header>
        <Show when={settingsPage() === 'general'} fallback={<ShortcutSettings />}>
        <div class="settings-body">
          <Line label="Appearance">
            <div class="segment" role="radiogroup" aria-label="Appearance">
              <For each={THEMES}>{([t, name]) => <button role="radio" aria-checked={theme() === t} classList={{ on: theme() === t }} data-theme-choice={t} data-tip={t === 'auto' ? 'As the computer is' : undefined} onClick={() => setTheme(t)}>{name}</button>}</For>
            </div>
          </Line>
          <Line label="Parts">
            <select class="select" aria-label="How parts are drawn" data-testid="setting-display" onChange={(e) => setDisplayMode(e.currentTarget.value as DisplayMode)}>
              <For each={DISPLAYS}>{(d) => <option value={d} selected={displayMode() === d}>{command(`display.${d}`).title}</option>}</For>
            </select>
          </Line>
          <Line label="Show">
            <label class="check"><input type="checkbox" data-testid="setting-planes" checked={planes()} onChange={(e) => setDefaultPlanesHidden(!e.currentTarget.checked)} />Top, Front and Right planes</label>
            <label class="check"><input type="checkbox" data-testid="setting-origin" checked={!geometryHidden().has('origin')} onChange={() => toggleGeometry('origin')} />Origin</label>
          </Line>
          <Line label="Sketching">
            <label class="check"><input type="checkbox" data-testid="setting-snaps" checked={snapsOn()} onChange={() => toggleSnaps()} />Snap to points, angles and alignments</label>
            <label class="check"><input type="checkbox" data-testid="setting-cuts" checked={sketchesCut()} onChange={(e) => setSketchesCut(e.currentTarget.checked)} />Sketches on the same face cut each other’s areas</label>
            <span class="setting-note">For what you click next. Features already made stay as they are.</span>
          </Line>
          <Line label="Variables">
            <label class="check"><input type="checkbox" data-testid="setting-uses" checked={goesToUses()} onChange={(e) => setGoesToUses(e.currentTarget.checked)} />Move the view to where a variable is used</label>
          </Line>
          <Line label="Processor">
            <select class="select" aria-label="Cores used at once" data-testid="setting-cores" data-tip={mayBeNative && notNative() === null ? 'For the kernel, all windows together, and for how many variants are built at once' : 'For work that can be shared out, such as the variant search'} onChange={(e) => setCores(Number(e.currentTarget.value) || null)}>
              <option value="" selected={cores() === null}>Automatic</option>
              <For each={Array.from({ length: CORES }, (_, i) => i + 1)}>{(n) => <option value={n} selected={cores() === n}>{n === 1 ? '1 core' : n === CORES ? `All ${n} cores` : `Up to ${n} cores`}</option>}</For>
            </select>
            <Show when={mayBeNative}><span class="setting-note" data-testid="setting-kernel">{notNative() === null ? 'Native kernel' : `Kernel in WebAssembly. The native one isn’t used: ${notNative()}${mayComeBack() ? '. It’s tried again by itself.' : ''}`}</span></Show>
          </Line>
          <Room />
          <Line label="Volumes">
            <label class="check"><input type="checkbox" data-testid="setting-volumes" checked={fasterVolumes()} onChange={(e) => setFasterVolumes(e.currentTarget.checked)} />Faster volumes of hollowed free-form parts</label>
            <button class="link" data-testid="setting-volumes-more" aria-expanded={explained()} onClick={() => explain(!explained())}>{explained() ? 'Hide the difference' : 'What’s the difference?'}</button>
            <Show when={explained()}>
              <div class="setting-explained" data-testid="setting-volumes-explained">
                <p>For a hollowed loft, such as a handle with a wall, the volume can take far longer than the part. The faster way took 23 seconds instead of 3 minutes for a whole handle.</p>
                <p>The results differ from about the ninth digit on: by 0.0003 of 76,504 mm³ for that handle. On five parts whose volume is known, both were equally close.</p>
                <p>It counts for volumes, areas, masses, the 3D view and STL files. The parts themselves, STEP files and the views of drawings are the same either way, and nothing is built again when you change it.</p>
              </div>
            </Show>
          </Line>
          <Line label="Claude Code">
            <label class="check"><input type="checkbox" data-testid="setting-claude" checked={bridgeState() !== 'off'} onChange={(e) => turnBridge(e.currentTarget.checked)} /><span>Let it work in this app<Show when={bridgeState() !== 'off'}><span class="setting-note">{bridgeState() === 'connected' ? ', connected' : ', waiting for it'}</span></Show></span></label>
            <button class="link" data-testid="setting-claude-more" onClick={() => goTo(setClaudeOpen)}>How to connect it</button>
          </Line>
          <Line label="Keyboard">
            <button class="link" data-testid="setting-keys" onClick={() => setSettingsPage('shortcuts')}>Change shortcuts</button>
            <button class="link" data-testid="setting-shortcuts" onClick={() => goTo(setShortcutsOpen)}>All shortcuts</button>
          </Line>
        </div>
        </Show>
      </div>
    </div>
  );
}

/** How the app is, whatever document is open. Each takes effect as it's changed. */
export function Settings() {
  return <Show when={settingsOpen()}><Sheet /></Show>;
}
