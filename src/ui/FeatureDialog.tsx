import { createEffect, createMemo, createSignal, For, Index, Match, Show, Switch } from 'solid-js';
import { smoothOn, fieldProblem, takeTyped, namingOn, typeField, clearPlaces, removeFace, removeSection, regionsTakeFaces, setValueAt, acceptDialog, activatePick, activeDef, activePick, dialogBlocked, canonical, cancelDialog, escapeDialog, clearRegions, dialogBusy, dialogError, dialogIdle, dialogMissing, dialogName, editingId, hasLaterFeatures, merged, mergeChoices, nothingPicked, pickBase, removeRegions, setValue, showingFinal, toggleFinal, values, takesRegions } from '../features/dialog';
import { AXIS_CHOICES, axisJson, newStep, SINGLE_KINDS, type FieldDef, type HolePlace, type PathStep, type Section } from '../features/defs';
import { isAsk } from '../text/query';
import { edgeWords, facesPicked, lineWords, pathWords, planeWords, pointWords } from '../features/refs';
import { edgeWord, faceWord, fmtNum, partLabel } from '../features/words';
import { sameRegions, sketchLines, wholeSketch, type RegionPick } from '../sketch/regions';
import { addVariable } from '../store/varfolders';
import { namesIn } from '../store/variables';
import { toast } from '../store/ui';
import { doc, isHidden, isSketchFeature, namedValues, numberOr, partLooks, sketchRegions } from '../store/doc';
import { view } from '../viewport/instance';
import { DialogFrame } from './DialogFrame';
import { Icon } from './icons';

function ExprField(props: { field: FieldDef; off?: boolean }) {
  const key = props.field.key;
  const takes = () => (props.field.unit === 'mm' ? 'length' : props.field.unit === '°' ? 'angle' : undefined);
  const scrub = (e: PointerEvent) => {
    const start = Number(numberOr(String(values[key] ?? '')));
    if (props.off || !Number.isFinite(start) || String(values[key] ?? '').trim() === '') return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const step = props.field.scrub ?? 1;
    const move = (ev: PointerEvent) => {
      const v = start + Math.round((ev.clientX - x0) / 3) * step * (ev.shiftKey ? 0.1 : 1);
      setValue(key, String(Number(v.toFixed(3))));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  return (
    <div class="field" classList={{ off: props.off }}>
      <span class="field-label scrub" onPointerDown={scrub} data-tip={props.off ? undefined : 'Drag to change. Hold Shift for finer steps.'}>{props.field.label}</span>
      <div class="field-control">
        <label class="field-input">
          <input
            data-field={key}
            data-names=""
            aria-label={props.field.label}
            value={String(values[key] ?? '')}
            placeholder={props.field.blank}
            disabled={props.off}
            spellcheck={false}
            autocomplete="off"
            onInput={(e) => {
              const text = e.currentTarget.value;
              if (numberOr(text) !== '' || props.field.blank) typeField(key, text, takes(), () => setValue(key, text));
            }}
            onBlur={takeTyped}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') void acceptDialog();
              if (e.key === 'Escape') void escapeDialog();
            }}
          />
          <Show when={props.field.unit}><span class="unit">{props.field.unit}</span></Show>
        </label>
        <FlipButton field={props.field} off={props.off} />
      </div>
      <Show when={props.field.hint}><p class="field-hint wide">{props.field.hint}</p></Show>
      <Show when={fieldProblem()?.key === key}><p class="field-hint wide wrong" role="alert" data-testid="field-problem">{fieldProblem()!.why}</p></Show>
      <Show when={!props.off && missingName(values[key])}>{(name) => <MakeVariable name={name()} unit={props.field.unit} />}</Show>
    </div>
  );
}

/** A name in what's typed that no variable has, once the feature couldn't be built for it. */
function missingName(typed: unknown): string | undefined {
  const said = dialogError();
  if (!said || namingOn() || typeof typed !== 'string') return undefined;
  return namesIn(typed).find((n) => said.includes(`no variable named ${n}`) && !(n in namedValues()));
}

