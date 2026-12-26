import { loadsOpen } from '../assembly/holding';
import { simulating } from '../assembly/motion';
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { command } from '../commands';
import { activeDef } from '../features/dialog';
import { cancelSketch, finishSketch, session } from '../sketch/controller';
import type { SketchSession, Tool } from '../sketch/session';
import { heldTwice } from '../sketch/session';
import { MATE_TYPES } from '../assembly/model';
import { AssemblyStatus } from '../assembly/ui';
import { report } from '../assembly/report';
import { doc } from '../store/doc';
import { inAssembly, inDrawing } from '../store/tabs';
import { DrawingTools } from '../drawing/ui';
import { flatOpen } from '../store/sheetmetal';
import { section } from '../store/section';
import { massOpen } from './MassPanel';
import { printOpen } from '../print/check';
import { snapsOn, toggleSnaps } from '../store/ui';
import { closeOnEscape } from './ContextMenu';
import { Icon } from './icons';

/** A finished sketch nothing has used yet: the obvious next step is to extrude it. */
function sketchWaiting() {
  const last = doc.features[doc.features.length - 1];
  return !!last && last.type === 'constrained_sketch' && !activeDef();
}

/** With `held`, a button that shows something stays pressed in while it's on show. */
function ToolButton(props: { id: string; held?: () => boolean }) {
  const c = command(props.id);
  return (
    <button class="tool" classList={{ suggested: props.id === 'extrude' && sketchWaiting(), held: !!props.held?.() }} aria-pressed={props.held ? props.held() : undefined} aria-label={c.title} data-tip={c.title} data-keys={c.keys} disabled={c.enabled ? !c.enabled() : false} onClick={() => void c.run()} data-command={c.id}>
      <Icon name={c.icon} />
    </button>
  );
}

type SketchTool = { tool: Tool; icon: string; label: string; key: string };
const DRAW_TOOLS: SketchTool[] = [
  { tool: 'line', icon: 'line', label: 'Line', key: 'L' },
  { tool: 'rect', icon: 'rect', label: 'Corner rectangle', key: 'G' },
  { tool: 'rect-center', icon: 'rect-center', label: 'Center rectangle', key: 'R' },
  { tool: 'circle', icon: 'circle', label: 'Center circle', key: 'C' },
  { tool: 'circle-3pt', icon: 'circle-3pt', label: '3-point circle', key: 'Shift C' },
  { tool: 'arc', icon: 'arc', label: '3-point arc', key: 'A' },
  { tool: 'arc-center', icon: 'arc-center', label: 'Center arc', key: '' },
  { tool: 'arc-tangent', icon: 'arc-tangent', label: 'Tangent arc', key: 'Shift A' },
  { tool: 'slot', icon: 'slot', label: 'Straight slot', key: '' },
  { tool: 'polygon', icon: 'polygon', label: 'Inscribed polygon', key: 'Shift P' },
  { tool: 'spline', icon: 'spline', label: 'Spline', key: 'S' },
  { tool: 'point', icon: 'point', label: 'Point', key: 'Shift S' },
  { tool: 'text', icon: 'text', label: 'Text', key: '' },
];
const EDIT_TOOLS: SketchTool[] = [
  { tool: 'trim', icon: 'trim', label: 'Trim', key: 'M' },
  { tool: 'extend', icon: 'extend', label: 'Extend', key: 'X' },
  { tool: 'sketch-fillet', icon: 'sketch-fillet', label: 'Round a corner', key: 'Shift F' },
  { tool: 'offset', icon: 'sketch-offset', label: 'Offset', key: 'O' },
  { tool: 'mirror', icon: 'mirror', label: 'Mirror', key: '' },
  { tool: 'sketch-linear', icon: 'sketch-linear', label: 'Linear pattern', key: '' },
  { tool: 'sketch-circular', icon: 'sketch-circular', label: 'Circular pattern', key: '' },
];

