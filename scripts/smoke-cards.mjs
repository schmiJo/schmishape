// The cards that float over the view: dragged about, joined into one with a section for each, put in another order, folded,
// made larger, dragged out again, closed and opened, and all of it kept. The drags are made with the mouse, rough ones too.
// Usage: node scripts/smoke-cards.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';

const t = await open('cards');
const { page, check, settle, shot, wait, mutate } = t;
await mutate('feature_add', { name: 'Block', feature: box(40, 30, 20) });
await mutate('feature_add', { name: 'Other', feature: box(10, 10, 10, [60, 0, 0]) });
await settle(300);

const WINDOW = { versions: '[data-card=versions]', mass: '[data-card=mass]', claude: '[data-card=claude]', print: '[data-card=print]', Parts: '.sidebar > [aria-label=Parts]', Variables: '.sidebar > [aria-label=Variables]' };
const at = (name) => page.evaluate((sel) => {
  const e = document.querySelector(sel);
  if (!e) return null;
  const b = e.getBoundingClientRect(), h = e.querySelector(':scope > :is(header, h2)').getBoundingClientRect(), c = e.classList;
  return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom, head: { x: h.x, y: h.y, h: h.height }, joined: c.contains('joined'), folded: c.contains('folded'), floating: c.contains('floating'), z: Number(getComputedStyle(e).zIndex) || 0 };
}, WINDOW[name]);
/** The cards of several, each with what's in it from the top. */
const cards = () => page.evaluate((w) => {
  const all = Object.entries(w).flatMap(([n, s]) => { const e = document.querySelector(s); return e?.classList.contains('stacked') ? [{ n, b: e.getBoundingClientRect() }] : []; });
  return [...document.querySelectorAll('.stack')].map((c) => { const b = c.getBoundingClientRect(); return all.filter((x) => x.b.x > b.x - 1 && x.b.right < b.right + 1 && x.b.y > b.y - 1 && x.b.bottom < b.bottom + 1 && x.b.width > b.width - 4).sort((p, q) => p.b.y - q.b.y).map((x) => x.n).join(); }).sort();
}, WINDOW);
const sheet = (n = 0) => page.$$eval('.stack', (l, i) => { const b = l[i]?.getBoundingClientRect(); return b && { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom }; }, n);
const free = () => page.evaluate(() => ({ top: document.querySelector('.topbar').getBoundingClientRect().bottom, tools: document.querySelector('.toolbar').getBoundingClientRect().toJSON(), w: innerWidth, h: innerHeight }));
/** With a rough hand: not straight, a bit too far and back, and the button let go while the mouse still moves. */
const go = async (x, y, rough) => {
  if (!rough) return void await page.mouse.move(x, y, { steps: 8 });
  await page.mouse.move(x + 60, y - 45, { steps: 5 });
  await page.mouse.move(x - 14, y + 9, { steps: 3 });
  await page.mouse.move(x + 3, y - 2);
};
const grab = async (name, dx = 60) => { const b = await at(name); await page.mouse.move(b.head.x + dx, b.head.y + b.head.h / 2); await page.mouse.down(); return b; };
const let_go = async () => { await page.mouse.up(); await settle(120); };
const drag = async (name, x, y, rough = false) => { await grab(name); await go(x, y, rough); await let_go(); };
/** Onto the upper or lower part of another. */
const onto = async (name, other, below, { rough = false, drop = true } = {}) => {
  const b = await at(other);
  await grab(name);
  await go(b.x + b.w * (rough ? 0.8 : 0.4), below ? b.y + b.h * 0.8 : b.y + b.h * 0.15, rough);
  if (drop) await let_go();
};
const show = async (name) => {
  if (name === 'versions') await page.click('[data-testid=versions-button]');
  else {
    await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control');
    await page.waitForSelector('[data-testid=palette] input');
    await page.keyboard.type({ mass: 'Mass properties', claude: 'Connect Claude', print: 'Print check' }[name]);
    await page.keyboard.press('Enter');
  }
  await page.waitForSelector(WINDOW[name]);
  await settle(200);
};
const close = async (name) => { await page.click(`${WINDOW[name]} > header button:last-of-type`); await settle(150); };
const line = () => page.evaluate(() => { const d = document.querySelector('[data-testid=card-drop]'), i = d?.querySelector('i').getBoundingClientRect(); return i ? { x: i.x, y: i.y, right: i.right } : null; });
const strip = async () => { const b = await page.$$eval('.stack-over.joined > .stack-strip', (l) => l[0].getBoundingClientRect().toJSON()); return { x: b.x + b.width / 2 + 40, y: b.y + 6 }; };