/** Makes the variable a field uses and there isn't yet, right below it. */
function MakeVariable(props: { name: string; unit?: string }) {
  let box!: HTMLInputElement;
  const make = () => {
    const value = numberOr(box.value);
    if (value === '') return box.focus();
    addVariable('own', props.name, value).catch((e) => toast((e as Error).message, 'error'));
  };
  return (
    <div class="make-variable" data-testid="make-variable">
      <span class="make-name" data-tip={props.name}>{props.name}</span>
      <span>=</span>
      <label class="field-input">
        <input
          ref={box}
          aria-label={`Value of the new variable ${props.name}`}
          spellcheck={false}
          autocomplete="off"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') make();
            if (e.key === 'Escape') void escapeDialog();
          }}
        />
        <Show when={props.unit}><span class="unit">{props.unit}</span></Show>
      </label>
      <button class="link" onClick={make}>Add variable</button>
    </div>
  );
}

/** The arrow beside a field that turns its direction round. */
function FlipButton(props: { field: FieldDef; off?: boolean }) {
  return (
    <Show when={props.field.flip}>
      {(f) => (
        <button
          class="field-flip"
          classList={{ on: !!values[f().key] }}
          disabled={props.off || f().disabled?.(values)}
          aria-label={f().label}
          aria-pressed={!!values[f().key]}
          data-tip={f().label}
          data-testid="flip-direction"
          onClick={() => setValue(f().key, !values[f().key])}
        >
          <Icon name="flip" />
        </button>
      )}
    </Show>
  );
}

function SelectField(props: { field: FieldDef; off?: boolean }) {
  return (
    <div class="field" classList={{ off: props.off }}>
      <span class="field-label">{props.field.label}</span>
      <div class="field-control">
        <select class="select" data-field={props.field.key} aria-label={props.field.label} disabled={props.off} value={String(values[props.field.key] ?? '')} onChange={(e) => setValue(props.field.key, e.currentTarget.value)}>
          <For each={props.field.options}>{(o) => <option value={o.value} disabled={o.disabled?.(values)} selected={values[props.field.key] === o.value}>{o.label}</option>}</For>
        </select>
        <FlipButton field={props.field} off={props.off} />
      </div>
    </div>
  );
}

function Segment(props: { field: FieldDef }) {
  return (
    <div class="field choice" classList={{ bare: props.field.bare }}>
      <Show when={!props.field.bare}><span class="field-label">{props.field.label}</span></Show>
      <div class="segment" role="radiogroup" aria-label={props.field.label}>
        <For each={props.field.options}>
          {(o) => (
            <button role="radio" aria-checked={values[props.field.key] === o.value} classList={{ on: values[props.field.key] === o.value }} disabled={o.disabled?.(values)} data-choice={`${props.field.key}:${o.value}`} onClick={() => setValue(props.field.key, o.value)}>{o.label}</button>
          )}
        </For>
      </div>
      <Show when={props.field.hint}><p class="field-hint wide">{props.field.hint}</p></Show>
    </div>
  );
}

function Tabs(props: { field: FieldDef }) {
  return (
    <div class="dialog-tabs" role="radiogroup" aria-label={props.field.label}>
      <For each={props.field.options}>
        {(o) => (
          <button role="radio" aria-checked={values[props.field.key] === o.value} classList={{ on: values[props.field.key] === o.value }} disabled={o.disabled?.(values)} onClick={() => setValue(props.field.key, o.value)}>{o.label}</button>
        )}
      </For>
    </div>
  );
}

function CheckField(props: { field: FieldDef; off?: boolean; changed?: (on: boolean) => void }) {
  const off = () => props.off || props.field.disabled?.(values);
  return (
    <label class="check" classList={{ off: off() }}>
      <input
        type="checkbox"
        data-field={props.field.key}
        checked={!!values[props.field.key]}
        disabled={off()}
        onChange={(e) => {
          setValue(props.field.key, e.currentTarget.checked);
          props.changed?.(e.currentTarget.checked);
        }}
      />
      <span>{props.field.label}</span>
    </label>
  );
}

