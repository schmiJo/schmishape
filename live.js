// What moves with the real kernel, and the gearbox that comes apart.
(() => {
  'use strict';
  const { $, still, stage, loop, dragging, plain, unpack, unbase, isDark, qmul, qrot, qaxis, add, rgb, ease, HOME } = window.Shape;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
  const EDGE = [.04, .05, .07, .85];
  // Browsers let no page opened as a file start the kernel.
  const served = location.protocol.startsWith('http');

  // ---- the gearbox
  function gearbox() {
    const G = window.GEARBOX, bin = unbase(G.bin), canvas = $('#gears'), section = $('#gearbox'), slider = $('#apart'), labels = $('#labels');
    let meshes;
    const g = stage(canvas, (g) => { meshes = G.meshes.map((m) => g.load(unpack(m, bin))); });
    const parts = G.parts.map((p) => ({ ...p, rgb: rgb(p.color).map((c) => .12 + c * .88) }));
    // Which are named, and on which side of the axis.
    const NAMED = [['i1', 'Motor'], ['i2', 'Motor flange'], ['i3', 'Housing A'], ['i5', 'Ring gear, 60 teeth'], ['i11', '3 planets, 21 teeth'], ['i9', 'Carrier'], ['i17', 'Output shaft'], ['i4', 'Housing B'], ['i6', 'Bracket'], ['i16', 'Bearings']], HIGH = { i6: .1, i11: .07 };
    const tags = NAMED.map(([id, name], k) => { const s = document.createElement('span'); s.textContent = name; s.append(document.createElement('i')); labels.append(s); return { s, part: parts.find((p) => p.id === id), up: k % 2 === 0, tier: k % 4 > 1 }; });
    let turn = 0, shown = 0, yaw = 0, tilt = 0;
    const far = () => { const r = section.getBoundingClientRect(), room = r.height - innerHeight; return clamp((-r.top / room - .06) / .78); };
    slider.addEventListener('input', () => { const r = section.getBoundingClientRect(), room = r.height - innerHeight; scrollTo({ top: scrollY + r.top + room * (.06 + .78 * slider.value / 1000), behavior: 'instant' }); });
    dragging(canvas, (dx, dy) => { yaw = clamp(yaw + dx * .005, -.9, .9); tilt = clamp(tilt + dy * .004, -.6, .8); wake(); });

    const wake = loop(canvas, (dt) => {
      if (!g.fit()) return false;
      if (!still) turn += dt * 1.5;
      const goal = far(); shown = still ? goal : shown + (goal - shown) * (1 - Math.exp(-dt * 9)); if (Math.abs(goal - shown) < 5e-4) shown = goal;
      if (document.activeElement !== slider || Math.abs(slider.value / 1000 - goal) > .01) slider.value = goal * 1000;
      const lag = .11, went = (k) => ease(clamp(shown * (1 + (G.steps - 1) * lag) - k * lag));
      // The sun turns against the carrier, and the relations give the rest.
      const q = G.joints.map((j, i) => j.value + turn * (i === 0 ? .3 : i === 1 ? 1 : -18 / 21));
      const L = [HOME]; G.joints.forEach((j, i) => { const a = L[j.parent]; L.push({ p: add(a.p, qrot(a.q, j.origin)), q: qmul(a.q, qaxis(j.axis, q[i])) }); });
      let lo = 1e9, hi = -1e9;
      const items = parts.map((p) => { const l = L[p.link], o = [0, 0, 0]; for (const [k, s] of p.out) { const t = went(k); o[0] += s[0] * t; o[1] += s[1] * t; o[2] += s[2] * t; } const at = add(l.p, qrot(l.q, add(p.p, o))), z = at[2] + p.mid[2]; lo = Math.min(lo, z - p.half); hi = Math.max(hi, z + p.half); return { m: meshes[p.mesh], color: p.rgb, pose: { p: at, q: qmul(l.q, p.q) } }; });
      // It turns to the side and moves to the middle as it gets longer.
      const w = canvas.clientWidth, h = canvas.clientHeight, narrow = w / h < 1, e = clamp((hi - lo - 135) / 292);
      const view = { center: [0, 0, (lo + hi) / 2], q: qmul(qaxis(X, .34 - .12 * e + tilt), qaxis(Y, .92 + .34 * e + yaw)), dist: 1300, plane: 0, light: [0, 0, -1], shadow: 0, shift: narrow ? [-.12 * e, -.16 - .02 * e] : [.3 * (1 - e) ** 1.5, -.12 - .02 * e] };
      if (narrow) view.q = qmul(qaxis(Z, Math.PI / 2), view.q);
      const long = 20 + hi - lo, along = narrow ? h * (.4 + .2 * e) : w * (.36 + .48 * e), wide = narrow ? w * .74 : h * (.56 - .06 * e);
      view.focal = Math.min(along / long, wide / 125) * 2 * view.dist / h;
      g.begin(); for (const i of items) g.solid(view, i); for (const i of items) g.edges(view, i, EDGE, .55);
      labels.classList.toggle('on', shown > .93); section.classList.toggle('out', shown > .25);
      let below = 1e9;
      if (shown > .8) for (const t of tags) {
        const i = items[parts.indexOf(t.part)], c = add(i.pose.p, qrot(i.pose.q, t.part.mid)); if (t.part.link !== 3 && t.part.id !== 'i6') { c[0] = 0; c[1] = 0; }
        const v = qrot(view.q, c.map((x, k) => x - view.center[k])), d = view.dist - v[2];
        const sx = (v[0] * view.focal * h / w / d + view.shift[0] + 1) / 2 * w, sy = (1 - v[1] * view.focal / d - view.shift[1]) / 2 * h, bw = t.s.offsetWidth, bh = t.s.offsetHeight;
        const row = Math.min(sy, below - 22); below = row;
        const len = narrow ? w * .2 : h * .145 + (t.tier ? 34 : 0) + (t.part.id === 'i4' ? 62 : 0);
        t.s.className = narrow ? 'side' : t.up ? 'up' : 'down'; t.s.style.setProperty('--l', `${narrow ? w * .09 : (len + (HIGH[t.part.id] ?? 0) * h) * (t.part.id === 'i6' ? .28 : t.part.id === 'i11' ? .68 : .5)}px`);
        t.s.style.translate = narrow ? `${Math.min(w - bw - 8, sx + len)}px ${row - bh / 2}px` : `${clamp(sx - bw / 2, 8, w - bw - 8)}px ${t.up ? sy - len - bh - (HIGH[t.part.id] ?? 0) * h : sy + len}px`;
      }
      return !still || shown !== goal;
    });
    g.wake = wake; addEventListener('scroll', wake, { passive: true });
  }

  // ---- the kernel, in workers that share one compiled module
  let compiled = null;
  const compile = () => (compiled ??= fetch(window.ENGINE).then(async (r) => { if (!r.ok) throw Error(`The kernel didn't load (${r.status})`); return WebAssembly.compile(await r.arrayBuffer()); }).catch((e) => { compiled = null; throw e; }));
  async function kernel() {
    const worker = new Worker('kernel-worker.js'), waiting = new Map(); let next = 1;
    worker.onmessage = ({ data }) => { const p = waiting.get(data.id); waiting.delete(data.id); if (data.failed) p[1](Error(data.failed)); else p[0](data.out); };
    worker.onerror = (e) => { for (const p of waiting.values()) p[1](Error(e.message)); waiting.clear(); };
    const ask = (op, extra) => new Promise((yes, no) => { const id = next++; waiting.set(id, [yes, no]); worker.postMessage({ id, op, ...extra }); });
    await ask('start', { module: await compile() });
    return {
      async call(name, args = {}) { const r = await ask('call', { name, args }); if (r.error) throw Error(r.text); return r; },
      // Every feature has to have been built.
      async change(name, args) { const r = await this.call(name, args), at = r.text.indexOf('{'), bad = at < 0 ? null : JSON.parse(r.text.slice(at)).features?.find((f) => !['rebuilt', 'reused'].includes(f.state)); if (bad) throw Error(`${bad.name}: ${bad.error ?? bad.state}`); return r; },
      mesh: () => ask('mesh'), stl: () => ask('stl'),
    };
  }
  const save = (data, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  const near = (el, f) => new IntersectionObserver(([e], o) => { if (e.isIntersecting) { o.disconnect(); f(); } }, { rootMargin: '700px' }).observe(el);

  // ---- the gear set
  function gearSet() {
    const canvas = $('#set'), state = $('#live-state'), GEARS = ['sun', 'planet', 'ring'];
    const COLOR = { sun: [1, .71, .14], planet: [.27, .43, .98], ring: [.72, .76, .82] };
    const want = { sun: 18, planet: 21, m: 1, b: 10, n: 3 };
    let raw = {}, mesh = {}, built = null, k = null, busy = false, again = false, turn = 0, size = 74, flash = 0, spin = -.5, tilt = .42;
    const g = stage(canvas, (g) => { mesh = Object.fromEntries(Object.entries(raw).map(([n, m]) => [n, g.load(m)])); });
    dragging(canvas, (dx, dy) => { spin += dx * .007; tilt = clamp(tilt + dy * .005, -1.4, 1.4); wake(); });

    const fits = (n) => (want.sun + want.planet) * Math.sin(Math.PI / n) > want.planet + 2.4;
    const buttons = [2, 3, 4, 5, 6].map((n) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = n; b.addEventListener('click', () => { want.n = n; if (built) built.n = n; tell(); wake(); }); $('#planets').append(b); return b; });
    const tell = () => {
      while (want.n > 2 && !fits(want.n)) want.n--;
      if (built) built.n = Math.min(built.n, want.n);
      buttons.forEach((b, i) => { b.disabled = !fits(i + 2); b.setAttribute('aria-pressed', want.n === i + 2); });
      const ring = want.sun + 2 * want.planet; $('#r-ring').textContent = ring; $('#r-ratio').textContent = (1 + ring / want.sun).toFixed(2);
    };
    for (const [key, name, a, b, step, unit] of [['sun', 'Sun teeth', 12, 36, 1, ''], ['planet', 'Planet teeth', 12, 36, 1, ''], ['m', 'Tooth size', .8, 2, .1, ''], ['b', 'Width', 5, 20, 1, ' mm']]) {
      const l = document.createElement('label'), s = document.createElement('span'), r = document.createElement('input'), o = document.createElement('output');
      s.textContent = name; r.type = 'range'; r.min = a; r.max = b; r.step = step; r.value = want[key]; o.textContent = want[key] + unit; l.append(s, r, o); $('#vars').append(l);
      r.addEventListener('input', () => { want[key] = +r.value; o.textContent = r.value + unit; tell(); rebuild(); });
    }
    const values = (n, v) => { const ring = v.sun + 2 * v.planet, both = { m: v.m, b: v.b }; return n === 'sun' ? { ...both, z_sun: v.sun } : n === 'planet' ? { ...both, z_planet: v.planet, d_bore: 'min(11, m * (z_planet - 2.5) * 0.62)' } : { ...both, z_planet: v.planet, z_ring: ring, d_ring: 'm * z_ring + 10.5 * m' }; };
    /** Each gear in a kernel of its own, at the same time. While one is at it, only the newest values wait. */
    async function rebuild() {
      if (!k) return; if (busy) { again = true; return; }
      busy = true;
      do {
        again = false; const v = { ...want }, t = performance.now();
        try {
          const made = await Promise.all(GEARS.map(async (n) => { await k[n].change('parameter_set', { values: values(n, v), mass: false }); return k[n].mesh(); }));
          const ms = performance.now() - t;
          GEARS.forEach((n, i) => { if (mesh[n]) g.drop(mesh[n]); raw[n] = made[i]; mesh[n] = g.load(made[i]); });
          built = { ...v, n: Math.min(v.n, want.n) }; flash = 1; state.textContent = '';
          $('#r-ms').textContent = `${Math.round(ms)} ms`; $('#r-faces').textContent = made[0].faces + made[1].faces * want.n + made[2].faces; wake();
        } catch (e) { console.warn(e); state.textContent = `The kernel refused that: ${e.message}`; }
      } while (again);
      busy = false;
    }
    const wake = loop(canvas, (dt) => {
      if (!g.fit() || !built) return false;
      if (!still) turn += dt * .32; flash *= Math.exp(-dt * 4); if (flash < .01 || still) flash = 0;
      const { sun, planet, m, b, n } = built, ring = sun + 2 * planet, a = m * (sun + planet) / 2, goal = m * (ring + 10.5);
      size = still ? goal : size + (goal - size) * (1 - Math.exp(-dt * 6));
      const w = canvas.clientWidth, h = canvas.clientHeight, view = { center: [0, 0, 24 + b / 2], q: qmul(qaxis(X, -tilt), qaxis(Y, spin)), dist: size * 6, plane: -size * .5, light: [-.2, -.3, -1], shadow: 2, shift: [0, .02] };
      view.focal = Math.min(1, w / h) * 1.62 * view.dist / size;
      // The ring stands still. Planets sit where their teeth fit both, as evenly as that allows, and roll in the ring.
      const items = [{ m: mesh.ring, color: COLOR.ring }, { m: mesh.sun, color: COLOR.sun, pose: { p: [0, 0, 0], q: qaxis(Z, turn * (1 + ring / sun)) } }];
      for (let i = 0; i < n; i++) { const at = turn + Math.round(i * (sun + ring) / n) * 2 * Math.PI / (sun + ring); items.push({ m: mesh.planet, color: COLOR.planet, pose: { p: [a * Math.cos(at), a * Math.sin(at), 0], q: qaxis(Z, at * (1 - ring / planet)) } }); }
      g.begin(); g.shadow(view, items, isDark() ? [0, 0, 0, .3] : [.03, .06, .2, .13]);
      for (const i of items) g.solid(view, i);
      const f = flash; for (const i of items) g.edges(view, i, [.04 + .96 * f, .05 + .6 * f, .07, .85], .6 + f * .9);
      return !still || size !== goal && Math.abs(size - goal) > .05 || flash > 0;
    });
    g.wake = wake; tell();
    for (const b of $('#saves').children) { b.disabled = true; b.addEventListener('click', async () => { const n = b.dataset.gear, z = { sun: built.sun, planet: built.planet, ring: built.sun + 2 * built.planet }[n]; save((await k[n].call('export', { format: 'step' })).text, `${n}-${z}-teeth.step`); }); }
    if (!served) { state.textContent = 'The kernel runs once this page is on a web server.'; return; }
    near(canvas, async () => {
      try {
        const docs = await (await fetch('assets/gearset.json')).json();
        k = Object.fromEntries(await Promise.all(GEARS.map(async (n) => { const e = await kernel(); await e.call('document_open', { text: JSON.stringify(docs[n]), mass: false }); return [n, e]; })));
        await rebuild(); for (const b of $('#saves').children) b.disabled = false;
      } catch (e) { console.warn(e); state.textContent = 'The kernel could not start in this browser.'; }
    });
  }

  // ---- the part an agent makes
  function agent() {
    const canvas = $('#holder'), thread = $('#thread'), list = $('#calls'), total = $('#total'), sliders = { bearing: $('#bearing'), plate: $('#plate') }, saves = [$('#save-step'), $('#save-stl')], again = $('#again'), compare = $('#compare');
    const corner = (i) => ({ between: [`f2:side.${i}`, `f2:side.${(i + 1) % 4}`] });
    const add_ = (name, says, feature) => ['feature_add', name, says, { name, feature }];
    const bolts = (points) => ({ type: 'hole', plane: 'f2:end', points, style: 'counterbore', size: 'M5', end: 'through_all' }), END = 'length / 2 - 9', SIDE = 'bearing / 2 - 2', neg = (e) => `0 - (${e})`;
    const TWO = bolts([[neg(END), 0], [END, 0]]), FOUR = bolts([[neg(END), neg(SIDE)], [END, neg(SIDE)], [END, SIDE], [neg(END), SIDE]]);
    const STEPS = [
      ['parameter_set', 'Sizes', 'bearing 22, seat 7, plate 8 mm', { values: { bearing: 22, seat: 7, plate: 8, length: 'bearing + 54' } }],
      add_('Outline', 'a rectangle, as long as bearing + 54', { type: 'sketch', regions: [{ outer: { type: 'rect', x: '0 - length / 2', y: '0 - bearing / 2 - 7', w: 'length', h: 'bearing + 14' } }] }),
      add_('Plate', 'extruded by plate', { type: 'extrude', sketch: 1, length: 'plate' }),
      add_('Corners', 'rounded, 8 mm', { type: 'fillet', edges: { any: [0, 1, 2, 3].map(corner) }, radius: 8 }),
      add_('Housing', 'a cylinder, bearing + 10 across', { type: 'solid', shape: 'cylinder', radius: 'bearing / 2 + 5', height: 'plate + seat + 1', mode: 'add' }),
      add_('Bearing seat', 'bored to bearing and seat', { type: 'hole', plane: 'f4:end', points: [[0, 0]], style: 'counterbore', diameter: 'bearing - 8', cbore_diameter: 'bearing', cbore_depth: 'seat', end: 'through_all' }),
      add_('Bolt holes', 'two M5, heads sunk', TWO),
      add_('Edge', 'chamfered, 0.8 mm', { type: 'chamfer', edges: { between: ['f4:end', 'f4:side.0'] }, distance: .8 }),
    ];
    const rows = STEPS.map(([, name, says]) => { const li = document.createElement('li'), b = document.createElement('b'), o = document.createElement('output'), s = document.createElement('span'); b.textContent = name; s.textContent = says; li.append(b, s, o); list.append(li); return { li, o }; });
    let raw = null, m = null, k = null, spin = -.6, tilt = -1, turning = true, pop = 0, said = null, asked = null;
    const g = stage(canvas, (g) => { if (raw) m = g.load(raw); });
    dragging(canvas, (dx, dy) => { turning = false; spin += dx * .008; tilt = clamp(tilt + dy * .006, -2.6, .3); wake(); });
    const wake = loop(canvas, (dt) => {
      if (!g.fit()) return false;
      if (turning && !still) spin += dt * .3; pop *= Math.exp(-dt * 3.5); if (pop < .01 || still) pop = 0;
      const w = canvas.clientWidth, h = canvas.clientHeight, view = { center: [0, 0, 7], q: qmul(qaxis(X, tilt), qaxis(Z, spin)), dist: 420, plane: 0, light: [.35, .3, -1], shadow: 1, shift: [0, 0] };
      view.focal = Math.min(1, w / h / 1.25) * 2 * view.dist / 88;
      g.begin(); if (!m) return false;
      const it = { m, color: [.93, .95, .99] };
      g.shadow(view, [it], isDark() ? [0, 0, 0, .32] : [.03, .06, .2, .15]); g.solid(view, it); g.edges(view, it, [.1 + .9 * pop, .14 + .5 * pop, .3 * (1 - pop), .9], .8 + pop);
      return (turning && !still) || pop > 0;
    });
    g.wake = wake;
    const show = async () => { const made = await k.mesh(); if (m) g.drop(m); raw = made.idx.length ? made : null; m = raw && g.load(raw); pop = 1; wake(); };
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const lock = (on) => { for (const x of [...Object.values(sliders), ...saves, again]) x.disabled = on; };
    const tag = (name, text, props = {}) => Object.assign(document.createElement(name), { textContent: text, ...props });
    const say = (who, text) => { const d = tag('div', '', { className: `say ${who}` }), p = tag('p', text); d.append(tag('b', who === 'you' ? 'You' : 'Claude'), p); thread.append(d); return { d, p }; };
    const weigh = async () => JSON.parse((await k.call('mass_properties')).text).volume;
    const grams = (v) => `${Math.round(v * .0027)} g in aluminium`;
    const button = (text, f, className = '') => { const b = tag('button', text, { type: 'button', className }); b.addEventListener('click', () => { Promise.resolve(f()).catch(failed); }); return b; };
    /** What can be asked for next. */
    const offer = () => { asked = tag('div', '', { className: 'asks' }); asked.append(button('Ask Claude for four bolts', propose, 'yes')); thread.append(asked); };
    async function run() {
      lock(true); compare.hidden = true; said = null; while (thread.children.length > 2) thread.lastChild.remove();
      for (const [n, v] of [['bearing', 22], ['plate', 8]]) { sliders[n].value = v; $(`#${n}-out`).textContent = `${v} mm`; }
      rows.forEach((r) => { r.li.className = ''; r.o.textContent = ''; }); total.textContent = '';
      await k.call('document_new'); if (m) { g.drop(m); m = raw = null; wake(); }
      for (const [i, [tool, , , args]] of STEPS.entries()) {
        const r = await k.change(tool, args);
        rows[i].li.className = 'done'; rows[i].o.textContent = `${r.ms < 10 ? r.ms.toFixed(1) : Math.round(r.ms)} ms`;
        if (i > 1) await show();
        if (!still) await pause(620);
      }
      total.textContent = `Done: ${grams(await weigh())}. Your turn. Change the bearing or the plate, and the rest follows.`;
      lock(false); offer();
    }
    /** Claude's change is made beside yours: both are there to look at until it's decided. */
    async function propose() {
      lock(true); asked.remove(); said = null; for (const x of thread.querySelectorAll('.turned-down')) x.remove();
      const question = say('you', 'Can it take four bolts instead of two?');
      const mine = raw, before = await weigh();
      const r = await k.change('feature_edit', { id: 6, feature: FOUR }), after = await weigh(), theirs = await k.mesh();
      const put = (x) => { if (m) g.drop(m); raw = x; m = g.load(x); pop = 1; wake(); };
      const look = (side) => { for (const b of compare.children) b.setAttribute('aria-pressed', b.dataset.side === side); put(side === 'yours' ? mine : theirs); };
      if (!still) await pause(500);
      const { d } = say('claude', `Yes. I made it on a branch in ${Math.round(r.ms)} ms, so yours hasn’t changed. Only Bolt holes is different: four M5 near the corners, ${Math.abs((after - before) * .0027).toFixed(1)}\u00a0g ${after < before ? 'lighter' : 'heavier'}.`);
      for (const b of compare.children) b.onclick = () => look(b.dataset.side);
      look('claude'); compare.hidden = false;
      const choice = tag('div', '', { className: 'decide' }), done = async (take) => {
        choice.remove(); compare.hidden = true;
        if (take) put(theirs); else { for (const x of [question.d, d]) x.classList.add('turned-down'); await k.change('feature_edit', { id: 6, feature: TWO }); put(mine); offer(); }
        const p = tag('p', take ? 'Accepted. It’s part of your model now, and still follows the sizes you set.' : 'Discarded. Your part is as it was.'); p.style.marginTop = '12px'; d.append(p); if (asked.isConnected) thread.append(asked); lock(false);
      };
      choice.append(button('Accept', () => done(true), 'yes'), button('Discard', () => done(false))); d.append(choice);
    }
    let busy = false, more = false;
    for (const [n, slider] of Object.entries(sliders)) slider.addEventListener('input', async () => {
      $(`#${n}-out`).textContent = `${slider.value} mm`; if (busy) { more = true; return; } busy = true;
      if (asked) for (const b of asked.children) b.disabled = true;
      do {
        more = false; const values = { bearing: +sliders.bearing.value, plate: +sliders.plate.value };
        if (!said) { said = say('you', ''); said.note = tag('small', ''); said.d.append(said.note); if (asked?.isConnected) thread.append(asked); }
        try { const r = await k.change('parameter_set', { values }); await show(); said.p.textContent = `Bearing ${values.bearing} mm, plate ${values.plate} mm.`; said.note.textContent = `Rebuilt in ${Math.round(r.ms)} ms`; } catch (e) { said.note.textContent = `The kernel refused that: ${e.message}`; }
      } while (more);
      busy = false; if (asked) for (const b of asked.children) b.disabled = false;
    });
    saves[0].addEventListener('click', async () => save((await k.call('export', { format: 'step' })).text, 'holder.step'));
    saves[1].addEventListener('click', async () => save(await k.stl(), 'holder.stl'));
    const failed = (e) => { console.warn(e); total.textContent = `The kernel could not run here: ${e.message}`; };
    again.addEventListener('click', () => run().catch(failed));
    if (!served) { rows.forEach((r) => { r.li.className = 'done'; }); total.textContent = 'The kernel runs once this page is on a web server.'; return; }
    let ready = null; const load = () => { if (!ready) { ready = kernel(); ready.catch(() => {}); } return ready; }; near(canvas, load);
    new IntersectionObserver(([e], o) => { if (!e.isIntersecting) return; o.disconnect(); load().then((x) => { k = x; return run(); }).catch(failed); }, { threshold: [.05, .2] }).observe($('.agent'));
  }

  for (const [f, id] of [[gearbox, '#gears'], [gearSet, '#set'], [agent, '#holder']]) try { f(); } catch (e) { console.warn(e); const c = $(id); c.dataset.instead ??= 'assets/icon.svg'; plain(c); }

  // ---- the app itself, in a frame
  if (!served) $('#launch').hidden = true;
  $('#launch button').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true; b.textContent = 'Starting';
    const frame = document.createElement('iframe'); frame.title = 'schmishape'; frame.src = 'app/index.html'; frame.allow = 'fullscreen; clipboard-write';
    const text = await (await fetch('assets/planetary.sshape')).text();
    frame.style.cssText = 'position:absolute;opacity:0;pointer-events:none'; $('#shot').append(frame);
    try {
      const until = Date.now() + 30000; while (!frame.contentWindow.schmishape?.openDocumentFile) { if (Date.now() > until) throw Error('The app took too long'); await new Promise((r) => setTimeout(r, 60)); }
      await frame.contentWindow.schmishape.openDocumentFile(text, 'planetary.sshape');
      frame.style.cssText = ''; $('#launch').remove(); $('#shot-light').remove(); $('#shot-dark').remove(); $('#run-note').hidden = false; $('#full').addEventListener('click', () => frame.requestFullscreen());
    } catch (err) { console.warn(err); frame.remove(); b.disabled = false; b.textContent = 'Try again'; }
  });
})();
