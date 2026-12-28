// What ties an offset's or a pattern's copies to their originals, beyond what the sketch file itself can say.
//
// The kernel's sketch has no offset or pattern constraint, so the app makes them from the ones it has: a distance for
// each offset curve, and for each copy in a pattern, its points held at so far from the original's. Those all take one
// value, or a multiple of it, so only one of them shows, the lead, and typing a new value into it sets the rest. A
// circular pattern also needs construction lines to measure its angles from. Those helpers, and the constraints that
// only serve them, stay out of sight. All of this is kept with the document, by sketch feature, in its app data.
import type { Con, SketchData } from './geometry';

/**
 * One shown value and the hidden ones that follow it, each that many times it. `hold` is the originals, which stay put
 * while a new value goes in, so the copies move to it rather than the originals moving to meet them.
 */
export interface Tie { lead: number; follow: [number, number][]; hold?: number[] }
export interface SketchLinks {
  /** Helper entities, out of sight, with the entities they serve: when any of those goes, so does the helper. */
  helpers: Record<string, number[]>;
  /** Constraints out of sight. */
  hiddenCons: number[];
  ties: Tie[];
  /**
   * For a spline drawn through points, its parameter at each of them: the kernel keeps only control points. `pins` are
   * the sketch's points that some of them are held on, by which one they hold.
   */
  splines: Record<string, Spots>;
  /**
   * For a spline copied from another by a mirror or a pattern, which one. Constraints tie their control points, but the
   * knots are the app's to keep alike. A mirrored one also has the line it's mirrored about.
   */
  copies: Record<string, { of: number; about?: number }>;
  /** For an offset with a spline or an ellipse in it, by the constraint that is its distance: what the app makes it from. */
  offsets: Record<string, Following>;
  /** Pictures behind it, to draw over: src/sketch/pictures.ts. */
  pictures: SketchPicture[];
}
/** One more parameter than it has points goes with a closed spline: its first point's again, at the end. */
export interface Spots { u: number[]; pins: Record<string, string> }
/** An offset the app keeps true: the hidden line that measures it, which side it's on, and what each copy is of. */
export interface Following { line: number; side: 1 | -1; closed: boolean; links: { of: number; rev: boolean; copy: number }[] }

/** Its pixels are kept apart, by the hash. In the sketch it lies around `at`, turned by `angle` degrees, a pixel `scale` mm wide. */
export interface SketchPicture { id: string; name: string; picture_sha256: string; w: number; h: number; at: [number, number]; angle: number; scale: number; /** From 0 to 1. */ opacity: number; hidden?: true }

export const noLinks = (): SketchLinks => ({ helpers: {}, hiddenCons: [], ties: [], splines: {}, copies: {}, offsets: {}, pictures: [] });
export const emptyLinks = (l: SketchLinks) => ![l.helpers, l.splines, l.copies, l.offsets].some((x) => Object.keys(x).length) && !l.hiddenCons.length && !l.ties.length && !l.pictures.length;