/** A row that opens to more fields, as Onshape's have, and can have a checkbox that turns them on. */
function GroupField(props: { field: FieldDef; off?: boolean }) {
  const turnedOn = () => !props.field.checkable || (!!values[props.field.key] && !props.field.disabled?.(values));
  const [open, setOpen] = createSignal(props.field.checkable ? !!values[props.field.key] : !!props.field.opens?.(values));
  // A group ticked by what's read in, as when editing, opens to show it.
  createEffect(() => { if (props.field.checkable && values[props.field.key]) setOpen(true); });
  const shown = () => open() && !props.field.disabled?.(values);
  return (
    <div class="field-group" data-group={props.field.key}>
      <div class="group-head">
        <button class="dialog-caret" classList={{ closed: !shown() }} disabled={!!props.field.disabled?.(values)} aria-expanded={shown()} aria-label={`${shown() ? 'Hide' : 'Show'} ${props.field.label}`} onClick={() => setOpen(!open())}>
          <Icon name="caret" size={13} />
        </button>
        <Show when={props.field.checkable} fallback={<button class="group-title" onClick={() => setOpen(!open())}>{props.field.label}</button>}>
          <CheckField field={props.field} off={props.off} changed={setOpen} />
        </Show>
      </div>
      <Show when={shown()}>
        <div class="group-body"><FieldList fields={props.field.fields ?? []} off={props.off || !turnedOn()} /></div>
      </Show>
    </div>
  );
}

function SketchField(props: { field: FieldDef }) {
  const sketches = () => doc.features.filter((f) => isSketchFeature(f) && !isHidden(f));
  return (
    <>
      <label class="field">
        <span class="field-label">{props.field.label}</span>
        <select class="select" data-field={props.field.key} value={String(values[props.field.key] ?? '')} onChange={(e) => setValue(props.field.key, Number(e.currentTarget.value))}>
          {/* With none chosen yet, the first sketch would look chosen and choosing it would change nothing. */}
          <Show when={values[props.field.key] === null || values[props.field.key] === undefined}><option value="" selected disabled>Choose a sketch</option></Show>
          <For each={sketches()}>{(s) => <option value={String(s.id)} selected={values[props.field.key] === s.id}>{s.name}</option>}</For>
        </select>
      </label>
      <Show when={props.field.hint}><p class="field-hint">{props.field.hint}</p></Show>
    </>
  );
}

/** Several sketches, ticked in a list, such as a loft's guides. */
function SketchesField(props: { field: FieldDef }) {
  const sketches = () => doc.features.filter((f) => isSketchFeature(f) && !isHidden(f) && f.id !== editingId());
  const chosen = () => (values[props.field.key] ?? []) as number[];
  const toggle = (id: number) => setValue(props.field.key, chosen().includes(id) ? chosen().filter((x) => x !== id) : [...chosen(), id]);
  return (
    <>
      <div class="sketch-list" data-field={props.field.key}>
        <span class="field-label">{props.field.label}</span>
        <For each={sketches()} fallback={<p class="field-hint">There are no sketches.</p>}>
          {(s) => (
            <label class="sketch-pick">
              <input type="checkbox" checked={chosen().includes(s.id as number)} data-sketch={s.id} onChange={() => toggle(s.id as number)} />
              <span>{s.name}</span>
            </label>
          )}
        </For>
      </div>
      <Show when={props.field.hint}><p class="field-hint">{props.field.hint}</p></Show>
    </>
  );
}

interface PickRow { name: string; size: string; remove: () => void }

/** The tinted box from Onshape: what the field is for, then one row per thing picked, each with a way to drop it. */
function PickBox(props: { field: FieldDef; prompt: string; rows: PickRow[]; waiting: boolean; clear: () => void; /** What goes along with what's picked. */ also?: string }) {
  const active = () => activePick() === props.field.key;
  return (
    <>
      <div
        class="pick-box"
        classList={{ waiting: props.waiting, idle: !active() }}
        data-testid="pick-well"
        data-pick={props.field.key}
        aria-current={active() ? 'true' : undefined}
        onPointerDown={() => { if (!active()) activatePick(props.field.key); }}
      >
        <div class="pick-head">
          <span class="pick-label">{props.field.label}</span>
          <Show when={props.rows.length > 0}><button class="link" onClick={() => props.clear()}>Clear</button></Show>
        </div>
        <Show when={props.rows.length > 0} fallback={<div class="pick-prompt">{props.prompt}</div>}>
          <div class="pick-rows">
            <Index each={props.rows}>
              {(r) => (
                <div class="pick-row">
                  <span class="pick-name">{r().name}</span>
                  <Show when={r().size}><span class="pick-size">{r().size}</span></Show>
                  <button class="pick-remove" aria-label={`Remove ${r().name}`} data-tip="Remove" onClick={() => r().remove()}><Icon name="close" /></button>
                </div>
              )}
            </Index>
          </div>
        </Show>
        <Show when={props.also}><div class="pick-also" data-testid="pick-also">{props.also}</div></Show>
      </div>
      <Show when={props.field.hint}><p class="field-hint">{props.field.hint}</p></Show>
    </>
  );
}

