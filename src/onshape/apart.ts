/** What a pick may be: Onshape's ids for it, and everything here that fits its name. */
export interface Maybe { ids: string[]; may: string[]; /** Whether it's all of those. */ sure: boolean; /** Whether it has no id, so that it may be what another pick is too. */ alone?: boolean }

/**
 * Tells picks apart that each fit several things. One of Onshape's ids is one thing, however many names it's picked by, and
 * another id is another thing: where just as many ids are left for some things as there are of those, they're all picked,
 * and none of them is what a further id means.
 */
export function tellApart(names: Maybe[]): { found: string[]; /** Those of them that only an unsure name tells of. */ guessed: string[]; lost: { id: string; may: string[] }[] } {
  const found = new Set<string>(), guessed = new Set<string>(), left = new Map<string, Set<string>>(), settled = new Set<string>();
  for (const n of names) if (n.sure && n.may.length) { n.ids.forEach((id) => settled.add(id)); n.may.forEach((x) => found.add(x)); }
  for (const n of names) for (const id of n.ids) {
    if (settled.has(id)) continue;
    const had = left.get(id), both = had?.size ? n.may.filter((x) => had.has(x)) : n.may;
    if (!had || both.length) left.set(id, new Set(both));
  }
  const alone = new Set(names.filter((n) => n.alone).flatMap((n) => n.ids));
  const free = (id: string) => [...left.get(id)!].filter((x) => !found.has(x));
  for (let more = true; more;) {
    more = false;
    for (const id of left.keys()) {
      if (alone.has(id)) continue;
      const set = free(id);
      if (!set.length) continue;
      const same = [...left.keys()].filter((x) => { if (alone.has(x)) return false; const f = free(x); return f.length > 0 && f.every((y) => set.includes(y)); });
      if (same.length !== set.length) continue;
      if (set.length === 1 && left.get(id)!.size === 1) guessed.add(set[0]);
      set.forEach((x) => found.add(x));
      same.forEach((x) => left.delete(x));
      more = true;
      break;
    }
  }
  return { found: [...found], guessed: [...guessed], lost: [...left].map(([id]) => ({ id, may: free(id) })) };
}