export const CONSTRAINTS: { type: string; icon: string; label: string; key?: string }[] = [
  { type: 'coincident', icon: 'coincident', label: 'Coincident', key: 'I' },
  { type: 'horizontal', icon: 'horizontal', label: 'Horizontal', key: 'H' },
  { type: 'vertical', icon: 'vertical', label: 'Vertical', key: 'V' },
  { type: 'parallel', icon: 'parallel', label: 'Parallel', key: 'B' },
  { type: 'perpendicular', icon: 'perpendicular', label: 'Perpendicular', key: 'Shift L' },
  { type: 'equal', icon: 'equal', label: 'Equal', key: 'E' },
  { type: 'tangent', icon: 'tangent', label: 'Tangent', key: 'T' },
  { type: 'concentric', icon: 'concentric', label: 'Concentric', key: 'Shift O' },
  { type: 'midpoint', icon: 'midpoint', label: 'Midpoint', key: 'Shift M' },
  { type: 'symmetric', icon: 'symmetric', label: 'Symmetric', key: 'Shift Q' },
  { type: 'fix', icon: 'fix', label: 'Fix in place', key: 'Shift J' },
];

function SketchStatus(props: { session: SketchSession }) {
  const status = () => {
    const a = props.session.analysis[0]();
    if (heldTwice(a).length) return { text: 'More constraints than it needs', tone: 'warn' };
    if (!props.session.data.entities.length) return { text: 'Start drawing', tone: '' };
    if (a.dof === 0) return { text: 'Fully defined', tone: 'done' };
    return { text: `${a.dof} ${a.dof === 1 ? 'freedom' : 'freedoms'} left`, tone: '' };
  };
  return <div class="sketch-status" classList={{ done: status().tone === 'done', warn: status().tone === 'warn' }} data-testid="sketch-status">{status().text}</div>;
}

function SketchTools(props: { session: SketchSession }) {
  const s = () => props.session;
  const toolButton = (t: SketchTool) => (
    <button class="tool" classList={{ on: s().tool[0]() === t.tool && !s().constraintTool[0]() }} aria-label={t.label} data-tip={t.label} data-keys={t.key} aria-pressed={s().tool[0]() === t.tool && !s().constraintTool[0]()} onClick={() => s().setTool(t.tool)} data-tool={t.tool}>
      <Icon name={t.icon} />
    </button>
  );
  return (
    <>
      <div class="tool-row">
        <div class="tool-group" role="toolbar" aria-label="Select">{toolButton({ tool: 'select', icon: 'select', label: 'Select', key: 'Esc' })}</div>
        <div class="tool-group" role="toolbar" aria-label="Drawing tools"><For each={DRAW_TOOLS}>{toolButton}</For></div>
        <div class="tool-group" role="toolbar" aria-label="Editing tools">
          <For each={EDIT_TOOLS}>{toolButton}</For>
          <button class="tool" classList={{ held: s().constructing[0]() }} aria-label="Construction geometry" aria-pressed={s().constructing[0]()} data-tip={s().picks().edges.length ? 'Make the selection construction geometry' : 'Draw construction geometry'} data-keys="Q" onClick={() => s().toggleConstruction()} data-tool="construction">
            <Icon name="construction" />
          </button>
          <button class="tool" aria-label="Use" data-tip="Use: bring the selected part edges into the sketch, still following the part" data-keys="U" classList={{ off: !s().canUse() }} onClick={() => s().useSelection()} data-tool="use">
            <Icon name="use" />
          </button>
          {toolButton({ tool: 'dimension', icon: 'dimension', label: 'Dimension', key: 'D' })}
        </div>
      </div>
      <div class="tool-row">
        <div class="tool-group" role="toolbar" aria-label="Constraints">
          <For each={CONSTRAINTS}>
            {(c) => (
              <button class="tool" classList={{ on: s().constraintTool[0]() === c.type }} aria-label={c.label} aria-pressed={s().constraintTool[0]() === c.type} data-tip={c.label} data-keys={c.key} onClick={() => s().useConstraint(c.type)} data-constraint={c.type}>
                <Icon name={c.icon} />
              </button>
            )}
          </For>
        </div>
        <div class="tool-group" role="toolbar" aria-label="Snapping">
          <button class="tool" classList={{ held: snapsOn() }} aria-label="Snapping" aria-pressed={snapsOn()} data-tip={snapsOn() ? 'Snapping is on. Click to draw freely, or hold Shift for a moment' : 'Snapping is off. Click to turn it on'} data-keys="M" onClick={toggleSnaps} data-testid="snap-toggle">
            <Icon name="snap" />
          </button>
        </div>
        <div class="tool-end">
          <SketchStatus session={s()} />
          <button class="btn" onClick={cancelSketch} data-testid="sketch-cancel">Discard</button>
          <button class="btn primary" onClick={() => void finishSketch()} data-tip="Finish sketch" data-keys="Ctrl Enter" data-testid="sketch-done">Finish sketch</button>
        </div>
      </div>
    </>
  );
}

