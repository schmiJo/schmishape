import { createSignal } from 'solid-js';
import { facesMadeIn, facesOf } from '../assembly/store';
import { doc, faceList, mesh } from '../store/doc';
import { sketchPlane } from '../store/planes';
import { activeTabId, inAssembly, tabDocumentText } from '../store/tabs';
import { mode } from '../store/ui';
import type { Use } from '../store/uses';
import { view } from '../viewport/instance';
import { cross, dot, normalize, quatRotate, sub, type Quat, type V3 } from '../viewport/math';

/** Whether the view goes to where a variable is used while that's shown. It's the person's, whatever document is open. */
const KEY = 'schmishape.go-to-uses';
const load = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
const [goesToUses, setSignal] = createSignal(load());
export { goesToUses };
export function setGoesToUses(on: boolean) {
  setSignal(on);
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* It only costs remembering this for next time. */ }
}
window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) setSignal(load()); });

const isSketch = (f: any) => f?.type === 'constrained_sketch' || f?.type === 'sketch';
/** What a feature has on show: itself, or for a sketch the features made from it. */
function shapesOf(features: any[], id: number): number[] {
  if (!isSketch(features.find((f) => f.id === id))) return [id];
  const names = (v: any, under: boolean): boolean => (typeof v === 'number' ? under && v === id
    : Array.isArray(v) ? v.some((x) => names(x, under))
    : !!v && typeof v === 'object' && Object.entries(v).some(([k, x]) => names(x, /^(sketch(es)?|profiles?|path|guides?|regions?)$/.test(k))));
  return features.filter((f) => f.id !== id && !isSketch(f) && !f.suppressed && names(f, false)).map((f) => f.id);
}
const madeBy = (ids: number[]) => { const starts = ids.map((i) => `f${i}:`); return (name: string) => starts.some((s) => name.startsWith(s)); };

/** The faces an assembly shows of what uses in its Part Studios made, by the mesh's numbers, on every instance and copy. */
export function facesInAssembly(uses: Use[]): number[] {
  const out = new Set<number>(), byTab = new Map<string, number[]>();
  for (const u of uses) if (u.tab && u.feature !== undefined && !u.off && u.tab !== activeTabId()) byTab.set(u.tab, [...(byTab.get(u.tab) ?? []), u.feature]);
  for (const [tab, ids] of byTab) {
    let features: any[];
    try { features = JSON.parse(tabDocumentText(tab) ?? '{}').features ?? []; } catch { continue; }
    for (const i of facesMadeIn(tab, madeBy(ids.flatMap((id) => shapesOf(features, id))))) out.add(i);
  }
  return [...out];
}

/** The faces of the open Part Studio that uses in it made, and the planes of the sketches whose dimensions they are. */
async function facesInStudio(uses: Use[]) {
  const here = uses.filter((u) => u.tab === activeTabId() && u.feature !== undefined && !u.off), features = JSON.parse(JSON.stringify(doc.features));
  const made = madeBy([...new Set(here.flatMap((u) => shapesOf(features, u.feature!)))]);
  const faces = (await faceList()).flatMap((f, i) => (made(f.name) ? [i] : []));
  const flat = here.filter((u) => u.dim !== undefined).map((u) => doc.features.find((f) => f.id === u.feature)).filter((f) => f && isSketch(f)).map((f) => { const p = sketchPlane(f); return normalize(cross(p.x, p.y)); });
  return { faces, flat };
}

/** Looks from the corners, from above first. */
const CORNERS: V3[] = [1, -1].flatMap((z) => [[1, -1], [1, 1], [-1, -1], [-1, 1]].map(([x, y]) => normalize([x, y, z * 0.8])));
/** So many rays at most are tried against the model's triangles for one move, so that it starts at once. */
const TRIES = 12e6;

