// The gear feature: its dialog, sizes worked out by hand, two gears and a ring that mesh, variables, undo, and what's refused.
// Usage: node scripts/smoke-gear.mjs <url> <screenshot folder>
import { last, open } from './harness.mjs';

const t = await open('gear');
const { page, check, near, settle, state } = t;
const tool = (name, args = {}) => page.evaluate((n, a) => window.schmishape.runTool(n, a).then((r) => ({ ok: !r.isError, text: r.content.map((c) => c.text ?? '').join('\n') })), name, args);
const gear = (more = {}) => ({ type: 'gear', module: 1, teeth: 24, width: 8, mode: 'new_body', ...more });
const add = (feature, name) => tool('feature_add', name ? { feature, name } : { feature });
const bodies = () => page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('bodies_list')).text));
const pick = async (label, option) => { await page.evaluate((l, o) => [...document.querySelectorAll(`[aria-label="${l}"] button`)].find((b) => b.textContent === o).click(), label, option); await settle(500); };
const text = () => page.evaluate(async () => (await window.schmishape.engine.call('document_show')).text);
const circle = (r) => Math.PI * r * r;

console.log('The dialog');
await t.command('gear');
let s = await state();
check('it starts with a gear of its own', last(s).type === 'gear' && last(s).mode === 'new_body' && !s.failed, `${JSON.stringify(last(s))} ${s.failed ?? ''}`);
let [b] = await bodies();
check('24 teeth of module 1 are 26 mm across, 8 mm wide', near(b.box_max[0] - b.box_min[0], 26, 1e-4) && near(b.box_max[2] - b.box_min[2], 8, 1e-6), JSON.stringify([b.box_min, b.box_max]));
check('its volume is near that of the pitch circle', b.volume > circle(10.75) * 8 && b.volume < circle(13) * 8 && near(b.volume, circle(12) * 8, 0.05), `${b.volume.toFixed(1)}`);
await t.type('teeth', '30');
[b] = await bodies();
check('30 teeth are 32 mm across', near(b.box_max[0] - b.box_min[0], 32, 1e-4), `${b.box_max[0] - b.box_min[0]}`);
await t.fit();
await t.shot('outside');
const solid = b.volume;
await page.$eval('[data-field=boreOn]', (e) => e.click());
await settle(400);
await t.type('bore', '6');
[b] = await bodies();
check('a bore takes a round hole out', near(solid - b.volume, circle(3) * 8, 1e-3), `${solid - b.volume}`);
await t.accept();
await t.edit(last(await state()).id);
s = await state();
check('opened again it has the same', last(s).teeth === 30 && last(s).bore === 6, JSON.stringify(last(s)));
await pick('Gear type', 'Ring');
await t.type('teeth', '48');
s = await state();
[b] = await bodies();
check('changed to a ring, 3 mm outside the root circle', last(s).internal === true && last(s).bore === undefined && !s.failed && near(b.box_max[0] - b.box_min[0], 2 * (24 + 1.25 + 3), 1e-3), `${b.box_max[0] - b.box_min[0]} ${s.failed ?? ''}`);
await t.fit();
await t.shot('ring');
await t.accept();

console.log('Gears that mesh');
const common = async (first, second) => {
  await t.fresh();
  const a = await add(gear(first)), c = await add(gear({ ...second, mode: 'intersect' }));
  if (!a.ok) return a.text;
  // With nothing in common the kernel leaves the first as it was, and says so.
  if (/takes nothing away: the parts are the same/.test(c.text)) return 0;
  const why = (await state()).steps.at(-1).error ?? (c.ok ? '' : c.text);
  if (why) return why;
  return (await bodies()).reduce((n, x) => n + (x.volume ?? 0), 0);
};
const mesh = (d, p1, z1, z2) => d + 180 + ((d - p1) * z1 - 180) / z2;
let shared = await common({}, { teeth: 18, center: [21, 0], phase: mesh(0, 0, 24, 18), backlash: 0.02 });
check('two at the right turn don’t cut into each other', typeof shared === 'number' && shared < 1e-3, `${shared}`);
shared = await common({}, { teeth: 18, center: [21, 0], phase: mesh(0, 0, 24, 18) + 10 });
check('half a tooth further they do', shared > 1, `${shared}`);
await t.fresh();
await add(gear({ helix_angle: 15, hand: 'left' }));
[b] = await bodies();
check('helical teeth make it wider by the angle', near(b.box_max[1] - b.box_min[1], 24 / Math.cos(Math.PI / 12) + 2, 5e-3), `${b.box_max[1] - b.box_min[1]}`);
await t.fit();
await t.shot('helical');

console.log('Variables, undo, and Claude');
await t.fresh();
await t.mutate('parameter_set', { name: 'z', value: 20 });
await add(gear({ teeth: 'z', bore: 5 }), 'Driver');
const before = await text();
await page.evaluate(() => { const w = window.schmishape, was = w.documentText(); return w.mutate('parameter_set', { name: 'z', value: 40 }).then(() => w.pushUndo(was)); });
[b] = await bodies();
check('the teeth follow a variable', near(b.box_max[0] - b.box_min[0], 42, 1e-4), `${b.box_max[0] - b.box_min[0]}`);
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
await settle(600);
check('and undo puts it back to the letter', (await text()) === before, before === (await text()) ? '' : (await text()).slice(0, 300));
const list = await tool('gears_list');
const [g] = list.ok ? JSON.parse(list.text) : [];
check('gears_list has its sizes', g?.teeth === 20 && near(g.pitch_diameter, 20, 1e-6) && near(g.tip_diameter, 22, 1e-6) && near(g.root_diameter, 17.5, 1e-6), list.text.slice(0, 400));
for (const [what, more, word] of [['a bore as large as the root circle', { bore: 23 }, /bore/i], ['a tooth and a half', { teeth: 24.5 }, /whole|teeth/i], ['a ring without an outside', { internal: true }, /rim|outer/i]]) {
  await t.fresh();
  const r = await add(gear(more));
  s = await state();
  const said = r.ok ? s.steps.map((x) => x.error ?? '').join(' ') : r.text;
  check(`${what} is refused with why`, word.test(said), said.slice(0, 160));
}
await t.done();
