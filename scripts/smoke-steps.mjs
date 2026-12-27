// What slow steps built, kept between visits: opening a document again takes them from there, with the same model, and only
// builds what's changed or damaged. Usage: node scripts/smoke-steps.mjs <url> <screenshot folder>
import { circle, open, rect, sketch } from './harness.mjs';

const t = await open('steps');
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
/** Every step counts as slow here, and it needn't be quiet for long. */
const quick = (more = {}) => page.evaluate((m) => Object.assign(window.schmishape.steps.stepSettings, { least: 0, after: 100 }, m), more);
const reload = async (more) => { await page.reload(); await page.waitForFunction(() => window.schmishape?.steps && !window.schmishape.opens() && window.schmishape.mesh()?.faces, { timeout: 60000 }); await quick(more); };
const list = () => page.evaluate(() => window.schmishape.steps.listSteps());
const sources = () => page.evaluate(async () => (await window.schmishape.engine.stepSources()).filter((s) => s.from !== 'no').map((s) => `${s.feature}${s.from}`).join(' '));
/** Waits until all the open document's steps are kept. */
const kept = async () => {
  await page.evaluate(() => window.schmishape.engine.mesh(null));
  for (const end = Date.now() + 20000; Date.now() < end; await wait(100)) {
    const ok = await page.evaluate(async () => {
      const s = window.schmishape, all = (await s.engine.stepSources()).filter((x) => x.key).map((x) => x.key), { lists, about } = await s.steps.listSteps(), has = new Set(about.map((a) => a.key));
      return all.length > 0 && all.every((k) => has.has(k)) && lists.some((l) => all.every((k) => l.keys.some((x) => x.key === k)));
    });
    if (ok) { await wait(200); return true; }
  }
  return false;
};
/** All there is of the model. Only what finer meshes know a part by is left out, as that has the engine's own number, another after every reload. */
const look = () => page.evaluate(() => (window.__held = (async () => { await window.schmishape.volumeNow(); const s = window.schmishape, m = s.mesh(); return JSON.stringify([s.doc.solid, m.parts.map(({ shape: _, ...p }) => p), [...m.positions], [...m.indices], [...m.segments]]); })()));

await quick();
await mutate('feature_add', { feature: sketch([...rect(1, 0, 0, 40, 30), circle(9, 20, 15, 6)]), name: 'Base' });
await mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 10, mode: 'new_body' }, name: 'Block' });
const edge = await page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('edges_list')).text).find((e) => e.curve === 'line' && Math.abs(e.start[2] - e.end[2]) > 5).select);
await mutate('feature_add', { feature: { type: 'fillet', edges: edge, radius: 3 }, name: 'Round' });
const top = await page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('faces_list')).text).find((f) => f.normal[2] > 0.99).name);
await mutate('feature_add', { feature: { type: 'shell', thickness: 1, open: [top] }, name: 'Hollow' });
await settle();
check('the model builds', !(await t.state()).failed);

console.log('opened again');
check('its steps are kept once it’s quiet', await kept());
const first = await look();
await reload();
check('they’re taken from there', (await sources()) === '2saved 3saved 4saved', await sources());
check('and the model is the same to the last bit', (await look()) === first);
check('nothing was kept twice', (await list()).lists.length === 1, JSON.stringify((await list()).lists.map((l) => l.id)));
await page.evaluate(() => window.schmishape.stopEngine());
await wait(200);
await settle();
check('so they are after a stop', (await sources()) === '2saved 3saved 4saved', await sources());

console.log('changed');
await page.evaluate(() => { window.schmishape.steps.stepSettings.after = 1e6; window.schmishape.steps.stepSettings.least = 1e9; });
await mutate('feature_edit', { id: 3, feature: { type: 'fillet', edges: edge, radius: 4 } });
await settle();
const second = await look();
await reload({ least: 1e9 });
check('one changed just before the app went builds that step and what follows', (await sources()) === '2saved 3built 4built', await sources());
check('with the changed model', (await look()) === second && second !== first);
await quick();
check('which is then kept too', await kept());
const states = (await list()).lists;
check('as another state of the same document', states.length === 2 && states[0].line === states[1].line, JSON.stringify(states.map((l) => [l.id, l.line])));
await reload();
check('and taken the next time', (await sources()) === '2saved 3saved 4saved' && (await look()) === second, await sources());

console.log('damaged');
const keyOf = (feature) => page.evaluate(async (n) => (await window.schmishape.engine.stepSources()).find((s) => s.feature === n).key, feature);
const spoil = (key, at) => page.evaluate((key, at) => window.keptSteps((s) => { const g = s('bytes').get(key); g.onsuccess = () => { const b = new Uint8Array(g.result); b[at < 1 ? Math.floor(b.length * at) : at] ^= 5; s('bytes').put(b.buffer, key); }; }), key, at);
await spoil(await keyOf(3), 0.7);
await reload({ least: 1e9 });
check('one damaged inside is built instead, and the rest are taken', (await sources()) === '2saved 3built 4saved' && (await look()) === second, await sources());
await quick();
await kept();
await wait(500);
await reload();
check('and kept anew', (await sources()) === '2saved 3saved 4saved', await sources());
await spoil(await keyOf(4), 2);
await reload();
check('one the kernel refuses is built too', (await sources()) === '2saved 3saved 4built' && (await look()) === second, await sources());
check('and kept anew', await kept());
await page.evaluate((key) => window.keptSteps((s) => s('bytes').delete(key)), await keyOf(2));
await reload();
check('and so is one whose bytes are gone', (await sources()) === '2built 3saved 4saved' && (await look()) === second, await sources());
await kept();

