// A picture behind a sketch, to draw over: put in by button, drop and paste, moved, turned, sized and given its real scale
// with a hand that isn't exact, kept through undo, reopening, copying, files, versions and merging, and never in the way
// of the solid or the snaps. The pictures are drawn here. Usage: node scripts/smoke-picture.mjs [url] [outdir]
import { last, open } from './harness.mjs';

const t = await open('picture');
const { page, check, near, settle, wait } = t;
const app = (f, ...a) => page.evaluate(f, ...a);
/** A drawing of a plate with a cross at two known places: 600 pixels apart, 300 left and right of the middle. */
const draw = (type, w = 1000, h = 500, name = 'plate') => app(async (type, w, h, name) => {
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#1050d0'; g.fillRect(w * 0.1, h * 0.1, w * 0.8, h * 0.8);
  g.fillStyle = '#e02020'; g.fillRect(w * 0.1, h * 0.1, w * 0.2, h * 0.2);
  g.strokeStyle = '#ffffff'; g.lineWidth = 3;
  for (const x of [w / 2 - 300, w / 2 + 300]) { g.beginPath(); g.moveTo(x - 20, h / 2); g.lineTo(x + 20, h / 2); g.moveTo(x, h / 2 - 20); g.lineTo(x, h / 2 + 20); g.stroke(); }
  const b = await c.convertToBlob({ type });
  (window.__files ??= {})[name] = new File([b], `${name}.${type.split('/')[1]}`, { type });
  return b.size;
}, type, w, h, name);
const raw = (name, bytes, type) => app((n, b, type) => { (window.__files ??= {})[n] = new File([Uint8Array.from(b)], n, { type }); }, name, bytes, type);
const drop = (name, x, y) => app((n, x, y) => {
  const data = new DataTransfer();
  data.items.add(window.__files[n]);
  for (const type of ['dragover', 'drop']) document.querySelector('[data-testid=viewport]').dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, clientX: x, clientY: y }));
}, name, x, y);
const paste = (name) => app((n) => { const d = new DataTransfer(); d.items.add(window.__files[n]); document.body.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d })); }, name);
const pictures = () => app(() => JSON.parse(JSON.stringify(window.schmishape.session()?.links.pictures ?? Object.values(window.schmishape.doc.app?.sketch_links ?? {}).flatMap((l) => l.pictures ?? []))));
const count = (n) => page.waitForFunction((n) => (window.schmishape.session()?.links.pictures.length ?? -1) === n && !window.schmishape.session().pictures.reading[0](), { timeout: 60000, polling: 50 }, n);
const shown = () => page.waitForFunction(() => window.schmishape.view.renderer.pictures.ready(), { timeout: 60000, polling: 50 });
/** Where a place in a picture is on screen: from its middle, in its pixels, y up. */
const at = (p, x, y) => app((p, x, y) => {
  const s = window.schmishape.session(), b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), a = (p.angle * Math.PI) / 180, c = Math.cos(a) * p.scale, d = Math.sin(a) * p.scale;
  const q = s.screen([p.at[0] + c * x - d * y, p.at[1] + d * x + c * y]);
  return [q[0] + b.left, q[1] + b.top];
}, p, x, y);
/** Drags as a hand does: it starts a little off, wavers on the way and has its own idea of straight. */
const drag = async ([x, y], [u, v], off = 2) => {
  await page.mouse.move(x + off, y - off);
  await wait(30);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) { await page.mouse.move(x + off + ((u - x) * i) / 8 + (i < 8 ? (i % 3) - 1 : 0), y - off + ((v - y) * i) / 8 + (i < 8 ? (i % 2) * 2 - 1 : 0)); await wait(12); }
  await page.mouse.up();
  await wait(60);
};
const ctrl = async (key, shift = false) => { await page.keyboard.down('Control'); if (shift) await page.keyboard.down('Shift'); await page.keyboard.press(key); if (shift) await page.keyboard.up('Shift'); await page.keyboard.up('Control'); await settle(200); };
const field = async (id, text) => { await page.click(`[data-testid=${id}]`, { count: 3 }); await page.keyboard.type(text); await page.keyboard.press('Enter'); await wait(500); };
const toasts = () => app(() => [...document.querySelectorAll('.toast')].map((e) => e.innerText.replace(/\s+/g, ' ')).join(' | '));
/** The color of the view at a place on the page. */
const color = ([x, y]) => app((x, y) => {
  const r = window.schmishape.view.renderer, b = document.querySelector('[data-testid=viewport]').getBoundingClientRect(), c = r.drawn({}, 4000), k = c.width / b.width;
  return [...c.getContext('2d').getImageData(Math.round((x - b.left) * k), Math.round((y - b.top) * k), 1, 1).data].slice(0, 3);
}, x, y);
const top = async () => {
  await t.command('sketch');
  await page.$eval('[data-plane="1"]', (e) => e.click());
  await page.waitForFunction(() => window.schmishape.session(), { timeout: 8000 });
  await page.keyboard.press('n'); await settle(700);
};

