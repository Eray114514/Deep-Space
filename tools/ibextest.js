// IBEX's law (src/surface/ibex/ride.js) and the body that rides it (rider.js), on the mountain of
// the IBEX lab, without a browser: node tools/ibextest.js [names]
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { IbexRide, STEP } from '../src/surface/ibex/ride.js';
import { Rider, PALM, SOLE } from '../src/surface/ibex/rider.js';
import { Chase } from '../src/surface/ibex/chase.js';
import { ACTS } from '../src/surface/ibex/tricks.js';
import { SHUT, STAND, WHEEL, rearHub } from '../src/surface/ibex/shape.js';
import { legTurn, standing } from '../src/surface/ibex/steps.js';
import { Pose, Rig } from '../src/surface/explorer/rig.js';
import { height, rough, middle, CLIFFS, SECTIONS, COURSE, KICKERS } from './ibex/course.js';
import { Pilot } from './ibex/pilot.js';

const V = THREE.Vector3, EYE = { position: new V(), quaternion: new THREE.Quaternion() }, DT = 1 / 60, G3 = [9.8, 3.7, 14, 1.6], NONE = new V(), { max, min, abs, hypot, sin, cos, tan, PI } = Math, only = process.argv[2]?.split(',');
const told = (ride) => ride.events.splice(0), flat = () => 0, a = new V(), b = new V(), c = new V();
const roll = (ride, speed) => { ride.vel.set(0, 0, -1).applyQuaternion(ride.q).multiplyScalar(speed); ride.speed = speed; return ride; };
const on = (h, speed = 0, { gravity = 9.8, z = 0, x = 0 } = {}) => { const ride = new IbexRide({ height: h, gravity }); ride.reset(x, z); return roll(ride, speed); };
/** How near two lengths come to each other. */
const between = (p1, q1, p2, q2) => { const d1 = q1.clone().sub(p1), d2 = q2.clone().sub(p2), r = p1.clone().sub(p2), A = d1.dot(d1), E = d2.dot(d2), F = d2.dot(r), C = d1.dot(r), B = d1.dot(d2), den = A * E - B * B, cl = (x) => min(1, max(0, x)); let s = den > 1e-9 ? cl((B * F - C * E) / den) : 0, t = (B * s + F) / E; if (t < 0) { t = 0; s = cl(-C / A); } else if (t > 1) { t = 1; s = cl((B - C) / A); } return p1.clone().addScaledVector(d1, s).distanceTo(p2.clone().addScaledVector(d2, t)); };
const TUBES = [['top tube', [0, .95, -.34], [0, .76, .05], .022], ['seat tube', [0, .55, 0], [0, .76, .09], .024], ['down tube', [0, .90, -.37], [0, .45, -.04], .044]];
const checks = [], check = (name, f) => checks.push([name, f]);
const JOINTS = ['pelvis', 'chest', 'head', 'shoulder0', 'shoulder1', 'elbow0', 'elbow1', 'wrist0', 'wrist1', 'hip0', 'hip1', 'knee0', 'knee1', 'ankle0', 'ankle1'];

