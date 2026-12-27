// The person's own shortcuts: setting them in the settings with the keyboard, in a part, a sketch and an assembly, clashes,
// keys that can't be taken, putting them back, and all of it kept. Usage: node scripts/smoke-shortcuts.mjs [url] [screenshot dir]
import { box, open } from './harness.mjs';

const t = await open('shortcuts');
const { page, check, settle, shot, wait, mutate } = t;
const KEPT = 'schmishape.shortcuts';
const press = async (...keys) => {
  const last = keys.pop();
  for (const k of keys) await page.keyboard.down(k);
  await page.keyboard.press(last);
  for (const k of keys.reverse()) await page.keyboard.up(k);
  await wait(60);
};
const has = async (sel) => !!(await page.$(sel));
const words = (sel) => page.$eval(sel, (e) => e.textContent.trim()).catch(() => null);
const row = (id) => `[data-shortcut="${id}"]`;
const keysOf = (id) => page.$$eval(`${row(id)} .key-keys`, (l) => l.map((e) => e.textContent).join(', '));
const kept = () => page.evaluate((k) => localStorage.getItem(k), KEPT);
const openPage = async () => {
  if (!(await has('[data-testid=settings]'))) await press('Control', ',');
  if (!(await has('[data-testid=keys-list]'))) await page.click('[data-settings-page=shortcuts]');
  await page.waitForSelector('[data-testid=keys-list]');
};
const closePage = async () => { for (let i = 0; i < 3 && await has('[data-testid=settings]'); i++) await press('Escape'); };
const click = async (sel, i = 0) => {
  await page.evaluate((s, n) => document.querySelectorAll(s)[n].scrollIntoView({ block: 'center' }), sel, i);
  const b = await (await page.$$(sel))[i].boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await wait(60);
};
/** Clicks a shortcut's keys, or its + if it has none. */
const ask = async (id) => click(await has(`${row(id)} .key-keys`) ? `${row(id)} .key-keys` : `${row(id)} .key-more`);
const set = async (id, ...keys) => { await ask(id); await press(...keys); };
const tip = async (sel) => {
  await page.mouse.move(720, 60);
  await wait(60);
  await page.hover(sel);
  const e = await page.waitForSelector('.tooltip', { timeout: 4000 }).catch(() => null);
  return e && page.$eval('.tooltip', (x) => x.querySelector('kbd')?.textContent ?? '');
};
const listed = async () => { await press('?'); const all = await page.$$eval('.shortcut', (l) => l.map((e) => `${e.querySelector('kbd').textContent}: ${e.querySelector('span').textContent}`)); await press('Escape'); return all; };
const dialog = () => words('.dock .dialog h2, .dock [data-testid=dialog] h2').then((x) => x ?? page.$$eval('.dock *', (l) => l.find((e) => /^H[23]$/.test(e.tagName))?.textContent ?? null));
const inSketch = () => page.evaluate(() => !!window.schmishape.session());
const tool = () => page.evaluate(() => window.schmishape.session()?.tool[0]() ?? null);

console.log('the defaults');
const clashes = await page.evaluate(() => {
  const s = window.schmishape.shortcuts, all = s.shortcuts(), out = [];
  for (const a of all) {
    if (a.keys.join() !== s.allKeysOf(a.id).join()) out.push(`${a.id} has ${s.allKeysOf(a.id)}`);
    for (const b of all) if (a.id < b.id && a.in.some((p) => b.in.includes(p))) for (const k of a.keys) if (b.keys.includes(k)) out.push(`${k}: ${a.id}, ${b.id}`);
  }
  return { out, n: all.length, ids: new Set(all.map((x) => x.id)).size };
});
check('no two clash in one place', clashes.out.length === 0 && clashes.n > 120 && clashes.ids === clashes.n, clashes.out.join('; ') || `${clashes.n} shortcuts`);

