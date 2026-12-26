// What a subassembly brings into the assembly above, without a browser or kernel. Usage: node scripts/test-sub.mjs
import { registerHooks } from 'node:module';

registerHooks({ resolve: (s, c, next) => next(/^\.\.?\//.test(s) && !/\.\w+$/.test(s) ? `${s}.ts` : s, c) });
const { bringUp, upToNow, uses, anchors, topOf, withLimits } = await import('../src/assembly/sub.ts');
const { patternAxis } = await import('../src/assembly/extras.ts');

let passed = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failures.push(name); console.log(`  FAIL ${name}  ${detail}`); }
};
const at = (p = [0, 0, 0], q = [0, 0, 0, 1]) => ({ p, q }), h = Math.SQRT1_2;
const inst = (id, p, more = {}) => ({ id, tab: 't1', body: id, number: 1, name: null, pose: at(p), fixed: false, hidden: false, ...more });
const spot = { kind: 'face', ref: 'f', how: 'c', frame: { o: [0, 0, 0], x: [1, 0, 0], z: [0, 0, 1] } };
const mate = (id, a, b, more = {}) => ({ id, name: id, type: 'revolute', a, b, ca: spot, cb: spot, flip: false, quarter: 0, suppressed: false, ...more });
const asm = (more = {}) => ({ format: 'schmishape-assembly', version: 1, instances: [], mates: [], next: 9, ...more });
const sub = (id, tab, more = {}) => ({ id, tab, number: 1, name: null, locked: false, at: at(), ...more });
const near = (a, b) => a.every((v, k) => Math.abs(v - b[k]) < 1e-9);
const of = (d, id) => d.instances.find((i) => i.id === id);

const gripper = () => asm({
  instances: [inst('i1', [10, 0, 0], { fixed: true }), inst('i2', [10, 5, 0]), inst('i3', [0, 0, 7], { fixed: true })],
  mates: [mate('m4', 'i2', 'i1', { turned: 20 })],
  relations: [{ id: 'k5', name: 'Gear 1', type: 'gear', first: 'm4', second: 'm4', reverse: false, suppressed: false }],
  patterns: [{ id: 'p6', name: 'P', of: ['i2'], type: 'circular', axis: 'x', spacing: 1, degrees: 90, count: 4, suppressed: false }],
});
let tabs = { g: gripper(), top: asm({ instances: [inst('i1', [0, 0, 0])], mates: [mate('m2', 'i1', 'i5/i1')], subs: [sub('i5', 'g', { at: at([100, 0, 0], [0, 0, h, h]) })] }) };
const read = (t) => (tabs[t] ? JSON.parse(JSON.stringify(tabs[t])) : null);

let top = upToNow('top', read);
check('its parts come in under its id', top.instances.map((i) => i.id).join() === 'i1,i5/i1,i5/i2,i5/i3', top.instances.map((i) => i.id).join());
check('placed and turned as a whole', near(of(top, 'i5/i2').pose.p, [95, 10, 0]), `${of(top, 'i5/i2').pose.p}`);
check('its mates come before the assembly’s own', top.mates.map((m) => m.id).join() === 'i5/m4,m2' && top.mates[0].a === 'i5/i2' && top.mates[0].turned === 20);
check('what it has fixed isn’t fixed here, but holds together', !of(top, 'i5/i1').fixed && Object.keys(top.groups[0].poses).join() === 'i5/i1,i5/i3');
check('its relation is between its own mates', top.relations[0].first === 'i5/m4');
const axis = patternAxis(top, top.patterns[0].axis, () => ({ faces: [], edges: [] }));
check('a pattern about its X goes about where that is here', near(axis.dir, [0, 1, 0]) && Math.abs(axis.point[0] - 100) < 1e-9, JSON.stringify(axis));

// Moved here, then changed there.
of(top, 'i5/i2').pose = at([1, 2, 3]);
of(top, 'i5/i1').pose = at([0, 0, 50]);
of(top, 'i5/i1').fixed = true;
top.mates[0].turned = 380;
tabs.top = top;
tabs.g.instances.push(inst('i8', [10, 0, 9]));
tabs.g.instances = tabs.g.instances.filter((i) => i.id !== 'i3');
tabs.g.mates[0].limits = { turn: [0, 90] };
top = upToNow('top', read);
check('a part stays where it has got to', near(of(top, 'i5/i2').pose.p, [1, 2, 3]) && top.mates[0].turned === 380);
check('a change there comes in', !of(top, 'i5/i3') && top.mates[0].limits.turn[1] === 90);
check('a new part goes where it is beside the others', near(of(top, 'i5/i8').pose.p, [0, 0, 59]), `${of(top, 'i5/i8').pose.p}`);
check('fixed here stays fixed, and one alone needs no holding together', of(top, 'i5/i1').fixed && !top.groups);
check('the assembly’s own mate stays', top.mates.at(-1).id === 'm2');
check('it can be brought up twice with nothing changed', JSON.stringify(bringUp(JSON.parse(JSON.stringify(top)), read)) === JSON.stringify(top));
check('fixing it fixes what it has fixed itself', anchors(read('g'), top.subs[0]).join() === 'i5/i1');

// Limits of its own here.
{
  const mine = top.mates.findIndex((m) => m.id === 'i5/m4'), own = JSON.parse(JSON.stringify(top));
  own.mates[mine] = withLimits(own.mates[mine], { limits: { turn: [-20, null] }, typed: { 'limits.turn.0': '-reach' } });
  tabs.g.mates[0].name = 'Knuckle';
  tabs.g.mates[0].limits = { turn: [5, 50] };
  bringUp(own, read);
  check('a mate keeps the limits it has here, and the rest follows', own.mates[mine].limits.turn.join() === '-20,' && own.mates[mine].typed['limits.turn.0'] === '-reach' && own.mates[mine].name.endsWith('Knuckle') && own.mates[mine].ownLimits, JSON.stringify(own.mates[mine]));
  check('its own assembly keeps its own', tabs.g.mates[0].limits.turn.join() === '5,50' && !tabs.g.mates[0].ownLimits);
  tabs.high = asm({ subs: [sub('i1', 'own')] });
  tabs.own = own;
  const high = upToNow('high', read).mates.find((m) => m.id === 'i1/i5/m4');
  check('one further up gets them as the subassembly’s', high.limits.turn[0] === -20 && !high.ownLimits, JSON.stringify(high));
  const none = JSON.parse(JSON.stringify(own));
  none.mates[mine] = withLimits(none.mates[mine], {});
  bringUp(none, read);
  check('it can have none here', !none.mates[mine].limits && !none.mates[mine].typed && none.mates[mine].ownLimits);
  delete tabs.own; delete tabs.high;
}

top.subs[0].locked = true;
tabs.top = top;
top = upToNow('top', read);
check('locked, its parts are as they are there', near(of(top, 'i5/i2').pose.p, [0, 5, 50]) && top.mates[0].suppressed && Object.keys(top.groups[0].poses).length === 3, JSON.stringify(of(top, 'i5/i2').pose.p));

tabs.over = asm({ subs: [sub('i1', 'top'), sub('i2', 'top', { number: 2 })] });
const over = upToNow('over', read);
check('one in one in one', of(over, 'i1/i5/i2') && of(over, 'i2/i5/i2') && over.subs.map((s) => s.id).join() === 'i2,i2/i5,i1/i5,i1' || over.subs.some((s) => s.id === 'i1/i5'), over.subs.map((s) => s.id).join());
check('the way down starts at the top', topOf('i1/i5/i2') === 'i1' && topOf('i4') === null);
check('an assembly can’t go into itself', uses('over', 'g', read) && !uses('g', 'over', read) && uses('g', 'g', read));
tabs.g.subs = [sub('i9', 'over')];
check('one that has got into itself all the same still opens', !!upToNow('over', read));
delete tabs.g;
check('with its assembly deleted, its parts stay', !!of(upToNow('top', read), 'i5/i2'));

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
