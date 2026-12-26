import { storage } from '../store/doc';
import { tabById } from '../store/tabs';
import { emptyAssembly, parseAssembly, type AssemblyData } from './model';
import { upToNow, uses } from './sub';

const kept = (tab: string): AssemblyData | null => {
  const text = tabById(tab)?.kind === 'assembly' ? storage.get(`schmishape.assembly.${tab}`) : null;
  return text ? parseAssembly(text) : null;
};
export const tabName = (tab: string) => tabById(tab)?.name ?? '';
/** An assembly as it was kept last, with its subassemblies as they are now. */
export const assemblyOf = (tab: string): AssemblyData => upToNow(tab, kept, tabName) ?? emptyAssembly();
/** The same for what a subassembly is of, or null if that's gone. */
export const sourceOf = (tab: string): AssemblyData | null => upToNow(tab, kept, tabName);
/** The text of one, which changes when a subassembly in it does. */
export function assemblyText(tab: string): string | null {
  const text = storage.get(`schmishape.assembly.${tab}`);
  return text?.includes('"subs"') ? JSON.stringify(assemblyOf(tab)) : text;
}
/** Whether putting one assembly into another would put it into itself. */
export const wouldLoop = (part: string, into: string) => uses(part, into, kept);
