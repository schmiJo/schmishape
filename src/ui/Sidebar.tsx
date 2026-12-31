import { noteItem, RemarkSign } from '../remarks/ui';
import { batch, createEffect, createMemo, createSignal, For, on, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { partLabel } from '../features/words';
import { activeDef, editFeature, featurePickable, featurePicks, partPicked, pickFeature, leaveDialog, pickKind, pickLimit, pickPart, pickRef, pickSketchPoints, pickTakesParts, pickTakesPlanes, pickWholeSketch, quadPickable, refPicked, regionPicksShown, startFeature, takesRegions, takesSketchPoints } from '../features/dialog';
import { followSelection, madeSelected } from '../features/made';
import { failureWords, noteWords } from '../features/defs';
import { activeTabId, inDrawing, notStudio } from '../store/tabs';
import { DEFAULT_PLANES, FEATURE_QUAD, hiddenPlanes, isPlaneFeature, outOfSight, planeFrame, setPlanesHidden, toggleShown } from '../store/planes';
import { editSketch, finishSketch, hiddenSketchIds, normalTo, session, setSketchShown, sketchShown, startSketch } from '../sketch/controller';
import { PLANES } from '../sketch/geometry';
import { clickRow, keyInList, type PickList } from './listPick';
import { tintsOf } from '../features/tints';
import { madeBy } from '../features/apart';
import { lentColor } from '../features/dialog';
import { renaming, setRenaming, activeConfiguration, applyConfiguration, changeShared, configurations, deleteConfiguration, isShared, ownParameters, saveConfiguration, sharedUsers, useSharedFor, commit, deleteFeatures, deleteParts, doc, isHidden, holes, isSketchFeature, mesh, moveFeature, numberOr, partLooks, sayOpening, setPartLook, setRollback, setSuppressed, StillOpening, type ToolError } from '../store/doc';
import { setHoveredFeature, setHiddenParts, renamingPart, setAppearanceFor, setRenamingPart, clearSelection, hiddenParts, mode, selectedFeatures, selectedGeometry, selectedParts, setHoverPlane, setMode, setSelectedFeature, setSelectedGeometry, setSelectedFeatures, setSelectedPart, setSelectedParts, setSelection, showAllParts, toast, togglePart } from '../store/ui';
import { shared, sharedByName, variablesUsing, type Shared } from '../store/variables';
import { openPreview } from '../preview/store';
import { openUses, setUsesShown } from '../store/uses';
import { openStudio } from '../store/studio';
import { addVariable, removeVariable, setVariable, shareVariable, type Scope } from '../store/varfolders';
import { newFolder, pickRenamed, placeItems, severalFor, VariableTree } from './VariableTree';
import { ContextMenu, type MenuItem } from './ContextMenu';
import { setFlatBody, setFlatOpen, sheetParts } from '../store/sheetmetal';
import { exportFlatDxf, exportStep, exportStl } from '../files';
import { export3mf } from '../print/check';
import { Icon, iconForFeature } from './icons';
import { setMassOpen } from './MassPanel';
import { keysOf } from '../shortcuts';
import { faults, faultWords, settle, type Fault } from '../onshape/faults';
import { FaultLine, FaultSign, Ghosts } from './Faults';

const sentence = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * What a feature row says on hover: why it failed, or what a drawing would say of each hole it made (alike ones once,
 * counted) and anything the kernel noted, such as a blind hole that went right through.
 */
function rowTip(id: number, step: { state: string; error?: string; notes?: string[]; idle?: string } | undefined): string | undefined {
  if (step?.state === 'failed') return failureWords(step.error ?? '', doc.features.find((f) => f.id === id));
  if (step?.state === 'blocked') {
    const first = doc.steps.find((s) => s.state === 'failed'), name = first && doc.features.find((f) => f.id === first.id)?.name;
    return name ? `Not built, as ${name} before it failed` : 'Not built';
  }
  const lines: string[] = step?.idle ? [step.idle] : [];
  const brought = faultWords(faults().filter((x) => x.id === id));
  if (brought) lines.push(brought);
  const from = doc.features.find((f) => f.id === id)?.app?.stl;
  if (from) lines.push(`From an STL file in ${from.unit}: ${Number(from.triangles).toLocaleString('en')} triangles, ${Number(from.faces).toLocaleString('en')} flat faces`, ...(from.off === undefined ? [] : [`Made simpler, up to ${Number(from.off).toPrecision(2)} mm off the file`]), from.gaps ? 'A surface, as it has gaps: it can’t be cut or joined' : from.crossing ? 'A surface, as its sides run through each other: it can’t be cut or joined' : 'Round shapes are made of flat pieces, with no radius or axis to pick');
  const counts = new Map<string, number>();
  for (const h of holes().get(id) ?? []) counts.set(h.callout, (counts.get(h.callout) ?? 0) + 1);
  for (const [callout, n] of counts) lines.push(n > 1 ? `${n} × ${callout}` : callout);
  for (const n of step?.notes ?? []) lines.push(noteWords(n, doc.features.find((f) => f.id === id)));
  return lines.length ? lines.join('\n') : undefined;
}

/** The files to save parts as. A print needs a solid, which a surface isn't. */
const exportItems = (parts: { name: string; sheet: boolean }[]): MenuItem[] => {
  const names = parts.map((p) => p.name), solid = parts.some((p) => !p.sheet);
  return [
    { label: 'Export STL', disabled: !solid, run: () => void exportStl(names) },
    { label: 'Export 3MF', disabled: !solid, run: () => void export3mf(undefined, names) },
    { label: 'Export STEP', run: () => void exportStep(names) },
  ];
};

const fail = (e: unknown) => (e instanceof StillOpening ? sayOpening() : toast((e as ToolError).message, 'error'));

/** Opening a feature rolls the model back to it, so whatever's open closes first: a sketch is kept, and so is a dialog something was typed or picked in. */
async function open(f: any) {
  if (session()) {
    await finishSketch();
    if (session()) return;
  }
  if (isSketchFeature(f)) {
    await leaveDialog();
    editSketch(f.id);
  } else editFeature(f.id);
}

type Menu = { x: number; y: number; items: (MenuItem | null)[] };

/** With `quiet`, a hidden state that's only the default, which shows only on hover, as a used sketch's does. */
function Eye(props: { hidden: boolean; name: string; toggle: () => void; quiet?: boolean }) {
  return (
    <button
      class="row-eye"
      classList={{ off: props.hidden && !props.quiet }}
      aria-label={`${props.hidden ? 'Show' : 'Hide'} ${props.name}`}
      aria-pressed={props.hidden}
      data-tip={props.hidden ? 'Show' : 'Hide'}
      onClick={(e) => {
        e.stopPropagation();
        props.toggle();
      }}
    >
      <Icon name={props.hidden ? 'eye-off' : 'eye'} />
    </button>
  );
}

function DefaultGeometry(props: { openMenu: (m: Menu) => void }) {
  const [expanded, setExpanded] = createSignal(true);
  const planeMenu = (p: (typeof PLANES)[number], e: MouseEvent) => {
    e.preventDefault();
    setSelectedGeometry(p.id);
    props.openMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: 'New sketch', keys: keysOf('sketch'), command: 'menu.sketch', run: () => startSketch(p.plane) },
        { label: 'Normal to plane', keys: keysOf('view.normal'), run: () => normalTo(p.plane) },
        null,
        { label: outOfSight(p.id) ? 'Show plane' : 'Hide plane', run: () => toggleShown(p.id) },
      ],
    });
  };
  return (
    <>
      <button class="group-row" aria-expanded={expanded()} onClick={() => setExpanded(!expanded())}>
        <span class="group-caret" classList={{ closed: !expanded() }}><Icon name="caret" size={13} /></span>
        Default geometry
      </button>
      <Show when={expanded()}>
        <div
          class="geo-row"
          classList={{ selected: selectedGeometry() === 'origin', off: outOfSight('origin') }}
          data-geometry="origin"
          tabIndex={0}
          onClick={() => { clearSelection(); setSelectedGeometry('origin'); }}
          onContextMenu={(e) => {
            e.preventDefault();
            props.openMenu({ x: e.clientX, y: e.clientY, items: [{ label: outOfSight('origin') ? 'Show origin' : 'Hide origin', run: () => toggleShown('origin') }] });
          }}
        >
          <Icon name="origin" />
          <span class="feature-name">Origin</span>
          <Eye hidden={outOfSight('origin')} name="origin" toggle={() => toggleShown('origin')} />
        </div>
        <For each={PLANES}>
          {(p) => (
            <div
              class="geo-row"
              classList={{ selected: pickTakesPlanes() ? refPicked(DEFAULT_PLANES[p.id - 1]) : selectedGeometry() === p.id, off: outOfSight(p.id) }}
              data-plane={p.id}
              tabIndex={0}
              onPointerEnter={() => setHoverPlane(p.id)}
              onPointerLeave={() => setHoverPlane(null)}
              onClick={() => {
                // Waiting for a plane is the one time a click on it starts a sketch.
                if (mode() === 'pick-plane') {
                  setMode('part');
                  setHoverPlane(null);
                  startSketch(p.plane);
                  return;
                }
                // A box in a dialog waiting for a plane takes it from the list too, as in Onshape.
                if (pickTakesPlanes()) return void pickRef(DEFAULT_PLANES[p.id - 1]);
                clearSelection();
                setSelectedGeometry(p.id);
              }}
              onContextMenu={(e) => planeMenu(p, e)}
            >
              <Icon name="plane" />
              <span class="feature-name">{p.name}</span>
              <Eye hidden={outOfSight(p.id)} name={`${p.name} plane`} toggle={() => toggleShown(p.id)} />
            </div>
          )}
        </For>
      </Show>
    </>
  );
}

