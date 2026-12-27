// Where free-form surfaces meet, as the kernel found it, kept between visits beside a document's steps: an edit after a
// restart then finds it, with the same model as without. Usage: node scripts/smoke-answers.mjs <url> <screenshot folder>
import { open, sketch } from './harness.mjs';

const t = await open('answers');
const { page, check, wait, settle, mutate } = t;
await page.evaluateOnNewDocument(() => {
  window.keptSteps = (run) => new Promise((resolve, reject) => {
    const r = indexedDB.open('schmishape-steps');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const tx = r.result.transaction(['lists', 'about', 'bytes'], 'readwrite');
      run((n) => tx.objectStore(n));
      tx.oncomplete = () => { r.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  });
});
const quick = (more = {}) => page.evaluate((m) => Object.assign(window.schmishape.steps.stepSettings, { least: 0, after: 100 }, m), more);
/** Another visit, which keeps nothing new unless it's told to. */
const reload = async () => { await page.reload(); await page.waitForFunction(() => window.schmishape?.steps && !window.schmishape.opens() && window.schmishape.mesh()?.faces, { timeout: 60000 }); await quick({ least: 1e9 }); await settle(); };
const stored = () => page.evaluate(async () => { const { lists, about } = await window.schmishape.steps.listSteps(); return { about: about.filter((a) => a.key.startsWith('answers:')), named: lists.filter((l) => l.keys.some((k) => k.key.startsWith('answers:'))).length, lists: lists.length }; });
const added = () => page.evaluate(() => window.schmishape.engine.send('answers-added', {}, [], true));
const kept = async (ok = (s) => s.about.some((a) => a.size) && s.named) => {
  await page.evaluate(() => window.schmishape.engine.mesh(null));
  for (const end = Date.now() + 15000; Date.now() < end; await wait(100)) if (ok(await stored())) { await wait(300); return true; }
  return false;
};
const look = () => page.evaluate(() => (window.__held = (async () => { await window.schmishape.volumeNow(); const s = window.schmishape, m = s.mesh(); return JSON.stringify([s.doc.solid, [...m.positions], [...m.indices], [...m.segments]]); })()));
const FRONT = { origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] };
const wave = (w, y, up) => [{ id: 1, type: 'line', start: [0, 0], end: [w, 0] }, { id: 2, type: 'line', start: [w, 0], end: [w, y] }, { id: 3, type: 'spline', through: [[w, y], [w * 0.6, y + up], [w * 0.3, y - up], [0, y]] }, { id: 4, type: 'line', start: [0, y], end: [0, 0] }];
const cut = (length) => ({ type: 'extrude', sketch: 3, length, mode: 'intersect', opposite: true });
/** Changes the length and back, so that where they meet is asked for with the same surfaces. */
const change = async (length) => { await mutate('feature_edit', { id: 4, feature: cut(length) }); await settle(); return look(); };

await quick();
await mutate('feature_add', { feature: sketch(wave(40, 25, 4)), name: 'Wave' });
await mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 40, mode: 'new_body' }, name: 'Block' });
await mutate('feature_add', { feature: sketch(wave(40, 20, 3), FRONT), name: 'Other wave' });
await mutate('feature_add', { feature: cut(120), name: 'Both' });
await settle();
check('two free-form surfaces meet', !(await t.state()).failed && (await added()) > 0, `${JSON.stringify((await t.state()).failed)} ${await added()}`);
check('what was found is kept once it’s quiet', await kept(), JSON.stringify(await stored()));
const size = (await stored()).about[0]?.size;

console.log('another visit');
await reload();
check('nothing had to be found again to open it', (await added()) === 0, String(await added()));
const withThem = await change(130), foundWith = await added();
const key = (await stored()).about[0].key;
await page.evaluate((k) => window.keptSteps((s) => { s('about').delete(k); s('bytes').delete(k); }), key);
await reload();
// The change just made isn't among the steps kept, so it's built with nothing to go by.
await mutate('feature_edit', { id: 4, feature: cut(120) });
const without = await change(130), foundWithout = await added();
check('a change finds them there', foundWith < foundWithout, `${foundWith} with them, ${foundWithout} without`);
check('and the model is the same to the last bit', withThem === without);
await quick();
check('they’re kept anew when they’re gone', await kept(), JSON.stringify(await stored()));

console.log('damaged');
await page.evaluate((k) => window.keptSteps((s) => { const g = s('bytes').get(k); g.onsuccess = () => { const b = new Uint8Array(g.result); b[b.length >> 1] ^= 5; s('bytes').put(b.buffer, k); }; }), key);
await reload();
check('damaged ones are let go of', !(await stored()).about.length, JSON.stringify(await stored()));
check('and the model is still the same', (await look()) === without && !(await t.state()).failed);

console.log('room and deleting');
await mutate('feature_edit', { id: 4, feature: cut(110) });
await quick();
check('they’re there for all states of the document once', await kept((s) => s.named >= 2 && s.about.some((a) => a.size)) && (await stored()).about.length === 1, JSON.stringify(await stored()));
check('they count as room taken', await page.evaluate(async () => { const { stepsUsed, listSteps } = window.schmishape.steps, all = (await listSteps()).about.reduce((n, a) => n + a.size, 0); return Math.abs((await stepsUsed()) * 1e6 - all) < 1; }));
await page.evaluate(() => window.schmishape.steps.setStepRoom({ document: 0, all: 0 }));
await wait(700);
check('and go when there’s none', !(await stored()).about.length, JSON.stringify(await stored()));
await page.evaluate(() => window.schmishape.steps.setStepRoom({ document: 200, all: 600 }));
check('until there is again', await kept());
const file = await page.evaluate(async () => (await window.schmishape.engine.call('document_show')).text);
check('they’re in no document', size > 0 && !file.includes('answers:'), String(size));
const id = await page.evaluate(() => window.schmishape.tabs.activeTabId());
await page.evaluate(() => window.schmishape.tabs.createTab('part-studio'));
await settle(300);
await page.evaluate((x) => window.schmishape.tabs.deleteTab(x, true), id);
await wait(800);
check('deleting the Part Studio lets go of them', !(await stored()).about.length, JSON.stringify(await stored()));
await t.done();
