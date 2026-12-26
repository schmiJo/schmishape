import { extraDraft, mateDraft } from '../assembly/store';
import { activeDef } from '../features/dialog';

/** Whether a dialog is open that Enter accepts. */
export const dialogOpen = () => !!activeDef() || !!mateDraft() || !!extraDraft();

let byPointer = false;
/** Notes whether the mouse or the keyboard was used last. */
export const watchPointer = (e: Event) => { byPointer = e.type === 'pointerdown'; };

/**
 * A button or a list pressed with the mouse lets go of the keyboard, or Enter would press it again in place of accepting
 * the dialog it opened. One reached with Tab keeps it, and Tab still goes on from where the mouse was. Rows of the lists
 * keep it too, for Enter to edit them, unless a dialog took the click.
 */
export function letGo(e: Event) {
  const el = document.activeElement as HTMLElement | null;
  if (!byPointer || !el || el === document.body) return;
  const pressed = el.tagName === 'BUTTON' || (el.tagName === 'SELECT' && e.type === 'change') || (el.classList.contains('feature-row') || el.classList.contains('asm-row')) && dialogOpen();
  if (pressed) el.blur();
}

/** Whether a key press belongs to the button that has the keyboard, which Enter presses. */
export function buttonHas(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  if (el?.tagName !== 'BUTTON' && el?.tagName !== 'A') return false;
  // A tool has done its part once its dialog is open: Enter then accepts that. The space bar still presses it.
  return !(el.closest('.toolbar') && dialogOpen());
}