const fmtPoint = (p?: number[]) => (p ? `(${p.map((c) => fmtNum(c)).join(', ')})` : '');

/** Edges, faces, a face, a part or parts, or a corner, picked from the model as it was before this feature. */
function PickField(props: { field: FieldDef }) {
  const key = props.field.key;
  const kind = props.field.kind;
  const raw = () => JSON.parse(JSON.stringify(values[key] ?? null));
  const list = (): any[] => (Array.isArray(raw()) ? raw() : raw() === null ? [] : [raw()]);
  const single = SINGLE_KINDS.has(kind);
  const without = (i: number) => setValue(key, single ? null : list().filter((_, at) => at !== i));
  const rows = createMemo<PickRow[]>(() => {
    const base = pickBase();
    return list().map((item, i) => {
      const remove = () => without(i);
      if (kind === 'edges') {
        return { ...edgeWords(item, base?.edges), remove };
      }
      if (kind === 'part' || kind === 'parts') return { name: base ? partLabel(base.mesh.parts, item, partLooks()) : item, size: '', remove };
      if (kind === 'features') return { name: doc.features.find((f) => f.id === item)?.name ?? `Feature ${item}`, size: '', remove };
      if (kind === 'vertex') return { name: 'Vertex', size: fmtPoint(item.near ?? item.point), remove };
      if (kind === 'plane' || kind === 'planes' || (kind === 'face' && typeof item !== 'string')) return { ...planeWords(item, base?.faces), remove };
      if (kind === 'face' && props.field.takesPlanes && ['top', 'front', 'right'].includes(item)) return { ...planeWords(item, base?.faces), remove };
      if (kind === 'point' || kind === 'points') {
        const words = pointWords(item, base?.faces, base?.edges);
        return { ...words, name: `${kind === 'points' ? `${i + 1}. ` : ''}${words.name}`, remove };
      }
      if (kind === 'line') return { ...lineWords(item, base?.faces, base?.edges), remove };
      if (kind === 'edge') return { ...edgeWords(item, base?.edges), remove };
      if (kind === 'path') return { ...pathWords(item, base?.edges), remove };
      // One name can cover several faces, such as a pattern's copies.
      const faces = base ? facesPicked(item, base.faces).map((n) => base.faces[n]) : [];
      if (faces.length > 1 && isAsk(item)) return { name: 'Faces', size: String(faces.length), remove };
      // What it is isn't known before the model is there, nor of one that's gone.
      return { name: faces.length ? faceWord(faces[0].surface) : 'Face', size: faces.length ? `${fmtNum(faces.reduce((t, f) => t + f.area, 0))} mm²` : '', remove };
    });
  });
  const many = props.field.max ? `${props.field.max} ` : '';
  const prompt = {
    edges: 'Click edges in the view', faces: 'Click faces in the view', face: props.field.takesPlanes ? 'Click a face or a plane' : 'Click a face in the view', part: 'Click a part in the view',
    parts: 'Click parts in the view', vertex: 'Click an edge near its end', features: 'Click features in the list, or a face they made',
    plane: 'Click a plane or a flat face, in the view or the list', planes: `Click ${many}planes or flat faces`, point: 'Click a corner, a sketch point or the origin',
    points: props.field.sketchOnly ? 'Click a flat face where a hole goes, something round for its centre, or sketch points' : `Click ${many}points: corners, sketch points or the origin`, line: 'Click an edge, a sketch line, or something round for its axis', edge: 'Click an edge in the view',
    path: props.field.sketchOnly ? 'Click a sketch’s curves' : 'Click a sketch’s curves, or a part’s edges',
  }[kind as string] ?? '';
  // A box that takes a set number says how many are still wanted.
  const waiting = () => rows().length < (props.field.max ?? 1);
  const also = () => { const n = key === 'edges' ? smoothOn().size : 0; return n ? `and ${n} ${n === 1 ? 'edge' : 'edges'} running on smoothly` : undefined; };
  return <PickBox field={props.field} prompt={prompt} rows={rows()} waiting={waiting()} clear={() => setValue(key, single ? null : [])} also={also()} />;
}

