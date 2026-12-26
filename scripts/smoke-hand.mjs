// The app in the hand: real clicks and keys, as someone at the mouse and keyboard has them.
// Usage: node scripts/smoke-hand.mjs <url> <screenshot folder>
import { box, circle, last, open, rect, sketch } from './harness.mjs';

const t = await open('hand');
const { page, check, settle, wait, mutate, state } = t;
const only = process.env.ONLY?.split(',');
const section = async (name, run) => { if (only && !only.includes(name)) return; console.log(name); await run(); };
/** Presses something with the mouse, where it is on the screen. */
const press = async (selector) => { await (await page.$(selector)).click(); await settle(300); };
const key = async (k, ms = 300) => { await page.keyboard.press(k); await settle(ms); };
const focused = () => page.evaluate(() => { const e = document.activeElement; return e === document.body ? 'body' : `${e.tagName} ${e.getAttribute('aria-label') ?? ''}`; });
const undo = async () => { await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control'); await settle(300); };
const dialog = () => page.evaluate(() => document.querySelector('[data-testid=dialog] h3')?.textContent ?? null);
const add = (feature, name) => mutate('feature_add', name ? { feature, name } : { feature });

await section('enter', async () => {
  await t.fresh();
  await add(box(40, 30, 10));
  await add(sketch([...rect(1, 5, 5, 10, 8)], { origin: [0, 0, 10] }), 'Sketch 1');
  await settle();
  await t.fit();
  const tools = await page.$$eval('.toolbar [data-tools] [data-command]:not(:disabled)', (all) => all.filter((e) => e.offsetParent).map((e) => e.dataset.command).filter((c) => !['sketch', 'view.section', 'mass', 'flat-pattern'].includes(c)));
  const wrong = [], accepted = [];
  for (const id of tools) {
    await press('[data-feature="2"]');
    const had = (await state()).features.length;
    await press(`.toolbar [data-command="${id}"]`);
    const name = await dialog(), on = await focused();
    const ready = await page.$eval('[data-testid=dialog-ok]', (e) => !e.disabled).catch(() => null);
    if (name === null || on !== 'body') wrong.push(`${id}: ${name}, focus on ${on}`);
    await key('Enter');
    const after = await dialog();
    if (ready ? after !== null : after !== name) wrong.push(`${id}: Enter ${ready ? 'didn’t accept' : 'closed what isn’t ready'}`);
    if (ready) accepted.push(id);
    else await key('Escape');
    if ((await dialog()) !== null) { wrong.push(`${id}: Escape didn’t close`); await key('Escape'); }
    if (ready && (await state()).features.length > had) await undo();
    if ((await state()).features.length !== had) wrong.push(`${id}: left something behind`);
  }
  check('a tool clicked, then Enter accepts it and Esc closes it', !wrong.length, wrong.join('; ') || `${tools.length} tools, ${accepted.join(', ')} accepted`);

  await press('[data-feature="2"]');
  await press('.toolbar [data-command="extrude"]');
  await page.$$eval('[aria-label=Result] button', (b) => b.find((x) => x.textContent === 'New').setAttribute('data-here', ''));
  await press('[data-here]');
  await key('Enter');
  check('nor does a button in the dialog keep Enter for itself', (await dialog()) === null);

  await undo();
  await press('[data-feature="2"]');
  await page.focus('.toolbar [data-command="extrude"]');
  await key('Enter');
  check('with the keyboard a tool still opens its dialog', (await dialog())?.startsWith('Extrude') ?? false, `${await dialog()}`);
  const before = (await state()).features.length;
  await key('Enter');
  check('and Enter then accepts that', (await dialog()) === null && (await state()).features.length === before, `${await dialog()}`);
  await press('.toolbar [data-command="fillet"]');
  await page.keyboard.press('Tab');
  check('Tab goes on from the tool that was clicked', (await focused()).startsWith('BUTTON') || (await focused()).startsWith('INPUT'), await focused());
  await page.focus('[data-testid=dialog] [aria-label=Cancel]');
  await key('Enter');
  check('and Enter on Cancel cancels', (await dialog()) === null);

  await press('.toolbar [data-command="mirror"]');
  await page.select('[data-field=copyType]', 'feature');
  await press('[data-feature="1"]');
  const count = (await state()).features.length;
  await key('Enter');
  check('a feature picked in the list for a mirror doesn’t open at Enter: the mirror is accepted', (await dialog()) === null && (await state()).features.length === count && last(await state()).type === 'mirror', `${await dialog()} ${last(await state()).type}`);
});

await section('ring', async () => {
  await t.fresh();
  await add(box(56, 46, 20));
  await add(sketch([circle(1, 14, 30, 5), circle(2, 14, 30, 2)], { origin: [0, 0, 20] }), 'Sketch 2');
  await settle();
  await key('1');
  await t.fit();
  const rows = () => page.$$eval('.pick-row', (r) => r.map((x) => x.textContent.replace(/\s+/g, " ").trim()));
  await press('[data-feature="2"]');
  await press('.toolbar [data-command="extrude"]');
  await page.$$eval('.pick-head .link', (l) => l[0].setAttribute('data-clear', ''));
  await press('[data-clear]');
  await t.clickWorld(17.5, 30, 20);
  check('after Clear, a click between two circles on a face takes the ring', /Sketch 2\s*65\.97/.test((await rows()).join()) && (await rows()).length === 1, (await rows()).join());
  await t.clickWorld(40, 10, 20);
  check('and one beside them the face', (await rows()).some((r) => r.startsWith('Flat face')) && (await rows()).length === 2, (await rows()).join());
  await page.$$eval('.pick-head .link', (l) => l[0].setAttribute('data-clear', ''));
  await press('[data-clear]');
  await page.$eval('[data-feature="2"] .row-eye', (e) => e.click());
  await settle(500);
  await t.clickWorld(17.5, 30, 20);
  check('with the sketch hidden by its eye, the face under it', (await rows()).length === 1 && (await rows())[0].startsWith('Flat face'), (await rows()).join());
  await t.shot('ring');
  await key('Escape');
});

await t.done();
