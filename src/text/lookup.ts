// Looking queries up: before each feature that has one is built, the model as it stands there is asked for its faces and
// edges, and the query becomes a selection the kernel takes. Meant to move into the kernel, which wouldn't have to stop for it.
import { evaluateAll } from './expression';
import { Names } from './names';
import { Finder, readQuery, type Edge, type Face, type Model } from './query';
import { at, keptIn } from './write';

export type Call = (tool: string, args?: object) => Promise<string>;
export interface Missed { feature: number; field: string; message: string }

/** What the kernel says of the model that's open, with each edge's faces. */
export async function readModel(call: Call, doc: any): Promise<Model> {
  const faces: Face[] = [], edges: Edge[] = [], bodies: { body: string }[] = JSON.parse(await call('bodies_list').catch(() => '[]'));
  for (const { body } of bodies) {
    const own: Face[] = JSON.parse(await call('faces_list', { body })).map((f: any, i: number) => ({ ...f, body, at: i }));
    faces.push(...own);
    for (const e of JSON.parse(await call('edges_list', { body }))) {
      const sides: string[] = e.select?.between ?? e.name.split('|');
      const by = sides.flatMap((s) => {
        const hit = own.filter((f) => f.key === s || f.name === s);
        // Several faces have the name, as copies do, and the edge doesn't say which: it's the one it lies in.
        return hit.length < 2 ? hit : hit.filter((f) => f.surface !== 'plane' || Math.abs(f.normal.reduce((t, n, i) => t + n * (e.midpoint[i] - f.center[i]), 0)) < 1e-6);
      });
      edges.push({ ...e, body, at: edges.length, faces: by });
    }
  }
  return { faces, edges, features: doc.features, parts: doc.app?.parts ?? {}, values: evaluateAll(doc.parameters ?? []) };
}

/** Sets something in a copy of a feature, by its path. */
function put(f: any, path: string, v: unknown): any {
  const [k, ...rest] = path.split('.'), copy: any = Array.isArray(f) ? [...f] : { ...f };
  copy[k] = rest.length ? put(copy[k], rest.join('.'), v) : v;
  return copy;
}

/**
 * The document with every query looked up in it, in order, as what one feature picks changes the next. `call` is an engine
 * that may be used up: it ends with some earlier state of the document open.
 */
export async function lookUp(doc: any, call: Call): Promise<{ doc: any; missed: Missed[]; changed: number[] }> {
  const queries = keptIn(doc).queries ?? {}, missed: Missed[] = [], changed: number[] = [], features = [...doc.features];
  if (!Object.keys(queries).length) return { doc, missed, changed };
  const known: any = structuredClone(queries), names = new Names(features, keptIn(doc).curves), any = { has: () => true, keys: () => [] };
  for (let i = 0; i < features.length; i++) {
    const own = queries[features[i].id];
    if (!own) continue;
    const said = JSON.parse((await call('document_open', { text: JSON.stringify({ ...doc, features: features.slice(0, i) }) })).replace(/^[^{]*/, ''));
    // With nothing to look in, what has to be said is why.
    const stuck = said.features?.find((f: any) => f.state === 'failed');
    if (stuck) { missed.push({ feature: stuck.id, field: '', message: stuck.error ?? 'This can’t be built.' }); break; }
    const model = await readModel(call, { ...doc, features: features.slice(0, i) }), find = new Finder(model, names);
    for (const [path, x] of Object.entries(own)) {
      const faces = x.q.startsWith('faces('), close = x.q.lastIndexOf(')');
      const r = find.find(readQuery(faces ? x.q.slice(6, close) + x.q.slice(close + 1) : x.q, 0, names, any, faces), faces);
      if ('error' in r) { missed.push({ feature: features[i].id, field: path, message: r.error }); continue; }
      const names1 = (f: Face) => (features[i].type === 'shell' || features[i].type === 'draft' ? f.name : f.key);
      const got = faces ? [...new Set((r.found as Face[]).map(names1))] : r.found.length === 1 ? (r.found[0] as Edge).select : { any: (r.found as Edge[]).map((e) => e.select) };
      if (JSON.stringify(at(features[i], path)) !== JSON.stringify(got)) { features[i] = put(features[i], path, got); if (!changed.includes(features[i].id)) changed.push(features[i].id); }
      known[features[i].id][path].got = got;
    }
    if (missed.length) break;
  }
  return { doc: { ...doc, features, app: { ...doc.app, text: { ...doc.app.text, queries: known } } }, missed, changed };
}
