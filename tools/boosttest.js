// What makes a burn felt, checked without a browser: the push has a beginning, the lens is left
// behind and catches up, a small touch of the helm still moves nothing, the flame stays an
// engine's and follows the work done, and the dust has a place of its own.   node tools/boosttest.js
import assert from 'node:assert/strict';
import { BURN, DRIVE, burnKick, burnShare, nearLimit } from '../src/flight-drive.js';
import { ShipWeight } from '../src/ship-weight.js';
import { exhaustLook } from '../src/halcyon/ship/exhaust-shape.js';
import { MOTES, SHELLS, seenSpeed } from '../src/space-motes.js';

// ---- the push: a breath, a blow of about twice what she can keep up, then her rating
const shares = Array.from({ length: 400 }, (_, i) => burnShare(i / 100));
const top = Math.max(...shares), at = shares.indexOf(top) / 100;
assert.ok(shares[0] < .3 && at > .08 && at < .25, `it catches, and is at its hardest after ${at} s`);
assert.ok(top > 1.8 && top < 2.5 && Math.abs(shares[300] - 1) < .01, `${top.toFixed(2)} of the rating, and back to it`);
assert.ok(burnKick(.17, .2) < .25 * burnKick(.17, 1), 'lit again at once she has little to throw');
assert.equal(nearLimit(500, DRIVE.boostLimit), 1);
assert.ok(nearLimit(DRIVE.boostLimit * .97, DRIVE.boostLimit) < .35, 'the last of her speed comes slowly');
assert.ok(nearLimit(DRIVE.boostLimit, DRIVE.boostLimit) > 0, 'and she gets there');

// ---- the lens: left behind, catches up, and is pushed up close when the thrust goes; alike at any rate of frames
function burn(hz) {
  const w = new ShipWeight(), dt = 1 / hz, log = [];
  for (let i = 0; i < 6 * hz; i++) {
    const t = i * dt, on = t < 4, kick = on ? burnKick(t) : 0;
    w.update(dt, { push: on ? DRIVE.boost * burnShare(t) : 0, kick, work: on ? 1 : 0, speed: 100 + 150 * t });
    log.push({ t: t + dt, run: w.run.x, lens: w.lens.x, tremor: w.tremor, head: w.headZ.x });
  }
  const between = (a, b, key) => log.filter(l => l.t >= a && l.t <= b).map(l => l[key]);
  return { most: Math.max(...between(0, 1.5, 'run')), early: between(0, .1, 'run').at(-1), held: between(3, 4, 'run').at(-1),
    back: Math.min(...between(4, 6, 'run')), shake: Math.max(...between(0, .5, 'tremor')), hum: between(3, 4, 'tremor').at(-1), end: log.at(-1), wide: Math.max(...between(0, 1.5, 'lens')) };
}
const b = burn(60);
assert.ok(b.early < .8, 'in the first tenth of a second there is next to nothing');
assert.ok(b.most > 9 && b.most < 14, `then she is ${b.most.toFixed(1)} m ahead of where she hung`);
assert.ok(b.held > 4 && b.held < b.most - 2, `and the lens has made some of it good (${b.held.toFixed(1)} m)`);
assert.ok(b.back < -.3, 'with the thrust gone she sits back past her place');
assert.ok(Math.abs(b.end.run) < .1 && Math.abs(b.end.lens) < .1 && b.end.tremor < .01, 'and is still');
assert.ok(b.wide > 4 && b.wide < 9 && b.shake > .6 && b.hum < .25 * b.shake, 'the lens opens; the shaking is in the blow, not in all that follows');
for (const hz of [30, 144]) for (const key of ['most', 'held', 'wide']) assert.ok(Math.abs(burn(hz)[key] - b[key]) < .8, `${key} at ${hz} Hz`);

// ---- a touch of the helm still leaves her where she is, a full turn lays her over
const turned = (yaw) => { const w = new ShipWeight(); for (let i = 0; i < 180; i++) w.update(1 / 60, { yaw, speed: 600 }); return w; };
assert.ok(Math.abs(turned(.04).roll.x) < .006 && Math.abs(turned(.04).side.x) < .1, 'a small correction moves nothing');
assert.ok(Math.abs(turned(1).roll.x) > .25 && Math.abs(turned(1).yaw.x) > .1, 'a hard turn does');

// ---- the flame: a tongue, longer for a moment as it catches, smaller where there is less to do
for (const air of [0, 1]) {
  const look = (thrust, boost, kick = 0) => exhaustLook(thrust, boost, air, {}, kick);
  const idle = look(.03, 0).length, main = look(.3, 0).length, full = look(1, 1).length, lit = look(1, 1, 1);
  assert.ok(idle < 2.6 && main < 4 && full < 6.2, `${[idle, main, full].map(n => n.toFixed(1))} m: an engine, not a beam`);
  assert.ok(lit.length > full + 2.5 && lit.length < 12 && lit.light > 1.5 * look(1, 1).light, 'the blow is seen in it');
  assert.ok(look(1, 1).light > 6 * look(0, 0).light, 'the power is in the light she throws on herself');
}

// ---- the dust: seen true at every speed she has of her own, and never too fast to see
assert.equal(seenSpeed(900), 900); assert.equal(seenSpeed(DRIVE.boostLimit), DRIVE.boostLimit);
let last = 0; for (let v = 0; v < 1e7; v = v * 1.4 + 50) { const s = seenSpeed(v); assert.ok(s >= last && s < 4000); last = s; }
// (what goes by between two frames has to be less than half a box, or it would seem to stand or go back)
assert.ok(SHELLS[2].box / 2 > seenSpeed(1e7) / 60 && MOTES < 15000);
assert.ok(BURN.boost > BURN.main, 'W is a push, the boost a blow');
console.log(`boost ok: ${top.toFixed(2)} x at ${at} s, ${b.most.toFixed(1)} m ahead then ${b.held.toFixed(1)}, lens ${b.wide.toFixed(1)} deg, ${MOTES} grains`);
