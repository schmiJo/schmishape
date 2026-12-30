import type { Json } from './sketch';
import { covered, faceHere, lineHere, readShapes, sameSurface, TOLERANCE, touching, type Area, type Line } from './compare';
import { minus, size, type Corner, type Edge, type Face, type V3 } from './model';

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
  }
  has = (id: string) => this.corners.has(id) || this.lines.has(id) || this.areas.has(id);
  isEdge = (id: string) => this.lines.has(id);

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
}
