// Preview other values shows the part before its checks are done: what the panel says until then, that nothing of the value
// before is said of this one, that moving on ends the checks that aren't wanted any more, and that all of it comes out as
// before, also for a range. The checks are held up here, so what's between is there for as long as it's looked at.
// Usage: node scripts/smoke-preview-first.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';

const t = await open('preview-first');
const { page, check, settle, shot, wait } = t;
const S = (f, ...x) => page.evaluate(f, ...x);
const does = async (name, args = {}) => { const r = await S(async (n, a) => { const r = await window.schmishape.runTool(n, a); return { ok: !r.isError, text: r.content[0].text, all: r.content.map((x) => x.text ?? '').join(' ') }; }, name, args); if (!r.ok) throw new Error(`${name}: ${r.all}`); try { return JSON.parse(r.text); } catch { return null; } };
await does('shared_variables', { set: { wide: 30, deep: 4 } });
await does('tab_rename', { tab: 't1', name: 'Block' });
await does('feature_add', { name: 'Block', feature: box('wide', 20, 20) });
await does('feature_add', { name: 'Hollow', feature: { type: 'shell', open: ['f1:end'], thickness: 'deep' } });
await does('check_set', { kind: 'wall', name: 'Wall', least: 2 });
await does('tab_new', { kind: 'part-studio', name: 'Post' });
await does('feature_add', { name: 'Post', feature: { type: 'solid', shape: 'cylinder', radius: 3, height: 20 } });
await does('tab_new', { kind: 'assembly', name: 'Both' });
const one = (await does('instance_add', { tab: 't1' })).added[0], other = (await does('instance_add', { tab: 'Post' })).added[0];
await does('instance_edit', { instance: other, position: [60, 0, 0] });
await does('check_set', { kind: 'gap', name: 'Room', between: [[one], [other]], least: 5 });
await does('tab_open', { tab: 't1' });
await settle();
await page.waitForFunction(() => window.schmishape.checks.checks().every((c) => c.state === 'holds'), { timeout: 60000 });
check('two checks that hold as it is', (await S(() => window.schmishape.checks.checks().length)) === 2);

await S(() => {
  const s = window.schmishape, proto = Object.getPrototypeOf(s.engine), send = proto.send, post = Worker.prototype.postMessage, end = Worker.prototype.terminate;
  const w = (window.t = { hold: false, held: [], walls: [], gone: 0, at: [], bad: [] });
  w.release = () => { w.hold = false; for (const go of w.held.splice(0)) go(); };
  proto.send = async function (op, ...rest) { if (op === 'assembly' && w.hold) await new Promise((r) => w.held.push(r)); return send.call(this, op, ...rest); };
  // The one that measures walls is held up as if it were at work.
  Worker.prototype.postMessage = function (m, ...rest) {
    if (m?.ask?.do !== 'wall') return post.call(this, m, ...rest);
    const x = { on: this, shape: !!m.ask.shape };
    w.walls.push(x);
    if (w.hold) w.held.push(() => { if (!x.gone) post.call(this, m, ...rest); }); else post.call(this, m, ...rest);
  };
  Worker.prototype.terminate = function () { for (const x of w.walls) if (x.on === this) x.gone = true; return end.call(this); };
  const says = () => document.querySelector('[data-testid=preview-says]')?.textContent ?? '';
  w.look = () => {
    const p = s.preview, x = p.shown(), r = p.rows()[0], g = r && p.rangeOf(r);
    return { v: x?.values.wide, deep: x?.values.deep, pending: !!x?.pending, scene: !!x?.scene, result: !!x?.result, stale: p.stale(), unfinished: p.unfinished(), says: says(), wait: document.querySelector('[data-testid=preview-waiting]')?.textContent ?? '',
      marks: g?.points.map((m) => [m.at, m.state]) ?? [], drawn: s.view.renderer.previewing, size: s.view.renderer.other?.now?.data?.max?.[0] ?? null, labels: [...document.querySelectorAll('.mark')].map((e) => [e.dataset.mark, e.textContent]) };
  };
  // Whatever is on show while the checks are out must not say how they went.
  new MutationObserver(() => { const x = s.preview.shown(); if (x?.pending && !s.preview.stale() && /break|holds?\b|checks? (is|are)n/.test(says())) w.bad.push([x.values, says()]); }).observe(document.body, { childList: true, subtree: true, characterData: true });
});
const look = () => S(() => window.t.look());
const slide = (name, v) => S((n, v) => window.schmishape.preview.typeValue(n, v), name, v);
const until = async (f, ...x) => { await page.waitForFunction(f, { timeout: 60000, polling: 10 }, ...x); };
const hold = () => S(() => { window.t.hold = true; });
const release = () => S(() => window.t.release());
const finished = async () => { await until(() => !window.schmishape.preview.unfinished()); await wait(60); return look(); };

