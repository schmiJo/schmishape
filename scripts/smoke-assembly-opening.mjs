// An assembly while it's being opened: its parts are read first, which takes seconds for a large one, and nothing that's
// done meanwhile may keep an empty or another assembly in its place. The kernel is slowed down here so that there's a
// meanwhile. Usage: node scripts/smoke-assembly-opening.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('assembly-opening');
const { page, check, settle, shot } = t;
const tool = (name, args = {}) => page.evaluate((n, a) => window.schmishape.runTool(n, a).then((r) => ({ ok: !r.isError, text: r.content.map((c) => c.text ?? '').join('\n') })), name, args);
const does = async (name, args) => { const r = await tool(name, args); if (!r.ok) check(`${name} works`, false, r.text); try { return JSON.parse(r.text); } catch { return {}; } };
const kept = (id) => page.evaluate((i) => { const a = JSON.parse(localStorage.getItem(`schmishape.assembly.${i}`) ?? '{}'); return { parts: a.instances?.length ?? 0, names: (a.instances ?? []).map((x) => x.name).join() }; }, id);
const click = (id) => page.evaluate((i) => { void window.schmishape.tabs.activateTab(i); }, id);
const shown = () => page.evaluate(() => ({ opening: document.querySelector('[data-testid=assembly-opening]')?.textContent ?? null, empty: !!document.querySelector('[data-testid=assembly-empty]'), instances: window.schmishape.assembly.asm().instances.length }));
/** Reading a document takes this long from now on, also after a reload. */
await page.evaluateOnNewDocument(() => {
  const post = Worker.prototype.postMessage;
  window.opened = window.opening = 0;
  // Those of large imports: which kernel each went to, and how many were being read at that moment.
  window.large = [];
  let reading = 0;
  const kernels = new Map();
  Worker.prototype.postMessage = function (m, ...more) {
    const opens = m?.op === 'call' && m.message.startsWith('{"name":"document_open"');
    if (opens) {
      window.opened++;
      window.opening++;
      const done = (e) => { if (e.data?.id === m.id) { window.opening--; this.removeEventListener('message', done); } };
      this.addEventListener('message', done);
      if (/\\"bytes\\":\s*2\d{7}\b/.test(m.message)) {
        if (!kernels.has(this)) kernels.set(this, kernels.size);
        window.large.push([kernels.get(this), ++reading]);
        const read = (e) => { if (e.data?.id === m.id) { reading--; this.removeEventListener('message', read); } };
        this.addEventListener('message', read);
      }
    }
    const late = opens ? Number(sessionStorage.getItem('slow') ?? 0) : 0;
    if (late) setTimeout(() => post.call(this, m, ...more), late);
    else post.call(this, m, ...more);
  };
});
const slow = (ms) => page.evaluate((x) => sessionStorage.setItem('slow', String(x)), ms);
const start = async () => { await page.reload({ waitUntil: 'load' }); await page.waitForFunction(() => window.schmishape?.engine && document.querySelector('[data-testid=viewport]')); };
/** Until the open assembly has begun to read its parts. */
const began = () => page.waitForFunction(() => window.schmishape.assembly.reading ? window.schmishape.assembly.reading() : true, { timeout: 60000 }).then(() => t.wait(150));
const forget = () => page.evaluate(() => new Promise((r) => { const q = indexedDB.deleteDatabase('schmishape-parts'); q.onsuccess = q.onerror = q.onblocked = r; setTimeout(r, 1500); }));

await does('feature_add', { name: 'Block', feature: box(20, 20, 10) });
await does('tab_new', { kind: 'part-studio', name: 'Second' });
await does('feature_add', { name: 'Bar', feature: box(10, 10, 40) });
await does('tab_new', { kind: 'assembly', name: 'Both' });
const both = (await does('tabs_list')).open;
await does('instance_add', { tab: 't1' });
await does('instance_add', { tab: 'Second' });
await does('instance_edit', { instance: 'i1', name: 'Block A' });
await does('instance_edit', { instance: 'i2', name: 'Bar A' });
await does('tab_new', { kind: 'assembly', name: 'Other' });
const other = (await does('tabs_list')).open;
await does('instance_add', { tab: 'Second' });
await does('instance_edit', { instance: 'i1', name: 'Lone bar' });
await does('tab_open', { tab: 'Both' });

