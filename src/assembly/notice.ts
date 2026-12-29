import { Engine, heavyText } from '../engine/client';
import { activeTabId, tabById, tabDocumentText } from '../store/tabs';
import { toast } from '../store/ui';
import { shared } from '../store/variables';
import { consequences, movedTogether, newClashes, partIn, some, stranded, type Clashes, type Moved, type Side, type Stranded } from './aftermath';
import { checkInterference, setReport } from './report';
import { topOf } from './sub';
import { knownStudio, loadStudio, type StudioParts } from './parts';
import { assemblyOf, tabName } from './source';
import { changeHooks, everything, instanceName, mateFailures, reading, suppose } from './store';

/**
 * Says what a change of the parts did to an assembly besides moving things: what lost its place, which standard parts no
 * longer fit, and what has come to run into something. In the app that's a short notice once it's quiet, and only if there
 * is something. To Claude it's part of the answer.
 */
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const NAME = /^\S+ /;
/** An instance by the name it has in the list, without its id. */
const called = (s: string) => s.replace(NAME, '');

export function noticeOf(lost: string[], behind: Stranded[], hit: Clashes['found']): string {
  return [
    ...(lost.length ? [lost.length === 1 ? `${lost[0]} lost its place on a part, so it doesn’t hold.` : `${count(lost.length, 'mate', 'mates')} lost their place on a part, so they don’t hold.`] : []),
    ...(hit.length ? [`${called(hit[0].a)} now runs ${hit[0].was ? 'further ' : ''}into ${called(hit[0].b)}${hit.length > 1 ? `, and so ${hit.length === 2 ? 'does 1 more pair' : `do ${hit.length - 1} more pairs`}` : ''}.`] : []),
    ...(behind.length ? [behind.length === 1 ? `${called(behind[0].instance)} no longer fits. ${behind[0].why}` : `${called(behind[0].instance)} and ${count(behind.length - 1, 'other standard part', 'other standard parts')} no longer fit.`] : []),
  ].join(' ');
}

/** How long it has to be quiet before the app looks, and how long it looks at most, in ms. */
const QUIET = 1200, LOOK = 10_000;
let turn = 0, timer = 0;
const failing = (s: Side, failures: ReadonlyMap<string, string>) => everything(s.data).filter((m) => failures.has(m.id));

/** Where a change that hasn't been told of yet started from. The next one, made before it was quiet, is told together with it. */
let untold: { tab: string; was: Side } | null = null;
changeHooks.followed = (was, now) => {
  const mine = ++turn, tab = activeTabId();
  if (untold?.tab === tab) ({ was } = untold);
  untold = null;
  clearTimeout(timer);
  // A pattern that copies more than it did puts parts somewhere too.
  const copied = (s: Side) => JSON.stringify([s.data.patterns ?? [], s.data.replicates ?? []]);
  const still = copied(was) === copied(now) && now.data.instances.every((i) => {
    const old = was.data.instances.find((x) => x.id === i.id);
    return old && partIn(was)(old) === partIn(now)(i) && old.pose.p.every((v, k) => Math.abs(v - i.pose.p[k]) < 1e-4) && Math.abs(old.pose.q.reduce((s, v, k) => s + v * i.pose.q[k], 0)) > 1 - 1e-9;
  });
  if (still) return;
  untold = { tab, was };
  // What goes on inside a subassembly that's put in is its own assembly's.
  const together = (a: string, b: string) => topOf(a) !== null && topOf(a) === topOf(b) && !was.data.instances.some((i) => i.id === a);
  const failed = failing(now, mateFailures()).map((m) => m.id);
  timer = window.setTimeout(async () => {
    const until = performance.now() + LOOK, over = () => mine !== turn || activeTabId() !== tab || !!reading() || performance.now() > until;
    if (over()) { if (mine === turn) untold = null; return; }
    let engine: Engine | null = null;
    try {
      const before = await suppose(JSON.parse(JSON.stringify(was.data)), partIn(was), shared());
      const lost = everything(now.data).filter((m) => failed.includes(m.id) && !before.failures.has(m.id)).map((m) => m.name);
      const behind = stranded(was, now), { found } = await newClashes(was, now, () => (engine ??= new Engine()), over, together);
      if (mine === turn && activeTabId() === tab) show(noticeOf(lost, behind, found), found.length > 0);
    } catch (e) {
      // What it would have said is still found by the interference check.
      console.warn('What the change did to the assembly couldn’t be worked out.', e);
    } finally {
      if (mine === turn) untold = null;
      (engine as Engine | null)?.dispose();
    }
  }, QUIET);
};
function show(text: string, hits: boolean) {
  if (text) toast(text, 'info', hits ? { label: 'Show them', run: () => { setReport('interference'); void checkInterference(); } } : undefined);
}

