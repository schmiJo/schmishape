// Masses and densities given to parts in place of a material: in the mass panel, kept with the document, and gone by in the
// parts list, checks, the robot export and a drawing. Usage: node scripts/smoke-masses.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';

const t = await open('masses');
const { page, check, near, settle, shot } = t;
const run = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  const texts = r.content.map((c) => c.text ?? '');
  let json = null;
  try { json = JSON.parse(texts[0]); } catch { /* Words, not data. */ }
  return { ok: !r.isError, text: texts.join('\n'), json };
};
const does = async (name, args) => { const r = await run(name, args); if (!r.ok) check(`${name} works`, false, r.text); return r; };
const looks = () => page.evaluate(() => JSON.parse(JSON.stringify(window.schmishape.doc.app?.parts ?? null)));
const fact = (k) => page.$eval(`[data-fact=${k}]`, (e) => e.textContent).catch(() => null);
const there = (id) => page.$(`[data-testid=${id}]`).then((e) => !!e);
const typeIn = async (id, text) => { await page.$eval(`[data-testid=${id}]`, (e) => { e.focus(); e.select(); }); if (text) await page.keyboard.type(text); else await page.keyboard.press('Delete'); await page.keyboard.press('Enter'); await settle(300); };

console.log('In the mass panel');
// Working out volumes can take seconds, so the panel leaves them to the kernel beside the page's own.
await page.evaluate(() => {
  const e = window.schmishape.engine, was = e.call;
  window.asked = [];
  e.call = function (n, ...a) { if (n === 'bodies_list' || n === 'mass_properties') window.asked.push(n); return was.call(this, n, ...a); };
});
await does('feature_add', { name: 'Motor', feature: box(40, 30, 20) });
await does('feature_add', { name: 'Plate', feature: box(100, 50, 4, [0, 0, -4]) });
await does('part_look', { body: 'f1', name: 'Gear motor' });
await does('part_look', { body: 'f2', name: 'Plate', material: 'Steel' });
await t.fit();
await page.$eval('[data-body=f1]', (e) => { const b = e.getBoundingClientRect(); e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: b.left + 20, clientY: b.top + 5 })); });
await settle(150);
await page.evaluate(() => [...document.querySelectorAll('[data-testid=context-menu] button')].find((b) => /Material and mass/.test(b.textContent)).click());
await settle(200);
check('a part’s menu opens the panel on it', (await page.$eval('[data-testid=mass-scope]', (e) => e.textContent.trim())) === 'Gear motor' && (await fact('mass')) === 'No material');
await page.select('[data-testid=mass-material]', 'grams');
await settle(100);
check('picking a mass of its own changes nothing until it’s typed', (await there('mass-own')) && !(await looks()).f1.mass);
await typeIn('mass-own', '0.39 kg');
// How large the part is comes from the other kernel, which is only just starting.
await page.waitForFunction(() => window.schmishape.doc.app?.parts?.f1?.mass, { timeout: 60000 }).catch(() => {});
let own = (await looks()).f1;
check('0.39 kg is kept as 390 g, with how large the part was', own.mass?.grams === 390 && near(own.mass.volume, 24000) && !own.material, JSON.stringify(own));
check('the panel says it was typed', /^390 g.*typed/.test(await fact('mass')) && (await there('mass-typed')), await fact('mass'));
const tensor = await page.$$eval('.mass-tensor td', (l) => l.map((e) => Number(e.textContent.replace(/[^\d.eE+-]/g, ''))));
check('its inertia is the block’s, 390 × (30² + 20²) / 12 = 42250', near(tensor[0], 42250, 1e-3), tensor.join());
await typeIn('mass-center-x', '30');
own = (await looks()).f1;
check('one coordinate of its center is typed, and the others stay the shape’s', near(own.mass.center[0], 30) && near(own.mass.center[1], 15) && near(own.mass.center[2], 10), JSON.stringify(own));
await shot('typed');
await page.evaluate(() => window.schmishape.setSelection({ faces: [], edges: [] }));
await page.$eval('[data-body=f1]', (e) => e.blur());
await page.keyboard.press('Escape');
await settle(200);
check('all of them: 390 + 157 g, and what of it was typed', /547 g.*390 g of it typed/.test(await fact('mass')), await fact('mass'));
check('about their shared center, 35.74, 17.87, 6.556', (await fact('center')).split(',').every((x, i) => near(parseFloat(x), [35.7404, 17.8702, 6.5558][i], 1e-3)), await fact('center'));

