// Assemblies: parts keep the names and colors from their Part Studio, the parts list adds them up, the interference check
// finds parts in the same place, and STEP and STL export them where they are.
// Usage: node scripts/smoke-assembly-report.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('assembly-report');
const { check, near, page } = t;
const openTab = async (name) => {
  const b = await page.$$eval('.tabbar .tab', (l, n) => { const r = l.find((x) => x.querySelector('.tab-name')?.textContent === n).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, name);
  await t.clickAt(...b);
  await t.settle(600);
};

await t.mutate('feature_add', { feature: box(20, 20, 10), name: 'A' });
await t.mutate('feature_add', { feature: box(10, 10, 30, [60, 0, 0]), name: 'B' });
await t.mutate('app_set', { app: { parts: { f1: { name: 'Base plate', color: '#3f6fb0', material: 'Steel' }, f2: { name: 'Peg' } } } });
await t.settle(400);

const place = (instances) => page.evaluate((list) => {
  const inst = ([id, body, p, number]) => ({ id, tab: 't1', body, number, name: null, pose: { p, q: [0, 0, 0, 1] }, fixed: true, hidden: false });
  localStorage.setItem('schmishape.assembly.t2', JSON.stringify({ format: 'schmishape-assembly', version: 1, next: 9, instances: list.map(inst), mates: [] }));
}, instances);
await place([['i1', 'f1', [0, 0, 0], 1], ['i2', 'f2', [-55, 5, 5], 1], ['i3', 'f2', [-20, 0, 0], 2]]);
await openTab('Assembly 1');
await page.waitForFunction(() => window.schmishape.assembly.asm().instances.length === 3);
await t.settle(600);
await t.fit();

console.log('Names and colors');
const rows = await page.$$eval('.asm-row .feature-name', (n) => n.map((x) => x.textContent));
check('parts are called what their Part Studio calls them', rows.some((r) => r.startsWith('Base plate')) && rows.filter((r) => r.startsWith('Peg')).length === 2, rows.join(' | '));
check('and keep their color', (await page.evaluate(() => window.schmishape.mesh().parts.map((p) => p.color ?? null).join())) === '#3f6fb0,,');
await t.shot('colors');

console.log('Parts list');
await t.command('asm.parts');
await page.waitForSelector('[data-testid=parts-list]');
const table = await page.$$eval('[data-testid=parts-list] tbody tr', (l) => l.map((r) => [...r.cells].map((c) => c.textContent)));
check('each part once, with how many', JSON.stringify(table.map((r) => r.slice(0, 2))) === JSON.stringify([['Base plate', '1'], ['Peg', '2']]), JSON.stringify(table));
check('steel weighs what it should', table[0][2] === 'Steel' && table[0][3] === '31.4 g', JSON.stringify(table[0]));
check('a part with no material has no mass', table[1][3] === '–');
await t.shot('parts-list');
await page.evaluate(() => {
  window.saved = [];
  window.showSaveFilePicker = async (o) => ({ name: o.suggestedName, createWritable: async () => ({ write: async (b) => window.saved.push({ name: o.suggestedName, size: b.size, text: await b.text() }), close: async () => {} }) });
});
const saved = () => page.evaluate(() => window.saved[window.saved.length - 1]);
await page.$eval('[data-testid=parts-csv]', (e) => e.click());
await t.settle(300);
check('it saves as a spreadsheet', /"2","Peg","Part Studio 1","2"/.test((await saved()).text), (await saved()).text);
check('with the mass of it all, and what that leaves out', /"Total","","3","Mass without Peg","","","31.4"/.test((await saved()).text) && /leaves out Peg, which has no material/.test(await page.$eval('[data-testid=parts-without]', (e) => e.textContent)), (await saved()).text);

console.log('Interference');
await t.command('asm.interference');
await page.waitForSelector('[data-testid=clashes], [data-testid=no-clashes]');
let clash = await page.$$eval('[data-testid=clashes] tbody tr', (l) => l.map((r) => [...r.cells].map((c) => c.textContent)));
check('the peg standing in the plate shares 500 mm³ with it', clash.length === 1 && clash[0][1] === '500 mm³', JSON.stringify(clash));
await page.$eval('.report-pair', (e) => e.click());
check('clicking a pair selects both', (await page.evaluate(() => window.schmishape.assembly.selectedInstances().join())) === 'i1,i2');
await t.shot('interference');
// A pair the kernel can't tell about has to read as that, with nothing else found too.
await page.evaluate(() => { window.schmishape.engine.assembly = async () => ({ ok: true, found: [], unknown: [{ a: 0, b: 2, why: 'near-degenerate input' }] }); });
await page.$eval('[data-testid=check-again]', (e) => e.click());
await t.settle(300);
const unsure = await page.$eval('[data-testid=report-panel]', (e) => e.innerText);
check('a pair that couldn’t be checked says so', /\S+ <1> and \S+ <\d> couldn’t be checked, and may run into each other\. Some of their faces lie too nearly in line/.test(unsure) && !/degenerate/.test(unsure) && /Not checked/.test(unsure) && !/No parts run/.test(unsure), unsure.replace(/\n/g, ' | '));
await t.shot('interference-unsure');
await page.evaluate(() => { delete window.schmishape.engine.assembly; });

console.log('Export');
await page.evaluate(() => window.schmishape.assembly.setHidden?.(['i3'], true));
await t.settle(200);
const run = async (id) => { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control'); await t.wait(150); await page.keyboard.type(id); await t.wait(150); await page.keyboard.press('Enter'); await t.settle(700); };
await run('Export STEP');
const step = await saved();
check('STEP has each part once, by name, and a use of each', step.name === 'Assembly 1.step' && step.text.includes("'Base plate'") && (step.text.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE/g) ?? []).length >= 2 && (step.text.match(/MANIFOLD_SOLID_BREP/g) ?? []).length === 2, `${step.name} ${(step.text.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE/g) ?? []).length} ${(step.text.match(/MANIFOLD_SOLID_BREP/g) ?? []).length}`);
const rgb = (step.text.match(/COLOUR_RGB\('[^']*',([^)]*)\)/)?.[1] ?? '').split(',').map((v) => Math.round(Number(v) * 255));
check('and the color of the one that has one', rgb.join() === [0x3f, 0x6f, 0xb0].join() && (step.text.match(/COLOUR_RGB/g) ?? []).length === 1, rgb.join());
await run('Export STL');
const stl = await saved();
check('STL has it all as one mesh', stl.name === 'Assembly 1.stl' && stl.size > 84 + 50 * 24, `${stl.name} ${stl.size}`);

console.log('Mate offsets and limits');
{
  await openTab('Part Studio 1');
  await page.evaluate(() => {
    const at = (p, fixed) => ({ tab: 't1', name: null, pose: { p, q: [0, 0, 0, 1] }, fixed, hidden: false });
    const on = (ref, o) => ({ kind: 'face', ref, how: 'centroid', frame: { o, x: [1, 0, 0], z: [0, 0, 1] } });
    localStorage.setItem('schmishape.assembly.t2', JSON.stringify({
      format: 'schmishape-assembly', version: 1, next: 9,
      instances: [{ id: 'i1', body: 'f1', number: 1, ...at([0, 0, 0], true) }, { id: 'i2', body: 'f2', number: 1, ...at([-55, 5, 30], false) }],
      mates: [{ id: 'm1', name: 'Slider 1', type: 'slider', a: 'i2', b: 'i1', ca: on('f2:end', [65, 5, 30]), cb: on('f1:end', [10, 10, 10]), flip: false, quarter: 0, suppressed: false }],
    }));
  });
  await openTab('Assembly 1');
  await t.settle(700);
  await t.fit();
  const height = () => page.evaluate(() => window.schmishape.assembly.instanceById('i2').pose.p[2]);
  await page.evaluate(() => window.schmishape.assembly.editMate('m1'));
  await t.settle(400);
  const set = async (id, text) => { await page.$eval(`[data-testid=${id}]`, (e) => { e.focus(); e.select(); }); await page.keyboard.type(text); await page.keyboard.press('Tab'); await t.settle(300); };
  await set('mate-travel-max', '12');
  check('a travel limit brings the slider down to it', near(await height(), -8, 1e-4), `${await height()}`);
  await set('mate-offset-x', '3');
  const p = await page.evaluate(() => window.schmishape.assembly.instanceById('i2').pose.p);
  check('an offset moves it across', near(p[0], -52, 1e-4), JSON.stringify(p));
  await t.shot('mate-limits');
  await page.$eval('[data-testid=mate-ok]', (e) => e.click());
  await t.settle(300);
  const m = await page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.assembly.asm().mates[0])));
  check('both are kept with the mate', m.offset?.x === 3 && JSON.stringify(m.limits) === JSON.stringify({ travel: [null, 12] }), JSON.stringify(m));
}