function RegionField(props: { field: FieldDef }) {
  const rows = createMemo<PickRow[]>(() => {
    if (nothingPicked()) return [];
    const base = pickBase();
    const faceRows = ((values.faces ?? []) as string[]).map((ref) => {
      const faces = base ? facesPicked(ref, base.faces).map((n) => base.faces[n]) : [];
      return { name: faceWord(faces[0]?.surface), size: faces.length ? `${fmtNum(faces.reduce((t, f) => t + f.area, 0))} mm²` : '', remove: () => removeFace(ref) };
    });
    const picks = (values.regions ?? []) as RegionPick[];
    const sketches = [...new Set(picks.map((p) => p.sketch))];
    if (!sketches.length && !faceRows.length && values.sketch !== null && values.sketch !== undefined) sketches.push(values.sketch);
    const regionRows = sketches.flatMap((sketch) => {
      const name = doc.features.find((f) => f.id === sketch)?.name ?? '';
      const there = sketchRegions().get(sketch) ?? [];
      const ids = picks.filter((p) => p.sketch === sketch).map((p) => p.id);
      if (!ids.length || sameRegions(ids, wholeSketch(there))) {
        const area = there.filter((r) => ids.includes(r.id)).reduce((t, r) => t + r.area, 0);
        return [{ name: `All of ${name}`, size: area ? `${fmtNum(area)} mm²` : '', remove: () => (sketches.length > 1 || faceRows.length ? removeRegions(sketch) : clearRegions()) }];
      }
      return ids.map((id) => {
        const r = there.find((x) => x.id === id);
        return { name: `Region of ${name}`, size: r ? `${fmtNum(r.area)} mm²` : '', remove: () => removeRegions(sketch, [id]) };
      });
    });
    return [...faceRows, ...regionRows];
  });
  return <PickBox field={props.field} prompt={regionsTakeFaces() ? 'Click flat faces or regions in the view' : 'Click regions in the view'} rows={rows()} waiting={nothingPicked()} clear={clearRegions} />;
}

/** A loft's profiles, numbered in the order it passes through them. */
function SectionsField(props: { field: FieldDef }) {
  const rows = createMemo<PickRow[]>(() =>
    ((values.sections ?? []) as Section[]).map((x, i) => {
      const name = doc.features.find((f) => f.id === x.sketch)?.name ?? '';
      const there = sketchRegions().get(x.sketch) ?? [];
      const area = x.id ? there.find((r) => r.id === x.id)?.area ?? 0 : there.filter((r) => wholeSketch(there).includes(r.id)).reduce((t, r) => t + r.area, 0);
      return { name: `${i + 1}. ${x.id ? `Region of ${name}` : name}`, size: area ? `${fmtNum(area)} mm²` : '', remove: () => removeSection(i) };
    }),
  );
  return <PickBox field={props.field} prompt="Click profiles in order, in the view or the list" rows={rows()} waiting={rows().length === 0} clear={() => setValue(props.field.key, [])} />;
}

/** A revolve's axis: any line clicked in the view, or one of the sketch's own axes, which show there while this takes clicks. */
function AxisField(props: { field: FieldDef }) {
  const key = props.field.key;
  const rows = createMemo<PickRow[]>(() => {
    sketchRegions();
    const id = Number(values.sketch), choice = String(values[key] ?? '');
    if (axisJson(id, choice, values.customAxis) === null) return [];
    const lines = sketchLines(id), at = lines.findIndex((l) => `line:${l.id}` === choice), line = lines[at];
    const words = line ? { name: `${line.construction ? 'Construction line' : 'Line'} ${at + 1}`, size: `${fmtNum(Math.hypot(line.end[0] - line.start[0], line.end[1] - line.start[1]))} mm` }
      : choice === 'custom' && !values.customAxis?.point ? lineWords(values.customAxis, pickBase()?.faces, pickBase()?.edges)
      : { name: choice === AXIS_CHOICES.y ? 'Sketch’s vertical axis' : choice === AXIS_CHOICES.x ? 'Sketch’s horizontal axis' : choice === AXIS_CHOICES.normal ? 'Straight out of the sketch' : 'As the file has it', size: '' };
    return [{ ...words, remove: () => clearAxis() }];
  });
  const clearAxis = () => { setValue(key, ''); activatePick(key); };
  return <PickBox field={props.field} prompt="Click a line to turn around" rows={rows()} waiting={rows().length === 0} clear={clearAxis} />;
}

