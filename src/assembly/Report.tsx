import { createEffect, For, on, Show } from 'solid-js';
import { fmtNum } from '../features/words';
import { Icon } from '../ui/icons';
import { asm, selectInstances } from './store';
import { checkInterference, clashes, clashesStale, partsRows, readPartsList, report, reportBusy, savePartsCsv, setReport, unchecked } from './report';

const grams = (g: number) => (g >= 1000 ? `${fmtNum(g / 1000)} kg` : `${fmtNum(g)} g`);

/** How many of each part there are, as Onshape's bill of materials says, with the mass of those that have a material. */
function PartsList() {
  // Only what it's made of matters here, so dragging a part about doesn't ask the kernel again.
  createEffect(on(() => JSON.stringify([asm().instances.map((i) => [i.tab, i.body]), asm().patterns, asm().replicates]), () => void readPartsList()));
  const known = () => partsRows().filter((r) => r.mass !== null);
  const total = () => known().reduce((t, r) => t + r.mass! * r.count, 0);
  return (
    <div class="mass-body">
      <Show when={partsRows().length} fallback={<p class="flat-empty">Insert parts and they’re listed here.</p>}>
        <table class="report-table" data-testid="parts-list">
          <thead><tr><th scope="col">Part</th><th scope="col">Qty</th><th scope="col">Material</th><th scope="col">Mass</th></tr></thead>
          <tbody>
            <For each={partsRows()}>
              {(r) => (
                <tr>
                  <td><span class="report-name" data-tip={r.studio}>{r.name}</span></td>
                  <td>{r.count}</td>
                  <td>{r.material ?? '–'}</td>
                  <td data-tip={r.mass !== null && r.count > 1 ? `${grams(r.mass)} each` : undefined}>{r.mass === null ? '–' : grams(r.mass * r.count)}</td>
                </tr>
              )}
            </For>
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td><td>{partsRows().reduce((t, r) => t + r.count, 0)}</td><td />
              <td data-testid="parts-mass">{known().length ? grams(total()) : '–'}</td>
            </tr>
          </tfoot>
        </table>
        <Show when={known().length < partsRows().length}>
          <p class="report-note">{known().length ? 'The total leaves out parts with no material.' : 'Give parts a material in their Part Studio, under Mass properties, to see what they weigh.'}</p>
        </Show>
        <button class="btn" data-testid="parts-csv" onClick={() => void savePartsCsv()}>Save as CSV</button>
      </Show>
    </div>
  );
}

function Interference() {
  return (
    <div class="mass-body">
      <Show when={!reportBusy()} fallback={<p class="report-note">Checking every pair of parts…</p>}>
        <Show when={clashes()}>
          {(c) => (
            <>
              <Show when={unchecked().length}>
                <p class="report-warn" role="status" data-testid="unchecked">{unchecked().length === 1 ? 'One pair couldn’t be checked, so it may run into each other.' : `${unchecked().length} pairs couldn’t be checked, so they may run into each other.`}</p>
              </Show>
              <Show when={c().list.length} fallback={<p class="report-note" data-testid="no-clashes">No parts run into each other.</p>}>
                <table class="report-table" data-testid="clashes">
                  <thead><tr><th scope="col">Parts</th><th scope="col">Shared</th></tr></thead>
                  <tbody>
                    <For each={c().list}>
                      {(x) => (
                        <tr>
                          <td><button class="report-pair" onClick={() => selectInstances([...new Set(x.instances)])}>{x.a}<br />{x.b}</button></td>
                          <td data-tip={x.why}>{x.volume === null ? 'Not checked' : `${fmtNum(x.volume)} mm³`}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </Show>
              <Show when={asm().instances.some((i) => i.hidden)}><p class="report-note">Hidden parts aren’t checked.</p></Show>
              <Show when={clashesStale()}><p class="report-note">Parts have moved since this was checked.</p></Show>
            </>
          )}
        </Show>
        <button class="btn" data-testid="check-again" onClick={() => void checkInterference()}>{clashes() ? 'Check again' : 'Check'}</button>
      </Show>
    </div>
  );
}

export function ReportPanel() {
  const title = () => (report() === 'parts' ? 'Parts list' : 'Interference');
  return (
    <section class="mass-panel" aria-label={title()} data-testid="report-panel">
      <header class="flat-head">
        <h2>{title()}</h2>
        <button class="mini" aria-label={`Close ${title().toLowerCase()}`} data-tip="Close" onClick={() => setReport(null)}><Icon name="close" /></button>
      </header>
      <Show when={report() === 'parts'} fallback={<Interference />}><PartsList /></Show>
    </section>
  );
}
