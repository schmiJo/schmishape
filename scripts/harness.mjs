// What a suite needs to drive the app in headless Chrome: opening it, clicking things in the model, reading the document,
// and counting what passed. Usage: const t = await open('name'); …; await t.done();
import puppeteer from 'puppeteer-core';
import { resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

/**
 * Waits until the kernel has nothing left to do and the view stands still, for as long as a loaded machine takes. A
 * rebuild is several calls, so it has to be quiet for a moment and not just between two of them.
 */
export async function quiet(page) {
  await page.evaluate(() => { window.__quietSince = 0; });
  await page.waitForFunction(() => {
    const s = window.schmishape, now = performance.now();
    if (document.querySelector('.spinner') || s?.busy?.() || s?.opens?.() || s?.view?.renderer?.camera?.anim) window.__quietSince = 0;
    else window.__quietSince ||= now;
    return !!window.__quietSince && now - window.__quietSince >= 100;
  }, { timeout: 180000, polling: 25 });
  // A volume that takes a while comes after everything else, and a suite that looks for it shouldn't depend on how busy the PC is.
  // Held on the window, as Chrome otherwise may lose a promise that's done already and says it was collected.
  await page.evaluate(() => (window.__held = (async () => { await window.schmishape?.volumeNow?.(); })()));
}
/** Waits until the page has dealt with what was just done to it and drawn it. */
export const drawn = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r))));

export async function open(suite) {
  const url = process.argv[2] ?? 'http://localhost:5183/';
  const out = process.argv[3] ?? `/tmp/schmishape-${suite}`;
  mkdirSync(out, { recursive: true });
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
    headless: 'new',
    // REAL_GPU=1 draws on the graphics card, for timing what waits for it.
    args: ['--no-sandbox', '--ignore-gpu-blocklist', ...(process.env.REAL_GPU ? ['--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--enable-gpu'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])],
    defaultViewport: { width: 1440, height: 900 },
    // Not into the person's own downloads.
    downloadBehavior: { policy: 'allow', downloadPath: resolve(out, 'downloads') },
  });
  const page = await browser.newPage();
  // The app follows the computer unless told otherwise, and the suites look at it in light.
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`page: ${e.message}`));
  let passed = 0;
  const failures = [];

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const settle = async (ms = 250) => { await wait(ms); await quiet(page); await wait(60); };
  const mutate = (tool, args) => page.evaluate((t, a) => (window.__held = (async () => { const r = await window.schmishape.mutate(t, a); await window.schmishape.volumeNow(); return r.text; })()), tool, args);
  const toScreen = (x, y, z = 0) => page.evaluate((p) => {
    const b = document.querySelector('[data-testid=viewport]').getBoundingClientRect();
    const q = window.schmishape.view.renderer.camera.project(p);
    return [q[0] + b.left, q[1] + b.top];
  }, [x, y, z]);
  const clickAt = async (x, y, options = {}) => {
    await page.mouse.move(x, y);
    await wait(16);
    await page.mouse.down(options);
    await page.mouse.up(options);
    await drawn(page);
    await wait(40);
  };
  const t = {
    page, url, out, browser, problems, wait, settle, mutate, toScreen, clickAt,
    check(name, ok, detail = '') {
      if (ok) { passed++; console.log(`  ok   ${name}${detail ? `  (${detail})` : ''}`); }
      else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
    },
    near: (a, b, tol = 1e-3) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)),
    shot: (name) => page.screenshot({ path: `${out}/${name}.png` }),
    // Esc leaves a sketch open, so one still drawn in is finished first.
    async fresh() { await page.evaluate(() => window.schmishape.session() && window.schmishape.finishSketch()); await mutate('document_new', {}); await settle(300); },
    async command(id) { await page.$eval(`[data-command="${id}"]`, (e) => e.click()); await settle(500); },
    async fit() { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('f'); await settle(450); },
    async clickWorld(x, y, z = 0, options) { const [a, b] = await toScreen(x, y, z); await clickAt(a, b, options); await settle(200); },
    async type(field, text) { await page.$eval(`[data-field=${field}]`, (e) => { e.focus(); e.select(); }); await page.keyboard.type(text); await settle(400); },
    async accept() { await page.$eval('[data-testid=dialog-ok]', (e) => e.click()); await settle(500); },
    async edit(id) { await page.$eval(`[data-feature="${id}"]`, (e) => e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))); await settle(700); },
    state: () => page.evaluate(() => (window.__held = (async () => {
      // A part that takes a while to measure has its volume afterwards.
      await window.schmishape.volumeNow();
      const d = window.schmishape.doc;
      return {
        features: JSON.parse(JSON.stringify(d.features)),
        steps: d.steps.map((s) => ({ id: s.id, name: s.name, state: s.state, error: s.error })),
        volume: d.solid?.volume ?? 0,
        failed: d.failed,
        parts: (window.schmishape.mesh()?.parts ?? []).map((p) => ({ name: p.name, sheet: p.sheet })),
      };
    })())),
    async done() {
      for (const p of problems) console.log(`  problem: ${p}`);
      console.log(`\n${passed} passed, ${failures.length} failed`);
      await browser.close();
      process.exit(failures.length || problems.length ? 1 : 0);
    },
  };
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.evaluate(() => localStorage.clear());
  await page.goto(url, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => window.schmishape?.engine);
  await settle(800);
  // A field the kernel's tool doesn't have is left out without a word, or refused, so the app may not send one.
  await page.evaluate(async () => {
    const { engine } = window.schmishape;
    const takes = new Map((await engine.tools()).map((x) => [x.name, Object.keys(x.inputSchema.properties ?? {})]));
    const kernel = Object.getPrototypeOf(engine), call = kernel.call;
    kernel.call = function (name, args = {}) {
      const wrong = Object.keys(args).filter((k) => !takes.get(name)?.includes(k));
      if (wrong.length) console.error(`${name} was sent ${wrong.join(', ')}, which it doesn't take`);
      return call.call(this, name, args);
    };
  });
  await settle(100);
  return t;
}

export const last = (s) => s.features[s.features.length - 1];
export const sketch = (entities, plane = { origin: [0, 0, 0] }) => ({ type: 'constrained_sketch', plane, sketch: { format: 'coreshape-sketch', version: 1, entities, constraints: [] } });
export const rect = (id, x, y, w, h) => [
  { id, type: 'line', start: [x, y], end: [x + w, y] }, { id: id + 1, type: 'line', start: [x + w, y], end: [x + w, y + h] },
  { id: id + 2, type: 'line', start: [x + w, y + h], end: [x, y + h] }, { id: id + 3, type: 'line', start: [x, y + h], end: [x, y] },
];
export const circle = (id, cx, cy, r) => ({ id, type: 'circle', center: [cx, cy], radius: r });
export const box = (dx, dy, dz, origin = [0, 0, 0], mode = 'new_body') => ({ type: 'solid', shape: 'box', dx, dy, dz, at: { origin }, mode });
