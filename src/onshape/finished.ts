import type { Json } from './sketch';
import { covered, faceHere, lineHere, readShapes, sameSurface, TOLERANCE, touching, type Area, type Line } from './compare';
import { idParts } from './links';
import { crossed, dot, minus, plus, size, times, type Corner, type Edge, type Face, type Frame, type V3 } from './model';

/**
 * What a Part Studio's finished shapes tell while it's brought over, if they were fetched. A thing keeps its id in Onshape
 * for as long as it's there, so one that a feature picked and that's still there at the end was then where it is now. It's
 * looked for here in that place. Where nothing's there, its name has to do: something before it isn't as it is there.
 */
export class Finished {
  private readonly corners = new Map<string, V3>();
  private readonly lines = new Map<string, Line>();
  private readonly areas = new Map<string, Area>();

  constructor(answer: Json | null) {
    for (const s of readShapes(answer) ?? []) {
      for (const c of s.corners) this.corners.set(c.id, c.at);
      for (const e of s.edges) this.lines.set(e.id, e);
      for (const f of s.faces) this.areas.set(f.id, f);
    }
    for (const id of [...this.corners.keys(), ...this.lines.keys()]) {
      const step = idParts(id)?.step;
      if (step) this.made.set(step, [...(this.made.get(step) ?? []), id]);
    }
  }
  private readonly made = new Map<string, string[]>();
  has = (id: string) => this.corners.has(id) || this.lines.has(id) || this.areas.has(id);
  get any() { return this.areas.size > 0; }
  isEdge = (id: string) => this.lines.has(id);

  /** Which of these features made what's numbered by a step: the one whose edges and corners here are where those of that step are. */
  makerOf(step: string, among: number[], corners: Corner[], edges: Edge[]): number | undefined {
    const n = new Map<number, number>(among.map((f) => [f, 0]));
    for (const id of (this.made.get(step) ?? []).slice(0, 40)) {
      const it = this.corners.has(id) ? this.corner(id, corners).map((c) => c.vertex?.faces ?? []) : this.edges(id, edges).map((e) => e.select?.between ?? []);
      if (!it.length) continue;
      // Where two of them meet it was made by the later one.
      const by = it.flat().flatMap((k: string) => [...String(k).matchAll(/f(\d+)/g)].map((m) => Number(m[1]))).filter((f) => n.has(f));
      if (by.length) n.set(Math.max(...by), n.get(Math.max(...by))! + 1);
    }
    const [a, b] = [...n].sort((x, y) => y[1] - x[1]);
    return a && a[1] > (b?.[1] ?? 0) ? a[0] : undefined;
  }

  corner(id: string, here: Corner[]): Corner[] {
    const at = this.corners.get(id);
    return at ? here.filter((c) => size(minus(c.at, at)) < TOLERANCE).slice(0, 1) : [];
  }
  /** The edges here along it. One that was longer when it was picked still is one of them. */
  edges(id: string, here: Edge[]): Edge[] {
    const line = this.lines.get(id);
    if (!line) return [];
    const seen = here.map((e) => ({ e, l: lineHere(e) })), whole = seen.filter((x) => covered(x.l, [line]));
    return (whole.length ? whole : seen.filter((x) => touching(line, x.l))).map((x) => x.e);
  }
  /** The faces here on its surface which share an edge with it, or else the only one on it. */
  faces(id: string, here: Face[], edges: Edge[]): Face[] {
    const area = this.areas.get(id);
    if (!area || area.kind === 'other') return [];
    const on = here.filter((f) => { const a = faceHere(f); return a.kind !== 'other' && sameSurface(area, a); });
    if (new Set(on.map((f) => f.key)).size < 2) return on;
    const along = on.filter((f) => edges.some((e) => e.faces.some((g) => g.key === f.key) && area.edges.some((l) => touching(l, lineHere(e)))));
    return along;
  }
  /** How many of these faces lie on a surface that the finished shapes have too. */
  seen(here: Face[]): number {
    const areas = [...this.areas.values()].filter((a) => a.kind !== 'other');
    return here.filter((f) => { const a = faceHere(f); return a.kind !== 'other' && areas.some((x) => sameSurface(x, a)); }).length;
  }
  /** How far from a sketch's plane the places are that its finished round walls, square to it, are kept by. */
  sweptTo(from: Frame): number[] {
    return [...this.areas.values()].filter((a) => a.kind === 'cylinder' && a.through && a.way && size(crossed(a.way, from.normal)) < 1e-6).map((a) => Math.abs(dot(minus(a.through!, from.origin), from.normal)));
  }
  /**
   * The straight edges here between two flat faces that a fillet or an equal chamfer of this size took off, by what it left:
   * a round or flat face just where that puts it. Pieces of one edge are one.
   */
  takenOff(round: boolean, d: number, here: Edge[]): Edge[][] {
    const out: { edges: Edge[]; at: V3; way: V3 }[] = [], left = [...this.areas.values()].filter((a) => (round ? a.kind === 'cylinder' && Math.abs(a.radius! - d) < TOLERANCE : a.kind === 'plane'));
    for (const e of here) {
      if (e.curve !== 'line' || !e.start || !e.end || e.faces.length !== 2) continue;
      const [a, b] = e.faces.map(faceHere);
      if (a.kind !== 'plane' || b.kind !== 'plane') continue;
      const long = size(minus(e.end, e.start)), way = times(minus(e.end, e.start), 1 / long), c = dot(a.way!, b.way!);
      if (!(long > TOLERANCE) || Math.abs(c) > 1 - 1e-6) continue;
      // Along each face, away from the other, or toward it where the edge goes in.
      const [u, v] = [[a, b], [b, a]].map(([f, g]) => times(minus(g.way!, times(f.way!, c)), 1 / Math.sqrt(1 - c * c)));
      const there = [-1, 1].some((k) => {
        const p = plus(e.start!, times(u, k * d)), q = plus(e.start!, times(v, k * d)), n = crossed(way, minus(p, q)), mid = plus(e.start!, times(plus(a.way!, b.way!), (k * d) / (1 + c)));
        return left.some((f) => {
          const on = round ? size(crossed(f.way!, way)) < 1e-6 && size(crossed(minus(mid, f.through!), way)) < TOLERANCE : size(crossed(f.way!, n)) < 1e-6 * size(n) && Math.abs(dot(minus(p, f.through!), f.way!)) < TOLERANCE;
          if (!on) return false;
          // It has to be beside this edge, and between where it starts on the one face and on the other.
          const [p0, q0] = round ? [[a, u], [b, v]].map(([f]) => plus(mid, times((f as Area).way!, -k * d))) : [p, q];
          return [p0, q0].some((x) => f.edges.some((l) => l.on?.kind === 'line' && size(crossed(minus(l.ends[0], x), way)) < TOLERANCE && size(crossed(minus(l.ends[1], x), way)) < TOLERANCE
            && Math.min(Math.max(...l.ends.map((y) => dot(minus(y, e.start!), way))), long) - Math.max(Math.min(...l.ends.map((y) => dot(minus(y, e.start!), way))), 0) > TOLERANCE));
        });
      });
      if (!there) continue;
      const same = out.find((o) => size(crossed(o.way, way)) < 1e-6 && size(crossed(minus(e.start!, o.at), way)) < TOLERANCE);
      if (same) same.edges.push(e); else out.push({ edges: [e], at: e.start, way });
    }
    return out.map((o) => o.edges);
  }
}
