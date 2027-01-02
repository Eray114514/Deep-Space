// The snowboard's law (src/surface/board/ride.js), on the mountain of the board lab: node tools/boardtest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride, BOARD } from '../src/surface/board/ride.js';
import { height, middle, KICKERS, COURSE } from './board/course.js';
import { BoardEye } from '../src/surface/board/eye.js';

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

// Whatever is asked of it, and however unevenly the pictures come, nothing of it or of who rides it leaps from one to the
// next; and a turn goes through them from the top down: the eyes, the shoulders, the hips, and the board last
{
  const { Pose, Rig } = await import('../src/surface/explorer/rig.js'), { Rider, ACROSS } = await import('../src/surface/board/stance.js'), rig = new Rig(), none = new THREE.Vector3(), body = new THREE.Quaternion(), slope = (x, z) => .3 * z + .05 * Math.sin(z / 1.3) + .03 * Math.sin(x / .9 + z / .7);
  const wave = (t, T) => (t % T < T / 2 ? 1 : -1), worst = { place: 0, turn: 0 };
  const shows = (ride, rider, pose) => { rig.lay(pose, none, 0); body.copy(ride.turn).multiply(ACROSS); const { at, turn } = rig, out = [at.head, at.chest, at.pelvis, ...at.wrist, ...at.elbow, ...at.knee].map((v) => v.clone().applyQuaternion(body)); return { places: out, turns: [body.clone().multiply(turn.chest), body.clone().multiply(turn.head), ride.turn.clone()] }; };
  const rides = {
    turns: [slope, 13, 7, (t) => ({ steer: wave(t, 1.5) })], stop: [slope, 15, 7, (t) => (t < 1 ? {} : t < 3.4 ? { brake: 1 } : { tuck: 1 })], jump: [null, 18, 7, (t, r) => (r.grounded ? { crouch: t < 2 } : { grab: r.air > .2 ? 4 : 0 })], turn: [null, 18, 7, (t, r) => (r.grounded ? { crouch: t < 2, steer: t > .6 ? .4 : 0 } : { steer: r.air < .8 ? 1 : 0 })], flip: [null, 19, 7, (t, r) => (r.grounded ? { crouch: t < 2 } : { flip: r.air < .9 ? 1 : 0 })],
    struck: [slope, 14, 7, () => ({}), (t, r, once) => { if (t > 1.2 && once()) r.strike(r.travel.x, r.travel.z, 0, 3); }], thrown: [null, 18, 8, () => ({}), (t, r) => { if (!r.grounded && r.air > .3) { r.fuel = 0; r.flip += .5; } }],
  };
  for (const [name, [h, speed, secs, ask, stir]] of Object.entries(rides)) {
    let s = 7, done = false, fell = false; const r = () => { s = Math.imul(s, 1664525) + 1013904223 | 0; return (s >>> 0) / 4294967296; }, k = KICKERS[6], ride = new Ride({ height: h ?? height }), rider = new Rider(), pose = new Pose(), once = () => !done && (done = true); if (h) ride.reset(0, 0); else ride.reset(k.x, k.z + k.long + 22); ride.vel.copy(ride.nose).multiplyScalar(speed); ride.speed = speed;
    for (let i = 0; i < 20; i++) rider.update(DT, ride, pose); let a = null, b = null, was = 0;
    for (let t = 0; t < secs;) {
      const dt = r() < .04 ? .05 : 1 / (34 + 50 * r()); t += dt; stir?.(t, ride, once); ride.update(dt, asks(ask(t, ride))); fell ||= told(ride).some((e) => e.kind === 'fall'); rider.update(dt, ride, pose); const c = shows(ride, rider, pose);
      // (how far it is from where it would be, had it gone on as it went)
      if (a) { c.places.forEach((p, i) => { const off = p.clone().sub(b.places[i]).divideScalar(dt).sub(b.places[i].clone().sub(a.places[i]).divideScalar(was)).length() * dt; if (off > worst.place) Object.assign(worst, { place: off, where: `${name} ${t.toFixed(2)}` }); }); c.turns.forEach((q, i) => { const off = abs(b.turns[i].angleTo(q) / dt - a.turns[i].angleTo(b.turns[i]) / was) * dt; if (off > worst.turn) Object.assign(worst, { turn: off, round: `${name} ${t.toFixed(2)}` }); }); }
      a = b; b = c; was = dt; if (!a) a = null;
    }
    assert.equal(fell, name === 'struck' || name === 'thrown', `${name}: ${fell ? 'it falls' : 'no fall'}`);
  }
  assert(worst.place < .24 && worst.turn < .30, `at worst they leap by ${(worst.place * 100).toFixed(0)} cm (${worst.where}), and turn by ${(worst.turn * 57.3).toFixed(0)} degrees (${worst.round})`);

  // who is first: how long after the key each has gone half of its way over
  const ride = new Ride({ height: (x, z) => .3 * z }), rider = new Rider(), pose = new Pose(), half = {}, from = {}; ride.reset(0, 0); ride.vel.copy(ride.nose).multiplyScalar(13); ride.speed = 13; const way = (q) => { const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q); return atan2(-f.x, -f.z); }, goes = () => atan2(-ride.travel.x, -ride.travel.z), out = [];
  for (let t = 0; t < 2.2; t += DT) { ride.update(DT, asks({ steer: t < 1.4 ? -1 : 1 })); rider.update(DT, ride, pose); const c = shows(ride, rider, pose), g = goes(), un = (a) => atan2(Math.sin(a), Math.cos(a)); out.push({ t, eyes: un(way(c.turns[1]) - g), shoulders: un(way(c.turns[0]) - g), hips: c.places[2].dot(new THREE.Vector3(-ride.travel.z, 0, ride.travel.x)), edge: -ride.edge }); }
  for (const n of ['eyes', 'shoulders', 'hips', 'edge']) { const a = out.find((o) => o.t >= 1.4 - 1e-6)[n], b = out.at(-1)[n]; from[n] = a; half[n] = out.find((o) => o.t > 1.4 && (o[n] - a) / (b - a) > .5).t - 1.4; }
  assert(half.eyes < half.shoulders && half.shoulders < half.hips && half.hips <= half.edge + .02, `a turn goes through them as ${Object.entries(half).map(([n, t]) => `${n} ${t.toFixed(2)}`).join(', ')}`);
}

// One hold after another in the same leap, with the other hand: the eye behind goes round in one piece, and leaps in no frame
{
  const V = THREE.Vector3, eye = new BoardEye(), ride = { speed: 20, travel: new V(0, -.3, -.95).normalize(), vel: new V(), at: new V(), lean: new V(), grounded: true, down: 0, grab: 0, way: 1 }, was = new V(), now = new V(); ride.vel.copy(ride.travel).multiplyScalar(20);
  let most = 0, when = 0;
  for (let t = 0; t < 7; t += DT) {
    ride.grounded = t < 1 || t > 6; ride.grab = ride.grounded ? 0 : t < 2.2 ? 1 : t < 2.4 ? 0 : t < 4 ? 3 : t < 5.4 ? 2 : 0;
    ride.at.addScaledVector(ride.vel, DT); eye.update(DT, ride, null, { floor: () => -1e3 }); now.subVectors(eye.position, ride.at).normalize(); const turned = t > .1 ? now.angleTo(was) : 0; if (turned > most) { most = turned; when = t; } was.copy(now);
  }
  assert(most < .025, `the eye goes round by ${(most * 57.3).toFixed(1)} degrees in one frame, at ${when.toFixed(2)} s`);
}

console.log(`board: rides clear of the snow (${BOARD.half * 2} m of it), turns whole, comes down on its pack`);
