import { For, Show } from 'solid-js';
import { dismissToast, toasts } from '../store/ui';

/** What the app says for a few seconds. The window of documents has them over it while it's open. */
export const Toasts = () => (
  <div class="toasts" aria-live="polite">
    <For each={toasts()}>
      {(t) => (
        <div class="toast" classList={{ error: t.kind === 'error' }}>
          {t.text}
          <Show when={t.action}>{(a) => <button class="toast-action" onClick={() => { dismissToast(t.id); void a().run(); }}>{a().label}</button>}</Show>
        </div>
      )}
    </For>
  </div>
);
