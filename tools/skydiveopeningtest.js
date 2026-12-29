// The opening's beats, the wing's cloth and the fall under it, as numbers.
import assert from 'node:assert/strict';
import { BEATS, OPENING, openingSeconds, automaticHeight, sliderAt, mouthAt, shockAt, dragAt } from '../src/skydive/opening.js';
import { Motion } from '../src/skydive/motion.js';
import { Canopy, KNOTS } from '../src/skydive/cloth.js';
import { HEIGHT, CELLS, CHAMBERS, RIBS, LINK, TAIL, ROWS } from '../src/skydive/wing.js';

// One after the other, over in some four seconds, with one blow that is the hardest.
const order = [BEATS.grip, BEATS.throw, BEATS.catch, BEATS.bag, BEATS.stretch, ...BEATS.slips, ...BEATS.tips, BEATS.toggles[1]];
assert.deepEqual(order, [...order].sort((a, b) => a - b), 'the beats come in their order');
assert.ok(OPENING >= 3 && OPENING <= 4 && BEATS.toggles[1] < OPENING);
let blow = [0, 0], second = 0;
for (let t = 0; t < OPENING; t += .005) { const s = shockAt(t); if (s > blow[1]) blow = [t, s]; if (t > BEATS.slips[0]) second = Math.max(second, s); }
assert.ok(Math.abs(blow[0] - BEATS.stretch) < .08 && blow[1] > .95 && second < .5, 'the lines coming tight is the one great blow');
let last = 1.1; const held = BEATS.slips.map((t) => sliderAt(t - .02));
for (let t = 0; t < OPENING; t += .01) { const s = sliderAt(t); assert.ok(s < last + .03, 'the slider does not go back up'); last = Math.min(last, s); }
assert.ok(held[0] > .95 && held[1] < .9 && held[1] > .75 && held[2] < .6 && held[2] > .45 && sliderAt(OPENING) < .01, 'and comes down in three goes');
for (let t = BEATS.stretch; t < BEATS.tips[0]; t += .02) assert.ok(mouthAt(t, .05, true) >= mouthAt(t, .5, true) && mouthAt(t, .5, true) >= mouthAt(t, .95, true), 'the middle cells fill first');
assert.equal(mouthAt(BEATS.tips[0] - .01, .95, false), 0);
assert.ok(dragAt(BEATS.stretch + .07, .003, .26) > 2 * dragAt(BEATS.stretch + .4, .003, .26));

// The cloth --------------------------------------------------------------------
const up = [0, 1, 0], right = [1, 0, 0], links = Float64Array.from([-LINK.x, 0, LINK.front, -LINK.x, 0, LINK.rear, LINK.x, 0, LINK.front, LINK.x, 0, LINK.rear]);
function open(dt, { long = 0, until = 7, brakes = () => [0, 0], tips = () => [0, 0], each = () => {} } = {}) {
  const c = new Canopy(), eyes = new Float64Array(12), pulls = Float64Array.from([-LINK.x, -.12, LINK.rear, LINK.x, -.12, LINK.rear]);
  c.bundle(up, HEIGHT - .45, right);
  for (let t = BEATS.stretch; t < until;) {
    const h = long && t < long && t + dt >= long ? .3 : dt; t += h;
    const s = sliderAt(t), along = .13 + s * (HEIGHT - .42), wide = Math.min(1, .35 + s * 5);
    for (let i = 0; i < 4; i++) { eyes[i * 3] = (i < 2 ? -1 : 1) * (.225 + .115 * wide); eyes[i * 3 + 1] = along; eyes[i * 3 + 2] = (i % 2 ? 1 : -1) * (.055 + .185 * wide); }
    c.rig(links, eyes, pulls, brakes(t));
    for (let k = 0; k < CHAMBERS; k++) c.mouth[k] = mouthAt(t, Math.abs((k + .5) / CELLS - 1), k >= CELLS);
    const early = Math.max(0, 1 - Math.max(0, t - 2.5) / .9);
    c.advance(h, { up, right, push: 1, lift: .35 + 1.9 * early, hold: 1, gust: .3, tips: tips(t), unfold: Math.min(1, Math.max(0, (3.3 - t) / .4)), spread: .36 + .64 * (1 - s) ** .8 });
    each(c, t);
  }
  return c;
}
const span = (c) => { const a = 4 * 3, b = ((RIBS - 1) * ROWS + 4) * 3; return Math.hypot(c.x[b] - c.x[a], c.x[b + 1] - c.x[a + 1], c.x[b + 2] - c.x[a + 2]); };
for (const [name, dt, long] of [['20', 1 / 20, 0], ['60', 1 / 60, 0], ['144', 1 / 144, 0], ['60, and one frame of 300 ms', 1 / 60, 1.9]]) {
  let far = 0, quick = 0;
  const c = open(dt, { long, each: (w) => { for (let i = 0; i < KNOTS * 3; i++) { assert.ok(Number.isFinite(w.x[i])); far = Math.max(far, Math.abs(w.x[i])); quick = Math.max(quick, Math.abs(w.v[i])); } } });
  // The lines hold it: none is a hundredth longer than it is cut.
  let over = 0, short = 1;
  for (const l of c.lines) { const o = l.link * 3, d = Math.hypot(c.x[l.k] - c.rings[o], c.x[l.k + 1] - c.rings[o + 1], c.x[l.k + 2] - c.rings[o + 2]); over = Math.max(over, d / l.reach - 1); short = Math.min(short, d / l.reach); }
  console.log(`${name} frames: reach ${far.toFixed(2)} m, fastest ${quick.toFixed(0)} m/s, span ${span(c).toFixed(2)} m, lines ${(over * 100).toFixed(2)} % long, slackest ${(short * 100).toFixed(1)} %`);
  assert.ok(far < 7 && quick < 60, 'the cloth stays together');
  assert.ok(over < .01 && short > .9, 'the lines carry it, and none hangs');
  assert.ok(span(c) > 6.4 && span(c) < 7.6 && Math.min(...c.fill) > .85, 'and it flies open');
}
// One loop hauled down brings that side's tail down, and only that.
const straight = open(1 / 60, { until: 8 }), turned = open(1 / 60, { until: 8, brakes: (t) => [t > 5 ? .9 : 0, 0] });
const tail = (c, r) => c.x[(r * ROWS + TAIL) * 3 + 1];
assert.ok(tail(straight, 2) - tail(turned, 2) > .22, 'a steering line bends its corner of the tail');
assert.ok(Math.abs(tail(straight, RIBS - 3) - tail(turned, RIBS - 3)) < .15);

