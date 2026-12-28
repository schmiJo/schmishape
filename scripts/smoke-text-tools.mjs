// A Part Studio as text, as Claude reads and writes it, by turns with the mouse: one step to undo, nothing half done, and
// only what changed built again. Usage: node scripts/smoke-text-tools.mjs [url] [screenshot dir]
import { open } from './harness.mjs';

const t = await open('text-tools');
const { page, check, near, settle, shot } = t;

const run = async (name, args = {}) => {
  const r = await page.evaluate((n, a) => window.schmishape.runTool(n, a), name, args);
  const text = r.content.map((c) => c.text ?? '').join('\n');
  await settle(60);
  return { ok: !r.isError, text, stamp: /stamp (?:is now |is )?(\S+?)\.?(?:\n|$|\. )/.exec(text)?.[1] };
};
const read = async (tab) => { const r = await run('text_read', tab ? { tab } : {}); return { ...r, text: r.text.slice(r.text.indexOf('\n') + 1), about: r.text.split('\n')[0] }; };
const write = (stamp, ...edits) => run('text_write', { stamp, edits: edits.map(([old, now]) => ({ old, new: now })) });
const volume = () => page.evaluate(() => window.schmishape.doc.solid?.volume ?? 0);
const names = () => page.evaluate(() => window.schmishape.doc.features.map((f) => f.name).join());
const states = () => page.evaluate(() => Object.fromEntries(window.schmishape.doc.steps.map((s) => [s.name, s.state])));
const whole = () => page.evaluate(() => window.schmishape.documentText());
const undo = async () => { await page.evaluate(() => window.schmishape.variables.undo()); await settle(); };
const redo = async () => { await page.evaluate(() => window.schmishape.variables.redo()); await settle(); };
/** What the kernel was asked to do since the last time, without what only looks. */
const watch = () => page.evaluate(() => {
  const kernel = Object.getPrototypeOf(window.schmishape.engine), call = kernel.call;
  window.__calls = [];
  kernel.call = function (name, args) { window.__calls.push(name); return call.call(this, name, args); };
});
const calls = () => page.evaluate(() => window.__calls.splice(0).filter((n) => /^(document_(open|new)|feature_|parameter_|app_set)/.test(n)));
await watch();

