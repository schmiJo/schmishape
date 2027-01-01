import { joining, takesSketchPoints } from '../features/dialog';
import { createEffect, createMemo, createSignal, onCleanup, Show } from 'solid-js';
import { busy, doc, lastTime, mesh, nearlyOpen, opens, type BodyInfo, stopEngine, volumeError, waiting, work } from '../store/doc';
import { reportBusy } from '../assembly/report';
import { travelling } from '../assembly/travel';
import { importRunning, progressWords } from '../store/imports';
import { glProblem, hiddenParts, hoverText, mode } from '../store/ui';
import { shownBox } from '../viewport/shown';
import type { V3 } from '../viewport/math';
import { session } from '../sketch/controller';
import { CONSTRAINT_NEEDS } from '../sketch/session';
import { asmHint } from '../assembly/interaction';
import { activeTabId, going, inAssembly, inDrawing, tabById } from '../store/tabs';
import { activeDef, dialogError, pickKind, regionsTakeFaces } from '../features/dialog';
import { bridgeState, claudeLeft, claudeOpen, deeds, deedWords, setClaudeOpen, working } from '../ai/bridge';
import { previewOpen } from '../preview/store';
import { mayComeBack, notNative } from '../engine/place';
import { slowerKernel } from '../store/kernel';
import { ChecksWord } from '../checks/ui';
import { Icon } from './icons';
import { keysOf } from '../shortcuts';

/** What would round to nothing is told by its first digits. */
const n = (v: number, digits = 2) => (v !== 0 && Math.abs(v) < 0.5 * 10 ** -digits ? v.toLocaleString('en', { maximumSignificantDigits: 2 }) : v.toLocaleString('en', { maximumFractionDigits: digits }));

function hint() {
  if (glProblem()) return '';
  const s = session();
  if (s) {
    const waiting = s.constraintTool[0]();
    if (waiting) return `${CONSTRAINT_NEEDS[waiting]}: click them, and it's added as soon as they fit. Part corners and edges count too. Esc stops.`;
    switch (s.tool[0]()) {
      case 'select': return 'Drag geometry or a dimension to move it, double-click a dimension to change it. Right-click for constraints and more.';
      case 'line': return 'Click to start, click to continue. Lines snap to right angles and show an icon. Hold Shift to ignore snaps. Esc ends the chain.';
      case 'rect': return 'Click one corner, then the other.';
      case 'rect-center': return 'Click the center, then a corner.';
      case 'circle': return 'Click the center, then the rim.';
      case 'circle-3pt': return 'Click three points the circle passes through.';
      case 'arc-tangent': return 'Click the end of a line or arc, then where the arc should finish.';
      case 'arc': return 'Click where it starts, where it ends, then a point it passes through.';
      case 'arc-center': return 'Click the center, then the start, then the end, going counter-clockwise.';
      case 'mirror': return s.mirrorLine[0]() === null ? 'Click the line to mirror about. Whatever was selected is mirrored as soon as it’s clicked.' : 'Click curves to mirror them about the line. Esc picks another line.';
      case 'slot': return 'Click one end of the slot’s centre line, then the other, then how wide it is.';
      case 'polygon': return `Click the center, then a corner. ${s.polygonSides[0]()} sides: + and − change it.`;
      case 'ellipse': return 'Click the center, then the end of its first radius, then how far its second one goes. Type a number to set the radii.';
      case 'spline': return 'Click points for the curve to pass through. Click the first point again to close it, or press Enter to finish.';
      case 'point': return 'Click to place a point.';
      case 'picture': {
        const t = s.pictures, marks = t.scaling[0]();
        if (marks) return marks.length < 2 ? 'Click two points in the picture whose real distance you know, the further apart the better. The wheel zooms in on them.' : 'Type how far apart the two points really are. Click again to pick others.';
        return t.list().length ? 'Drag the picture to move it, a corner to size it, the round handle to turn it. Esc, then draw over it.' : 'Choose a PNG, JPG or WebP picture, drop one on the view, or paste one.';
      }
      case 'text': return 'Click where the text starts, then type it. Shift Enter starts a new line; its height is a dimension.';
      case 'trim': return 'Click a piece of a curve to remove it, up to where it crosses something.';
      case 'sketch-fillet': return 'Click the corner where two lines meet, then type the radius.';
      case 'extend': return 'Click near the end of a line, an arc or a spline to carry it on to the first thing it meets.';
      case 'offset': return 'Click a curve or a part’s edge: everything joined to it end to end comes too. Then move to set how far and to which side, and click. Shift moves freely.';
      case 'sketch-linear':
      case 'sketch-circular': {
        const p = s.pattern[0]();
        if (s.pickingCenter[0]()) return 'Click the point to turn the copies about: the origin, a point, an end or a center.';
        if (!p?.ids.length) return 'Click the curves to copy, or select them first.';
        return `${p.count} in all: + and − change how many. Click more curves to add them, and press Enter to make the pattern.`;
      }
      case 'dimension': return 'Click something to see its size, pull it where you want it, and click. Click a second thing to measure between them. Part corners, edges and holes count too.';
      case 'use': return 'Click an edge of the part, a face for all of its edges, or a curve of another sketch to bring it in. It follows what it came from. Esc stops.';
    }
  }
  if (mode() === 'pick-plane') return '';
  if (previewOpen()) return 'A preview: nothing is changed until Apply. Esc leaves the model as it is.';
  if (inAssembly()) return asmHint();
  if (inDrawing()) return 'Wheel zooms, drag moves, double-click fits.';
  if (pickKind() === 'regions') return `Click ${regionsTakeFaces() ? 'a flat face or a region' : 'a region'} to add it or drop it, or a sketch in the list for all of it.`;
  if (pickKind() === 'sections') return 'Click profiles in the order the loft passes through them: regions in the view, or sketches in the list.';
  if (pickKind() === 'features') return 'Click a feature in the list, or a face it made in the view, to add it or drop it.';
  if (pickKind() === 'axis') return 'Click a line of the sketch to turn around it.';
  if (pickKind() === 'plane' || pickKind() === 'planes') return 'Click a plane or a flat face, in the view or in the list. Click it again to drop it.';
  if (takesSketchPoints()) return 'Click a flat face where a hole goes, something round for its centre, or a point of a sketch. Click one again to drop it.';
  if (pickKind() === 'point' || pickKind() === 'points') return 'Point at a corner of the part, a point of a sketch or the origin, and click when it’s ringed.';
  if (pickKind() === 'line') return 'Click a straight edge or a sketch line, or something round for its axis.';
  if (pickKind()) return 'Click to pick, click again to drop it, or drag a box.';
  if (activeDef()) return 'The preview updates as you type. Dimensions can be expressions, like width / 2.';
  // Said until there's a model: by then the mouse is known, and ? lists it all.
  return doc.solid ? '' : `Right drag rotates, middle drag pans, scroll zooms.${keysOf('shortcuts') ? ` ${keysOf('shortcuts')} for keys.` : ''}`;
}

