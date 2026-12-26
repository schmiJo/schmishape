// The setting for how volumes of hollowed free-form parts are worked out: both ways give nearly the same, going back gives
// exactly what there was, nothing is built again for it, and parts lists, STL files and new engines follow it.
// Usage: node scripts/smoke-volumes.mjs <url> <screenshot folder>
import { open } from './harness.mjs';

const t = await open('volumes');
const { page, check, settle, shot, wait } = t;
const does = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  if (r.isError) check(`${name} works`, false, r.content[0]?.text);
  try { return JSON.parse(r.content[0].text); } catch { return {}; }
};
const at = (z) => ({ origin: [0, 0, z], z: [0, 0, 1], x: [1, 0, 0] });
await does('feature_add', { name: 'Low', feature: { type: 'sketch', plane: at(0), regions: [{ outer: { type: 'ellipse', rx: 16, ry: 12 } }] } });
await does('feature_add', { name: 'Middle', feature: { type: 'sketch', plane: at(25), regions: [{ outer: { type: 'circle', r: 11 } }] } });
await does('feature_add', { name: 'High', feature: { type: 'sketch', plane: at(50), regions: [{ outer: { type: 'ellipse', rx: 14, ry: 17 } }] } });
await does('feature_add', { name: 'Grip', feature: { type: 'loft', sections: [1, 2, 3] } });
await does('feature_add', { name: 'Hollow', feature: { type: 'shell', thickness: 2, open: [] } });
await settle(500);

const now = () => page.evaluate(async () => {
  const s = window.schmishape, sum = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
  const of = await s.engine.call('bodies_list'), m = s.mesh();
  return { volume: s.doc.solid?.volume, body: JSON.parse(of.text)[0].volume, failed: s.doc.failed, stl: await sum(await s.engine.stl()), mesh: await sum(m.positions.slice().buffer), sources: JSON.stringify((await s.engine.stepSources()).map((x) => [x.feature, x.key])) };
});
const setTo = async (on) => {
  await page.keyboard.down('Control'); await page.keyboard.press(','); await page.keyboard.up('Control');
  await page.waitForSelector('[data-testid=setting-volumes]');
  if ((await page.$eval('[data-testid=setting-volumes]', (e) => e.checked)) !== on) await page.click('[data-testid=setting-volumes]');
};
const close = async () => { await page.keyboard.press('Escape'); await settle(400); };
const close_to = (a, b, by) => a !== b && Math.abs(a - b) <= by * Math.abs(b);

console.log('the part');
const quick = await now();
check('a hollowed loft is built', !quick.failed && quick.volume > 1000, JSON.stringify(quick));
await page.evaluate(() => { const e = window.schmishape.engine, was = e.call.bind(e); window.opened = 0; e.call = (n, a) => { if (n === 'document_open') window.opened++; return was(n, a); }; });
await setTo(true);
check('the faster way is the default', (await page.evaluate(() => localStorage.getItem('schmishape.faster-volumes'))) === null && await page.$eval('[data-testid=setting-volumes]', (e) => e.checked));
await page.click('[data-testid=setting-volumes-more]');
check('it says what the difference is', /ninth digit/.test(await page.$eval('[data-testid=setting-volumes-explained]', (e) => e.textContent)));
await shot('explained');
await page.click('[data-testid=setting-volumes]');
await close();
const before = await now();
check('the other way differs only in the last digits', close_to(before.volume, quick.volume, 1e-7), `${before.volume} and ${quick.volume}`);
check('each body’s volume goes along with it', before.body !== quick.body && before.body === before.volume, `${before.body} and ${before.volume}`);
check('and the STL file', before.stl !== quick.stl);
check('without the document being opened or a step built again', (await page.evaluate(() => window.opened)) === 0 && before.sources === quick.sources, `${before.sources} / ${quick.sources}`);
await setTo(true);
await close();
const again = await now();
check('back again it’s exactly what it was', JSON.stringify(again) === JSON.stringify(quick), JSON.stringify([again, quick]));

console.log('elsewhere');
const studio = await page.evaluate(() => { const s = window.schmishape.tabs; return s.tabs().find((x) => x.id === s.activeTabId()).name; });
await does('tab_new', { kind: 'assembly', name: 'Pair' });
await does('instance_add', { tab: studio });
await settle(500);
const listed = () => page.evaluate(async () => {
  const s = window.schmishape, d = JSON.parse(await s.documentFile()), text = Object.values(d.entries).find((v) => { try { return JSON.parse(v).features?.length === 5; } catch { return false; } });
  const r = await s.engine.assembly({ do: 'parts', name: 'P', docs: [text], parts: [{ doc: 0, body: JSON.parse((await s.engine.call('bodies_list')).text)[0]?.body ?? 'f5', name: 'P' }], uses: [] });
  return r.parts?.[0].volume ?? r.error;
});
check('a parts list takes the faster way too', (await listed()) === quick.volume, `${await listed()} and ${quick.volume}`);
await setTo(false);
await close();
check('and the other one when that’s chosen', (await listed()) === before.volume, `${await listed()} and ${before.volume}`);
await page.evaluate(() => { const { tabs, activateTab } = window.schmishape.tabs; activateTab(tabs().find((x) => x.name !== 'Pair').id); });
await settle(600);
check('coming back to the part shows it as it’s chosen now', (await now()).volume === before.volume, String((await now()).volume));
await page.reload();
await page.waitForFunction(() => window.schmishape?.engine && !window.schmishape.opens() && window.schmishape.doc.solid);
await settle(600);
const later = await now();
check('it’s kept, and a new engine follows it', later.volume === before.volume && later.stl === before.stl, `${later.volume}`);
await page.evaluate(() => { localStorage.removeItem('schmishape.faster-volumes'); window.dispatchEvent(new StorageEvent('storage', { key: 'schmishape.faster-volumes' })); });
await wait(100);
await settle(600);
check('a change in another window counts here', (await now()).volume === quick.volume, String((await now()).volume));
await t.done();
