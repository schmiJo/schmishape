// What the kernel built from large imports, kept between visits: storing it, finding it, and letting go of it.
// Usage: node scripts/smoke-built.mjs <url> <screenshot folder>
import { open } from './harness.mjs';

const t = await open('built');
const { check, page } = t;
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

await t.done();