console.log('Left before it’s open');
await slow(1500);
await forget();
await start();
await began();
const early = await shown();
check('while its parts are read it says it’s being opened, and not that it’s empty', /Opening Both/.test(early.opening ?? '') && !early.empty, JSON.stringify(early));
await shot('opening');
await click('t1');
await page.waitForFunction(() => window.schmishape.tabs.activeTabId() === 't1', { timeout: 60000 });
check('another tab clicked meanwhile leaves it as it was kept', (await kept(both)).parts === 2, JSON.stringify(await kept(both)));
await settle();
check('and still does a moment later', (await kept(both)).parts === 2, JSON.stringify(await kept(both)));
await does('tab_open', { tab: 'Both' });
check('it opens with all in it afterwards', (await does('assembly_show')).instances.length === 2);

console.log('Closed before it’s open');
await forget();
await start();
await began();
await start();
await began();
check('a reload in the middle of it loses nothing', (await kept(both)).parts === 2, JSON.stringify(await kept(both)));

console.log('From one to another');
await forget();
await start();
await began();
for (const id of [both, other, both, 't1', other, both]) { await click(id); await t.wait(120); }
await page.waitForFunction((id) => window.schmishape.tabs.activeTabId() === id && window.schmishape.assembly.asm().instances.length === 2, { timeout: 60000 }, both);
check('clicking through them quickly keeps each its own', (await kept(both)).names === 'Block A,Bar A' && (await kept(other)).names === 'Lone bar', JSON.stringify([await kept(both), await kept(other)]));

console.log('Changed before it’s open');
await forget();
await start();
await began();
const said = await page.evaluate(async () => {
  const a = window.schmishape.assembly;
  void a.asmUndo();
  a.savePosition('Early');
  a.startMate('fastened');
  a.keepPoses(new Map(), new Map());
  return { draft: !!a.mateDraft(), toast: document.querySelector('.toast')?.textContent ?? '' };
});
check('a change is refused with why', !said.draft && /still reading/.test(said.toast), JSON.stringify(said));
check('and keeps nothing in its place', (await kept(both)).parts === 2, JSON.stringify(await kept(both)));
const renamed = await page.evaluate(() => window.schmishape.variables.changeShared({ set: { late: 3 } }).then(() => 'done', (e) => e.message));
check('so is one of a shared variable', /still reading/.test(renamed), renamed);
const waited = await does('assembly_show');
check('Claude’s tools wait until it’s open', waited.instances?.length === 2, JSON.stringify(waited).slice(0, 200));
check('and then it can be changed', (await tool('position_save', { name: 'Now' })).ok && (await shown()).opening === null);
await does('undo');

console.log('Opened again');
await t.wait(800);
await start();
await does('assembly_show');
check('the parts read before are kept, so none is built again', (await page.evaluate(() => window.opened)) === 0 && (await shown()).instances === 2, String(await page.evaluate(() => window.opened)));
const colors = await page.evaluate(() => { const m = window.schmishape.mesh(); return [m.parts.length, m.indices.length]; });
check('and they’re drawn', colors[0] === 2 && colors[1] === 72, colors.join());
await does('tab_open', { tab: 't1' });
await page.evaluate(() => window.schmishape.mutate('feature_add', { feature: { type: 'solid', shape: 'box', dx: 5, dy: 5, dz: 5, at: { origin: [0, 0, 30] }, mode: 'new_body' } }));
await does('tab_open', { tab: 'Both' });
check('one that has changed since is read again', (await page.evaluate(() => window.schmishape.assembly.asm().instances.length)) === 2 && (await does('assembly_show')).instances.every((i) => !i.problem || /gone/.test(i.problem)));

