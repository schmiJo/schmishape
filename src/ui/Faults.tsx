import { For, Show } from 'solid-js';
import { errorsOf, faultWords, tabErrors, tabErrorWords, type Fault } from '../onshape/faults';
import type { Tab } from '../store/tabs';
import type { MenuItem } from './ContextMenu';
import { Icon } from './icons';

/** The sign in a list's row for what an import from Onshape couldn't do there. Its row says what in its tip. */
export function FaultSign(props: { of: Fault[] }) {
  const wrong = () => errorsOf(props.of).length > 0;
  return <Show when={props.of.length}><span class={wrong() ? 'feature-warn' : 'feature-note'} aria-label={wrong() ? 'Not brought over from Onshape' : 'Check it against Onshape'} data-testid={wrong() ? 'fault-error' : 'fault-check'}><Icon name={wrong() ? 'warn' : 'note'} size={14} /></span></Show>;
}
/** The same on a tab. */
export const TabFaultSign = (props: { tab: Tab }) => (
  <Show when={tabErrors(props.tab)}><span class="tab-fault" data-testid="tab-fault" data-tip={tabErrorWords(props.tab)} aria-label={tabErrorWords(props.tab)}><Icon name="warn" size={13} /></span></Show>
);

/** Something that isn't here, in the place where it would be. */
export function GhostRow(props: { fault: Fault; icon: string; menu: (e: MouseEvent, items: MenuItem[]) => void; settle: (f: Fault[]) => void }) {
  return (
    <div class="fault-row" data-testid="fault-row" tabIndex={0} aria-label={`${props.fault.name}, not brought over`} data-tip={faultWords([props.fault])} onContextMenu={(e) => { e.preventDefault(); props.menu(e, [{ label: 'Take off the list', run: () => props.settle([props.fault]) }]); }}>
      <Icon name={props.icon as never} />
      <span class="feature-name">{props.fault.name}</span>
      <FaultSign of={[props.fault]} />
    </div>
  );
}

/** Says above a list that not all of it came over, and goes to the next of those at each click. */
export function FaultLine(props: { faults: Fault[]; thing: [one: string, many: string]; list: () => HTMLElement | undefined }) {
  let at = -1;
  const wrong = () => errorsOf(props.faults).length;
  const next = () => {
    const signs = [...(props.list()?.querySelectorAll<HTMLElement>('[data-testid=fault-error]') ?? [])];
    if (!signs.length) return;
    const row = signs[(at = (at + 1) % signs.length)].closest<HTMLElement>('[tabindex]');
    row?.scrollIntoView({ block: 'center' });
    row?.focus();
  };
  return (
    <Show when={wrong()}>
      <button class="fault-line" data-testid="fault-line" data-tip="Goes to the next one" onClick={next}>
        <Icon name="warn" size={14} /><span>{`${wrong()} ${props.thing[wrong() === 1 ? 0 : 1]} didn’t come over`}</span>
      </button>
    </Show>
  );
}
export const Ghosts = (props: { of: Fault[]; icon: (f: Fault) => string; menu: (e: MouseEvent, items: MenuItem[]) => void; settle: (f: Fault[]) => void }) => (
  <For each={props.of}>{(f) => <GhostRow fault={f} icon={props.icon(f)} menu={props.menu} settle={props.settle} />}</For>
);