/** An assembly as it's kept, worked out on its parts as they are now, or why it can't be. */
async function kept(tab: string): Promise<{ side: Side; failures: ReadonlyMap<string, string> } | string> {
  const data = assemblyOf(tab), studios = new Map<string, StudioParts>();
  for (const id of new Set(data.instances.map((i) => i.tab))) {
    const text = tabById(id) && tabDocumentText(id);
    if (!text) continue;
    if (heavyText(text) && knownStudio(id)?.text !== text) return `as the large import in ${tabName(id)} takes minutes to build`;
    studios.set(id, await loadStudio(id, text));
  }
  const { failures, names, untold, brought } = await suppose(data, partIn({ studios }), shared());
  for (const [id, s] of brought) studios.set(id, s);
  return { side: { data, studios, names, untold }, failures };
}

/** How long a tool looks for parts that run into each other, in ms, all assemblies together. */
const TOOL_LOOK = 20_000;
/** Makes a change that can reach these assemblies, and says of each what it did there, or that it wasn't looked at. */
export async function lookingAt(tabs: string[], change: () => Promise<void>): Promise<object | null> {
  if (!tabs.length) { await change(); return null; }
  const was = new Map<string, Awaited<ReturnType<typeof kept>>>();
  for (const t of tabs) was.set(t, await kept(t));
  await change();
  const until = performance.now() + TOOL_LOOK, out: object[] = [], not: string[] = [];
  let engine: Engine | null = null;
  try {
    for (const t of tabs) {
      const a = was.get(t)!, b = typeof a === 'string' ? a : await kept(t);
      if (typeof a === 'string' || typeof b === 'string') { not.push(`${tabName(t)}, ${typeof a === 'string' ? a : b}`); continue; }
      const lost = failing(b.side, b.failures).filter((m) => !a.failures.has(m.id));
      const { clash, said, also } = await consequences(a.side, b.side, { clash: 'now_run_into_each_other', behind: 'standard_parts_left_behind' }, { tabs: new Set(tabs), name: tabName }, { kernel: () => (engine ??= new Engine()), over: () => performance.now() > until });
      if (clash?.left) not.push(`whether ${count(clash.left, 'pair', 'pairs')} of parts of ${tabName(t)} that come close run into each other, as there wasn’t time or it couldn’t be told: assembly_check does`);
      const moved = b.side.data.instances.flatMap((i): Moved[] => {
        const p = a.side.data.instances.find((x) => x.id === i.id)?.pose, q = i.pose, r = (v: number) => Math.round(v * 1000) / 1000 + 0;
        const turned = !!p && 1 - Math.abs(p.q.reduce((s, x, k) => s + x * q.q[k], 0)) > 1e-9;
        return p && (turned || p.p.some((x, k) => Math.abs(x - q.p[k]) > 1e-3)) ? [{ instance: `${i.id} ${b.side.names.get(i.id) ?? ''}`.trim(), position: [[r(p.p[0]), r(p.p[1]), r(p.p[2])], [r(q.p[0]), r(q.p[1]), r(q.p[2])]], ...(turned ? { turned: true as const } : {}) }] : [];
      });
      const all = {
        ...some(lost.map((m) => ({ id: m.id, name: m.name, why: b.failures.get(m.id) })), 'no_longer_holds'), ...said, ...(moved.length ? { moved: movedTogether(a.side.data, b.side.data, moved) } : {}),
      };
      if (Object.keys(all).length) out.push({ assembly: tabName(t), ...all, ...also });
    }
  } finally {
    (engine as Engine | null)?.dispose();
  }
  return out.length || not.length ? { ...(out.length ? { what_it_did: out } : {}), ...(not.length ? { not_looked_at: not } : {}) } : null;
}
