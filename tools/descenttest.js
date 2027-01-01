// A fall where there is no air, and a wing where there is little: src/skydive/air.js,
// descent.js and motion.js, in numbers.
import assert from 'node:assert/strict';
import { thinness, bare, jumpWords } from '../src/skydive/air.js';
import { Descent, DESCENT, safeSpeed } from '../src/skydive/descent.js';
import { Motion } from '../src/skydive/motion.js';
import { BEATS, OPENING, openingSeconds, automaticHeight } from '../src/skydive/opening.js';

// What air there is ---------------------------------------------------------------
const world = (pressureBar, more) => ({ atmoDensity: .5, atmosphere: { pressureBar }, ...more });
assert.equal(thinness(world(.49)), 0, 'home is as it was'); assert.equal(thinness(world(1.2)), 0);
assert.equal(thinness({ atmoDensity: .58 }), 0, 'a place that says nothing of its air has it');
assert.ok(bare(world(3e-15, { airless: true, atmoDensity: 0 })) && bare(world(.001)) && !bare(world(.01)));
let was = -1; for (const bar of [.3, .2, .1, .05, .02, .01, .006]) { const x = thinness(world(bar)); assert.ok(x > was && x <= 1, 'less air, a thinner fall'); was = x; }
assert.ok(thinness(world(.05)) > .3 && was > .95);
assert.equal(jumpWords('a', world(.5)), 'a'); assert.equal(jumpWords('a', world(0)), 'aBare');

// Down on the jets ------------------------------------------------------------------
function drop(from, { g = 1.6, dt = 1 / 60, keys = () => ({}), down = -3, ahead = 5, rough = () => 0 } = {}) {
  const d = new Descent().reset(down, ahead, 0); let agl = from, t = 0, fastest = 0, lit = null, free = 0, x = 0;
  while (agl > 0 && t < 900) {
    const k = keys(t, agl, d); d.update(dt, { g, agl, rise: rough(x + d.ahead * 1.2) - rough(x), ...k });
    const before = rough(x); x += d.ahead * dt; agl -= d.down * dt + rough(x) - before; t += dt; fastest = Math.max(fastest, d.down);
    if (lit === null && !k.brake && d.thrust > .2) lit = agl; if (d.thrust < .01) free += dt;
    for (const v of [d.down, d.ahead, d.aside, d.power, d.over]) assert.ok(Number.isFinite(v));
    assert.ok(d.power <= 1.36 && d.over <= DESCENT.over + 1e-9);
  }
  return { t, hit: d.down, across: Math.hypot(d.ahead, d.aside), fastest, lit, free, d };
}
assert.ok(safeSpeed(0) < 3 && safeSpeed(1000) > 150);
let worst = 0, slide = 0;
for (const g of [1.57, 3.14, 7.4, 17.6]) for (const from of [12, 45, 92, 420, 3000, 20000]) for (const dt of [1 / 144, 1 / 60, 1 / 20]) for (const drive of [false, true]) {
  const f = drop(from, { g, dt, keys: () => ({ drive }) }); worst = Math.max(worst, f.hit); slide = Math.max(slide, f.across);
  assert.ok(f.hit < 5.5 && f.hit > 1, `from ${from} m at ${g} m/s2, ${drive ? 'driven' : 'left alone'}, ${(1 / dt).toFixed(0)} frames: down at ${f.hit.toFixed(1)} m/s`);
  assert.ok(f.d.over < .25, 'and feet first'); assert.ok(f.across < 2.5, `hardly sliding: ${f.across.toFixed(1)}`);
}
// It is a fall, and silent, for most of the way; nothing holds the speed down.
const free = drop(3000), home = drop(3000, { g: 9.8 });
assert.ok(free.free / free.t > .75 && free.fastest > 85, `free for ${(100 * free.free / free.t).toFixed(0)} % of it, ${free.fastest.toFixed(0)} m/s`);
assert.ok(home.fastest > 170, 'no air, no end to the speed');
const driven = drop(3000, { keys: () => ({ drive: true }) }); assert.ok(driven.t < free.t * .55, `driven ${driven.t.toFixed(0)} s, not ${free.t.toFixed(0)}`);
// A held key brakes at any height, and can be let go of again.
const held = drop(2000, { keys: (t) => ({ brake: t > 20 && t < 40 }) }); assert.ok(held.t > 60);
const slow = new Descent().reset(120); for (let t = 0; t < 12; t += 1 / 60) slow.update(1 / 60, { brake: true, g: 1.6, agl: 4000 }); assert.ok(Math.abs(slow.down - DESCENT.held) < .6, `held at ${slow.down.toFixed(1)}`);
// Over the ground: what is carried is kept, up to a speed, and given up before the landing, hills or none.
const far = new Descent().reset(0, 0, 0); for (let t = 0; t < 3; t += 1 / 60) far.update(1 / 60, { fore: 1, g: 1.6, agl: 9000 }); const went = far.ahead;
for (let t = 0; t < 5; t += 1 / 60) far.update(1 / 60, { g: 1.6, agl: 9000 }); assert.ok(went > 18 && Math.abs(far.ahead - went) < .2, 'nothing slows one down aside');
for (const g of [1.57, 7.4]) { const f = drop(900, { g, keys: () => ({ fore: 1 }), rough: (x) => 60 * Math.sin(x / 90) }); assert.ok(f.hit < 9 && f.across < 6, `into the hills at ${f.hit.toFixed(1)} down, ${f.across.toFixed(1)} across`); }
console.log(`on the jets: hardest landing ${worst.toFixed(1)} m/s, sliding ${slide.toFixed(1)}; 3 km at 0.16 g in ${free.t.toFixed(0)} s, ${free.fastest.toFixed(0)} m/s at most, lit at ${free.lit.toFixed(0)} m`);

