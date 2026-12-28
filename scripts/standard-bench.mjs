// What the tests of placing standard parts share: a plate with holes, an axle and a ball, an assembly with the plate in it,
// and a hand that points and clicks a little off, and slips.
import { box, open } from './harness.mjs';

export async function bench(name) {
  const t = await open(name);
  const { page, check, settle, shot, wait } = t;
  const does = async (tool, args = {}) => {
    const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), tool, args);
    if (r.isError) check(`${tool} works`, false, r.content.map((c) => c.text ?? '').join('\n').slice(0, 300));
  };
  const solid = (shape, over, mode = 'new_body', bodies) => ({ type: 'solid', shape, ...over, mode, ...(bodies ? { bodies } : {}) });
  const cylinder = (radius, height, origin, mode, bodies) => solid('cylinder', { radius, height, at: { origin } }, mode, bodies);
  const state = () => page.evaluate(() => {
    const s = window.schmishape, d = s.assembly.asm(), now = s.placing.placingNow(), p = s.placing.placing();
    const value = (id) => document.querySelector(`[data-testid=${id}]`)?.value ?? null;
    return {
      instances: d.instances.map((i) => ({ id: i.id, tab: i.tab, body: i.body, name: s.assembly.instanceName(i), typed: i.typed, ...i.pose })), mates: d.mates, failed: [...s.assembly.mateFailures()], copies: s.assembly.copies().map((c) => c.pose.p),
      now, on: !!p, name: p?.what.name, ghost: s.view.renderer.carrying, kind: value('standard-kind'), size: value('standard-size'), length: value('standard-length'),
      fit: document.querySelector('[data-testid=standard-fit]')?.checked, over: document.querySelector('[data-testid=standard-place]')?.textContent ?? '', tabs: s.tabs.tabs().map((x) => x.name),
    };
  });
  const spin = (q, v) => { const [x, y, z, w] = q, c = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], u = [x, y, z], k = c(u, v).map((n, i) => n + w * v[i]), m = c(u, k); return v.map((n, i) => n + 2 * m[i]); };
  const same = (a, b, by = 1e-9) => a.every((v, k) => Math.abs(v - b[k]) <= by);
  const up = (i, by = 1) => same(spin(i.q, [0, 0, 1]), [0, 0, by]);
  const say = (v) => JSON.stringify(v, (_, x) => (typeof x === 'number' ? Number(x.toFixed(6)) : x));
  const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r)))));
  const to = async (x, y) => { await page.mouse.move(x, y, { steps: 4 }); await frame(); };
  /** Once what follows the pointer is what the dialog says. */
  const made = async () => { await page.waitForFunction(() => { const s = window.schmishape, v = (id) => document.querySelector(`[data-testid=${id}]`)?.value, p = s.placing.placing(); return p && !p.what.own?.making() && (!p.what.own || p.what.name.includes(v('standard-size'))); }, { timeout: 15000 }).catch(() => {}); await frame(); };
  /** From a little way off, as the next one only shows once the pointer has left where one was put down. */
  const over = async (p, dx = 5, dy = -4) => { const [x, y] = await t.toScreen(...p); await page.mouse.move(x + dx + 30, y + dy + 25); await to(x + dx, y + dy); await made(); return state(); };
  /** As a hand does it: near what's meant, at once, and slipping while the button's down. */
  const rough = async (p, dx = 5, dy = -4, slip = 4) => {
    const [x, y] = await t.toScreen(...p), n = (await state()).instances.length;
    await page.mouse.move(x + dx + 30, y + dy + 25);
    await to(x + dx, y + dy);
    await page.mouse.down();
    await page.mouse.move(x + dx + slip, y + dy + 1, { steps: 2 });
    await page.mouse.up();
    await page.waitForFunction((k) => window.schmishape.assembly.asm().instances.length > k, { timeout: 15000 }, n).catch(() => {});
    await settle(150);
    return state();
  };
  const undo = async () => { const was = await page.evaluate(() => JSON.stringify(window.schmishape.assembly.asm())); await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); await page.waitForFunction((w) => JSON.stringify(window.schmishape.assembly.asm()) !== w, { timeout: 15000 }, was).catch(() => {}); await settle(60); return state(); };
  const set = async (id, v) => { await page.select(`[data-testid=${id}]`, String(v)); await made(); };
  const tick = async (id) => { await page.$eval(`[data-testid=${id}]`, (e) => e.click()); await made(); };
  /** Whether Fasten where it snaps is ticked, and ticking or unticking it, whichever it was left at. */
  const fastens = () => page.$eval('[data-testid=placing-fasten]', (e) => e.checked);
  const fasten = async (on) => { if ((await fastens()) !== on) await tick('placing-fasten'); };
  const begin = async (kind) => {
    if (await page.$('[data-testid=standard-dialog]')) { await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('[data-testid=standard-dialog]'), { timeout: 15000 }); }
    await t.command('asm.standard');
    await page.waitForSelector('[data-testid=standard-dialog]', { timeout: 8000 });
    await page.waitForFunction(() => window.schmishape.placing.placing(), { timeout: 15000 });
    if (kind) await set('standard-kind', kind);
  };
  const look = async (way, target, halfH) => { await page.evaluate((w, target, halfH) => { const c = window.schmishape.view.renderer.camera; c.animateTo({ target, rot: c.viewRot(w), halfH }, 0); }, way, target, halfH); await frame(); await settle(60); };

  const hole = (points, over) => ({ type: 'hole', plane: 'f1:end', points, end: 'through_all', bodies: ['f1'], ...over });
  await does('feature_add', { name: 'Slab', feature: box(120, 80, 12) });
  await does('feature_add', { name: 'Clear', feature: hole([[20, 20], [100, 20], [20, 60], [100, 60]], { size: 'M6' }) });
  await does('feature_add', { name: 'Small', feature: hole([[60, 15]], { size: 'M4' }) });
  await does('feature_add', { name: 'Sunk', feature: hole([[40, 60]], { size: 'M5', style: 'countersink' }) });
  await does('feature_add', { name: 'Bored', feature: hole([[80, 60]], { size: 'M5', style: 'counterbore' }) });
  await does('feature_add', { name: 'Seat', feature: cylinder(11, 7, [60, 40, 5], 'remove', ['f1']) });
  await does('feature_add', { name: 'Through', feature: cylinder(8, 12, [60, 40, 0], 'remove', ['f1']) });
  await does('tab_rename', { tab: 't1', name: 'Plate' });
  await does('tab_new', { kind: 'part-studio', name: 'Axle' });
  await does('feature_add', { feature: cylinder(8, 10, [0, 0, 0]) });
  await does('feature_add', { feature: cylinder(4, 30, [0, 0, 10], 'add', ['f1']) });
  await does('tab_new', { kind: 'part-studio', name: 'Ball' });
  await does('feature_add', { feature: solid('sphere', { radius: 6, at: { origin: [0, 0, 0] } }) });
  await does('tab_new', { kind: 'assembly', name: 'Asm' });
  await does('instance_add', { tab: 'Plate' });
  await settle(100);
  const s = await state();
  const plate = s.instances[0].id;
  await does('instance_edit', { instance: plate, fixed: true });
  await look('iso', [60, 40, 6], 70);
  return { t, does, solid, cylinder, state, spin, same, up, say, frame, made, over, rough, undo, set, tick, fastens, fasten, begin, look, plate };
}