// (cloth gives way by a centimetre or two before anything is seen to go through anything)
/** Watches a body from picture to picture: whether it holds what it holds, and whether any joint is thrown about. */
class Watch {
  constructor(ride) { this.ride = ride; this.rider = new Rider(); this.pose = new Pose(); this.rig = new Rig(); this.last = {}; this.vel = {}; this.acc = {}; this.hand = this.foot = this.jolt = this.pull = 0; this.rider.stand.set(ride.speed > 1 ? 0 : 1); this.n = 0; this.where = ''; }
  look(h = height, judge = true) {
    const { ride, rider, pose, rig } = this; rider.update(DT, ride, pose, h); rig.lay(pose, NONE, 0); this.n++; const { at, turn } = rig;
    for (let k = 0; k < 2; k++) {
      if (rider.grip[k] > .9995) this.hand = max(this.hand, a.copy(PALM).applyQuaternion(turn.hand[k]).add(at.wrist[k]).distanceTo(rider.reach[k]));
      if (rider.step[k] > .9995) { a.copy(SOLE).applyQuaternion(turn.foot[k]).add(at.ankle[k]); b.copy(SOLE).applyQuaternion(rider.foot[k]).add(rider.ankle[k]); this.foot = max(this.foot, a.distanceTo(b)); }
    }
    if (!ride.down) {          // no leg goes through the frame or the saddle, nor the hips into the wheel; no joint bends the wrong way, or further than it goes
      const F = (p) => new V(...p).applyQuaternion(rider.frame.turn).add(rider.frame.at), seat = [F([0, .895 + rider.post, .06]), F([0, .895 + rider.post, .29])], put = (room, what) => { if (room < (this.room ?? 9)) { this.room = room; this.touch = `${what} at ${(-ride.mass.z).toFixed(0)} m, ${ride.act?.kind || (ride.grounded ? 'on the ground' : 'in the air')}`; } };
      for (let k = 0; k < 2; k++) { for (const [what, p, q, r] of [...TUBES, ['saddle', null, null, .02]]) { const [s, e] = p ? [F(p), F(q)] : seat; put(between(at.hip[k], at.knee[k], s, e) - .065 - r, 'a thigh in the ' + what); put(between(at.knee[k], at.ankle[k], s, e) - .048 - r, 'a shin in the ' + what); } }
      put(at.pelvis.distanceTo(F(rearHub(ride.see.rear, new V()).toArray())) - WHEEL - .12, 'the hips in the wheel');
      for (let k = 0; k < 2; k++) { const e = b.subVectors(at.elbow[k], at.shoulder[k]).angleTo(c.subVectors(at.wrist[k], at.elbow[k])), n = b.subVectors(at.knee[k], at.hip[k]).angleTo(c.subVectors(at.ankle[k], at.knee[k])); this.bent = max(this.bent || 0, e, n); this.straight = min(this.straight ?? 9, e, n); }
    }
    for (const j of JOINTS) {
      const m = j.match(/^(\D+)(\d)?$/), p = m[2] ? at[m[1]][+m[2]] : at[m[1]]; if (!this.last[j]) { this.last[j] = p.clone(); continue; } a.subVectors(p, this.last[j]).divideScalar(DT); this.last[j].copy(p);
      if (!this.vel[j]) { this.vel[j] = a.clone(); continue; } b.subVectors(a, this.vel[j]).divideScalar(DT); this.vel[j].copy(a); if (!this.acc[j]) { this.acc[j] = b.clone(); continue; }
      if (judge && this.n > 8) { this.pull = max(this.pull, b.length()); const J = b.distanceTo(this.acc[j]); if (J > this.jolt) { this.jolt = J; this.where = `${j} at ${(-ride.mass.z).toFixed(0)} m, ${ride.act?.kind || (ride.grounded ? 'on the ground' : 'in the air')}`; } } this.acc[j].copy(b);
    }
  }
}

check('the same hands ride the same way, whatever the picture runs at', () => {
  const run = (dt, seconds = 14) => { const ride = new IbexRide({ height, rough }); ride.reset(middle(-20), -20); let n = 0; const step = ride.update.bind(ride); for (let t = 0; t < seconds - 1e-9; t += dt) step(dt, { go: 1, steer: 0 }); while (n) n--; return ride; };
  const p = run(1 / 60), q = run(1 / 60), r = run(1 / 144); assert.deepEqual(p.mass.toArray(), q.mass.toArray()); assert(p.mass.distanceTo(r.mass) < p.speed * STEP * 1.6, `${p.mass.distanceTo(r.mass).toFixed(3)} m apart at 60 and 144 pictures a second`);
});

check('it goes when asked, stops when asked, and turns in', () => {
  let ride = on(flat); for (let t = 0; t < 1; t += DT) ride.update(DT, { go: 1 }); assert(ride.speed > 5.5, `only ${ride.speed.toFixed(1)} m/s after a second`);
  for (let t = 0; t < 14; t += DT) ride.update(DT, { go: 1 }); const cruise = ride.speed * 3.6; assert(cruise > 40 && cruise < 60, `it cruises at ${cruise.toFixed(0)} km/h`);
  const from = ride.mass.z; for (let t = 0; t < 4 && ride.speed > .3; t += DT) ride.update(DT, { brake: 1 }); assert(ride.speed <= .3 && from - ride.mass.z < 14, `${(from - ride.mass.z).toFixed(1)} m to stop`);
  for (const v of [4, 9, 14]) { ride = on(flat, v); for (let t = 0; t < .8; t += DT) ride.update(DT, { go: 1, steer: 1 }); const turned = Math.atan2(ride.travel.x, -ride.travel.z); assert(turned > (v > 10 ? .36 : .42), `at ${v} m/s it has turned ${(turned * 57.3).toFixed(0)} degrees after .8 s`); assert.equal(told(ride).length, 0); }
  // stood still, it stands
  ride = on((x, z) => z * .3); for (let t = 0; t < 3; t += DT) ride.update(DT, { brake: 1 }); assert(ride.speed < 1.4);
});

check('braked into a bend its tail comes round so far, and no farther; let go, it runs straight again', () => {
  for (const gravity of G3) for (const speed of [6, 13, 26]) for (const side of [1, -1]) {
    const ride = on(flat, speed, { gravity }), off = () => { a.set(0, 0, -1).applyQuaternion(ride.q); return Math.abs(Math.atan2(a.x * ride.vel.z - a.z * ride.vel.x, a.x * ride.vel.x + a.z * ride.vel.z)); }; let most = 0;
    for (let t = 0; t < 1.6; t += DT) { ride.update(DT, { brake: .9, steer: side }); if (ride.speed > 2) most = max(most, off()); } assert(most < 1.6 && (speed < 8 || most > .45), `at ${speed} m/s it stands ${(most * 57.3).toFixed(0)} degrees across its way`);
    for (let t = 0; t < 1.6; t += DT) ride.update(DT, { go: 1 }); assert(off() < .12, `and ${(off() * 57.3).toFixed(0)} after`); assert.equal(told(ride).filter((e) => e.kind === 'fall').length, 0);
  }
});

