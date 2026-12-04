// Groups in an assembly: parts that keep where they are from each other and move as one, in drags and mates.
// Usage: node scripts/smoke-groups.mjs <url> <screenshot folder>
import { box, open } from './harness.mjs';

const t = await open('groups');
const { check, page } = t;
await t.mutate('feature_add', { feature: box(60, 60, 10), name: 'Plate' });
await t.mutate('feature_add', { feature: box(10, 10, 20, [100, 0, 0]), name: 'Post' });
await t.mutate('feature_add', { feature: box(10, 10, 10, [130, 0, 0]), name: 'Cap' });
await t.settle(400);
await page.evaluate(() => {
  const inst = (id, body, p, fixed = false) => ({ id, tab: 't1', body, number: 1, name: null, pose: { p, q: [0, 0, 0, 1] }, fixed, hidden: false });
  localStorage.setItem('schmishape.assembly.t2', JSON.stringify({ format: 'schmishape-assembly', version: 1, next: 9, mates: [], instances: [inst('i1', 'f1', [0, 0, 0], true), inst('i2', 'f2', [0, 0, 0]), inst('i3', 'f3', [-30, 0, 20])] }));
});
const openTab = async (name) => {
  const b = await page.$$eval('.tabbar .tab', (l, n) => { const r = l.find((x) => x.querySelector('.tab-name')?.textContent === n).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, name);
  await t.clickAt(...b);
  await t.settle(700);
};
await openTab('Assembly 1');
await page.waitForFunction(() => window.schmishape.assembly.asm().instances.length === 3);
await t.settle(500);
await t.fit();

const state = () => page.evaluate(() => {
  const a = window.schmishape.assembly, d = a.asm();
  return { at: Object.fromEntries(d.instances.map((i) => [i.id, i.pose])), groups: d.groups ?? [], mates: d.mates.length, dof: a.asmFreedom(), failures: [...a.mateFailures()], lit: window.schmishape.selection?.().faces.length };
});
/** Where the cap is as seen from the post: the same whatever the group does. */
const apart = (s) => {
  const [a, b] = [s.at.i2, s.at.i3];
  const d = b.p.map((v, i) => v - a.p[i]);
  const u = [-a.q[0], -a.q[1], -a.q[2]], w = a.q[3];
  const x = (m, n) => [m[1] * n[2] - m[2] * n[1], m[2] * n[0] - m[0] * n[2], m[0] * n[1] - m[1] * n[0]];
  const k = x(u, d).map((v) => 2 * v), c = x(u, k);
  return d.map((v, i) => v + w * k[i] + c[i]);
};
const still = (s) => apart(s).every((v, i) => Math.abs(v - [-30, 0, 20][i]) < 1e-3);

let s = await state();
check('two free parts can move 12 ways', s.dof === 12, String(s.dof));
check('there is nothing to group with one part selected', await page.$eval('[data-command="asm.group"]', (e) => e.disabled || e.getAttribute('aria-disabled') === 'true'));
await page.click('[data-instance=i2]');
await page.keyboard.down('Shift'); await page.click('[data-instance=i3]'); await page.keyboard.up('Shift');
await t.command('asm.group');
s = await state();
check('grouped, they move as one: 6 ways', s.groups.length === 1 && s.dof === 6, `${s.groups.length} ${s.dof}`);
check('it’s in the list, selected', (await page.$eval('[data-group]', (e) => [e.innerText.trim(), e.classList.contains('selected')].join())) === 'Group 1,true');
await t.shot('grouped');

console.log('dragging one takes the other');
const [x, y] = await t.toScreen(105, 5, 20);
await page.mouse.move(x, y); await t.wait(100);
await page.mouse.down();
for (let i = 1; i <= 8; i++) { await page.mouse.move(x - i * 12, y + i * 3); await t.wait(30); }
await page.mouse.up();
await t.settle(400);
s = await state();
check('the post moved', Math.hypot(...s.at.i2.p) > 5, JSON.stringify(s.at.i2.p));
check('and the cap with it', still(s), JSON.stringify(apart(s)));

console.log('a mate takes the group along');
const top = await page.evaluate(() => {
  const a = window.schmishape.assembly, spot = (id, z) => {
    const i = a.instanceById(id), part = a.partOf(i), f = part.faces.findIndex((x) => x && x.normal && Math.abs(x.normal[2] - z) < 1e-6);
    return { instance: id, connector: a.faceSpots(part, f)[0] };
  };
  a.startMate('fastened');
  const pick = ({ instance, connector: c }) => a.pickConnector({ instance, connector: { kind: c.kind, ref: c.ref, how: c.how, frame: c.frame } });
  pick(spot('i2', -1)); pick(spot('i1', 1));
  a.updateDraft({ flip: true });
  const error = a.mateDraft()?.error;
  a.acceptMate();
  return error;
});
await t.settle(400);
s = await state();
check('the post stands on the plate', !top && Math.abs(s.at.i2.p[2] - 10) < 1e-3 && s.dof === 0, `${top} ${JSON.stringify(s.at.i2)} ${s.dof}`);
check('with the cap still on it', still(s), JSON.stringify(apart(s)));
await t.shot('mated');

console.log('the menu');
const menu = async (what) => {
  await page.click('[data-group]', { button: 'right' });
  await t.wait(120);
  await page.evaluate((w) => [...document.querySelectorAll('.menu [role=menuitem], .menu button')].find((e) => e.innerText.startsWith(w)).click(), what);
  await t.settle(400);
};
await menu('Suppress');
s = await state();
check('suppressed, the cap is free again', s.dof === 6, String(s.dof));
await menu('Unsuppress');
await menu('Rename');
await page.keyboard.type('Pillar'); await page.keyboard.press('Enter');
await t.settle(300);
check('it renames', (await state()).groups[0].name === 'Pillar');
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.schmishape?.assembly?.asm().instances.length === 3, { timeout: 20000 });
await t.settle(800);
s = await state();
check('it’s there after a reload', s.groups[0]?.name === 'Pillar' && s.dof === 0 && still(s), `${s.groups[0]?.name} ${s.dof}`);
await page.click('[data-group]');
await page.keyboard.press('Delete');
await t.settle(400);
s = await state();
check('Delete ungroups and keeps the parts', !s.groups.length && Object.keys(s.at).length === 3 && s.dof === 6);
await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
await t.settle(400);
await page.evaluate(() => window.schmishape.assembly.deleteInstances(['i3']));
await t.settle(300);
check('a group of one goes by itself', !(await state()).groups.length);
await t.done();
