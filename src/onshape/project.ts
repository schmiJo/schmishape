import type { OnshapeWhat } from '../desktop';

/**
 * A whole document from Onshape: what there is to fetch for it, in which order, and what of it is saved already. Nothing
 * here sends anything by itself. docs/onshape-import.md has what each answer looks like.
 */

export interface TabThere { id: string; name: string; elementType: string; dataType?: string; filename?: string }
export interface Where { host: string; did: string; wvm: string; wvmid: string }
/** The parts of a project that are fetched, by what the panel calls them. The folders can be done without. */
export type Sort = 'variables' | 'studios' | 'assemblies' | 'folders';
export const EXTRA: Sort[] = ['folders'];
export interface Piece { sort: Sort; name: string; what: OnshapeWhat; when: number | null }

const KIND: Record<Exclude<Sort, 'folders'>, [type: string, kind: OnshapeWhat['kind']]> = {
  variables: ['VARIABLESTUDIO', 'variables'], studios: ['PARTSTUDIO', 'features'], assemblies: ['ASSEMBLY', 'assembly'],
};
/**
 * Everything there is to ask for, a call each. The few that say how things belong together go first, so that if it stops
 * midway what's there is of most use. A point in the history has no variables to give.
 */
export function piecesOf(tabs: TabThere[], at: Where): Omit<Piece, 'when'>[] {
  const { host, did, wvm, wvmid } = at, where = { host, did, wvm, wvmid } as Omit<OnshapeWhat, 'kind'>;
  const of = (sort: keyof typeof KIND) => tabs.filter((t) => t.elementType === KIND[sort][0]).map((t) => ({ sort, name: t.name, what: { ...where, kind: KIND[sort][1], eid: t.id } }));
  return [...(wvm === 'm' ? [] : of('variables')), ...of('assemblies'), ...of('studios'), { sort: 'folders', name: 'The folders', what: { ...where, kind: 'folders' } }];
}

/** What of a document has nothing to fetch, in words. */
export function restOf(tabs: TabThere[], at: Where): string[] {
  const names = (list: TabThere[]) => list.map((t) => t.name).join(', ');
  const known = ['PARTSTUDIO', 'ASSEMBLY', 'VARIABLESTUDIO', 'BILLOFMATERIALS', 'BLOB'], out: string[] = [];
  const files = tabs.filter((t) => t.elementType === 'BLOB'), bills = tabs.filter((t) => t.elementType === 'BILLOFMATERIALS'), variables = tabs.filter((t) => t.elementType === 'VARIABLESTUDIO');
  const drawings = tabs.filter((t) => t.elementType === 'DRAWING' || t.dataType === 'onshape-app/drawing'), other = tabs.filter((t) => !known.includes(t.elementType) && !drawings.includes(t));
  if (files.length) out.push(`${files.length === 1 ? 'A file' : `${files.length} files`} can’t be fetched: ${names(files)}. Download ${files.length === 1 ? 'it' : 'them'} in Onshape and open ${files.length === 1 ? 'it' : 'them'} here, which takes no call.`);
  if (drawings.length) out.push(`${drawings.length === 1 ? 'A drawing' : `${drawings.length} drawings`} can’t be brought over: ${names(drawings)}.`);
  if (bills.length) out.push(`${bills.length === 1 ? 'A bill' : `${bills.length} bills`} of materials follow${bills.length === 1 ? 's' : ''} from the assemblies, so there’s nothing to fetch.`);
  if (at.wvm === 'm' && variables.length) out.push(`Onshape doesn’t give the variables of a point in the history: ${names(variables)}. Use the address of a version or a workspace.`);
  if (other.length) out.push(`Can’t be brought over: ${names(other)}.`);
  return out;
}

/** What to ask for to get a Part Studio's finished shapes just as they were when its features were, or null if the answer doesn't say. */
export function shapeOf(features: string, eid: string, at: Where): OnshapeWhat | null {
  let then: unknown;
  try { then = JSON.parse(features).sourceMicroversion; } catch { return null; }
  return typeof then === 'string' && /^\w{1,64}$/.test(then) ? { kind: 'shapes', host: at.host, did: at.did, wvm: 'm', wvmid: then, eid } : null;
}