console.log('the part first');
await S(() => { const p = window.schmishape.preview; p.openPreview('wide'); p.stopRange('wide'); });
await hold();
await slide('wide', 40);
await until(() => window.schmishape.preview.shown()?.values.wide === 40 && window.schmishape.preview.shown().result);
await wait(150);
let s = await look();
check('it’s drawn while its checks are still out', s.pending && s.scene && s.drawn && !s.stale && s.unfinished, JSON.stringify(s));
check('the panel says so with three dots, and nothing of how they went', /Checks …/.test(s.says) && !/break|looked at|not checked/i.test(s.says), s.says);
check('with what changes there already', /1 change/.test(s.says) && s.labels.some(([, x]) => /X.30.→.40/.test(x)), JSON.stringify([s.says, s.labels]));
check('the slider has no mark for it yet', !s.marks.some(([at]) => at === 40), JSON.stringify(s.marks));
await shot('checks-out');
await release();
s = await finished();
check('then they’re there', !s.pending && /^Everything builds in the/.test(s.says) && s.marks.some(([at, is]) => at === 40 && is === 'works'), JSON.stringify([s.says, s.marks]));

console.log('after one that breaks');
await slide('wide', 57);
s = await finished();
check('a gap that’s too small breaks', /1 thing breaks/.test(s.says) && s.marks.some(([at, is]) => at === 57 && is === 'breaks') && s.labels.some(([m]) => m === 'bad') + (await page.$$('.preview-broken')).length > 0, JSON.stringify([s.says, s.marks]));
await hold();
await slide('wide', 45);
await until(() => window.schmishape.preview.shown()?.values.wide === 45);
await wait(150);
s = await look();
check('none of that is said of the next value', s.pending && /Checks …/.test(s.says) && !/break/.test(s.says) && !s.labels.some(([m]) => m === 'bad') && !(await page.$$('.preview-broken')).length, JSON.stringify([s.says, s.labels]));

console.log('moving on in the middle');
const wall = await S(() => window.t.walls.at(-1).gone ?? false);
await slide('wide', 48);
await until(() => window.schmishape.preview.shown()?.values.wide === 48);
check('ends what was measured for the one before, and the new one shows', !wall && (await S(() => window.t.walls.at(-2).gone)) === true && (await look()).pending, JSON.stringify(await S(() => window.t.walls.map((x) => [!!x.gone, x.shape]))));
await release();
s = await finished();
check('its own answer comes, and none for the one that was left', s.v === 48 && s.marks.some(([at, is]) => at === 48 && is === 'works') && !s.marks.some(([at]) => at === 45), JSON.stringify([s.says, s.marks]));
await hold();
await slide('wide', 50);
await until(() => window.schmishape.preview.shown()?.values.wide === 50);
await slide('wide', 40);
await wait(100);
s = await look();
check('back at one that’s known, that’s there at once with its answer', s.v === 40 && !s.pending && /^Everything builds/.test(s.says), JSON.stringify([s.v, s.says]));
await slide('wide', 30);
await wait(100);
s = await look();
check('and at the model’s own value nothing is previewed', !s.drawn && !s.pending && !s.unfinished, JSON.stringify([s.v, s.says]));
await release();
check('nothing was ever said of a value before its checks were done', !(await S(() => window.t.bad.length)), JSON.stringify(await S(() => window.t.bad.slice(0, 3))));