check('neither wheel is in the ground, nor off it', () => {
  const ride = new IbexRide({ height, rough }); ride.reset(middle(-90), -90); roll(ride, 13); const pilot = new Pilot({ tricks: false }); let deep = 0, off = 0, n = 0;
  for (let t = 0; t < 45; t += DT) { ride.update(DT, pilot.ask(DT, ride)); if (!ride.grounded) continue; for (const w of ride.wheels) { n++; if (w.s < .199) deep = max(deep, -w.gap); if (!w.on && ride.off === 0 && w.gap > .02) off++; } }
  assert(deep < .012, `a wheel is ${(deep * 100).toFixed(1)} cm in the ground`); assert(off / n < .06, `a wheel is off the ground ${(100 * off / n).toFixed(0)} % of the time`);
});

check('30 degrees by legs alone, 65 with the engines, both wheels on the rock', () => {
  const slope = (deg) => (x, z) => max(0, -z) * tan(deg * PI / 180);
  for (const gravity of G3) {
    let ride = on(slope(30), 0, { z: -3, gravity }); for (let t = 0; t < 9; t += DT) ride.update(DT, { go: 1 }); assert(ride.speed > 3 && ride.vel.y > 1.4, `30 degrees at ${gravity}: ${ride.speed.toFixed(1)} m/s`);
    ride = on(slope(65), 0, { z: -3, gravity }); let touch = 0, n = 0; for (let t = 0; t < 8; t += DT) { ride.update(DT, { go: 1, jet: true }); if (t > 1) { n++; touch += ride.front.on && ride.rear.on ? 1 : 0; } } assert(ride.speed > 7, `65 degrees at ${gravity}: ${ride.speed.toFixed(1)} m/s`); assert(touch / n > .97, `both wheels on it only ${(100 * touch / n).toFixed(0)} % of the way`); assert(ride.thrust.length() > 5);
  }
});

check('down a slope with the engines lit it is past 130 km/h', () => { const ride = on((x, z) => z * tan(20 * PI / 180), 8); for (let t = 0; t < 11; t += DT) ride.update(DT, { go: 1, jet: true }); assert(ride.speed * 3.6 > 130, `${(ride.speed * 3.6).toFixed(0)} km/h`); });

check('six cliffs, one after another, with nothing but the key ahead', () => {
  for (const gravity of G3) for (const speed of [3, 8, 14, 20, 27]) {
    const d = CLIFFS[0].d - 22, ride = new IbexRide({ height, rough, gravity }); ride.reset(middle(-d), -d); roll(ride, speed); let lands = 0, hard = 0, least = 9;
    for (let t = 0; t < 60 && -ride.mass.z < CLIFFS[5].d + 60; t += DT) { ride.update(DT, { go: 1 }); if (!ride.grounded) least = min(least, ride.left); for (const e of told(ride)) { assert.notEqual(e.kind, 'fall', `down at ${(-ride.mass.z).toFixed(0)} m, gravity ${gravity}, from ${speed} m/s`); if (e.kind === 'land' && e.air > .4) { lands++; hard = max(hard, e.impact); } } }
    assert(-ride.mass.z >= CLIFFS[5].d + 60, `stuck at ${(-ride.mass.z).toFixed(0)} m`); assert(lands >= (gravity < 2 ? 2 : gravity < 5 ? 3 : speed > 24 ? 4 : 5), `${lands} landings, gravity ${gravity}, from ${speed} m/s`); assert(hard < 8, `it comes down at ${hard.toFixed(1)} m/s`);
  }
});

check('it stays on a face of 81 degrees, and comes off it whole', () => {
  for (const gravity of G3) for (const speed of [4, 9, 15]) { const d = SECTIONS.face.from - 16, ride = new IbexRide({ height, rough, gravity }); ride.reset(middle(-d), -d); roll(ride, speed); let n = 0, touch = 0; for (let t = 0; t < 24 && -ride.mass.z < SECTIONS.foot.to; t += DT) { ride.update(DT, { go: 1 }); assert(!told(ride).some((e) => e.kind === 'fall')); const z = -ride.mass.z; if (z > SECTIONS.face.from + 1 && z < SECTIONS.face.to - 1) { n++; touch += ride.front.on || ride.rear.on ? 1 : 0; } } assert(touch / n > .94, `on the face ${(100 * touch / n).toFixed(0)} % of the way, gravity ${gravity}, from ${speed} m/s`); }
});

