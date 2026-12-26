import { For, Show } from 'solid-js';
import { fmtNum } from '../features/words';
import { wrongSettings } from '../print/check';
import { pointed, setThickLimit, setThickOpen, thickLimit, thickProgress, thickShown, thickTop } from '../print/colors';
import { placeOf, ticksOf, TONES, toneOf, UNDER } from '../print/scale';
import type { ToolError } from '../store/doc';
import { inAssembly } from '../store/tabs';
import { toast } from '../store/ui';
import { view } from '../viewport/instance';
import { dark } from './theme';
import { Icon } from './icons';

const css = (c: number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`;
const mm = (v: number) => (v < 9.995 ? v.toFixed(2) : v.toFixed(1));

/** The bar over the view while the parts are colored by wall thickness: what the colors mean, and the limit. */
export function ThicknessBar() {
  const tones = () => (dark() ? TONES.dark : TONES.light);
  const colors = () => {
    const t = tones(), at = UNDER * 100;
    return `linear-gradient(to right, ${css(t.none)} 0, ${css(t.under)} ${at}%, ${css(t.over)} ${at}%, ${css(t.thick)} 100%)`;
  };
  const here = () => { const p = pointed()?.probe.mm; return p === null || p === undefined ? null : p; };
  const state = () => {
    const { all, left, failed } = thickProgress();
    if (left) return all > 1 ? `Measuring ${all - left + 1} of ${all}` : 'Measuring…';
    if (failed) return `${failed} ${failed === 1 ? 'part' : 'parts'} couldn’t be measured`;
    return all ? '' : 'No solid part on show';
  };
  const change = (text: string) => {
    const wall = Number(text.trim().replace(',', '.')), why = text.trim() ? wrongSettings({ wall }) : 'Type a thickness in mm.';
    if (why) { toast(why, 'error'); return false; }
    setThickLimit(wall)?.catch((e) => toast((e as ToolError).message, 'error'));
    return true;
  };
  return (
    <Show when={thickShown()}>
      <div class="section-bar thick-bar" role="toolbar" aria-label="Wall thickness" aria-busy={thickProgress().left > 0} data-testid="thick-bar">
        <span class="section-title">Wall thickness</span>
        <div class="thick-scale" role="img" aria-label={`Yellow to red is under ${fmtNum(thickLimit())} mm, and blue is from there up, lighter or darker towards ${fmtNum(thickTop())} mm and more. Grey is no wall.`} data-testid="thick-scale">
          <div class="thick-colors" style={{ background: colors() }}>
            <Show when={here() !== null}><i class="thick-here" style={{ left: `${placeOf(here()!, thickLimit(), thickTop()) * 100}%` }} /></Show>
          </div>
          <div class="thick-ticks" aria-hidden="true">
            <For each={ticksOf(thickLimit(), thickTop())}>{(v) => <span classList={{ limit: v === thickLimit() }} style={{ left: `${placeOf(v, thickLimit(), thickTop()) * 100}%` }}>{fmtNum(v)}{v === thickTop() ? '+' : ''}</span>}</For>
          </div>
        </div>
        <span class="thick-none" data-tip="Corners, edges and what tapers by 30° or more have no one thickness"><i />No wall</span>
        <label class="section-offset thick-limit" data-tip={inAssembly() ? 'What’s thinner is yellow to red. Here it’s only for looking.' : 'What’s thinner is yellow to red. It’s the print check’s thinnest wall.'}>
          <span class="thick-word">Limit</span>
          <input
            value={String(thickLimit())} aria-label="Thinnest wall in mm" data-testid="thick-limit"
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }}
            onChange={(e) => { if (!change(e.currentTarget.value)) e.currentTarget.value = String(thickLimit()); }}
          />
          <span class="unit">mm</span>
        </label>
        <Show when={state()}><span class="thick-state" role="status" data-testid="thick-state">{state()}</span></Show>
        <button class="mini" aria-label="Close wall thickness" data-tip="Close" onClick={() => setThickOpen(false)}><Icon name="close" /></button>
      </div>
    </Show>
  );
}

/** How thick it is under the pointer, beside it. */
export function ThicknessTip() {
  return (
    <Show when={pointed()}>
      {(p) => {
        const v = () => p().probe.mm, thin = () => v() !== null && v()! < thickLimit();
        return (
          <div class="thick-tip" classList={{ thin: thin(), left: p().x > (view.renderer?.camera.width ?? Infinity) - 130 }} style={{ left: `${p().x}px`, top: `${p().y}px` }} data-testid="thick-tip">
            <Show when={v() !== null} fallback="No wall here">
              <i style={{ background: css(toneOf(dark() ? TONES.dark : TONES.light, v()!, thickLimit(), thickTop())) }} />{mm(v()!)} mm
            </Show>
          </div>
        );
      }}
    </Show>
  );
}
