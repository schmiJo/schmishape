// Finding variants: values that make something least or most while the checks hold, against answers worked out by hand,
// that nothing of the document is touched on the way, and that one that's picked shows and is applied as one step.
// Usage: node scripts/smoke-variants.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';

const t = await open('variants');
const { page, check, near, settle, shot, wait } = t;

const run = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  let json = null;
  try { json = JSON.parse(r.content[0].text); } catch { /* Words, not data. */ }
  return { ok: !r.isError, text: r.content.map((c) => c.text ?? '').join('\n'), json };
};
const text = (sel) => page.$eval(sel, (e) => e.textContent.replaceAll('\u00a0', ' ')).catch(() => '');
const click = async (sel) => { await page.click(sel); await wait(150); };
const tab = async (name) => { await run('tab_open', { tab: name }); await settle(300); };
/** All that's kept, in memory and in the browser. */
const kept = () => page.evaluate(() => { const s = window.schmishape; return JSON.stringify([s.tabs.tabs().filter((x) => x.kind === 'part-studio').map((x) => s.tabs.tabDocumentText(x.id)), s.variables.shared(), s.assembly.asm(), Object.entries(localStorage).filter(([k]) => !k.endsWith('tab-pictures')).sort()]); });
const now = () => page.evaluate(() => { const s = window.schmishape; return { ...Object.fromEntries(s.variables.shared().map((v) => [v.name, v.now])), ribs: s.doc.env.ribs }; });
const found = () => page.evaluate(() => { const f = window.schmishape.variants.found(); return f && JSON.parse(JSON.stringify({ picks: f.picks, now: f.now, tried: f.tried, holding: f.holding, failing: f.failing, ended: f.ended, blocks: f.blocks, spent: f.spent })); });
const searched = async () => { await page.waitForFunction(() => !window.schmishape.preview.searching(), { timeout: 300000, polling: 100 }); await wait(100); return found(); };
const shown = async () => { await page.waitForFunction(() => !window.schmishape.preview.unfinished(), { timeout: 180000 }); await wait(300); return page.evaluate(() => { const p = window.schmishape.preview; return { tried: { ...p.tried() }, drawn: window.schmishape.view.renderer.previewing, result: p.shown()?.result }; }); };
const range = async (name, end, v) => {
  if (await page.$('[data-testid=variants-ranges][aria-expanded=false]')) await click('[data-testid=variants-ranges]');
  await page.$eval(`[aria-label="${end} for the ${name} slider"]`, (e) => { e.focus(); e.select(); });
  await page.keyboard.type(String(v));
  await page.keyboard.press('Enter');
  await wait(60);
};
const free = async (ranges) => {
  await page.evaluate((names) => { const p = window.schmishape.preview; for (const n of names) p.addRow(n); }, Object.keys(ranges));
  await wait(150);
  for (const [n, [lo, hi]] of Object.entries(ranges)) { await range(n, 'Most', hi); await range(n, 'Least', lo); }
};

// A plate of 60 × 40 as thick as `wall`, a block of width × 20 × tall that has to have 8000 mm³, and posts, as many as `ribs`.
const made = await run('batch', { steps: [
  { tool: 'shared_variables', args: { set: { wall: 3, wide: 30, tall: 20, spare: 1 } } },
  { tool: 'parameter_set', args: { name: 'ribs', value: 5 } },
  { tool: 'parameter_set', args: { name: 'guard', value: 'sqrt(wide - 5)' } },
  { tool: 'feature_add', args: { name: 'Plate', feature: box(60, 40, 'wall') } },
  { tool: 'feature_add', args: { name: 'Block', feature: box('wide - 5', 20, 'tall', [100, 0, 0]) } },
  { tool: 'feature_add', args: { name: 'Post', feature: box(4, 4, 10, [0, 100, 0]) } },
  { tool: 'feature_add', args: { name: 'Posts', feature: { type: 'pattern', of: [3], direction: [1, 0, 0], spacing: 10, count: 'ribs' } } },
  { tool: 'tab_rename', args: { tab: 't1', name: 'Tray' } },
] });
await settle();
check('a document to try it on', made.ok, made.text.slice(0, 900));
const bodies = (await run('bodies_list')).json, plate = bodies?.find((b) => near(b.box_max[0] - b.box_min[0], 60))?.body, block = bodies?.find((b) => near(b.volume, 25 * 20 * 20))?.body;
for (const c of [{ kind: 'wall', name: 'Not too thin', least: 1.2, body: plate }, { kind: 'volume', name: 'Holds enough', least: 8000, body: block }, { kind: 'size', name: 'Not too tall', most_size: [null, null, 30], body: block }]) check(`check ${c.name}`, (await run('check_set', c)).json?.state === 'holds');