export function Features() {
  const [menu, setMenu] = createSignal<Menu | null>(null);
  const [filter, setFilter] = createSignal('');
  let list!: HTMLDivElement;

  /**
   * Dragging a feature up or down the list moves it in the history, as in Onshape: a line shows the gap it will go in,
   * and the kernel refuses a move that would put something before what it uses.
   */
  const [drag, setDrag] = createSignal<{ id: number; from: number; to: number } | null>(null);
  let justDragged = false;
  const startDrag = (e: PointerEvent, f: any, index: number) => {
    if (e.button !== 0 || activeDef() || session() || renaming() !== null || filter().trim() || mode() !== 'part') return;
    const row = e.currentTarget as HTMLElement;
    const y0 = e.clientY;
    let on = false;
    const move = (ev: PointerEvent) => {
      if (!on && Math.abs(ev.clientY - y0) < 5) return;
      if (!on) {
        on = true;
        row.setPointerCapture(ev.pointerId);
        document.body.classList.add('dragging-feature');
      }
      const rows = [...list.querySelectorAll<HTMLElement>('.feature-row[data-index]')];
      // The gap above the first row whose middle is below the pointer, or else the one after the last.
      let to = Number(rows[rows.length - 1]?.dataset.index ?? index) + 1;
      for (const r of rows) {
        const b = r.getBoundingClientRect();
        if (ev.clientY < b.top + b.height / 2) { to = Number(r.dataset.index); break; }
      }
      setDrag({ id: f.id, from: index, to });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.classList.remove('dragging-feature');
      const d = drag();
      setDrag(null);
      if (!on || !d) return;
      justDragged = true;
      setTimeout(() => { justDragged = false; }, 0);
      // Taken out from above the gap, everything below it moves up one.
      const position = d.to > d.from ? d.to - 1 : d.to;
      if (position !== d.from) moveFeature(d.id, position).catch(fail);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  /** Where the line goes: above the row at the gap, or below the last row. */
  const dropAbove = (index: number) => { const d = drag(); return !!d && d.to === index && d.to !== d.from && d.to !== d.from + 1; };
  const dropBelow = (index: number) => {
    const d = drag();
    const rows = shown();
    return !!d && index === rows[rows.length - 1]?.index && d.to === index + 1 && d.to !== d.from + 1;
  };
  // Each row stays while its feature is there, and reads what it shows anew. Made afresh with every rebuild, a row would be gone
  // from under a mouse button held down on it, and the click with it.
  type Row = { f: (typeof doc.features)[number]; index: number };
  const places = createMemo(() => new Map<number, Row>(doc.features.map((f, index) => [f.id, { f, index }])));
  let keptRows = new Map<number, Row>();
  const visible = createMemo(() => {
    const next = new Map<number, Row>();
    for (const f of doc.features) {
      if (isHidden(f)) continue;
      let last = { f, index: 0 };
      const now = () => (last = places().get(f.id) ?? last);
      next.set(f.id, keptRows.get(f.id) ?? { get f() { return now().f; }, get index() { return now().index; } });
    }
    keptRows = next;
    return [...next.values()];
  });
  const shown = createMemo(() => {
    const q = filter().trim().toLowerCase();
    return q ? visible().filter(({ f }) => `${f.name} ${f.type} ${f.shape ?? ''}`.toLowerCase().includes(q)) : visible();
  });
  const stepOf = (id: number) => doc.steps.find((s) => s.id === id);
  const rolledBack = (i: number) => doc.rollback !== null && i > doc.rollback;

  /** The bar is drawn after a different row each time it moves, so it has to take the keyboard's focus back. */
  const focusBar = () => list.querySelector<HTMLElement>('.rollback')?.focus();

  /** Moves the bar one step you can see, passing over the hidden sketches between features. */
  const stepBar = async (by: 1 | -1) => {
    const rows = visible().map((v) => v.index);
    const here = doc.rollback ?? rows[rows.length - 1];
    const next = rows[rows.filter((i) => i <= here).length - 1 + by];
    if (next === undefined) return;
    await setRollback(next === rows[rows.length - 1] ? null : next);
    focusBar();
  };

  const dragBar = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const bar = e.currentTarget as HTMLElement;
    bar.focus();
    bar.setPointerCapture(e.pointerId);
    let last: number | null | undefined;
    const move = (ev: PointerEvent) => {
      const rows = [...list.querySelectorAll<HTMLElement>('[data-index]')];
      let target: number | null = null;
      for (const r of rows) {
        const b = r.getBoundingClientRect();
        if (ev.clientY > b.top + b.height / 2) target = Number(r.dataset.index);
      }
      const end = rows.length && target === Number(rows[rows.length - 1].dataset.index);
      const value = end || target === null ? (target === null ? 0 : null) : target;
      if (value !== last) {
        last = value;
        void setRollback(value);
      }
    };
    const up = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', up);
      focusBar();
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
  };

  const showBarAfter = (i: number) => !filter().trim() && (doc.rollback === null ? !doc.features.slice(i + 1).some((f) => !isHidden(f)) : doc.rollback === i);

  followSelection();
  // What's clicked in the view is brought into sight here.
  createEffect(on(madeSelected, (ids) => { if (ids.length) requestAnimationFrame(() => document.querySelector(`.feature-list .feature-row[data-feature="${ids.at(-1)}"]`)?.scrollIntoView({ block: 'nearest' })); }, { defer: true }));

  // So is a feature that has just been made. Several at once are another tab or document.
  createEffect(on(() => [activeTabId(), doc.features.map((f) => f.id as number)] as const, ([tab, ids], was) => {
    const made = was && was[0] === tab ? ids.filter((id) => !was[1].includes(id)) : [];
    if (made.length === 1) requestAnimationFrame(() => document.querySelector(`.feature-list .feature-row[data-feature="${made[0]}"]`)?.scrollIntoView({ block: 'nearest' }));
  }));

  /** Its rows, for selecting several as in any list. */
  const picks: PickList = {
    rows: '.feature-list .feature-row[data-feature]',
    of: (row) => [row.dataset.feature!],
    selected: () => selectedFeatures().map(String),
    select: (ids) => batch(() => { clearSelection(); setSelectedFeatures(ids.map(Number)); }),
  };

  /** What Onshape has and isn't here, by the feature it would come after: the last one there is, where that's gone. */
  const missing = createMemo(() => {
    const out = new Map<number, Fault[]>(), ids = visible().map((r) => r.f.id as number), q = filter().trim().toLowerCase();
    for (const x of faults()) {
      if (x.after === undefined || (q && !x.name.toLowerCase().includes(q))) continue;
      const at = ids.includes(x.after) ? x.after : ids.filter((id) => id < x.after!).at(-1) ?? 0;
      out.set(at, [...(out.get(at) ?? []), x]);
    }
    return out;
  });
  const KINDS: Record<string, string> = { newSketch: 'sketch', extrude: 'extrude', revolve: 'revolve', loft: 'loft', sweep: 'sweep', fillet: 'fillet', chamfer: 'chamfer', shell: 'shell', hole: 'hole', cPlane: 'plane' };
  const ghosts = (after: number) => <Ghosts of={missing().get(after) ?? []} icon={(x) => KINDS[x.type ?? ''] ?? 'note'} menu={(e, items) => setMenu({ x: e.clientX, y: e.clientY, items })} settle={(l) => void settle(l)} />;

  const featureMenu = (f: any, index: number, x: number, y: number) => {
    // On one of several selected, it's for all of them.
    const several = selectedFeatures().includes(f.id) ? doc.features.filter((o) => selectedFeatures().includes(o.id)) : [];
    if (several.length > 1) {
      const ids = several.map((o) => o.id as number), off = several.every((o) => o.suppressed);
      return setMenu({
        x,
        y,
        items: [
          { label: `Turn ${off ? 'on' : 'off'} ${ids.length} features`, disabled: !!activeDef(), run: () => setSuppressed(ids, !off) },
          null,
          { label: `Delete ${ids.length} features`, keys: 'Delete', danger: true, disabled: !!activeDef(), run: () => deleteFeatures(ids).then(clearSelection) },
        ],
      });
    }
    setSelectedFeature(f.id);
    const frame = isPlaneFeature(f) ? planeFrame(f.id) : null;
    const planeItems: (MenuItem | null)[] = isPlaneFeature(f)
      ? [
        { label: 'New sketch', keys: keysOf('sketch'), disabled: !frame, run: () => startSketch(frame!, { on_plane: f.id }) },
        { label: 'Normal to plane', keys: keysOf('view.normal'), disabled: !frame, run: () => normalTo(frame!) },
        { label: hiddenPlanes().includes(f.id) ? 'Show plane' : 'Hide plane', run: () => setPlanesHidden([f.id], !hiddenPlanes().includes(f.id)) },
        null,
      ]
      : [];
    setMenu({
      x,
      y,
      items: [
        ...planeItems,
        { label: 'Edit', keys: 'Enter', run: () => open(f) },
        { label: 'Rename', run: () => setRenaming(f.id) },
        { label: f.suppressed ? 'Turn on' : 'Turn off', run: () => setSuppressed([f.id], !f.suppressed) },
        { label: 'Roll to here', run: () => setRollback(index) },
        noteItem([{ of: f.id }]),
        ...(faults().some((x) => x.id === f.id) ? [{ label: 'Checked, take the sign off', run: () => settle(faults().filter((x) => x.id === f.id)) }] : []),
        null,
        { label: 'Delete', keys: 'Delete', danger: true, run: () => deleteFeatures([f.id]) },
      ],
    });
  };

  return (
    <section class="panel features" aria-label="Features">
      <h2>Features ({visible().length})</h2>
      <FaultLine faults={faults()} thing={['feature', 'features']} list={() => list} />
      <div class="filter">
        <input value={filter()} placeholder="Filter by name or type" aria-label="Filter features" spellcheck={false} onInput={(e) => setFilter(e.currentTarget.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { setFilter(''); e.currentTarget.blur(); } }} />
      </div>
      <div class="feature-list" ref={list} data-testid="history">
        <DefaultGeometry openMenu={setMenu} />
        {ghosts(0)}
        <For each={shown()}>
          {(item) => {
            const step = () => stepOf(item.f.id);
            return (
              <>
                <div
                  class="feature-row"
                  data-index={item.index}
                  data-feature={item.f.id}
                  classList={{ dragging: drag()?.id === item.f.id, 'drop-above': dropAbove(item.index), 'drop-below': dropBelow(item.index), selected: pickKind() === 'features' ? featurePicks().includes(item.f.id) : pickTakesPlanes() && isPlaneFeature(item.f) ? refPicked(item.f.id) : selectedFeatures().includes(item.f.id) || madeSelected().includes(item.f.id) || (takesRegions() && regionPicksShown().some((r) => r.sketch === item.f.id)), failed: step()?.state === 'failed', off: !!item.f.suppressed || rolledBack(item.index) }}
                  tabIndex={0}
                  data-tip={rowTip(item.f.id, step())}
                  onPointerDown={(e) => startDrag(e, item.f, item.index)}
                  onClick={(e) => {
                    if (justDragged) return;
                    // With a dialog waiting for regions, a sketch in the list brings all of its regions.
                    if (takesRegions() && isSketchFeature(item.f) && item.index < pickLimit()) return pickWholeSketch(item.f.id);
                    if (takesSketchPoints() && isSketchFeature(item.f) && item.index < pickLimit()) return pickSketchPoints(item.f.id);
                    // A mirror or pattern waiting for features takes them from the list, as in Onshape.
                    if (pickKind() === 'features' && !(pickTakesPlanes() && isPlaneFeature(item.f))) return pickFeature(item.f.id);
                    // So does a box waiting for a plane, from the planes before the feature.
                    if (pickTakesPlanes() && isPlaneFeature(item.f)) {
                      if (quadPickable(FEATURE_QUAD + item.f.id)) pickRef(item.f.id);
                      return;
                    }
                    // Waiting for a plane to sketch on, a plane feature is one.
                    if (mode() === 'pick-plane' && isPlaneFeature(item.f)) {
                      const frame = planeFrame(item.f.id);
                      if (!frame) return;
                      setMode('part');
                      setHoverPlane(null);
                      startSketch(frame, { on_plane: item.f.id });
                      return;
                    }
                    clickRow(picks, e);
                  }}
                  onPointerEnter={() => { setHoveredFeature(item.f.id); if (isPlaneFeature(item.f)) setHoverPlane(FEATURE_QUAD + item.f.id); }}
                  onPointerLeave={() => { setHoveredFeature(null); if (isPlaneFeature(item.f)) setHoverPlane(null); }}
                  onDblClick={(e) => {
                    if (e.shiftKey || e.ctrlKey || e.metaKey) return;
                    // The two clicks of this have already chosen the sketch for the waiting dialog.
                    if (pickKind() === 'features' && featurePickable(item.f.id)) return;
                    if (pickTakesPlanes() && isPlaneFeature(item.f)) return;
                    if (!((takesRegions() || takesSketchPoints()) && isSketchFeature(item.f) && item.index < pickLimit())) void open(item.f);
                  }}
                  onKeyDown={(e) => {
                    if (!activeDef() && mode() === 'part' && keyInList(picks, e)) return;
                    // With a dialog open, it does what a click would.
                    if (e.key === 'Enter') { e.stopPropagation(); if (activeDef()) e.currentTarget.click(); else void open(item.f); }
                    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
                      e.preventDefault();
                      const b = e.currentTarget.getBoundingClientRect();
                      featureMenu(item.f, item.index, b.left + 24, b.bottom);
                    }
                  }}
                  onContextMenu={(e) => { e.preventDefault(); featureMenu(item.f, item.index, e.clientX, e.clientY); }}
                >
                  <Icon name={iconForFeature(item.f)} />
                  <Show when={renaming() === item.f.id} fallback={<span class="feature-name">{item.f.name}</span>}>
                    <input
                      class="feature-rename"
                      value={item.f.name}
                      aria-label="Feature name"
                      spellcheck={false}
                      ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
                      onClick={(e) => e.stopPropagation()}
                      onDblClick={(e) => e.stopPropagation()}
                      onBlur={(e) => {
                        const name = e.currentTarget.value.trim();
                        setRenaming(null);
                        if (name && name !== item.f.name) commit('feature_rename', { id: item.f.id, name }).catch(fail);
                      }}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') e.currentTarget.blur();
                        if (e.key === 'Escape') { e.currentTarget.value = item.f.name; e.currentTarget.blur(); }
                      }}
                    />
                  </Show>
                  <RemarkSign on={{ of: item.f.id }} />
                  <FaultSign of={faults().filter((x) => x.id === item.f.id)} />
                  <Show when={step()?.state === 'failed'}><span class="feature-warn" aria-label="Failed"><Icon name="warn" size={14} /></span></Show>
                  <Show when={step()?.state === 'blocked'}><span class="feature-note" aria-label="Not built" data-testid="feature-blocked"><Icon name="warn" size={14} /></span></Show>
                  <Show when={step()?.idle}><span class="feature-note" aria-label="Changes nothing" data-testid="feature-idle"><Icon name="warn" size={14} /></span></Show>
                  <Show when={step()?.state !== 'failed' && !step()?.idle && step()?.notes?.length}><span class="feature-note" aria-label="Has notes" data-testid="feature-note"><Icon name="note" size={14} /></span></Show>
                  <Show when={isPlaneFeature(item.f)}><Eye hidden={hiddenPlanes().includes(item.f.id)} name={item.f.name} toggle={() => void setPlanesHidden([item.f.id], !hiddenPlanes().includes(item.f.id)).catch(fail)} /></Show>
                  <Show when={isSketchFeature(item.f) && !item.f.suppressed}><Eye hidden={!sketchShown(item.f.id)} quiet={!hiddenSketchIds().includes(item.f.id)} name={item.f.name} toggle={() => void setSketchShown(item.f.id, !sketchShown(item.f.id)).catch(fail)} /></Show>
                </div>
                <Show when={showBarAfter(item.index)}>
                  <div class="rollback" role="slider" aria-label="Rollback position" aria-valuenow={item.index} aria-valuemin={0} aria-valuemax={doc.features.length - 1} tabIndex={0} data-tip="Drag to see the part at an earlier step. New features go in here." data-keys="↑ ↓" onPointerDown={dragBar} onKeyDown={(e) => {
                    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                    e.preventDefault();
                    e.stopPropagation();
                    void stepBar(e.key === 'ArrowUp' ? -1 : 1);
                  }} onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ x: e.clientX, y: e.clientY, items: [{ label: 'Roll to end', disabled: doc.rollback === null, run: () => setRollback(null) }] });
                  }} />
                </Show>
                {ghosts(item.f.id)}
              </>
            );
          }}
        </For>
      </div>
      <Show when={menu()}>{(m) => <ContextMenu {...m()} close={() => setMenu(null)} />}</Show>
    </section>
  );
}

