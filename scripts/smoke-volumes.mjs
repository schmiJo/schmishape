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
await does('feature_add', { name: 'Low', feature: { type: 'sketch', plane: at(0), regions: [{ outer: { type: 'rect', x: -30, y: -22.5, w: 60, h: 45 } }] } });
await does('feature_add', { name: 'Middle', feature: { type: 'sketch', plane: at(25), regions: [{ outer: { type: 'circle', r: 14 } }] } });
await does('feature_add', { name: 'High', feature: { type: 'sketch', plane: at(50), regions: [{ outer: { type: 'ellipse', rx: 22, ry: 15.4 } }] } });
await does('feature_add', { name: 'Grip', feature: { type: 'loft', sections: [1, 2, 3] } });
await does('feature_add', { name: 'Hollow', feature: { type: 'shell', thickness: 2, open: [] } });
await settle(500);

/** The part's volume to the last digit, which the kernel's own lists round. */
const exactly = (text) => page.evaluate(async (text) => {
  const s = window.schmishape, r = await s.engine.assembly({ do: 'parts', name: 'P', docs: [text], parts: [{ doc: 0, body: 'f4', name: 'P' }], uses: [] });
  return r.parts?.[0].volume ?? r.error;
}, text);
const text = await page.evaluate(async () => (await window.schmishape.engine.call('document_show')).text);
const shown = () => page.evaluate(async () => {
  await window.schmishape.volumeNow();
  const s = window.schmishape, sum = async (b) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
  const m = s.mesh();
  return { volume: s.doc.solid?.volume, failed: s.doc.failed, stl: await sum(await s.engine.stl()), mesh: await sum(m.positions.slice().buffer), sources: JSON.stringify((await s.engine.stepSources()).map((x) => [x.feature, x.key])) };
});
const now = async () => { const exact = await exactly(text); return { exact, ...(await shown()) }; };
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
check('the other way differs only in the last digits', close_to(before.exact, quick.exact, 1e-7) && Math.abs(before.volume - quick.volume) < 1e-3, `${before.exact} and ${quick.exact}`);
check('the view’s mesh goes along with it', before.mesh !== quick.mesh);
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
const listed = () => exactly(text);
check('a parts list takes the faster way too', (await listed()) === quick.exact, `${await listed()} and ${quick.exact}`);
await setTo(false);
await close();
check('and the other one when that’s chosen', (await listed()) === before.exact, `${await listed()} and ${before.exact}`);
await page.evaluate(() => { const { tabs, activateTab } = window.schmishape.tabs; activateTab(tabs().find((x) => x.name !== 'Pair').id); });
await settle(600);
check('coming back to the part shows it as it’s chosen now', (await now()).mesh === before.mesh, (await now()).mesh);
await page.reload();
await page.waitForFunction(() => window.schmishape?.engine && !window.schmishape.opens() && window.schmishape.doc.solid);
await settle(600);
const later = await now();
check('it’s kept, and a new engine follows it', later.exact === before.exact && later.mesh === before.mesh && later.stl === before.stl, `${later.volume}`);
await page.evaluate(() => { localStorage.removeItem('schmishape.faster-volumes'); window.dispatchEvent(new StorageEvent('storage', { key: 'schmishape.faster-volumes' })); });
await wait(100);
await settle(600);
check('a change in another window counts here', (await now()).mesh === quick.mesh, (await now()).mesh);
console.log('a slow volume comes by itself, and nobody waits for it');
{
  const got = await page.evaluate(async () => {
    const s = window.schmishape, e = s.engine, was = e.call;
    let here = 0;
    e.call = function (n, a) { if (n === 'mass_properties') here++; return was.call(this, n, a); };
    // Two that take long enough: what the first took says how the second is measured.
    const tell = async (thickness) => { const from = performance.now(); await s.mutate('feature_edit', { id: 5, feature: { type: 'shell', thickness, open: [] } }); return { ms: performance.now() - from, volume: s.doc.solid.volume ?? null }; };
    const first = await tell(2.5), asked = here, second = await tell(3), more = here - asked;
    const from = performance.now();
    while (s.doc.solid.volume === undefined && performance.now() - from < 30000) await new Promise((r) => setTimeout(r, 50));
    const came = s.doc.solid.volume, itself = here - asked;
    const exact = JSON.parse((await was.call(e, 'mass_properties')).text).volume;
    delete e.call;
    return { first, second, more, came, itself, exact, waited: Math.round(performance.now() - from) };
  });
  check('it’s shown first and measured after', got.second.volume === null && got.more === 0, JSON.stringify(got));
  check('by another kernel, to the same number', got.itself === 0 && got.came === got.exact, `${got.came} and ${got.exact}`);
  check('the corner says it', (await page.$eval('[data-testid=volume]', (e) => e.textContent)).includes('mm³') && !(await page.$eval('[data-testid=volume]', (e) => e.textContent)).includes('…'));
  const said = await page.evaluate(async () => (await window.schmishape.runTool('feature_edit', { id: 5, feature: { type: 'shell', thickness: 3.5, open: [] } })).content.map((c) => c.text).join('\n'));
  check('Claude is told the volume with its change', /"volume":\s*\d/.test(said), said.slice(0, 300));
}
// A change right after the kernel beside was started does away with it before it's up. Whoever asked it something has to hear.
const early = (how) => page.evaluate((how) => (window.__held = (async () => {
  const e = new (window.schmishape.engine.constructor)(), said = e.call('document_new').then(() => 'answered', (x) => x.message);
  e[how]();
  const got = await Promise.race([said, new Promise((r) => setTimeout(() => r('never'), 8000))]);
  if (how !== 'dispose') e.dispose();
  return got;
})()), how);
check('a kernel that’s dropped before it’s up answers whoever waits for it', (await early('dispose')) === 'Stopped');
check('and so does one that’s stopped then', (await early('stop')) === 'Stopped');
await t.done();
