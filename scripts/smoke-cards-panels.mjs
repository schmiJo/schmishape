// Every panel that floats can be joined to another, folded, closed, opened again in the same card, and pulled out, by the
// mouse. How cards work is in smoke-cards.mjs. Usage: node scripts/smoke-cards-panels.mjs [url] [screenshot dir]
import { readFileSync } from 'node:fs';
import { open, rect, sketch } from './harness.mjs';

const t = await open('cards-panels');
const { page, check, settle, shot, mutate } = t;
const at = (sel) => page.$eval(sel, (e) => { const b = e.getBoundingClientRect(), h = e.querySelector(':scope > header').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, head: h.y + h.height / 2, folded: e.classList.contains('folded'), floating: e.classList.contains('floating'), joined: e.classList.contains('joined') }; });
const search = async (title) => {
  await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
  await page.waitForSelector('[data-testid=palette] input');
  await page.keyboard.type(title);
  await page.keyboard.press('Enter');
};
const home = '[data-card=versions]';
/** Whether it's in one card with Versions: as wide, at the same place, and right above or below. */
const together = async (sel) => { const [a, b] = [await at(home), await at(sel)]; return a.joined && b.joined && Math.abs(a.x - b.x) < 1 && Math.abs(a.w - b.w) < 1 && Math.min(Math.abs(a.y + a.h - b.y), Math.abs(b.y + b.h - a.y)) < 2; };
const drag = async (from, x, y) => { await page.mouse.move(from.x + 50, from.head); await page.mouse.down(); await page.mouse.move(x + 40, y - 30, { steps: 5 }); await page.mouse.move(x, y, { steps: 3 }); await page.mouse.up(); await settle(200); };

async function goes(name, show) {
  const sel = `[data-card=${name}]`, why = [];
  const step = (what, ok) => { if (!ok) why.push(what); };
  await show(); await page.waitForSelector(sel, { timeout: 15000 }); await settle(300);
  let v = await at(home);
  await drag(await at(sel), v.x + 100, v.y + v.h * 0.85);
  step('joined', await together(sel));
  await shot(name);
  let p = await at(sel);
  await page.mouse.click(p.x + 50, p.head); await settle(200);
  step('folded', (await at(sel)).folded && (await at(sel)).h < 45);
  await page.click(`${sel} > header button:last-of-type`); await settle(200);
  step('closed', !(await page.$(sel)) && !(await at(home)).joined);
  await show(); await page.waitForSelector(sel, { timeout: 15000 }); await settle(300);
  step('back in its card, unfolded', (await together(sel)) && !(await at(sel)).folded);
  await drag(await at(sel), 420, 200);
  p = await at(sel); v = await at(home);
  step('pulled out', p.floating && !p.joined && !v.joined && Math.abs(p.x - v.x) > 50);
  await page.click(`${sel} > header button:last-of-type`); await settle(200);
  check(`${name}: joins, folds, closes, comes back and is pulled out`, !why.length, why.length ? `not ${why.join(', ')}` : '');
}
const versions = async () => { if (!(await page.$(home))) await page.click('[data-testid=versions-button]'); await page.waitForSelector(home); await settle(200); };

console.log('in a Part Studio');
await mutate('feature_add', { name: 'Outline', feature: sketch(rect(1, 0, 0, 60, 40)) });
await mutate('feature_add', { name: 'Plate', feature: { type: 'sheet_metal', sketch: 1, thickness: 2, bend_radius: 2 } });
await page.evaluate(() => window.schmishape.variables.changeShared({ set: { wall: 3 } }));
await settle(400);
await versions();
await goes('flat', () => search('Flat pattern'));
await goes('uses', () => page.evaluate(() => window.schmishape.uses.openUses('shared', 'wall')));
await goes('onshape', () => search('Import from Onshape'));
await goes('print', () => search('Print check'));

console.log('in an assembly');
const text = readFileSync(new URL('../examples/robot-arm.schmishape', import.meta.url), 'utf8');
await page.evaluate((text) => { window.showOpenFilePicker = async () => [{ name: 'robot-arm.schmishape', getFile: async () => new File([text], 'robot-arm.schmishape') }]; }, text);
await page.keyboard.down('Control'); await page.keyboard.press('o'); await page.keyboard.up('Control');
await page.waitForFunction(() => document.querySelectorAll('[data-testid=instances] .asm-row').length === 18, { timeout: 60000 });
await settle(1500);
await versions();
await goes('report', () => search('Parts list'));
await goes('simulator', () => search('Simulate'));
await goes('robot', () => search('Export robot'));
await goes('loads', () => search('Joint loads'));
await t.done();