console.log('put in');
await draw('image/png');
await drop('plate', 700, 400);
await wait(300);
check('dropped outside a sketch, it says what to do', /Open a sketch first/.test(await toasts()), await toasts());
await top();
await app(() => { window.showOpenFilePicker = async () => [{ getFile: async () => window.__files.plate }]; });
await page.click('[data-tool=picture]');
await count(1); await shown();
let [p] = await pictures();
check('chosen by the button, it’s in, with its shape, half see-through', p.w === 1000 && p.h === 500 && p.name === 'plate' && p.opacity === 0.5 && p.angle === 0, JSON.stringify(p));
const see = await color(await at(p, 0, 100)), blank = await color(await at(p, 60, 290));
check('it’s drawn on the plane', see[2] - see[0] > 60 && Math.abs(blank[2] - blank[0]) < 12, JSON.stringify([see, blank]));
const red = await color(await at(p, -350, 170)), blue = await color(await at(p, 350, -170));
check('the right way up', red[0] - red[2] > 60 && blue[2] - blue[0] > 60, JSON.stringify([red, blue]));

console.log('moved, sized and turned');
let was = p;
await drag(await at(p, 100, 50), (await at(p, 100, 50)).map((x, i) => x + [60, 35][i]));
[p] = await pictures();
const px = await app(() => window.schmishape.view.renderer.camera.worldPerPixel);
check('a drag moves it as far as the hand went', near(p.at[0] - was.at[0], 60 * px, 0.02) && near(p.at[1] - was.at[1], -35 * px, 0.02) && p.scale === was.scale, JSON.stringify([was.at, p.at, px]));
was = p;
const [cx, cy] = await at(p, 500, 250);
await drag([cx, cy], [cx - 100, cy + 50]);
[p] = await pictures();
const across = (q) => [q.at[0] - (q.w * q.scale) / 2, q.at[1] - (q.h * q.scale) / 2];
check('a corner sizes it, keeping its shape and the corner across', near(p.scale / was.scale, 1 - 100 * px / (was.w * was.scale), 0.01) && across(p).every((x, i) => near(x, across(was)[i], 1e-6)), JSON.stringify([was.scale, p.scale]));
was = p;
const knob = async (q) => { const [a, b] = [await at(q, 0, 0), await at(q, 0, 250)], d = Math.hypot(b[0] - a[0], b[1] - a[1]); return [b[0] + ((b[0] - a[0]) / d) * 26, b[1] + ((b[1] - a[1]) / d) * 26]; };
const [kx, ky] = await knob(p), [mx, my] = await at(p, 0, 0), far = Math.hypot(kx - mx, ky - my);
await drag([kx, ky], [mx + far * Math.sin(Math.PI / 6), my - far * Math.cos(Math.PI / 6)]);
[p] = await pictures();
check('the round handle turns it about its middle', Math.abs(p.angle + 30) < 1.5 && p.at.join() === was.at.join() && p.scale === was.scale, `${p.angle}`);
await page.mouse.move(...(await at(p, 0, 0))); await page.mouse.down(); await page.mouse.move(...(await at(p, 0, 0)).map((x) => x + 2)); await page.mouse.up(); await wait(50);
check('a click with a shaking hand leaves it', JSON.stringify((await pictures())[0]) === JSON.stringify(p));
await ctrl('z');
check('undo takes back one drag', JSON.stringify((await pictures())[0]) === JSON.stringify(was));
await ctrl('z', true);
check('and redo does it again', JSON.stringify((await pictures())[0]) === JSON.stringify(p));
await t.shot('handles');