console.log('in a part');
await mutate('feature_add', { name: 'Block', feature: box(40, 30, 20) });
await settle(300);
await openPage();
check('nothing to put back yet', await page.$eval('[data-testid=keys-reset]', (e) => e.disabled) && !(await has('.key-back')));
await ask('fillet');
check('a click on the keys waits for new ones', (await words('[data-testid=key-wait]')) === 'Press the keys');
await page.keyboard.down('Control');
await wait(40);
check('and shows what’s held', (await words('[data-testid=key-wait]')) === 'Ctrl');
await page.keyboard.up('Control');
await press('Escape');
check('Esc leaves it as it was, and the settings open', (await keysOf('fillet')) === 'Shift F' && await has('[data-testid=settings]') && !(await has('[data-testid=key-wait]')));
await set('fillet', 'Control', 'j');
check('the new keys are there at once, with a way back', (await keysOf('fillet')) === 'Ctrl J' && await has(`${row('fillet')} .key-back`));
await set('chamfer', 'k');
check('one without a key takes one', (await keysOf('chamfer')) === 'K');
await shot('changed');
await closePage();
await press('Shift', 'f');
check('the old key does nothing', !(await dialog()), await dialog());
await press('Control', 'j');
await settle(200);
check('the new one works', /Fillet/.test(await dialog()), await dialog());
await press('Escape');
await settle(200);
await press('k');
await settle(200);
check('and so does the one that had none', /Chamfer/.test(await dialog()), await dialog());
await press('Escape');
await settle(200);
check('the tooltip shows it', (await tip('[data-command=fillet]')) === 'Ctrl J', await tip('[data-command=fillet]'));
let list = await listed();
check('the list of shortcuts too', list.includes('Ctrl J: Fillet') && list.includes('K: Chamfer') && !list.includes('Shift F: Fillet'));
await press('Control', 'k');
await page.keyboard.type('fillet');
await wait(80);
check('and the search', (await page.$$eval('[data-testid=palette] [role=option]', (l) => l[0].querySelector('kbd')?.textContent)) === 'Ctrl J', await page.$$eval('[data-testid=palette] [role=option]', (l) => l[0].textContent.trim()));
await press('Escape');

console.log('fields');
await page.click('[aria-label="Filter features"]');
await page.keyboard.type('kkf');
check('a letter typed in a field stays a letter', (await page.$eval('[aria-label="Filter features"]', (e) => e.value)) === 'kkf' && !(await dialog()));
await page.$eval('[aria-label="Filter features"]', (e) => { e.value = ''; e.dispatchEvent(new InputEvent('input', { bubbles: true })); e.blur(); });

console.log('clashes');
await openPage();
await set('fillet', 'Shift', 'e');
check('it says what has the keys', (await words(`${row('fillet')} .key-says`))?.startsWith('Extrude has Shift E now.'), await words(`${row('fillet')} .key-says`));
await shot('clash');
await press('Escape');
check('and leaves them alone unless told', (await keysOf('fillet')) === 'Ctrl J' && (await keysOf('extrude')) === 'Shift E');
await set('fillet', 'Shift', 'e');
await click('[data-testid=key-take]');
check('taking over gives them to the one', (await keysOf('fillet')) === 'Shift E' && (await keysOf('extrude')) === '');
await closePage();
await press('Shift', 'e');
await settle(200);
check('which they then start', /Fillet/.test(await dialog()), await dialog());
await press('Escape');
await settle(200);
await openPage();
await click(`${row('extrude')} .key-back`);
check('the other’s default asks before it’s taken back', (await words(`${row('extrude')} .key-says`))?.startsWith('Fillet has Shift E now.'));
await press('Enter');
check('and Enter says yes', (await keysOf('extrude')) === 'Shift E' && (await keysOf('fillet')) === '');
await click(`${row('fillet')} .key-back`);
check('the arrow puts the default back, and goes', (await keysOf('fillet')) === 'Shift F' && !(await has(`${row('fillet')} .key-back`)));
await set('tool.arc', 'm');
check('of two places it says which', (await words(`${row('tool.arc')} .key-says`))?.startsWith('Trim has M now.'), await words(`${row('tool.arc')} .key-says`));
await press('Escape');
await set('claude', 'm');
const both = await words(`${row('claude')} .key-says`);
check('and names all that have them', /Trim in a sketch/.test(both) && /Fastened mate in an assembly/.test(both), both);
await press('Escape');
await set('chamfer', 'l');
check('a key of a sketch is free in a part', (await keysOf('chamfer')) === 'L' && (await keysOf('tool.line')) === 'L');

