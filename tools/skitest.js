// A pair of skis by their rules, and who stands on them: node tools/skitest.js [-v]
// That they turn sooner than a board, slow down in a wedge and stop across the hill, get along on the flat;
// and that body, skis and poles never jump from one picture to the next, and stay on each other and out of the snow.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Ride } from '../src/surface/board/ride.js';
import { DAFFY, EAGLE, MUTE, SAFETY, SkiRide } from '../src/surface/ski/ride.js';
import { HEEL, LAID, POLE, SOLE, Skier, handAt } from '../src/surface/ski/stance.js';
import { Pose, REST, Rig } from '../src/surface/explorer/rig.js';
import { height, KICKERS } from './board/course.js';

const V = THREE.Vector3, Q = THREE.Quaternion, { abs, max, min, sin, PI } = Math, loud = process.argv.includes('-v'), say = (...a) => loud && console.log(...a);
const ASKS = { steer: 0, brake: 0, tuck: 0, crouch: false, jet: false, flip: 0, grab: false }, hill = (g) => (x, z) => g * z;
function begin(h, { v = 0, x = 0, z = -20, yaw = 0, of = SkiRide } = {}) { const ride = new of({ height: h }); ride.reset(x, z, yaw); ride.vel.copy(ride.nose).multiplyScalar(v); ride.speed = v; return ride; }
const run = (ride, seconds, ask, each, dt = 1 / 60) => { for (let t = 0; t < seconds; t += dt) { ride.update(dt, { ...ASKS, ...(typeof ask === 'function' ? ask(t) : ask) }); if (each?.(t) === false) return t; } return seconds; };

// ---- down a hill, and from edge to edge ---------------------------------------------------
{
  const ride = begin(hill(.3)); run(ride, 8, {}); assert.ok(ride.speed > 14 && ride.speed < 26, `it goes by itself: ${ride.speed.toFixed(1)} m/s`);
  const over = (of) => { const r = begin(hill(.28), { v: 13, of }); run(r, 1.2, { steer: 1 }); return run(r, 2, { steer: -1 }, () => r.lean.x > -.45); }, [ski, board] = [over(SkiRide), over(Ride)];
  say('from edge to edge', ski.toFixed(2), 's, a board', board.toFixed(2)); assert.ok(ski < board - .03, 'sooner over than a board');
  const swings = begin(hill(.3), { v: 12 }); let most = 0, falls = 0, turned = 0, was = 0; run(swings, 12, (t) => ({ steer: (t + .35) % 1.4 < .7 ? 1 : -1 }), () => { most = max(most, abs(swings.pos.x)); falls = max(falls, swings.down); const s = Math.sign(swings.travel.x); if (s && s !== was) { turned++; was = s; } });
  say('short turns', turned, 'within', most.toFixed(1), 'm'); assert.ok(turned >= 14 && !falls && most < 9, 'one short turn after another, down the one line');
}
// ---- slowed in a wedge, stopped across the hill ---------------------------------------------
{
  const slow = begin(hill(.2), { v: 6 }); let wedge = 0, across = 0; run(slow, 4, { brake: 1 }, () => { wedge = max(wedge, slow.wedge); across = max(across, abs(sin(slow.slip))); });
  assert.ok(wedge > .9 && across < .2 && slow.speed < .6, `in a wedge, straight on: ${wedge.toFixed(2)} ${across.toFixed(2)} ${slow.speed.toFixed(2)}`); assert.equal(slow.down, 0);
  const steered = begin(hill(.2), { v: 5 }); run(steered, 1.6, { brake: .5, steer: .5 }); assert.ok(steered.travel.x > .15, 'and it turns in one');
  const fast = begin(hill(.3), { v: 17 }); let skid = 0; const took = run(fast, 6, { brake: 1 }, () => { skid = max(skid, abs(sin(fast.slip))); return fast.speed > .5; });
  say('stopped from 17 m/s in', took.toFixed(1), 's'); assert.ok(skid > .9 && took < 4.5 && !fast.down, 'thrown across and stopped');
}
// ---- on the flat ---------------------------------------------------------------------------------
{
  const flat = begin(hill(0)); let steps = 0, was = 0, skated = 0; run(flat, 9, { tuck: 1 }, () => { const s = Math.sign(sin(flat.stride)); if (flat.skate > .5 && s !== was) { steps++; was = s; } skated = max(skated, flat.skate); });
  say('skating', flat.speed.toFixed(1), 'm/s after', steps, 'strides'); assert.ok(flat.speed > 5.5 && flat.speed < 9 && steps > 8 && skated > .9, 'they get along on their own legs');
  const board = begin(hill(0), { of: Ride }); run(board, 9, { tuck: 1 }); assert.ok(board.speed < flat.speed - 1, 'better than a board does');
  const steep = begin(hill(.3), { v: 5 }); let none = 0; run(steep, 3, { tuck: 1 }, () => { none = max(none, steep.skate); }); assert.ok(none < .1, 'where the hill does it nobody skates');
}
// ---- in the air: each thing in its turn, and small while they turn ---------------------------------
{
  const shown = []; const ride = begin(height, { x: KICKERS[6].x, z: KICKERS[6].z + KICKERS[6].long + 22, v: 18 }), airs = [];
  for (let n = 0; n < 5; n++) { const k = KICKERS[6], { last } = ride; ride.reset(k.x, k.z + k.long + 22); ride.last = last; ride.vel.copy(ride.nose).multiplyScalar(18); ride.speed = 18; let held = 0; run(ride, 5, (t) => (ride.grounded ? { tuck: 1, crouch: t < 2 } : { grab: ride.air > .2 }), () => { if (ride.grab) held = ride.grab; return !(held && ride.grounded); }); shown.push(held); }
  say('shown', shown.join(' ')); assert.ok(shown.every(Boolean) && shown.every((s, i) => !i || s !== shown[i - 1]), 'another thing each time'); assert.ok(new Set(shown).size >= 3 && [EAGLE, DAFFY, SAFETY, MUTE].includes(shown[0])); void airs;
}