/** The way to look from which most of these faces can be seen, or the way it looks now if that's nearly as good. */
function lookAt(wanted: Set<number>, flat: V3[], now: Quat): Quat {
  const m = mesh()!, r = view.renderer!, at = (v: number): V3 => [m.positions[3 * v], m.positions[3 * v + 1], m.positions[3 * v + 2]];
  const all = m.indices.length / 3, mine: number[] = [];
  for (let t = 0; t < all; t++) if (wanted.has(m.faceIds[m.indices[3 * t]])) mine.push(t);
  const most = Math.max(4, Math.min(24, Math.floor(TRIES / all / (CORNERS.length + 1)))), step = Math.max(1, mine.length / most);
  const spots = Array.from({ length: Math.min(most, mine.length) }, (_, i) => {
    const t = mine[Math.floor(i * step)], [a, b, c] = [0, 1, 2].map((k) => at(m.indices[3 * t + k]));
    return { t, p: [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3) as V3, n: normalize(cross(sub(b, a), sub(c, a))) };
  });
  const covered = (p: V3, own: number, d: V3) => {
    for (let t = 0; t < all; t++) {
      if (t === own) continue;
      const i = 3 * t, a = 3 * m.indices[i], b = 3 * m.indices[i + 1], c = 3 * m.indices[i + 2], P = m.positions;
      const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2], e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
      const hx = d[1] * e2z - d[2] * e2y, hy = d[2] * e2x - d[0] * e2z, hz = d[0] * e2y - d[1] * e2x, det = e1x * hx + e1y * hy + e1z * hz;
      if (Math.abs(det) < 1e-12) continue;
      const sx = p[0] - P[a], sy = p[1] - P[a + 1], sz = p[2] - P[a + 2], u = (sx * hx + sy * hy + sz * hz) / det;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
      if (v < 0 || u + v > 1) continue;
      if ((e2x * qx + e2y * qy + e2z * qz) / det > 1e-3) return true;
    }
    return false;
  };
  const seen = (back: V3) => {
    // A sketch seen edge on has dimensions nobody can read.
    const readable = flat.every((n) => Math.abs(dot(n, back)) > 0.4) ? 1 : 0.3;
    return readable * (spots.length ? spots.filter((s) => dot(s.n, back) > 0.15 && !covered(s.p, s.t, back)).length / spots.length : 1);
  };
  const back = quatRotate(now, [0, 0, 1]), here = seen(back);
  let best = { back, score: here };
  // Of two as good the one that turns the view less.
  for (const c of [...CORNERS].sort((a, b) => dot(b, back) - dot(a, back))) { const score = seen(c); if (score > best.score + 0.05) best = { back: c, score }; }
  if (best.back === back || here >= 0.6 * best.score) return now;
  const right = normalize(cross([0, 0, 1], best.back));
  return r.camera.rotFromBasis(right, cross(best.back, right), best.back);
}

interface Place { target: V3; rot: Quat; halfH: number }
const going = (): Place | null => { const c = view.renderer?.camera as any; if (!c) return null; const g = c.anim?.to ?? c; return { target: [...g.target] as V3, rot: [...g.rot] as Quat, halfH: g.halfH }; };
const same = (a: Place, b: Place) => Math.hypot(...sub(a.target, b.target)) <= 1e-6 * Math.max(a.halfH, 1) && Math.abs(a.halfH - b.halfH) <= 1e-6 * a.halfH && a.rot.every((x, i) => Math.abs(x - b.rot[i]) < 1e-6);
/** Where the view was before the first move, and where the last one took it, in this tab. */
let from: Place | null = null, to: Place | null = null, tab: string | null = null, turn = 0;

/** Moves the view so that what these uses made can be seen well. False while there's nothing of it on show. */
export async function goToUses(uses: Use[]): Promise<boolean> {
  const mine = ++turn, r = view.renderer, m = mesh();
  if (!goesToUses() || !r || !m?.indices.length || mode() !== 'part') return false;
  let faces: number[], flat: V3[] = [];
  if (inAssembly()) {
    faces = [...facesInAssembly(uses), ...facesOf(uses.filter((u) => u.tab === activeTabId()).flatMap((u) => u.instances ?? []))];
  } else ({ faces, flat } = await facesInStudio(uses));
  if (mine !== turn || mesh() !== m || !faces.length) return false;
  const wanted = new Set(faces), min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const v of m.indices) if (wanted.has(m.faceIds[v])) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], m.positions[3 * v + k]); max[k] = Math.max(max[k], m.positions[3 * v + k]); }
  if (!Number.isFinite(min[0])) return false;
  // Not closer than shows what's round it, or a small hole would fill the view.
  const least = Math.hypot(...sub(m.max, m.min)) * 0.1;
  for (let k = 0; k < 3; k++) { const more = least - (max[k] - min[k]) / 2; if (more > 0) { min[k] -= more; max[k] += more; } }
  const now = going()!;
  if (tab !== activeTabId() || !to || !same(now, to)) from = now;
  tab = activeTabId();
  r.camera.fitBox(min, max, 520, lookAt(wanted, flat, now.rot));
  to = going();
  view.redraw();
  return true;
}
/** Takes the view back to where it was, unless the person has moved it since. */
export function backFromUses() {
  turn++;
  const now = going();
  if (from && to && now && tab === activeTabId() && same(now, to)) { view.renderer!.camera.animateTo(from, 520); view.redraw(); }
  from = to = tab = null;
}