interface ToolGroup { label: string; ids: string[] }
const PART_GROUPS: ToolGroup[] = [
  { label: 'Sketch and planes', ids: ['sketch', 'plane'] },
  { label: 'Make solids', ids: ['extrude', 'revolve', 'sweep', 'loft', 'helix', 'gear'] },
  { label: 'Edges and faces', ids: ['fillet', 'chamfer', 'draft', 'rib', 'shell', 'hole'] },
  { label: 'Faces', ids: ['offset', 'thicken', 'delete-face', 'copy-faces'] },
  { label: 'Copy and move', ids: ['mirror', 'pattern-linear', 'pattern-circular', 'transform'] },
  { label: 'Parts', ids: ['boolean', 'split', 'delete-bodies'] },
  { label: 'Surfaces', ids: ['fill', 'sew', 'trim-surface'] },
  { label: 'Trim and extend surfaces', ids: ['mutual-trim', 'extend-surface'] },
  { label: 'Sheet metal', ids: ['sheet-metal', 'convert', 'flange', 'hem', 'tab', 'bend', 'join', 'rip', 'flat-pattern'] },
  { label: 'Inspect', ids: ['view.section', 'mass', 'print'] },
];
/** Tools that show something stay pressed in while it's on show. */
const HELD: Record<string, () => boolean> = { 'flat-pattern': flatOpen, 'view.section': () => !!section(), mass: massOpen, print: () => printOpen() };

/**
 * A row of tool groups. Groups that don't fit go, from the end, into a menu at the end of the row,
 * so no tool is ever out of reach.
 */
