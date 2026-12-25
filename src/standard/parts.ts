import { adoptStudio, loadStudio, type StudioParts } from '../assembly/parts';
import { addQuietly, tabById, tabDocumentText, tabs } from '../store/tabs';
import { standardIn, standardText } from './document';
import { sameSpec, shortName, type StandardKind, type StandardSpec } from './tables';

// A standard part is an ordinary Part Studio, one for each part and size, in a folder of their own. So it's saved, kept in
// versions, exported and drawn as any other, and is used again when the same one is inserted again. While one is only
// being picked it has no tab yet, and goes by an id that says what it is.

const FOLDER = 'Standard parts';
const TRIAL = 'std:';
export const trialTab = (s: StandardSpec) => `${TRIAL}${s.kind}:${s.size}:${s.length ?? ''}`;
export const isTrial = (tab: string) => tab.startsWith(TRIAL);

const read = new Map<string, { text: string | null; spec: StandardSpec | null }>();
/** Which standard part a tab holds, if it holds one. */
export function standardOf(tab: string): StandardSpec | null {
  if (isTrial(tab)) {
    const [kind, size, length] = tab.slice(TRIAL.length).split(':');
    return { kind: kind as StandardKind, size, ...(length ? { length: Number(length) } : {}) };
  }
  if (tabById(tab)?.kind !== 'part-studio') return null;
  const text = tabDocumentText(tab), was = read.get(tab);
  if (was && was.text === text) return was.spec;
  const spec = standardIn(text);
  read.set(tab, { text, spec });
  return spec;
}

const tabFor = (s: StandardSpec) => tabs().find((t) => { const has = standardOf(t.id); return has && sameSpec(has, s); });

/** A standard part's own parts, read by the kernel once, and the tab it's in for now. */
export async function loadStandard(s: StandardSpec): Promise<{ tab: string; studio: StudioParts }> {
  const has = tabFor(s), tab = has?.id ?? trialTab(s);
  const studio = await loadStudio(tab, has ? tabDocumentText(tab) : standardText(s));
  if (studio.error) throw new Error(studio.error);
  return { tab, studio };
}

/** The tab a standard part is kept in, made if there's none yet. What `loadStandard` read is kept with it. */
export function keepStandard(s: StandardSpec): string {
  const has = tabFor(s);
  if (has) return has.id;
  const other = tabs().find((t) => t.parent && standardOf(t.id));
  const folder = other?.parent ?? tabs().find((t) => t.kind === 'folder' && t.name === FOLDER)?.id ?? addQuietly('folder', FOLDER, null);
  const tab = addQuietly('part-studio', shortName(s), folder, standardText(s));
  adoptStudio(tab, trialTab(s));
  return tab;
}
