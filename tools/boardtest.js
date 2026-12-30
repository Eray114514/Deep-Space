// The snowboard's law (src/surface/board/ride.js), on the mountain of the board lab: node tools/boardtest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride, BOARD } from '../src/surface/board/ride.js';
import { height, middle, KICKERS, COURSE } from './board/course.js';

const { min, max, abs, atan2, sign } = Math, clamp = (x, a, b) => min(b, max(a, x)), DT = 1 / 60;
const asks = (o) => ({ steer: 0, brake: 0, tuck: 0, crouch: false, jet: false, flip: 0, grab: 0, ...o });
const start = (speed = 14, z = -124) => { const ride = new Ride({ height }); ride.reset(middle(z), z); ride.vel.copy(ride.nose).multiplyScalar(speed); ride.speed = speed; return ride; };
const told = (ride) => ride.events.splice(0);

/** Off the first kicker, asked for `air(t)` once it has left the snow: what it is told on landing. */
function jump(air) {
  const ride = start(); let up = 0;
  for (let t = 0; t < 12; t += DT) {
    ride.update(DT, asks(ride.grounded ? { crouch: t < 1.5 } : air(up))); if (!ride.grounded) up += DT;
    const down = told(ride).find((e) => e.kind !== 'leave' && e.air > .5); if (down) return { ...down, ride };
  }
  throw new Error('it never came down');
}

// Neither end of the board lies in the snow, straight on or on an edge
{
  const ride = start(11, -60), at = new THREE.Vector3(); let deepest = 0;
  for (let t = 0; t < 14; t += DT) {
    ride.update(DT, asks({ steer: Math.sin(t * 1.4) })); if (!ride.grounded || ride.hit > 1) continue;
    for (const z of [-.6, 0, .6]) for (const x of [-.1, .1]) { at.set(x * Math.cos(ride.edge), 0, z).applyQuaternion(ride.turn).add(ride.at); deepest = max(deepest, height(at.x, at.z) - at.y); }
  }
  assert(deepest < .06, `the board lies ${deepest.toFixed(3)} m deep in the snow`);
}

// Whoever only goes straight on flies off every lip there is, and springs off it when crouched
for (const k of KICKERS) {
  const over = (crouch) => {
    const ride = new Ride({ height }); ride.reset(k.x, k.z + k.long + 6); ride.vel.copy(ride.nose).multiplyScalar(14); ride.speed = 14;
    for (let t = 0; t < 7; t += DT) { ride.update(DT, asks({ tuck: 1, crouch })); const down = told(ride).find((e) => e.kind !== 'leave' && e.air > .3); if (down) return down; }
    return { air: 0 };
  };
  const plain = over(false), sprung = over(true); assert(plain.air > .7 && plain.kind === 'land', `it stays on the snow over the lip at ${-k.z}: ${plain.air.toFixed(2)} s`); assert(sprung.air > plain.air + .15);
}

// A turn asked for goes round whole, without a jerk, and is not gone on with by the pack
{
  const ride = start(); let up = 0, last = 0, jerk = 0, turns = null;
  for (let t = 0; t < 9 && turns === null; t += DT) {
    ride.update(DT, asks(ride.grounded ? { crouch: t < 1.5, steer: t > .6 ? .4 : 0 } : { steer: up < .6 ? 1 : 0 }));
    if (!ride.grounded) { up += DT; if (up > .05) jerk = max(jerk, abs(ride.spin - last)); last = ride.spin; }
    for (const e of told(ride)) if (e.kind !== 'leave' && e.air > .5) turns = e;
  }
  assert.equal(turns.kind, 'land'); assert.equal(abs(turns.turns), 360); assert(jerk < 1.2, `the turn jerks by ${jerk.toFixed(2)} rad/s in a frame`);
  const held = jump((t) => ({ steer: t < .5 ? 1 : 0, jet: t > .4 })); assert.equal(held.kind, 'land'); assert(abs(held.turns) <= 360);
  assert.equal(jump((t) => ({ flip: t < .8 ? 1 : 0 })).over, 1);
}

// The pack: longer in the air, and enough kept back to come down on
{
  const plain = jump(() => ({})), borne = jump(() => ({ jet: true }));
  assert(borne.air > plain.air * 1.6 && borne.air < plain.air * 3, `${plain.air.toFixed(2)} s, with the pack ${borne.air.toFixed(2)} s`);
  assert.equal(borne.kind, 'land'); assert(borne.impact < 12, `it comes down at ${borne.impact.toFixed(1)} m/s`);
}

// After a fall it stands with its nose ahead and its engines behind
{
  let falls = 0;
  for (let k = 0; k < 24; k++) {
    const ride = start(); let fell = false;
    for (let t = 0; t < 9; t += DT) {
      ride.update(DT, asks({ crouch: t < 1.45 }));
      if (!ride.grounded && ride.left < .1 && !fell) { ride.fuel = 0; ride.base.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 1.4)); ride.round = k * .37; }
      fell ||= told(ride).some((e) => e.kind === 'fall'); if (fell && ride.grounded && !ride.down) break;
    }
    if (!fell) continue; falls++;
    assert.equal(ride.way, 1); assert(ride.nose.dot(ride.travel) > .7, 'it was stood up the wrong way round');
  }
  assert(falls > 5);
}

