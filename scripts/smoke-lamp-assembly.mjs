// The assembly of a desk lamp that was built by hand, and what got in the way there: looking into its joints, outdated
// answers of the interference check, dragging in an oblique view, screws through a fork, and joints that shifted.
// Usage: node scripts/smoke-lamp-assembly.mjs [url] [screenshot dir] [only=part of a heading]
import { readFileSync } from 'node:fs';
import { open } from './harness.mjs';

const t = await open('lamp-assembly');
const { page, check, settle, shot, wait, near } = t;
const only = process.argv.find((a) => a.startsWith('only='))?.slice(5);
const say = (v) => JSON.stringify(v, (_, x) => (typeof x === 'number' ? Number(x.toFixed(4)) : x));
const LAMP = readFileSync(new URL('./desk-lamp.schmishape', import.meta.url), 'utf8');

const lamp = async () => {
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.evaluate((x) => void window.schmishape.openDocumentFile(x, 'desk-lamp.schmishape'), LAMP)]);
  await page.waitForFunction(() => window.schmishape?.engine && !document.querySelector('.spinner'), { timeout: 60000 });
  await settle(500);
  await page.evaluate(() => window.schmishape.tabs.activateTab('t2'));
  await page.waitForFunction(() => window.schmishape.assembly.asm().instances.length === 12 && window.schmishape.mesh()?.indices.length, { timeout: 60000 });
  await settle(500);
};
const does = async (tool, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), tool, args);
  if (r.isError) check(`${tool} works`, false, r.content.map((c) => c.text ?? '').join('\n').slice(0, 300));
};
/** Where a place on a part is on the screen. */
const onScreen = (id, local) => page.evaluate((id, [a, b, c]) => {
  const s = window.schmishape, { p, q: [x, y, z, w] } = s.assembly.instanceById(id).pose, tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  const o = s.view.renderer.camera.project([a + w * tx + y * tz - z * ty + p[0], b + w * ty + z * tx - x * tz + p[1], c + w * tz + x * ty - y * tx + p[2]]), r = document.querySelector('[data-testid=viewport]').getBoundingClientRect();
  return [o[0] + r.left, o[1] + r.top];
}, id, local);
const joints = () => page.evaluate(() => Object.fromEntries([...window.schmishape.assembly.jointValues()].filter(([, v]) => v.turn !== undefined).map(([k, v]) => [k, v.turn])));
const pose = async (m4, m5, m7) => { await page.evaluate((v) => { const a = window.schmishape.assembly; a.keepPoses(a.posesNow(), a.jointPoses(new Map(Object.entries(v).map(([k, turn]) => [k, { turn }]))).poses); }, { m4, m5, m7 }); await settle(200); };
/** A drag as a hand does it, with the button still down at the end. */
const drag = async (from, to, steps = 14) => {
  await page.mouse.move(from[0] - 9, from[1] + 6);
  await page.mouse.move(...from, { steps: 3 });
  await wait(30);
  await page.mouse.down();
  for (let k = 1; k <= steps; k++) { await page.mouse.move(from[0] + ((to[0] - from[0]) * k) / steps + Math.sin(k) * 2 * (1 - k / steps), from[1] + ((to[1] - from[1]) * k) / steps); await wait(25); }
  await wait(250);
};
const keys = async (...k) => { for (const x of k.slice(0, -1)) await page.keyboard.down(x); await page.keyboard.press(k.at(-1)); for (const x of k.slice(0, -1).reverse()) await page.keyboard.up(x); };
const look = async (way, target = [80, 0, 60], halfH = 170) => { await page.evaluate((w, target, halfH) => { const c = window.schmishape.view.renderer.camera; c.animateTo({ target, rot: c.viewRot(w), halfH }, 0); }, way, target, halfH); await settle(200); };
const text = (id) => page.evaluate((i) => document.querySelector(`[data-testid="${i}"]`)?.textContent ?? null, id);
const press = async (s) => { await page.$eval(s, (e) => e.click()); await settle(200); };
/** The colour of the picture at a place on the screen, or how many dots in a box round it are the amber of what's lit. */
const colours = async (x, y, half = 0) => {
  const png = await page.screenshot({ encoding: 'base64' });
  return page.evaluate(async (src, x, y, h) => {
    const i = new Image(); i.src = `data:image/png;base64,${src}`; await i.decode();
    const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d'); c.drawImage(i, 0, 0);
    const n = 2 * h + 1, d = c.getImageData(Math.round(x) - h, Math.round(y) - h, n, n).data;
    let amber = 0;
    for (let k = 0; k < d.length; k += 4) if (d[k] > 200 && d[k + 1] > 100 && d[k + 1] < 160 && d[k + 2] < 60) amber++;
    return h ? amber : [...d.slice(0, 3)];
  }, png, x, y, half);
};
const interference = async () => { if (!(await page.$('[data-testid=travel-check]'))) { await t.command('asm.interference'); await page.waitForSelector('[data-testid=travel-check]'); } await page.waitForFunction(() => !document.querySelector('[data-testid=clashes-busy], .report-busy') && /./.test(document.querySelector('[data-testid=no-clashes], [data-testid=clashes]')?.textContent ?? ''), { timeout: 100000 }); await settle(100); };
const part = async (name, run) => { if (only && !name.toLowerCase().includes(only.toLowerCase())) return; console.log(`\n${name}`); await lamp(); await run(); };