/** Reads what a document kept, taking only what has the right shape. */
export function readLinks(v: unknown): SketchLinks {
  const l = noLinks();
  if (!v || typeof v !== 'object') return l;
  const o = v as Record<string, unknown>;
  if (o.helpers && typeof o.helpers === 'object') {
    for (const [k, owners] of Object.entries(o.helpers as Record<string, unknown>)) {
      if (/^\d+$/.test(k) && Array.isArray(owners)) l.helpers[k] = owners.filter((x): x is number => typeof x === 'number');
    }
  }
  if (Array.isArray(o.hiddenCons)) l.hiddenCons = o.hiddenCons.filter((x): x is number => typeof x === 'number');
  if (Array.isArray(o.ties)) {
    for (const t of o.ties as any[]) {
      if (t && typeof t.lead === 'number' && Array.isArray(t.follow)) {
        const hold = Array.isArray(t.hold) ? t.hold.filter((x: unknown): x is number => typeof x === 'number') : undefined;
        l.ties.push({ lead: t.lead, follow: t.follow.filter((f: unknown) => Array.isArray(f) && typeof f[0] === 'number' && typeof f[1] === 'number'), ...(hold ? { hold } : {}) });
      }
    }
  }
  if (o.splines && typeof o.splines === 'object') {
    for (const [k, v] of Object.entries(o.splines as Record<string, any>)) {
      if (!/^\d+$/.test(k) || !Array.isArray(v?.u) || !v.u.every((x: unknown) => typeof x === 'number')) continue;
      const pins = Object.entries(v.pins ?? {}).filter((x): x is [string, string] => /^\d+$/.test(x[0]) && typeof x[1] === 'string');
      l.splines[k] = { u: v.u, pins: Object.fromEntries(pins) };
    }
  }
  const id = (x: unknown): x is number => typeof x === 'number';
  for (const [k, v] of Object.entries((o.copies ?? {}) as Record<string, any>)) {
    if (/^\d+$/.test(k) && id(v?.of)) l.copies[k] = { of: v.of, ...(id(v.about) ? { about: v.about } : {}) };
  }
  for (const [k, v] of Object.entries((o.offsets ?? {}) as Record<string, any>)) {
    if (!/^\d+$/.test(k) || !id(v?.line) || !Array.isArray(v.links) || !v.links.length || !v.links.every((x: any) => id(x?.of) && id(x?.copy))) continue;
    l.offsets[k] = { line: v.line, side: v.side === -1 ? -1 : 1, closed: !!v.closed, links: v.links.map((x: any) => ({ of: x.of, rev: !!x.rev, copy: x.copy })) };
  }
  if (Array.isArray(o.pictures)) l.pictures = o.pictures.filter(isPicture).map(({ id, name, picture_sha256, w, h, at, angle, scale, opacity, hidden }) => ({ id, name, picture_sha256, w, h, at, angle, scale, opacity: Math.min(1, Math.max(0, opacity)), ...(hidden ? { hidden: true as const } : {}) }));
  return l;
}
function isPicture(p: any): p is SketchPicture {
  const numbers = [p?.w, p?.h, p?.scale, p?.angle, p?.opacity, p?.at?.[0], p?.at?.[1]];
  return numbers.every((x) => typeof x === 'number' && Number.isFinite(x)) && p.w > 0 && p.h > 0 && p.scale > 0 && typeof p.id === 'string' && typeof p.name === 'string' && /^[0-9a-f]{64}$/.test(p.picture_sha256);
}

/** A value `times` over: a number multiplied out, an expression wrapped. */
export function scaled(v: number | string, times: number): number | string {
  if (times === 1) return v;
  if (typeof v === 'number') return v * times;
  const n = Number(v);
  if (v.trim() !== '' && Number.isFinite(n)) return n * times;
  return `${times} * (${v})`;
}

const REF_KEYS = ['a', 'b', 'of', 'about', 'point', 'line', 'what'] as const;
const entityOf = (r: unknown) => (typeof r === 'string' && /^\d+(\.\w+)?$/.test(r) ? Number(r.split('.')[0]) : null);

/** Whether a constraint keeps this point on this curve. */
export const holdsOn = (c: Con, point: string, curve: string) => c.type === 'coincident' && ((c.a === point && c.b === curve) || (c.b === point && c.a === curve));

/** Sets each follower from its lead, as they stand in the sketch. */
export function applyTies(d: SketchData, l: SketchLinks) {
  const byId = new Map(d.constraints.map((c) => [c.id, c]));
  for (const t of l.ties) {
    const lead = byId.get(t.lead);
    if (lead?.value === undefined) continue;
    for (const [id, times] of t.follow) {
      const c = byId.get(id);
      if (c) c.value = scaled(lead.value, times);
    }
  }
}

/**
 * Keeps the links true to the sketch after a change: a helper goes once what it serves has gone, with the constraints on
 * it; a constraint naming something gone goes too; and a tie whose lead was deleted hands the lead to a follower, which
 * then shows.
 */
