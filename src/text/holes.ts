// Which number each hole of a hole feature has, which its faces are named by. An edit through the kernel's `feature_edit`
// carries them over, and opening a document doesn't, so a feature edited as text gets them here, by the kernel's own rules.
type Numbers = Record<string, number>;
interface Gone { at: unknown; number: number }

const js = JSON.stringify;
/** Added to a curve's number where another hole has that one already. */
const PAST = 500_000;
const kindOf = (f: any) => (typeof f.sketch === 'number' ? 'sketch' : f.face !== undefined && f.plane === undefined ? 'face' : 'plane');

/** `numbers` and `gone` for a hole feature after an edit that says nothing about them. Neither is there while they only say the places in the list. */
export function carried(old: any, now: any): { numbers?: number[] | Numbers; gone?: Gone[] } {
  if (kindOf(old) !== kindOf(now)) return {};
  if (kindOf(now) === 'sketch') {
    if (old.sketch !== now.sketch) return {};
    const from: string[] = (old.points ?? []).map(String), to: string[] = (now.points ?? []).map(String), was: Numbers = old.numbers ?? {}, by = new Map(Object.entries(was));
    from.forEach((r, k) => { if (!by.has(r)) by.set(r, k); });
    for (const r of to) {
      if (by.has(r)) continue;
      // It took every point, so this one had its own number.
      const own = !from.length && /^\d+$/.test(r), id = Number(r);
      by.set(r, own ? (Object.values(was).includes(id) ? id + PAST : id) : Math.max(-1, ...by.values()) + 1);
    }
    if (!by.size || (to.length && by.size === to.length && to.every((r, k) => by.get(r) === k))) return {};
    const place = (r: string) => [/^\d+$/.test(r) ? 0 : 1, parseInt(r, 10) || 0] as const;
    return { numbers: Object.fromEntries([...by].sort(([a], [b]) => place(a)[0] - place(b)[0] || place(a)[1] - place(b)[1] || (a < b ? -1 : 1))) };
  }
  const from: unknown[] = old.points ?? [], to: unknown[] = now.points ?? [], gone: Gone[] = [...(old.gone ?? [])];
  let left: (Gone | null)[] = from.map((at, k) => ({ at, number: old.numbers?.[k] ?? k }));
  const take = (list: (Gone | null)[], at: unknown) => { const i = list.findIndex((l) => l && js(l.at) === js(at)); if (i < 0) return null; const n = list[i]!.number; list[i] = null; return n; };
  // Those that are where one was, and then as many again in their order if none came or went: those have been moved.
  const found = to.map((at) => take(left, at));
  if (from.length === to.length) {
    const rest = left.filter((l) => l);
    left = [];
    for (const [i, n] of found.entries()) if (n === null) found[i] = rest.shift()!.number;
  }
  let next = Math.max(-1, ...[...found, ...[...left, ...gone].map((l) => l?.number ?? null)].flatMap((n) => (n === null ? [] : [n]))) + 1;
  const back: (Gone | null)[] = [...gone], numbers = found.map((n, i) => n ?? take(back, to[i]) ?? next++);
  const lost = [...back, ...left].flatMap((l) => (l ? [l] : []));
  if (!lost.length && numbers.every((n, k) => n === k)) return {};
  return { numbers, ...(lost.length ? { gone: lost } : {}) };
}

/** A document's hole features with the numbers their holes have after what changed since `old`. */
export function withNumbers(old: any, now: any): any {
  const was = new Map<number, any>((old.features ?? []).map((f: any) => [f.id, f]));
  return { ...now, features: now.features.map((f: any) => {
    const o = was.get(f.id);
    if (f.type !== 'hole' || o?.type !== 'hole' || js(f) === js(o)) return f;
    const { numbers, gone, ...rest } = f;
    // Numbers of its own are what's wanted.
    if ((numbers !== undefined || gone !== undefined) && js([numbers, gone]) !== js([o.numbers, o.gone])) return f;
    return { ...rest, ...carried(o, rest) };
  }) };
}
