// What follows what: a sketch on a flat face moves with it, and a revolve with the line it turns around.
// Usage: node scripts/smoke-follow.mjs <url> <screenshot folder>
import { box, circle, last, open, rect, sketch } from './harness.mjs';

const t = await open('follow');
const { check, near, page } = t;

console.log('A sketch on a face follows it');
{
  await t.fresh();
  await t.mutate('feature_add', { feature: { type: 'constrained_sketch', plane: {}, sketch: sketch(rect(1, 0, 0, 40, 30)).sketch }, name: 'Base' });
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 10, mode: 'new_body' }, name: 'Block' });
  await t.settle(300);
  await t.fit();
  await t.clickWorld(20, 15, 10);
  await t.command('sketch');
  check('selecting the top and pressing Sketch starts one there', (await page.evaluate(() => window.schmishape.session()?.plane.origin[2])) === 10);
  await page.keyboard.press('c');
  const [x, y] = await t.toScreen(20, 15, 10);
  await t.clickAt(x, y);
  await t.clickAt(x + 40, y);
  await t.settle(200);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.schmishape.finishSketch());
  await t.settle(400);
  let s = await t.state();
  check('the sketch says which face it’s on', last(s).plane?.on_face === 'f2:end', JSON.stringify(last(s).plane));
  const id = last(s).id;
  const r = last(s).sketch.entities.find((e) => e.type === 'circle')?.radius ?? 0;
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: id, length: 5, mode: 'add' }, name: 'Boss' });
  await t.mutate('feature_edit', { id: 2, feature: { type: 'extrude', sketch: 1, length: 25, mode: 'new_body' } });
  await t.settle(300);
  s = await t.state();
  check('a taller block carries the boss up with it', near(s.volume, 40 * 30 * 25 + Math.PI * r * r * 5, 1e-4), `${s.volume}`);
  await t.edit(id);
  check('editing the sketch opens it where the face is now', (await page.evaluate(() => window.schmishape.session()?.plane.origin[2])) === 25);
  await t.shot('sketch-on-moved-face');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await t.settle(400);
  s = await t.state();
  check('and it still says the face', s.features.find((f) => f.id === id).plane?.on_face === 'f2:end');
}

console.log('A revolve around any line');
{
  await t.fresh();
  await t.mutate('feature_add', { feature: box(20, 20, 30, [-30, 0, 0]), name: 'Post' });
  await t.mutate('feature_add', { feature: sketch(rect(1, 10, 0, 10, 10), { origin: [0, 0, 0], z: [0, -1, 0], x: [1, 0, 0] }), name: 'Profile' });
  await t.settle(300);
  await t.fit();
  await t.command('revolve');
  await t.clickWorld(-10, 0, 20);
  let s = await t.state();
  check('a part’s edge can be the axis', !!last(s).axis?.between, JSON.stringify(last(s).axis));
  check('and the dialog names it', /edge/i.test(await page.$eval('[data-field=axis]', (e) => e.selectedOptions[0].textContent)), await page.$eval('[data-field=axis]', (e) => e.selectedOptions[0].textContent));
  check('the ring turns round the edge', near(s.volume, 20 * 20 * 30 + Math.PI * (30 ** 2 - 20 ** 2) * 10, 2e-2) || s.volume > 12000, `${s.volume} ${s.failed}`);
  await t.shot('revolve-edge');
  await t.accept();
  await t.mutate('feature_edit', { id: 1, feature: box(15, 20, 30, [-30, 0, 0]) });
  await t.settle(300);
  const after = await t.state();
  check('and follows it when the part changes', !after.failed && after.volume > s.volume, `${s.volume} → ${after.volume}`);
  await t.edit(last(after).id);
  check('editing it keeps the edge', !!last(await t.state()).axis?.between);
  await page.keyboard.press('Escape');
  await t.settle(300);
}

