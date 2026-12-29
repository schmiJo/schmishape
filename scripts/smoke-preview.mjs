// Preview other values: what the view and the panel say of values that aren't set, that they're the ones what_if gives, that
// nothing of the document changes before Apply, and that a slider's marks are values really worked out.
// Usage: node scripts/smoke-preview.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';
import { place } from '../src/preview/place.ts';

const t = await open('preview');
const { page, check, near, settle, shot, wait } = t;

console.log('where labels go');
{
  const room = { x: 240, y: 50, w: 1190, h: 800 }, cube = { x: 1290, y: 50, w: 150, h: 140 }, panel = { x: 290, y: 650, w: 780, h: 190 };
  const model = [[420, 280], [1115, 620], [900, 720], [420, 470]];
  const labels = Array.from({ length: 8 }, (_, i) => ({ from: [[400 + i * 100, 300 + (i % 3) * 80]], h: 44 + (i % 2) * 16 }));
  const boxes = (at) => at.flatMap((p, i) => (p ? [{ x: p.x, y: p.y, w: 190, h: labels[i].h }] : []));
  const apart = (a, b) => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h;
  const at = boxes(place(labels, 190, room, [cube, panel], model));
  check('eight find room, clear of each other, the cube and the panel', at.length === 8 && at.every((a, i) => [...at.slice(i + 1), cube, panel].every((b) => apart(a, b))), JSON.stringify(at));
  const low = place(labels, 190, { ...room, h: 200 }, [], model);
  check('where there is little room the last ones go without', low[0] && !low[7] && boxes(low).every((a, i, all) => all.slice(i + 1).every((b) => apart(a, b))), JSON.stringify(low));
}

const run = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  const text = r.content.map((c) => c.text ?? '').join('\n');
  // News of checks can come after it.
  let json = null;
  try { json = JSON.parse(r.content[0].text); } catch { /* Words, not data. */ }
  return { ok: !r.isError, text, json };
};
const tab = async (name) => { await run('tab_open', { tab: name }); await settle(300); };
const list = () => page.evaluate(() => Object.fromEntries(window.schmishape.variables.shared().map((v) => [v.name, v.now])));
/** All that's kept, in memory and in the browser. */
const kept = () => page.evaluate(() => { const s = window.schmishape; return JSON.stringify([s.tabs.tabs().filter((x) => x.kind === 'part-studio').map((x) => s.tabs.tabDocumentText(x.id)), s.variables.shared(), s.assembly.asm(), Object.entries(localStorage).filter(([k]) => !k.endsWith('tab-pictures')).sort()]); });
const camera = () => page.evaluate(() => { const c = window.schmishape.view.renderer.camera; return JSON.stringify([c.target, c.rot, c.halfH]); });
const state = () => page.evaluate(() => {
  const p = window.schmishape.preview, plain = (v) => JSON.parse(JSON.stringify(v ?? null));
  return {
    open: p.previewOpen(), stale: p.stale(), pending: !!p.shown()?.pending, tried: plain(p.tried()), working: plain(p.working()?.values), shown: plain(p.shown()?.values), result: plain(p.shown()?.result), error: p.shown()?.error,
    drawn: window.schmishape.view.renderer.previewing,
    rows: p.rows().map((r) => ({ ...plain(r), left: p.rangeOf(r).left, points: p.rangeOf(r).points.map((x) => ({ at: x.at, bad: x.bad })) })),
  };
});
const done = async () => { await page.waitForFunction(() => !window.schmishape.preview.unfinished(), { timeout: 180000 }); await wait(350); return state(); };
const ranged = async () => { await page.waitForFunction(() => window.schmishape.preview.rows().every((r) => !window.schmishape.preview.rangeOf(r).left), { timeout: 400000, polling: 200 }); await wait(100); return state(); };
const type = async (name, value) => {
  await page.$eval(`[aria-label="Value to try for ${name}"]`, (e) => { e.focus(); e.select(); });
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
};
const marks = () => page.$$eval('.mark', (l) => l.filter((e) => getComputedStyle(e).visibility === 'visible').map((e) => { const b = e.getBoundingClientRect(); return { tone: e.dataset.mark, title: e.querySelector('b').textContent, text: e.querySelector('span').textContent.replaceAll('\u00a0', ' '), x: b.x, y: b.y, w: b.width, h: b.height }; }));
const text = (sel) => page.$eval(sel, (e) => e.textContent.replaceAll('\u00a0', ' ')).catch(() => '');
const click = async (sel) => { await page.click(sel); await wait(150); };