// ---- who stands on them ------------------------------------------------------------------------
const bump = (g) => (x, z) => g * z + .05 * sin(z / 1.3) + .03 * sin(x / .9 + z / .7), wave = (t, T) => (t % T < T / 2 ? 1 : -1);
const SCENES = {
  short: { h: hill(.30), v: 11, secs: 8, ask: (t) => ({ steer: t < .6 ? 0 : wave(t - .6, 1.5) }) },
  wide: { h: hill(.34), v: 20, secs: 9, ask: (t) => ({ steer: t < .6 ? 0 : wave(t - .6, 4.2) * .9 }) },
  rough: { h: bump(.3), v: 15, secs: 8, ask: (t) => ({ steer: t < .6 ? 0 : wave(t - .6, 3) * .8 }) },
  stop: { h: hill(.3), v: 15, secs: 6, ask: (t) => (t < 1 ? {} : t < 3.2 ? { brake: 1 } : { tuck: 1 }) },
  wedge: { h: hill(.2), v: 6, secs: 6, ask: (t) => (t < 1 ? {} : t < 4.5 ? { brake: 1 } : { tuck: 1 }) },
  skate: { h: hill(0), secs: 9, ask: (t) => (t < 7 ? { tuck: 1 } : { brake: 1 }) },
  ...Object.fromEntries([['eagle', EAGLE], ['daffy', DAFFY], ['mute', MUTE], ['safety', SAFETY]].map(([name, hold]) => [name, { kick: 6, v: 18, secs: 6, hold, ask: (t, r) => (r.grounded ? { tuck: 1, crouch: t < 2 } : { grab: r.air > .2 }) }])),
  spin: { kick: 6, v: 18, secs: 6, ask: (t, r) => (r.grounded ? { crouch: t < 2 } : { steer: r.air < .8 ? 1 : 0 }) },
  flip: { kick: 9, v: 19, secs: 6, ask: (t, r) => (r.grounded ? { tuck: 1, crouch: t < 2 } : { flip: r.air < .9 ? 1 : 0 }) },
  fall: { h: hill(.3), v: 14, secs: 7, ask: () => ({}), at: (t, r, once) => once(() => t > 1.2, () => { r.strike(r.travel.x, r.travel.z, 0, 3); assert.ok(r.down > 0, 'over a stone they fall'); }) },
};
const JUMPS = { head: .24, pelvis: .24, wrist: .28, knee: .20, boot: .14, tip: .32 }, TURNS = .30;
for (const [name, s] of Object.entries(SCENES)) {
  const h = s.h ?? height, ride = begin(h, { v: s.v }), rider = new Skier(), pose = new Pose(), rig = new Rig(), none = new V(), made = { sunk: 0, loose: 0, off: 0, short: 0 }, done = {}; let seed = 7, t = 0, last = null, before = null, worst = { by: 0 };
  const luck = () => { seed = Math.imul(seed, 1664525) + 1013904223 | 0; return (seed >>> 0) / 4294967296; }, once = (when, f) => { if (!done.it && when()) { done.it = true; f(); } };
  if (s.kick !== undefined) { const k = KICKERS[s.kick]; ride.reset(k.x, k.z + k.long + 22); ride.vel.copy(ride.nose).multiplyScalar(s.v); ride.speed = s.v; } if (s.hold) ride.hold = () => s.hold;
  for (let i = 0; i < 20; i++) rider.update(1 / 60, ride, pose);
  while (t < s.secs) {
    const dt = luck() < .04 ? .05 : 1 / (34 + 50 * luck()); t += dt; s.at?.(t, ride, once); ride.update(dt, { ...ASKS, ...s.ask(t, ride) }); ride.events.length = 0; rider.update(dt, ride, pose); rig.lay(pose, none, 0);
    const A = rig.at, place = (v) => v.clone().applyQuaternion(ride.turn), now = { dt, at: { head: place(A.head), pelvis: place(A.pelvis), wristL: place(A.wrist[0]), wristR: place(A.wrist[1]), kneeL: place(A.knee[0]), kneeR: place(A.knee[1]) }, turn: { chest: ride.turn.clone().multiply(rig.turn.chest), head: ride.turn.clone().multiply(rig.turn.head) } };
    rider.skis.forEach((ski, i) => {
      now.at[`boot${i}`] = place(ski.at); now.at[`tip${i}`] = place(new V(0, 0, -.98).applyQuaternion(ski.turn).add(ski.at));
      // the boot is in the binding, the legs are long enough for where the skis are, and the grip is in the hand
      const seat = new V(0, SOLE + REST.ankle.y, HEEL).applyQuaternion(ski.turn).add(ski.at); made.off = max(made.off, seat.distanceTo(pose.ankle[i])); made.short = max(made.short, A.ankle[i].distanceTo(pose.ankle[i]));
      const pole = rider.poles[i], hand = new Q(), wrist = handAt(pose, i, new V(), hand), grip = new V(0, POLE.long, 0).applyQuaternion(pole.turn).add(pole.at); made.loose = max(made.loose, grip.distanceTo(POLE.hold.clone().applyQuaternion(hand).add(wrist)));
      if (ride.grounded && !ride.down && ride.air === 0) { const p = place(pole.at).add(ride.at); made.sunk = max(made.sunk, h(p.x, p.z) - p.y); }
    });
    assert.ok(Object.values(now.at).every((v) => Number.isFinite(v.x + v.y + v.z)), `${name}: all of it is somewhere`);
    // what each does beyond going on as it went from the last picture to this
    if (last && before) for (const k in now.at) { const was = last.at[k].clone().sub(before.at[k]).divideScalar(last.dt), is = now.at[k].clone().sub(last.at[k]).divideScalar(dt), by = is.sub(was).length() * dt / JUMPS[k.replace(/[LR\d]$/, '')]; if (by > worst.by) worst = { by, k, t }; }
    if (last && before) for (const k in now.turn) { const by = abs(now.turn[k].angleTo(last.turn[k]) / dt - last.turn[k].angleTo(before.turn[k]) / last.dt) * dt / TURNS; if (by > worst.by) worst = { by, k: `${k} turned`, t }; }
    before = last; last = now;
  }
  say(name.padEnd(8), 'the worst', worst.by.toFixed(2), 'of what may be,', worst.k, 'at', worst.t?.toFixed(2), '| point under', (made.sunk * 100).toFixed(1), 'cm, legs short', (made.short * 100).toFixed(1));
  assert.ok(worst.by < 1, `${name}: ${worst.k} jumps at ${worst.t?.toFixed(2)} s, ${worst.by.toFixed(2)} times what may be`);
  assert.ok(made.off < .002 && made.short < .02, `${name}: in their bindings (${made.off.toFixed(3)}, ${made.short.toFixed(3)})`); assert.ok(made.loose < .002, `${name}: the poles in the hands`); assert.ok(made.sunk < .14, `${name}: a pole ${(made.sunk * 100).toFixed(0)} cm under the snow`);
}
// A turn goes through them from the top down
{
  const ride = begin(hill(.30), { v: 12 }), rider = new Skier(), pose = new Pose(), rig = new Rig(), none = new V(), at = { knees: null, pelvis: null, head: null, edge: null }; let t = 0; const step = (steer) => { t += 1 / 60; ride.update(1 / 60, { ...ASKS, steer }); rider.update(1 / 60, ride, pose); rig.lay(pose, none, 0); };
  for (let i = 0; i < 72; i++) step(1); const yaw = () => { const f = new V(0, 0, -1).applyQuaternion(rig.turn.chest).applyQuaternion(ride.turn), g = ride.travel; return Math.atan2(f.x * g.z - f.z * g.x, f.x * g.x + f.z * g.z); }, from = { chest: yaw(), lean: ride.lean.x }; t = 0; let chest = null, lean = null;
  while (t < 1.2) { step(-1); if (chest === null && abs(yaw() - from.chest) > .08) chest = t; if (lean === null && ride.lean.x < 0) lean = t; } void at; void from.lean; void LAID; void min;
  say('after the key: shoulders', chest?.toFixed(2), 'edges', lean?.toFixed(2)); assert.ok(chest !== null && lean !== null && chest < lean, 'the shoulders begin it');
}
console.log('skis: turn sooner than a board, slow in a wedge, skate on the flat, and nothing of them jumps');
