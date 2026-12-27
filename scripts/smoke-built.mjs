// What the kernel built from large imports, kept between visits: storing it, finding it, and letting go of it.
// Usage: node scripts/smoke-built.mjs <url> <screenshot folder>
import { circle, open, rect, sketch } from './harness.mjs';

const t = await open('built');
const { check, near, page } = t;
// Bytes that don't compress, so sizes are what they seem, and that are the same each time for the same seed.
await page.evaluateOnNewDocument(() => {
  window.noise = (seed, n) => { const b = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; b[i] = x >>> 16; } return b; };
  window.all = async (texts, version) => { const out = []; for await (const e of window.schmishape.built.findBuilt(texts, version)) out.push(e); return out; };
  window.same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  window.poke = (key, change) => new Promise((resolve, reject) => {
    const r = indexedDB.open('schmishape-built');
    r.onerror = () => reject(r.error);
    r.onsuccess = () => {
      const tx = r.result.transaction('bytes', 'readwrite'), s = tx.objectStore('bytes'), g = s.get(key);
      g.onsuccess = () => {
        const next = change === 'cut' ? g.result.slice(0, g.result.size >> 1) : null;
        if (next) s.put(next, key); else s.delete(key);
      };
      tx.oncomplete = () => { r.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  });
});

await page.reload();
await page.waitForFunction(() => window.schmishape?.built);
await t.settle(300);

console.log('Keeping and finding');
{
  const r = await page.evaluate(async () => {
    const { built } = window.schmishape;
    const kept = [
      await built.keepBuilt({ key: 'a1', text: 'A', version: 1 }, noise(1, 300000)),
      await built.keepBuilt({ key: 'a2', text: 'A', version: 1 }, noise(2, 200000)),
      await built.keepBuilt({ key: 'b1', text: 'B', version: 1 }, noise(3, 100000)),
    ];
    const a = await all(['A', 'A'], 1);
    return { kept, keys: a.map((e) => e.key).sort(), bytes: same(a.find((e) => e.key === 'a1').bytes, noise(1, 300000)), none: (await all(['C'], 1)).length };
  });
  check('three entries are kept', r.kept.every(Boolean));
  check('a text imported twice gives both its entries, each once', r.keys.join() === 'a1,a2', r.keys.join());
  check('the bytes come back the same', r.bytes);
  check('a text nothing was kept of gives nothing', r.none === 0);
}

console.log('After a reload');
{
  await page.reload();
  await page.waitForFunction(() => window.schmishape?.built);
  await t.settle(300);
  const n = await page.evaluate(async () => (await all(['A', 'B'], 1)).length);
  check('they’re still there', n === 3, `${n}`);
}

console.log('What can’t be used');
{
  const r = await page.evaluate(async () => {
    const { built } = window.schmishape;
    const left = async () => (await built.listBuilt()).map((e) => e.key).sort().join();
    await poke('a1', 'cut');
    const cut = (await all(['A'], 1)).map((e) => e.key).join();
    const afterCut = await left();
    await poke('a2', 'gone');
    const gone = (await all(['A'], 1)).length;
    const afterGone = await left();
    const other = (await all(['B'], 2)).length;
    return { cut, afterCut, gone, afterGone, other, end: await left() };
  });
  check('an entry cut short is passed over, and the other still found', r.cut === 'a2', r.cut);
  check('and it’s let go of', r.afterCut === 'a2,b1', r.afterCut);
  check('one whose bytes are gone is let go of', r.gone === 0 && r.afterGone === 'b1', r.afterGone);
  check('so is one of another version', r.other === 0 && r.end === '', r.end);
}

console.log('Making room');
{
  const r = await page.evaluate(async () => {
    const { built } = window.schmishape;
    const pause = () => new Promise((r) => setTimeout(r, 5));
    const left = async () => (await built.listBuilt()).map((e) => e.key).sort().join();
    const room = 350000;
    for (const [i, k] of ['p', 'q', 'r'].entries()) { await built.keepBuilt({ key: k, text: k, version: 1 }, noise(i + 5, 100000), room); await pause(); }
    await all(['p'], 1);
    await pause();
    await built.keepBuilt({ key: 's', text: 's', version: 1 }, noise(9, 100000), room);
    const oldest = await left();
    const sizes = (await built.listBuilt()).map((e) => e.size);
    await built.keepBuilt({ key: 's', text: 's', version: 1 }, noise(10, 100000), room);
    const again = await left();
    const big = await built.keepBuilt({ key: 'big', text: 'big', version: 1 }, noise(11, 400000), room);
    const afterBig = await left();
    await built.keepBuilt({ key: 'n', text: 'n', version: 2 }, noise(12, 1000), room);
    return { sizes, oldest, again, big, afterBig, newer: await left() };
  });
  check('the bytes here are ones gzip can’t shrink', r.sizes.every((n) => n >= 100000), r.sizes.join());
  check('the one opened longest ago goes first', r.oldest === 'p,r,s', r.oldest);
  check('keeping one again replaces it and pushes nothing out', r.again === 'p,r,s', r.again);
  check('one too big for all the room isn’t kept, and the rest stay', r.big === false && r.afterBig === 'p,r,s', r.afterBig);
  check('a newer version clears out the older ones', r.newer === 'n', r.newer);
}

console.log('A large import, opened again');
{
  const clear = () => page.evaluate(async () => { const { built } = window.schmishape; await built.dropBuilt((await built.listBuilt()).map((e) => e.key)); });
  await clear();
  await t.fresh();
  await t.mutate('feature_add', { feature: sketch([...rect(1, 0, 0, 40, 30), circle(9, 20, 15, 6)]), name: 'Base' });
  await t.mutate('feature_add', { feature: { type: 'extrude', sketch: 1, length: 10, mode: 'new_body' }, name: 'Block' });
  // The model as a STEP file, made long enough with a comment to be worth keeping.
  await page.evaluate(async () => {
    const r = await window.schmishape.engine.call('export', { format: 'step' });
    const step = r.content.map((c) => c.text).find((x) => x?.includes('ISO-10303-21;'));
    window.__big = step.slice(step.indexOf('ISO-10303-21;')).replace('ISO-10303-21;', `ISO-10303-21;\n/*${' padding'.repeat(200000)}*/`);
  });
  await t.fresh();
  await page.evaluate(() => window.schmishape.mutate('feature_add', { feature: { type: 'import_step', text: window.__big, mode: 'new_body' }, name: 'Big' }));
  await t.settle(300);
  const count = () => page.evaluate(async () => (await window.schmishape.built.listBuilt()).length);
  const kept = async (n) => { for (let i = 0; i < 100 && (await count()) !== n; i++) await t.wait(100); return count(); };
  const sources = () => page.evaluate(async () => (await window.schmishape.engine.importSources()).map((s) => s.from).join());
  const look = () => page.evaluate(() => {
    const m = window.schmishape.mesh();
    // What finer meshes know a part by has the engine's own number, another after every reload.
    return { volume: window.schmishape.doc.solid?.volume, area: window.schmishape.doc.solid?.area, parts: JSON.stringify(m.parts.map(({ shape: _, ...p }) => p)), faces: m.faces, edges: m.edges, points: [...m.positions], indices: [...m.indices].join(), lines: m.segments.length };
  });
  const same = (a, b) => ['volume', 'area', 'parts', 'faces', 'edges', 'indices', 'lines'].every((k) => a[k] === b[k]) && a.points.every((v, i) => Math.abs(v - b.points[i]) < 1e-4);
  const again = async () => { await page.reload(); await page.waitForFunction(() => window.schmishape?.doc.features.length === 1 && window.schmishape.mesh()?.faces, { timeout: 60000 }); await t.settle(300); };
  check('the import is built from its file, and kept once the app is idle', (await sources()) === 'built' && (await kept(1)) === 1, `${await sources()} ${await count()}`);
  const first = await look();
  check('it has the model', near(first.volume, (1200 - Math.PI * 36) * 10, 1e-6), `${first.volume}`);
  await again();
  check('after a reload it’s taken from what was kept', (await sources()) === 'saved', await sources());
  check('and it’s the same: size, parts, faces and what’s drawn', same(first, await look()));

  // The rest of the model builds on it as before.
  const face = await page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('faces_list')).text).find((f) => /plane/i.test(JSON.stringify(f)))?.name);
  await t.mutate('feature_add', { feature: { type: 'shell', thickness: 1, open: [face] }, name: 'Shell' });
  let s = await t.state();
  check('a feature on one of its faces builds', !s.failed && s.volume < first.volume, `${face} ${s.volume} ${s.steps.at(-1).error}`);
  await t.mutate('feature_delete', { id: 2 });

  // As a file from the disk has it, with the text inside.
  const from = await page.evaluate(async () => {
    const { engine, documentText, wholeText } = window.schmishape;
    const text = await wholeText(documentText());
    engine.stop();
    return { whole: !text.includes('"sha256"'), text };
  });
  await t.settle(500);
  await page.evaluate(async (text) => { const e = new window.schmishape.engine.constructor(); const r = await e.call('document_open', { text }); window.__file = { ok: r.ok, from: (await e.importSources()).map((x) => x.from).join() }; e.dispose(); }, from.text);
  const file = await page.evaluate(() => window.__file);
  check('a file with the import’s text inside opens from it too', from.whole && file.ok && file.from === 'saved', JSON.stringify(file));

  await page.evaluate(async () => { const [e] = await window.schmishape.built.listBuilt(); await poke(e.key, 'cut'); });
  await again();
  check('a damaged one is built from the file again', (await sources()) === 'built' && same(first, await look()), await sources());
  check('and kept again', (await kept(1)) === 1 && await page.evaluate(async () => (await all([(await window.schmishape.built.listBuilt())[0].text], (await window.schmishape.built.listBuilt())[0].version)).length === 1));

  // Bytes that unpack but aren't what the kernel wrote.
  await page.evaluate(async () => {
    const { built } = window.schmishape;
    const [e] = await built.listBuilt();
    const [{ bytes }] = await all([e.text], e.version);
    bytes[bytes.length >> 1] ^= 4;
    await built.keepBuilt(e, bytes);
  });
  await again();
  check('so is one the kernel refuses', (await sources()) === 'built' && same(first, await look()), await sources());
  await t.shot('import-again');

  // Nothing of one that failed.
  await t.fresh();
  await clear();
  await page.evaluate(() => window.schmishape.mutate('feature_add', { feature: { type: 'import_step', text: `ISO-10303-21;${' broken'.repeat(200000)}`, mode: 'new_body' }, name: 'Broken' }).catch(() => {}));
  await t.wait(2500);
  check('one that fails keeps nothing', (await count()) === 0, `${await count()}`);
}

await t.done();