console.log('asking');
await settle(1500);
const before = await kept();
await page.evaluate(() => { const e = window.schmishape.engine, call = e.call; window.__asked = 0; e.call = function (...a) { if (a[0] === 'document_open') window.__asked++; return call.apply(this, a); }; });
await page.evaluate(() => window.schmishape.preview.openPreview());
await wait(200);
await click('[data-testid=variants-toggle]');
check('under the sliders, and it can’t start with nothing free', await page.$eval('[data-testid=variants-find]', (e) => e.disabled) && /Add a variable/.test(await text('.variants-held')));
check('it offers what there is: no mass without materials, and what checks measure', JSON.stringify(await page.$$eval('.variants-what option', (l) => l.map((e) => e.textContent))).includes('Volume of Tray') && !(await text('.variants-what')).includes('Mass') && (await text('.variants-what')).includes('Holds enough'), await text('.variants-what'));
await free({ wall: [0.4, 6], wide: [0, 60], tall: [5, 60], ribs: [2, 8] });
check('a count takes whole numbers', await page.evaluate(() => window.schmishape.preview.rows().find((r) => r.name === 'ribs').whole === true));
check('and says what has to hold', /with 3 checks holding/.test(await text('.variants-held')), await text('.variants-held'));

console.log('searching');
await page.evaluate(() => window.schmishape.variants.setSeconds(180));
await click('[data-testid=variants-find]');
await page.waitForFunction(() => (window.schmishape.variants.far()?.tried ?? 0) > 5, { timeout: 60000 });
check('it says how far it is', /Tried \d+/.test(await text('[data-testid=variants-going]')) && !!(await page.$('[data-testid=variants-stop]')), await text('[data-testid=variants-going]'));
check('and nothing else can be changed meanwhile', await page.$eval('[aria-label="Try wall"]', (e) => e.disabled) && await page.$eval('[data-testid=preview-apply]', (e) => e.disabled));
await shot('searching');
let f = await searched();
const say = (x) => x?.picks.map((p) => `${JSON.stringify(p.values)} ${p.goal?.toFixed(0)}`).join('; ');
console.log(`  ${f.tried} in ${(f.spent / 1000).toFixed(1)} s, ${f.holding} hold, ${f.failing} fail: ${say(f)}`);
// 2400 × 1.2, 8000 for the block, and two posts of 160.
check('it comes to the least there can be, 11200', f.picks[0]?.goal >= 11199 && f.picks[0].goal < 11200 * 1.03, say(f));
check('with the wall at its thinnest, and few posts', near(f.picks[0].values.wall, 1.2, 0.02) && f.picks[0].values.ribs === 2);
check('three to five of them', f.picks.length >= 3 && f.picks.length <= 5);
const span = { wall: 5.6, wide: 60, tall: 55, ribs: 6 };
check('clearly different from each other', f.picks.every((a, i) => f.picks.slice(i + 1).every((b) => Object.keys(span).some((k) => Math.abs(a.values[k] - b.values[k]) / span[k] >= 0.12 - 1e-9))));
check('all better than now, whole, and with every check holding', f.picks.every((p) => p.goal < f.now.goal && Number.isInteger(p.values.ribs) && p.checks.length === 3 && p.checks.every((c) => c.state === 'holds')), `${f.now.goal}`);
check('some couldn’t be built, and none of those is one', f.failing > 0 && f.picks.every((p) => p.values.wide > 5));
const after = await kept(), at = [...after].findIndex((c, i) => c !== before[i]);
check('nothing of the document has changed', after === before, at < 0 ? '' : `${before.slice(at - 60, at + 60)} | ${after.slice(at - 60, at + 60)}`);
check('nor was the page’s own kernel asked to open anything', (await page.evaluate(() => window.__asked)) === 0);
await page.waitForFunction((n) => document.querySelectorAll('.variant img').length === n, { timeout: 120000 }, f.picks.length + 1).catch(() => {});
check('each has a picture, beside what there is now', (await page.$$('.variant img')).length === f.picks.length + 1 && new Set(await page.$$eval('.variant img', (l) => l.map((e) => e.src))).size === f.picks.length + 1);
check('and its values, number, change and checks', /11[ ,]?\d{3}/.test(await text('[data-variant="1"]')) && /−\d+ %/.test(await text('[data-variant="1"]')) && /wall1\.2/.test(await text('[data-variant="1"]')) && /3 hold/.test(await text('[data-variant="1"]')), await text('[data-variant="1"]'));
check('it’s honest about strength', /Strength isn’t worked out/.test(await text('[data-testid=variants-says]')) && /ribs is at its least/.test(await text('[data-testid=variants-says]')), await text('[data-testid=variants-says]'));
await shot('found');
check('the sliders make room for them, until they’re wanted', !(await page.$('.preview-row')) && (await click('[data-testid=variants-ranges]'), (await page.$$('.preview-row')).length === 4));
await click('[data-testid=variants-ranges]');

