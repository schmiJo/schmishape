// The columns of the lists of variables: name, expression and what it comes to, shared out by dragging the lines between
// them, in the sidebar and in a list made large. Usage: node scripts/smoke-columns.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('columns');
const { page, check, settle, shot } = t;
const near = (name, a, b, by) => check(name, Math.abs(a - b) <= by, `${a}, not ${b}`);
const tool = (name, args) => page.evaluate(async (n, a) => { const r = await window.schmishape.runTool(n, a); if (r.isError) throw new Error(r.content[0].text); }, name, args);
await tool('feature_add', { name: 'Block', feature: box(40, 30, 20) });
await tool('shared_variables', { set: { grip_l: 150, path_r: 212.5 } });
for (const [n, v] of [['ratio_low', 1.22], ['house_front', 48], ['s1', 'grip_l * 0.0457'], ['y1', 'path_r * (1 - cos(s1)) + grip_l * 0.01'], ['z1', '-path_r * sin(s1) / 3']]) await page.evaluate((n, v) => window.schmishape.variables.addVariable('own', n, v), n, v);
await page.evaluate(() => window.schmishape.variables.addFolder('own', { around: 'z1' }));
await page.keyboard.press('Enter');
await settle(300);
const cells = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.panel[aria-label=Variables] [data-variable]')].map((r) => {
  const box = (q) => { const b = r.querySelector(q)?.getBoundingClientRect(); return b && { x: b.x, r: b.right, w: b.width }; };
  return [r.dataset.variable, { row: r.getBoundingClientRect().width, name: box('.variable-head'), typed: box('.variable-value'), worth: box('.variable-computed') }];
})));
const grip = (which) => page.$eval(`.panel[aria-label=Variables] [data-column=${which}]`, (e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + 8 }; });
const drag = async (which, by) => { const g = await grip(which); await page.mouse.move(g.x, g.y); await page.mouse.down(); await page.mouse.move(g.x + by, g.y, { steps: 5 }); await page.mouse.up(); await settle(100); };
const lined = (c) => new Set(Object.values(c).map((x) => Math.round(x.typed.x))).size === 1 && new Set(Object.values(c).filter((x) => x.worth).map((x) => Math.round(x.worth.x))).size === 1;

console.log('in the sidebar');
let c = await cells();
check('the columns line up, in a folder too', lined(c), JSON.stringify(c));
near('a plain number ends where what the others come to does', c.ratio_low.typed.r, c.s1.worth.r, 1);
near('the line is between them', (await grip('name')).x, c.s1.name.r + 2, 2);
await shot('narrow');
await page.hover('[data-variable=y1] .variable-name');
await settle(150);
const over = await cells();
check('pointing at a row moves none of them', JSON.stringify(over.y1) === JSON.stringify(c.y1), JSON.stringify([c.y1, over.y1]));
check('and offers its tools', await page.$eval('[data-variable=y1] .variable-uses', (e) => e.getBoundingClientRect().width) > 10);

console.log('made large');
await page.evaluate(() => { const e = document.querySelector('.panel[aria-label=Variables] > h2').getBoundingClientRect(); window.__at = [e.x + 40, e.y + 12]; });
const [x, y] = await page.evaluate(() => window.__at);
await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(500, 250, { steps: 6 }); await page.mouse.up(); await settle(200);
const p = await page.$eval('.panel[aria-label=Variables]', (e) => { const b = e.getBoundingClientRect(); return { r: b.right, b: b.bottom }; });
await page.mouse.move(p.r - 4, p.b - 4); await page.mouse.down(); await page.mouse.move(p.r + 280, p.b + 60, { steps: 5 }); await page.mouse.up(); await settle(200);
const big = await cells();
check('the expression gets its part of the room', big.y1.typed.w > c.y1.typed.w + 80 && big.y1.name.w > c.y1.name.w && lined(big), JSON.stringify([c.y1, big.y1]));
await drag('name', -80);
let d = await cells();
near('dragging the line gives the expression more', d.y1.typed.w, big.y1.typed.w + 80, 2);
near('and the name less', d.y1.name.w, big.y1.name.w - 80, 2);
await shot('large');
await drag('worth', -40);
near('the other line widens what it comes to', (await cells()).y1.worth.w, d.y1.worth.w + 40, 2);
await drag('name', 2000);
c = await cells();
check('neither can push the expression away', c.y1.typed.w > 40 && c.y1.worth.w > d.y1.worth.w, JSON.stringify(c.y1));
const g = await grip('name');
await page.mouse.click(g.x, g.y, { count: 2 });
await settle(100);
near('a double-click puts it back', (await cells()).y1.name.w, big.y1.name.w, 2);
check('it’s kept', JSON.parse(await page.evaluate(() => localStorage.getItem('schmishape.variable-columns'))).worth > 0.25);

console.log('choosing one to preview');
await page.click('[data-testid=preview-own]');
await page.click('[data-testid=preview-add]');
await page.waitForSelector('[data-testid=variable-pick]');
await shot('pick');
check('each shows its expression and what it comes to', await page.$eval('[data-pick=s1]', (e) => e.textContent) === 's1grip_l * 0.04576.855', await page.$eval('[data-pick=s1]', (e) => e.textContent));
await page.keyboard.type('hou');
check('typing narrows them', (await page.$$('[data-pick]')).length === 1);
await page.keyboard.press('Enter');
await settle(300);
check('Enter takes the one marked', !(await page.$('[data-testid=variable-pick]')) && await page.evaluate(() => window.schmishape.preview.rows().map((r) => r.name).join()) === 'house_front');
await page.click('[data-testid=preview-add]');
await page.keyboard.press('ArrowDown');
const marked = await page.$eval('[data-pick].on', (e) => e.dataset.pick);
await page.click('[data-pick=grip_l]');
await settle(300);
check('and so does a click, and the arrows move the mark', marked !== 'ratio_low' && await page.evaluate(() => window.schmishape.preview.rows().length) === 2, marked);
await shot('two');
await t.done();
