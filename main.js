// The 3D views show geometry made by the CoreShape kernel in schmishape, packed in assets/models.js. live.js has those that need the kernel itself.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const M = window.MODELS;
  const unbase = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer;
  const bytes = unbase(M.bin);
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  const wakers = [];

  /** Packed small in the file, and plain floats for the graphics card, which some drivers insist on. */
  const floats = (Kind, from, at, most) => Float32Array.from(new Kind(from, ...at), (x) => x / most);
  const unpack = (m, from) => ({ lo: m.lo, size: m.size, pos: floats(Uint16Array, from, m.pos, 65535), nor: floats(Int8Array, from, m.nor, 127), idx: Uint32Array.from(new (m.wide ? Uint32Array : Uint16Array)(from, ...m.idx)), seg: floats(Uint16Array, from, m.seg, 65535) });

  // ---- small vector helpers, quaternions as [x, y, z, w]
  const qmul = ([ax, ay, az, aw], [bx, by, bz, bw]) => [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
  const qrot = (q, v) => qmul(qmul(q, [...v, 0]), [-q[0], -q[1], -q[2], q[3]]).slice(0, 3);
  const qaxis = (a, t) => { const s = Math.sin(t / 2); return [a[0] * s, a[1] * s, a[2] * s, Math.cos(t / 2)]; };
  const add = (a, b) => a.map((x, i) => x + b[i]);
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const ease = (t) => (t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
  const HOME = { p: [0, 0, 0], q: [0, 0, 0, 1] };

  const COMMON = `#version 300 es
  precision highp float; precision highp int;
  uniform vec3 lo, partP, center, light; uniform float size, zs, plane; uniform vec4 partQ, viewQ; uniform vec4 cam; uniform vec2 shift; uniform int shadow;
  vec3 rot(vec4 q, vec3 v) { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
  vec3 toView(vec3 a) {
    vec3 v = lo + a * size; v.z *= zs; v = rot(partQ, v) + partP;
    if (shadow == 1) v += light * ((v.z - plane) / -light.z);
    v = rot(viewQ, v - center);
    if (shadow == 2) v += light * ((v.z - plane) / -light.z);
    return v;
  }
  // cam: distance, focal length, 1 / aspect, depth range
  vec4 project(vec3 v) { float w = cam.x - v.z; return vec4(v.x * cam.y * cam.z + shift.x * w, v.y * cam.y + shift.y * w, (w - cam.x) / cam.w * w, w); }`;
  const FACE_V = COMMON + `
  layout(location=0) in vec3 pos; layout(location=1) in vec3 nor; out vec3 n; out vec3 at;
  void main() { at = toView(pos); n = rot(viewQ, rot(partQ, nor)); gl_Position = project(at); }`;
  const FACE_F = `#version 300 es
  precision highp float; precision highp int; in vec3 n; in vec3 at; uniform vec4 color; uniform vec4 cam; uniform int shadow; out vec4 o;
  void main() {
    if (shadow > 0) { o = color; return; }
    vec3 N = normalize(n), V = normalize(vec3(0, 0, cam.x) - at);
    if (dot(N, V) < 0.) N = -N;
    float key = max(dot(N, normalize(vec3(.12, .6, .8))), 0.), fill = max(dot(N, normalize(vec3(.8, -.1, .5))), 0.);
    float spec = pow(max(dot(N, normalize(normalize(vec3(.12, .6, .8)) + V)), 0.), 40.);
    vec3 c = color.rgb * (vec3(.38, .4, .46) + key * vec3(.54, .52, .48) + fill * vec3(.06, .07, .09)) + spec * .05;
    o = vec4(c, 1);
  }`;
  const LINE_V = COMMON + `
  layout(location=0) in vec2 quad; layout(location=1) in vec3 a; layout(location=2) in vec3 b; uniform vec2 px; uniform float width;
  void main() {
    vec4 A = project(toView(a)), B = project(toView(b)); vec2 d = (B.xy / B.w - A.xy / A.w) / px; float l = length(d); d = l > 1e-5 ? d / l : vec2(1, 0);
    vec4 p = quad.x < .5 ? A : B; p.xy += (vec2(-d.y, d.x) * quad.y + d * (quad.x - .5) * .6) * width * px * p.w; p.z -= .0016 * p.w; gl_Position = p;
  }`;
  const LINE_F = `#version 300 es
  precision highp float; precision highp int; uniform vec4 color; out vec4 o; void main() { o = vec4(color.rgb * color.a, color.a); }`;

  /** A picture in place of a 3D view that can't be drawn. */
  const plain = (canvas) => { if (canvas.hidden) return; canvas.hidden = true; const i = new Image(); i.src = canvas.dataset.instead; i.alt = canvas.getAttribute('aria-label').split('. ')[0]; i.className = 'instead'; canvas.after(i); };

  /** `build` loads what's to be drawn, again if the graphics driver starts over. */
  function stage(canvas, build) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true });
    if (!gl) throw Error('No WebGL here');
    let gone = 0;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gone = setTimeout(() => plain(canvas), 5000); });
    canvas.addEventListener('webglcontextrestored', () => { clearTimeout(gone); start(); api.wake?.(); });
    const program = (v, f) => {
      const p = gl.createProgram();
      for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(h)); gl.attachShader(p, h); }
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p) || 'The shaders don\'t link');
      const u = {}; for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
      return { p, u };
    };
    let face, line, quad, made = [];
    const buffer = (data, target = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); made.push(b); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
    const lines = (data) => {
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      buffer(data); for (const k of [1, 2]) { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 3, gl.FLOAT, false, 24, (k - 1) * 12); gl.vertexAttribDivisor(k, 1); }
      return { vao, n: data.length / 6 };
    };
    const load = (m) => {
      made = [];
      const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      buffer(m.pos); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      buffer(m.nor); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
      buffer(m.idx, gl.ELEMENT_ARRAY_BUFFER);
      return { vao, n: m.idx.length, lo: m.lo ?? [0, 0, 0], size: m.size ?? 1, edges: lines(m.seg), made };
    };
    const loose = (segments) => ({ lo: [0, 0, 0], size: 1, edges: lines(new Float32Array(segments)) });
    let dpr = 1;
    const fit = () => { dpr = Math.min(devicePixelRatio || 1, 2); const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } return w && h; };
    const set = (s, v, m, pose, zs, color, shadow) => {
      const { u } = s; gl.useProgram(s.p);
      gl.uniform3fv(u.lo, m.lo); gl.uniform1f(u.size, m.size); gl.uniform1f(u.zs, zs); gl.uniform3fv(u.partP, pose.p); gl.uniform4fv(u.partQ, pose.q);
      gl.uniform3fv(u.center, v.center); gl.uniform4fv(u.viewQ, v.q); gl.uniform4f(u.cam, v.dist, v.focal, canvas.height / canvas.width, v.dist); gl.uniform2fv(u.shift, v.shift);
      gl.uniform1i(u.shadow, shadow); gl.uniform1f(u.plane, v.plane); gl.uniform3fv(u.light, v.light); gl.uniform4fv(u.color, color);
      if (u.px) gl.uniform2f(u.px, 2 / canvas.width, 2 / canvas.height);
    };
    const api = {
      load, loose, fit,
      drop(m) { for (const b of m.made) gl.deleteBuffer(b); gl.deleteVertexArray(m.vao); gl.deleteVertexArray(m.edges.vao); },
      begin() { if (gl.isContextLost()) return; gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); },
      // Written over rather than blended, so shadows that overlap don't get darker.
      shadow(v, items, color) { gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); for (const i of items) { set(face, v, i.m, i.pose ?? HOME, i.zs ?? 1, color, v.shadow); gl.bindVertexArray(i.m.vao); gl.drawElements(gl.TRIANGLES, i.m.n, gl.UNSIGNED_INT, 0); } gl.enable(gl.BLEND); gl.enable(gl.DEPTH_TEST); },
      solid(v, i) { set(face, v, i.m, i.pose ?? HOME, i.zs ?? 1, [...i.color, 1], 0); gl.bindVertexArray(i.m.vao); gl.drawElements(gl.TRIANGLES, i.m.n, gl.UNSIGNED_INT, 0); },
      edges(v, i, color, width) { set(line, v, i.m, i.pose ?? HOME, i.zs ?? 1, color, 0); gl.uniform1f(line.u.width, width * dpr); gl.bindVertexArray(i.m.edges.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, i.m.edges.n); },
    };
    const start = () => { face = program(FACE_V, FACE_F); line = program(LINE_V, LINE_F); quad = buffer(new Float32Array([0, -1, 1, -1, 0, 1, 1, 1])); build(api); };
    start();
    return api;
  }

  /** Draws only while something moves and the canvas can be seen. */
  function loop(canvas, frame) {
    let seen = false, asked = false, last = 0;
    const run = (now) => { asked = false; const dt = Math.min(.1, (now - last) / 1000 || 0); last = now; if (seen && frame(dt)) ask(); };
    const ask = () => { if (!asked) { asked = true; requestAnimationFrame(run); } };
    const wake = () => { last = performance.now(); ask(); };
    new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) wake(); }).observe(canvas);
    new ResizeObserver(wake).observe(canvas); wakers.push(wake);
    return wake;
  }

  function dragging(canvas, turn) {
    let id = null, x = 0, y = 0;
    canvas.addEventListener('pointerdown', (e) => { id = e.pointerId; x = e.clientX; y = e.clientY; canvas.setPointerCapture(id); });
    canvas.addEventListener('pointermove', (e) => { if (e.pointerId !== id) return; turn(e.clientX - x, e.clientY - y); x = e.clientX; y = e.clientY; });
    for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => { id = null; });
    return () => id !== null;
  }

  // ---- the bracket and its history
  function hero() {
    const canvas = $('#part'), B = M.bracket, T = 20;
    let mesh, profile, holes;
    const closed = (pts, z) => pts.flatMap((p, i) => { const q = pts[(i + 1) % pts.length]; return [...p, z, ...q, z]; });
    const ring = (x, y, r) => Array.from({ length: 48 }, (_, i) => [x + r * Math.cos(i * Math.PI / 24), y + r * Math.sin(i * Math.PI / 24)]);
    const HOLES = [[25.2, 41], [-25.2, -41]];
    const marks = HOLES.flatMap(([x, y]) => [...closed(ring(x, y, 5.5), T + .05), x - 3, y, T + .05, x + 3, y, T + .05, x, y - 3, T + .05, x, y + 3, T + .05]);
    const g = stage(canvas, (g) => { mesh = Object.fromEntries(Object.entries(B.meshes).map(([k, m]) => [k, g.load(unpack(m, bytes))])); profile = g.loose(closed(B.profile, 0)); holes = g.loose(marks); });
    const buttons = [...$('#steps').children].filter((e) => e.tagName === 'BUTTON'), readout = $('#readout');
    const REST = { yaw: .42, pitch: -.3 };
    let step = still ? 4 : 0, grow = still ? 1 : 0, yaw = REST.yaw, pitch = REST.pitch, vy = 0, clock = 0, touched = false, timer = 0;

    const show = (n) => {
      step = n; const s = B.steps[n];
      $('#steps').style.setProperty('--at', n + 1);
      buttons.forEach((b, i) => { b.classList.toggle('after', i > n); b.setAttribute('aria-pressed', i === n); });
      readout.textContent = s.volume ? `${s.volume.toLocaleString('en', { maximumFractionDigits: 0 })} mm³, ${s.faces} faces` : 'A sketch, no solid yet';
      wake();
    };
    const pick = (n) => { clearTimeout(timer); if (n !== step) show(n); };
    buttons.forEach((b, i) => b.addEventListener('click', () => pick(i)));
    // The rollback bar can be dragged along too.
    $('#steps').addEventListener('pointermove', (e) => { if (e.buttons & 1) { const r = $('#steps').getBoundingClientRect(); pick(Math.max(0, Math.min(4, Math.floor((e.clientX - r.left) / r.width * 5)))); } });
    const held = dragging(canvas, (dx, dy) => { touched = true; vy = dx * .008; yaw += vy; pitch = Math.max(-1.2, Math.min(1.2, pitch + dy * .006)); wake(); });

    const wake = loop(canvas, (dt) => {
      if (!g.fit()) return false;
      clock += dt;
      const goal = step ? 1 : 0; grow = still ? goal : grow + (goal - grow) * (1 - Math.exp(-dt * 7)); if (Math.abs(goal - grow) < .002) grow = goal;
      if (!held()) { if (touched) { yaw += vy; vy *= Math.exp(-dt * 4); } }
      const idle = touched || still ? 0 : Math.sin(clock * .5) * .16;
      const w = canvas.clientWidth, h = canvas.clientHeight, narrow = w <= 900;
      // Beside the words where there's room, and under them where there isn't.
      const view = { center: [0, 0, T / 2], q: qmul(qaxis([1, 0, 0], pitch), qaxis([0, 1, 0], yaw + idle)), dist: 420, plane: -46, light: [-.3, -.42, -1], shadow: 2 };
      const box = canvas.getBoundingClientRect(), from = $('.hero-copy .actions').getBoundingClientRect().bottom - box.top, to = $('.history').getBoundingClientRect().top - box.top;
      const tall = narrow ? Math.min(w * .8, (to - from) * .8) : Math.min(h * .62, w * .38);
      view.focal = (tall / h) * 2 * view.dist / 118; view.shift = narrow ? [0, 1 - (from + to) / h] : [.49, .06];
      g.begin();
      const it = { m: mesh[step >= 4 ? 'chamfer' : step >= 3 ? 'holes' : 'extrude'], zs: grow, color: [.97, .98, 1] };
      if (grow > .01) { g.shadow(view, [it], [.01, .03, .2, .3]); g.solid(view, it); g.edges(view, it, [.1, .16, .4, .75], .7); }
      if (step === 0) g.edges(view, { m: profile }, [1, 1, 1, 1], 1.5);
      if (step === 2) g.edges(view, { m: holes }, [.85, .47, 0, 1], 1.5);
      return (!touched && !still) || grow !== goal || Math.abs(vy) > 1e-4;
    });
    g.wake = wake; show(step);
    if (!still) { const next = () => { if (step < 4) { show(step + 1); timer = setTimeout(next, 850); } }; timer = setTimeout(next, 900); }
  }

  // ---- the robot arm
  function arm() {
    const canvas = $('#robot'), A = M.arm;
    let parts;
    const g = stage(canvas, (g) => { parts = A.parts.map((p) => ({ ...p, m: g.load(unpack(p, bytes)), rgb: rgb(p.color) })); });
    let apart = 0, wanted = 0;
    let q = [...A.positions.Ready], from = null, to = null, t = 1, spin = .55, tilt = .3, touched = false, timer = 0, current = 'Ready';
    // Taken apart: each link goes on along the arm, and its smaller parts off the biggest, the way they lie from it.
    const center = (p) => add(p.p, qrot(p.q, [0, 1, 2].map((i) => { let a = 9, b = -9; const s = new Uint16Array(bytes, ...p.pos); for (let k = i; k < s.length; k += 3) { const v = s[k] / 65535; if (v < a) a = v; if (v > b) b = v; } return p.lo[i] + (a + b) / 2 * p.size; })));
    const off = A.parts.map((p, i) => { const mates = A.parts.filter((o) => o.link === p.link), big = mates.reduce((a, b) => (a.size >= b.size ? a : b)); if (p === big) return [0, 0, 0]; const d = center(p).map((v, k) => v - center(big)[k]), k = d.map(Math.abs).indexOf(Math.max(...d.map(Math.abs))); return [0, 1, 2].map((n) => (n === k ? Math.sign(d[k] || 1) * (p.size < 30 ? 45 : 80) : 0)); });
    // As schmishape's own mechanism.ts places its links.
    const links = () => { const out = [HOME]; A.joints.forEach((j, i) => { const a = out[j.parent]; const turns = j.type === 'revolute'; let o = turns ? j.origin : add(j.origin, j.axis.map((x) => x * q[i] * 1000)); const far = Math.hypot(...o); if (apart && far > 1) o = o.map((v) => v * (1 + apart * 70 / far)); out.push({ p: add(a.p, qrot(a.q, o)), q: turns ? qmul(a.q, qaxis(j.axis, q[i])) : a.q }); }); return out; };

    const names = ['Ready', 'Upright', 'Reach', 'Pick'];
    const buttons = names.map((n) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = n; b.addEventListener('click', () => { touched = true; clearTimeout(timer); go(n); }); $('#positions').append(b); return b; });
    const mark = (n) => { current = n; buttons.forEach((b, i) => b.setAttribute('aria-pressed', names[i] === n)); };
    const sliders = [[0, 'Base'], [1, 'Shoulder'], [2, 'Elbow'], [3, 'Wrist']].map(([i, name]) => {
      const l = document.createElement('label'), s = document.createElement('span'), r = document.createElement('input'), o = document.createElement('output'), [a, b] = A.joints[i].limits;
      s.textContent = name; r.type = 'range'; r.min = Math.ceil(a * 180 / Math.PI); r.max = Math.floor(b * 180 / Math.PI); r.step = 1; l.append(s, r, o); $('#joints').append(l);
      r.addEventListener('input', () => { touched = true; clearTimeout(timer); t = 1; q[i] = r.value * Math.PI / 180; mark(null); o.textContent = `${r.value}°`; wake(); });
      return () => { const v = Math.round(q[i] * 180 / Math.PI) || 0; r.value = v; o.textContent = `${v}°`; };
    });
    const go = (n) => { from = [...q]; to = A.positions[n]; t = still ? 1 : 0; if (still) q = [...to]; mark(n); sliders.forEach((f) => f()); wake(); };
    dragging(canvas, (dx, dy) => { spin += dx * .008; tilt = Math.max(.02, Math.min(1.35, tilt + dy * .005)); wake(); });

    const wake = loop(canvas, (dt) => {
      if (!g.fit()) return false;
      if (t < 1) { t = Math.min(1, t + dt / 1.5); const e = ease(t); q = from.map((v, i) => v + (to[i] - v) * e); sliders.forEach((f) => f()); }
      apart = still ? wanted : apart + (wanted - apart) * (1 - Math.exp(-dt * 5)); if (Math.abs(wanted - apart) < .002) apart = wanted;
      const L = links(), w = canvas.clientWidth, h = canvas.clientHeight;
      const view = { center: [70, 0, 312], q: qmul(qaxis([1, 0, 0], tilt - Math.PI / 2), qaxis([0, 0, 1], spin)), dist: 2600, plane: 0, light: [.35, .3, -1], shadow: 1, shift: [0, 0] };
      view.focal = Math.min(1, w / h / 1.12) * 2 * view.dist / (800 + 330 * apart); view.center = [70, 0, 312 + 110 * apart];
      const items = parts.map((p, i) => { const l = L[p.link]; return { m: p.m, color: p.rgb, pose: { p: add(l.p, qrot(l.q, add(p.p, off[i].map((v) => v * apart)))), q: qmul(l.q, p.q) } }; });
      g.begin(); g.shadow(view, items, isDark() ? [0, 0, 0, .3] : [.02, .03, .05, .14]);
      for (const i of items) g.solid(view, i);
      for (const i of items) g.edges(view, i, [.04, .05, .07, .85], .6);
      return t < 1 || apart !== wanted;
    });
    $('#arm-explode').addEventListener('click', (e) => { touched = true; clearTimeout(timer); wanted = wanted ? 0 : 1; e.currentTarget.textContent = wanted ? 'Put together' : 'Take apart'; e.currentTarget.setAttribute('aria-pressed', !!wanted); wake(); });
    g.wake = wake; mark('Ready'); sliders.forEach((f) => f());
    // It goes through its positions once it's seen, until someone takes over.
    if (!still) new IntersectionObserver(([e], o) => { if (!e.isIntersecting) return; o.disconnect(); const next = () => { if (touched) return; go(names[(names.indexOf(current) + 1) % 4]); timer = setTimeout(next, 3200); }; timer = setTimeout(next, 900); }, { threshold: .4 }).observe(canvas);
  }

  for (const [f, id] of [[hero, '#part'], [arm, '#robot']]) try { f(); } catch (e) { console.warn(e); plain($(id)); }

  // ---- light and dark, for all below the top
  const setTheme = (t, chosen = true) => {
    document.documentElement.dataset.theme = t;
    if (chosen) try { localStorage.setItem('schmishape.theme', t); } catch { /* It's only not remembered. */ }
    for (const b of document.querySelectorAll('[data-theme-set]')) b.setAttribute('aria-pressed', b.dataset.themeSet === t);
    if ($('#shot-light')) { $('#shot-light').hidden = t === 'dark'; $('#shot-dark').hidden = t !== 'dark'; }
    wakers.forEach((w) => w());
  };
  setTheme(isDark() ? 'dark' : 'light', false);
  // The other colours open out from where it was pressed.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-set], #theme'); if (!b) return;
    const t = b.dataset.themeSet ?? (isDark() ? 'light' : 'dark'); if (t === document.documentElement.dataset.theme) return;
    if (still || !document.startViewTransition) return setTheme(t);
    const r = b.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(() => setTheme(t)).ready.then(() => document.documentElement.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: 650, easing: 'cubic-bezier(.3, 0, .2, 1)', pseudoElement: '::view-transition-new(root)' }), () => {});
  });

  for (const b of document.querySelectorAll('[data-copy]')) b.addEventListener('click', async () => {
    const from = $(b.dataset.copy);
    try { await navigator.clipboard.writeText(from.textContent); b.textContent = 'Copied'; }
    catch { getSelection().selectAllChildren(from); b.textContent = 'Selected'; }
    setTimeout(() => { b.textContent = 'Copy'; }, 1800);
  });

  window.Shape = { $, still, stage, loop, dragging, plain, unpack, unbase, isDark, qmul, qrot, qaxis, add, rgb, ease, HOME };
})();