check('over a lip it flies; wound up it flies higher; and where little pulls it does not fly away', () => {
  const k = KICKERS[3], over = (crouch, gravity) => { const ride = new IbexRide({ height, rough, gravity }); ride.reset(k.x, k.z + k.long + 14); roll(ride, 15); let top = 0, air = 0; for (let t = 0; t < 9; t += DT) { ride.update(DT, { go: 1, crouch: crouch && t < 3 }); top = max(top, min(ride.front.clear, ride.rear.clear)); for (const e of told(ride)) { assert.notEqual(e.kind, 'fall'); if (e.kind === 'land') air = max(air, e.air); } if (air) break; } return { top, air }; };
  for (const gravity of G3) { const plain = over(false, gravity), sprung = over(true, gravity); assert(plain.air > .55, `${plain.air.toFixed(2)} s at ${gravity}`); assert(sprung.top > plain.top + .3 && sprung.air > plain.air + .1); assert(sprung.air < (gravity < 5 ? 9 : 3.6), `${sprung.air.toFixed(1)} s in the air, gravity ${gravity}`); }
  const ride = new IbexRide({ height, rough, gravity: 3.7 }), pilot = new Pilot({ tricks: false, jets: false }); ride.reset(middle(-90), -90); roll(ride, 12); let far = 0; for (let t = 0; t < 30 && -ride.mass.z < SECTIONS.flow.to; t += DT) { ride.update(DT, pilot.ask(DT, ride)); far = max(far, min(ride.front.clear, ride.rear.clear)); } assert(far < 2.4, `it hops ${far.toFixed(2)} m on an easy trail`);
  // the less pulls, the higher and the longer; and a bend is the wider for it
  const hop = G3.toSorted((p, q) => p - q).map((gravity) => { const r = on(flat, 12, { gravity }); let air = 0; for (let t = 0; t < 14 && !air; t += DT) { r.update(DT, { go: 1, crouch: t > .3 && t < .8 }); for (const e of told(r)) if (e.kind === 'land') air = e.air; } return air; }); for (let k = 1; k < hop.length; k++) assert(hop[k] < hop[k - 1] * .95, `in the air for ${hop.map((v) => v.toFixed(2))} s`);
  const bend = G3.toSorted((p, q) => p - q).map((gravity) => { const r = on(flat, 11, { gravity }); for (let t = 0; t < 1.5; t += DT) r.update(DT, { go: .5, steer: 1 }); a.copy(r.vel); r.update(DT, { go: .5, steer: 1 }); return r.speed * DT / a.angleTo(r.vel); }); for (let k = 1; k < bend.length; k++) assert(bend[k] < bend[k - 1] * .85, `bends of ${bend.map((v) => v.toFixed(0))} m`);
});

check('only a plain mistake throws it down, and they are up again and on it within three seconds', () => {
  for (const [name, turn] of [['on its side', new THREE.Quaternion().setFromAxisAngle(new V(0, 0, 1), 1.4)], ['on its head', new THREE.Quaternion().setFromAxisAngle(new V(1, 0, 0), PI)]]) {
    const ride = on(flat, 12); ride.update(DT, {}); ride.mass.y += .6; ride.off = 1; ride.update(DT, {}); assert(!ride.grounded); let fell = null, up = null; const watch = new Watch(ride);
    for (let i = 0; i < 470; i++) { if (!ride.grounded && fell === null) { ride.base.copy(turn); ride.baseTurn.set(0, 0, 0); } ride.update(DT, { go: 1 }); watch.look(flat, i > 60); watch.rider.eyes(EYE); assert(Number.isFinite(EYE.position.length() + EYE.quaternion.length()) && EYE.position.y > .1, `they look from nowhere, ${i}`); assert(watch.rig.at.neck.distanceTo(watch.rider.rig.at.neck) < .02, `their eyes are not in their head, ${i}`); for (const e of told(ride)) { if (e.kind === 'fall') fell = i; if (e.kind === 'up') up = i; } if (fell !== null) assert(ride.mass.y > .12, 'it is in the ground'); } assert(fell !== null, `${name} it only lands`); assert((up - fell) / 60 < 2.9); assert(ride.speed > 4 && ride.U.y > .97, `it does not go on: ${ride.speed.toFixed(1)} m/s, ${ride.U.y.toFixed(3)}, fell ${fell}, up ${up}`);
  }
  const wall = (x, z) => z < -30 ? min(12, (-z - 30) * 40) : 0; let ride = on(wall, 14); let fell = 0; for (let t = 0; t < 4; t += DT) { ride.update(DT, { go: 1 }); fell += told(ride).filter((e) => e.kind === 'fall').length; } assert.equal(fell, 1, 'square into a wall'); ride = on(wall, 4, { z: -25 }); for (let t = 0; t < 1.2; t += DT) ride.update(DT, {}); assert(!told(ride).some((e) => e.kind === 'fall'), 'and at a walk it only stops');
  // and flown into a sheer one forty metres high, on any world, it comes down at the foot of that and not on top
  for (const gravity of G3) { const sheer = (x, z) => z < -30 ? min(40, (-z - 30) * 120) : 0, flies = new IbexRide({ height: sheer, rough: () => 0, gravity }); flies.reset(0, 0); roll(flies, 20); flies.update(DT, {}); flies.mass.y += 9; flies.off = 1; let high = 0, quick = 0; for (let t = 0; t < 9; t += DT) { flies.update(DT, { go: 1 }); high = max(high, flies.mass.y); quick = max(quick, flies.vel.length()); } assert(high < 16 && quick < 32 && flies.mass.z > -31, `gravity ${gravity}: as high as ${high.toFixed(1)} m at ${quick.toFixed(0)} m/s, at ${flies.mass.z.toFixed(1)}`); }
});

