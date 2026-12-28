// A variable's range worked out several values at once: the same values with the same answers as one after the other, no more
// engines than cores are allowed, Stop stops them all, and what's on the slider goes first.
// Usage: node scripts/smoke-preview-cores.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';

const t = await open('preview-cores');
const { page, check, settle, wait } = t;
const S = (f, ...x) => page.evaluate(f, ...x);
await S(() => {
  const own = window.schmishape.engine, proto = Object.getPrototypeOf(own), send = proto.send, dispose = proto.dispose, w = (window.t = { open: [], gone: 0 });
  // Each engine is at one document at a time, so those opening at once are as many as are at work.
  proto.send = function (op, extra, ...rest) {
    const p = send.call(this, op, extra, ...rest);
    if (this !== own && (op === 'assembly' || (op === 'call' && /"document_open"/.test(extra.message.slice(0, 40))))) { const x = { op, engine: this, from: performance.now(), to: Infinity }, said = JSON.parse(extra.message); if (op === 'call') this.has = said.arguments.text; else x.there = said.docs.includes(this.has); w.open.push(x); p.then(() => { x.to = performance.now(); }, () => { x.to = performance.now(); }); }
    return p;
  };
  proto.dispose = function () { if (this !== own) w.gone++; return dispose.call(this); };
  w.most = () => Math.max(0, ...w.open.map((a) => w.open.filter((b) => b.from <= a.from && b.to > a.from).length));
  w.engines = () => new Set(w.open.map((x) => x.engine)).size;
  w.points = (name) => { const p = window.schmishape.preview, r = p.rows().find((x) => x.name === name), g = p.rangeOf(r); return { left: g.left, waits: g.waits, low: g.span?.low.at, high: g.span?.high.at, points: g.points.map((x) => [x.at, x.state, x.broken.map((b) => b.name).sort(), x.point.scene ? 1 : 0]) }; };
});
const done = (name) => page.waitForFunction((n) => { const p = window.schmishape.preview, r = p.rows().find((x) => x.name === n); return r && !p.rangeOf(r).left; }, { timeout: 300000, polling: 100 }, name);
const cores = async (n) => { await S((n) => { window.schmishape.preview.closePreview(); localStorage.setItem('schmishape.cores', String(n)); window.dispatchEvent(new StorageEvent('storage', { key: 'schmishape.cores' })); window.t.open.length = 0; window.t.gone = 0; }, n); };
const reach = () => S(() => { const p = window.schmishape.preview; p.openPreview('wall'); p.setReach('wall', 'lo', 0.5); p.setReach('wall', 'hi', 20); });

const plate = { type: 'solid', shape: 'box', dx: 'long', dy: 30, dz: 20, mode: 'new_body' };
await S(async (steps) => { const r = await window.schmishape.runTool('batch', { steps }); if (r.isError) throw new Error(r.content[0].text); }, [
  { tool: 'shared_variables', args: { set: { wall: 3, long: 40 } } },
  { tool: 'feature_add', args: { name: 'Block', feature: plate } },
  { tool: 'feature_add', args: { name: 'Rounded', feature: { type: 'fillet', edges: { on_face: 'f1:end' }, radius: 1 } } },
  { tool: 'feature_add', args: { name: 'Hollow', feature: { type: 'shell', open: ['f1:start'], thickness: 'wall' } } },
]);
await settle();
const text = () => S(() => { const s = window.schmishape; return s.tabs.tabs().filter((x) => x.id === 't1').map((x) => s.tabs.tabDocumentText(x.id)).join(); });
const before = await text();

console.log('one after the other, and side by side');
await cores(1);
await reach();
await done('wall');
const alone = await S(() => ({ g: window.t.points('wall'), most: window.t.most(), engines: window.t.engines() }));
check('with one core allowed there’s one engine', alone.most === 1 && alone.engines === 1, JSON.stringify([alone.most, alone.engines]));
check('it finds where the shell fails', alone.g.high < 15 && alone.g.points.some((p) => p[1] === 'breaks'), `${alone.g.low} … ${alone.g.high}`);
await cores(4);
await reach();
await done('wall');
const beside = await S(() => ({ g: window.t.points('wall'), most: window.t.most(), engines: window.t.engines() }));
check('with four it’s several at once, and no more than four', beside.most > 1 && beside.engines > 1 && beside.engines <= 4, JSON.stringify([beside.most, beside.engines]));
check('with the same values and the same answers', JSON.stringify(beside.g) === JSON.stringify(alone.g), `${beside.g.points.length} values`);