console.log('its real scale');
await page.click('[data-testid=picture-scale]');
const [a, b] = [await at(p, -300, 0), await at(p, 300, 0)];
await t.clickAt(a[0] + 0.6, a[1] - 0.4); await t.clickAt(a[0] + 2, a[1] + 1); await page.mouse.move(b[0] - 40, b[1] + 20); await t.clickAt(b[0] - 0.4, b[1] + 0.6);
await page.waitForSelector('[data-testid=picture-distance]');
await t.shot('scale');
await page.keyboard.type('12 cm'); await page.keyboard.press('Enter'); await wait(500);
was = p; [p] = await pictures();
check('two clicks and 12 cm make it that size', near(600 * p.scale, 120, 0.01), `${600 * p.scale}`);
const dot = (q, x) => { const r = (q.angle * Math.PI) / 180; return [q.at[0] + Math.cos(r) * x * q.scale, q.at[1] + Math.sin(r) * x * q.scale]; };
check('and the first point stays where it is', Math.hypot(...dot(p, -300).map((x, i) => x - dot(was, -300)[i])) < 3 * px, JSON.stringify([dot(p, -300), dot(was, -300)]));
await page.click('[data-testid=picture-scale]'); await t.clickAt(...(await at(p, -300, 0))); await t.clickAt(...(await at(p, 300, 0)));
await page.waitForSelector('[data-testid=picture-distance]');
await page.keyboard.type('5 kg'); await page.keyboard.press('Enter'); await wait(400);
check('a unit that isn’t one is refused in words', /kg/.test(await toasts()) && JSON.stringify((await pictures())[0]) === JSON.stringify(p), await toasts());
await page.click('[data-testid=picture-distance]', { count: 3 }); await page.keyboard.type('999');
await page.evaluate(() => [...document.querySelectorAll('[data-testid=picture-bar] .btn')].find((e) => e.textContent === 'Cancel').id = 'cancel-scale');
await page.click('#cancel-scale'); await wait(300);
check('Cancel leaves it, whatever was typed', JSON.stringify((await pictures())[0]) === JSON.stringify(p) && !(await page.$('[data-testid=picture-distance]')));
await field('picture-angle', '0'); await field('picture-width', '100 + 100');
[p] = await pictures();
check('angle and width can be typed, sums too', p.angle === 0 && near(p.w * p.scale, 200, 1e-9), JSON.stringify(p));
const steps = await app(() => window.schmishape.session().history.length);
const box = await (await page.$('[data-testid=picture-opacity]')).boundingBox();
await drag([box.x + box.width / 2, box.y + box.height / 2], [box.x + box.width * 0.78, box.y + box.height / 2], 0);
[p] = await pictures();
check('the slider makes it more solid, in one step', p.opacity > 0.65 && p.opacity < 0.95 && (await app(() => window.schmishape.session().history.length)) === steps + 1, `${p.opacity}`);
await page.click('[data-testid=picture-eye]'); await wait(200);
const gone = await color(await at(p, 0, 100));
check('its eye hides it', Math.abs(gone[2] - gone[0]) < 12, JSON.stringify(gone));
await page.click('[data-testid=picture-eye]'); await shown();

console.log('drawn over');
await app((p) => window.schmishape.view.renderer.camera.animateTo({ target: [p.at[0], p.at[1], 0], halfH: 90 }, 0), p); await settle(400);
await page.keyboard.press('Escape'); await wait(80);
check('Esc puts the tool away and leaves the picture', (await app(() => window.schmishape.session().tool[0]())) === 'select' && (await pictures()).length === 1);
await page.keyboard.press('l');
const near1 = await at(p, -400, -200);
await page.mouse.move(near1[0] + 1, near1[1] - 1); await wait(60);
check('nothing snaps to its corners', await app(() => { const s = window.schmishape.session().snap; return !s.ref && !s.edge && !s.mid; }));
await page.keyboard.press('g');
await t.clickAt(near1[0] + 1, near1[1] + 2);
const near2 = await at(p, 400, 200);
await page.mouse.move(near2[0] - 30, near2[1] + 9); await t.clickAt(near2[0] - 2, near2[1] + 1); await settle(300);
await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
const before = await pictures();
await drag(await at(p, 100, 0), await at(p, 200, 60));
check('without its tool, a drag over it only draws a box', JSON.stringify(await pictures()) === JSON.stringify(before));
check('a rectangle is drawn over it', (await app(async () => (await window.schmishape.session().settled()).entities.length)) >= 4);
await t.shot('traced');
await app(() => window.schmishape.finishSketch()); await settle(600);
let s = await t.state();
const id = last(s).id;
check('the sketch is finished with its picture', s.features.length === 1 && (await pictures()).length === 1 && !s.failed);
await app(() => window.schmishape.view.renderer.camera.animateTo({ rot: window.schmishape.view.renderer.camera.viewRot('iso') }, 0)); await settle(300); await shown();
await t.shot('iso');
await t.mutate('feature_add', { feature: { type: 'extrude', sketch: id, length: 10, mode: 'new_body' } }); await settle(400);
s = await t.state();
check('the solid is only what was drawn', near(s.volume, 160 * 80 * 10, 0.05), `${s.volume}`);