const made = await run('batch', { steps: [
  { tool: 'shared_variables', args: { set: { stroke: 12, travel: 'stroke / 2', wide: '20 + 2 * travel', thick: 6, spare: 1 } } },
  { tool: 'tab_rename', args: { tab: 't1', name: 'Plate' } },
  { tool: 'feature_add', args: { name: 'Plate', feature: box('wide', 20, 'thick') } },
  { tool: 'feature_add', args: { name: 'Screw hole', feature: { type: 'hole', plane: 'f1:end', points: [[6, 6]], size: 'M4', end: 'through_all' } } },
  { tool: 'feature_add', args: { name: 'Pocket', feature: box(26, 4, 40, [4, 14, 3], 'remove') } },
  { tool: 'tab_new', args: { kind: 'part-studio', name: 'Pin' } },
  { tool: 'feature_add', args: { name: 'Pin', feature: { type: 'solid', shape: 'cylinder', radius: 1, height: 5 } } },
  { tool: 'tab_open', args: { tab: 'Assembly 1' } },
  { tool: 'instance_add', args: { tab: 'Plate' } },
  { tool: 'instance_add', args: { tab: 'Pin' } },
  { tool: 'instance_edit', args: { instance: '$9', fixed: true } },
] });
await settle();
check('a document to try it on', made.ok, made.text.slice(0, 900));
// The pocket's end wall, which is gone once the plate is shorter than the pocket is long.
const wall = await page.evaluate(() => { const a = window.schmishape.assembly; return a.partOf(a.asm().instances[0]).faces.find((f) => Math.abs(f.center[0] - 30) < 1e-6 && Math.abs(f.normal[0]) > 0.9)?.name; });
const pinned = await run('mate_set', { type: 'fastened', flip: false, first: { instance: 'i2', face: 'f1:start' }, second: { instance: 'i1', face: wall } });
const end = await page.evaluate(() => { const a = window.schmishape.assembly, i = a.asm().instances; return i.map((x) => x.id).join(); });
check('with a pin mated to the pocket’s end', pinned.ok, `${wall} ${end} ${pinned.text.slice(0, 300)}`);
await run('mate_set', { id: pinned.json?.id ?? pinned.json?.mate ?? 'm3', name: 'Pin on wall' });
await settle();

console.log('opening it');
const before = await kept(), looks = await camera();
await page.evaluate(() => { const e = window.schmishape.engine, call = e.call; window.__asked = 0; e.call = function (...a) { if (a[0] === 'document_open') window.__asked++; return call.apply(this, a); }; });
await click('[data-testid=shared-toggle]');
await click('[data-testid=preview-shared]');
check('from the heading of Shared, with nothing chosen yet', (await state()).open && !(await state()).rows.length && (await page.click('[data-testid=preview-add]'), (await page.$$('[data-pick]')).length === 5));
await page.keyboard.press('Escape');
check('Escape closes the list of them first', !(await page.$('[data-testid=variable-pick]')) && (await state()).open);
await page.keyboard.press('Escape');
check('Escape closes it', !(await state()).open);
await page.click('[data-shared=stroke] .variable-name', { button: 'right' });
await wait(200);
await page.evaluate(() => [...document.querySelectorAll('[data-testid=context-menu] button')].find((b) => /Preview other values/.test(b.textContent)).click());
await wait(300);
let s = await state();
check('from a variable’s menu, with that one', s.rows.length === 1 && s.rows[0].name === 'stroke' && s.rows[0].lo === 3 && s.rows[0].hi === 30, JSON.stringify(s.rows));
check('the camera stays, and nothing is drawn otherwise', (await camera()) === looks && !s.drawn);