await part('Section view', async () => {
  await look('iso');
  await page.mouse.move(700, 300);
  await keys('Shift', 'KeyX');
  await settle(300);
  check('Shift+X cuts an assembly too, with the same bar', !!(await page.$('[data-testid=section-bar]')));
  await page.evaluate(() => [...document.querySelectorAll('.section-bar .segment button')].find((b) => b.textContent === 'Front').click());
  await look('front');
  const [x, y] = await onScreen('i1', [0, 0, -16]), [r, g, b] = await colours(x, y);
  check('the cut through the clamp is filled in its colour', r > g + 8 && b > g + 8, say([r, g, b]));
  await shot('section');
  const from = await onScreen('i2', [0, 0, 70]), was = await joints();
  await drag(from, [from[0] - 20, from[1] + 50]);
  await page.mouse.up();
  await settle(200);
  const now = await joints();
  check('a part can still be dragged by what’s left of it', Math.abs(now.m4 - was.m4) + Math.abs(now.m5 - was.m5) > 2 && !!(await page.$('[data-testid=section-bar]')), say([was, now]));
  await page.mouse.click(...(await onScreen('i1', [0, 0, -16])));
  await settle(150);
  check('and picked', say(await page.evaluate(() => window.schmishape.assembly.selectedInstances())) === '["i1"]');
  await page.evaluate(() => window.schmishape.tabs.activateTab('t3'));
  await settle(600);
  check('another tab isn’t cut by it', !(await page.$('[data-testid=section-bar]')));
  await page.evaluate(() => window.schmishape.tabs.activateTab('t2'));
  await settle(600);
  check('and back here it’s cut as before', !!(await page.$('[data-testid=section-bar]')) && (await page.evaluate(() => !!window.schmishape.view.renderer.section)));
});

await part('Dragging', async () => {
  for (const way of ['front', 'iso']) {
    await pose(-10, -90, 0);
    await look(way);
    // The place is on the arm's near side, and where it's dragged to is somewhere it can go: where it is with the arm turned.
    const spot = way === 'front' ? [0, -4, 120] : [4, 4, 110];
    await pose(12, -60, 0);
    const to = await onScreen('i3', spot);
    await pose(-10, -90, 0);
    const from = await onScreen('i3', spot);
    await drag(from, to);
    const at = await onScreen('i3', spot), off = Math.hypot(at[0] - to[0], at[1] - to[1]);
    await page.mouse.up();
    await settle(200);
    check(`the arm’s end follows the pointer, seen from ${way}`, off < 6 && Math.hypot(to[0] - from[0], to[1] - from[1]) > 40, `${off.toFixed(1)} px off after ${Math.hypot(to[0] - from[0], to[1] - from[1]).toFixed(0)}`);
  }
});