/** One number in a row of a list, such as a bend's radius in a sweep's path. */
function RowInput(props: { list: string; at: number; part: string; label: string; what: string; unit: string }) {
  return (
    <label class="step-input">
      <span>{props.label}</span>
      <input
        aria-label={`${props.label}, ${props.what} ${props.at + 1}`}
        data-step={`${props.at}.${props.part}`}
        data-names=""
        value={String(values[props.list]?.[props.at]?.[props.part] ?? '')}
        spellcheck={false}
        autocomplete="off"
        onInput={(e) => {
          const text = e.currentTarget.value, { list, at, part } = props;
          if (numberOr(text) !== '') typeField(`${list}.${at}.${part}`, text, props.unit === 'mm' ? 'length' : 'angle', () => setValueAt(list, at, part, text));
        }}
        onBlur={takeTyped}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') void acceptDialog();
          if (e.key === 'Escape') void escapeDialog();
        }}
      />
      <span class="unit">{props.unit}</span>
    </label>
  );
}

/** How far along a flat face each hole set down on it is, below the list of a hole's points. */
function FixedPlaces(props: { list: string }) {
  const places = () => (Array.isArray(values[props.list]) ? (values[props.list] as any[]) : []);
  const input = (at: number, k: number) => {
    const name = k ? 'Y' : 'X';
    return (
      <label class="step-input">
        <span>{name}</span>
        <input
          aria-label={`${name}, hole ${at + 1}`} data-step={`${at}.${name.toLowerCase()}`} data-names="" value={String(places()[at]?.at?.[k] ?? '')} spellcheck={false} autocomplete="off"
          onInput={(e) => {
            const text = e.currentTarget.value;
            if (numberOr(text) !== '') typeField(`${props.list}.${at}.${name}`, text, 'length', () => setValueAt(props.list, at, 'at', places()[at].at.map((c: unknown, i: number) => (i === k ? text : c))));
          }}
          onBlur={takeTyped}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') void acceptDialog();
            if (e.key === 'Escape') void escapeDialog();
          }}
        />
        <span class="unit">mm</span>
      </label>
    );
  };
  return (
    <Show when={places().some((p) => Array.isArray(p?.at))}>
      <div class="steps" data-testid="fixed-places">
        <Index each={places()}>
          {(p, i) => <Show when={Array.isArray(p()?.at)}><div class="step-row"><span class="step-kind">{`${i + 1}.`}</span>{input(i, 0)}{input(i, 1)}</div></Show>}
        </Index>
      </div>
    </Show>
  );
}

/** Where a hole goes on a round face: the face, clicked where a hole should be, then how far along and round it each is. */
function PlacesField(props: { field: FieldDef }) {
  const key = props.field.key;
  const places = () => (values[key] ?? []) as HolePlace[];
  const rows = createMemo<PickRow[]>(() => {
    if (!values.face) return [];
    const f = pickBase()?.faces.find((x) => x.name === values.face || x.key === values.face);
    return [{ name: faceWord(f?.surface ?? 'cylinder'), size: f?.radius ? `R ${fmtNum(f.radius)} mm` : '', remove: clearPlaces }];
  });
  const put = (next: HolePlace[]) => setValue(key, next.map((x) => ({ ...x })));
  return (
    <>
      <PickBox field={{ ...props.field, hint: undefined }} prompt="Click a round face where a hole goes" rows={rows()} waiting={!values.face} clear={clearPlaces} />
      <Show when={values.face}>
        <div class="steps" data-testid="hole-places">
          <For each={places()}>
            {(_, i) => (
              <div class="step-row">
                <span class="step-kind">{`${i() + 1}.`}</span>
                <RowInput list={key} at={i()} part="along" label="Along" what="hole" unit="mm" />
                <RowInput list={key} at={i()} part="around" label="Around" what="hole" unit="°" />
                <button class="pick-remove" aria-label={`Remove hole ${i() + 1}`} data-tip="Remove" onClick={() => put(places().filter((_, at) => at !== i()))}><Icon name="close" /></button>
              </div>
            )}
          </For>
        </div>
      </Show>
      <Show when={props.field.hint}><p class="field-hint">{props.field.hint}</p></Show>
    </>
  );
}

