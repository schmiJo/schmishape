import { createEffect, createSignal, on, onCleanup, Show } from 'solid-js';
import { saveWholeDocument } from '../files';
import { unsaved } from '../store/versions';

const [asking, setAsking] = createSignal<((close: boolean) => void) | null>(null);
let open: Promise<boolean> | null = null;

/**
 * Asks what's to become of a document that's in no file, when the desktop app closes its window. True if it can close.
 * It's asked in the page and not in a window of the computer's, which can end up out of sight and hold up the app.
 */
export function askToClose(): Promise<boolean> {
  return (open ??= new Promise<boolean>((resolve) => setAsking(() => (close: boolean) => {
    open = null;
    setAsking(null);
    resolve(close);
  })));
}

export function Closing() {
  const [busy, setBusy] = createSignal(false);
  let first: HTMLButtonElement | undefined;
  const save = async () => {
    if (busy()) return;
    setBusy(true);
    // What went wrong is said by the save itself. Then, or with no file picked, the question stays.
    await saveWholeDocument().finally(() => setBusy(false));
    if (!unsaved()) asking()?.(true);
  };
  createEffect(on(asking, (a) => {
    if (!a) return;
    queueMicrotask(() => first?.focus());
    const key = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.key === 'Escape' && !busy()) { e.preventDefault(); asking()?.(false); }
    };
    window.addEventListener('keydown', key, true);
    onCleanup(() => window.removeEventListener('keydown', key, true));
  }));
  return (
    <Show when={asking()}>
      <div class="palette-scrim">
        <div class="closing" role="alertdialog" aria-modal="true" aria-label="Save the document before closing?" data-testid="closing">
          <h2>Save the document before closing?</h2>
          <p>It has changes that aren’t in a file, and they would be lost.</p>
          <div class="closing-actions">
            <button class="btn" disabled={busy()} data-answer="cancel" onClick={() => asking()?.(false)}>Cancel</button>
            <button class="btn" disabled={busy()} data-answer="drop" onClick={() => asking()?.(true)}>Close without saving</button>
            <button class="btn primary" disabled={busy()} data-answer="save" ref={first} onClick={() => void save()}>{busy() ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      </div>
    </Show>
  );
}