console.log('Stop, and going on');
await cores(4);
await reach();
await page.waitForFunction(() => window.t.most() > 1, { timeout: 60000, polling: 20 });
await S(() => window.schmishape.preview.stopRange('wall'));
await wait(300);
const opened = await S(() => window.t.open.length), halted = await S(() => window.t.points('wall'));
await wait(1200);
check('stopped, nothing more is worked out', (await S(() => window.t.open.length)) === opened && halted.waits === 'stopped' && halted.left > 0, JSON.stringify([halted.waits, halted.left]));
await S(() => window.schmishape.preview.checkRange('wall'));
await done('wall');
check('going on ends with the same', JSON.stringify(await S(() => window.t.points('wall'))) === JSON.stringify(alone.g));

console.log('the slider moves meanwhile');
await cores(4);
await reach();
await page.waitForFunction(() => window.t.most() > 1, { timeout: 60000, polling: 20 });
await S(() => window.schmishape.preview.slideTo('wall', 7.3));
await page.waitForFunction(() => window.schmishape.preview.shown()?.values.wall === 7.3 && !window.schmishape.preview.shown().pending, { timeout: 60000, polling: 20 });
const early = await S(() => window.t.points('wall').left);
check('what’s on it comes before the rest of the range', early > 0, `${early} left`);
for (const v of [8.1, 9.2, 5.5]) { await S((v) => window.schmishape.preview.slideTo('wall', v), v); await wait(60); }
await page.waitForFunction(() => window.schmishape.preview.shown()?.values.wall === 5.5 && !window.schmishape.preview.shown().pending, { timeout: 60000, polling: 20 });
await done('wall');
const after = await S(() => window.t.points('wall')), were = new Map(after.points.map((p) => [p[0], p[1]]));
check('and the range comes out as before', after.low === alone.g.low && after.high === alone.g.high && alone.g.points.every((p) => were.get(p[0]) === p[1]), `${after.points.length} values, ${after.low} … ${after.high}`);
const engine = await S(() => { const w = window.t; w.open.length = 0; w.gone = 0; window.schmishape.preview.slideTo('wall', 6.6); return new Promise((r) => { const i = setInterval(() => { if (window.schmishape.preview.shown()?.values.wall === 6.6 && !window.schmishape.preview.shown().pending) { clearInterval(i); const a = w.open[0].engine; window.schmishape.preview.slideTo('wall', 6.7); const j = setInterval(() => { if (window.schmishape.preview.shown()?.values.wall === 6.7 && !window.schmishape.preview.shown().pending) { clearInterval(j); r({ same: w.open.at(-1).engine === a, gone: w.gone }); } }, 20); } }, 20); }); });
check('one value after another goes to the same engine', engine.same && engine.gone === 0, JSON.stringify(engine));

console.log('with a check on an assembly');
const does = async (name, args) => { const r = await S(async (n, a) => { const r = await window.schmishape.runTool(n, a); return { ok: !r.isError, text: r.content.map((x) => x.text ?? '').join(' ') }; }, name, args); if (!r.ok) throw new Error(`${name}: ${r.text}`); try { return JSON.parse(r.text); } catch { return null; } };
await does('tab_new', { kind: 'part-studio', name: 'Post' });
await does('feature_add', { name: 'Post', feature: { type: 'solid', shape: 'box', dx: 'wall', dy: 10, dz: 10, mode: 'new_body' } });
await does('tab_new', { kind: 'assembly', name: 'Both' });
const one = (await does('instance_add', { tab: 't1' })).added[0], other = (await does('instance_add', { tab: 'Post' })).added[0];
await does('instance_edit', { instance: other, position: [60, 0, 0] });
await does('check_set', { kind: 'gap', name: 'Room', between: [[one], [other]], least: 5 });
await settle();
const asked = [];
for (const n of [1, 3]) {
  await cores(n);
  await reach();
  await done('wall');
  asked.push(await S(() => ({ g: window.t.points('wall'), most: window.t.most(), looked: window.t.open.filter((x) => x.op === 'assembly').length, there: window.t.open.filter((x) => x.there).length })));
}
check('it’s looked at for the values', asked.every((x) => x.looked > 3), JSON.stringify(asked.map((x) => x.looked)));
// How it is now is asked too, which none of them has open. With several at work it can be at the next value by then.
check('by the engine that has the part with that value already', asked[0].there >= asked[0].looked - 2 && asked[1].there > asked[1].looked / 2, JSON.stringify(asked.map((x) => [x.there, x.looked])));
check('and its engines count among those at work', asked[0].most === 1 && asked[1].most > 1 && asked[1].most <= 3, JSON.stringify(asked.map((x) => x.most)));
check('with the same answers', JSON.stringify(asked[0].g) === JSON.stringify(asked[1].g), `${asked[1].g.points.length} values`);
await cores(4);
await wait(300);
check('closing it leaves the document as it was', (await text()) === before);
await t.done();