/** A sweep's path: straight runs and bends, each carrying on from where the last one ends. */
function StepsField(props: { field: FieldDef }) {
  const key = props.field.key;
  const steps = () => (values[key] ?? []) as PathStep[];
  const input = (i: number, k: keyof PathStep, label: string, unit: string) => <RowInput list={key} at={i} part={k} label={label} what="step" unit={unit} />;
  return (
    <div class="steps" data-testid="path-steps">
      <span class="field-label">{props.field.label}</span>
      <For each={steps()}>
        {(s, i) => (
          <div class="step-row">
            <span class="step-kind">{s.kind === 'line' ? 'Straight' : 'Bend'}</span>
            <Show when={s.kind === 'line'} fallback={<>{input(i(), 'radius', 'Radius', 'mm')}{input(i(), 'degrees', 'Angle', '°')}{input(i(), 'toward', 'Toward', '°')}</>}>
              {input(i(), 'length', 'Length', 'mm')}
            </Show>
            <button class="pick-remove" aria-label={`Remove step ${i() + 1}`} data-tip="Remove" onClick={() => setValue(key, steps().filter((_, at) => at !== i()).map((x) => ({ ...x })))}><Icon name="close" /></button>
          </div>
        )}
      </For>
      <div class="step-add">
        <button class="dialog-final" onClick={() => setValue(key, [...steps().map((x) => ({ ...x })), newStep('line')])}>Add straight</button>
        <button class="dialog-final" onClick={() => setValue(key, [...steps().map((x) => ({ ...x })), newStep('bend')])}>Add bend</button>
      </div>
      <Show when={props.field.hint}><p class="field-hint">{props.field.hint}</p></Show>
    </div>
  );
}

function FieldList(props: { fields: FieldDef[]; off?: boolean }) {
  return (
    <For each={props.fields}>
      {(f) => (
        <Show when={!f.when || f.when(values)}>
          <Switch>
            <Match when={f.kind === 'expr'}><ExprField field={f} off={props.off} /></Match>
            <Match when={f.kind === 'segment'}><Segment field={f} /></Match>
            <Match when={f.kind === 'select'}><SelectField field={f} off={props.off} /></Match>
            <Match when={f.kind === 'tabs'}><Tabs field={f} /></Match>
            <Match when={f.kind === 'check'}><CheckField field={f} off={props.off} /></Match>
            <Match when={f.kind === 'group'}><GroupField field={f} off={props.off} /></Match>
            <Match when={f.kind === 'sketch'}><SketchField field={f} /></Match>
            <Match when={f.kind === 'sketches'}><SketchesField field={f} /></Match>
            <Match when={['edges', 'faces', 'face', 'part', 'parts', 'vertex', 'features', 'plane', 'planes', 'point', 'points', 'line', 'edge', 'path'].includes(f.kind)}><PickField field={f} /><Show when={f.kind === 'points' && f.sketchOnly}><FixedPlaces list={f.key} /></Show></Match>
            <Match when={f.kind === 'regions'}><RegionField field={f} /></Match>
            <Match when={f.kind === 'sections'}><SectionsField field={f} /></Match>
            <Match when={f.kind === 'axis'}><AxisField field={f} /></Match>
            <Match when={f.kind === 'places'}><PlacesField field={f} /></Match>
            <Match when={f.kind === 'steps'}><StepsField field={f} /></Match>
          </Switch>
        </Show>
      )}
    </For>
  );
}