function ToolRow(props: { label: string; groups: ToolGroup[] }) {
  let row!: HTMLDivElement;
  const [fits, setFits] = createSignal(props.groups.length);
  const [menuAt, setMenuAt] = createSignal<{ x: number; bottom: number } | null>(null);
  let widths: number[] = [];
  const holder = () => row.closest<HTMLElement>('.toolbar-place')!;
  const measure = () => {
    const els = [...row.querySelectorAll<HTMLElement>(':scope > [data-tools]')];
    // Widths are taken once, with every group on show, since a hidden one has none.
    if (!widths.length) widths = els.map((e) => e.offsetWidth);
    // The bar is only as wide as its tools, so the room is what holds the bar, less the bar's own edges.
    const room = holder().clientWidth - 10;
    const more = 36;
    let used = 0;
    let n = 0;
    for (const w of widths) {
      const last = n === widths.length - 1;
      if (used + w + (last ? 0 : more) > room) break;
      used += w;
      n++;
    }
    setFits(n);
  };
  onMount(() => {
    const ro = new ResizeObserver(() => measure());
    ro.observe(holder());
    // A tab opened and left at once takes the bar away before it's measured.
    const first = requestAnimationFrame(measure);
    onCleanup(() => { ro.disconnect(); cancelAnimationFrame(first); });
  });
  const hidden = () => props.groups.slice(fits());
  let moreButton!: HTMLButtonElement;
  closeOnEscape(() => !!menuAt(), () => setMenuAt(null));
  return (
    <div class="tools" role="toolbar" aria-label={props.label} ref={row}>
      <For each={props.groups}>
        {(g, i) => (
          <div class="tool-group" data-tools role="group" aria-label={g.label} style={i() >= fits() ? { display: 'none' } : undefined}>
            <For each={g.ids}>{(id) => <ToolButton id={id} held={HELD[id]} />}</For>
          </div>
        )}
      </For>
      <Show when={hidden().length}>
        <div class="tool-group">
          <button
            ref={moreButton}
            class="tool"
            aria-label="More tools"
            data-tip="More tools"
            aria-haspopup="menu"
            aria-expanded={!!menuAt()}
            data-testid="more-tools"
            onClick={() => { const b = moreButton.getBoundingClientRect(); setMenuAt(menuAt() ? null : { x: Math.min(b.left, window.innerWidth - 230), bottom: window.innerHeight - b.top + 8 }); }}
          >
            <Icon name="caret" />
          </button>
        </div>
      </Show>
      <Show when={menuAt()}>
        {(at) => (
          <>
            <div class="menu-scrim" onPointerDown={() => setMenuAt(null)} />
            <div class="menu" role="menu" style={{ left: `${at().x}px`, bottom: `${at().bottom}px`, 'max-height': `calc(100vh - ${at().bottom + 8}px)` }}>
              <For each={hidden()}>
                {(g, i) => (
                  <>
                    <Show when={i() > 0}><div class="menu-rule" role="separator" /></Show>
                    <div class="menu-heading">{g.label}</div>
                    <For each={g.ids.map(command)}>
                      {(c) => (
                        <button role="menuitem" disabled={c.enabled ? !c.enabled() : false} onClick={() => { setMenuAt(null); void c.run(); }} data-command={c.id}>
                          <span class="menu-label"><Icon name={c.icon} /><span class="menu-tool-name">{c.title}</span></span>
                          <Show when={c.keys}><kbd>{c.keys}</kbd></Show>
                        </button>
                      )}
                    </For>
                  </>
                )}
              </For>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}

/** The tools for what's open: a part, a sketch, an assembly or a drawing. One bar, at the bottom of the view. */
export function ToolBar() {
  return (
    <div class="toolbar-place">
      <div class="toolbar" classList={{ sketching: !!session() }} data-testid="toolbar">
        <Show when={session()} keyed fallback={inDrawing() ? <DrawingTools /> : inAssembly() ? (
          <div class="tools" role="toolbar" aria-label="Assembly tools">
            <div class="tool-group"><ToolButton id="asm.insert" /><ToolButton id="asm.standard" /></div>
            <div class="tool-group"><For each={MATE_TYPES}>{(t) => <ToolButton id={`asm.mate.${t}`} />}</For><ToolButton id="asm.relation" /><ToolButton id="asm.group" /></div>
            <div class="tool-group"><ToolButton id="asm.pattern.linear" /><ToolButton id="asm.pattern.circular" /><ToolButton id="asm.replicate" /></div>
            <div class="tool-group"><ToolButton id="asm.explode" /><ToolButton id="asm.position" /></div>
            <div class="tool-group"><ToolButton id="asm.parts" held={() => report() === 'parts'} /><ToolButton id="asm.interference" held={() => report() === 'interference'} /><ToolButton id="print" held={printOpen} /></div>
            <div class="tool-group"><ToolButton id="asm.simulate" held={simulating} /><ToolButton id="asm.loads" held={loadsOpen} /></div>
            <AssemblyStatus />
          </div>
        ) : (
          <ToolRow label="Modelling tools" groups={PART_GROUPS} />
        )}>
          {(active) => <div class="tools sketch-tools"><SketchTools session={active} /></div>}
        </Show>
      </div>
    </div>
  );
}
