// Leaving a tab while the kernel still opens it: the other tab is there at once, the one that was left is built on in the
// background, only once, and comes back as it was. The kernel is held back here until the test lets it go on.
// Usage: node scripts/smoke-leaving.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('leaving');
const { page, check, settle, shot, wait } = t;
const S = (f, ...a) => page.evaluate(f, ...a);
const tool = async (name, args = {}) => { const r = await S((n, a) => window.schmishape.runTool(n, a).then((r) => ({ ok: !r.isError, text: r.content.map((c) => c.text ?? '').join('\n') })), name, args); if (!r.ok) check(`${name} works`, false, r.text); return r; };
const until = async (f) => { for (let i = 0; i < 600 && !(await f()); i++) await wait(50); return !!(await f()); };
/** With `hold` set, each kernel that's to open a document gets nothing more until `release`. */
await page.evaluateOnNewDocument(() => {
  const post = Worker.prototype.postMessage;
  window.held = new Map();
  window.asked = 0;
  Worker.prototype.postMessage = function (m, ...more) {
    const opens = m?.op === 'call' && m.message.startsWith('{"name":"document_open"');
    if (opens) window.asked++;
    if (opens && sessionStorage.getItem('hold') && !window.held.has(this)) window.held.set(this, []);
    const line = window.held.get(this);
    if (line) line.push([m, more]);
    else post.call(this, m, ...more);
  };
  window.release = () => { const all = window.held; window.held = new Map(); for (const [w, line] of all) for (const [m, more] of line) post.call(w, m, ...more); };
});
const hold = (on) => S((x) => (x ? sessionStorage.setItem('hold', 'yes') : sessionStorage.removeItem('hold')), on);
const release = async () => { await hold(false); await S(() => window.release()); };
const click = (id) => page.click(`.tab[data-tab="${id}"]`);
const now = () => S(() => { const s = window.schmishape; return { tab: s.tabs.activeTabId(), opens: s.opens(), busy: s.busy(), features: s.doc.features.length, parts: s.mesh()?.parts?.length ?? 0, spins: [...document.querySelectorAll('.tab[aria-busy=true]')].map((e) => e.dataset.tab).join(), asked: window.asked, errors: [...document.querySelectorAll('.toast')].map((e) => e.innerText).join(' | ') }; });
const kept = (id) => S((i) => localStorage.getItem(`schmishape.document.${i}`), id);
const there = (id, features) => until(async () => { const s = await now(); return s.tab === id && !s.opens && !s.busy && s.features === features; });
/** Starts the app again with the kernel held back while the open tab is opened. */
const middle = async () => {
  await hold(true);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => window.schmishape?.opens?.() && window.held.size > 0 && document.querySelector('.tab'), { timeout: 60000, polling: 50 });
};

console.log('Four tabs');
await tool('feature_add', { name: 'Plate', feature: box(60, 40, 8) });
await tool('feature_add', { name: 'Post', feature: box(10, 10, 40, [80, 10, 0]) });
await settle();
await tool('tab_new', { kind: 'part-studio', name: 'Second' });
await tool('feature_add', { name: 'Block', feature: box(20, 20, 20) });
await settle();
await tool('tab_new', { kind: 'assembly', name: 'Both' });
await tool('instance_add', { tab: 't1' });
await tool('instance_add', { tab: 'Second' });
await settle();
const [first, second, both] = await S(() => window.schmishape.tabs.tabs().map((x) => x.id));
await click(first);
check('the first Part Studio is open', await there(first, 2), JSON.stringify(await now()));
await wait(1500);
const text = await kept(first), other = await kept(second);

console.log('To another Part Studio');
await middle();
await hold(false);
await click(second);
check('it opens while the first is still being opened', await there(second, 1), JSON.stringify(await now()));
let s = await now();
check('the first says it’s being built', s.spins === first, JSON.stringify(s));
await shot('left');
check('what’s kept of both is as it was', (await kept(first)) === text && (await kept(second)) === other);
await tool('feature_add', { name: 'Knob', feature: box(5, 5, 5, [40, 0, 0]) });
check('the open one can be changed meanwhile', (await now()).features === 2);
await S(() => window.release());
check('the first is done by itself, and says no more', await until(async () => (await now()).spins === ''), JSON.stringify(await now()));
const asked = (await now()).asked;
await click(first);
check('it comes back as it was', (await there(first, 2)) && (await now()).parts === 2 && (await kept(first)) === text, JSON.stringify(await now()));
check('without being opened again', (await now()).asked === asked, `${asked} ${(await now()).asked}`);
check('with nothing to undo', await S(() => document.querySelector('[aria-label=Undo]').disabled));
await click(second);
check('and the other kept its change', (await there(second, 2)) && JSON.parse(await kept(second)).features.length === 2);
await tool('undo');
await click(first);
await there(first, 2);