export { AssemblyPanels } from '../assembly/ui';

export function Parts() {
  const [menu, setMenu] = createSignal<Menu | null>(null);
  const parts = () => mesh()?.parts ?? [];
  const selectPart = (i: number) => {
    selectParts([i]);
  };
  const selectParts = (at: number[]) => batch(() => {
    clearSelection();
    setSelectedParts(at);
    setSelection({ faces: at.flatMap((i) => parts()[i]?.faces ?? []), edges: [] });
  });
  const picks: PickList = {
    rows: '.parts .geo-row[data-part]',
    of: (row) => [row.dataset.part!],
    selected: () => selectedParts().map(String),
    select: (ids) => selectParts(ids.map(Number)),
  };
  // Each row stays while its part keeps its name and place, so a change to a model of thousands of parts redraws only
  // the rows that changed, not every one.
  type Item = { p: { name: string; sheet: boolean }; i: number };
  let kept = new Map<string, Item>();
  const listed = createMemo(() => {
    const next = new Map<string, Item>();
    const out = parts().map((p, i) => {
      const key = `${i} ${p.name} ${p.sheet}`;
      const item = kept.get(key) ?? { p, i };
      next.set(key, item);
      return item;
    });
    kept = next;
    return out;
  });
  /** Solids, then surfaces, as Onshape lists them, each with its place in the kernel's list for selecting and hiding. */
  // What's only apart until it's joined to one of them isn't a part to choose.
  const solids = createMemo(() => { const lent = lentColor(); return listed().filter((x) => !x.p.sheet && !(lent && madeBy(x.p.name, lent.feature))); });
  const sheets = createMemo(() => listed().filter((x) => x.p.sheet));
  const group = (sheet: boolean) => (sheet ? sheets() : solids());
  const tints = createMemo(() => tintsOf(parts()));
  const row = (item: { p: { name: string; sheet: boolean }; i: number }) => {
    const name = () => partLabel(parts(), item.p.name, partLooks());
    const differs = () => faults().filter((x) => x.body === item.p.name);
    const hidden = () => hiddenParts().has(item.i);
    const color = () => partLooks()[item.p.name]?.color ?? tints().get(item.p.name);
    const busy = () => !!activeDef() || !!session();
    const sheetMetal = () => sheetParts().some((x) => x.body === item.p.name);
    const rename = (text: string) => {
      setRenamingPart(null);
      const next = text.trim();
      // Clearing the name, or giving it the default one, goes back to the default.
      const plain = partLabel(parts(), item.p.name);
      if (next === name()) return;
      setPartLook(item.p.name, { name: next === plain ? '' : next }).catch(fail);
    };
    return (
      <div
        class="geo-row"
        classList={{ selected: pickTakesParts() ? partPicked(item.p.name) : selectedParts().includes(item.i), off: hidden() }}
        data-part={item.i}
        data-body={item.p.name}
        tabIndex={0}
        onClick={(e) => (pickTakesParts() ? pickPart(item.p.name) : clickRow(picks, e))}
        onKeyDown={(e) => { if (!pickTakesParts()) keyInList(picks, e); }}
        onDblClick={() => { if (!busy()) setRenamingPart(item.p.name); }}
        onContextMenu={(e) => {
          e.preventDefault();
          const several = selectedParts().includes(item.i) ? [...selectedParts()] : [];
          if (several.length > 1 && !activeDef()) {
            const shown = several.some((i) => !hiddenParts().has(i)), n = several.length;
            return setMenu({
              x: e.clientX,
              y: e.clientY,
              items: [
                { label: `${shown ? 'Hide' : 'Show'} ${n} parts`, run: () => setHiddenParts(new Set(shown ? [...hiddenParts(), ...several] : [...hiddenParts()].filter((i) => !several.includes(i)))) },
                { label: 'Hide other parts', disabled: parts().length === n, run: () => setHiddenParts(new Set(parts().map((_, i) => i).filter((i) => !several.includes(i)))) },
                { label: 'Show all parts', disabled: hiddenParts().size === 0, run: showAllParts },
                { label: 'Material and mass…', run: () => setMassOpen(true) },
                null,
                ...exportItems(several.map((i) => parts()[i])),
                null,
                { label: `Delete ${n} parts`, keys: 'Delete', danger: true, disabled: busy(), run: () => deleteParts(several.map((i) => parts()[i].name)).then(clearSelection) },
              ],
            });
          }
          if (!activeDef()) selectPart(item.i);
          setMenu({
            x: e.clientX,
            y: e.clientY,
            items: [
              { label: 'Rename', disabled: busy(), run: () => setRenamingPart(item.p.name) },
              {
                label: 'Edit appearance…',
                disabled: busy(),
                // Selected, its faces would be tinted orange, and the color being tried wouldn't show as it is.
                run: () => { clearSelection(); setSelectedPart(null); setAppearanceFor(item.p.name); },
              },
              noteItem([{ body: item.p.name }]),
              ...(item.p.sheet ? [] : [{ label: 'Material and mass…', run: () => { selectPart(item.i); setMassOpen(true); } }]),
              null,
              ...(sheetMetal() ? [
                { label: 'Show flat pattern', run: () => { setFlatBody(item.p.name); setFlatOpen(true); } },
                { label: 'Export flat pattern as DXF', run: () => { setFlatBody(item.p.name); void exportFlatDxf(); } },
                null,
              ] : []),
              ...exportItems([item.p]),
              null,
              ...(differs().length ? [{ label: 'Checked, take the sign off', run: () => settle(differs()) }] : []),
              { label: hidden() ? 'Show part' : 'Hide part', run: () => togglePart(item.i) },
              { label: 'Hide other parts', disabled: parts().length < 2, run: () => setHiddenParts(new Set(parts().map((_, i) => i).filter((i) => i !== item.i))) },
              { label: 'Show all parts', disabled: hiddenParts().size === 0, run: showAllParts },
              { label: 'Delete part', disabled: busy(), run: () => void startFeature('delete-bodies') },
            ],
          });
        }}
      >
        <span class="part-icon" style={color() ? { '--part-color': color() } : undefined} classList={{ tinted: !!color() }}>
          <Icon name={item.p.sheet ? 'fill' : sheetMetal() ? 'sheet-metal' : 'part'} />
        </span>
        <Show when={renamingPart() === item.p.name} fallback={<span class="feature-name">{name()}</span>}>
          <input
            class="feature-rename"
            value={name()}
            aria-label="Part name"
            spellcheck={false}
            ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
            onClick={(e) => e.stopPropagation()}
            onDblClick={(e) => e.stopPropagation()}
            onBlur={(e) => rename(e.currentTarget.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') { e.currentTarget.value = name(); e.currentTarget.blur(); }
            }}
          />
        </Show>
        <RemarkSign on={{ body: item.p.name }} />
        <FaultSign of={differs()} />
        <Eye hidden={hidden()} name={name()} toggle={() => togglePart(item.i)} />
      </div>
    );
  };
  return (
    <section class="panel parts" aria-label="Parts">
      <h2>Parts ({group(false).length})</h2>
      <div class="parts-list">
        <For each={group(false)}>{row}</For>
      </div>
      <Show when={group(true).length > 0}>
        <h2 class="subhead">Surfaces ({group(true).length})</h2>
        <div class="parts-list">
          <For each={group(true)}>{row}</For>
        </div>
      </Show>
      <Show when={menu()}>{(m) => <ContextMenu {...m()} close={() => setMenu(null)} />}</Show>
    </section>
  );
}

