// The working range of a variable: the ends found by real rebuilds, what breaks there in words and on the slider's track,
// stopping it and going on, and the same for Claude. Usage: node scripts/smoke-range.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';

const t = await open('range');
const { page, check, settle, shot, wait } = t;
const run = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args), text = r.content.map((c) => c.text ?? '').join('\n');
  let json = null;
  try { json = JSON.parse(r.content[0].text); } catch { /* Words, not data. */ }
  return { ok: !r.isError, text, json };
};
const text = (sel) => page.$eval(sel, (e) => e.textContent.replaceAll('\u00a0', ' ')).catch(() => '');
const row = (name) => page.evaluate((n) => {
  const p = window.schmishape.preview, r = p.rows().find((x) => x.name === n), g = r && p.rangeOf(r);
  return g && { lo: r.lo, hi: r.hi, step: r.step, left: g.left, waits: g.waits, points: g.points.map((x) => ({ at: x.at, state: x.state, broken: x.broken.map((b) => b.name) })), low: g.span?.low.at, high: g.span?.high.at, below: g.span?.below?.at, above: g.span?.above?.at };
}, name);
const ranged = async (name) => { await page.waitForFunction((n) => { const p = window.schmishape.preview, r = p.rows().find((x) => x.name === n); return r && !p.rangeOf(r).left; }, { timeout: 400000, polling: 200 }, name); await wait(100); return row(name); };
const slider = (name) => page.evaluate((n) => { window.schmishape.preview.openPreview(n); }, name);
const kept = () => page.evaluate(() => { const s = window.schmishape; return JSON.stringify([s.tabs.tabs().filter((x) => x.kind === 'part-studio').map((x) => s.tabs.tabDocumentText(x.id)), s.variables.shared(), Object.entries(localStorage).filter(([k]) => !k.endsWith('tab-pictures')).sort()]); });
const lined = (sel) => page.$$eval(sel, (l) => { const rail = l[0]?.closest('.preview-rail').getBoundingClientRect(); return l.map((e) => { const b = e.getBoundingClientRect(); return [(b.left - rail.left) / rail.width, (b.right - rail.left) / rail.width]; }); });

// A can 40 × 30 × 20 with walls of `wall`, open at the top. At 15 mm there's nothing left inside.
const made = await run('batch', { steps: [
  { tool: 'shared_variables', args: { set: { wall: 3, long: 40 } } },
  { tool: 'tab_rename', args: { tab: 't1', name: 'Can' } },
  { tool: 'feature_add', args: { name: 'Block', feature: box('long', 30, 20) } },
  { tool: 'feature_add', args: { name: 'Hollow', feature: { type: 'shell', open: ['f1:end'], thickness: 'wall' } } },
] });
await settle();
check('a can to try it on', made.ok, made.text.slice(0, 600));
const wall = await run('check_set', { kind: 'wall', name: 'Thick enough', body: 'f1', least: 1.2 });
await settle(500);
check('whose wall has to be 1.2 mm', wall.ok, wall.text.slice(0, 300));

console.log('under the slider');
const before = await kept();
await page.evaluate(() => { const e = window.schmishape.engine, call = e.call; window.__asked = 0; e.call = function (...a) { if (a[0] === 'document_open') window.__asked++; return call.apply(this, a); }; });
await slider('wall');
await page.evaluate(() => window.schmishape.preview.setReach('wall', 'lo', 0.5));
await page.evaluate(() => window.schmishape.preview.setReach('wall', 'hi', 20));
await page.waitForSelector('[data-testid=preview-stop]', { timeout: 30000 });
check('while it’s looked for it can be stopped', true);
await shot('looking');
let g = await ranged('wall');
check('it works from 1.2 to just under 15', g.low <= 1.2 + g.step && g.low >= 1.2 - 1e-9 && g.below < 1.2 && g.above >= 15 - 1e-9 && g.high < 15, JSON.stringify(g));
check('each end is known to a step', g.low - g.below <= g.step * 1.01 && g.above - g.high <= g.step * 1.01, `step ${g.step}, ${g.below} | ${g.low} … ${g.high} | ${g.above}`);
let says = await text('[data-testid=preview-ends]');
check('it says in words what breaks at each', says.includes(`Below ${g.low}, the check Thick enough breaks (tried ${g.below}).`) && says.includes(`Above ${g.high}, Hollow fails (tried ${g.above}).`), says);
check('and that nothing is proven between the marks', says.includes(`Only the ${g.points.length} marked values were worked out, and nothing is proven between them.`), says);
check('beside the slider it’s one short line', (await text('[data-testid=preview-verdict]')) === `Works ${g.points.find((p) => p.state === 'works').at} to ${g.high}`, await text('[data-testid=preview-verdict]'));
const works = await lined('.preview-works'), bad = await lined('.preview-bad'), at = (v) => (v - g.lo) / (g.hi - g.lo), close = (a, b) => Math.abs(a - b) < 0.01;
const sure = g.points.filter((p) => p.state === 'works').map((p) => p.at);
check('the track is coloured between them, and only between values that were tried', works.length === 1 && close(works[0][0], at(sure[0])) && close(works[0][1], at(g.high)) && bad.length === 2 && close(bad[0][1], at(g.below)) && close(bad[1][0], at(g.above)), JSON.stringify([works, bad]));
const agree = [await run('what_if', { values: { wall: g.high } }), await run('what_if', { values: { wall: g.above } })].map((r) => /would break/.test(r.json.result) && !/^Nothing/.test(r.json.result));
check('what_if agrees with both sides', !agree[0] && agree[1], JSON.stringify(agree));
check('nothing of the document has changed', (await kept()) === before);
check('and the page’s own kernel wasn’t asked to open anything', (await page.evaluate(() => window.__asked)) === 0);
await shot('range-light');
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
await wait(150);
await shot('range-dark');
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);

