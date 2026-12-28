// Add joins a new shape to the part it was started from and no other, until Merge with all is ticked.
// Usage: node scripts/smoke-started-from.mjs <url> <screenshot folder>
import { box, circle, last, open, sketch } from './harness.mjs';

const t = await open('started-from');
const { page, check, settle, state } = t;
let got, s;
const tool = (name, args = {}) => page.evaluate((n, a) => window.schmishape.runTool(n, a).then((r) => ({ ok: !r.isError, text: r.content.map((c) => c.text ?? '').join('\n') })), name, args);
const add = async (feature, name) => { const r = await tool('feature_add', name ? { feature, name } : { feature }); if (!r.ok) check(`${feature.type} goes in`, false, r.text); return r.text; };
const volumes = () => page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('bodies_list')).text).map((b) => Math.round(b.volume)));
const values = () => page.evaluate(() => { const v = window.schmishape.dialogValues; const x = typeof v === 'function' ? v() : v; return { flip: !!x.flip, mode: x.mode, scope: [...(x.scope ?? [])], mergeAll: x.mergeAll }; });
const result = async (label) => { await page.evaluate((l) => [...document.querySelectorAll('[aria-label=Result] button')].find((b) => b.textContent === l).click(), label); await settle(500); };
/** Starts an extrude of a sketch, chosen in the list first. */
const extrude = async (id) => { await page.$eval(`[data-feature="${id}"]`, (e) => e.click()); await t.command('extrude'); };

console.log('A new shape goes to the part it was started from');
/** Two blocks side by side that touch, and a circle over both, on the first one's top or on a plane of its own there. */
const pair = async (onFace) => {
  await t.fresh();
  await add(box(40, 40, 10));
  await add(box(40, 40, 10, [40, 0, 0], 'new_body'));
  const top = await page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('faces_list')).text).find((f) => f.normal?.[2] > 0.99 && f.center?.[0] < 40)?.key);
  if (onFace) check('the first block’s top is found', !!top);
  await add(sketch([circle(1, 40, 20, 5)], { origin: [0, 0, 10], z: [0, 0, 1], x: [1, 0, 0], ...(onFace ? { on_face: top } : {}) }));
  await extrude(3);
  await settle(800);
};
await pair(true);
got = await values();
check('on a part’s face, Add joins that part only', !got.mergeAll && got.scope.join() === 'f1', JSON.stringify(got));
check('and the other stays a part', (await volumes()).length === 2, (await volumes()).join());
check('the dialog says which', /Part 1/.test(await page.$eval('[data-pick=scope]', (e) => e.textContent)));
await t.shot('started-from');
await result('Remove');
got = await values();
check('Remove still goes through all', got.mergeAll && !got.scope.length, JSON.stringify(got));
await result('Add');
check('back at Add it’s that part again', (await values()).scope.join() === 'f1');
await page.$eval('[data-field=mergeAll]', (e) => e.click());
await settle(800);
check('Merge with all is one click', (await values()).mergeAll && (await volumes()).length === 1, (await volumes()).join());
await t.type('length', '7');
check('and stays when something else changes', (await values()).mergeAll && (await volumes()).length === 1);
await t.accept();
check('it’s kept so', !last(await state()).bodies?.length);
await t.edit(4);
check('and a feature that’s there already isn’t changed', (await values()).mergeAll && (await volumes()).length === 1);
await page.keyboard.press('Escape');
await settle(400);
await pair(true);
await t.accept();
check('accepted as it is, it’s written down', last(await state()).bodies?.join() === 'f1' && (await volumes()).length === 2, JSON.stringify(last(await state())));
await pair(false);
check('on a plane of its own it joins all it meets', (await values()).mergeAll && (await volumes()).length === 1, JSON.stringify(await values()));
await page.keyboard.press('Escape');
await settle(400);

console.log('Halves of a split part, whose faces share their names');
await t.fresh();
await add(box(40, 40, 10));
await add({ type: 'split', plane: { point: [20, 0, 0], normal: [1, 0, 0] } });
await t.fit();
await t.command('extrude');
await t.clickWorld(30, 20, 10);
await settle(800);
got = await values();
const faces = await page.evaluate(() => [...(window.schmishape.dialogValues.faces ?? window.schmishape.dialogValues().faces)]);
check('a click takes the one face and its half only', faces.length === 1 && /\{/.test(faces[0]) && !got.mergeAll && got.scope.length === 1, JSON.stringify([faces, got]));
await t.accept();
await page.waitForFunction(() => !window.schmishape.busy() && !document.querySelector('[data-testid=status-joining]'), { timeout: 60_000 });
s = await volumes();
check('and only that half grows', s.length === 2 && s.includes(8000) && s.includes(24000), s.join());
await t.done();
