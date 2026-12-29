// Whether a document counts as changed since its file: not by looking at it, though opening an assembly from an older file
// writes down what its connectors are at, and always by a change. Usage: node scripts/smoke-saved.mjs <url> <folder>
import { box, open } from './harness.mjs';

const t = await open('saved');
const { page, check, settle } = t;
const does = async (name, args = {}) => { const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args); if (r.isError) throw new Error(`${name}: ${r.content[0].text}`); try { return JSON.parse(r.content[0].text); } catch { return {}; } };
await does('feature_add', { name: 'Block', feature: box(40, 30, 20) });
const studio = await page.evaluate(() => window.schmishape.tabs.tabs().find((x) => x.id === window.schmishape.tabs.activeTabId()).name);
await does('tab_new', { kind: 'assembly', name: 'Pair' });
const one = (await does('instance_add', { tab: studio })).added[0], two = (await does('instance_add', { tab: studio })).added[0];
await does('instance_edit', { instance: one, fixed: true });
const top = async (id) => (await does('connectors_list', { instance: id })).find((f) => f.normal[2] > 0.99).face;
await does('mate_set', { type: 'fastened', name: 'On top', flip: false, first: { instance: two, face: await top(two) }, second: { instance: one, face: await top(one) } });
await settle(300);
// As one from before connectors knew what they're at.
const file = await page.evaluate(async () => {
  const d = JSON.parse(await window.schmishape.documentFile());
  let old = 0;
  for (const [k, v] of Object.entries(d.entries)) if (k.startsWith('schmishape.assembly.')) {
    const a = JSON.parse(v);
    for (const m of a.mates) for (const c of [m.ca, m.cb]) { delete c.at; delete c.way; delete c.select; old++; }
    d.entries[k] = JSON.stringify(a);
  }
  return { text: JSON.stringify(d), old };
});
check('there are connectors from an older file', file.old === 2, String(file.old));
await Promise.all([page.waitForNavigation(), page.evaluate((x) => void window.schmishape.openDocumentFile(x, 'old.schmishape'), file.text)]);
await page.waitForFunction(() => window.schmishape?.engine && !window.schmishape.opens());
const unsaved = () => page.evaluate(() => window.schmishape.unsaved());
check('one just opened has nothing unsaved', (await unsaved()) === false);
const places = () => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('schmishape.assembly.')).some(([, v]) => JSON.parse(v).mates.some((m) => m.ca.at)));
for (const { id } of await page.evaluate(() => window.schmishape.tabs.tabs().map((x) => ({ id: x.id })))) { await page.evaluate((x) => window.schmishape.tabs.activateTab(x), id); await settle(500); }
check('looking at it wrote down what its connectors are at', await places());
check('and it still has nothing unsaved', (await unsaved()) === false);
await page.evaluate(() => { const { tabs, activateTab } = window.schmishape.tabs; activateTab(tabs().find((x) => x.name === 'Pair').id); });
await settle(500);
await does('instance_edit', { instance: two, name: 'Lid' });
check('a change is unsaved', (await unsaved()) === true);
await page.evaluate(() => { const { tabs, activateTab } = window.schmishape.tabs; activateTab(tabs().find((x) => x.kind === 'part-studio').id); });
await settle(400);
await page.evaluate(() => { const { tabs, activateTab } = window.schmishape.tabs; activateTab(tabs().find((x) => x.name === 'Pair').id); });
await settle(500);
check('and stays so when it’s left and come back to', (await unsaved()) === true);
await t.done();