console.log('kept');
const text = () => app(() => window.schmishape.documentText?.() ?? localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('schmishape.document.'))));
const small = await text(), [kept] = await pictures();
check('the document names the picture and stays small', small.includes(kept.picture_sha256) && !small.includes('data:image') && small.length < 20000, `${small.length} characters`);
await wait(1200);
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForFunction(() => window.schmishape?.engine); await settle(1200);
check('it’s there after a reload', JSON.stringify((await pictures())[0]) === JSON.stringify(kept));
await t.edit(id); await settle(500); await shown();
const again = await color(await at(kept, 0, 0));
check('and drawn when the sketch is opened', again[2] - again[0] > 60, JSON.stringify(again));

const atNow = await at(kept, 0, 0);
await page.click('[data-tool=picture]'); await drag(atNow, [atNow[0] + 40, atNow[1] - 30]);
const [movedTo] = await pictures();
await app(() => window.schmishape.finishSketch()); await settle(500);
check('moved in a sketch opened again, it stays so, and the solid with it', (await pictures())[0].at.join() === movedTo.at.join() && movedTo.at.join() !== kept.at.join() && near((await t.state()).volume, s.volume, 1e-9), JSON.stringify([kept.at, movedTo.at]));
await page.evaluate(() => document.activeElement?.blur()); await ctrl('z'); await settle(400);
check('and one undo puts it back', (await pictures())[0].at.join() === kept.at.join());

console.log('in files');
const [file, part] = await app(async () => [await window.schmishape.documentFile(), await window.schmishape.wholeText(window.schmishape.documentText())]);
check('both kinds of file have the picture in them, once', [file, part].every((x) => x.split('data:image/webp').length === 2));
const other = async (f) => {
  const context = await page.browser().createBrowserContext(), q = await context.newPage();
  await q.goto(page.url(), { waitUntil: 'networkidle0' });
  await q.waitForFunction(() => window.schmishape?.engine && !window.schmishape.opens() && !window.schmishape.busy(), { timeout: 60000 });
  await f(q);
  await q.waitForFunction(() => window.schmishape?.doc?.features.length === 2 && !window.schmishape.opens() && !window.schmishape.busy() && window.schmishape.view.renderer, { timeout: 60000 });
  await q.click('[data-feature="1"]');
  const there = await q.waitForFunction((hash) => { const r = window.schmishape.view.renderer.pictures; return r.box() && r.ready() && window.schmishape.documentText().includes(hash) && !window.schmishape.documentText().includes('data:image'); }, { timeout: 20000 }, kept.picture_sha256).then(() => true, () => false);
  await context.close();
  return there;
};
check('the document file brings it to another computer', await other(async (q) => { await Promise.all([q.waitForNavigation({ waitUntil: 'networkidle0' }), q.evaluate((x) => { void window.schmishape.openDocumentFile(x, 'Two.schmishape'); }, file)]); }));
check('and so does the Part Studio’s', await other((q) => q.evaluate(async (x) => { window.showOpenFilePicker = async () => [{ getFile: async () => new File([x], 'part.coreshape') }]; window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, bubbles: true, cancelable: true })); }, part)));
const said = await app(async (h) => {
  const w = window.schmishape, now = w.documentText(), entries = (f) => { const d = JSON.parse(now); f(d.app.sketch_links['1']); return { 'schmishape.tabs': JSON.stringify({ tabs: [{ id: 't1', name: 'P', kind: 'part-studio', parent: null }], active: 't1', next: 2 }), 'schmishape.document.t1': JSON.stringify(d) }; };
  const words = async (f, g) => (await w.changesBetween(entries(f), entries(g))).flatMap((x) => x.changes.map((c) => c.text)).join();
  return [await words((l) => { l.pictures = []; }, () => {}), await words(() => {}, (l) => { l.pictures[0].at = [9, 9]; }), await words(() => {}, (l) => { l.pictures = []; })];
});
check('versions say what became of it', said.join('; ') === 'Sketch 1: picture plate added; Sketch 1: picture plate changed; Sketch 1: picture plate removed', said);

