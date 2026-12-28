// What it takes to make one document into another, as the fewest of the kernel's own steps, and what that is in words.
export interface Change { tool: string; args: any }

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const what = (f: any) => { const { id: _i, name: _n, suppressed: _s, app: _a, ...op } = f; return op; };

/** The most of a list that's in order already: the rest is what has to move. */
function inOrder(list: number[]): Set<number> {
  const best: number[][] = [];
  for (const [i, v] of list.entries()) best.push([...(best.filter((b, k) => k < i && b[b.length - 1] < v).sort((a, b) => b.length - a.length)[0] ?? []), v]);
  return new Set(best.sort((a, b) => b.length - a.length)[0] ?? []);
}

/** The steps from one document to another. A step that would be refused on the way, as when two features trade what they use, is why the app opens the result whole if one fails. */
export function changes(from: any, to: any): Change[] {
  const out: Change[] = [], was: any[] = from.features ?? [], will: any[] = to.features ?? [], old = new Map(was.map((f) => [f.id, f])), stays = new Set(will.map((f) => f.id));
  const before: any[] = from.parameters ?? [], after: any[] = to.parameters ?? [];
  const values = Object.fromEntries(after.filter((p) => !before.some((x) => x.name === p.name && same(x.value, p.value))).map((p) => [p.name, p.value]));
  if (Object.keys(values).length) out.push({ tool: 'parameter_set', args: { values } });

  const place = new Map(was.map((f, i) => [f.id, i])), still = inOrder(will.filter((f) => old.has(f.id)).map((f) => place.get(f.id)!));
  let now = was.map((f) => f.id);
  will.forEach((f, i) => {
    const o = old.get(f.id);
    // Those that go are still there on the way, so a place is said by what's before it.
    const spot = () => (i ? now.indexOf(will[i - 1].id) + 1 : 0);
    if (!o) {
      out.push({ tool: 'feature_add', args: { feature: { ...what(f), ...(f.app ? { app: f.app } : {}) }, name: f.name, position: spot(), id: f.id } });
      now.splice(spot(), 0, f.id);
      if (f.suppressed) out.push({ tool: 'feature_suppress', args: { id: f.id, suppressed: true } });
      return;
    }
    if (!still.has(place.get(f.id)!)) {
      now = now.filter((x) => x !== f.id);
      out.push({ tool: 'feature_move', args: { id: f.id, position: spot() } });
      now.splice(spot(), 0, f.id);
    }
    if (o.name !== f.name) out.push({ tool: 'feature_rename', args: { id: f.id, name: f.name } });
    if (!same(what(o), what(f))) out.push({ tool: 'feature_edit', args: { id: f.id, feature: { ...what(f), ...(o.bodies && !f.bodies ? { bodies: [] } : {}) } } });
    if (!same(o.app, f.app)) out.push({ tool: 'app_set', args: { id: f.id, ...(f.app ? { app: f.app } : {}) } });
    if (!!o.suppressed !== !!f.suppressed) out.push({ tool: 'feature_suppress', args: { id: f.id, suppressed: !!f.suppressed } });
  });
  for (const f of [...was].reverse()) if (!stays.has(f.id)) out.push({ tool: 'feature_delete', args: { id: f.id } });
  for (const p of before) if (!after.some((x) => x.name === p.name)) out.push({ tool: 'parameter_remove', args: { name: p.name } });
  if (!same(from.app, to.app)) out.push({ tool: 'app_set', args: to.app ? { app: to.app } : {} });
  return out;
}

/** Whether variables are only in another order, which no step can do. */
export const reordered = (from: any, to: any) => {
  const names = (d: any) => (d.parameters ?? []).map((p: any) => p.name), [a, b] = [names(from), names(to)];
  return a.filter((n: string) => b.includes(n)).join() !== b.filter((n: string) => a.includes(n)).join();
};

/** The steps in words, for the answer to whoever sent the text. */
export function told(list: Change[], from: any, to: any): string[] {
  const name = (id: number) => [...(to.features ?? []), ...(from.features ?? [])].find((f) => f.id === id)?.name ?? `#${id}`;
  return list.flatMap(({ tool, args }) => {
    switch (tool) {
      case 'parameter_set': return Object.entries(args.values).map(([n, v]) => { const o = (from.parameters ?? []).find((p: any) => p.name === n); return o ? `${n}: ${o.value} to ${v}` : `new variable ${n} = ${v}`; });
      case 'parameter_remove': return [`${args.name} is gone`];
      case 'feature_add': return [`new: ${args.name}`];
      case 'feature_delete': return [`${name(args.id)} is gone`];
      case 'feature_move': return [`${name(args.id)} moved`];
      case 'feature_rename': return [`${from.features.find((f: any) => f.id === args.id)?.name} is called ${args.name}`];
      case 'feature_suppress': return [`${name(args.id)} ${args.suppressed ? 'off' : 'on'}`];
      case 'feature_edit': {
        const o = what(from.features.find((f: any) => f.id === args.id)), n = what(args.feature), keys = [...new Set([...Object.keys(o), ...Object.keys(n)])].filter((k) => !same(o[k], n[k]) && !(o.type === 'hole' && ['numbers', 'gone'].includes(k)));
        return [`${name(args.id)}: ${keys.map((k) => ([o[k], n[k]].every((v) => v === undefined || typeof v !== 'object') ? `${k} ${o[k] ?? 'as usual'} to ${n[k] ?? 'as usual'}` : k)).join(', ')}`];
      }
      default: return [];
    }
  });
}
