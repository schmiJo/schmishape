// What was done from one version to the next, worked out when it's first looked at and kept from then on. One is done at a
// time, whenever nothing else is going on.
import { createSignal } from 'solid-js';
import { fingerprint, snapshot, versionEntries } from '../store/versions';
import { changesBetween, WORDS, type Group } from './changes';
import type { Entries } from './compare';
import { keepChanges, knownChanges, leftOf, parentOf, tipOf, type Branch, type VersionInfo } from './graph';

const [known, setKnown] = createSignal<ReadonlyMap<string, Group[]>>(new Map());
const asked = new Set<string>();
let line: Promise<unknown> = Promise.resolve();
/** The last few that were read, as each version is looked at twice: for itself and for the next one. */
const read = new Map<string, Promise<Entries>>();
function entriesOf(id: string) {
  const e = read.get(id) ?? versionEntries(id);
  read.delete(id);
  read.set(id, e);
  if (read.size > 3) read.delete(read.keys().next().value!);
  return e;
}
const idle = () => new Promise<void>((r) => { if ('requestIdleCallback' in window) requestIdleCallback(() => r(), { timeout: 500 }); else setTimeout(r, 30); });
function work(key: string, from: () => Promise<Entries>, to: () => Promise<Entries>): Group[] | undefined {
  const there = known().get(key);
  if (there || asked.has(key)) return there;
  asked.add(key);
  line = line.then(async () => {
    let groups = await knownChanges(key);
    if (!groups) {
      await idle();
      groups = await changesBetween(await from(), await to());
      void keepChanges(key, groups);
    }
    setKnown((m) => new Map(m).set(key, groups!));
  }).catch(() => { asked.delete(key); });
  return undefined;
}
const nothing = async () => ({});

/** What was done in a version since the one it came from, or undefined until it's worked out. */
export function changesOf(v: VersionInfo): Group[] | undefined {
  const p = parentOf(v);
  return work(`${WORDS} ${p?.id ?? ''}>${v.id}`, p ? () => entriesOf(p.id) : nothing, () => entriesOf(v.id));
}
/** What was done on a branch that isn't open since its last version. */
export function changesLeft(b: Branch): Group[] | undefined {
  const tip = tipOf(b), left = b.left;
  if (!left) return [];
  return work(`${WORDS} ${tip?.id ?? ''}>${left.stamp}`, tip ? () => entriesOf(tip.id) : nothing, async () => { const l = await leftOf(b.id); if (l?.stamp !== left.stamp) throw new Error('It was opened meanwhile.'); return l.entries; });
}

/** What was done on the open branch since its last version. It follows what's done while the panel is open. */
export const [changesNow, setChangesNow] = createSignal<Group[] | undefined>();
let round = 0, last = '';
export async function lookAtNow(tip: VersionInfo | null) {
  const mine = ++round, now = snapshot(), mark = `${tip?.id} ${fingerprint(now)}`;
  if (mark === last) return;
  const groups = await changesBetween(tip ? await entriesOf(tip.id) : {}, now);
  if (mine !== round) return;
  last = mark;
  setChangesNow(groups);
}