check('every trick, to both sides, in the least time it may take: held, let go and held again, with no jolt', () => {
  const worst = [];
  for (const kind of [...Object.keys(ACTS), 'back', 'front', 'spin', 'cork']) for (const side of [1, -1]) {
    const d = CLIFFS[3].d - 16, ride = new IbexRide({ height, rough }); ride.reset(middle(-d), -d); roll(ride, 14); const watch = new Watch(ride); let begun = false, round = 0, together = true, lets = 0, drift = 0;
    for (let i = 0; i < 260; i++) {
      const ask = { go: 1 }; if (!ride.grounded && ride.air < .6) { if (kind === 'back' || kind === 'cork') ask.flip = 1; if (kind === 'front') ask.flip = -1; if (kind === 'spin' || kind === 'cork') ask.spin = side; } ride.update(DT, ask);
      if (!ride.grounded && ride.air > .1 && !begun) { begun = true; if (ACTS[kind]) { const T = ACTS[kind].least; ride.act = { kind, u: 0, time: T, pace: 1 / T, side }; } } watch.look(); const { rider } = watch; if (min(...rider.grip, ...rider.step) < .05) lets++;
      // both go about the weight they have in common, and that goes its way
      if (!ride.grounded && rider.hangs.x > .999 && ride.see.mass) { a.copy(rider.com).applyQuaternion(rider.turn).add(rider.at); drift = max(drift, a.distanceTo(ride.see.mass)); }
      for (const e of told(ride)) { assert.notEqual(e.kind, 'fall', kind); if (e.kind === 'land' && e.air > 1) { round = abs(e.over) + abs(e.turns); together = min(...rider.grip, ...rider.step) > .999; if (ACTS[kind]) assert(e.tricks.includes(kind)); } }
    }
    assert(together, `${kind}: down before hands and feet are back`); if (!ACTS[kind]) assert(round >= (kind === 'cork' ? 2 : 1), `${kind} does not go round`); if (ACTS[kind]?.hands || ACTS[kind]?.feet) assert(lets > 4, `${kind}: nothing is let go`);
    assert(watch.room > -.018, `${kind}: ${watch.touch}, by ${(-watch.room * 100).toFixed(1)} cm`); assert(watch.bent < 2.45 && watch.straight > .03, `${kind}: a joint bends from ${(watch.straight * 57.3).toFixed(0)} to ${(watch.bent * 57.3).toFixed(0)} degrees`); assert(watch.hand < .01 && watch.foot < .01, `${kind}: hand ${(watch.hand * 100).toFixed(1)}, foot ${(watch.foot * 100).toFixed(1)} cm off`); assert(watch.jolt < 620 && watch.pull < 560, `${kind} jolts by ${watch.jolt.toFixed(0)}, ${watch.pull.toFixed(0)} m/s2: ${watch.where}`); assert(drift < .012, `${kind}: the weight strays ${(drift * 100).toFixed(1)} cm from its way`); worst.push(watch.jolt);
  }
});

check('the whole mountain, with a trick on every flight, in three gravities', () => {
  for (const gravity of G3) {
    const ride = new IbexRide({ height, rough, gravity }), pilot = new Pilot(), watch = new Watch(ride); ride.reset(middle(-12), -12); let tricks = 0, airs = 0;
    for (let i = 0; i < 400 * 60 && -ride.mass.z < COURSE.long - 40; i++) { ride.update(DT, pilot.ask(DT, ride)); watch.look(); for (const e of told(ride)) { assert.notEqual(e.kind, 'fall', `down at ${(-ride.mass.z).toFixed(0)} m, gravity ${gravity}`); if (e.kind === 'land' && e.air > .5) { airs++; tricks += e.tricks.length + abs(e.over) + abs(e.turns); } } }
    assert(-ride.mass.z >= COURSE.long - 40, `stuck at ${(-ride.mass.z).toFixed(0)} m`); assert(airs >= 12 && tricks >= 14, `${tricks} tricks in ${airs} flights`);
    assert(watch.room > -.018, `${watch.touch}, by ${(-watch.room * 100).toFixed(1)} cm, gravity ${gravity}`);
    assert(watch.hand < .01 && watch.foot < .01, `hand ${(watch.hand * 100).toFixed(2)}, foot ${(watch.foot * 100).toFixed(2)} cm off`); assert(watch.jolt < 660 && watch.pull < 560, `it jolts by ${watch.jolt.toFixed(0)}, ${watch.pull.toFixed(0)} m/s2: ${watch.where}`);
  }
});