console.log('picking one');
await click('[data-variant="2"]');
let s = await shown();
check('it shows in the view, with the sliders there', s.drawn && Object.entries(f.picks[1].values).every(([k, v]) => near(s.tried[k], v)), JSON.stringify(s.tried));
const told = (await run('what_if', { values: f.picks[1].values })).json;
check('what_if says the same of it: nothing breaks', !told.checks?.would_break && /^Nothing looked at would break/.test(told.result), JSON.stringify(told).slice(0, 300));
await shot('picked');
await click('[data-variant="0"]');
check('and back to how it is now', !(await shown()).drawn);
await click('[data-variant="1"]');
await shown();
const texts = () => page.evaluate(() => JSON.stringify([window.schmishape.documentText(), window.schmishape.variables.shared()]));
const was = await texts();
await click('[data-testid=preview-apply]');
await page.waitForFunction(() => !window.schmishape.preview.previewOpen(), { timeout: 60000 });
await settle(500);
let v = await now();
check('applied, all of it', Object.entries(f.picks[0].values).every(([k, x]) => near(v[k], x)), JSON.stringify(v));
check('and it’s as was promised', near((await run('bodies_list')).json.reduce((n, b) => n + b.volume, 0), f.picks[0].goal, 1e-6) && (await run('checks_list', { now: true })).json.checks.every((c) => c.state === 'holds'));
await page.evaluate(() => window.schmishape.variables.undo());
await settle(400);
check('one undo takes it back', (await texts()) === was, JSON.stringify(await now()));

