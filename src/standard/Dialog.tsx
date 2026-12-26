import { For, Show } from 'solid-js';
import { acceptExtra, asm, cancelExtra, extraDraft, extraMissing, whenTyped } from '../assembly/store';
import { fmtNum } from '../features/words';
import { DialogFrame } from '../ui/DialogFrame';
import { Icon } from '../ui/icons';
import { allLike, lengthWords, placesLike, placeWords, seatOf, typeInStandard, updateStandard, wholeOf, type StandardItem } from './store';
import { sizedBy, sizeNumber, SIZE_WORDS } from './sized';
import { headHeight, isScrew, KINDS, lengthsOf, mainSizes, minorDiameter, shortName, sizesOf, TABLES, THREADS, type StandardKind, type StandardSpec } from './tables';

const hexagon = (cx: number, cy: number, s: number) => Array.from({ length: 6 }, (_, i) => { const a = (Math.PI / 3) * i + Math.PI / 6, r = s / Math.sqrt(3); return `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`; }).join(' ');

/** The part from the side and from its end, to scale, from the same sizes it's made by. */
function Preview(props: { spec: StandardSpec }) {
  const drawing = () => {
    const s = props.spec, th = THREADS[s.size], line = { stroke: 'var(--ink)', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round' } as const;
    const side: { x: number; y: number; w: number; h: number; fill: string }[] = [], shapes: string[] = [];
    let long = 0, high = 0, end;
    if (isScrew(s.kind)) {
      const L = s.length!, k = s.kind === 'iso4762' ? TABLES.iso4762[s.size].k : s.kind === 'iso4017' ? TABLES.iso4017[s.size].k : headHeight(s.size);
      const c = Math.min(0.6 * th.pitch, L / 4), r = th.d / 2;
      const across = s.kind === 'iso4762' ? TABLES.iso4762[s.size].dk : s.kind === 'iso4017' ? (TABLES.iso4017[s.size].s * 2) / Math.sqrt(3) : TABLES.iso10642[s.size].dk;
      const sunk = s.kind === 'iso10642', tip = sunk ? L : k + L;
      long = tip;
      high = across;
      if (sunk) { const land = (TABLES.iso10642[s.size].cone - across) / 2; shapes.push(`0,${-across / 2} ${land},${-across / 2} ${k},${-r} ${k},${r} ${land},${across / 2} 0,${across / 2}`); }
      else side.push({ x: 0, y: -across / 2, w: k, h: across, fill: 'var(--face)' });
      shapes.push(`${k},${-r} ${tip - c},${-r} ${tip},${-r + c} ${tip},${r - c} ${tip - c},${r} ${k},${r}`);
      const socket = s.kind === 'iso4762' ? TABLES.iso4762[s.size].s : sunk ? TABLES.iso10642[s.size].s : 0;
      end = (x: number) => <>{s.kind === 'iso4017' ? <polygon points={hexagon(x, 0, TABLES.iso4017[s.size].s)} fill="var(--face)" {...line} /> : <circle cx={x} cy={0} r={across / 2} fill="var(--face)" {...line} />}<Show when={socket}><polygon points={hexagon(x, 0, socket)} fill="var(--deep)" {...line} /></Show></>;
    } else if (s.kind === 'iso4032') {
      const { m, s: flats } = TABLES.iso4032[s.size];
      long = m;
      high = (flats * 2) / Math.sqrt(3);
      for (const [y, h] of [[-high / 2, high / 4], [-high / 4, high / 2], [high / 4, high / 4]]) side.push({ x: 0, y, w: m, h, fill: 'var(--face)' });
      end = (x: number) => <><polygon points={hexagon(x, 0, flats)} fill="var(--face)" {...line} /><circle cx={x} cy={0} r={minorDiameter(s.size) / 2} fill="var(--paper)" {...line} /></>;
    } else {
      const b = s.kind === 'bearing' ? TABLES.bearing[s.size] : null, w = b ? null : TABLES.iso7089[s.size];
      const out = b?.D ?? w!.d2, hole = b?.d ?? w!.d1, ring = b ? (0.28 * (b.D - b.d)) / 2 : 0;
      long = b?.B ?? w!.h;
      high = out;
      side.push({ x: 0, y: -out / 2, w: long, h: out, fill: 'var(--face)' });
      end = (x: number) => <><circle cx={x} cy={0} r={out / 2} fill="var(--face)" {...line} /><Show when={b}><circle cx={x} cy={0} r={out / 2 - ring} fill="var(--ring)" {...line} /><circle cx={x} cy={0} r={hole / 2 + ring} fill="var(--face)" {...line} /></Show><circle cx={x} cy={0} r={hole / 2} fill="var(--paper)" {...line} /></>;
    }
    const gap = high * 0.35, all = long + gap + high, pad = Math.max(all, high * 3) * 0.03;
    return (
      <svg viewBox={`${-pad} ${-high / 2 - pad} ${all + 2 * pad} ${high + 2 * pad}`} role="img" aria-label={`${shortName(s)} from the side and from its end`}>
        <For each={shapes}>{(p) => <polygon points={p} fill="var(--face)" {...line} />}</For>
        <For each={side}>{(r) => <rect x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} {...line} />}</For>
        {end?.(long + gap + high / 2)}
      </svg>
    );
  };
  return <div class="standard-preview" data-testid="standard-preview">{drawing()}</div>;
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Picks a standard part and the hole it goes in, or another size for one that's there. */
export function StandardDialog() {
  const item = () => extraDraft()!.item as StandardItem;
  const spec = () => item().spec;
  const like = () => (item().place ? placesLike(item()) : 0);
  const note = () => { const s = seatOf(item()); return s && typeof s !== 'string' ? s.note : undefined; };
  // All of the same size as it was, which a change of size in this dialog makes them differ from.
  const everyone = item().of ? allLike(item().id) : [];
  const tied = (length: boolean) => Object.keys(item().by ?? {}).some((k) => (k === 'length') === length);
  const seated = () => asm().instances.length > 1 || !!item().place;
  return (
    <DialogFrame
      label={item().name}
      testid="standard-dialog"
      icon="standard-part"
      title={item().of ? `Change ${shortName(spec())}` : item().name}
      actions={
        <>
          <button class="dialog-action ok" disabled={!!extraMissing()} aria-label="OK" data-tip={extraMissing() ?? (item().of ? 'Save' : 'Insert')} data-keys="Enter" data-testid="standard-ok" onClick={() => whenTyped(acceptExtra)}><Icon name="check" /></button>
          <button class="dialog-action" aria-label="Cancel" data-tip="Cancel" data-keys="Esc" onClick={cancelExtra}><Icon name="close" /></button>
        </>
      }
    >
      <Show when={!item().of}>
        <div class="pick-box" classList={{ waiting: !item().place }} data-testid="standard-place">
          <div class="pick-head"><span class="pick-label">Goes in</span><Show when={item().place}><button class="link" onClick={() => void updateStandard({ place: null, every: false })}>Clear</button></Show></div>
          <Show when={item().place} fallback={<div class="pick-prompt">{seated() ? (spec().kind === 'bearing' ? 'Click a round seat or a shaft' : 'Click a hole') : 'Insert a part with holes first, or place this on its own'}</div>}>
            {(p) => <div class="standard-where">{placeWords(p())}</div>}
          </Show>
        </div>
        <label class="field bare">
          <select class="select" aria-label="Part" data-testid="standard-kind" value={spec().kind} onChange={(e) => void updateStandard({ kind: e.currentTarget.value as StandardKind })}>
            <For each={[...new Set(KINDS.map((k) => k.group))]}>
              {(g) => <optgroup label={g}><For each={KINDS.filter((k) => k.group === g)}>{(k) => <option value={k.kind} selected={k.kind === spec().kind}>{k.name}{k.standard ? `, ${k.standard}` : ''}</option>}</For></optgroup>}
            </For>
          </select>
        </label>
      </Show>
      <label class="field">
        <span class="field-label">Size</span>
        <select class="select" data-testid="standard-size" disabled={tied(false)} value={spec().size} onChange={(e) => void updateStandard({ size: e.currentTarget.value })}>
          <For each={sizesOf(spec().kind)}>{(s) => <option value={s} selected={s === spec().size}>{spec().kind === 'bearing' ? `${s}  (${TABLES.bearing[s].d} × ${TABLES.bearing[s].D} × ${TABLES.bearing[s].B})` : s}</option>}</For>
        </select>
      </label>
      <Show when={isScrew(spec().kind)}>
        <label class="field">
          <span class="field-label">Length</span>
          <select class="select" data-testid="standard-length" disabled={tied(true)} value={spec().length} onChange={(e) => void updateStandard({ length: Number(e.currentTarget.value) })}>
            <For each={lengthsOf(spec().kind, spec().size)}>{(l) => <option value={l} selected={l === spec().length}>{l} mm</option>}</For>
          </select>
        </label>
        <Show when={lengthWords()}><p class="field-hint" data-testid="standard-length-why">Goes {lengthWords()!.replace(/^(\d)/, 'in with $1')}.</p></Show>
      </Show>
      <label class="check" data-tip="Its size changes with the document’s shared variables"><input type="checkbox" data-testid="standard-by" checked={!!item().by} onChange={(e) => void updateStandard(e.currentTarget.checked ? { by: {}, wants: {} } : { by: null })} />Size goes by variables</label>
      <Show when={item().by}>
        <For each={sizedBy(spec().kind)}>
          {(k) => (
            <label class="field">
              <span class="field-label">{SIZE_WORDS[k]}</span>
              <span class="field-input" data-tip={item().by?.[k] && item().wants?.[k] !== undefined ? `${item().by![k]} = ${fmtNum(item().wants![k]!)} mm` : undefined}>
                <input data-testid={`standard-by-${k}`} spellcheck={false} placeholder={`any, now ${fmtNum(sizeNumber(spec(), k))}`} value={item().by?.[k] ?? ''} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => { const box = e.currentTarget; void typeInStandard(k, box.value).then((ok) => { if (!ok) box.value = item().by?.[k] ?? ''; }); }} />
                <span class="unit">mm</span>
              </span>
            </label>
          )}
        </For>
      </Show>
      <Preview spec={spec()} />
      <dl class="standard-sizes" data-testid="standard-sizes">
        <For each={mainSizes(spec())}>{(x) => <div><dt>{x.what}</dt><dd>{fmtNum(x.value)}</dd></div>}</For>
      </dl>
      <Show when={spec().kind === 'iso10642'}><p class="field-hint">Its length is told with the head.</p></Show>
      <Show when={spec().kind === 'bearing'}><p class="field-hint">Two parts, so that the inner ring turns. The balls aren’t drawn.</p></Show>
      <Show when={!item().of && item().place && like()}>
        <label class="check"><input type="checkbox" data-testid="standard-every" checked={item().every} onChange={(e) => void updateStandard({ every: e.currentTarget.checked })} />In every hole like it, {like()} more</label>
      </Show>
      <Show when={item().of && everyone.length > wholeOf(item().id).length}>
        <label class="check"><input type="checkbox" data-testid="standard-all" checked={same(item().of!, everyone)} onChange={(e) => void updateStandard({ of: e.currentTarget.checked ? everyone : wholeOf(item().id) })} />Every one of this size in the assembly</label>
      </Show>
      <Show when={note()}><p class="field-hint" data-testid="standard-note">{note()}</p></Show>
      <Show when={extraMissing()}><p class="dialog-error" role="alert" data-testid="standard-error">{extraMissing()}</p></Show>
    </DialogFrame>
  );
}