export const shortNumber = (n: number) => Number(n.toFixed(3));
/** A dialog or a sketch has names and values in it that a change of names would pass by. */
export const midway = () => !!activeDef() || !!session();

/** Right-clicking a variable, for what its row has no room to name. */
function variableMenu(items: () => (MenuItem | null)[]) {
  const [menu, setMenu] = createSignal<Menu | null>(null);
  return {
    open: (e: MouseEvent) => { e.preventDefault(); if (!menu()) setMenu({ x: e.clientX, y: e.clientY, items: items() }); },
    // Outside the list, or the list below it would show over it.
    view: () => <Show when={menu()}>{(m) => <Portal><ContextMenu {...m()} close={() => setMenu(null)} /></Portal>}</Show>,
  };
}
const previewItem = (name: string, disabled = false): MenuItem => ({ label: 'Preview other values', command: 'preview', disabled: disabled || inDrawing(), run: () => openPreview(name) });

const usesItem = (scope: Scope, name: string): MenuItem => ({ label: 'Where it’s used', command: 'uses', run: () => openUses(scope, name) });

/** What can be done with a variable, for its menu here and in the view of all of them. Only a shared one can be renamed. */
export function variableItems(scope: Scope, name: string, does: { rename: () => void; uses?: () => void; place?: string }): (MenuItem | null)[] {
  const uses = usesItem(scope, name);
  if (does.uses) uses.run = does.uses;
  return [
    // Where a Part Studio has its own one of this name, a shared one changes nothing there.
    previewItem(name, scope === 'shared' && !notStudio() && !isShared(name)),
    uses,
    null,
    ...placeItems(scope, name, midway(), does.place),
    null,
    scope === 'shared' ? { label: 'Rename', disabled: midway(), run: does.rename } : { label: sharedByName(name) ? 'Use the shared one instead' : 'Share with every Part Studio', disabled: midway(), run: () => shareVariable(name).catch(fail) },
    { label: 'Remove', run: () => removeVariable(scope, name).catch(fail) },
  ];
}
/** Renames a shared one, and the panel of its uses goes with it. */
export const renameShared = (from: string, to: string) => changeShared({ rename: { from, to } }).then(() => { pickRenamed(from, to); setUsesShown((s) => (s?.scope === 'shared' && s.name === from ? { ...s, name: to } : s)); });
/** Where a name is used, in a few words. */
export function sharedWhere(name: string) {
  const list = sharedUsers(name), by = variablesUsing(name);
  return [list.length ? `Used in ${list.join(', ')}` : '', by.length ? `${list.length ? 'used' : 'Used'} by ${by.join(', ')}` : ''].filter(Boolean).join(', ') || 'Not used yet';
}
const usesButton = (scope: Scope, name: () => string) => <button class="row-more variable-uses" aria-label={`Where ${name()} is used`} data-tip="Where it’s used" onClick={() => openUses(scope, name())}><Icon name="search" size={13} /></button>;