console.log('by itself');
await show('versions');
await show('mass');
const home = await at('versions'), under = await at('mass');
check('panels open in their column, as always', !home.floating && !under.floating && under.y > home.y && !(await page.$('.stack')) || home.y > under.y, JSON.stringify([home.y, under.y]));
const [first, second] = home.y < under.y ? ['versions', 'mass'] : ['mass', 'versions'];
await grab(first); await page.mouse.move(under.x + 62, (await at(first)).head.y + 19); await let_go();
check('a push of a few pixels changes nothing', !(await at(first)).floating && !(await page.$('.stack')));
await grab(first); await page.mouse.move((await at(first)).x + 75, (await at(first)).y + 30, { steps: 3 }); await let_go();
check('nor does a drag that’s hardly begun', !(await at(first)).floating && !(await at(first)).joined);
const other = await at(second);
await grab(second); await go(700, 300);
check('the others stay where they are while one is dragged', Math.abs((await at(first)).y - (first === 'versions' ? home.y : under.y)) < 1);
await let_go();
let a = await at(second);
check('let go over the view it floats there', a.floating && Math.abs(a.head.y + a.head.h / 2 - 300) < 4 && Math.abs(a.x + 60 - 700) < 4 && Math.abs(a.w - other.w) < 3, JSON.stringify(a));
await shot('alone');
await page.mouse.move(a.head.x + 60, a.head.y + 15); await page.mouse.down(); await page.mouse.move(400, 500, { steps: 4 }); await page.keyboard.press('Escape'); await page.mouse.up(); await settle(100);
check('Esc puts it back where it was', JSON.stringify(await at(second)) === JSON.stringify(a), JSON.stringify(await at(second)));
await page.mouse.click(a.head.x + 60, a.head.y + 15, { count: 2 }); await settle(150);
check('a double-click on its heading puts it back in the column', !(await at(second)).floating && Math.abs((await at(second)).y - other.y) < 2);

console.log('joined');
await onto('mass', 'versions', true, { drop: false });
const v = await at('versions'), l = await line();
check('a line shows where it would go', l && Math.abs(l.y - v.bottom) < 5 && l.x > v.x && l.right < v.right, JSON.stringify([l, v.bottom]));
await shot('joining');
await let_go();
check('dropped on the lower part it’s joined below', (await cards()).join('|') === 'versions,mass', (await cards()).join('|'));
let [p, q] = [await at('versions'), await at('mass')];
check('one card without a gap, in the column still', Math.abs(p.bottom - q.y) < 1 && p.w === q.w && !p.floating, JSON.stringify([p, q]));
await shot('joined');
await onto('mass', 'versions', false, { drop: false });
check('within its card a line shows where it goes', Math.abs((await line()).y - (await at('versions')).y) < 4);
await let_go();
check('and it’s put in another order', (await cards()).join('|') === 'mass,versions', (await cards()).join('|'));
await grab('mass'); await let_go();
check('a click folds a section', (await at('mass')).folded && (await at('mass')).h < 34, JSON.stringify(await at('mass')));
check('and what’s below follows', Math.abs((await at('versions')).y - (await at('mass')).bottom) < 1);
await page.focus('[data-card=mass] > header'); await page.keyboard.press('Enter'); await settle(100);
check('Enter on the heading unfolds it', !(await at('mass')).folded && (await at('mass')).h > 100);
await page.keyboard.down('Alt'); await page.keyboard.press('ArrowDown'); await page.keyboard.up('Alt'); await settle(100);
check('Alt with an arrow moves it', (await cards()).join('|') === 'versions,mass', (await cards()).join('|'));
await page.keyboard.press('Escape'); await page.evaluate(() => document.activeElement?.blur());
await show('claude');
await onto('claude', 'mass', false, { rough: true });
check('a third goes between them, with a rough hand', (await cards()).join('|') === 'versions,claude,mass', (await cards()).join('|'));

