import { dist2, drawn, isProjected, segPoints, type Con, type SketchData, type V2 } from './geometry';
import type { PartEdge } from './parts';

/** Two ends that all but meet: too far apart for the kernel to close an area there, too close together to be seen. */
export interface Gap { a: string; b: string; size: number; /** What may be let go so that they can meet, one after the other. */ slack: number[] }

const LINKED = 1e-6;

/** The gaps of a sketch between ends that are on nothing else, the smallest first. */
export function gapsOf(d: SketchData): Gap[] {
  const ends: { ref: string; id: number; p: V2; len: number; linked: boolean }[] = [];
  for (const raw of d.entities) {
    const e = drawn(raw);
    if (e.construction || !e.start || !e.end) continue;
    const len = e.type === 'arc' ? Math.max(dist2(e.start, e.end), e.radius ?? 0) : dist2(e.start, e.end);
    for (const side of ['start', 'end'] as const) ends.push({ ref: `${e.id}.${side}`, id: e.id, p: e[side]!, len, linked: isProjected(raw) });
  }
  const loose = ends.filter((x) => !ends.some((y) => y.id !== x.id && dist2(x.p, y.p) < LINKED));
  const out: Gap[] = [];
  loose.forEach((x, i) => {
    for (const y of loose.slice(i + 1)) {
      if (y.id === x.id || (x.linked && y.linked)) continue;
      const size = dist2(x.p, y.p);
      if (size > 0.005 * Math.min(x.len, y.len)) continue;
      const mine = [x.ref, y.ref];
      // Only where an end was put on a curve gives way. Sizes, directions and what's on a point stay.
      const slack = d.constraints.filter((c) => c.type === 'coincident' && [[c.a, c.b], [c.b, c.a]].some(([p, q]) => mine.includes(String(p)) && /^\d+$/.test(String(q)))).map((c) => c.id);
      out.push({ a: x.ref, b: y.ref, size, slack });
    }
  });
  return out.sort((x, y) => x.size - y.size);
}

/** The constraint an end has with the other's curve says less than the two ends meeting, so it goes first. */
export const saidByMeeting = (g: Gap, c: Con) => {
  const [x, y] = [g.a, g.b].map((r) => r.split('.')[0]);
  const is = (p: unknown, q: unknown) => (String(p) === g.a && String(q) === y) || (String(p) === g.b && String(q) === x);
  return is(c.a, c.b) || is(c.b, c.a);
};

const inside = (loop: V2[], [x, y]: V2) => {
  let is = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [ax, ay] = loop[i], [bx, by] = loop[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) is = !is;
  }
  return is;
};
const toEdge = (loop: V2[], p: V2) => Math.min(...loop.map((a, i) => {
  const b = loop[(i + 1) % loop.length], u = [b[0] - a[0], b[1] - a[1]], l = u[0] ** 2 + u[1] ** 2;
  const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]) / l)) : 0;
  return Math.hypot(a[0] + u[0] * t - p[0], a[1] + u[1] * t - p[1]);
}));

/** The holes of the face a sketch is on, each as its edges' numbers: every loop of its edges but the one around it. */
export function holesOf(edges: PartEdge[], face: string): number[][] {
  const mine = edges.flatMap((e, i) => (e.faces.includes(face) && e.faces.some((f) => f !== face) && e.pts.length > 1 ? [i] : []));
  const at = (p: number[]) => p.map((c) => (Math.round(c * 1e5) / 1e5 + 0).toFixed(5)).join();
  const loops: { ids: number[]; ends: Set<string> }[] = [];
  for (const i of mine) {
    const ends = new Set([at(edges[i].start), at(edges[i].end)]);
    const met = loops.filter((l) => [...ends].some((k) => l.ends.has(k)));
    for (const l of met) loops.splice(loops.indexOf(l), 1);
    loops.push({ ids: [...met.flatMap((l) => l.ids), i], ends: new Set([...met.flatMap((l) => [...l.ends]), ...ends]) });
  }
  const size = (ids: number[]) => {
    const pts = ids.flatMap((i) => edges[i].pts);
    return Math.hypot(...[0, 1, 2].map((k) => { const v = pts.map((p) => p[k]); return v.reduce((a, b) => Math.max(a, b)) - v.reduce((a, b) => Math.min(a, b)); }));
  };
  const outer = loops.reduce((best, l) => Math.max(best, size(l.ids)), 0);
  return loops.filter((l) => size(l.ids) < outer - 1e-6).map((l) => l.ids);
}

/** Whether some of an outline runs through a closed area, clear of what's drawn around it. */
export function runsThrough(regions: any[], pts: V2[]) {
  const box = Math.max(...[0, 1].map((k) => Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k]))));
  return regions.some((r) => {
    const [outer, ...holes]: V2[][] = [r.outer, ...r.holes].map((l: any[]) => l.flatMap(segPoints));
    return pts.some((p) => inside(outer, p) && !holes.some((h) => inside(h, p)) && [outer, ...holes].every((l) => toEdge(l, p) > box * 0.01));
  });
}