// One of no great skill, who holds a turn or a flip for as long as it pleases, seldom falls
{
  let lands = 0, falls = 0; let s = 5; const r = () => { s = Math.imul(s, 1664525) + 1013904223 | 0; return (s >>> 0) / 4294967296; };
  for (let n = 0; n < 6; n++) {
    const ride = new Ride({ height }); ride.reset(middle(-6) + (r() - .5) * 8, -6); let plan = null;
    for (let t = 0; t < 110 && ride.pos.z > -COURSE.long; t += DT) {
      const p = ride.pos, soon = 9 + ride.speed * .8, next = KICKERS.filter((k) => k.z < p.z - 1).sort((a, b) => b.z - a.z).find((k) => p.z - k.z < 70 && abs(k.x - p.x) < 12), far = next ? p.z - next.z : 99; let ask;
      if (ride.grounded) { plan = null; ask = { steer: clamp((atan2((next ? next.x : middle(p.z - soon)) - p.x, soon) - atan2(ride.travel.x, -ride.travel.z)) * 3.4, -1, 1), jet: ride.speed < 9, crouch: far < ride.speed * .8 && far > ride.speed * .04 }; }
      else { plan ||= { steer: [0, 1, -1][r() * 3 | 0], flip: r() < .3 ? sign(r() - .5) : 0, until: ride.left * (.35 + .75 * r()), t: 0 }; plan.t += DT; const on = plan.t < plan.until; ask = { steer: on ? plan.steer : 0, flip: on ? plan.flip : 0 }; }
      ride.update(DT, asks(ask)); for (const e of told(ride)) if (e.kind !== 'leave' && e.air > .35) { lands++; falls += e.kind === 'fall' ? 1 : 0; }
    }
  }
  assert(lands > 50 && falls / lands < .03, `${falls} falls in ${lands}`);
}
// Whatever hold is asked for, the hand is on the edge of the board, not near it, and off it again before the snow. One
// touch is enough, straight jumps do not repeat a hold, and a turn chooses the hold that goes with it
{
  const { Pose, Rig } = await import('../src/surface/explorer/rig.js'), { Rider } = await import('../src/surface/board/stance.js'), rig = new Rig(), none = new THREE.Vector3(), palm = new THREE.Vector3();
  const jump = (ride, grab, { hold = 9, steer = 0 } = {}) => {
    const k = KICKERS[6], rider = new Rider(), pose = new Pose(), out = { off: 9, down: null, let: 9, kind: 0 };
    ride.pos.set(k.x, height(k.x, k.z + k.long + 6), k.z + k.long + 6); ride.vel.copy(ride.nose).multiplyScalar(18); ride.speed = 18; let from = 0;
    for (let t = 0; t < 7; t += DT) {
      const air = ride.grounded ? 0 : ride.air; ride.update(DT, asks({ tuck: 1, steer: air ? steer : 0, grab: air > .3 && air < .3 + hold ? grab : 0 })); rider.update(DT, ride, pose);
      if (ride.grab) { from += DT; out.kind = ride.grab; out.let = 0; if (from > .45) { rig.lay(pose, none, 0); const i = rider.way.hand; palm.set(0, -.02, -.095).applyQuaternion(rig.turn.hand[i]).add(rig.at.wrist[i]); out.off = Math.min(out.off, palm.distanceTo(rider.way.at)); } } else if (from && !ride.grounded) out.let += DT;
      out.down = told(ride).find((e) => e.kind !== 'leave' && e.air > .3); if (out.down) return out;
    }
    return out;
  };
  for (const kind of [1, 2, 3, 4]) { const ride = new Ride({ height }); ride.reset(KICKERS[6].x, KICKERS[6].z + 21); const j = jump(ride, kind); assert(j.off < .02, `hold ${kind} misses the board by ${(j.off * 100).toFixed(1)} cm`); assert(j.down?.kind === 'land' && j.down.grab === kind && j.let > .2, `hold ${kind} is not let go in time`); }
  const ride = new Ride({ height }), kinds = []; for (let n = 0; n < 4; n++) { const last = ride.last; ride.reset(KICKERS[6].x, KICKERS[6].z + 21); ride.last = last; const j = jump(ride, true, { hold: .08 }); assert(j.off < .02 && j.down.grab === j.kind); kinds.push(j.kind); }
  assert(new Set(kinds).size === 4, `straight on it only knows ${kinds}`);
  for (const steer of [-1, 1]) { ride.reset(KICKERS[6].x, KICKERS[6].z + 21); const j = jump(ride, true, { steer }); assert(j.kind === (steer > 0 ? 2 : 1) && j.down.kind === 'land', 'the wrong hold in a turn'); }
}

console.log(`board: rides clear of the snow (${BOARD.half * 2} m of it), turns whole, comes down on its pack`);
