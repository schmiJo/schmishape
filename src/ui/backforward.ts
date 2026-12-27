import { goDown, goUp } from '../documents/level';
import { stepShown } from '../store/tabs';
import { documentsOpen, paletteOpen, settingsOpen, shortcutsOpen, tabFinderOpen } from '../store/ui';

const isStep = (e: MouseEvent) => e.button === 3 || e.button === 4;

/**
 * The mouse's back and forward buttons step through the tabs that were on show. The page would go back itself, and the
 * view, a sketch or a tab would take the press as a drag, so none of them get to see it.
 */
export function sideButton(e: MouseEvent) {
  if (!isStep(e)) return;
  e.stopPropagation();
  // Preventing a pointerdown would keep the mouseup from coming, which is what the page would go back on.
  if (e.type.startsWith('pointer')) return;
  e.preventDefault();
  // As with a click on a tab: not over an open menu or window, and not in the middle of a drag.
  if (e.type !== 'mouseup' || e.buttons || paletteOpen() || tabFinderOpen() || shortcutsOpen() || settingsOpen() || document.querySelector('.menu-scrim')) return;
  // In the window with all documents, and the tabs of one, they go between the two.
  if (documentsOpen()) return e.button === 3 ? goUp() : goDown();
  // A value being typed is taken for the tab it's in.
  (document.activeElement as HTMLElement | null)?.blur?.();
  void stepShown(e.button === 3 ? -1 : 1);
}

export const SIDE_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'auxclick'] as const;
