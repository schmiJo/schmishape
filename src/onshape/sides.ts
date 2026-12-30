// On which side of a line something at a distance from it is. Onshape says so with every such size, which tells what's meant
// when the thing it's measured from has moved since the sketch was drawn: the solver only knows the nearest side.
type Json = any;
type V2 = [number, number];

/** `other` is on the left of `line`, looking from its start to its end, or on its right. `gap` is how far off it should be. */
export interface Side { line: string; other: string; left: boolean; gap: number }

const spot = (all: Map<string, Json>, ref: string): V2 | null => {
  if (ref === 'origin') return [0, 0];
  const [id, end] = ref.split('.'), e = all.get(id), g = e?.geometry ?? e;
  if (!g) return null;
  if (end) return g[end] ?? null;
  return g.at ?? g.center ?? (g.start && g.end ? [(g.start[0] + g.end[0]) / 2, (g.start[1] + g.end[1]) / 2] : null);
};
const mapped = (entities: Json[]) => new Map<string, Json>(entities.map((e) => [`${e.id}`, e]));

/** How far left of the line it is, and which way left is. */
function off(all: Map<string, Json>, s: Side): { by: number; left: V2 } | null {
  const l = all.get(s.line), g = l?.geometry ?? l, p = spot(all, s.other);
  if (!g?.start || !g.end || !p) return null;
  const d: V2 = [g.end[0] - g.start[0], g.end[1] - g.start[1]], n = Math.hypot(...d);
  if (n < 1e-9) return null;
  const left: V2 = [-d[1] / n, d[0] / n];
  return { by: (p[0] - g.start[0]) * left[0] + (p[1] - g.start[1]) * left[1], left };
}

/** Those that are on the wrong side. */
export function wrongSides(entities: Json[], sides: Side[]): Side[] {
  const all = mapped(entities);
  return sides.filter((s) => { const o = off(all, s); return !!o && Math.abs(o.by) > 1e-6 && o.by > 0 !== s.left; });
}

/** The sketch with one such line put on its right side to begin with, in up to three ways: with all that hangs together
 * with it, with only what's on it, and with everything. */
export function acrossIt(sketch: Json, s: Side): Json[] {
  const all = mapped(sketch.entities), o = off(all, s);
  if (!o) return [];
  const other = all.get(s.other.split('.')[0]), round = s.other.includes('.') ? 0 : ((other?.geometry ?? other)?.radius ?? 0);
  const by = o.by - (s.left ? 1 : -1) * (s.gap + round), move: V2 = [o.left[0] * by, o.left[1] * by];
  const own = (id: string) => all.has(id) && all.get(id).type !== 'projected';
  const pairs = (sketch.constraints as Json[]).filter((c) => (c.type === 'coincident' || c.type === 'midpoint')).map((c) => [String(c.a ?? c.point), String(c.b ?? c.line)]);
  const hangs = new Set([s.line]);
  for (let more = true; more;) {
    more = false;
    for (const [a, b] of pairs.map((p) => p.map((x) => x.split('.')[0]))) if (own(a) && own(b) && hangs.has(a) !== hangs.has(b)) { hangs.add(a).add(b); more = true; }
  }
  const ends = new Set([`${s.line}.start`, `${s.line}.end`]);
  for (let more = true; more;) {
    more = false;
    for (const [a, b] of pairs) for (const [x, y] of [[a, b], [b, a]]) if ((ends.has(x) || x === s.line) && own(y.split('.')[0]) && !ends.has(y) && (y.includes('.') || all.get(y).type === 'point')) { ends.add(y); more = true; }
  }
  const moved = (which: (id: string, at: string) => boolean) => ({
    ...sketch,
    entities: sketch.entities.map((e: Json) => (e.type === 'projected' ? e : { ...e, ...Object.fromEntries(['start', 'end', 'center', 'at'].filter((k) => e[k] && which(`${e.id}`, k)).map((k) => [k, [e[k][0] + move[0], e[k][1] + move[1]]])) })),
  });
  return [moved((id) => hangs.has(id)), moved((id, k) => ends.has(k === 'at' ? id : `${id}.${k}`)), moved(() => true)];
}

/** The lines that are drawn exactly level or upright, and came out within a degree of it, but not at it. */
export function nearlyLevel(drawn: Json[], solved: Json[]): Json[] {
  const out: Json[] = [];
  for (const e of drawn) {
    const now = e.type === 'line' ? solved.find((x) => x.id === e.id) : null;
    if (!now) continue;
    const [a, b] = [e, now].map((l) => [Math.abs(l.end[0] - l.start[0]), Math.abs(l.end[1] - l.start[1])]);
    for (const [along, across, type] of [[0, 1, 'horizontal'], [1, 0, 'vertical']] as [number, number, string][]) {
      if (a[along] > 1e-6 && a[across] < 1e-9 * a[along] && b[across] > 1e-6 * b[along] && b[across] < 0.0175 * b[along]) out.push({ type, a: `${e.id}` });
    }
  }
  return out;
}
