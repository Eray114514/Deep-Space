// Under the wing into a wood: no trunk is gone through at any frame rate, whoever
// meets one slips round it, and the leaves cost speed and are heard.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Boughs, leavesAt } from '../src/skydive/boughs.js';
import { Motion } from '../src/skydive/motion.js';

const V = THREE.Vector3, up = new V(0, 1, 0), eye = 1.72;
const tree = (x, z, more = {}) => ({ root: new V(x, 0, z), up: [0, 1, 0], height: 24, radius: .4, crown: 4.5, base: .4, ...more });
// Straight ahead is -z, as the wing flies.
function fall(trees, { fps = 60, from = new V(0, 45, 0), seconds = 9, brake = 0 } = {}) {
  const boughs = new Boughs(), motion = new Motion().reset(6, 14), pos = from.clone(), vel = new V(0, -6, -14), dt = 1 / fps;
  motion.time = 6; motion.hung = true; boughs.trees = trees;
  let yaw = 0, nearest = 9, hardest = 0, rustles = 0, slowest = 99, swing = 0, landed = 0;
  for (let t = 0; t < seconds && !landed; t += dt) {
    const ahead = new V(Math.sin(yaw), 0, -Math.cos(yaw)), right = new V().crossVectors(ahead, up);
    motion.down = -vel.y; motion.ahead = vel.dot(ahead); motion.aside = vel.dot(right);
    motion.update(dt, { pull: 8 + t, fore: -brake, agl: pos.y - eye, cloud: .9 * boughs.met.leaves });
    vel.copy(ahead).multiplyScalar(motion.ahead).addScaledVector(right, motion.aside).addScaledVector(up, -motion.down);
    pos.addScaledVector(vel, dt);
    const met = boughs.meet(null, pos, vel, up, ahead, { agl: pos.y - eye, eye, dt });
    yaw += met.turn * .95 * dt;
    if (met.blow) motion.knock(met.knock.dot(ahead), met.knock.dot(right));
    hardest = Math.max(hardest, met.blow); rustles += met.rustle ? 1 : 0; swing = Math.max(swing, Math.abs(motion.pitch), Math.abs(motion.roll));
    if (met.leaves > .8) slowest = Math.min(slowest, Math.hypot(vel.x, vel.z));
    for (const one of trees) if (pos.y - eye < .9 * one.height) nearest = Math.min(nearest, Math.hypot(pos.x - one.root.x, pos.z - one.root.z) - one.radius * .2);
    assert(Number.isFinite(pos.x + pos.y + pos.z + motion.roll + motion.pitch), 'a number went astray');
    if (pos.y <= eye) landed = t;
  }
  return { nearest, hardest, rustles, slowest, swing, landed, pos };
}

for (const fps of [120, 60, 24, 7]) {
  const bare = fall([tree(0, -77, { crown: .1 })], { fps });
  assert(bare.hardest > 6, `a trunk in the way was not met at ${fps} frames a second`);
  assert(bare.nearest > .3, `went ${bare.nearest.toFixed(2)} m from the middle of a trunk at ${fps} frames a second`);
  assert(bare.landed, `hung on a trunk at ${fps} frames a second`);
  assert(bare.swing > .12 && bare.swing < 1.2, `swung ${bare.swing.toFixed(2)} on the lines`);
}
const beside = fall([tree(.35, -77, { crown: .1 })]);
assert(beside.pos.x < -.3, 'did not slip round the nearer side of the trunk');
const clear = fall([tree(6, -77, { crown: 3 })]);
assert(clear.hardest === 0 && clear.rustles === 0, 'met a tree that it went clear of');

const wood = []; for (let i = 0; i < 60; i++) wood.push(tree(((i * 37) % 23) - 11, -8 - i * 2.4));
const through = fall(wood);
assert(through.rustles >= 5 && through.slowest < 11.5 && through.landed, `through a wood: ${JSON.stringify(through)}`);
assert(through.nearest > .3, `went through a trunk in the wood: ${through.nearest}`);

const one = tree(0, 0);
assert(leavesAt(one, new V(0, 5, 0)) === 0 && leavesAt(one, new V(0, 17, 0)) === 1 && leavesAt(one, new V(5, 17, 0)) === 0, 'the crown is not where it stands');
assert(new Boughs().meet(null, new V(0, 200, 0), new V(0, -6, -14), up, new V(0, 0, -1), { agl: 198, eye, dt: 1 / 60 }).leaves === 0);
console.log(`trees under the wing: closest ${through.nearest.toFixed(2)} m, ${through.rustles} rustles, slowed to ${through.slowest.toFixed(1)} m/s, hardest ${through.hardest.toFixed(1)} m/s`);