const OPACITY_KEY = 'schmishape.preview-opacity';
function loadOpacity() {
  try {
    const v = Number(localStorage.getItem(OPACITY_KEY) ?? '');
    return localStorage.getItem(OPACITY_KEY) !== null && v >= 0 && v <= 1 ? v : 0.35;
  } catch {
    return 0.35;
  }
}
/** How solid an extrude's see-through preview is, from the model before it (0) to the model after it (1), as in Onshape. */
const [previewOpacity, setPreviewOpacity] = createSignal(loadOpacity());

function PreviewSlider() {
  return (
    <input
      class="preview-slider"
      type="range"
      min="0"
      max="1"
      step="0.05"
      value={previewOpacity()}
      aria-label="Preview opacity"
      data-tip="Preview: from before this feature to after it"
      data-testid="preview-slider"
      onInput={(e) => {
        const v = Number(e.currentTarget.value);
        setPreviewOpacity(v);
        try { localStorage.setItem(OPACITY_KEY, String(v)); } catch { /* It only costs remembering this for next time. */ }
      }}
    />
  );
}

/** Parts in words: Part 1, Part 2 and Lid. */
function together(names: string[]) {
  const all = names.map((n) => partLabel(pickBase()?.mesh.parts ?? [], n, partLooks()));
  return `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;
}

export function FeatureDialog() {
  const accepts = () => (editingId() !== null ? 'Save' : `Add ${activeDef()?.title.toLowerCase()}`);
  // Added material is what's see-through. A cut stays solid, and Final shows the finished model.
  const seeThrough = () => takesRegions() && !showingFinal() && values.body !== 'surface' && (values.mode === 'add' || values.mode === 'new_body');
  createEffect(() => {
    activeDef();
    const r = view.renderer;
    if (!r) return;
    r.previewOpacity = previewOpacity();
    r.invalidate();
  });
  return (
    <Show when={activeDef()}>
      {(d) => (
        <DialogFrame
          label={d().title}
          testid="dialog"
          title={dialogName()}
          actions={
            <>
              <Show when={dialogBusy()}><span class="spinner" aria-label="Rebuilding" /></Show>
              <button class="dialog-action ok" disabled={!!dialogError() || !!dialogMissing()} aria-label={accepts()} data-tip={dialogMissing() ?? accepts()} data-keys="Enter" onClick={() => void acceptDialog()} data-testid="dialog-ok"><Icon name="check" /></button>
              <button class="dialog-action" aria-label="Cancel" data-tip="Cancel" data-keys="Esc" onClick={() => void cancelDialog()}><Icon name="close" /></button>
            </>
          }
          below={
            <>
              <Show when={dialogError() && !namingOn()}><p class="dialog-error" role="alert" data-testid="dialog-error">{dialogError()}</p></Show>
              <Show when={!dialogError() && dialogBlocked()}>{(b) => <p class="dialog-error" role="alert" data-testid="dialog-blocked">{b().name} can’t be built, so this can’t either. {b().why}</p>}</Show>
              <Show when={!dialogError() && dialogIdle()}><p class="dialog-note" role="status" data-testid="dialog-idle">{dialogIdle()}</p></Show>
              <Show when={!dialogError() && merged().length}>
                <p class="dialog-note" role="status" data-testid="dialog-merges">
                  {`Merges ${merged().map(together).join(', and ')}.`}
                  <Show when={mergeChoices()}><span class="dialog-note-links">
                    <button class="link" data-testid="merge-new" onClick={() => setValue('mode', 'new_body')}>Make a new part</button>
                    <Show when={values.mergeAll}><button class="link" data-testid="merge-choose" onClick={() => setValue('mergeAll', false)}>Choose parts</button></Show>
                  </span></Show>
                </p>
              </Show>
            </>
          }
          footer={
            seeThrough() || hasLaterFeatures() ? (
              <>
                <Show when={seeThrough()}><PreviewSlider /></Show>
                <Show when={hasLaterFeatures()}><button class="dialog-final" classList={{ on: showingFinal() }} aria-pressed={showingFinal()} data-tip="Show the finished model while editing" onClick={() => void toggleFinal()} data-testid="dialog-final">Final</button></Show>
              </>
            ) : undefined
          }
        >
          <FieldList fields={d().fields} />
        </DialogFrame>
      )}
    </Show>
  );
}