console.log('beside Claude’s text');
const tool = async (name, args = {}) => { const r = await app((n, a) => window.schmishape.runTool(n, a), name, args), text = r.content.map((c) => c.text ?? '').join('\n'); await settle(300); return { ok: !r.isError, text, stamp: /stamp (?:is now |is )?(\S+?)\.?(?:\n|$|\. )/.exec(text)?.[1] }; };
const back = async () => { await page.evaluate(() => document.activeElement?.blur()); await ctrl('z'); await settle(400); };
let r = await tool('text_read');
const heads = r.text.split('\n').filter((l) => /^(sketch|extrude) /.test(l)), was2 = r.stamp;
r = await tool('text_write', { stamp: r.stamp, edits: [{ old: '{ sketch: "Sketch 1", length: 10', new: '{ sketch: "Traced", length: 12' }, { old: 'sketch "Sketch 1"', new: 'sketch "Traced"' }] });
check('an edit of the text leaves the picture, to the letter', r.ok && JSON.stringify((await pictures())[0]) === JSON.stringify(kept) && near((await t.state()).volume, s.volume * 1.2, 1e-6) && r.stamp !== was2, `${heads} ${r.text}`);
await back();
const lone = await tool('text_read'), body = lone.text.slice(lone.text.indexOf('schmishape text 1'));
r = await tool('text_write', { stamp: lone.stamp, text: `${body.slice(0, body.indexOf('sketch "Sketch 1"'))}sketch "Sketch 1" #1 on top {\n}\n` });
check('without anything drawn it’s still there', r.ok && (await pictures()).length === 1 && (await t.state()).features.length === 1, r.text);
const bare = await tool('text_read');
r = await tool('text_write', { stamp: bare.stamp, text: 'schmishape text 1\n' });
check('taken out of the text, the sketch takes it along', r.ok && (await pictures()).length === 0 && !(await app(() => window.schmishape.documentText())).includes('picture_sha256'), r.text);
await back(); await back();
check('and undo brings it back', JSON.stringify((await pictures())[0]) === JSON.stringify(kept) && (await t.state()).features.length === 2 && near((await t.state()).volume, s.volume, 1e-6));

const tab = await app(() => window.schmishape.tabs.activeTabId());
await app((id) => window.schmishape.tabs.duplicateTab(id), tab); await settle(900);
check('a copied Part Studio has it as well', (await pictures())[0]?.picture_sha256 === kept.picture_sha256 && (await app(() => window.schmishape.tabs.activeTabId())) !== tab);
await app((id) => window.schmishape.tabs.activateTab(id), tab); await settle(900);
await t.edit(1); await shown();

console.log('from anywhere');
await draw('image/webp', 300, 300, 'web'); await draw('image/jpeg', 6000, 3000, 'photo');
await paste('web'); await count(2);
check('pasted, a second one is in', (await pictures())[1].w === 300);
check('the bar names both', (await page.$$('[data-picture]')).length === 2);
await page.keyboard.press('Delete'); await wait(100);
check('Delete takes the one it’s at', (await pictures()).length === 1);
await drop('photo', 700, 400); await count(2);
let two = (await pictures())[1];
const at2 = await at(two, 0, 0);
check('a large photo is kept smaller, where it was dropped', two.w === 4096 && two.h === 2048 && Math.hypot(at2[0] - 700, at2[1] - 400) < 2, JSON.stringify([two.w, two.h, at2]));
await ctrl('z');
const refused = async (name, bytes, type, words) => {
  await raw(name, bytes, type); await drop(name, 700, 400);
  await page.waitForFunction((n) => [...document.querySelectorAll('.toast')].some((e) => e.innerText.includes(n)), { timeout: 20000 }, name).catch(() => {});
  const said = await toasts();
  check(`${name} is refused in words`, words.test(said) && (await pictures()).length === 1, said);
};
const png = (w, h) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...[w, h].flatMap((n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]), 8, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0];
await refused('bomb.png', png(60000, 60000), 'image/png', /3600 megapixels, and up to 80/);
await refused('cut.png', png(100, 100), 'image/png', /damaged or cut short/);
await refused('fake.png', [...new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')], 'image/png', /isn’t a PNG, JPG or WebP/);
await raw('drawing.svg', [...new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')], 'image/svg+xml');
await drop('drawing.svg', 700, 400); await wait(300);
check('an SVG isn’t taken', (await pictures()).length === 1);
await app(() => window.schmishape.finishSketch()); await settle(600);

console.log('a sketch with only a picture');
await top();
await paste('web').catch(() => {}); await count(1);
await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await wait(200);
check('Esc doesn’t close it', await app(() => !!window.schmishape.session()));
await app(() => window.schmishape.finishSketch()); await settle(600);
s = await t.state();
check('is kept too', !s.failed && last(s).type === 'constrained_sketch' && (await pictures()).length === 2);
await page.click(`[data-feature="${last(s).id}"]`); await page.keyboard.press('Delete'); await settle(700);
check('deleted, the sketch takes its picture along', (await pictures()).length === 1);
await page.evaluate(() => document.activeElement?.blur()); await ctrl('z'); await settle(400);
check('and undo brings both back', (await pictures()).length === 2 && (await t.state()).features.length === s.features.length);

await t.done();