check('its leg is laid back along it, swings out to the left, and finds the ground on any slope one would leave it on', () => {
  const q = new THREE.Quaternion(), foot = (k, long) => new THREE.Vector3(0, 0, long).applyQuaternion(legTurn(q, k)).add(new THREE.Vector3(...STAND)), shut = foot(0, SHUT); assert.ok(shut.z > STAND[2] + .24 && Math.abs(shut.y - STAND[1]) < .03 && Math.abs(shut.x - STAND[0]) < .01, `laid back: ${shut.toArray().map((v) => v.toFixed(3))}`);
  for (let k = 0, last = shut; k <= 1.001; k += .1) { const at = foot(k, SHUT); assert.ok(at.x < STAND[0] + .01 && at.y < STAND[1] + .03 && at.distanceTo(last) < .08, `never up into the frame: ${k.toFixed(1)}`); last = at; }
  for (let along = -30; along <= 30; along += 15) for (let across = -40; across <= 40; across += 10) {
    const s = Math.tan(across / 57.3), p = Math.tan(along / 57.3), floor = (x, z) => x * s - z * p, z = new THREE.Vector3(0, -p, 1).normalize(), x = new THREE.Vector3(0, 1, 0).cross(z).normalize(), turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z)), leg = {};
    assert.ok(standing(new THREE.Vector3(), turn, floor, .03, leg), `it stands: ${across} across, ${along} up`); assert.ok(leg.over > .1 && leg.over < .31 && leg.swing > .2 && leg.long < .461);
  }
});
check('whatever is asked of it, and however unevenly the pictures come, nothing of it leaps from one to the next', () => {
  let n = 7; const r = () => { n = Math.imul(n, 1664525) + 1013904223 | 0; return (n >>> 0) / 4294967296; }, wrap = (a) => Math.atan2(sin(a), cos(a)), worst = { bars: 0, frame: 0, body: 0 }; let after = 0;
  const ride = new IbexRide({ height, rough }), pilot = new Pilot({ tricks: false }), rider = new Rider(), pose = new Pose(), rig = new Rig(); ride.reset(middle(-12), -12); rider.stand.set(0); let plan = null, a = null, b = null;
  for (let i = 0; i < 130 * 60 && -ride.mass.z < COURSE.long - 40; i++) {
    const dt = 1 / (42 + 48 * r()), ask = { ...pilot.ask(dt, ride) }; if (ride.grounded) plan = null; else { plan ||= { at: .05 + r() * .3, every: .3 + r() * .5, side: [0, 1, -1][r() * 3 | 0], pitch: [0, 1, -1][r() * 3 | 0] }; ask.trick = ride.air > plan.at && (ride.air - plan.at) % plan.every < .1; ask.way = { side: plan.side, pitch: plan.pitch }; }
    ride.update(dt, ask); for (const e of told(ride)) if (e.kind === 'trick') after++; rider.update(dt, ride, pose, height); rig.lay(pose, new V(), 0); const c = { dt, bars: rider.fork, turn: rider.frame.turn.clone(), body: rig.at.pelvis.clone() };
    if (a && i > 60) { const u = 1 / (60 * c.dt), v = 1 / (60 * b.dt); worst.bars = max(worst.bars, abs(wrap(c.bars - b.bars) * u - wrap(b.bars - a.bars) * v)); worst.frame = max(worst.frame, abs(c.turn.angleTo(b.turn) * u - b.turn.angleTo(a.turn) * v)); worst.body = max(worst.body, c.body.clone().sub(b.body).multiplyScalar(u).sub(b.body.clone().sub(a.body).multiplyScalar(v)).length()); }
    a = b; b = c;
  }
  assert(after > 12, `${after} tricks are too few to tell`); assert(worst.bars < .22 && worst.frame < .22 && worst.body < .16, `at worst the bars leap by ${(worst.bars * 180 / PI).toFixed(0)} degrees, the frame by ${(worst.frame * 180 / PI).toFixed(0)}, they by ${(worst.body * 100).toFixed(0)} cm`);
  const slow = new IbexRide({ height: () => 0, rough }); slow.reset(0, 0); let was = 0, most = 0; for (let i = 0; i < 90; i++) { slow.update(DT, { brake: .58, steer: i < 40 ? 1 : 0 }); most = max(most, abs(slow.see.bars - was)); was = slow.see.bars; if (i === 39) assert(was > .6); } assert(most < .05 && abs(was) < .03, `let go, the bars come back by ${(most * 180 / PI).toFixed(1)} degrees a picture`);
});