await part('Screws and nuts', async () => {
  for (const instance of ['i8', 'i18']) await does('instance_delete', { instance });
  await look('back', [0, 12, 0], 40);
  await t.command('asm.standard');
  await page.waitForFunction(() => window.schmishape.placing.placing(), { timeout: 15000 });
  const over = async (p, dx = 5, dy = -4) => {
    const [x, y] = await t.toScreen(...p);
    await page.mouse.move(x + dx + 45, y + dy + 40);
    await page.mouse.move(x + dx, y + dy, { steps: 4 });
    await settle(500);
    return { place: (await text('standard-place')) ?? '', length: await page.$eval('[data-testid=standard-length]', (e) => e.value).catch(() => null), now: await page.evaluate(() => window.schmishape.placing.placingNow()), name: await page.evaluate(() => window.schmishape.placing.placing()?.what.name) };
  };
  const rim = [0, 12, 0];
  let s = await over(rim);
  check('a screw over the fork counts both ears and the arm between them', /through 24 mm, and a nut/.test(s.place) && s.length === '30', say(s));
  await shot('fork');
  const kind = async (k) => { await page.select('[data-testid=standard-kind]', k); await settle(500); };
  await kind('iso4032');
  await kind('iso4762');
  check('its length stays when a nut was looked at in between', (await page.$eval('[data-testid=standard-length]', (e) => e.value)) === '30');
  s = await over(rim);
  const n = await page.evaluate(() => window.schmishape.assembly.asm().instances.length);
  await page.mouse.down(); await page.mouse.up();
  await page.waitForFunction((n) => window.schmishape.assembly.asm().instances.length > n, { timeout: 15000 }, n).catch(() => {});
  await settle(300);
  await kind('iso4032');
  await look('front', [0, -12, 0], 40);
  const tip = await over([0, -18, 0], 2, -2);
  check('a nut on the screw’s tip runs up to the fork', !!tip.now && Math.abs(tip.now.pose.p[1] + 12) < 1e-6 && near(tip.now.pose.p[0], 0) && near(tip.now.pose.p[2], 0), say(tip));
  await shot('nut');
  await page.keyboard.press('Tab');
  await settle(200);
  const words = await page.evaluate(() => document.body.innerText);
  if (await page.evaluate(() => window.schmishape.placing.placingNow()?.holds > 1)) check('Tab says which of its connectors it’s held by', /Held by the .*\(\d+ of \d+\)/.test(words), words.match(/Held by[^\n]*/)?.[0]);
});

await part('Checking interference', async () => {
  const seen = await page.evaluate(async () => {
    // The kernel says so while it builds the parts for itself, which the tests' own is mostly too quick for.
    document.querySelector('[data-command="asm.interference"]').click();
    for (let k = 0; k < 400; k++) {
      window.schmishape.engine.onProgress?.({ stage: 'rebuild', done: 1, total: 2 });
      const e = document.querySelector('.status-busy');
      if (e?.textContent) return e.textContent;
      await new Promise((r) => setTimeout(r, 25));
    }
    return '';
  });
  check('while it checks, it says that and not that it’s rebuilding', /Checking whether parts run into each other/.test(seen) && !/ebuild/.test(seen), seen);
  await interference();
  check('the lamp as it stands is clear', !!(await text('no-clashes')));
  check('what’s said below is plain', !/Nothing on show moves/.test(await page.evaluate(() => document.body.innerText)));
  await page.$eval('[data-testid=travel-places]', (e) => { e.focus(); e.select(); });
  await page.keyboard.type('4');
  await page.keyboard.press('Enter');
  await press('[data-testid=travel-check]');
  await page.waitForFunction(() => document.querySelector('[data-testid=travel-found]') && !document.querySelector('.travel-run'), { timeout: 110000 });
  check('a new answer isn’t outdated', !(await text('travel-stale')) && !(await text('clashes-stale')));
  const [x, y] = await onScreen('i3', [0, 4, 90]);
  await drag([x, y], [x - 30, y + 60]);
  await page.mouse.up();
  await settle(300);
  check('after the lamp is dragged, the travel’s answer says it’s an old one', /Check the travel again/.test(await text('travel-stale')), await text('travel-found'));
  check('and no longer that no parts run into each other', !/No parts run into/.test(await text('travel-found')));
  await shot('outdated');
});