console.log('When the part changes');
await does('feature_edit', { id: 1, feature: { type: 'solid', shape: 'box', dx: 40, dy: 30, dz: 25, at: { origin: [0, 0, 0] }, mode: 'new_body' } });
await page.waitForSelector('[data-testid=mass-outgrown]', { timeout: 60000 }).catch(() => {});
check('the typed mass stays, and it’s said', /390 g of it typed/.test(await fact('mass')) && /had 24,?000 mm³ when its mass was typed, and has 30,?000 now/.test(await page.$eval('[data-testid=mass-outgrown]', (e) => e.textContent).catch(() => '')), await page.$eval('.mass-body', (e) => e.innerText));
await shot('outgrown');
await page.evaluate(() => document.documentElement.style.setProperty('color-scheme', 'dark'));
await shot('outgrown-dark');
await page.evaluate(() => document.documentElement.style.removeProperty('color-scheme'));
await page.$eval('[data-testid=mass-fits]', (e) => e.click());
await page.waitForFunction(() => !document.querySelector('[data-testid=mass-outgrown]'), { timeout: 60000 }).catch(() => {});
await settle(200);
check('a click says it still fits', !(await there('mass-outgrown')) && near((await looks()).f1.mass.volume, 30000));
await page.evaluate(() => window.schmishape.variables.undo());
await page.waitForSelector('[data-testid=mass-outgrown]', { timeout: 60000 }).catch(() => {});
check('which undo takes back', (await there('mass-outgrown')) && near((await looks()).f1.mass.volume, 24000));
const asks = await page.evaluate(() => window.asked);
// The corner of the view lists the parts right after the volume, when they're measured already and it takes no time.
check('and the page’s own kernel was never asked for a volume for the panel', asks.every((n, i) => n !== 'bodies_list' || asks[i - 1] === 'mass_properties'), asks.join());

console.log('By Claude');
let r = await run('part_look', { body: 'f1', grams: 400, density: 2 });
check('one of the two', !r.ok, r.text);
r = await run('part_look', { body: 'f1', material: 'Steel', grams: 400 });
check('and not a material as well', !r.ok, r.text);
r = await run('part_look', { body: 'f2', center: [1, 2, 3] });
check('a center alone says nothing', !r.ok && /grams or density/.test(r.text), r.text);
r = await run('part_look', { body: 'f1', density: 1.5, center: null });
check('a density takes the mass’s place', r.ok && JSON.stringify((await looks()).f1) === JSON.stringify({ name: 'Gear motor', mass: { density: 1.5 } }), JSON.stringify(await looks()));
r = await run('part_look', { body: 'f1', material: 'PLA' });
check('and a material that one’s', JSON.stringify((await looks()).f1) === JSON.stringify({ name: 'Gear motor', material: 'PLA' }), JSON.stringify(await looks()));
r = await run('part_look', { body: 'f1', grams: null });
check('with nothing of its own left, the document is written as before', JSON.stringify((await looks()).f1) === JSON.stringify({ name: 'Gear motor', material: 'PLA' }));
r = await run('part_look', { body: 'f1', grams: 390, center: [30, 15, 10] });
check('a mass and where its center is', r.ok && r.json.grams === 390 && near((await looks()).f1.mass.volume, 30000) && !(await looks()).f1.material, r.text);
r = await run('check_set', { kind: 'mass', name: 'Light', body: 'f1', most: 391, least: 389 });
check('a check on the mass goes by it', r.json?.state === 'holds', r.text);

console.log('In an assembly');
await does('tab_open', { tab: 't2' });
for (const part of ['f2', 'f1', 'f1']) await does('instance_add', { tab: 't1', part });
await does('instance_edit', { instance: 'i3', position: [50, 0, 0] });
await settle(600);
r = await run('assembly_check');
check('the parts list has it twice, and the total', near(r.json?.total_grams, 937) && r.json.parts.find((p) => p.name === 'Gear motor')?.mass_was_typed === true && !r.json.without_a_mass, r.text.slice(0, 700));
await t.command('asm.parts');
await page.waitForSelector('[data-testid=parts-list] tbody tr');
await settle(300);
const rows = await page.$$eval('[data-testid=parts-list] tbody tr', (l) => l.map((x) => [...x.cells].map((c) => c.textContent)));
check('and says it was typed', rows.some((x) => x[0] === 'Gear motor' && x[2] === 'mass typed' && x[3] === '780 g'), JSON.stringify(rows));
await shot('parts-list');
r = await run('check_set', { kind: 'mass', most: 940, least: 930 });
check('a check on all of it', r.json?.state === 'holds' && /937/.test(r.json.now), r.text);
const mech = await page.evaluate(() => { const R = window.schmishape.robot, f = R.urdfFiles(R.mechanism(), { name: 'x', paths: 'relative', effort: 1, speed: 1 }); return { urdf: new TextDecoder().decode(f.files[0].data), notes: f.notes }; });
const total = [...mech.urdf.matchAll(/<mass value="([^"]+)"/g)].reduce((s, m) => s + Number(m[1]), 0);
check('the robot weighs the same', near(total, 0.937, 1e-6) && !mech.notes.some((n) => /no material/.test(n)), `${total} ${mech.notes}`);

console.log('On a drawing, and after another opening');
await does('tab_new', { kind: 'drawing', of: 't2' });
await settle(600);
r = await run('drawing_edit', { parts_list: true });
await settle(800);
r = await run('drawing_show');
check('its parts list has 390 g each', near(r.json?.parts_list_says?.find((x) => x.name === 'Gear motor')?.grams_each, 390), r.text.slice(0, 900));
await shot('drawing');
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.schmishape?.engine);
await settle(900);
await does('tab_open', { tab: 't1' });
await settle(500);
check('it’s kept', near((await looks()).f1.mass.grams, 390) && near((await looks()).f1.mass.center[0], 30), JSON.stringify(await looks()));
await t.done();
