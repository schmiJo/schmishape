import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { activeDef } from '../features/dialog';
import { measure, type MeasureRow } from '../features/measure';
import type { V3 } from '../viewport/math';
import { edgeList, faceList, mesh } from '../store/doc';
import { distanceBetween } from '../assembly/report';
import { asm, selectedInstances } from '../assembly/store';
import { activeTab, notStudio } from '../store/tabs';
import { mode, selectedParts, selection } from '../store/ui';

/** The line a measured distance runs along, for the view to draw. */
export const [measureLine, setMeasureLine] = createSignal<[V3, V3] | null>(null);

const amount = (x: number) => String(Number(x.toFixed(4)));

/** Onshape's measurements in the corner of the view, for the faces, edges and points selected, or how far apart two parts of an assembly are. */
export function MeasureBox() {
  const [rows, setRows] = createSignal<MeasureRow[]>([]);
  createEffect(() => {
    const two = notStudio() && activeTab()?.kind === 'assembly' ? selectedInstances() : [];
    if (two.length === 2) {
      asm();
      setMeasureLine(null);
      let live = true;
      // Once they stand still, as each step of a drag moves them.
      const later = setTimeout(() => void distanceBetween(two[0], two[1]).then((d) => {
        if (!live) return;
        if (typeof d === 'string') return void setRows([]);
        setRows([{ label: 'Distance', value: d.exact ? `${amount(d.distance)} mm` : `${amount(d.atLeast)} to ${amount(d.distance)} mm`, now: d.distance, unit: ' mm' }]);
        setMeasureLine(d.distance > 0 ? [d.from, d.to] : null);
      }, () => live && setRows([])), 250);
      setRows([]);
      onCleanup(() => { live = false; clearTimeout(later); });
      return;
    }
    const sel = selection();
    mesh();
    if (activeDef() || mode() !== 'part' || notStudio() || selectedParts().length > 0 || (!sel.faces.length && !sel.edges.length && !sel.points?.length)) {
      setRows([]);
      setMeasureLine(null);
      return;
    }
    let live = true;
    onCleanup(() => { live = false; });
    void Promise.all([faceList(), edgeList()]).then(([faces, edges]) => {
      if (!live) return;
      const m = measure(sel.faces.map((i) => faces[i]).filter(Boolean), sel.edges.map((i) => edges[i]).filter(Boolean), sel.points?.map((p) => p.at));
      setRows(m.rows);
      setMeasureLine(m.line);
    });
  });
  return (
    <Show when={rows().length}>
      <dl class="measure" data-testid="measure" aria-label="Measurements">
        <For each={rows()}>{(r) => <><dt>{r.label}</dt><dd>{r.value}</dd></>}</For>
      </dl>
    </Show>
  );
}