console.log('a value that holds');
await type('stroke', '20');
s = await done();
const told = (await run('what_if', { values: { stroke: 20 } })).json;
// what_if also looks for parts that would run into each other. The preview leaves that out, as it follows a slider, and says so.
const hits = told.assemblies[0].would_run_into_each_other;
check('what_if finds the pin further inside the plate', hits?.length === 1 && hits[0].volume > hits[0].was && /^1 pair of parts would run into each other\. /.test(told.result), JSON.stringify([told.result, hits]));
const both = [s.result, told].map(({ not_looked_at, result, assemblies, ...r }) => ({ r: JSON.stringify({ ...r, assemblies: assemblies.map(({ would_run_into_each_other: _, ...a }) => a) }), not: not_looked_at ?? [] }));
check('the preview says what what_if says', both[0].r === both[1].r, `${both[0].r}\n  and what_if: ${both[1].r}`);
const [only, others] = [both[0].not.filter((x) => !both[1].not.includes(x)), both[1].not.filter((x) => !both[0].not.includes(x))];
check('but for the collisions, which it says it didn’t look at', only.length === 1 && /^whether parts of Assembly 1/.test(only[0]) && /same place/.test(only[0]) && others.length === 1 && /^pairs of parts of Assembly 1 that are in the same place already/.test(others[0]), JSON.stringify([only, others]));
let m = await marks();
check('the view shows it, with labels', s.drawn && m.some((x) => x.title === 'Plate' && /X 32 → 40/.test(x.text)), JSON.stringify(m));
check('and what keeps its own size is amber', m.some((x) => x.tone === 'mind' && x.title === 'Screw hole' && /M4 stays/.test(x.text)), JSON.stringify(m));
check('that nothing breaks goes by what was looked at', /^Everything builds in the 1 Part Studio and 1 assembly looked at/.test(await text('[data-testid=preview-says]')), await text('[data-testid=preview-says]'));
await click('[data-list=not]');
check('and the panel says what wasn’t, such as collisions', /same place/.test(await text('[data-testid=preview-list]')), await text('[data-testid=preview-list]'));
await click('[data-list=not]');
check('nothing of the document has changed', (await kept()) === before);
await shot('holds');
const apart = async () => {
  const all = [...await marks(), ...await page.$$eval('.preview-panel, .cube-wrap, .left-panel, .toolbar', (l) => l.map((e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, fixed: true }; }))];
  return all.every((a, i) => all.slice(i + 1).every((b) => (a.fixed && b.fixed) || a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h));
};
check('no label lies over another, the panel or the cube', await apart());

console.log('one that breaks something');
await type('stroke', '6');
s = await done();
m = await marks();
check('it’s red, and says why', m.some((x) => x.tone === 'bad' && x.title === 'Pin on wall' && x.text), JSON.stringify(m));
check('and counted in the panel', /1 thing breaks/.test(await text('[data-testid=preview-says]')), await text('[data-testid=preview-says]'));
await click('.preview-eye');
m = await marks();
check('the eye leaves only what breaks', m.length === 1 && m[0].tone === 'bad', JSON.stringify(m));
await click('.preview-eye');
await wait(300);
check('and brings the others back', (await marks()).length > 1 && await apart());
await shot('breaks');

console.log('the marks on the slider');
s = await ranged();
const row = s.rows[0];
check('they’re values, and halved to where it changes', row.points.length >= 8 && row.points.length <= 18 && row.points[0].bad && !row.points.at(-1).bad, JSON.stringify(row.points));
const turn = row.points.findIndex((p) => !p.bad), last = row.points[turn - 1].at, first = row.points[turn].at;
check('it says between which two that were tried', (await text('[data-testid=preview-verdict]')) === `Works ${first} to 30` && (await text('[data-testid=preview-ends]')).includes(`Below ${first}, Pin on wall can’t hold (tried ${last}).`) && last <= 10 && first > 10, await text('[data-testid=preview-ends]'));
check('as many marks as values', (await page.$$('.preview-rail i')).length === row.points.length);
const really = [await run('what_if', { values: { stroke: last } }), await run('what_if', { values: { stroke: first } })].map((r) => /would break/.test(r.json.result) && !/^Nothing/.test(r.json.result));
check('and what_if agrees with both', really[0] && !really[1], JSON.stringify(really));
check('red reaches no further than the last that broke', await page.evaluate(() => { const l = [...document.querySelectorAll('.preview-bad')].map((e) => e.getBoundingClientRect().right), i = [...document.querySelectorAll('.preview-rail i.bad')].map((e) => e.getBoundingClientRect().right); return l.length > 0 && Math.max(...l) <= Math.max(...i) + 1; }));

