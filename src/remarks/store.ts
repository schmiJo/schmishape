import { batch, createMemo, createRoot } from 'solid-js';
import { edgesPicked, facesPicked } from '../features/refs';
import { partLabel } from '../features/words';
import { selectionText } from '../text/query';
import { namesOf } from '../text/write';
import { doc, edgeList, faceList, findNow, keepRemarks, mesh, partLooks, type EdgeInfo, type FaceInfo } from '../store/doc';
import { clearSelection, setSelectedFeature, setSelectedPart, setSelection } from '../store/ui';
import { LONGEST, newId, remarksIn, together, whyGone, type Anchor, type Found, type Remark } from './model';

/** The open Part Studio's notes. */
export const remarks = createRoot(() => createMemo(() => remarksIn(doc)));

/** Where what each note is on is now. The kernel looks for what isn't there under its own name, as it would for a fillet. */
export async function findAll(list: Remark[]): Promise<Map<string, Found>> {
  const has = (k: string) => list.some((r) => r.on.some((a) => k in a));
  const faces = has('face') ? await faceList() : [], edges = has('edge') ? await edgeList() : [];
  const parts = mesh()?.parts ?? [], states = new Map(doc.steps.map((s) => [s.id, s.state as string])), out = new Map<string, Found>();
  const ask = async (a: Anchor): Promise<Parameters<typeof together>[0][number]> => {
    if ('of' in a) { if (doc.features.some((f) => f.id === a.of)) return { features: [a.of] }; }
    else if ('body' in a) { const i = parts.findIndex((p) => p.name === a.body); if (i >= 0) return { parts: [i] }; }
    else if ('face' in a) {
      const now = facesPicked(a.face, faces);
      if (now.length) return { faces: now };
      const keys = new Set((await findNow({ faces: { face: a.face } }))?.map((x) => x.key));
      if (keys.size) return { faces: faces.flatMap((f, i) => (keys.has(f.key) ? [i] : [])) };
    } else {
      const now = edgesPicked(a.edge, edges);
      if (now.length) return { edges: now };
      const found = await findNow({ edges: a.edge });
      if (found?.length) return { edges: [...new Set(found.flatMap((x) => edgesPicked(x.select, edges)))] };
    }
    return whyGone(a, doc.features, states);
  };
  for (const r of list) {
    const f = together(await Promise.all(r.on.map(ask)));
    out.set(r.id, f.state === 'gone' && r.about ? { ...f, why: `${f.why} It was ${r.about}.` } : f);
  }
  return out;
}

/** What something is called in the text, as other tools take it. */
export function anchorText(a: Anchor, names = namesOf(doc)): string {
  try { return 'of' in a ? names.feature(a.of) : 'body' in a ? `part(${names.key(a.body)})` : 'face' in a ? names.key(a.face) : selectionText(a.edge, names); } catch { return JSON.stringify(a); }
}
const at = (p: readonly number[]) => p.map((v) => Number(v.toFixed(1))).join(', ');
/** And in words, to be known by once it's gone. */
async function inWords(on: Anchor[]): Promise<string> {
  const one = on[0], more = on.length > 1 ? ` and ${on.length - 1} more` : '', names = namesOf(doc);
  if ('of' in one) return `the feature ${doc.features.find((f) => f.id === one.of)?.name ?? one.of}${more}`;
  if ('body' in one) return `the part ${partLabel(mesh()?.parts ?? [], one.body, partLooks())}${more}`;
  if ('face' in one) { const f: FaceInfo | undefined = (await faceList())[facesPicked(one.face, await faceList())[0]]; return `the face ${anchorText(one, names)}${f ? ` at ${at(f.center)}` : ''}${more}`; }
  const e: EdgeInfo | undefined = (await edgeList())[edgesPicked(one.edge, await edgeList())[0]];
  return `the edge ${anchorText(one, names)}${e ? ` at ${at(e.midpoint)}` : ''}${more}`;
}

const tidy = (t: string) => t.replace(/\r\n?/g, '\n').trim().slice(0, LONGEST);
export async function addRemark(r: { text: string; on: Anchor[]; by?: 'agent' }): Promise<string> {
  const text = tidy(r.text);
  if (!text) throw new Error('There’s nothing written in it.');
  if (!r.on.length) throw new Error('Say what it’s on.');
  const about = await inWords(r.on), id = newId(remarks().map((x) => x.id));
  await keepRemarks((list) => [...list, { id, text, on: JSON.parse(JSON.stringify(r.on)), about, ...(r.by ? { by: r.by } : {}) }]);
  return id;
}
export async function changeRemark(id: string, to: { text?: string; on?: Anchor[]; done?: boolean; answer?: string }) {
  const about = to.on ? await inWords(to.on) : undefined;
  if (to.text !== undefined && !tidy(to.text)) throw new Error('There’s nothing written in it. A note that isn’t needed is deleted.');
  await keepRemarks((list) => list.map((r: Remark) => {
    if (r.id !== id) return r;
    const { done, answer, ...rest } = r, said = to.answer === undefined ? answer : tidy(to.answer);
    return { ...rest, ...(to.text === undefined ? {} : { text: tidy(to.text) }), ...(to.on ? { on: JSON.parse(JSON.stringify(to.on)), about } : {}), ...((to.done ?? done) ? { done: true as const } : {}), ...(said ? { answer: said } : {}) };
  }));
}
export const deleteRemark = (id: string) => keepRemarks((list) => list.filter((r: Remark) => r.id !== id));

/** Selects what a note is on. */
export function selectFound(f: Found | undefined) {
  batch(() => {
    clearSelection();
    if (!f) return;
    if (f.faces.length || f.edges.length) setSelection({ faces: f.faces, edges: f.edges });
    else if (f.parts.length) setSelectedPart(f.parts[0]);
    else if (f.features.length) setSelectedFeature(f.features[0]);
  });
}
