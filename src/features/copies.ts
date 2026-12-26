/**
 * Which parts the copies a mirror or pattern makes of features act on. The kernel takes that as the copy's own `bodies`,
 * and reads none as every part, so without this a boss that joins only the lid would, mirrored, join the lid to its base.
 */
const MERGES = ['add', 'remove', 'intersect'];
export const copiesFeatures = (f: any) => (f?.type === 'mirror' || f?.type === 'pattern') && Array.isArray(f.of) && f.of.length > 0;
/** What these list as `bodies` is what they work with, and no scope. */
const OTHERWISE = ['boolean', 'transform', 'delete_bodies', 'sew', 'split', 'trim', 'mutual_trim'];
const listed = (f: any): string[] | null => (Array.isArray(f.bodies) && f.bodies.length ? f.bodies : null);

/** The parts the features copied keep to, together, or null where one of them goes on every part. */
export function scopeOfCopies(of: number[], features: any[]): string[] | null {
  const out = new Set<string>();
  const seen = new Set<number>();
  const all = (ids: number[]): boolean => ids.some((id) => {
    const f = features.find((x) => x.id === id);
    if (!f || seen.has(id)) return false;
    seen.add(id);
    // What's a part of its own acts on no other, wherever it's copied to.
    if (f.mode !== undefined && !MERGES.includes(f.mode)) return false;
    const own = OTHERWISE.includes(f.type) ? null : listed(f);
    if (own) own.forEach((b) => out.add(b));
    else return copiesFeatures(f) ? all(f.of) : true;
    return false;
  });
  return all(of) || !out.size ? null : [...out];
}

const same = (a: string[] | null, b: string[] | null) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...(b ?? [])].sort());

/**
 * The `bodies` a mirror or pattern of features is to have, where it doesn't say, or undefined to leave it as it is.
 * `had` is what it was before an edit. One with a list of its own that isn't its originals' keeps that.
 */
export function scopeToGive(feature: any, had: any, features: any[]): string[] | undefined {
  if (!copiesFeatures(feature) || 'bodies' in feature) return undefined;
  const now = scopeOfCopies(feature.of, features), own = listed(had ?? {});
  if (own && copiesFeatures(had) && String(had.of) === String(feature.of) && !same(own, scopeOfCopies(had.of, features))) return undefined;
  return same(own, now) ? undefined : now ?? [];
}

/** The mirrors and patterns whose copies kept to the parts their originals did, and what they keep to after a change. */
export function copiesToFollow(before: any[], after: any[]): { id: number; bodies: string[] }[] {
  return after.flatMap((f) => {
    const was = before.find((x) => x.id === f.id);
    if (!was || !copiesFeatures(f) || !same(listed(f), scopeOfCopies(was.of ?? [], before))) return [];
    const now = scopeOfCopies(f.of, after);
    return same(listed(f), now) ? [] : [{ id: f.id, bodies: now ?? [] }];
  });
}