// The wing in thin air -----------------------------------------------------------------
function jump({ from, thin, g, fore = () => 0, dt = 1 / 60 }) {
  const m = new Motion().reset(-4.6, 5); let agl = from, pull = -1, rate = 1, t = 0, fastest = 0, opened = 0, brakes = null;
  while (agl > 0 && t < 600) {
    if (pull < 0 && m.down > 5 && agl <= automaticHeight(m.down, g, thin)) { pull = .001; opened = agl; rate = OPENING / openingSeconds(m.down, agl, g, thin); }
    if (pull >= 0) pull += dt * (pull < OPENING ? rate : 1);
    m.update(dt, { pull, rate, fore: fore(pull, agl), g, agl, thin }); agl -= m.down * dt; t += dt; fastest = Math.max(fastest, m.down);
    if (brakes === null && pull > BEATS.toggles[1] && m.brakeLeft > .8) brakes = t;
    assert.ok([m.roll, m.pitch, m.torso, m.legs, m.nod].every((v) => Math.abs(v) < 2.6));
  }
  return { sink: m.down, ahead: m.ahead, fastest, opened, t, m };
}
const flare = (pull, agl) => (pull > 4 && agl < 16 ? -1 : 0);
const full = jump({ from: 2000, thin: 0, g: 9.8 }), fullFlare = jump({ from: 2000, thin: 0, g: 9.8, fore: flare });
let hardest = 0;
for (const thin of [.15, .4, .7, 1]) for (const g of [1.57, 3.2, 6, 9.8, 14.2]) for (const from of [46, 92, 300, 2000, 7000]) for (const dive of [0, 1]) for (const dt of [1 / 60, 1 / 20]) {
  const f = jump({ from, thin, g, dt, fore: (pull) => (pull < 0 ? dive : 0) }); hardest = Math.max(hardest, f.sink / (6.2 * 2.3));
  assert.ok(f.sink < 16, `thin ${thin}, ${g} m/s2, from ${from} m${dive ? ', diving' : ''}: the wing is open in time (${f.sink.toFixed(1)} m/s)`);
}
for (const [thin, g] of [[.4, 3.2], [1, 3.2], [1, 9.8]]) {
  const off = jump({ from: 3000, thin, g }), down = jump({ from: 3000, thin, g, fore: flare });
  console.log(`thin ${thin}, ${g} m/s2: falls at ${off.fastest.toFixed(0)}, opens at ${off.opened.toFixed(0)} m, lands at ${off.sink.toFixed(1)}, hauled down ${down.sink.toFixed(1)} and ${down.ahead.toFixed(1)} ahead (home ${full.fastest.toFixed(0)}, ${full.sink.toFixed(1)}, ${fullFlare.sink.toFixed(1)})`);
  assert.ok(off.sink > full.sink * 1.1 && down.sink > fullFlare.sink * 1.1 && down.sink < off.sink * .8, 'it comes down faster, and brakes less');
  assert.ok(off.fastest > full.fastest && down.sink < 9);
}
console.log('PASS: falls where the air is thin, and where there is none');
