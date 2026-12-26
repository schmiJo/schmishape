// Settings and dark mode: the window opens from anywhere with Ctrl , and keeps its keys to itself, each choice counts at
// once and is kept, Automatic follows the computer, and the view, the pictures and the panels all go along, while a
// drawing stays black on white paper. Usage: node scripts/smoke-theme.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';

const t = await open('theme');
const { page, check, settle, shot, wait } = t;

const run = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  const text = r.content.map((c) => c.text ?? '').join('\n');
  if (r.isError) check(`${name} works`, false, text.slice(0, 300));
  let json = null;
  try { json = JSON.parse(text); } catch { /* Words, not data. */ }
  return { text, json, image: r.content.find((c) => c.type === 'image')?.data };
};
const ctrl = async (key) => { await page.keyboard.down('Control'); await page.keyboard.press(key); await page.keyboard.up('Control'); await wait(150); };
const isOpen = async () => !!(await page.$('[data-testid=settings]'));
const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
const choose = async (name) => { if (!(await isOpen())) await ctrl(','); await page.click(`[data-theme-choice=${name}]`); await wait(250); };
const system = async (value) => { await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value }]); await wait(300); };
/** A picture's color at a place given as parts of its width and height. */
const colorOf = (data, x, y) => page.evaluate(async (data, x, y) => {
  const image = new Image();
  image.src = data.startsWith('data:') ? data : `data:image/png;base64,${data}`;
  await image.decode();
  const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }), g = c.getContext('2d');
  g.drawImage(image, 0, 0);
  return [...g.getImageData(Math.round(x * (c.width - 1)), Math.round(y * (c.height - 1)), 1, 1).data.slice(0, 3)];
}, data, x, y);
const pixel = async (x, y) => colorOf(await page.screenshot({ clip: { x, y, width: 2, height: 2 }, encoding: 'base64' }), 0, 0);
const light = (c) => c.every((v) => v > 225), dark = (c) => c.every((v) => v > 8 && v < 60);
/** Text that's harder to read than 4.5 to 1 against what's behind it, leaving out what can't be used just now. */
const faint = () => page.evaluate(() => {
  const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const rgba = (css) => { g.clearRect(0, 0, 1, 1); g.fillStyle = css; g.fillRect(0, 0, 1, 1); const d = g.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3]));
  const lum = (c) => c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ground = rgba(getComputedStyle(document.documentElement).getPropertyValue('--ground') ? getComputedStyle(Object.assign(document.body.appendChild(document.createElement('i')), { style: 'background: var(--ground); position: fixed' })).backgroundColor : '#fff');
  document.body.lastElementChild.remove();
  const bad = [];
  let seen = 0;
  const walk = document.createTreeWalker(document.querySelector('#root'), NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const e = walk.currentNode.parentElement, words = walk.currentNode.data.trim();
    if (!words || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest(':disabled, svg, option, .drawing-sheet')) continue;
    const layers = [];
    let faded = false;
    for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); if (Number(s.opacity) < 1) faded = true; const c = rgba(s.backgroundColor); if (c[3]) { layers.push(c); if (c[3] === 1) break; } if (x.classList.contains('ui') || x.classList.contains('app')) break; }
    if (faded) continue;
    let back = ground;
    for (const c of layers.reverse()) back = over(c, back);
    const [a, b] = [lum(over(rgba(getComputedStyle(e).color), back)), lum(back)].sort((p, q) => q - p), ratio = (a + 0.05) / (b + 0.05);
    seen++;
    if (ratio < 4.5) bad.push(`${words.slice(0, 24)} ${ratio.toFixed(2)}`);
  }
  return { seen, bad };
});
const readable = async (where) => { const f = await faint(); check(`${where} can be read`, f.seen > 10 && !f.bad.length, f.bad.length ? f.bad.join(' | ') : `${f.seen} texts`); };