console.log('the same way every time');
const ask = { make: 'least', what: 'volume', free: { wall: { least: 0.4, most: 6 }, wide: { least: 4, most: 60 } }, seconds: 40 };
const one = await run('variants_find', ask), two = await run('variants_find', ask);
check('Claude gets the same, twice', one.ok && JSON.stringify(one.json) === JSON.stringify(two.json) && one.json.variants.length >= 3 && one.json.variants[0].checks === 'all hold', `${one.text.slice(0, 900)}`);
check('in few words, with how to set one and what isn’t looked at', one.text.length < 2500 && /shared_variables/.test(one.json.to_set_one) && one.json.not_looked_at.includes('strength'), `${one.text.length}`);
// 20 mm tall and 20 deep, the block needs 20 mm, which is a width of 25.
check('and right', near(one.json.variants[0].values.wide, 25, 0.02) && near(one.json.variants[0].goal, 2880 + 8000 + 800, 0.02), JSON.stringify(one.json.variants[0]));
const short = await run('variants_find', { ...ask, seconds: 1 });
check('out of time it says so, and goes on', !!short.json.ran_out_of_time && short.json.tried.values < one.json.tried.values, JSON.stringify(short.json?.tried));
let on = await run('variants_find', { go_on: true, seconds: 40 });
check('to the same end', JSON.stringify(on.json) === JSON.stringify(one.json), on.text.slice(0, 500));
check('and then there’s nothing to go on with', !(await run('variants_find', { go_on: true })).ok);
for (const [what, args, says] of [
  ['a variable that isn’t there', { ...ask, free: { wal: { least: 1, most: 2 } } }, /no shared variable wal/],
  ['a range the wrong way round', { ...ask, free: { wall: { least: 5, most: 2 } } }, /below its most/],
  ['one that changes nothing', { ...ask, free: { spare: { least: 1, most: 2 } } }, /None of these variables/],
  ['a mass nobody knows', { ...ask, what: 'mass' }, /no material/],
]) { const r = await run('variants_find', args); check(`${what} is refused`, !r.ok && says.test(r.text), r.text.slice(0, 200)); }
const most = (await run('variants_find', { ...ask, make: 'most', what: 'check', check: 'Holds enough', free: { wide: { least: 10, most: 60 }, tall: { least: 5, most: 60 } } })).json;
check('the most of what a check measures, within another: 55 × 20 × 30', near(most?.variants?.[0]?.goal, 33000, 0.02), JSON.stringify(most?.variants?.[0]));

await run('shared_variables', { set: { wall: 1 } });
await settle(300);
const mend = (await run('variants_find', ask)).json;
check('when now breaks a check it says so, and doesn’t call heavier ones better', /doesn’t/.test(mend?.result) && !/better than now/.test(mend.result) && mend.variants.every((x, i) => x.checks === 'all hold' && (i < 3 || x.goal < mend.now.goal)), JSON.stringify(mend).slice(0, 700));
await run('shared_variables', { set: { wall: 3 } });
await settle(300);

console.log('when nothing holds');
await page.evaluate(() => { const s = window.schmishape; s.preview.openPreview(); s.variants.startFinding(); });
await page.evaluate(() => { const p = window.schmishape.preview; p.addRow('wall'); p.typeValue('wall', 1); });
await free({ wall: [0.4, 1], tall: [5, 40] });
await click('[data-testid=variants-find]');
f = await searched();
check('it says which check stood in the way, and how close it came', !f.picks.length && f.blocks[0].name === 'Not too thin' && near(f.blocks[0].values.wall, 1) && /Not too thin was broken all \d+ times/.test(await text('[data-testid=variants-says]')) && /1 mm/.test(await text('[data-testid=variants-says]')), await text('[data-testid=variants-says]'));
await shot('nothing');

