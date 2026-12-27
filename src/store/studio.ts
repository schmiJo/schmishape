// Whether the variables are on show over the whole view, and which list. It's a view and no tab of the document's: the one
// under it stays the open one, whose undo a change goes to, so nothing of it is saved with the document or in a version.
import { batch, createSignal } from 'solid-js';
import type { Scope } from './varfolders';

/** For this window alone, so that a reload comes back to it. */
const KEY = 'schmishape.variable-studio';
function kept(): Scope | null {
  try {
    const v = sessionStorage.getItem(KEY);
    return v === 'own' || v === 'shared' ? v : null;
  } catch { return null; }
}
const [open, setOpen] = createSignal<Scope | null>(kept());
/** The list it shows, or null while it's closed. */
export const studioShown = open;
/** A variable to go to in it. */
export const [studioAt, setStudioAt] = createSignal<string | null>(null);

/** Shows a list, and with `at`, goes to that variable in it. */
export function openStudio(scope: Scope, at: string | null = null) {
  // Together, so that it's the list opened that goes there and not the one that closes.
  batch(() => { setOpen(scope); setStudioAt(at); });
  try { sessionStorage.setItem(KEY, scope); } catch { /* It only costs coming back to it. */ }
}
export function closeStudio() {
  if (!open()) return;
  setOpen(null);
  try { sessionStorage.removeItem(KEY); } catch { /* As above. */ }
}