/** Says all of a name there isn't room for. The tools beside it are there by now, and take some. */
const cutOff = (e: PointerEvent & { currentTarget: HTMLElement }) => (e.currentTarget.scrollWidth > e.currentTarget.clientWidth ? e.currentTarget.textContent?.trim() ?? '' : '');

/** Says all of an expression there isn't room for. */
const tellAll = (e: PointerEvent & { currentTarget: HTMLInputElement }) => {
  const el = e.currentTarget;
  if (el.scrollWidth > el.clientWidth && document.activeElement !== el) el.dataset.tip = el.value; else el.dataset.tip = '';
};

/** A variable of the whole document's. Its name is changed with a double-click, as a feature's is. */
function SharedRow(props: { v: Shared }) {
  const [renaming, setRenaming] = createSignal(false);
  const [users, setUsers] = createSignal('');
  const set = (box: HTMLInputElement) => {
    const value = numberOr(box.value);
    if (value === '' || value === props.v.value) return;
    setVariable('shared', props.v.name, value).catch((e) => {
      box.value = String(props.v.value);
      fail(e);
    });
  };
  const rename = (text: string) => {
    if (!renaming()) return;
    setRenaming(false);
    const to = text.trim();
    if (to && to !== props.v.name) renameShared(props.v.name, to).catch(fail);
  };
  const remove = () => void removeVariable('shared', props.v.name).catch(fail);
  const menu = variableMenu(() => severalFor('shared', props.v.name) ?? variableItems('shared', props.v.name, { rename: () => setRenaming(true) }));
  return (
    <div class="variable-row" data-shared={props.v.name} onContextMenu={menu.open}>
      {menu.view()}
      <div class="variable-head">
      <Show
        when={renaming()}
        fallback={
          <span
            class="variable-name"
            data-tip={users()}
            onPointerEnter={(e) => { const all = cutOff(e); setUsers((all ? `${all}\n` : '') + sharedWhere(props.v.name)); }}
            onDblClick={() => { if (!midway()) setRenaming(true); }}
          >
            {props.v.name}
          </span>
        }
      >
        <input
          class="feature-rename"
          value={props.v.name}
          aria-label="Variable name"
          spellcheck={false}
          ref={(el) => queueMicrotask(() => { el.focus(); el.select(); })}
          onBlur={(e) => rename(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') setRenaming(false);
          }}
        />
      </Show>
      {usesButton('shared', () => props.v.name)}
      </div>
      <input
        class="variable-value"
        classList={{ plain: typeof props.v.value !== 'string' }}
        data-tip="" onPointerEnter={tellAll}
        value={String(props.v.value)}
        aria-label={`Value of the shared ${props.v.name}`}
        data-names={props.v.name}
        onChange={(e) => set(e.currentTarget)}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); e.stopPropagation(); }}
      />
      <Show when={typeof props.v.value === 'string'}><span class="variable-computed">{shortNumber(props.v.now)}</span></Show>
      <button class="row-more" aria-label={`Remove the shared ${props.v.name}`} data-tip="Remove" onClick={remove}><Icon name="minus" size={13} /></button>
    </div>
  );
}