console.log('Several Part Studios read side by side');
{
  const ids = [];
  for (let i = 1; i <= 5; i++) {
    ids.push((await does('tab_new', { kind: 'part-studio', name: `Row ${i}` }), (await does('tabs_list')).open));
    await does('feature_add', { name: `Row ${i}`, feature: box(i, 10, 10, [20 * i, 0, 0]) });
  }
  await does('tab_new', { kind: 'assembly', name: 'Row' });
  const row = (await does('tabs_list')).open;
  for (const id of ids) await does('instance_add', { tab: id });
  const wide = () => page.evaluate(() => window.schmishape.assembly.asm().instances.map((i) => { const p = window.schmishape.assembly.partOf(i); return p ? Math.round(p.max[0] - p.min[0]) : 0; }).join());
  await t.wait(800);
  await slow(600);
  await forget();
  await start();
  const most = await page.evaluate(async (id) => {
    let most = 0, told = [];
    while (window.schmishape.tabs.activeTabId() !== id || window.schmishape.assembly.reading?.() || !window.schmishape.assembly.asm().instances.length) {
      most = Math.max(most, window.opening);
      const p = document.querySelectorAll('[data-testid=assembly-opening] p')[1]?.textContent;
      if (p && told.at(-1) !== p) told.push(p);
      await new Promise((r) => setTimeout(r, 10));
    }
    return { most, told, opened: window.opened };
  }, row);
  check('more than one is built at a time, and no more than there may be engines', most.most > 1 && most.most <= 3, JSON.stringify(most));
  check('each is built once', most.opened === 5, String(most.opened));
  check('and what’s told of it only goes forward', most.told.length > 1 && most.told.every((x, i) => !i || Number(/(\d+) of 5$/.exec(x)?.[1]) >= Number(/(\d+) of 5$/.exec(most.told[i - 1])?.[1])), most.told.join(' / '));
  check('each part comes from its own Part Studio', (await wide()) === '1,2,3,4,5', await wide());
  // Three with a large import each: a small block, in a file that's long for the remark in it.
  await does('tab_open', { tab: 't1' });
  const step = await page.evaluate(async () => { const { text } = await window.schmishape.engine.call('export', { format: 'step' }); return text.slice(text.indexOf('ISO-10303')); });
  for (let i = 1; i <= 3; i++) {
    await does('tab_new', { kind: 'part-studio', name: `Large ${i}` });
    const r = await page.evaluate((text, n) => window.schmishape.mutate('feature_add', { name: 'Import', feature: { type: 'import_step', text: text.replace('DATA;', `/*${String(n).repeat(21e6)}*/\nDATA;`) } }), step, i);
    if (!r.ok) check('a large import works', false, r.text.slice(0, 300));
  }
  await does('tab_new', { kind: 'assembly', name: 'All large' });
  const all = (await does('tabs_list')).open;
  for (let i = 1; i <= 3; i++) await does('instance_add', { tab: `Large ${i}` });
  await t.wait(1500);
  await forget();
  await start();
  await page.waitForFunction((id) => window.schmishape.tabs.activeTabId() === id && !window.schmishape.assembly.reading?.() && window.schmishape.assembly.asm().instances.length, { timeout: 120000 }, all);
  const large = await page.evaluate(() => window.large);
  check('large imports are read one after the other by a single kernel, so that only one is held', large.length === 3 && large.every(([k, n]) => k === large[0][0] && n === 1), JSON.stringify(large));
  check('and all the parts are there', (await wide()) === '20,5,20,5,20,5', await wide());
  await slow(0);
}

console.log('One that can’t be read');
await does('tab_open', { tab: 't1' });
await page.evaluate((id) => localStorage.setItem(`schmishape.assembly.${id}`, '{"format":"schmishape-assembly","version":9,"parts":[1,2]}'), other);
await click(other);
await page.waitForFunction((id) => window.schmishape.tabs.activeTabId() === id, {}, other);
await settle();
const bad = await shown();
check('it says so', /couldn’t be opened/.test(bad.opening ?? ''), JSON.stringify(bad));
const asked = await tool('assembly_show');
check('to Claude too', !asked.ok && /couldn’t be opened/.test(asked.text), asked.text);
await page.evaluate(() => window.schmishape.assembly.insertParts('t1', null));
await does('tab_open', { tab: 't1' });
check('and what’s kept of it stays', (await page.evaluate((id) => localStorage.getItem(`schmishape.assembly.${id}`), other)).includes('"version":9'));

await t.done();