console.log('keys that stay');
const REFUSED = [['Enter'], ['Tab'], ['Delete'], ['ArrowUp'], ['Control', 'w'], ['Control', 't'], ['Control', 'c'], ['F5'], ['Home']];
await ask('shell');
for (const keys of REFUSED) {
  await press(...keys);
  const why = await words(`${row('shell')} .key-says`);
  check(`${keys.join(' ')} is refused, and why`, !!why && (await keysOf('shell')) === '', why);
}
await shot('refused');
await press('Backspace');
check('Backspace with nothing to take away ends it', !(await has('[data-testid=key-wait]')) && (await keysOf('shell')) === '');
await set('tool.slot', '5');
check('a digit isn’t for a sketch', /size/.test(await words(`${row('tool.slot')} .key-says`)));
await press('Escape');
await ask('shell');
await press('Control', ',');
check('the settings’ own key only says whose it is', /Settings has Ctrl ,/.test(await words(`${row('shell')} .key-says`)) && await has('[data-testid=settings]'));
await press('Control', 'k');
check('and the search stays closed', !(await has('[data-testid=palette]')) && /Search commands has/.test(await words(`${row('shell')} .key-says`)));
await press('Control', 'Space');
check('and so does the one for tabs', !(await has('[data-testid=tab-finder]')) && /Go to a tab has/.test(await words(`${row('shell')} .key-says`)));
await page.mouse.click(720, 40);
await wait(60);
if (!(await has('[data-testid=settings]'))) await openPage();

console.log('taking away');
await ask('revolve');
await press('Backspace');
check('Backspace takes a shortcut away', (await keysOf('revolve')) === '');
await page.hover(`${row('sketch')} .key-keys`);
await click(`${row('sketch')} .key-less`);
check('and so does its ×', (await keysOf('sketch')) === '');
await closePage();
await press('Shift', 's');
await settle(150);
check('its old key does nothing', !(await page.evaluate(() => document.body.innerText.includes('Click a plane'))) && !(await inSketch()));

console.log('in a sketch');
await openPage();
await set('tool.line', 'w');
await set('tool.slot', 'Shift', 'k');
await set('constraint.equal', 'Control', 'e');
await closePage();
const plane = await t.toScreen(0, -48, 0);
await page.evaluate(() => window.schmishape.setSelection({ faces: [], edges: [] }));
await page.evaluate(() => document.querySelector('[data-command=sketch]').click());
await settle(200);
await page.$$eval('.sidebar .geo-row', (l) => l.find((e) => e.textContent.trim() === 'Top').click());
await page.waitForFunction(() => window.schmishape.session(), { timeout: 8000 });
await settle(500);
await press('Escape');
await press('l');
check('the old key of Line does nothing', (await tool()) !== 'line', await tool());
await press('w');
check('the new one draws lines', (await tool()) === 'line', await tool());
check('its tooltip says so', (await tip('[data-tool=line]')) === 'W');
await press('Shift', 'k');
check('a tool without a key has one now', (await tool()) === 'slot', await tool());
await press('Control', 'e');
check('a constraint works with Ctrl', (await page.evaluate(() => window.schmishape.session().constraintTool[0]())) === 'equal');
await page.evaluate(() => document.activeElement?.blur());
check('snapping’s tooltip has its key', (await tip('[data-testid=snap-toggle]')) === 'J');
await shot('sketch');
await press('Escape');
await press('Escape');
if (await inSketch()) await press('Control', 'Enter');
await settle(300);
check('Ctrl Enter still finishes it', !(await inSketch()));