/** Two boxes for a new variable: Enter goes from its name to its value, then adds it and is ready for the next. With nothing typed, Enter closes them, as Esc does. */
export function NewVariable(props: { what: string; add: (name: string, value: number | string) => Promise<unknown>; close: () => void }) {
  let nameEl!: HTMLInputElement;
  let valueEl!: HTMLInputElement;
  const key = (next: () => void) => (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') props.close();
    if (e.key === 'Enter') next();
  };
  const add = () => {
    const name = nameEl.value.trim();
    const value = numberOr(valueEl.value);
    if (!name || value === '') return (name ? valueEl : nameEl).focus();
    const typed = valueEl.value;
    props.add(name, value).then(() => {
      // Unless the next was begun while this one was added.
      if (nameEl.value.trim() !== name || valueEl.value !== typed) return;
      nameEl.value = valueEl.value = '';
      nameEl.focus();
      row.scrollIntoView({ block: 'nearest' });
    }).catch(fail);
  };
  let row!: HTMLDivElement;
  return (
    <div class="variable-row adding" ref={row}>
      <input ref={(el) => { nameEl = el; queueMicrotask(() => el.focus()); }} placeholder="width" aria-label={`New ${props.what} name`} onKeyDown={key(() => (nameEl.value.trim() ? valueEl.focus() : props.close()))} />
      <input ref={valueEl} data-names="" placeholder="40" aria-label={`New ${props.what} value`} onKeyDown={key(add)} />
    </div>
  );
}

