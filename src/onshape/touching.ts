import type { Json } from './sketch';

type V2 = [number, number];
const far = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Points held to one that's linked, put exactly there. What the solver answers is rounded to 12 digits and what's linked isn't,
 * so a round boss on a round end would be 1e-11 mm beside it and not run on from its wall.
 */
export function linkedExactly(sketch: Json): Json {
  const entity = new Map<string, Json>(sketch.entities.map((e: Json) => [`${e.id}`, e])), moved = new Map<string, V2>();
  const linked = (ref: string): V2 | null => { const [id, k] = ref.split('.'), e = entity.get(id); return e?.type === 'projected' ? (k ? e.geometry?.[k] : e.geometry?.at) ?? null : null; };
  const own = (ref: string): V2 | null => { const [id, k] = ref.split('.'), e = entity.get(id); return !e || e.type === 'projected' ? null : (k ? e[k] : e.at) ?? null; };
  for (const c of sketch.constraints) {
    if (c.type !== 'coincident') continue;
    for (const [a, b] of [[`${c.a}`, `${c.b}`], [`${c.b}`, `${c.a}`]]) {
      const [to, is] = [linked(b), own(a)];
      if (to && is && far(to, is) < 1e-9 && far(to, is) > 0) moved.set(a, to);
    }
  }
  if (!moved.size) return sketch;
  const entities = sketch.entities.map((e: Json) => ({ ...e, ...Object.fromEntries(['start', 'end', 'center'].flatMap((k) => (moved.has(`${e.id}.${k}`) ? [[k, moved.get(`${e.id}.${k}`)]] : []))), ...(moved.has(`${e.id}`) ? { at: moved.get(`${e.id}`) } : {}) }));
  return { ...sketch, entities };
}

/**
 * Lines that touch a circle at each end, put on the circles' common tangent exactly. The solver stops within some 1e-11 mm, which
 * is right by every size there is, but a line that's 5e-11 mm inside a circle crosses it over 5e-5 mm, and the parts made from
 * it get edges that long. Only a line that nothing else holds is moved, and never by more than a solver's last step.
 */
export function touchingExactly(sketch: Json): Json {
  const entity = new Map<string, Json>(sketch.entities.map((e: Json) => [`${e.id}`, e]));
  const shape = (id: string): Json | undefined => { const e = entity.get(id); return e?.type === 'projected' ? e.geometry : e; };
  const round = (id: string) => { const g = shape(id); return g?.type === 'circle' ? { center: g.center as V2, radius: g.radius as number } : null; };
  const exact = new Map<number, { start: V2; end: V2 }>();
  for (const e of sketch.entities) {
    if (e.type !== 'line') continue;
    const own = `${e.id}`, touches = new Set<string>(), on: Record<string, string> = {};
    let alone = true;
    for (const c of sketch.constraints) {
      const named = Object.entries(c).filter(([k, v]) => k !== 'id' && k !== 'type' && `${v}`.split('.')[0] === own && typeof v === 'string');
      if (!named.length) continue;
      const mine = named[0][1] as string, other = `${c.a === mine ? c.b : c.a}`;
      if (named.length === 1 && c.type === 'tangent' && mine === own && round(other)) touches.add(other);
      else if (named.length === 1 && c.type === 'coincident' && mine !== own && round(other)) on[mine.split('.')[1]] = other;
      else alone = false;
    }
    if (!alone || !on.start || !on.end || on.start === on.end || !touches.has(on.start) || !touches.has(on.end)) continue;
    const [a, b] = [round(on.start)!, round(on.end)!], d = far(a.center, b.center);
    if (d < 1e-6) continue;
    const u: V2 = [(b.center[0] - a.center[0]) / d, (b.center[1] - a.center[1]) / d];
    // On either side of the middles' line, with the circles on one side of the line or on both.
    let best: { start: V2; end: V2; off: number } | null = null;
    for (const side of [1, -1]) for (const cross of [1, -1]) {
      const cos = (a.radius - cross * b.radius) / d;
      if (Math.abs(cos) >= 1) continue;
      const sin = side * Math.sqrt(1 - cos * cos), n: V2 = [u[0] * cos - u[1] * sin, u[1] * cos + u[0] * sin];
      const start: V2 = [a.center[0] + a.radius * n[0], a.center[1] + a.radius * n[1]], end: V2 = [b.center[0] + cross * b.radius * n[0], b.center[1] + cross * b.radius * n[1]];
      const off = Math.max(far(start, e.start), far(end, e.end));
      if (!best || off < best.off) best = { start, end, off };
    }
    if (best && best.off < 1e-6) exact.set(e.id, { start: best.start, end: best.end });
  }
  return exact.size ? { ...sketch, entities: sketch.entities.map((e: Json) => ({ ...e, ...(exact.get(e.id) ?? {}) })) } : sketch;
}