console.log('in an assembly');
await openPage();
await set('asm.insert', 'g');
// As a German keyboard sends it, which puppeteer doesn't have.
const umlaut = () => page.evaluate(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ö', code: 'Semicolon', bubbles: true, cancelable: true })); });
await ask('zoom.out');
await umlaut();
await wait(60);
check('an umlaut can be a shortcut', (await keysOf('zoom.out')) === 'Ö', await keysOf('zoom.out'));
await closePage();
await page.evaluate(() => window.schmishape.runTool('tab_new', { kind: 'assembly', name: 'A' }));
await settle(500);
await press('i');
check('the old key of Insert does nothing', !(await has('[data-testid=insert-dialog]')));
check('the hint names the new one', (await page.evaluate(() => document.body.innerText)).includes('Press G to insert'));
await press('g');
await settle(200);
check('the new one inserts', await has('[data-testid=insert-dialog]'));
await press('Escape');
await settle(150);
check('its tooltip says so', (await tip('[data-command="asm.insert"]')) === 'G');
const size = () => page.evaluate(() => window.schmishape.view.renderer.camera.halfH);
const wide = await size();
await umlaut();
check('and the umlaut zooms out', (await size()) > wide * 1.1);
await shot('assembly');

console.log('kept');
const before = await kept();
await page.reload();
await page.waitForFunction(() => window.schmishape?.engine && document.querySelector('[data-command="asm.insert"], [data-command=fillet]'), { timeout: 60000 });
await settle(800);
list = await listed();
check('after a reload they’re as they were', (await kept()) === before && list.includes('G: Insert parts') && list.includes('W: Line') && !list.some((x) => x.endsWith(': Revolve')));
const other = await t.browser.newPage();
await other.goto(t.url, { waitUntil: 'networkidle0' });
await other.waitForFunction(() => window.schmishape?.shortcuts);
await other.evaluate((k) => localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), 'asm.insert': ['Ctrl U'] })), KEPT);
await other.close();
await page.bringToFront();
await wait(200);
check('another window’s change counts here', (await page.evaluate(() => window.schmishape.shortcuts.keysOf('asm.insert'))) === 'Ctrl U');
await openPage();
await page.click('[data-testid=keys-reset]');
await wait(60);
check('one button puts all of them back', (await kept()) === null && (await keysOf('asm.insert')) === 'I' && !(await has('.key-back')));
await page.click('[data-testid=keys-again]');
await wait(60);
check('which can be undone', (await keysOf('asm.insert')) === 'Ctrl U' && !!(await kept()));
await page.click('[data-testid=keys-reset]');
await page.type('[data-testid=keys-search]', 'shift e');
await wait(60);
check('the search finds by keys', (await page.$$eval('.key-row .key-name', (l) => l.map((e) => e.textContent).join('; '))) === 'Extrude; Finish the sketch and extrude it', await page.$$eval('.key-row .key-name', (l) => l.map((e) => e.textContent).join('; ')));
await closePage();

console.log('what can’t be read');
for (const [what, text] of [
  ['no JSON', '{"fillet": ["Shift'], ['a list', '[1, 2]'], ['nothing', 'null'],
  ['odd entries', JSON.stringify({ nobody: ['Shift Q'], fillet: 'Shift Q', extrude: [7], hole: ['Esc'], shell: ['Bogus Q'], rib: ['Ctrl W'], loft: ['H', 'H'], draft: ['H'] })],
]) {
  await page.evaluate((k, v) => localStorage.setItem(k, v), KEPT, text);
  await page.reload();
  await page.waitForFunction(() => window.schmishape?.engine, { timeout: 60000 });
  await settle(500);
  const now = await page.evaluate(() => Object.fromEntries(['fillet', 'extrude', 'hole', 'shell', 'rib', 'loft', 'draft'].map((id) => [id, window.schmishape.shortcuts.allKeysOf(id).join()])));
  const fine = now.fillet === 'Shift F' && now.extrude === 'Shift E' && !now.hole && !now.shell && !now.rib && (what !== 'odd entries' || (now.loft === 'H' && !now.draft));
  check(`${what} leaves the rest as it should be`, fine && !(await has('.toast, .crashed')), JSON.stringify(now));
}
await page.evaluate((k) => localStorage.removeItem(k), KEPT);
await page.reload();
await page.waitForFunction(() => window.schmishape?.engine, { timeout: 60000 });
await settle(500);

console.log('from the list');
await press('?');
await page.click('[data-testid=shortcuts-change]');
await wait(100);
check('the list leads to where they’re changed', await has('[data-testid=keys-list]') && !(await has('[data-testid=shortcuts]')));
await closePage();
await t.done();
