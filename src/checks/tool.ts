import { asm, instanceById, instanceName } from '../assembly/store';
import { MATE_LIMITS } from '../assembly/solver';
import { numberOr } from '../store/doc';
import { activeTab, activeTabId } from '../store/tabs';
import { checkNow, checks, opened, setCheck, wrongCheck, type Shown } from './store';
import { KIND_NAMES, KINDS_IN, type CheckData, type CheckKind } from './model';

const WORDS = { holds: 'holds', broken: 'broken', unsure: 'can’t tell', stale: 'not checked since the last change' };

/** Checks for an AI: whether each holds, and what it is now. */
export function listChecks(of: Shown[] = checks()) {
  return of.map((c) => {
    const { id, name, over, ...rest } = c.check;
    return { check: `${c.tab.id}.${id}`, name, tab: c.tab.name, state: WORDS[c.state], ...(c.verdict?.now ? { now: c.verdict.now } : {}), ...(c.why ? { why: c.why } : {}), ...(c.verdict?.note ? { note: c.verdict.note } : {}), ...rest, ...(over ? { over } : {}) };
  });
}

/** One by its id, such as t2.c1, or c1 in the open tab, or by its name. */
export function findCheck(ref: unknown): Shown {
  const list = checks(), c = list.find((x) => x.key === ref) ?? list.find((x) => x.tab.id === activeTabId() && x.check.id === ref) ?? list.find((x) => x.check.name === ref);
  if (!c) throw new Error(`There’s no check ${ref}. ${list.length ? `They are ${list.map((x) => `${x.key} ${x.check.name}`).join(', ')}.` : 'There are none yet.'}`);
  return c;
}

const instance = (ref: unknown) => {
  const i = instanceById(String(ref)) ?? asm().instances.find((x) => instanceName(x) === ref);
  if (!i) throw new Error(`There’s no instance ${ref}. assembly_show lists them.`);
  return i.id;
};
const pair = (v: any, what: string) => { if (!Array.isArray(v) || v.length !== 2) throw new Error(what); return v; };
const limit = (v: unknown) => (v === null || v === undefined ? undefined : typeof v === 'string' ? numberOr(v) : v as number);

/** Adds one to the open tab, or changes one there. What isn't given stays as it was. */
export async function setFrom(a: any) {
  await opened();
  const was = a.check === undefined ? undefined : findCheck(a.check);
  if (was && was.tab.id !== activeTabId()) throw new Error(`That check is of ${was.tab.name}. Open it with tab_open first.`);
  const kind = (a.kind ?? was?.check.kind) as CheckKind, may = KINDS_IN[activeTab()!.kind as 'assembly'] ?? [];
  if (!may.includes(kind)) throw new Error(`${activeTab()!.name} takes the kinds ${may.join(', ') || 'none'}.`);
  const old: Partial<CheckData> = was && was.check.kind === kind ? was.check : {};
  const c: Omit<CheckData, 'id'> & { id?: string } = { ...old, kind, name: String(a.name ?? was?.check.name ?? '').trim() || KIND_NAMES[kind], ...(was ? { id: was.check.id } : {}) };
  const only = (k: string, kinds: CheckKind[]) => { if (a[k] !== undefined && !kinds.includes(kind)) throw new Error(`${k} is for ${kinds.join(' and ')}, not ${kind}.`); return a[k] !== undefined; };
  for (const k of ['least', 'most'] as const) if (only(k, k === 'least' ? ['measure', 'volume', 'mass', 'wall', 'gap'] : ['measure', 'volume', 'mass', 'gap'])) c[k] = limit(a[k]);
  if (only('most_size', ['size'])) {
    if (!Array.isArray(a.most_size) || a.most_size.length !== 3) throw new Error('most_size is [x, y, z], with null for any.');
    c.box = a.most_size.map((v: unknown) => limit(v) ?? null);
  }
  if (only('of', ['measure'])) c.things = a.of;
  if (only('what', ['measure'])) c.what = a.what ?? undefined;
  if (only('body', ['size', 'volume', 'mass', 'wall'])) {
    if (activeTab()!.kind === 'assembly') throw new Error('An assembly’s mass is of all of it, so leave body out.');
    c.body = a.body ?? undefined;
  }
  if (only('tips_matter', ['wall'])) c.tips = a.tips_matter ? undefined : 'any';
  if (only('between', ['gap'])) [c.a, c.b] = pair(a.between, 'between is two lists of instances, [["i1"], ["i2", "i3"]].').map((s: unknown) => (Array.isArray(s) ? s : [s]).map(instance));
  if (only('except', ['collisions'])) c.except = (a.except ?? []).map((p: unknown) => pair(p, 'except is a list of pairs of instances.').map(instance));
  if (only('over', ['gap', 'collisions'])) {
    const o = a.over;
    if (o === null) delete c.over;
    else if (o.joint !== undefined) {
      const m = asm().mates.find((x) => x.id === o.joint) ?? asm().mates.find((x) => x.name === o.joint), ways = (m && MATE_LIMITS[m.type]) ?? [];
      if (!m) throw new Error(`There’s no mate ${o.joint}. assembly_show lists them.`);
      const along = o.along ?? (ways.length === 1 ? ways[0] : undefined);
      if (!ways.includes(along)) throw new Error(ways.length ? `${m.name} moves along ${ways.join(' and ')}: say which.` : `${m.name} is a ${m.type} mate, which has no way to go along.`);
      c.over = { mate: m.id, along, from: limit(o.from), to: limit(o.to), places: o.steps ?? 25 };
    } else {
      const at = (ref: unknown) => { const p = asm().positions?.find((x) => x.name === ref || x.id === ref); if (!p) throw new Error(`There’s no position ${ref}. Without a joint, from and to are named positions.`); return p.id; };
      c.over = { from: at(o.from), to: at(o.to), places: o.steps ?? 25 };
    }
  }
  const wrong = await wrongCheck(activeTabId(), { id: '', ...c });
  if (wrong) throw new Error(wrong);
  const id = await setCheck(c);
  await checkNow(20_000);
  return listChecks(checks().filter((x) => x.key === `${activeTabId()}.${id}`))[0];
}

/** The broken ones an AI has been told of. */
let told = new Set<string>();
/**
 * What to say of the checks after a call: those that broke since it was last told, and how many aren't checked since a
 * change. The quick ones are waited for, for a moment.
 */
export async function newsOfChecks(changed: boolean, toldAnyway: boolean): Promise<string | null> {
  if (!checks().length) { told = new Set(); return null; }
  if (changed) await checkNow(8000, true);
  const broken = checks().filter((c) => c.state === 'broken'), fresh = broken.filter((c) => !told.has(c.key)), stale = checks().filter((c) => c.state === 'stale').length;
  told = new Set([...broken.map((c) => c.key), ...[...told].filter((k) => checks().some((c) => c.key === k && c.state === 'stale'))]);
  if (toldAnyway) return null;
  return [
    fresh.length ? `${fresh.length === 1 ? 'A check is' : `${fresh.length} checks are`} broken now: ${fresh.map((c) => `${c.key} ${c.check.name} in ${c.tab.name}. ${c.why ?? ''}`.trim()).join(' ')}` : '',
    changed && stale ? `${stale} ${stale === 1 ? 'check isn’t' : 'checks aren’t'} checked since this change yet: checks_list with now looks at ${stale === 1 ? 'it' : 'them'}.` : '',
  ].filter(Boolean).join(' ') || null;
}