console.log('moved and sized');
let s = await strip();
await page.mouse.move(s.x, s.y); await page.mouse.down(); await go(640, 90, true); await let_go();
let c = await sheet();
check('the strip at the top moves the whole card', (await cards()).join('|') === 'versions,claude,mass' && (await at('mass')).floating && c.x < 640 && c.right > 640, JSON.stringify(c));
await page.mouse.move(c.right - 2, c.y + 120); await page.mouse.down(); await page.mouse.move(c.right + 70, c.y + 128, { steps: 5 }); await let_go();
let d = await sheet();
check('its edge makes it wider', Math.abs(d.w - c.w - 72) < 5 && (await at('claude')).w > c.w + 50, `${c.w} to ${d.w}`);
const [u1, u2] = [await at('versions'), await at('claude')];
await page.mouse.move(d.x + 100, u2.y); await page.mouse.down(); await page.mouse.move(d.x + 108, u2.y + 40, { steps: 5 }); await let_go();
const [w1, w2] = [await at('versions'), await at('claude')];
check('the line between two sections makes one taller and the other shorter', Math.abs(w1.h - u1.h - 40) < 3 && Math.abs(w2.h - u2.h + 40) < 3, JSON.stringify([u1.h, u2.h, w1.h, w2.h]));
d = await sheet();
await page.mouse.move(d.right - 4, d.bottom - 4); await page.mouse.down(); await page.mouse.move(d.right - 40, d.bottom - 90, { steps: 5 }); await let_go();
c = await sheet();
check('its corner makes it smaller', Math.abs(d.h - c.h - 86) < 6 && Math.abs(d.w - c.w - 36) < 6, JSON.stringify([d, c]));
await shot('floating');

console.log('with the sidebar’s sections');
await onto('Parts', 'versions', false);
check('a section of the sidebar joins them', (await cards()).join('|') === 'Parts,versions,claude,mass', (await cards()).join('|'));
check('and is out of the sidebar', (await at('Parts')).floating);
await grab('Parts'); await let_go();
check('it folds there', (await at('Parts')).folded);
await grab('Parts'); await let_go();
await page.click('.sidebar > [aria-label=Parts] [data-part], .sidebar > [aria-label=Parts] .geo-row', { button: 'right' }); await settle(100);
const onTop = await page.evaluate(() => { const m = document.querySelector('[data-testid=context-menu]'), b = m?.getBoundingClientRect(); return !!m && [0.2, 0.5, 0.9].every((f) => m.contains(document.elementFromPoint(b.x + 20, b.y + b.height * f))); });
check('a menu in it lies over the section below', onTop);
await shot('sidebar');
await page.keyboard.press('Escape'); await settle(100);

console.log('kept');
const before = { cards: await cards(), box: await sheet(), parts: await at('Parts') };
await page.reload(); await page.waitForFunction(() => window.schmishape && document.querySelectorAll('.sidebar > .panel').length > 3, { timeout: 60000 }); await settle(800);
check('after a reload what’s open is there alone', (await cards()).join('|') === 'Parts' && !(await at('Parts')).joined, (await cards()).join('|'));
for (const n of ['mass', 'claude', 'versions']) await show(n);
check('and the others come back to it, in their order', (await cards()).join('|') === before.cards.join('|'), (await cards()).join('|'));
d = await sheet();
check('at the same place and size', ['x', 'y', 'w', 'h'].every((k) => Math.abs(d[k] - before.box[k]) < 2), JSON.stringify([before.box, d]));
await close('claude');
check('closing one leaves the others', (await cards()).join('|') === 'Parts,versions,mass', (await cards()).join('|'));
await show('claude');
check('opened again it’s back in its place', (await cards()).join('|') === before.cards.join('|'), (await cards()).join('|'));

console.log('dragged out');
await drag('versions', 420, 560, true);
a = await at('versions');
check('a section dragged out floats by itself', a.floating && !a.joined && a.x < 420 && a.right > 420 && (await cards()).join('|') === 'Parts,claude,mass|versions', (await cards()).join('|'));
const f = await free();
check('and clear of the tools', a.bottom <= f.h - 8 && !(a.right > f.tools.left && a.x < f.tools.right && a.bottom > f.tools.top), JSON.stringify([a, f.tools]));
await close('claude'); await close('mass');
check('the last one left is an ordinary card', !(await at('Parts')).joined && !(await page.$('.stack-over.joined')));
await drag('Parts', 90, 200);
check('a section of the sidebar can still be put back there', !(await at('Parts')).floating);
await show('mass'); await show('claude');
check('the ones it left stay together', (await cards()).includes('claude,mass'), (await cards()).join('|'));

console.log('within reach');
s = await strip();
await page.mouse.move(s.x, s.y); await page.mouse.down(); await page.mouse.move(1439, 899, { steps: 8 }); await let_go();
const inReach = async (what) => {
  const r = await free(), all = await page.$$eval('.stack.floating', (x) => x.map((e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, right: b.right, bottom: b.bottom }; }));
  const bad = all.filter((b) => b.x < 0 || b.right > r.w || b.y < r.top || b.bottom > r.h || (b.right > r.tools.left && b.x < r.tools.right && b.bottom > r.tools.top + 1));
  check(what, all.length > 0 && !bad.length, JSON.stringify({ all, tools: [r.tools.left, r.tools.top], top: r.top }));
};
await inReach('dropped in the corner it’s still all in the window');
await page.setViewport({ width: 1024, height: 700 }); await settle(300);
await inReach('and at 1024x700');
await shot('small');
s = await strip();
await page.mouse.move(s.x, s.y); await page.mouse.down(); await page.mouse.move(500, 2, { steps: 8 }); await let_go();
await inReach('nor does it go under the bar at the top');
await page.setViewport({ width: 700, height: 420 }); await settle(300);
await inReach('nor out of a very small window');
await page.setViewport({ width: 1440, height: 900 }); await settle(300);