function VariableRow(props: { name: string; value: number | string }) {
  const computed = () => doc.env[props.name];
  const set = (box: HTMLInputElement) => {
    const value = numberOr(box.value);
    if (value === '' || value === props.value) return;
    setVariable('own', props.name, value).catch((e) => {
      if (e instanceof StillOpening) box.value = String(props.value);
      fail(e);
    });
  };
  const share = () => void shareVariable(props.name).catch(fail);
  const remove = () => void removeVariable('own', props.name).catch(fail);
  const [whole, setWhole] = createSignal('');
  const menu = variableMenu(() => severalFor('own', props.name) ?? variableItems('own', props.name, { rename: () => {} }));
  return (
    <div class="variable-row" data-variable={props.name} onContextMenu={menu.open}>
      {menu.view()}
      <div class="variable-head">
      <span class="variable-name" data-tip={whole()} onPointerEnter={(e) => setWhole(cutOff(e))}>{props.name}</span>
      {usesButton('own', () => props.name)}
      <Show when={sharedByName(props.name)}>
        {(v) => <span class="variable-own" data-testid="variable-own" data-tip={`This Part Studio’s own ${props.name}, used here in place of the shared one, which is ${shortNumber(v().now)}`}><Icon name="note" size={14} /></span>}
      </Show>
      <Show
        when={sharedByName(props.name)}
        fallback={<button class="row-more variable-share" aria-label={`Share ${props.name}`} data-tip="Share with every Part Studio" disabled={midway()} onClick={share}><Icon name="share" size={14} /></button>}
      >
        <button class="row-more variable-share" aria-label={`Use the shared ${props.name}`} data-tip="Use the shared one instead" disabled={midway()} onClick={share}><Icon name="share" size={14} /></button>
      </Show>
      </div>
      <input class="variable-value" classList={{ plain: typeof props.value !== 'string' }} data-tip="" onPointerEnter={tellAll} value={String(props.value)} aria-label={`Value of ${props.name}`} data-names={props.name} onChange={(e) => set(e.currentTarget)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); e.stopPropagation(); }} />
      <Show when={typeof props.value === 'string'}><span class="variable-computed">{computed() === undefined ? '' : shortNumber(computed())}</span></Show>
      <button class="row-more" aria-label={`Remove ${props.name}`} data-tip="Remove" onClick={remove}><Icon name="minus" size={13} /></button>
    </div>
  );
}

