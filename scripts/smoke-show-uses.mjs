// The view going to where a variable is used: in an assembly to what it shapes on the parts, on every instance, from
// where that can be seen, and in a Part Studio. It goes back afterwards, and stays put when the person has moved it or
// the setting is off. Usage: node scripts/smoke-show-uses.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('show-uses');
const { page, check, settle, shot, wait } = t;
const does = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  const text = r.content[0]?.text ?? '';
  if (r.isError) check(`${name} works`, false, text);
  try { return JSON.parse(text); } catch { return {}; }
};
const here = () => page.evaluate(() => window.schmishape.tabs.activeTabId());
const activate = async (id) => { await page.evaluate((x) => window.schmishape.tabs.activateTab(x), id); await settle(500); };
const camera = () => page.evaluate(() => { const c = window.schmishape.view.renderer.camera, g = c.anim?.to ?? c; return { target: [...g.target], rot: [...g.rot], halfH: g.halfH, moving: !!c.anim }; });
const still = () => page.waitForFunction(() => !window.schmishape.view.renderer.camera.anim, { timeout: 20000 });
const same = (a, b) => Math.hypot(...a.target.map((x, i) => x - b.target[i])) < 1e-3 && Math.abs(a.halfH - b.halfH) < 1e-3 && a.rot.every((x, i) => Math.abs(x - b.rot[i]) < 1e-4);
/** Waits for the view to be somewhere else than it was, and to stand still. False if it stays. */
const moved = async (was, ms = 8000) => {
  const ok = await page.waitForFunction((w) => { const c = window.schmishape.view.renderer.camera; return Math.hypot(...c.target.map((x, i) => x - w.target[i])) > 1e-3 || Math.abs(c.halfH - w.halfH) > 1e-3 || c.rot.some((x, i) => Math.abs(x - w.rot[i]) > 1e-4); }, { timeout: ms }, was).then(() => true, () => false);
  await still();
  return ok;
};
/** What's lit of the parts: how much, the box round it, and how much of it shows from here. */
const lit = () => page.evaluate(() => {
  const s = window.schmishape, m = s.mesh(), on = new Set(s.lit()?.faces ?? []), min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  for (const v of m.indices) if (on.has(m.faceIds[v])) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], m.positions[3 * v + k]); max[k] = Math.max(max[k], m.positions[3 * v + k]); }
  const c = s.view.renderer.camera, p = on.size ? c.project(min.map((x, k) => (x + max[k]) / 2)) : null;
  return { faces: on.size, min, max, at: p, inView: on.size ? c.holds(min, max) : false, back: c.back() };
});
const show = async (name) => {
  await page.evaluate((n) => window.schmishape.uses.openUses('shared', n), name);
  await page.waitForSelector('[data-testid=uses-panel]');
};
const close = () => page.click('[data-testid=uses-close]');

const studio = await here();
await does('shared_variables', { set: { peg_h: 6, foot: 9, unused: 1 } });
// A plate with a peg on top and a foot under it, which can't be seen from above.
await does('feature_add', { name: 'Plate', feature: box(80, 60, 5, [0, 0, 0]) });
await does('feature_add', { name: 'Peg', feature: { ...box(4, 4, 'peg_h', [60, 40, 5]), mode: 'new_body' } });
await does('feature_add', { name: 'Foot', feature: { ...box(6, 6, 'foot', [10, 10, -9]), mode: 'new_body' } });
await page.evaluate((id) => window.schmishape.tabs.renameTab(id, 'Bracket'), studio);
await does('tab_new', { kind: 'assembly', name: 'Pair' });
const pair = await here();
await does('instance_add', { tab: 'Bracket' });
await settle(800);

console.log('in an assembly');
const start = await camera();
await show('peg_h');
check('the view goes there', await moved(start));
let l = await lit();
check('what the variable shapes is lit on the part, and nothing else', l.faces === 6 && Math.abs(l.max[2] - l.min[2] - 6) < 1e-3 && Math.abs(l.max[0] - l.min[0] - 4) < 1e-3, JSON.stringify(l));
let c = await camera();
check('all of it is in view, and closer than before', l.inView && c.halfH < start.halfH, JSON.stringify([start.halfH, c.halfH]));
check('with some of what’s round it', c.halfH > 8, String(c.halfH));
await shot('assembly-peg');
await close();
await moved(c);
check('closing the panel goes back to where it was', same(await camera(), start), JSON.stringify([start, await camera()]));
await show('foot');
await moved(start);
l = await lit();
check('something under the part is looked at from below', l.faces === 6 && l.back[2] < 0, JSON.stringify(l));
await shot('assembly-foot');
c = await camera();
await page.evaluate(() => { const k = window.schmishape.view.renderer.camera; k.orbit(60, 10); window.schmishape.view.redraw(); });
const own = await camera();
await close();
await wait(900);
check('a view the person has turned meanwhile is theirs to keep', same(await camera(), own));
await show('unused');
await wait(700);
check('a variable that’s used nowhere moves nothing', same(await camera(), own));
await close();

console.log('a single use, and a change');
await activate(studio);
await does('feature_add', { name: 'Far peg', feature: { ...box(4, 4, 'peg_h', [5, 50, 5]), mode: 'new_body' } });
let was = await camera();
await show('peg_h');
await moved(was);
was = await camera();
const row = await page.evaluate(() => [...document.querySelectorAll('.use-row')].find((e) => e.textContent.includes('Far peg')).dataset.use);
await page.hover(`[data-use="${row}"]`);
check('the pointer staying on one use goes to that one', await moved(was) && (await camera()).halfH < was.halfH && Math.abs((await page.evaluate(() => window.schmishape.view.renderer.camera.project([7, 52, 8])))[1] - 450) < 200, JSON.stringify([was, await camera()]));
await shot('studio-one');
was = await camera();
await page.mouse.move(700, 500);
await wait(700);
check('and leaving it doesn’t throw the view about', same(await camera(), was));
await page.evaluate(() => window.schmishape.variables.changeShared({ set: { peg_h: 7 } }));
await settle(900);
check('nor does a new value', same(await camera(), was));
await close();
await still();

console.log('the setting');
const toggle = async () => {
  await page.keyboard.down('Control'); await page.keyboard.press(','); await page.keyboard.up('Control');
  await page.waitForSelector('[data-testid=setting-uses]');
  await page.click('[data-testid=setting-uses]');
  await shot('setting');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('[data-testid=settings]'));
};
await toggle();
await activate(pair);
was = await camera();
await show('peg_h');
await page.waitForFunction(() => window.schmishape.lit()?.faces?.length, { timeout: 10000 }).catch(() => {});
await wait(900);
check('off, the view stays where it is, and the parts are still lit', same(await camera(), was) && (await lit()).faces === 6, JSON.stringify(await lit()));
check('it’s kept', (await page.evaluate(() => localStorage.getItem('schmishape.go-to-uses'))) === 'off');
await close();
await toggle();
await show('peg_h');
check('on again, it goes', await moved(was));
await close();
await t.done();