console.log('dragging');
const rail = await (await page.$('.preview-rail')).boundingBox();
const to = (k) => page.mouse.move(rail.x + rail.width * k, rail.y + rail.height / 2);
await to(0.5);
await page.mouse.down();
for (let i = 0; i < 20; i++) { await to(0.5 + 0.3 * Math.sin(i / 5)); await wait(16); }
// The rest in the page itself: resting for a moment starts a run, which a loaded PC does between two moves of the mouse.
const drag = await page.evaluate(async () => {
  const p = window.schmishape.preview;
  let early = 0, steps = 0;
  for (let i = 0; i < 40; i++) {
    const from = performance.now();
    p.slideTo('stroke', 17.1 + 0.2 * (i % 9));
    await new Promise((r) => setTimeout(r, 16));
    if (performance.now() - from < 120) { steps++; if (p.working()) early++; }
  }
  p.slideTo('stroke', 26.4);
  return { early, steps, stale: p.stale(), says: document.querySelector('[data-testid=preview-waiting]')?.textContent ?? '', shown: p.shown()?.values.stroke, tried: p.tried().stroke };
});
check('nothing is worked out while the slider moves', drag.steps > 0 && !drag.early, JSON.stringify(drag));
check('what’s shown says it’s of another value', drag.stale && drag.tried === 26.4 && drag.shown !== 26.4 && drag.says.includes(`still shows stroke ${drag.shown}`), JSON.stringify(drag));
await to(0.77);
await page.mouse.up();
s = await done();
check('let go, it catches up', JSON.stringify(s.shown) === JSON.stringify(s.tried), JSON.stringify([s.shown, s.tried]));
const ran = await page.evaluate(async () => {
  const p = window.schmishape.preview, seen = [];
  const until = async (v) => { p.typeValue('stroke', v); for (let i = 0; i < 20000 && p.working()?.values.stroke !== v; i++) await new Promise((r) => setTimeout(r, 1)); seen.push(p.working()?.values.stroke); };
  await until(21.7);
  await until(22.9);
  return seen;
});
s = await done();
check('a newer value stops the older run, and wins', ran.join() === '21.7,22.9' && s.shown.stroke === 22.9 && !s.rows[0].points.some((p) => p.at === 21.7), `${ran} ${JSON.stringify(s.rows[0].points)}`);

console.log('leaving it');
await type('stroke', 'thick * 3');
s = await done();
check('an expression works too', s.shown.stroke === 'thick * 3' && s.result.values.stroke[1] === 18, JSON.stringify(s.result?.values));
await page.$eval('[aria-label="Value to try for stroke"]', (e) => { e.focus(); e.select(); });
await page.keyboard.type('99');
await page.keyboard.press('Escape');
check('Escape in the field only takes back what’s typed', (await state()).open && (await page.$eval('[aria-label="Value to try for stroke"]', (e) => e.value)) === 'thick * 3');
await page.keyboard.press('Escape');
await wait(200);
s = await state();
check('and then it closes', !s.open && !s.drawn && !(await marks()).length && (await kept()) === before && (await camera()) === looks);
check('with the page’s own kernel never asked to open anything', (await page.evaluate(() => window.__asked)) === 0);
await page.evaluate(() => window.schmishape.preview.openPreview('stroke'));
await type('stroke', '20');
await done();
await tab('Pin');
check('another tab ends it, with nothing changed', !(await state()).open && !(await state()).drawn && (await list()).stroke === 12);
await tab('Assembly 1');
await page.evaluate(() => { window.schmishape.preview.openPreview('stroke'); window.schmishape.preview.typeValue('stroke', 25); });
await click('[data-testid=preview-discard]');
await wait(1500);
check('Discard in the middle of a run too', !(await state()).open && !(await state()).drawn && !(await state()).working && (await list()).stroke === 12);

console.log('applying');
await page.evaluate(() => { window.schmishape.preview.openPreview('stroke'); window.schmishape.preview.addRow('thick'); });
await type('stroke', '20');
await type('thick', '8');
s = await done();
const promised = s.result, was = await page.evaluate(() => JSON.stringify([window.schmishape.variables.shared(), window.schmishape.assembly.asm()]));
await click('[data-testid=preview-apply]');
await page.waitForFunction(() => !window.schmishape.preview.previewOpen(), { timeout: 60000 });
await settle(500);
const now = await page.evaluate(() => { const a = window.schmishape.assembly, p = a.partOf(a.asm().instances[0]); return p.max.map((x, k) => x - p.min[k]); });
const size = promised.part_studios[0].parts[0].size[1];
check('it comes out as was shown', now.every((x, k) => near(x, size[k])) && (await list()).stroke === 20 && (await list()).thick === 8, `${now} ${size}`);
await run('undo');
await settle(400);
check('and one undo takes all of it back', (await page.evaluate(() => JSON.stringify([window.schmishape.variables.shared(), window.schmishape.assembly.asm()]))) === was, JSON.stringify(await list()));