console.log('opening it');
await run('feature_add', { name: 'Block', feature: box(60, 40, 20) });
await settle();
await page.evaluate(() => document.activeElement?.blur());
await ctrl(',');
check('Ctrl , opens the settings', await isOpen());
check('Automatic is the default, and light here', (await page.$eval('[data-theme-choice=auto]', (e) => e.ariaChecked)) === 'true' && (await theme()) === 'light');
await shot('t01-settings-light');
const coresKept = () => page.evaluate(() => localStorage.getItem('schmishape.cores'));
check('cores are chosen by the app until someone says', (await page.$eval('[data-testid=setting-cores]', (e) => e.value)) === '' && (await coresKept()) === null);
await page.select('[data-testid=setting-cores]', '1');
check('a number of cores is kept', (await coresKept()) === '1' && (await page.$eval('[data-testid=setting-cores]', (e) => e.value)) === '1');
await page.select('[data-testid=setting-cores]', '');
check('and Automatic forgets it', (await coresKept()) === null);
await ctrl('z');
await page.keyboard.press('Delete');
await page.keyboard.press('p');
check('keys pressed in it don’t reach the model', (await t.state()).features.length === 1 && await isOpen() && await page.$eval('[data-testid=setting-planes]', (e) => e.checked));
let held = true;
for (let i = 0; i < 15; i++) { await page.keyboard.press('Tab'); held &&= await page.evaluate(() => !!document.activeElement.closest('[data-testid=settings]')); }
check('Tab stays in it', held);
await ctrl(',');
check('Ctrl , closes it too', !(await isOpen()));
await page.keyboard.down('Meta'); await page.keyboard.press(','); await page.keyboard.up('Meta');
check('Cmd , is the same', await isOpen());
await page.keyboard.press('Escape');
check('and Esc closes it', !(await isOpen()));
await page.click('.title');
await page.keyboard.type('Half a na');
await ctrl(',');
check('from a field that keeps its keys', await isOpen());
await page.keyboard.press('Escape');
await page.keyboard.type('me');
check('which has the keyboard back afterwards', (await page.$eval('.title', (e) => e.value)).includes('Half a name'), await page.$eval('.title', (e) => e.value));
await page.keyboard.press('Enter');
await ctrl('k');
await ctrl(',');
check('in place of the command list', await isOpen() && !(await page.$('.palette')));
await page.keyboard.press('Escape');
await page.click('[data-testid=file-menu]');
check('it’s in the app menu, with its key', (await page.$eval('.app-menu [data-command=settings]', (e) => e.textContent)) === 'SettingsCtrl ,');
await ctrl(',');
await page.keyboard.press('Escape');
check('over an open menu Esc closes the settings first', !(await isOpen()) && !!(await page.$('.app-menu')));
await page.$eval('.app-menu [data-command=settings]', (e) => e.click());
await wait(100);
check('and opens from there', await isOpen());
await page.mouse.click(700, 850);
check('a click beside it closes it', !(await isOpen()));
await ctrl('k');
await page.keyboard.type('settings');
await page.keyboard.press('Enter');
await wait(150);
check('the command list has it', await isOpen());

console.log('what it sets');
await page.click('[data-testid=setting-planes]');
await page.click('[data-testid=setting-snaps]');
await page.select('[data-testid=setting-display]', 'wireframe');
await wait(100);
check('each counts at once', await page.evaluate(() => window.schmishape.view.renderer.displayMode === 'wireframe' && localStorage.getItem('schmishape.snapping') === 'off' && [1, 2, 3].every((p) => JSON.parse(localStorage.getItem('schmishape.hidden-geometry')).includes(p))));
await page.select('[data-testid=setting-display]', 'shaded');
await page.click('[data-testid=setting-snaps]');
await page.click('[data-testid=setting-shortcuts]');
await wait(150);
check('it leads to the shortcuts, which name its key', !(await isOpen()) && (await page.$eval('[data-testid=shortcuts]', (e) => e.textContent)).includes('Ctrl ,Settings'));
await page.keyboard.press('Escape');

console.log('dark');
const spot = [1400, 360];
check('the view is light', light(await pixel(...spot)), (await pixel(...spot)).join());
await choose('dark');
check('Dark is dark at once', (await theme()) === 'dark' && await page.$eval('.settings', (e) => getComputedStyle(e).backgroundColor) === 'rgb(33, 37, 40)');
await shot('t02-settings-dark');
await page.keyboard.press('Escape');
await wait(200);
check('the view’s own ground too', dark(await pixel(...spot)), (await pixel(...spot)).join());
await shot('t03-dark');
await readable('the panels in dark');
let c = await colorOf((await run('look', { size: [400, 300] })).image, 0.01, 0.99);
check('and the picture Claude gets', dark(c), c.join());
await page.evaluateOnNewDocument(() => { new MutationObserver((_, o) => { if (document.body) { window.__first = document.documentElement.dataset.theme; o.disconnect(); } }).observe(document, { childList: true, subtree: true }); });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.schmishape?.engine && window.schmishape.doc.features.length === 1);
await settle(600);
check('it’s kept over a reload, from the first moment', (await theme()) === 'dark' && (await page.evaluate(() => window.__first)) === 'dark' && dark(await pixel(...spot)));
await choose('light');
await system('dark');
check('Light stays light on a dark computer', (await theme()) === 'light');
await choose('auto');
await page.keyboard.press('Escape');
await wait(200);
check('Automatic goes by the computer', (await theme()) === 'dark' && dark(await pixel(...spot)));
await system('light');
check('and follows it when it changes', (await theme()) === 'light' && light(await pixel(...spot)), (await pixel(...spot)).join());
await system('dark');
check('either way', (await theme()) === 'dark' && dark(await pixel(...spot)));

