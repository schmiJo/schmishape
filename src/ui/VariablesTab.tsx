import { Show } from 'solid-js';
import { closeStudio, openStudio, studioShown } from '../store/studio';
import { shared } from '../store/variables';
import { Icon } from './icons';

/**
 * The shared variables, beside the document's tabs once there are any. It isn't one of them: nothing is kept of it, so it
 * can't be renamed, moved or deleted, and older versions of the app know nothing of it.
 */
export function VariablesTab() {
  return (
    <Show when={shared().length || studioShown()}>
      <button class="variables-tab" classList={{ on: !!studioShown() }} aria-pressed={!!studioShown()} data-tip="Variables over the whole view" data-testid="variables-tab" onClick={() => (studioShown() ? closeStudio() : openStudio('shared'))}>
        <Icon name="variables" />
        <span class="variables-tab-name">Variables</span>
      </button>
    </Show>
  );
}