console.log('checks');
await tab('Plate');
const kept1 = await run('check_set', { kind: 'size', name: 'Fits the box', most_size: [45, null, null] });
await tab('Assembly 1');
await run('position_save', { name: 'here' });
await run('position_save', { name: 'there' });
const kept2 = await run('check_set', { kind: 'gap', name: 'Way free', between: [['i1'], ['i2']], least: 0, over: { from: 'here', to: 'there', steps: 3 } });
check('two to watch over it', kept1.ok && kept2.ok, `${kept1.text.slice(0, 200)} ${kept2.text.slice(0, 200)}`);
await page.evaluate(() => window.schmishape.preview.openPreview('stroke'));
await type('stroke', '20');
s = await done();
check('a travel that wasn’t looked at isn’t said to hold', /1 check isn’t known to hold/.test(await text('[data-testid=preview-says]')) && s.rows[0].points.some((p) => p.at === 20 && !p.bad), `${await text('[data-testid=preview-says]')} ${JSON.stringify(s.result.checks)} ${JSON.stringify(s.result.not_looked_at)}`);
await ranged();
const word = await text('[data-testid=preview-verdict]');
check('nor in the slider’s words', /^Unsure/.test(word) && (await page.$$('.preview-rail i.open')).length > 0, word);
await type('stroke', '28');
s = await done();
m = await marks();
check('one that would break is a red label at its part', m.some((x) => x.tone === 'bad' && x.title === 'Fits the box' && /48/.test(x.text)), `${JSON.stringify(m)} ${JSON.stringify(s.result.checks)}`);
await shot('checks');
await page.evaluate(() => window.schmishape.preview.closePreview());

console.log('in a Part Studio, with its own variables');
await tab('Plate');
await run('parameter_set', { name: 'drop', value: 4 });
await run('feature_add', { name: 'Block', feature: box('drop - 2', 5, 5, [0, 40, 0]) });
await settle();
const studio = () => page.evaluate(() => JSON.stringify([window.schmishape.documentText(), window.schmishape.variables.shared()]));
const texts = await studio();
await page.evaluate(() => window.schmishape.preview.openPreview('drop'));
await type('drop', '2');
s = await done();
check('a feature that fails is red', s.result.part_studios[0].breaks?.length && (await page.$$('.mark.bad')).length + (await page.$$('.preview-broken')).length > 0 && /Block/.test((await text('.preview-panel')) + (await marks()).map((x) => x.title).join()), JSON.stringify(s.result.part_studios).slice(0, 500));
await shot('part-studio');
await type('drop', '7');
await page.evaluate(() => window.schmishape.preview.addRow('stroke'));
await type('stroke', '14');
s = await done();
check('own and shared together', near(s.result.part_studios.find((x) => x.tab === 'Plate').parts.find((p) => p.size[1][0] === 5 || p.size[0][0] === 2).size[1][0], 5), JSON.stringify(s.result.part_studios).slice(0, 500));
check('nothing changed yet', (await studio()) === texts);
await click('[data-testid=preview-apply]');
await page.waitForFunction(() => !window.schmishape.preview.previewOpen(), { timeout: 60000 });
await settle(400);
check('applied', (await page.evaluate(() => window.schmishape.doc.env.drop)) === 7 && (await list()).stroke === 14);
await run('undo');
await settle(400);
check('one undo for both', (await studio()) === texts, JSON.stringify(await list()));
await page.evaluate(() => window.schmishape.preview.openPreview('drop'));
await type('drop', 'nonsense + 1');
s = await done();
check('one that can’t be worked out says so, and can’t be applied', s.result.part_studios[0].breaks[0].variables && /1 thing breaks/.test(await text('[data-testid=preview-says]')) && await page.$eval('[data-testid=preview-apply]', (e) => e.disabled), JSON.stringify(s.result?.part_studios));
await run('shared_variables', { set: { stroke: 13 } });
await page.evaluate(() => window.schmishape.preview.addRow('stroke'));
await wait(300);
s = await state();
check('a change underneath starts it over from there', s.open && s.rows.find((r) => r.name === 'stroke').now === 13, JSON.stringify(s.rows));
await page.evaluate(() => window.schmishape.preview.closePreview());
await page.evaluate(() => { window.schmishape.preview.openPreview('drop'); window.schmishape.preview.typeValue('drop', 9); });
await done();
await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0' }), page.evaluate(() => location.reload())]);
await page.waitForFunction(() => window.schmishape?.engine);
await settle(800);
check('closing the window in the middle leaves the document as it was', (await page.evaluate(() => window.schmishape.doc.env.drop)) === 4 && !(await state()).open);
await t.done();
