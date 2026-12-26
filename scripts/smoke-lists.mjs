// Selecting several rows, as in any list: Shift from one to another, Ctrl one more or less, the arrows and Ctrl A, in the
// features, the parts and an assembly's parts, and what the menu and Delete then do to all of them.
// Usage: node scripts/smoke-lists.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('lists');
const { page, check, settle, shot, state } = t;
const held = async (keys, what) => { for (const k of keys) await page.keyboard.down(k); await what(); for (const k of [...keys].reverse()) await page.keyboard.up(k); await settle(250); };
const click = (selector, ...keys) => held(keys, async () => { const b = await (await page.$(selector)).boundingBox(); await page.mouse.click(b.x + 50, b.y + b.height / 2); });
const press = (key, ...keys) => held(keys, () => page.keyboard.press(key));
const menu = async (selector, item) => {
  const b = await (await page.$(selector)).boundingBox();
  await page.mouse.click(b.x + 50, b.y + b.height / 2, { button: 'right' });
  await settle(200);
  const items = await page.$$eval('.menu [data-item]', (m) => m.map((x) => x.dataset.item));
  if (item) { await page.$eval(`.menu [data-item="${item}"]`, (e) => e.click()); await settle(700); } else await press('Escape');
  return items;
};
const on = (selector, key) => page.$$eval(`${selector}.selected`, (r, key) => r.map((x) => x.dataset[key]).join(), key);

console.log('Features');
for (let i = 0; i < 5; i++) await t.mutate('feature_add', { name: `Box ${i + 1}`, feature: { ...box(10, 10, 10), at: { origin: [i * 20, 0, 0] }, mode: 'new_body' } });
await settle(500);
const f = (n) => `.feature-row[data-feature="${n}"]`, features = () => on('.feature-row', 'feature');
await click(f(2)); await click(f(4), 'Shift');
check('Shift takes every row from the last one clicked', (await features()) === '2,3,4', await features());
await shot('features');
await click(f(1), 'Shift');
check('and another Shift click starts from the same row', (await features()) === '1,2', await features());
await click(f(5), 'Control'); await click(f(1), 'Control');
check('Ctrl adds a row and takes one away', (await features()) === '2,5', await features());
await click(f(3));
check('a plain click is back to one', (await features()) === '3', await features());
await press('ArrowDown'); await press('ArrowDown', 'Shift');
check('the arrows step through, and Shift takes more along', (await features()) === '4,5', await features());
await press('ArrowUp', 'Shift'); await press('ArrowUp', 'Shift');
check('back past where it started, too', (await features()) === '3,4', await features());
await press('a', 'Control');
check('Ctrl A takes all', (await features()) === '1,2,3,4,5', await features());
await click(f(2)); await click(f(3), 'Shift');
const items = await menu(f(3), 'Turn off 2 features');
check('the menu is for all of them', items.join() === 'Turn off 2 features,Delete 2 features', items.join());
let s = await state();
check('turning them off turns off both', s.features.filter((x) => x.suppressed).map((x) => x.id).join() === '2,3', JSON.stringify(s.features.map((x) => !!x.suppressed)));
await press('z', 'Control'); await settle(500);
s = await state();
check('as one step to undo', !s.features.some((x) => x.suppressed));
await click(f(2)); await click(f(4), 'Shift'); await press('Delete'); await settle(700);
s = await state();
check('Delete takes them all', s.features.map((x) => x.id).join() === '1,5', s.features.map((x) => x.id).join());
await press('z', 'Control'); await settle(700);
s = await state();
check('and one undo brings them back', s.features.map((x) => x.id).join() === '1,2,3,4,5', s.features.map((x) => x.id).join());
await menu(f(2), null);
check('a right-click on another row takes that one', (await features()) === '2', await features());
await click(f(4)); await click(f(4), 'Shift');
check('Shift on the same row keeps it', (await features()) === '4', await features());

console.log('Parts');
const p = (n) => `.parts .geo-row[data-part="${n}"]`, parts = () => on('.parts .geo-row', 'part');
await click(p(0)); await click(p(2), 'Shift');
check('Shift takes the parts between', (await parts()) === '0,1,2' && (await features()) === '', `${await parts()} ${await features()}`);
await click(p(1), 'Control');
check('Ctrl takes one away', (await parts()) === '0,2', await parts());
await shot('parts');
await menu(p(2), 'Hide 2 parts');
check('the menu hides both', (await page.$$eval('.parts .geo-row.off', (r) => r.map((x) => x.dataset.part).join())) === '0,2');
await menu(p(2), 'Show all parts');
await click(p(3)); await click(p(4), 'Shift'); await press('Delete'); await settle(700);
check('Delete takes both parts', (await page.$$('.parts .geo-row[data-part]')).length === 3, String((await page.$$('.parts .geo-row[data-part]')).length));
await press('z', 'Control'); await settle(700);

console.log('An assembly');
await page.evaluate(() => window.schmishape.tabs.activateTab(window.schmishape.tabs.tabs().find((x) => x.kind === 'assembly').id));
await settle(600);
await page.evaluate(() => window.schmishape.assembly.insertParts('t1', null));
await settle(900);
const ids = await page.$$eval('.asm-row[data-instance]', (r) => r.map((x) => x.dataset.instance)), a = (n) => `.asm-row[data-instance="${ids[n]}"]`;
const chosen = async () => (await on('.asm-row', 'instance')).split(',').filter(Boolean).map((x) => ids.indexOf(x)).join();
await click(a(1)); await click(a(3), 'Shift');
check('Shift takes the rows between', ids.length === 5 && (await chosen()) === '1,2,3', `${ids.length} ${await chosen()}`);
await click(a(2), 'Control');
check('Ctrl takes one away', (await chosen()) === '1,3', await chosen());
await click(a(4)); await press('ArrowUp', 'Shift');
check('and the arrows work', (await chosen()) === '3,4', await chosen());
await press('Delete'); await settle(500);
check('Delete takes both', (await page.$$('.asm-row[data-instance]')).length === 3);
await t.done();