// A tip that loses its air folds under, and only that one; and it fills again.
let sunk = 0, other = 0; const end = (c, right) => c.x[((right ? RIBS - 1 : 0) * ROWS + 3) * 3 + 1];
const back = open(1 / 60, { until: 11, tips: (t) => [t > 6 && t < 7.4 ? .8 : 0, 0], each: (c, t) => { if (t > 7.2 && t < 7.4) { sunk = end(straight, false) - end(c, false); other = Math.abs(end(straight, true) - end(c, true)); } } });
assert.ok(sunk > .3 && other < .1, `a soft tip folds (${sunk.toFixed(2)} m, the other ${other.toFixed(2)})`);
assert.ok(Math.abs(end(back, false) - end(straight, false)) < .15 && back.fill[0] > .85, 'and comes back');
const stalled = new Motion().reset(6, 14); let softest = [0, 0];
for (let t = 0; t < 12; t += 1 / 60) { stalled.update(1 / 60, { pull: 4 + t, fore: t < 7 ? -1 : 0, agl: 900 }); if (t < 7) softest = softest.map((v, e) => Math.max(v, stalled.tips[e])); }
assert.ok(Math.min(...softest) > .5 && Math.max(...stalled.tips) < .1, 'held down too long it stalls at one tip and the other, and flies on when it is let up');

// Afloat it goes with the sea.
const wet = open(1 / 60, { until: 5 }), swell = (t) => (x, z) => .3 * Math.sin(x * .3 + t) + .1 * z * Math.sin(t * .7);
for (let k = 0; k < KNOTS; k++) wet.x[k * 3 + 1] = swell(0)(wet.x[k * 3], wet.x[k * 3 + 2]) + .02;
for (let t = 0; t < 20; t += 1 / 60) wet.ride(swell(t));
for (let k = 0; k < KNOTS; k++) assert.ok(Math.abs(wet.x[k * 3 + 1] - swell(20 - 1 / 60)(wet.x[k * 3], wet.x[k * 3 + 2]) - .02) < .03);

// The fall ----------------------------------------------------------------------
export function fall({ from, fore = () => 0, down = -4.6, g = 9.8, dt = 1 / 60 }) {
  const m = new Motion().reset(down, 5); let agl = from, pull = -1, rate = 1, t = 0, hardest = 0, flew = null;
  while (agl > 0 && t < 400) {
    if (pull < 0 && m.down > 5 && agl <= automaticHeight(m.down, g)) { pull = .001; rate = OPENING / openingSeconds(m.down, agl, g); }
    if (pull >= 0) pull += dt * (pull < OPENING ? rate : 1);
    const was = m.down; m.update(dt, { pull, rate, fore: fore(pull, agl), g, agl });
    hardest = Math.max(hardest, (was - m.down) / dt); agl -= m.down * dt; t += dt;
    if (flew === null && pull > BEATS.toggles[1]) flew = agl;
    assert.ok([m.roll, m.pitch, m.torso, m.legs, m.nod].every((v) => Math.abs(v) < 2.2));
  }
  return { sink: m.down, hardest, flew, m };
}
let worst = 0;
for (const g of [6.8, 9.8, 14.2]) for (const from of [12, 20, 35, 60, 100, 130, 175, 500, 7300]) for (const dive of [0, 1]) {
  const f = fall({ from, g, fore: (pull) => (pull < 0 ? dive : 0) }); worst = Math.max(worst, f.sink);
  assert.ok(f.sink < 9.2, `from ${from} m at ${g} m/s2 the automatic opener is in time (${f.sink.toFixed(1)} m/s)`);
}
const ridden = fall({ from: 500 }), flared = fall({ from: 500, fore: (pull, agl) => (pull > 4 && agl < 7 ? -1 : 0) });
console.log(`falls: worst landing ${worst.toFixed(1)} m/s, hands off ${ridden.sink.toFixed(1)}, both loops hauled down ${flared.sink.toFixed(1)}; hardest blow ${(ridden.hardest / 9.8).toFixed(1)} g`);
assert.ok(Math.abs(ridden.sink - 6.2) < .1 && flared.sink < 2.6 && flared.m.ahead < 9);
for (const dt of [1 / 20, 1 / 144]) assert.ok(Math.abs(fall({ from: 500, dt }).sink - ridden.sink) < .1);
console.log('PASS: beats, cloth and falls');