console.log('stopping and going on');
await page.evaluate(() => window.schmishape.preview.addRow('long'));
await page.waitForFunction(() => { const p = window.schmishape.preview, r = p.rows().find((x) => x.name === 'long'); return p.rangeOf(r).points.length >= 3; }, { timeout: 60000, polling: 50 });
await page.click('[data-preview=long] [data-testid=preview-stop]');
await wait(200);
const stopped = await row('long');
await wait(1500);
const later = await row('long');
check('stopped, it stays stopped', stopped.waits === 'stopped' && later.points.length === stopped.points.length && later.left > 0, JSON.stringify(later));
check('and nothing is said of what wasn’t looked at', /so far$|isn’t known yet|Everything builds (up|down) to/.test(`${await text('[data-preview=long] [data-testid=preview-verdict] > span')} ${await text('[data-testid=preview-ends]')}`), await text('[data-testid=preview-ends]'));
await page.click('[data-preview=long] [data-testid=preview-ask]');
await ranged('long');
says = await text('[data-testid=preview-ends]');
check('asked to go on it finishes, and an end that isn’t there isn’t claimed', /Everything builds up to 100, the slider’s end\./.test(says), says);
await page.evaluate(() => window.schmishape.preview.closePreview());

console.log('slow models');
await page.evaluate(() => {
  // As if each value took longer than anyone would want without asking.
  const now = performance.now.bind(performance);
  window.__late = 0;
  performance.now = () => now() + window.__late;
});
await slider('wall');
await page.evaluate(() => { window.schmishape.preview.typeValue('wall', 5); const id = setInterval(() => { if (window.schmishape.preview.working()) { window.__late += 40_000; clearInterval(id); } }, 1); });
await page.waitForFunction(() => window.schmishape.preview.shown()?.values.wall === 5 && !window.schmishape.preview.shown().pending, { timeout: 60000 });
await wait(600);
g = await row('wall');
check('where one value takes long, the range waits to be asked for', g.waits === 'slow' && !(await page.evaluate(() => window.schmishape.preview.working())) && g.points.length === 2, JSON.stringify(g));
const tip = await page.$eval('[data-testid=preview-verdict]', (e) => e.dataset.tip);
check('and it says how long that would be', /only done when you ask\. About \d+ min/.test(tip), tip);
await shot('slow');
await page.click('[data-testid=preview-ask]');
await page.waitForFunction(() => window.schmishape.preview.rangeOf(window.schmishape.preview.rows()[0]).points.length > 3, { timeout: 60000 });
check('asked, it does', true);
await page.evaluate(() => window.schmishape.preview.closePreview());

console.log('for Claude');
let r = await run('variable_range', { name: 'wall', least: 0.5, most: 20, seconds: 40 });
check('it gets both ends, what breaks at each, and what was tried', r.ok && r.json.below.breaks_at < 1.2 && r.json.below.what[0].check?.includes('Thick enough') && r.json.above.breaks_at >= 15 && r.json.above.nothing_breaks_at < 15 && /Hollow/.test(r.json.above.what[0].feature) && r.json.tried.works.length > 5 && r.json.tried.breaks.length > 1, r.text);
check('and that nothing between is proven', /isn’t proven/.test(r.json.known_only_there) && !r.json.ran_out_of_time);
// As if the model were slow: the clock runs on by a third of a second every few milliseconds.
await page.evaluate(() => { window.__ticking = setInterval(() => { window.__late += 300; }, 40); });
r = await run('variable_range', { name: 'long', seconds: 2 });
await page.evaluate(() => clearInterval(window.__ticking));
const some = Object.values(r.json?.tried ?? {}).flat().length;
check('with little time it says so, and claims no more than it tried', r.ok && (r.json.ran_out_of_time || r.json.instead), r.text);
const more = await run('variable_range', { name: 'long', seconds: 40 });
check('asked again it goes on', more.ok && Object.values(more.json.tried).flat().length > some && !more.json.ran_out_of_time && more.json.above.breaks_at === null && /limit is further out/.test(more.json.above.note), more.text);
check('one that isn’t there, or limits the wrong way round, are refused', /no shared variable/.test((await run('variable_range', { name: 'wal' })).text) && /below most/.test((await run('variable_range', { name: 'wall', least: 5, most: 2 })).text) && !(await run('variable_range', { name: 'wall', seconds: 400 })).ok);
check('and nothing changed', (await page.evaluate(() => window.schmishape.variables.shared().map((v) => v.now).join())) === '3,40');

console.log('broken as it is');
await run('shared_variables', { set: { wall: 1 } });
await settle(500);
r = await run('variable_range', { name: 'wall', least: 0.4, most: 4, seconds: 40 });
check('what this variable would mend counts as broken now', r.json?.tried.breaks.includes(1) && r.json.below.what[0].check?.includes('Thick enough') && r.json.above.breaks_at === null && r.json.above.nothing_breaks_at === 4, r.text);
r = await run('variable_range', { name: 'long', seconds: 40 });
check('what it has nothing to do with is told apart, not counted', r.json?.tried.works?.length > 5 && !r.json.tried.breaks && r.json.broken_whatever_it_is?.[0].check?.includes('Thick enough'), r.text);
await t.done();
