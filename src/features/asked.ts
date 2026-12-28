// Picks that are questions: “the topmost face”, “the rims of all M3 holes”. The kernel answers them at every rebuild, an
// agent writes them, and the dialogs show each as one pick of however many it finds.
import type { EdgeInfo, FaceInfo } from '../store/doc';
import { isAsk } from '../text/query';

/** What a question found in the model a list of faces or edges is of: faces' keys, or edges' selections as text. */
const found = new WeakMap<object, Map<string, Set<string>>>();
const js = (v: unknown) => JSON.stringify(v);

/** The questions among a feature's own fields. */
export function asksIn(f: any): any[] {
  const out: any[] = [], look = (v: any) => { if (isAsk(v)) out.push(v); else if (v && typeof v === 'object') Object.values(v).forEach(look); };
  if (f) { const { sketch: _s, app: _a, ...rest } = f; look(rest); }
  return out;
}
export function setAnswers(lists: { faces: FaceInfo[]; edges: EdgeInfo[] }, answers: { ask: any; picks: unknown[] }[], text: (select: unknown) => string) {
  const of = (faces: boolean) => new Map(answers.filter((a) => 'faces' in a.ask === faces).map((a) => [js(a.ask), new Set(a.picks.map((p) => (faces ? String(p) : text(p))))]));
  found.set(lists.faces, of(true));
  found.set(lists.edges, of(false));
}
/** The faces or edges a pick of a dialog's finds, if it's a question that has been answered for this list. */
export const answered = (ask: unknown, list: object | undefined) => (isAsk(ask) && list ? found.get(list)?.get(js(ask)) ?? new Set<string>() : null);

/** Fields with a list of faces, which a question can stand in place of. */
const LISTS = ['faces', 'open'];
/** For the dialogs, whose boxes hold lists: a question in place of a list of faces is a list of one. */
export function asList(f: any): any {
  const hit = LISTS.filter((k) => isAsk(f[k]));
  return hit.length ? { ...f, ...Object.fromEntries(hit.map((k) => [k, [f[k]]])) } : f;
}
/** And back. With other faces picked beside it, it's one question for all of them. */
export function fromList(f: any): any {
  if (!f) return f;
  const hit = LISTS.filter((k) => Array.isArray(f[k]) && f[k].some(isAsk));
  if (!hit.length) return f;
  const one = (list: any[]) => (list.length === 1 ? list[0] : { faces: { any: list.map((x) => (isAsk(x) ? x.faces : { face: x })) } });
  return { ...f, ...Object.fromEntries(hit.map((k) => [k, one(f[k])])) };
}