console.log('beside a dialog');
s = await strip();
await page.mouse.click(s.x, s.y, { count: 2 }); await settle(200);
check('a double-click on the strip puts the card back in the column', !(await at('mass')).floating && (await at('mass')).joined);
await page.evaluate(() => document.querySelector('[data-feature]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))); await settle(600);
const dialog = await page.evaluate(() => { const e = [...document.querySelectorAll('.dock .dialog')][0], b = e?.getBoundingClientRect(); return b && { y: b.y, bottom: b.bottom, x: b.x }; });
c = await sheet(await page.$$eval('.stack', (x) => x.findIndex((e) => !e.classList.contains('floating'))));
check('a dialog opens over it in the column, and neither covers the other', dialog && c && dialog.bottom <= c.y && Math.abs((await at('claude')).y - c.y) < 16, JSON.stringify([dialog, c]));
await shot('dialog');
await page.keyboard.press('Escape'); await settle(300);
check('Esc closes the dialog and leaves the card', !(await page.$('.dock .dialog')) && (await cards()).includes('claude,mass'));
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
await onto('versions', 'mass', true, { rough: true, drop: false });
await wait(100); await shot('dark-joining');
await let_go();
check('all three again', (await cards()).join('|') === 'claude,mass,versions', (await cards()).join('|'));
await shot('dark');
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);

console.log('at work in them');
const tall = (await at('versions')).h;
await page.click('[data-testid=version-name]'); await settle(150);
check('a section grows with what’s in it', (await at('versions')).h > tall + 30 && !!(await page.$('[data-testid=version-name]:focus')), `${tall} to ${(await at('versions')).h}`);
await page.keyboard.type('First');
await page.keyboard.press('Enter'); await page.waitForSelector('[data-version=First]'); await settle(200);
check('Enter in it does what it did', !!(await page.$('[data-version=First]')));
await page.keyboard.press('Escape'); await page.evaluate(() => document.activeElement?.blur());
s = await strip();
await page.mouse.move(s.x, s.y); await page.mouse.down(); await go(600, 80); await let_go();
c = await sheet();
await page.mouse.move(c.x + 100, c.bottom - 0.5); await page.mouse.down(); await page.mouse.move(c.x + 100, c.bottom - 120, { steps: 5 }); await let_go();
await page.$eval('[data-card=versions]', (e) => { e.scrollTop = 30; }); await wait(60);
const scroll = await page.$eval('[data-card=versions]', (e) => e.scrollTop);
await page.setViewport({ width: 1430, height: 890 }); await settle(200); await page.setViewport({ width: 1440, height: 900 }); await settle(200);
check('what was scrolled stays where it was', scroll > 10 && Math.abs((await page.$eval('[data-card=versions]', (e) => e.scrollTop)) - scroll) < 2, String(scroll));
await page.click('[data-card=mass] > header'); await settle(100);
await page.evaluate(() => window.schmishape.runTool('tab_new', { kind: 'assembly', name: 'A' })); await settle(600);
check('in an assembly only what’s there is in the card', !(await page.$('[data-card=mass]')) && (await at('versions')).joined, (await cards()).join('|'));
await page.click('.toolbar [data-command="asm.parts"]').catch(() => page.evaluate(() => document.querySelector('[data-command="asm.parts"]').click())); await settle(300);
WINDOW.report = '[data-card=report]';
if (await page.$(WINDOW.report)) {
  await onto('report', 'versions', true);
  check('the assembly’s report joins it too', (await cards()).some((x) => x.endsWith('versions,report')), (await cards()).join('|'));
  await shot('assembly');
}
await page.evaluate(() => document.querySelector('.tab, [data-tab]')?.click()); await settle(700);
check('back in the Part Studio it’s as it was, and folded still', (await at('mass'))?.folded && (await cards()).some((x) => x.startsWith('claude,mass,versions')), (await cards()).join('|'));
await close('mass'); await show('mass');
check('one that’s closed folded is unfolded when it’s opened', !(await at('mass')).folded && (await at('mass')).joined);
await page.click('[data-card=mass] > header', { button: 'right' }); await page.click('.menu [data-command="section.dock"]'); await settle(150);
check('the menu puts a panel back on the right', !(await at('mass')).floating && !(await at('mass')).joined);
await t.done();