export function tidyLinks(d: SketchData, l: SketchLinks) {
  let ids = new Set(d.entities.map((e) => e.id));
  // A mirrored spline is tied by one constraint for each control point, of which one shows: they go together.
  for (const [k, { of, about }] of Object.entries(l.copies)) {
    const whole = ids.has(Number(k)) && ids.has(of) && (about === undefined || ids.has(about));
    const tying = d.constraints.filter((c) => c.type === 'symmetric' && c.about === `${about}` && entityOf(c.a) === of && entityOf(c.b) === Number(k));
    if (whole && (about === undefined || tying.some((c) => !l.hiddenCons.includes(c.id)))) continue;
    delete l.copies[k];
    d.constraints = d.constraints.filter((c) => !tying.includes(c));
  }
  const gone = new Set<number>();
  for (const [k, owners] of Object.entries(l.helpers)) {
    if (!ids.has(Number(k)) || owners.some((o) => !ids.has(o))) {
      gone.add(Number(k));
      delete l.helpers[k];
    }
  }
  if (gone.size) {
    d.entities = d.entities.filter((e) => !gone.has(e.id));
    ids = new Set(d.entities.map((e) => e.id));
  }
  d.constraints = d.constraints.filter((c) => REF_KEYS.every((k) => {
    const id = entityOf(c[k]);
    return id === null || ids.has(id);
  }));
  for (const [k, at] of Object.entries(l.splines)) {
    if (d.entities.find((e) => e.id === Number(k))?.type !== 'spline') delete l.splines[k];
    else for (const [i, ref] of Object.entries(at.pins)) if (!d.constraints.some((c) => holdsOn(c, ref, k))) delete at.pins[i];
  }
  for (const [k, o] of Object.entries(l.offsets)) if (!d.constraints.some((c) => c.id === Number(k)) || !ids.has(o.line) || o.links.some((x) => !ids.has(x.copy) || !ids.has(x.of))) letGo(d, l, k);
  const cons = new Set(d.constraints.map((c) => c.id));
  l.hiddenCons = l.hiddenCons.filter((id) => cons.has(id));
  const ties: Tie[] = [];
  for (const t of l.ties) {
    const follow = t.follow.filter(([id]) => cons.has(id));
    const hold = t.hold?.filter((id) => ids.has(id));
    const keep = hold ? { hold } : {};
    if (cons.has(t.lead)) {
      ties.push({ lead: t.lead, follow, ...keep });
      continue;
    }
    // The lead's gone: the first follower takes over, and shows.
    const next = follow.find(([, k]) => k !== 0);
    if (!next) continue;
    const [lead, k] = next;
    l.hiddenCons = l.hiddenCons.filter((id) => id !== lead);
    const rest = follow.filter(([id]) => id !== lead).map(([id, times]) => [id, times / k] as [number, number]);
    ties.push({ lead, follow: rest, ...keep });
  }
  l.ties = ties;
}

/** The fixes that hold an offset's copies where the app puts them. */
export const fixesOf = (d: SketchData, l: SketchLinks, o: Following) => d.constraints.filter((c) => c.type === 'fix' && l.hiddenCons.includes(c.id) && o.links.some((x) => entityOf(c.what) === x.copy));

/** An offset the app no longer makes again: its copies stay as curves of their own, and its distance goes. */
export function letGo(d: SketchData, l: SketchLinks, lead: string) {
  const o = l.offsets[lead];
  if (!o) return;
  const gone = new Set([Number(lead), ...fixesOf(d, l, o).map((c) => c.id)]);
  d.constraints = d.constraints.filter((c) => !gone.has(c.id) && ![c.a, c.what].some((r) => entityOf(r) === o.line));
  d.entities = d.entities.filter((e) => e.id !== o.line);
  delete l.helpers[String(o.line)];
  delete l.offsets[lead];
}

/** Whether a constraint is out of sight. Everything that only serves a helper is hidden when it's made. */
export function conHidden(l: SketchLinks, c: Con) {
  return l.hiddenCons.includes(c.id);
}