check('left to itself it shows every trick there is', () => {
  const ride = new IbexRide({ height, rough }), pilot = new Pilot(), did = new Set(); ride.reset(middle(-12), -12); let up = 0, low = 0;
  for (let i = 0; i < 340 * 60 && -ride.mass.z < COURSE.long - 40; i++) { ride.update(DT, pilot.ask(DT, ride)); if (ride.grounded && ride.oneUp > .3 && !ride.front.on) up++; if (ride.grounded && ride.oneUp < -.3 && !ride.rear.on) low++; for (const e of told(ride)) { assert.notEqual(e.kind, 'fall'); if (e.kind === 'land') { for (const k of e.tricks) did.add(k); if (e.over > 0) did.add('back'); if (e.over < 0) did.add('front'); if (e.turns) did.add('spin'); if (e.over && e.turns) did.add('cork'); } } }
  for (const k of [...Object.keys(ACTS), 'back', 'front', 'spin', 'cork']) assert(did.has(k), `it never does ${k}`); assert(up > 30 && low > 15, `front wheel up for ${up} frames, back wheel for ${low}`);
});

check('one of no great skill, who presses what they like when they like, seldom falls', () => {
  let s = 5, lands = 0, falls = 0; const r = () => { s = Math.imul(s, 1664525) + 1013904223 | 0; return (s >>> 0) / 4294967296; };
  for (let n = 0; n < 5; n++) { const ride = new IbexRide({ height, rough, gravity: G3[n % 3] }), pilot = new Pilot({ tricks: false }); ride.reset(middle(-12), -12); let plan = null, i = 0; for (; i < 300 * 60 && -ride.mass.z < COURSE.long - 40; i++) { const ask = { ...pilot.ask(DT, ride) }; if (ride.grounded) plan = null; else { plan ||= { spin: [0, 0, 1, -1][r() * 4 | 0], flip: [0, 0, 1, -1][r() * 4 | 0], at: r() * ride.left * .9, until: r() * ride.left, jet: r() < .3, side: [0, 1, -1][r() * 3 | 0], pitch: [0, 1, -1][r() * 3 | 0] }; const t = ride.air; if (t < plan.until) { ask.spin = plan.spin; ask.flip = plan.flip; } ask.trick = t > plan.at && t < plan.at + .1 || t > plan.at + .6 && t < plan.at + .7; ask.way = plan; ask.jet = plan.jet; } ride.update(DT, ask); for (const e of told(ride)) if (e.air > .4) { if (e.kind === 'land') lands++; if (e.kind === 'fall') falls++; } } }
  assert(lands > 60 && falls / (lands + falls) < .03, `${falls} falls in ${lands + falls}`);
});

check('the eye that follows never goes into the ground, never jumps, and keeps them in the picture', () => {
  const ride = new IbexRide({ height, rough }), pilot = new Pilot(), eye = new Chase(), ground = { height }; ride.reset(middle(-12), -12); const who = { position: new V(), velocity: ride.see.vel, up: new V(0, 1, 0), aloft: false, left: 9, lands: null, hit: 0, rough: 0, urge: 0, facing: 0 }, last = new V(), way = new V(), was = new V(), q = new THREE.Quaternion(); let low = 9, jump = 0, out = 0, spin = 0, n = 0;
  for (let i = 0; i < 260 * 60 && -ride.mass.z < COURSE.long - 40; i++) { ride.update(DT, pilot.ask(DT, ride)); who.position.copy(ride.see.mass); who.aloft = !ride.grounded; who.left = ride.left; who.lands = ride.lands; for (const e of told(ride)) if (e.kind === 'land') who.hit = e.impact; eye.update(DT, who, ground); who.hit = 0; const p = eye.position; for (let r = 0; r < .5; r += .1) for (let a = 0; a < 6.3; a += r ? .785 : 9) { const up = p.y - height(p.x + r * cos(a), p.z + r * sin(a)); low = min(low, up > 0 ? hypot(r, up) : up); } if (n > 5) { way.subVectors(p, last).divideScalar(DT); if (n > 6) jump = max(jump, way.distanceTo(was)); was.copy(way); spin = max(spin, q.angleTo(eye.quaternion) / DT); } last.copy(p); q.copy(eye.quaternion); c.copy(who.position).sub(p).applyQuaternion(q.clone().invert()); const half = eye.fov * PI / 360; if (c.z > -.5 || abs(Math.atan2(c.y, -c.z)) > half * .95) out++; n++; }
  assert(low > .10, `it comes within ${low.toFixed(2)} m of the ground`); assert(out / n < .002, `they are out of the picture ${(100 * out / n).toFixed(1)} % of the time`); assert(jump < 7, `it jumps by ${jump.toFixed(1)} m/s in a frame`); assert(spin < 5, `it turns at ${spin.toFixed(1)} rad/s`);
});