console.log('stopping, and changes underneath');
await range('wall', 'Most', 6);
await click('[data-testid=variants-find]');
await page.waitForFunction(() => (window.schmishape.variants.far()?.holding ?? 0) > 20, { timeout: 60000 });
await page.keyboard.press('Escape');
f = await searched();
check('Escape stops it, with the best so far', f.ended === 'stopped' && f.picks.length > 0 && await page.evaluate(() => window.schmishape.preview.previewOpen()) && (await text('[data-testid=variants-find]')) === 'Go on', `${f.ended} ${say(f)}`);
const tried = f.tried;
await click('[data-testid=variants-find]');
f = await searched();
check('and it goes on from there', f.tried > tried && f.ended !== 'stopped', `${tried} ${f.tried}`);
await run('shared_variables', { set: { spare: 2 } });
await wait(300);
check('a change of the document lets go of what was found', !(await found()) && /document has changed/.test(await text('[data-testid=variants-failed]')), await text('[data-testid=variants-failed]'));
await click('[data-testid=variants-find]');
await page.waitForFunction(() => (window.schmishape.variants.far()?.tried ?? 0) > 2, { timeout: 60000 });
await run('shared_variables', { set: { spare: 3 } });
await searched();
check('and one while it searches ends the search', !(await found()) && /document has changed/.test(await text('[data-testid=variants-failed]')), await text('[data-testid=variants-failed]'));
await page.evaluate(() => window.schmishape.preview.closePreview());
await wait(200);
check('closing it leaves nothing behind', !(await found()) && !(await page.$('.variants')) && !(await page.evaluate(() => window.schmishape.view.renderer.previewing)));

console.log('in an assembly');
await run('batch', { steps: [
  { tool: 'tab_open', args: { tab: 'Assembly 1' } },
  { tool: 'instance_add', args: { tab: 'Tray', part: plate } },
  { tool: 'instance_add', args: { tab: 'Tray', part: block } },
  { tool: 'instance_edit', args: { instance: '$2', fixed: true } },
] });
await settle();
const ids = await page.evaluate(() => window.schmishape.assembly.asm().instances.map((i) => i.id));
await run('instance_edit', { instance: ids[1], fixed: true });
const gap = await run('check_set', { kind: 'gap', name: 'Room', between: [[ids[0]], [ids[1]]], least: 30 });
check('a gap to keep', gap.json?.state === 'holds', gap.text.slice(0, 300));
const built = await run('variants_find', { make: 'least', what: 'volume', free: { wall: { least: 0.4, most: 6 }, tall: { least: 5, most: 60 } }, seconds: 40 });
check('of an assembly, the plate and the block without the posts: 2880 + 8000', near(built.json?.variants?.[0]?.goal, 10880, 0.03) && built.json.variants[0].checks === 'all hold', built.text.slice(0, 700));
await run('position_save', { name: 'here' });
await run('position_save', { name: 'there' });
await run('check_set', { kind: 'gap', name: 'Way free', between: [[ids[0]], [ids[1]]], least: 0, over: { from: 'here', to: 'there', steps: 3 } });
const open2 = await run('variants_find', { make: 'least', what: 'size_z', free: { tall: { least: 5, most: 60 } }, seconds: 40 });
check('one over a travel is never said to hold', open2.ok && /^None is known to hold/.test(open2.json.result) && open2.json.variants.every((x) => /Way free isn’t known to hold/.test(JSON.stringify(x.checks))) && /Way free/.test(JSON.stringify(open2.json.not_looked_at)), open2.text.slice(0, 700));
check('and its size is along Z, down to the block’s 16', near(open2.json?.variants?.[0]?.goal, 16, 0.02), JSON.stringify(open2.json?.variants?.[0]));
await page.evaluate(() => { const s = window.schmishape; s.preview.openPreview('tall'); s.variants.startFinding(); s.variants.setSeconds(20); });
await wait(200);
await click('[data-testid=variants-find]');
f = await searched();
await page.waitForFunction((n) => document.querySelectorAll('.variant img').length === n, { timeout: 120000 }, f.picks.length + 1).catch(() => {});
check('in the panel it’s marked too', /not known/.test(await text('[data-variant="1"]')) && /over a travel/.test(await text('[data-testid=variants-says]')), `${await text('[data-variant="1"]')} ${await text('[data-testid=variants-says]')}`);
await shot('assembly');
await t.done();