await part('A pair the kernel can’t tell', async () => {
  // The neck folded back over the arm: both are 8 mm thick, with their sides in the same planes and rounded edges.
  await pose(14.2, -2.3, 36);
  const alone = await page.evaluate(async () => {
    const e = window.schmishape.engine, was = e.assembly.bind(e), asked = [];
    e.assembly = async (x) => { const r = await was(x); if (x.do === 'interference') asked.push([x.uses.length, r.unknown?.length ?? 0, r.found?.length ?? 0]); return r; };
    const r = JSON.parse((await window.schmishape.runTool('assembly_check', {})).content[0].text);
    e.assembly = was;
    return { r, asked };
  });
  const pair = (alone.r.in_the_same_place ?? []).find((x) => /Arm <1>/.test(x.a + x.b) && /Head/.test(x.a + x.b));
  check('is told after all, asked with one a hair to the side', !alone.r.could_not_be_checked?.length && near(pair?.mm3 ?? 0, 1099, 0.01), say([pair, alone.r.could_not_be_checked, alone.asked]));
});

await part('Sizes from variables', async () => {
  if (await page.$('[aria-label="Show shared variables"]')) await press('[aria-label="Show shared variables"]');
  const was = await joints(), field = '[aria-label="Value of the shared arm_length"]';
  for (const v of ['170', '95', '140']) {
    await page.click(field);
    await keys('Control', 'KeyA');
    await page.keyboard.type(v);
    await page.keyboard.press('Enter');
    await settle(900);
    const now = await joints();
    check(`the joints stand as they did with arms ${v} mm long`, Object.keys(was).every((k) => Math.abs(now[k] - was[k]) < 1e-6), say([was, now]));
    if (v === '170') {
      // On a busy computer the longer arm can take more than that wait to be built.
      await page.waitForFunction(() => { const p = window.schmishape.assembly.instanceById('i3').pose.p; return Math.abs(Math.hypot(p[0], p[2]) - 170) < 1e-6; }, { timeout: 60000 }).catch(() => {});
      const top = await page.evaluate(() => window.schmishape.assembly.instanceById('i3').pose.p);
      check('and the second arm sits on the longer one’s end', near(Math.hypot(top[0], top[2]), 170, 1e-6), say(top));
    }
  }
});

await part('Names and marks', async () => {
  const row = await page.evaluate(() => { const r = document.querySelector('.asm-row[data-instance=i1]'), p = r.querySelector('.asm-part'), s = r.querySelector('.asm-studio'); return { part: p?.textContent, whole: p && p.scrollWidth <= p.clientWidth + 1, studio: s?.textContent, cut: s && s.scrollWidth > s.clientWidth, tip: r.querySelector('.feature-name').dataset.tip }; });
  check('with no other part of its name, a part goes without its studio’s, and isn’t cut', row.part === 'Clamp' && row.whole && !row.studio && row.tip === 'Clamp <1>', say(row));
  await look('front');
  const [x, y] = await onScreen('i6', [54, -4, 40]);
  await page.$eval('[data-mate=m9]', (e) => e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await page.waitForSelector('[data-testid=mate-ok]');
  await settle(200);
  await page.click('[data-mate-type=revolute]');
  await settle(200);
  await look('iso', [0, 0, 0], 60);
  await page.$eval('[data-testid=mate-offset-z]', (e) => e.focus());
  await settle(200);
  const at = await onScreen('i1', [0, 12, 0]);
  const lit = await colours(...at, 60);
  await shot('offset');
  await page.click('[data-testid=mate-ok]');
  await page.mouse.move(700, 120);
  await settle(300);
  const after = await page.evaluate(() => window.schmishape.assembly.asm().mates.find((m) => m.id === 'm9').name);
  check('a mate that never got a name of its own is named after its new type', after === 'Revolute 3', after);
  check('the way of its offset is drawn while its box has the keyboard', lit > 60, String(lit));
  await page.keyboard.press('Escape');
  await settle(300);
  check('and no marks are left once the dialog is closed', (await colours(...at, 60)) < 12, String(await colours(...at, 60)));
  await page.evaluate(() => window.schmishape.assembly.renameMate('m11', 'Elbow screw'));
  await page.$eval('[data-mate=m11]', (e) => e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await page.waitForSelector('[data-testid=mate-ok]');
  await page.click('[data-mate-type=revolute]');
  await page.click('[data-testid=mate-ok]');
  await settle(300);
  check('and one that was typed stays', (await page.evaluate(() => window.schmishape.assembly.asm().mates.find((m) => m.id === 'm11').name)) === 'Elbow screw');
});

await t.done();