console.log('the same as asked for at once');
await slide('wide', 42);
await finished();
const same = await S(async () => {
  const s = window.schmishape, x = s.preview.shown(), part = x.scene.items[0].now.part, told = JSON.parse((await s.runTool('what_if', { values: { wide: 42 } })).content[0].text);
  const bits = (a) => { let n = 7; for (const b of new Uint8Array(a.buffer, a.byteOffset, a.byteLength)) n = (Math.imul(n, 31) + b) | 0; return `${a.length} ${n}`; };
  // One that builds it from nothing, and measures before it's drawn.
  const d = JSON.parse(s.tabs.tabDocumentText('t1')), e = new s.engine.constructor();
  for (const p of d.parameters) if (p.name === 'wide') p.value = 42;
  await e.call('document_open', { text: JSON.stringify(d) }); await e.call('rebuild', { mass: true });
  const m = await e.mesh(null), soup = (pos, idx) => { const out = new Float32Array(idx.length * 3); idx.forEach((v, i) => { for (let k = 0; k < 3; k++) out[i * 3 + k] = pos[v * 3 + k]; }); return bits(out); };
  const parts = [soup(part.positions, part.indices), soup(m.positions, m.indices)];
  e.dispose();
  const plain = ({ part_studios, checks, values }) => JSON.stringify({ part_studios, checks, values });
  return { parts, result: [plain(x.result), plain(told)] };
});
check('the part is the one built from nothing, to the last bit', same.parts[0] === same.parts[1], JSON.stringify(same.parts));
check('and what’s said of it is what what_if says', same.result[0] === same.result[1], same.result.join('\n'));

console.log('a range');
await S(() => { const w = window.t; w.early = []; const p = window.schmishape.preview; w.watch = setInterval(() => { const x = p.shown(); if (x?.pending) { const g = p.rangeOf(p.rows()[0]); if (g.points.some((m) => m.at === x.values.wide)) w.early.push(x.values.wide); } }, 2); p.setReach('wide', 'lo', 10); p.setReach('wide', 'hi', 70); p.checkRange('wide'); });
await until(() => !window.schmishape.preview.rangeOf(window.schmishape.preview.rows()[0]).left);
const far = await S(() => { const p = window.schmishape.preview, g = p.rangeOf(p.rows()[0]); return { low: g.span.low.at, high: g.span.high.at, above: g.span.above?.at, step: p.rows()[0].step }; });
// The post's side is at 57, and the gap has to be 5.
check('ends where the gap does', far.high <= 52 && far.above > 52 && far.above - far.high <= far.step * 1.01, JSON.stringify(far));
check('and marks a value only once it’s checked', !(await S(() => { clearInterval(window.t.watch); return window.t.early.length; })));

console.log('Apply before they’re done');
await hold();
await slide('wide', 44);
await until(() => window.schmishape.preview.shown()?.values.wide === 44);
check('can be done', !(await page.$eval('[data-testid=preview-apply]', (e) => e.disabled)) && /Not checked yet/.test(await page.$eval('[data-testid=preview-apply]', (e) => e.dataset.tip)));
await page.click('[data-testid=preview-apply]');
await until(() => !window.schmishape.preview.previewOpen());
await release();
await settle(400);
check('and it’s set', (await S(() => window.schmishape.variables.shared().find((v) => v.name === 'wide').now)) === 44 && !(await S(() => window.schmishape.view.renderer.previewing)));
await does('undo');
await settle(400);
check('and undone in one step', (await S(() => window.schmishape.variables.shared().find((v) => v.name === 'wide').now)) === 30);

console.log('in an assembly');
await does('tab_open', { tab: 'Both' });
await settle();
await S(() => { const p = window.schmishape.preview; p.openPreview('wide'); p.stopRange('wide'); });
await hold();
await slide('wide', 41);
await until(() => window.schmishape.preview.shown()?.values.wide === 41);
s = await look();
check('it’s shown with its parts in place before the checks too', s.pending && s.scene && s.drawn, JSON.stringify(s));
await release();
s = await finished();
check('and they follow', /^Everything builds/.test(s.says), s.says);
await S(() => window.schmishape.preview.closePreview());
await t.done();