// A mountain side is all hops: 24 degrees down, rolls and ledges on it, and no cliff.
check('at a hop, and at a long one, the look stays behind them, as far off and as wide open as it was', () => {
  const side = (x, z) => .44 * z + 1.5 * sin(z * .16 + .6 * sin(x * .05)) + .7 * sin(z * .41 + x * .13) + .35 * sin(x * .5) * sin(z * .7) + .9 * sin(x * .11), wrap = (a) => Math.atan2(sin(a), cos(a)), span = (l) => max(...l) - min(...l);
  for (const g of [9.8, 1.6]) {
    const ride = new IbexRide({ height: side, rough: () => .4, gravity: g }), eye = new Chase(), who = { position: new V(), velocity: ride.see.vel, up: new V(0, 1, 0), aloft: false, left: 9, lands: null, hit: 0, rough: .4, urge: 0, facing: 0, gravity: g }, way = new V(); ride.reset(0, -5); let one = null, n = 0;
    for (let i = 0; i < 60 * 60; i++) {
      ride.update(DT, { drive: 1, brake: 0, steer: -.02 * ride.mass.x, jet: 0 }); who.position.copy(ride.see.mass); who.aloft = !ride.grounded; who.left = ride.left; who.lands = ride.lands; for (const e of told(ride)) if (e.kind === 'land') who.hit = e.impact; eye.update(DT, who, { height: side }); who.hit = 0;
      if (ride.grounded) {
        if (one && one.round.length > 5) { n++; assert(span(one.round) < .25, `it goes ${(span(one.round) * 180 / PI).toFixed(0)} degrees round them in a flight of ${(one.round.length * DT).toFixed(1)} s`); assert(span(one.far) < .8, `it draws off by ${span(one.far).toFixed(1)} m`); assert(span(one.wide) < 7, `it opens by ${span(one.wide).toFixed(0)} degrees`); }
        one = null; continue;
      }
      one ||= { round: [], far: [], wide: [] }; way.subVectors(eye.position, ride.see.mass); one.round.push(wrap(Math.atan2(way.x, way.z) - Math.atan2(-who.velocity.x, -who.velocity.z))); one.far.push(way.length()); one.wide.push(eye.fov);
    }
    assert(n > 8, `${n} flights are too few to tell`);
  }
});

check('whoever brushes past a trunk in a bend is not hidden by it', () => {
  let old = 0, worst = 0; for (const v of [7, 14]) for (const side of [1, -1]) for (const r of [.3, .6, 1]) for (const at of [170, 200, 230]) for (const on of [false, true]) {
    const path = []; let x = 0, z = 0, yaw = 0; for (let i = 0; i < 340; i++) { yaw += sin(max(0, i - 60) / 60 * 1.6) * DT; x -= sin(yaw) * v * DT; z -= cos(yaw) * v * DT; path.push([x, z, yaw]); }
    const [px, pz, py] = path[at], t = { x: px + cos(py) * side * (r + .4), z: pz - sin(py) * side * (r + .4), r }; if (path.some(([x, z]) => hypot(x - t.x, z - t.z) < r + .3)) continue;
    const eye = new Chase(), who = { position: new V(), velocity: new V(), up: new V(0, 1, 0), aloft: false, hit: 0, rough: 0, urge: 0, gravity: 9.8, head: EYE }, ground = { height: flat, trunks: on ? [t] : [] }; let hid = 0;
    for (const [x, z, yaw] of path) { who.position.set(x, .9, z); who.velocity.set(-sin(yaw) * v, 0, -cos(yaw) * v); eye.update(DT, who, ground); const e = eye.position, dx = x - e.x, dz = z - e.z, l = hypot(dx, dz), s = min(l, max(0, ((t.x - e.x) * dx + (t.z - e.z) * dz) / l)); if (hypot(t.x - e.x - dx / l * s, t.z - e.z - dz / l * s) < r + .02) hid++; }
    if (on) worst = max(worst, hid); else old += hid;
  }
  assert(old > 40, 'no trunk was in the way to begin with'); assert(worst <= 1, `hidden for ${worst} pictures`);
});
let bad = 0; for (const [name, f] of checks) { if (only && !only.some((o) => name.includes(o))) continue; const t = performance.now(); try { f(); console.log('ok  ', name, `(${((performance.now() - t) / 1000).toFixed(1)} s)`); } catch (e) { bad++; console.log('FAIL', name, '\n    ', e.message.split('\n')[0]); } }
void [WHEEL, sin, cos]; process.exit(bad ? 1 : 0);