/** The Part Studio's configurations: a button with what can be done with them, and the list to choose one from. */
export function configurationTools() {
  const [naming, setNaming] = createSignal(false);
  const [menu, setMenu] = createSignal<Menu | null>(null);
  const active = () => activeConfiguration();
  /** Whether the variables still have the values of the configuration chosen. */
  const changed = () => {
    const c = configurations().find((x) => x.name === active());
    return !!c && Object.entries(c.values).some(([k, v]) => !isShared(k) && String(doc.parameters.find((p) => p.name === k)?.value) !== String(v));
  };
  const more = (e: MouseEvent) => {
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({
      x: b.left,
      y: b.bottom + 2,
      items: [
        { label: 'Save values as a configuration…', disabled: !ownParameters().length, run: () => setNaming(true) },
        { label: active() ? `Update ${active()} with these values` : 'Update configuration', disabled: !active() || !changed(), run: () => void saveConfiguration(active()!).catch(fail) },
        null,
        { label: active() ? `Delete ${active()}` : 'Delete configuration', danger: true, disabled: !active(), run: () => void deleteConfiguration(active()!).catch(fail) },
      ],
    });
  };
  return {
    button: () => (
      <>
        <button class="mini" aria-label="Configurations" data-tip="Configurations" onClick={more} data-testid="configurations"><Icon name="caret" size={13} /></button>
        <Show when={menu()}>{(m) => <ContextMenu {...m()} close={() => setMenu(null)} />}</Show>
      </>
    ),
    list: () => (
      <>
        <Show when={configurations().length}>
          <label class="config-row">
            <span>Configuration</span>
            <select class="select" data-testid="configuration" value={active() ?? ''} onChange={(e) => void applyConfiguration(e.currentTarget.value).catch(fail)}>
              <Show when={!active()}><option value="" selected>Choose one</option></Show>
              <For each={configurations()}>{(c) => <option value={c.name} selected={c.name === active()}>{c.name}{c.name === active() && changed() ? ' (changed)' : ''}</option>}</For>
            </select>
          </label>
        </Show>
        <Show when={naming()}>
          <div class="variable-row adding">
            <input
              placeholder="Configuration name"
              aria-label="Configuration name"
              ref={(el) => queueMicrotask(() => el.focus())}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') setNaming(false);
                if (e.key === 'Enter') {
                  const name = e.currentTarget.value.trim();
                  if (name) saveConfiguration(name).then(() => setNaming(false)).catch(fail);
                }
              }}
              onBlur={() => setNaming(false)}
            />
          </div>
        </Show>
      </>
    ),
  };
}

export function Variables() {
  const [adding, setAdding] = createSignal(false);
  const conf = configurationTools();
  return (
    <section class="panel variables" aria-label="Variables">
      <h2>
        Variables ({ownParameters().length})
        <span class="panel-tools">
          <button class="mini" aria-label="Variable studio" data-tip="Open in the whole view" onClick={() => openStudio('own')} data-testid="studio-own"><Icon name="variables" size={14} /></button>
          <Show when={ownParameters().length}><button class="mini" aria-label="Preview other values" data-tip="Preview other values" onClick={() => openPreview()} data-testid="preview-own"><Icon name="preview" size={13} /></button></Show>
          {conf.button()}
          <button class="mini" aria-label="New folder for variables" data-tip="New folder" disabled={midway()} onClick={() => newFolder('own')} data-testid="own-folder"><Icon name="folder" size={14} /></button>
          <button class="mini" aria-label="Add a variable" data-tip="Add a variable" onClick={() => { setAdding(false); setAdding(true); }}><Icon name="plus" size={13} /></button>
        </span>
      </h2>
      {conf.list()}
      <VariableTree scope="own" worked={ownParameters().some((p) => typeof p.value === 'string')} locked={midway} row={(name) => <VariableRow name={name} value={doc.parameters.find((p) => p.name === name)?.value ?? ''} />} />
      <Show when={adding()}><NewVariable what="variable" add={(name, value) => addVariable('own', name, value)} close={() => setAdding(false)} /></Show>
    </section>
  );
}

/** Beside an assembly or a drawing the list is folded away until it's wanted, as it can be longer than all else there. */
const SHARED_OPEN = 'schmishape.shared-open';
const [sharedOpen, putSharedOpen] = createSignal((() => { try { return sessionStorage.getItem(SHARED_OPEN) === 'yes'; } catch { return false; } })());
/** Kept while the window is open, as restoring a version opens the page anew. */
export const setSharedOpen = (open: boolean) => {
  putSharedOpen(open);
  try { sessionStorage.setItem(SHARED_OPEN, open ? 'yes' : 'no'); } catch { /* It's folded again then. */ }
};
function sharedRow(name: string) {
  const v = createMemo<Shared>((was) => sharedByName(name) ?? was, sharedByName(name)!);
  return <SharedRow v={v()} />;
}
function SharedList(props: { folds?: boolean }) {
  const open = () => !props.folds || sharedOpen();
  const [adding, setAdding] = createSignal(false);
  return (
    <>
      <h2 classList={{ subhead: !!props.folds }}>
        Shared ({shared().length})
        <span class="panel-tools">
          <Show when={props.folds}><button class="mini" classList={{ shut: !open() }} aria-expanded={open()} aria-label={open() ? 'Hide shared variables' : 'Show shared variables'} data-tip={open() ? 'Hide' : 'Show'} data-testid="shared-toggle" onClick={() => setSharedOpen(!open())}><Icon name="caret" size={13} /></button></Show>
          <button class="mini" aria-label="Variable studio of the shared ones" data-tip="Open in the whole view" onClick={() => openStudio('shared')} data-testid="studio-shared"><Icon name="variables" size={14} /></button>
          <Show when={shared().length && !inDrawing()}><button class="mini" aria-label="Preview other values of shared variables" data-tip="Preview other values" onClick={() => openPreview()} data-testid="preview-shared"><Icon name="preview" size={13} /></button></Show>
          <button class="mini" aria-label="New folder for shared variables" data-tip="New folder" disabled={midway()} onClick={() => { setSharedOpen(true); newFolder('shared'); }} data-testid="shared-folder"><Icon name="folder" size={14} /></button>
          <button class="mini" aria-label="Add a shared variable" data-tip="Add a variable for every Part Studio" onClick={() => { setSharedOpen(true); setAdding(false); setAdding(true); }}><Icon name="plus" size={13} /></button>
        </span>
      </h2>
      <Show when={open()}><VariableTree scope="shared" worked={shared().some((v) => typeof v.value === 'string')} locked={midway} row={sharedRow} /></Show>
      <Show when={adding()}><NewVariable what="shared variable" add={(name, value) => addVariable('shared', name, value)} close={() => setAdding(false)} /></Show>
    </>
  );
}

/** The shared variables. Beside an assembly or a drawing, which have none of their own, they're folded away at first. */
export const SharedVariables = (props: { folds?: boolean }) => <section class="panel variables" aria-label="Shared variables"><SharedList folds={props.folds} /></section>;
