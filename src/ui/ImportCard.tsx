import { createEffect, createSignal, onCleanup, Show } from 'solid-js';
import { cancelImport, importFile, importStl } from '../files';
import { importJob, importRunning, progressWords, setImportJob, updateImport, type ImportJob } from '../store/imports';
import { UNITS, type Unit } from '../stl/prepare';
import { Icon } from './icons';

const size = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(bytes >= 1e7 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const TITLE: Record<ImportJob['stage'], string> = {
  reading: 'Importing',
  asking: 'Which unit is it in?',
  preparing: 'Importing',
  translating: 'Importing',
  drawing: 'Importing',
  done: 'Imported',
  failed: 'Couldn’t import',
  stopped: 'Import stopped',
};

const length = (mm: number) => (mm >= 1 ? mm.toLocaleString('en', { maximumFractionDigits: 1 }) : mm.toLocaleString('en', { maximumSignificantDigits: 2 }));

/** An STL file has only numbers, so it asks what they're in, and shows how large the part would be. */
function UnitQuestion(props: { look: NonNullable<ImportJob['look']>; unit: Unit }) {
  const all = Object.keys(UNITS) as Unit[];
  const step = (e: KeyboardEvent, by: number) => {
    e.preventDefault();
    updateImport({ unit: all[(all.indexOf(props.unit) + by + all.length) % all.length] });
  };
  return (
    <>
      <p class="import-note">STL files don’t say. {count(props.look.triangles, 'triangle')}.</p>
      <div class="import-units" role="radiogroup" aria-label="Unit" onKeyDown={(e) => { if (e.key === 'ArrowRight') step(e, 1); if (e.key === 'ArrowLeft') step(e, -1); }}>
        {all.map((u) => <button class="btn" role="radio" aria-checked={props.unit === u} data-unit={u} onClick={() => updateImport({ unit: u })}>{u}</button>)}
      </div>
      <p class="import-line" data-testid="import-measures">{props.look.size.map((x) => length(x * UNITS[props.unit])).join(' × ')} mm</p>
      <div class="import-actions">
        <button class="btn" onClick={cancelImport}>Cancel</button>
        <button class="btn primary" data-testid="import-go" ref={(el) => queueMicrotask(() => el.focus({ preventScroll: true }))} onClick={() => void importStl()}>Import</button>
      </div>
    </>
  );
}

/** What became of an STL file's mesh, and what can't be done with it. */
function MeshNotes(props: { mesh: NonNullable<ImportJob['mesh']>; gapsLeft: boolean }) {
  return (
    <div class="import-note" data-testid="import-mesh">
      {count(props.mesh.triangles, 'triangle')} made {count(props.mesh.faces, 'flat face')}. Round shapes stay made of flat pieces, so they have no radius or axis to pick.
      <Show when={props.mesh.filled}> {count(props.mesh.filled, 'small gap')} closed.</Show>
      <Show when={props.mesh.dropped}> {count(props.mesh.dropped, 'triangle')} left out, being empty, unreadable or there twice.</Show>
      <Show when={props.mesh.surfaces && !props.gapsLeft}> <b>{props.mesh.solids ? `${count(props.mesh.surfaces, 'piece')} with gaps came in as surfaces` : 'It has gaps, so it came in as a surface'}</b>, which can be shown, measured and moved, but not cut or joined. A mesh repair tool can close the gaps.</Show>
      <Show when={props.gapsLeft}> <b>{count(props.mesh.surfaces, 'piece')} with gaps couldn’t be brought in.</b> A mesh repair tool can close the gaps.</Show>
    </div>
  );
}

/**
 * How an import is going, as Onshape shows a translation: the file, a bar, what it's on and for how long, and a way to
 * stop it. When it's done it says what came in, and when it fails it says why, and stays until it's closed.
 */
export function ImportCard() {
  const [now, setNow] = createSignal(performance.now());
  createEffect(() => {
    if (!importRunning()) return;
    setNow(performance.now());
    const t = setInterval(() => setNow(performance.now()), 250);
    onCleanup(() => clearInterval(t));
  });
  // A finished import goes by itself after a moment, as a stopped one does. A failure waits to be read.
  createEffect(() => {
    const j = importJob();
    // One that left solids out stays, so what's missing can be read.
    if (!j || (j.stage !== 'done' && j.stage !== 'stopped') || j.leftOut?.length || j.gapsLeft || j.mesh?.surfaces) return;
    const t = setTimeout(() => setImportJob((x) => (x === j ? null : x)), j.stage === 'done' ? 5000 : 2500);
    onCleanup(() => clearTimeout(t));
  });

  /** What the kernel is on, in its own counts. */
  const kernelLine = (j: ImportJob) => {
    if (j.kernel?.stage === 'solids') return `Building the solids · ${j.kernel.done.toLocaleString()} of ${count(j.kernel.total, 'solid')}`;
    return (j.kernel && progressWords(j.kernel)) || `Translating the geometry${j.solids ? ` · ${count(j.solids, 'solid')}` : ''}`;
  };
  const line = (j: ImportJob) => {
    switch (j.stage) {
      case 'reading': return `Reading the file · ${Math.round(j.read * 100)}%`;
      case 'preparing': return `Putting flat areas together · ${count(j.look?.triangles ?? 0, 'triangle')}`;
      case 'translating': return kernelLine(j);
      case 'drawing': return 'Drawing the parts';
      case 'done': {
        const out = j.leftOut?.length ? `, ${count(j.leftOut.length, 'solid')} left out` : '';
        return `${count(j.parts ?? 0, 'part')} added in ${clock((j.ended ?? now()) - j.started)}${out}`;
      }
      case 'stopped': return 'Nothing was added.';
      default: return '';
    }
  };
  /** The bar, from what the kernel says. Before it has said anything about a file, a moving stripe. */
  const fraction = (j: ImportJob) => (j.stage === 'preparing' || j.stage === 'translating' && !j.kernel ? null : j.bar);

  return (
    <Show when={importJob()}>
      {(j) => (
        <section class="import-card" classList={{ failed: j().stage === 'failed' }} role="status" aria-live="polite" data-testid="import-card" data-stage={j().stage}>
          <header class="import-head">
            <Show when={j().stage === 'failed'} fallback={<Icon name={j().stage === 'done' ? 'check' : 'import'} size={14} />}>
              <Icon name="warn" size={14} />
            </Show>
            <h2>{TITLE[j().stage]}</h2>
            <Show when={importRunning()} fallback={<button class="mini" aria-label="Close" data-tip="Close" onClick={() => { cancelImport(); setImportJob(null); }}><Icon name="close" /></button>}>
              <span class="import-time" data-testid="import-time">{clock(now() - j().started)}</span>
            </Show>
          </header>
          <div class="import-body">
            <p class="import-file" title={j().name}>
              <span class="import-name">{j().name}</span>
              <span class="import-size">{size(j().bytes)}</span>
            </p>
            <Show when={j().stage === 'asking' && j().look}>{(look) => <UnitQuestion look={look()} unit={j().unit ?? 'mm'} />}</Show>
            <Show when={j().stage !== 'failed' && j().stage !== 'asking'}>
              <Show when={j().stage !== 'stopped'}>
                <div class="import-bar" classList={{ moving: fraction(j()) === null }} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fraction(j()) === null ? undefined : Math.round(fraction(j())! * 100)}>
                  <span style={{ width: fraction(j()) === null ? undefined : `${fraction(j())! * 100}%` }} />
                </div>
              </Show>
              <p class="import-line" data-testid="import-line">{line(j())}</p>
              <Show when={j().stage === 'translating' && j().bytes > 20e6 && now() - (j().translating ?? now()) > 8000}>
                <p class="import-note">A file this size can take a minute or two. You can still turn the view; changes wait until it’s in.</p>
              </Show>
              <Show when={j().stage === 'done' && j().leftOut?.length}>
                <details class="import-left" data-testid="import-left" open={j().leftOut!.length <= 3}>
                  <summary>Left out, and why</summary>
                  <ul>{j().leftOut!.map((n) => <li>{n}</li>)}</ul>
                  <p class="import-note">Exporting those parts again from their own program often repairs them.</p>
                </details>
              </Show>
              <Show when={j().stage === 'done' && j().mesh}>{(m) => <MeshNotes mesh={m()} gapsLeft={!!j().gapsLeft} />}</Show>
              <Show when={j().stage === 'done' && j().repaired?.length}>
                <p class="import-note" data-testid="import-repaired">{count(j().repaired!.length, 'solid')} had faces meeting at a single point, and came in with a corner for each.</p>
              </Show>
            </Show>
            <Show when={j().stage === 'failed'}>
              <p class="import-error" data-testid="import-error">{j().error}</p>
              <Show when={j().hint}><p class="import-note">{j().hint}</p></Show>
            </Show>
            <div class="import-actions">
              <Show when={importRunning()}>
                <button class="btn" data-testid="import-stop" onClick={cancelImport}>Stop</button>
              </Show>
              <Show when={j().stage === 'failed'}>
                <button class="btn" onClick={() => setImportJob(null)}>Close</button>
                <button class="btn primary" onClick={() => void importFile()}>Choose another file</button>
              </Show>
            </div>
          </div>
        </section>
      )}
    </Show>
  );
}
