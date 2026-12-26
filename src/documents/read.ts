import type { Tab } from '../store/tabs';

/** The tabs a document file has, in its own words, and the one that was open. What isn't a tab is left out. Nothing of the app is needed here. */
export function tabsIn(text: string | null): { tabs: Tab[]; active: string } {
  let v: any = null;
  try { v = JSON.parse(text ?? ''); } catch { /* Then it has none. */ }
  const kinds = ['part-studio', 'assembly', 'drawing', 'folder'];
  const tabs = (Array.isArray(v?.tabs) ? v.tabs : []).filter((t: any) => typeof t?.id === 'string' && kinds.includes(t.kind)).map((t: any): Tab => ({ id: t.id, kind: t.kind, name: String(t.name ?? ''), parent: typeof t.parent === 'string' ? t.parent : null }));
  return { tabs, active: String(v?.active ?? '') };
}