console.log('Back before it’s done');
await middle();
await hold(false);
await click(second);
await there(second, 1);
await click(first);
await wait(400);
s = await now();
check('the first is on its way again', s.tab === first && s.opens, JSON.stringify(s));
await click(second);
check('and can be left again', await there(second, 1), JSON.stringify(await now()));
await click(first);
await wait(200);
await S(() => window.release());
check('it opens as it was', (await there(first, 2)) && (await now()).parts === 2 && (await kept(first)) === text, JSON.stringify(await now()));
await tool('feature_add', { name: 'Late', feature: box(5, 5, 5, [0, 60, 0]) });
await settle();
check('and can be changed', JSON.parse(await kept(first)).features.length === 3);
await tool('undo');
await settle();
check('and undone to how it was opened', JSON.parse(await kept(first)).features.length === 2);

console.log('Many clicks');
await middle();
await hold(false);
for (const id of [second, both, second, both, first, second]) await click(id);
check('the last one clicked is open', await there(second, 1), JSON.stringify(await now()));
await S(() => window.release());
await until(async () => (await now()).spins === '');
check('and both are kept as they were', JSON.parse(await kept(first)).features.length === 2 && JSON.parse(await kept(second)).features.length === 1);

console.log('To its assembly');
await click(first);
await there(first, 2);
await wait(1500);
// Parts that were read are kept for the next visit, and here they’re to be read.
await S(() => new Promise((done) => { const r = indexedDB.open('schmishape-parts'); r.onsuccess = () => { const d = r.result, x = d.transaction([...d.objectStoreNames], 'readwrite'); for (const n of d.objectStoreNames) x.objectStore(n).clear(); x.oncomplete = () => { d.close(); done(); }; }; }));
await middle();
await hold(false);
await click(both);
check('the assembly is there at once', await until(async () => (await now()).tab === both && !!(await page.$('[data-testid=assembly-opening]'))), JSON.stringify(await now()));
const says = async () => S(() => document.querySelector('[data-testid=assembly-opening]')?.innerText ?? '');
check('it says what it waits for', await until(async () => /Reading Part Studio 1/.test(await says())), await says());
await shot('assembly');
await click(second);
check('and can be left as well', await there(second, 1), JSON.stringify(await now()));
await click(both);
await wait(300);
const before = (await now()).asked;
await S(() => window.release());
check('it opens with all its parts', await until(async () => (await S(() => window.schmishape.assembly.asm().instances.length === 3)) && (await now()).parts === 3), JSON.stringify(await now()));
check('and the Part Studio that was left wasn’t built a second time', (await now()).asked === before, `${before} ${(await now()).asked}`);

console.log('To something new');
await click(first);
await there(first, 2);
await middle();
await hold(false);
await S(() => { window.__held = window.schmishape.tabs.createTab('part-studio'); });
await until(async () => ![first, second, both].includes((await now()).tab) && !(await now()).opens);
s = await now();
check('a new tab opens at once', s.features === 0 && !s.opens && ![first, second, both].includes(s.tab), JSON.stringify(s));
await S(() => window.release());
await click(first);
check('and the one left is as it was', (await there(first, 2)) && JSON.parse(await kept(first)).features.length === 2, JSON.stringify(await now()));

console.log('While a change is being worked out');
await S((b) => { const p = Worker.prototype.postMessage; Worker.prototype.postMessage = function (m, ...more) { if (m?.op === 'call' && m.message.startsWith('{"name":"feature_add"')) { window.go = () => p.call(this, m, ...more); Worker.prototype.postMessage = p; } else p.call(this, m, ...more); }; void window.schmishape.mutate('feature_add', { name: 'Slow', feature: b }); }, box(4, 4, 4, [0, 70, 0]));
await wait(900);
await click(second);
check('it says that the tab clicked opens after it', await until(async () => /Then Second opens/.test(await S(() => document.querySelector('[data-testid=status-going]')?.innerText ?? ''))));
check('and the tab shows it', (await now()).spins === second, (await now()).spins);
await shot('change');
await S(() => window.go());
check('then it’s open', await there(second, 1), JSON.stringify(await now()));
check('with the change kept', JSON.parse(await kept(first)).features.length === 3);
await t.done();
