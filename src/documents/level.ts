import { createSignal } from 'solid-js';
import { tabById } from '../store/tabs';
import { documentsOpen, setDocumentsOpen } from '../store/ui';

/** The window goes from all documents down to the tabs of the open one, and on into its folders. */
const [folder, setFolder] = createSignal<string | null>(null);
/** The folder whose tabs are shown, or null for all of the document. */
export const inFolder = () => (tabById(folder()) ? folder() : null);
export function showTabs(of: string | null = null) {
  setFolder(of);
  setDocumentsOpen('tabs');
}
export const showDocuments = () => { setDocumentsOpen('documents'); };
/** One level up, or down again to the open document's tabs. */
export function goUp() {
  if (documentsOpen() !== 'tabs') return;
  if (inFolder()) showTabs(tabById(inFolder())!.parent);
  else showDocuments();
}
export function goDown() {
  if (documentsOpen() === 'documents') showTabs();
}