console.log('working on while they’re kept');
await quick({ after: 0 });
for (const r of [1, 1.5, 2, 2.5, 3.5]) { await mutate('feature_edit', { id: 3, feature: { type: 'fillet', edges: edge, radius: r } }); await wait(r * 30); }
await settle();
const third = await look();
check('every change counts', await page.evaluate(() => window.schmishape.doc.features[2].radius) === 3.5 && !(await t.state()).failed);
check('and the last state is kept', await kept());
await reload();
check('so it opens from that', (await sources()) === '2saved 3saved 4saved' && (await look()) === third, await sources());
check('at most three states of a document stay', (await list()).lists.length <= 3, String((await list()).lists.length));

console.log('how much there may be');
const spare = await page.evaluate(() => {
  const { spare } = window.schmishape.steps, l = (id, line, keys, used, more = {}) => ({ id, line, build: 'x', prints: [], used, keys: keys.map((key) => ({ key, feature: 1, ms: 1 })), ...more });
  const about = [...'abcdefg'].map((key) => ({ key, size: 100 })), rooms = { room: 250, allRoom: 400 };
  const go = (lists, r = rooms) => { const o = spare(lists, about, ['x'], r); return `${o.lists.sort().join('')}|${o.keys.sort().join('')}`; };
  return {
    shared: go([l('1', 'A', ['a', 'b'], 9), l('2', 'A', ['a', 'c'], 8)], { room: 300, allRoom: 1000 }),
    room: go([l('1', 'A', ['a', 'b'], 9), l('2', 'A', ['a', 'c'], 8)]),
    all: go([l('1', 'A', ['a', 'b'], 9), l('2', 'B', ['c', 'd'], 8), l('3', 'C', ['e'], 7)]),
    build: go([l('1', 'A', ['a'], 9), { ...l('2', 'B', ['b'], 8), build: 'old' }]),
    gone: go([l('1', 'A', ['a'], 9), l('2', 'B', ['b'], 8, { gone: 5 }), l('3', 'C', ['c'], 7, { gone: Date.now() + 1e6 })]),
  };
});
check('states of a document share their steps', spare.shared === '|defg', spare.shared);
check('one past its document’s room goes', spare.room === '2|cdefg', spare.room);
check('the document used longest ago goes when all is too much', spare.all === '3|efg', spare.all);
check('and those of another version of the app', spare.build === '2|bcdefg', spare.build);
check('and what was deleted, but not in this visit', spare.gone === '2|bdefg', spare.gone);
await page.evaluate(() => window.keptSteps((s) => { for (const n of ['lists', 'about', 'bytes']) s(n).clear(); }));
const sizes = await page.evaluate(async () => { const s = window.schmishape, out = []; for (const x of (await s.engine.stepSources()).filter((y) => y.key)) out.push([x.ms, x.bytes]); return out.sort((a, b) => b[0] - a[0]); });
await reload({ room: sizes[0][1] + 10 });
await page.evaluate(() => window.schmishape.engine.mesh(null));
await wait(1500);
const few = await list();
check('a document only keeps what it has room for', few.about.length >= 1 && few.about.length < 3 && few.about.reduce((n, a) => n + a.size, 0) <= sizes[0][1] + 10, JSON.stringify([sizes, few.about.map((a) => a.size)]));

await quick({ room: 200e6 });
await page.evaluate(() => window.schmishape.steps.setStepRoom({ document: 201 }));
check('with more room the rest is kept too', await kept());
await page.evaluate(() => window.schmishape.steps.setStepRoom({ document: 0, all: 0 }));
await wait(700);
check('and with none they all go', !(await list()).about.length, JSON.stringify((await list()).about.map((a) => a.size)));
await page.evaluate(() => window.schmishape.steps.setStepRoom({ document: 200, all: 600 }));
check('until there’s room again', await kept());

console.log('deleted');
await mutate('feature_edit', { id: 3, feature: { type: 'fillet', edges: edge, radius: 2 } });
await kept();
const id = await page.evaluate(() => window.schmishape.tabs.activeTabId());
await page.evaluate((x) => window.schmishape.tabs.duplicateTab(x), id);
await settle(500);
await page.evaluate(() => window.schmishape.tabs.deleteTab(window.schmishape.tabs.activeTabId(), true));
await settle(500);
check('deleting a copy leaves the other’s steps', (await list()).lists.some((l) => l.keys.length === 3));
await page.evaluate((x) => window.schmishape.tabs.deleteTab(x, true), id);
await wait(800);
const none = await list();
check('deleting a Part Studio lets go of its steps', !none.lists.length && !none.about.length, JSON.stringify([none.lists.length, none.about.length]));
await t.done();