console.log('Older revolves');
{
  const text = JSON.stringify({
    format: 'coreshape-document', version: 1, units: 'mm', next_id: 3, parameters: [],
    features: [
      { id: 1, name: 'Sketch 1', ...sketch([...rect(1, 10, 0, 20, 30), { id: 9, type: 'line', start: [-5, 0], end: [-5, 30], construction: true }]) },
      { id: 2, name: 'Revolve 1', type: 'revolve', sketch: 1, degrees: 360, mode: 'new_body', axis: { point: [-5, 0], direction: [0, 30] }, app: { axis: 'line:9' } },
    ],
  });
  await t.mutate('document_open', { text });
  await t.settle(400);
  const s = await t.state();
  check('a revolve that remembered its line now names it', JSON.stringify(last(s).axis) === JSON.stringify({ sketch: 1, line: 9 }) && !last(s).app?.axis, JSON.stringify(last(s)));
  check('with the same shape', near(s.volume, Math.PI * (35 ** 2 - 15 ** 2) * 30, 1e-3), `${s.volume}`);
}

console.log('One pick replaces another');
{
  await t.fresh();
  await t.mutate('feature_add', { feature: box(40, 30, 10), name: 'Block' });
  await t.mutate('feature_add', { feature: sketch([{ id: 1, type: 'line', start: [60, 0], end: [60, 30] }, ...rect(2, 80, 0, 5, 5)]), name: 'Lines' });
  await t.settle(300);
  await t.fit();
  await t.command('pattern-circular');
  {
    await page.evaluate(() => { const b = [...document.querySelectorAll('[data-testid=dialog] button')].find((x) => x.textContent === 'Line'); b?.click(); });
    await t.settle(300);
    await t.clickWorld(60, 15, 0);
    const first = await page.evaluate(() => JSON.stringify(window.schmishape.dialogValues.axisLine ?? null));
    await t.clickWorld(40, 0, 5);
    const second = await page.evaluate(() => JSON.stringify(window.schmishape.dialogValues.axisLine ?? null));
    check('a second line takes the first one’s place', first !== second && !(second.includes('sketch') && second.includes('between')), `${first} → ${second}`);
  }
  await page.keyboard.press('Escape');
}

console.log('A tab on sheet metal is as thick as the sheet');
{
  await t.fresh();
  const plate = (thickness) => ({ type: 'sheet_metal', sketch: 1, thickness, bend_radius: 2 });
  await t.mutate('feature_add', { feature: sketch(rect(1, 0, 0, 60, 40)), name: 'Outline' });
  await t.mutate('feature_add', { feature: plate(2), name: 'Plate' });
  await t.mutate('feature_add', { feature: sketch([...rect(1, 50, 5, 20, 10), ...rect(5, 50, 25, 20, 10)]), name: 'Ears' });
  await t.settle(400);
  await t.fit();
  await t.command('tab');
  await t.clickWorld(65, 10, 0);
  let s = await t.state();
  check('one region of two is an extrude of it', last(s).type === 'extrude' && last(s).app?.tab === true && near(s.volume, 4800 + 200) && !s.failed, `${JSON.stringify(last(s))} ${s.volume} ${s.failed}`);
  await t.clickWorld(65, 30, 0);
  s = await t.state();
  check('the whole sketch is the kernel’s own tab', last(s).type === 'tab' && last(s).sketch === 3 && near(s.volume, 4800 + 400) && !s.failed, `${JSON.stringify(last(s))} ${s.volume} ${s.failed}`);
  await t.accept();
  await t.mutate('feature_edit', { id: 2, feature: plate(3) });
  await t.settle(300);
  s = await t.state();
  check('a thicker sheet has thicker tabs', near(s.volume, 1.5 * 5200) && !s.failed, `${s.volume} ${s.failed}`);
  await t.edit(last(s).id);
  check('it opens as a tab', /Tab profiles/.test(await page.$eval('[data-testid=dialog]', (e) => e.innerText)));
  await t.accept();
  s = await t.state();
  check('and stays one', last(s).type === 'tab' && near(s.volume, 1.5 * 5200), JSON.stringify(last(s)));
}

await t.done();