/** In the corner of the view: what a click would do, how big the part is, and, on a card so it stands out, what failed or is running. */
export function Readout() {
  const [slow, setSlow] = createSignal(false);
  /** A tab that was clicked waits its turn among them, and is told by itself. */
  const changesWaiting = () => waiting() - (going() && going() !== activeTabId() ? 1 : 0);
  createEffect(() => {
    if (!busy()) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 700);
    onCleanup(() => clearTimeout(t));
  });
  /** The kernel builds the parts for itself before it can compare them, which is no rebuild of the document. */
  const checkingParts = () => !opens() && (reportBusy() || travelling() !== null);
  /** The numbers of what's on show: with parts hidden, those of the others together. Null with nothing to say them of. */
  const told = createMemo(() => {
    const s = doc.solid, m = mesh();
    if (!s) return null;
    const away = inAssembly() || !m ? [] : m.parts.filter((_, i) => hiddenParts().has(i)).map((p) => p.name);
    if (!away.length || !m) return { volume: s.volume, area: s.area, min: s.bounds_min, max: s.bounds_max, faces: s.faces, away: 0 };
    const left = m.parts.filter((p) => !away.includes(p.name)), box = shownBox(m);
    if (!box) return null;
    const of = left.map((p) => s.bodies?.find((b) => b.body === p.name)), all = of.every((b) => !!b) ? (of as BodyInfo[]) : null;
    const sum = (key: 'volume' | 'area') => all?.reduce((t, b) => t + (b[key] ?? 0), 0);
    const end = (key: 'box_min' | 'box_max', pick: (...v: number[]) => number) => [0, 1, 2].map((k) => pick(...all!.map((b) => b[key][k]))) as V3;
    return { volume: sum('volume'), area: sum('area'), min: all ? end('box_min', Math.min) : box.min, max: all ? end('box_max', Math.max) : box.max, faces: left.reduce((t, p) => t + p.faces.length, 0), away: away.length };
  });
  const without = () => { const k = told()?.away; return k ? `Without the ${k === 1 ? 'hidden part' : `${k} hidden parts`}` : undefined; };
  const size = () => { const s = told(); return s ? [0, 1, 2].map((i) => n(s.max[i] - s.min[i], 1)).join(' × ') : ''; };
  return (
    <footer class="readout" data-testid="status">
      {/* A dialog says itself what's wrong with its feature. */}
      <Show when={doc.failed && !(activeDef() && dialogError())}><span class="status-failed" title={doc.failed!}><Icon name="warn" size={13} />{doc.failed}</span></Show>
      <Show when={doc.solid && !doc.solid.valid}><span class="status-failed"><Icon name="warn" size={13} />This solid failed its checks</span></Show>
      <Show when={slow() || (lastTime() && !nearlyOpen()) || joining()}>
        <div class="status-busy">
        <Show when={lastTime() && !nearlyOpen()}>
          <p class="status-last" data-testid="last-time"><b>Its shape from last time.</b> You can look at it while it’s being opened, and change it after that.</p>
        </Show>
        <Show when={joining()}><span class="status-work" data-testid="status-joining">Joining {joining()}</span></Show>
        {/* A long rebuild says what it's on, as opening a document with a large import in it does. The import card says it for an import. */}
        <Show when={!importRunning() && (progressWords(work()) || lastTime())}>
          <span class="status-work" data-testid="status-work">
            <Show when={!checkingParts()}><span class="status-work-bar"><span style={{ width: `${work() && work()!.total > 0 ? (100 * work()!.done) / work()!.total : 0}%` }} /></span></Show>
            {[opens() ? 'Opening' : '', checkingParts() ? 'Checking whether parts run into each other' : progressWords(work())].filter(Boolean).join(' · ')}
          </span>
        </Show>
        {/* Clicks made meanwhile aren't lost: they wait their turn, and this says so. */}
        <Show when={slow() && changesWaiting() > 0}>
          <span class="status-waiting" data-testid="status-waiting">{changesWaiting() === 1 ? '1 change waiting' : `${changesWaiting()} changes waiting`}</span>
        </Show>
        {/* A change is finished before its tab is left, so the tab that was clicked waits for it. */}
        <Show when={slow() && !opens() && going() && going() !== activeTabId()}>
          <span class="status-waiting" data-testid="status-going">Then {tabById(going()!)?.name} opens</span>
        </Show>
          <button class="btn stop" disabled={!busy()} onClick={() => stopEngine()}><Icon name="stop" size={11} />{checkingParts() ? 'Stop' : 'Stop rebuild'}</button>
        </div>
      </Show>
      <span class="status-left">{hoverText() || hint()}</span>
      <span class="status-right">
        <ChecksWord />
        <Show when={slowerKernel()}>
          <span data-testid="status-kernel" data-tip={mayComeBack() ? 'The app’s own kernel couldn’t start while the computer was busy, so a slower one stands in. It changes back by itself.' : `The app’s own kernel isn’t used: ${notNative()}`}>Slower kernel</span>
        </Show>
        {/* Those of the model as it is, so not beside a preview of another. */}
        <Show when={doc.solid && !told() && !previewOpen()}><span data-testid="all-hidden">Every part is hidden</span></Show>
        <Show when={told() && !previewOpen()}>
          {/* Measured once the dialog is closed, so there's nothing to wait for while it's open. */}
          <Show when={!activeDef() || told()!.volume !== undefined}><span data-testid="volume" classList={{ 'status-rough': volumeError() !== null }} data-tip={volumeError() !== null ? `Only good to within ${n(volumeError()!)} mm³: an edge where faces meet nearly tangent can’t be traced closely enough to measure it` : without()}>
            <Show when={volumeError() !== null}><Icon name="warn" size={12} /></Show><b>{told()!.volume === undefined ? '…' : n(told()!.volume!)}</b>{volumeError() !== null ? ` ± ${n(volumeError()!)}` : ''} mm³
          </span></Show>
          <Show when={!activeDef() || told()!.area !== undefined}><span data-tip={without()}><b>{told()!.area === undefined ? '…' : n(told()!.area!)}</b> mm²</span></Show>
          <span data-testid="size" data-tip={without()}><b>{size()}</b> mm</span>
          <span><b>{told()!.faces}</b> faces</span>
        </Show>
        <Show when={!lastTime()}><span class="status-time">{doc.ms} ms</span></Show>
        <Show when={bridgeState() !== 'off'}>
          <button class="status-claude" classList={{ on: bridgeState() === 'connected', busy: working() }} data-testid="status-claude" data-tip={bridgeState() === 'connected' ? 'Claude Code is connected' : claudeLeft() ? 'Claude Code isn’t connected any more' : 'Waiting for Claude Code'} onClick={() => setClaudeOpen(!claudeOpen())}>
            {working() ? `Claude: ${deedWords(deeds().find((d) => d.state === 'running')!)}` : 'Claude'}
          </button>
        </Show>
      </span>
    </footer>
  );
}