console.log('in a sketch');
await run('feature_add', { name: 'Lines', feature: { type: 'constrained_sketch', plane: { origin: [0, 0, 20] }, sketch: { format: 'coreshape-sketch', version: 1, entities: [{ id: 1, type: 'line', start: [10, 10], end: [50, 10] }, { id: 2, type: 'circle', center: [30, 25], radius: 8 }], constraints: [{ id: 1, type: 'horizontal', a: '1' }, { id: 2, type: 'distance', a: '1', value: 40 }] } } });
await settle();
await t.edit(2);
const tool = () => page.evaluate(() => window.schmishape.session()?.tool[0]());
await page.keyboard.press('l');
await ctrl(',');
await page.keyboard.press('c');
check('it opens there too, and tools don’t change behind it', await isOpen() && (await tool()) === 'line', await tool());
await page.keyboard.press('Escape');
check('Esc leaves the sketch as it is', !(await isOpen()) && (await tool()) === 'line');
await shot('t04-sketch');
await readable('a sketch’s tools');
await page.$eval('.btn.primary', (e) => e.click());
await settle(500);

console.log('dialogs, notes and errors');
await run('feature_add', { name: 'Too round', feature: { type: 'fillet', edges: 'all', radius: 2 } });
await settle();
await t.edit(3);
await page.evaluate(() => window.schmishape.dialogSetValue('radius', '500'));
await settle(700);
await page.evaluate(() => { window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason: new Error('Made up, to see how it’s said.') })); });
await wait(300);
await shot('t05-errors');
check('an error is said', !!(await page.$('.toast.error')));
await readable('a dialog and what went wrong');
await page.keyboard.press('Escape');
await settle(400);

console.log('variants');
await run('shared_variables', { set: { wide: 30 } });
await run('feature_add', { name: 'Bar', feature: box('wide', 10, 10, [100, 0, 0]) });
await settle(500);
await page.evaluate(() => { const s = window.schmishape; s.preview.openPreview(); s.preview.addRow('wide'); s.variants.setSeconds(20); });
await wait(200);
await page.click('[data-testid=variants-toggle]');
await wait(150);
await page.click('[data-testid=variants-find]');
await page.waitForFunction(() => !window.schmishape.preview.searching() && document.querySelectorAll('.variant-picture img').length > 1, { timeout: 120000, polling: 100 });
await settle(500);
const cards = async () => { const all = await page.$$eval('.variant-picture img', (l) => l.map((e) => e.src)); return Promise.all(all.map((x) => colorOf(x, 0.01, 0.01))); };
const night = await cards();
check('their pictures are dark', night.length > 1 && night.every(dark), JSON.stringify(night));
await shot('t06-variants');
await readable('the variants');
await choose('light');
await wait(400);
const day = await cards();
check('and come again in light', day.length === night.length && day.every(light), JSON.stringify(day));
await readable('the variants in light');
await choose('dark');
await page.keyboard.press('Escape');
await page.keyboard.press('Escape');
await settle(300);

console.log('a drawing');
await page.$eval('[data-testid=tab-insert]', (e) => e.click());
await wait(100);
await page.$eval('.menu [data-command="tab.drawing"]', (e) => e.click());
await page.waitForSelector('[data-testid=drawing-sheet]', { timeout: 30000 });
await page.waitForFunction(() => !window.schmishape.drawing.drawingBusy());
await settle(600);
const sheet = await page.$eval('[data-testid=drawing-sheet]', (e) => { const r = e.getBoundingClientRect(); return [r.x, r.y]; });
check('the sheet stays white', (await pixel(sheet[0] + 8, sheet[1] + 8)).join() === '255,255,255', (await pixel(sheet[0] + 8, sheet[1] + 8)).join());
check('on a dark desk', dark(await pixel(sheet[0] - 12, sheet[1] + 200)), (await pixel(sheet[0] - 12, sheet[1] + 200)).join());
c = await colorOf((await run('look')).image, 0.005, 0.005);
check('and Claude’s picture of it is on paper as well', light(c), c.join());
await shot('t07-drawing');
await readable('the drawing’s panels');
await t.done();