console.log('What was found is remembered, but only for the same parts in the same places');
{
  const asked = await page.evaluate(async () => {
    const { engine } = window.schmishape;
    const doc = async (size) => {
      await window.schmishape.mutate('document_new', {});
      await window.schmishape.mutate('feature_add', { feature: { type: 'solid', shape: 'box', dx: size, dy: size, dz: size, at: { origin: [0, 0, 0] }, mode: 'new_body' } });
      return (await engine.call('document_show')).text;
    };
    const ten = await doc(10), six = await doc(6);
    const at = (x) => ({ origin: [x, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });
    const shares = async (docs, x, first = 0) => (await engine.assembly({ do: 'interference', name: 'x', docs, parts: [{ doc: 0, body: 'f1' }, { doc: 1, body: 'f1' }], uses: [{ part: first, name: 'a', at: at(0) }, { part: 1 - first, name: 'b', at: at(x) }] })).found.map((f) => Math.round(f.volume * 1000) / 1000).join() || 'none';
    return [await shares([ten, ten], 4), await shares([ten, ten], 4), await shares([ten, ten], 7), await shares([ten, ten], 12), await shares([ten, six], 7), await shares([six, ten], 4), await shares([ten, six], 4), await shares([ten, six], 7, 1), await shares([ten, ten], 4)];
  });
  check('moved, changed or swapped, it’s worked out anew', asked.join(' ') === '600 600 300 none 108 72 216 none 600', asked.join(' '));
}

await t.done();