console.log('a part from nothing');
const PLATE = `schmishape text 1

// How big it is
var width = 60  // outside
var hole = 5

sketch Outline on top {
  line bottom: origin -> [60, 0], horizontal, length = width
  line right: bottom.end -> [60, 40], vertical, length = 40
  line back: right.end -> [0, 40], horizontal
  line left: back.end -> origin, vertical
}

extrude Plate { sketch: Outline, length: 6, mode: new_body }

// So that nobody gets cut
fillet Corners { edges: parallel(+z), radius: 3 }

hole Screw { points: [[10, 20], [width - 10, 20]], plane: Plate:end, diameter: hole, end: through_all }

part Plate { name: "Base plate", color: "#5b6f82" }
`;
const plate = (w, l, r, d) => (w * 40 - (4 - Math.PI) * r * r - 2 * Math.PI * (d / 2) ** 2) * l;
let r = await read();
check('an empty Part Studio has a text of one line', r.ok && r.text.trim() === 'schmishape text 1' && /^Part Studio 1, stamp t1-\w+$/.test(r.about), r.about);
r = await run('text_write', { text: PLATE });
check('a whole part is made of a text', r.ok && near(await volume(), plate(60, 6, 3, 5), 1e-5) && (await names()) === 'Outline,Plate,Corners,Screw', `${await volume()} ${r.text}`);
check('the answer has the new stamp, and what’s written another way', !!r.stamp && r.text.includes('extrude Plate #2 { sketch: Outline, length: 6, mode: new_body }') && !r.text.includes('var width'), r.text);
let now = await read();
check('read again it has the same stamp, and says what was sent', now.stamp === r.stamp && now.text.replace(/ #\d+/g, '') === PLATE, now.text);
check('its variables have their notes, and the part its name', (await page.evaluate(() => { const { app } = window.schmishape.doc; return `${app.variable_notes.width} ${app.parts.f2.name}`; })) === 'outside Base plate');
await shot('plate');
await undo();
check('one undo takes it all back', (await names()) === '');
await redo();
check('and one redo does it again', near(await volume(), plate(60, 6, 3, 5), 1e-5) && (await read()).text === now.text);

console.log('only what changed');
await calls();
r = await write(now.stamp, ['radius: 3', 'radius: 4'], ['hole = 5', 'hole = 6  // for the screw']);
let made = await calls(), after = await states();
check('an edit goes in as the steps it takes, and nothing is opened again', r.ok && made.includes('feature_edit') && made.includes('parameter_set') && !made.some((c) => /^document_/.test(c)) && near(await volume(), plate(60, 6, 4, 6), 1e-5), `${made} ${r.text}`);
check('what’s above it stays built', after.Outline === 'reused' && after.Plate === 'reused', JSON.stringify(after));
check('the answer says what changed, and is short', /hole: 5 to 6; Corners: radius 3 to 4/.test(r.text) && r.text.length < 600, r.text);
await undo();
check('two changes are one step to undo', near(await volume(), plate(60, 6, 3, 5), 1e-5) && (await read()).text === now.text);
await calls();
r = await write(now.stamp, ['// So that nobody gets cut', '// Broken by hand before']);
made = await calls();
check('a comment builds nothing', r.ok && made.join() === 'app_set' && /only comments/.test(r.text) && (await read()).text.includes('// Broken by hand before\nfillet Corners'), `${made} ${r.text}`);
r = await write(r.stamp, ['// Broken', '// Broken']);
check('and what says the same changes nothing', r.ok && /nothing changed/.test(r.text) && !(await calls()).length, r.text);
const many = Array.from({ length: 16 }, (_, i) => `solid "Peg ${i}" { shape: box, dx: 2, dy: 2, dz: ${i + 2}, at: {origin: [${i * 5}, 100, 0]}, mode: new_body }`).join('\n');
r = await write(r.stamp, ['part Plate {', `${many}\n\npart Plate {`]);
after = await states();
check('sixteen features at once keep what was built', r.ok && after.Plate === 'reused' && after.Screw === 'reused' && after['Peg 15'] !== 'failed' && (await names()).split(',').length === 20, `${JSON.stringify(after)} ${r.text.slice(0, 300)}`);
await undo();
await undo();
now = await read();
check('both undone, it’s as it was', now.text.includes('// So that nobody gets cut') && (await names()) === 'Outline,Plate,Corners,Screw', now.text);

console.log('text and mouse by turns');
await t.edit(2);
r = await write(now.stamp, ['radius: 3', 'radius: 4']);
check('with a dialog open nothing is written', !r.ok && /dialog open/.test(r.text), r.text);
await t.type('length', '8');
await t.accept();
r = await read();
check('a length set with the mouse is in the text, and the comments are too', r.text === now.text.replace('length: 6,', 'length: 8,') && r.stamp !== now.stamp, r.text);
r = await write(now.stamp, ['radius: 3', 'radius: 4']);
check('an older stamp: both changes are kept, and the other one is told', r.ok && near(await volume(), plate(60, 8, 4, 5), 1e-5) && /in the app since you read it, and kept: Plate: length 6 to 8/.test(r.text), `${await volume()} ${r.text}`);
let was = await whole();
await calls();
r = await write(now.stamp, ['length: 6,', 'length: 7,'], ['hole = 5', 'hole = 4']);
check('the same statement on both sides: nothing is changed, and it says which, with how it is now', !r.ok && /Line 14, “extrude Plate #2/.test(r.text) && /It’s now:\nextrude Plate #2 { sketch: Outline, length: 8/.test(r.text) && (await whole()) === was && !(await calls()).length, r.text);
const again = /with the stamp (\S+?)\.$/m.exec(r.text)?.[1];
r = await write(again, ['length: 8,', 'length: 7,'], ['hole = 5', 'hole = 4']);
check('with the stamp it gives, it goes in', r.ok && near(await volume(), plate(60, 7, 4, 4), 1e-5), r.text);
await undo();
await undo();
check('undo goes back past the text to what the mouse did', near(await volume(), plate(60, 8, 3, 5), 1e-5), await volume());
await undo();
check('and past that', near(await volume(), plate(60, 6, 3, 5), 1e-5) && (await read()).stamp === now.stamp, await volume());

console.log('edits that can’t be');
// Two sides that don’t meet.
const NONE = 'between(Plate:side.bottom, Plate:side.back), radius: 3';
was = await whole();
const meshed = await page.evaluate(() => { window.__mesh = window.schmishape.mesh(); return !!window.__mesh; });
r = await write(now.stamp, ['parallel(+z), radius: 3', NONE], ['width = 60', 'width = 70']);
check('a feature that was built and couldn’t be any more: all of it is undone, and the line is named', !r.ok && /^Nothing was changed\. With it, Corners, Screw couldn’t be built any more\.\nLine 17, “fillet Corners #3/.test(r.text) && (await whole()) === was, r.text);
check('nothing on the page has moved for it', meshed && (await page.evaluate(() => window.schmishape.mesh() === window.__mesh && !window.schmishape.doc.failed)));
r = await write(now.stamp, ['length: 6,', 'length: 6.5,']);
check('and the kernel is back too: the next edit builds', r.ok && near(await volume(), plate(60, 6.5, 3, 5), 1e-5), await volume());
await undo();
r = await run('text_write', { stamp: now.stamp, keep_failed: true, edits: [{ old: 'parallel(+z), radius: 3', new: NONE }] });
check('keep_failed keeps it', r.ok && (await states()).Corners === 'failed' && /there as failed/.test(r.text) && /"failed"/.test(r.text), r.text);
r = await write(r.stamp, [NONE, 'parallel(+z), radius: 2']);
check('and the text mends it', r.ok && (await states()).Corners !== 'failed' && near(await volume(), plate(60, 6, 2, 5), 1e-5), r.text);
await undo();
await undo();
r = await write(now.stamp, ['part Plate {', 'fillet Late { edges: between(Plate:start, Plate:side.left), radius: 50 }\n\npart Plate {']);
check('a new feature that can’t be built stays as failed, as with feature_add', r.ok && /Can’t be built, and is there as failed\. Line 21, “fillet Late/.test(r.text) && (await states()).Late === 'failed', r.text);
await undo();
r = await write(now.stamp, ['length: 6,', 'lenght: 6,'], ['parallel(+z)', 'paralel(+z)'], ['diameter: hole', 'diameter: holes']);
check('all mistakes are said at once, by line', !r.ok && /has 3 mistakes/.test(r.text) && /14:\d+ extrude has no “lenght”. Did you mean length\?/.test(r.text) && /17:\d+ “paralel” isn’t a way to pick edges. Did you mean parallel\?/.test(r.text) && /19:\d+ There’s no variable “holes”/.test(r.text), r.text);
was = await whole();
r = await write(now.stamp, ['part Plate {', 'solid Knob { shape: sphere, r: 5, at: {origin: [0, 0, 90]}, mode: new_body }\n\npart Plate {']);
check('what only the kernel won’t read is told with its line, too', !r.ok && /^Nothing was changed\. Line 21, “solid Knob[^”]*”: Unknown field "r"; expected one of: type, shape, radius/.test(r.text) && (await whole()) === was, r.text);
const pegs = Array.from({ length: 16 }, (_, i) => `solid "Peg ${i}" { shape: box, dx: 2, dy: 2, ${i === 11 ? 'dq' : 'dz'}: 2, at: {origin: [${i * 5}, 100, 0]}, mode: new_body }`).join('\n');
r = await write(now.stamp, ['part Plate {', `${pegs}\n\npart Plate {`]);
check('also among many, and the model is as it was', !r.ok && /Line 32, “solid "Peg 11"/.test(r.text) && (await whole()) === was && near(await volume(), plate(60, 6, 3, 5), 1e-5), r.text);

console.log('picks by what things are');
const rims = 'fillet Rims { edges: on(cylinder and made_by(Screw)) and on(Plate:end) count 2, radius: 0.5 }\n\npart Plate {';
r = await write(now.stamp, ['part Plate {', rims.replace('count 2', 'count 3')]);
check('another number than count says: it says how many, in the text’s words', /finds 2 edges, where count says 3/.test(r.text) && !/[{]"/.test(r.text.split('Written in')[0]), r.text);
await undo();
now = await read();
r = await write(now.stamp, ['part Plate {', rims]);
check('one that built and now finds none is refused, with why, and without the kernel’s own way of writing', await (async () => { const w = await write(r.stamp, ['on(cylinder and made_by(Screw))', 'on(hole(M5))']); return !w.ok && /^Nothing was changed\./.test(w.text) && /finds no edge: on\(hole\(M5\)\) finds none by itself, as /.test(w.text) && !w.text.includes('metric') && !w.text.includes('{\\"') && !w.text.includes('{"on"'); })());
check('the rims of the holes, by what they are', r.ok && (await states()).Rims !== 'failed', r.text);
const rim = (await read()).text.match(/^fillet Rims #(\d+)/m)?.[1];
r = await write(r.stamp, ['width = 60', 'width = 80'], ['length: 6,', 'length: 9,']);
check('they’re found again in another size', r.ok && (await states()).Rims !== 'failed' && (await read()).text.includes('edges: on(cylinder and made_by(Screw)) and on(Plate:end) count 2'), r.text);
await t.edit(Number(rim));
/** The rows of the dialog's first pick box, once they say how large or how many: the model to pick from comes a moment later. */
const picks = async () => {
  await page.waitForFunction(() => document.querySelector('[data-testid=pick-well] .pick-size'), { timeout: 20000 }).catch(() => {});
  return page.evaluate(() => [...(document.querySelector('[data-testid=pick-well]')?.querySelectorAll('.pick-row') ?? [])].map((r) => `${r.querySelector('.pick-name')?.textContent} ${r.querySelector('.pick-size')?.textContent ?? ''}`.trim()));
};
let rows = await picks();
check('its dialog shows one pick of two edges', rows.length === 1 && /^Edges 2\b|^2 edges/i.test(rows[0]), rows);
await t.type('radius', '0.4');
await t.accept();
check('another radius with the mouse keeps the query', /fillet Rims #\d+ \{ edges: on\(cylinder and made_by\(Screw\)\) and on\(Plate:end\) count 2, radius: 0.4 \}/.test((await read()).text), (await read()).text);
r = await read();
r = await write(r.stamp, ['part Plate {', 'shell Tray { open: faces(bottommost(plane)), thickness: 1 }\n\npart Plate {']);
check('faces too: a shell opened at the bottom', r.ok && (await states()).Tray !== 'failed', r.text);
const tray = (await read()).text.match(/^shell Tray #(\d+)/m)?.[1];
await t.edit(Number(tray));
rows = await picks();
check('and its dialog shows it', rows.length === 1 && /^Flat face [\d.,]+ mm²$/.test(rows[0]), rows);
await t.accept();
check('left as it was, it’s still a query', (await read()).text.includes('open: faces(bottommost(plane))'), (await read()).text);
await page.evaluate(async () => { const { doc, mutate } = window.schmishape; for (const n of ['Tray', 'Rims']) await mutate('feature_delete', { id: doc.features.find((f) => f.name === n).id }); });
r = await read();
r = await write(r.stamp, ['width = 80', 'width = 60'], ['length: 9,', 'length: 6,']);
now = await read();

// Not the state from before: the undone feature’s number isn’t given again.
was = await whole();
r = await write(now.stamp, ['origin', 'top']);
const twice = r.text;
r = await write(now.stamp, ['radius: 9', 'radius: 8']);
check('a passage has to be there once', / times/.test(twice) && /not in the text/.test(r.text) && (await whole()) === was, `${twice} ${r.text}`);
r = await run('text_write', { stamp: 't1-nosuch', edits: [{ old: 'a', new: 'b' }] });
const unknown = r.text;
r = await run('text_write', { text: PLATE });
check('a stamp that isn’t known, and none at all, are refused', /Read it again with text_read/.test(unknown) && !r.ok && /Give the stamp/.test(r.text), `${unknown} ${r.text}`);

console.log('holes, shared variables, other tabs');
r = await write(now.stamp, ['[[10, 20], [width - 10, 20]]', '[[30, 20], [10, 20], [width - 10, 20]]']);
const holes = await page.evaluate(async () => JSON.parse((await window.schmishape.engine.call('faces_list')).text).filter((f) => /bore/.test(f.name)).map((f) => `${f.name.split(':')[1]} ${Math.round((f.center?.[0] ?? f.origin?.[0]) / 20 - 0.5) * 20 + 10}`).sort().join());
check('holes that stay keep their numbers, and so their faces their names', r.ok && /bore\.0 10/.test(holes) && /bore\.1 50/.test(holes) && /bore\.2 30/.test(holes), `${holes} ${r.text}`);
await undo();
await run('shared_variables', { set: { thick: 10 } });
await page.evaluate(() => window.schmishape.variables.changeShared({ notes: { thick: 'of every plate' } }));
r = await write((await read()).stamp, ['length: 6,', 'length: thick,']);
let text = (await read()).text;
check('a shared variable can be used, and comes in by itself', r.ok && near(await volume(), plate(60, 10, 3, 5), 1e-5) && text.includes('shared thick = 10  // of every plate\n'), `${r.text} ${text.slice(0, 300)}`);
r = await write(r.stamp, ['shared thick = 10', 'shared thick = 12']);
check('but isn’t changed there', !r.ok && /thick is shared by the whole document/.test(r.text), r.text);
r = await write((await read()).stamp, ['length: thick,', 'length: 6,']);
check('and goes when nothing uses it', r.ok && !(await read()).text.includes('shared'), r.text);
now = await read();
await run('tab_new', { kind: 'part-studio', name: 'Lid' });
r = await read('Part Studio 1');
check('another tab can be read without opening it', r.stamp === now.stamp && r.text === now.text && (await page.evaluate(() => window.schmishape.tabs.activeTab().name)) === 'Lid', r.about);
r = await write(now.stamp, ['length: 6,', 'length: ,']);
check('a mistake for another tab doesn’t open it', !r.ok && (await page.evaluate(() => window.schmishape.tabs.activeTab().name)) === 'Lid', r.text);
r = await write(now.stamp, ['length: 6,', 'length: 5,']);
check('writing one opens it', r.ok && near(await volume(), plate(60, 5, 3, 5), 1e-5) && (await page.evaluate(() => window.schmishape.tabs.activeTab().name)) === 'Part Studio 1', r.text);
await undo();

r = await run('batch', { steps: [{ tool: 'text_write', args: { stamp: now.stamp, edits: [{ old: 'length: 6,', new: 'length: 9,' }] } }, { tool: 'text_read' }, { tool: 'feature_edit', args: { id: 3, feature: { type: 'fillet', edges: { parallel: [0, 0, 1] }, radius: 1 } } }] });
check('it goes in a batch, with other tools', r.ok && near(await volume(), plate(60, 9, 1, 5), 1e-5) && /length: 9/.test(r.text), r.text);
await undo();
check('which is one step to undo', near(await volume(), plate(60, 6, 3, 5), 1e-5));

await page.evaluate(() => window.schmishape.setRollback(1));
await settle();
r = await write(now.stamp, ['parallel(+z), radius: 3', NONE]);
check('with the history rolled back, a feature below the bar that would break counts too', !r.ok && /Corners/.test(r.text) && (await page.evaluate(() => window.schmishape.doc.rollback)) === 1 && near(await volume(), 60 * 40 * 6, 1e-6), `${await volume()} ${r.text}`);
r = await write(now.stamp, ['extrude Plate', 'plane Above { plane_type: offset, plane: top, distance: 50 }\n\nextrude Plate']);
check('and the bar stays behind what it was behind', r.ok && (await page.evaluate(() => { const { doc } = window.schmishape; return doc.features[doc.rollback].name; })) === 'Plate', r.text);
await undo();
await page.evaluate(() => window.schmishape.setRollback(null));
await settle(1200);
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForFunction(() => window.schmishape?.engine);
await settle(1000);
r = await write(now.stamp, ['radius: 3', 'radius: 5']);
check('a stamp still holds after a reload, if nothing changed', r.ok && near(await volume(), plate(60, 6, 5, 5), 1e-5), r.text);
await shot('end');
await t.done();
