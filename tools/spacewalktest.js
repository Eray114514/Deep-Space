// Outside the ship: the pack moves a person the way the sticks say, stops them, lets
// them go no farther than its leash, brings them home round her hull by the same sticks,
// and the body it moves never comes apart.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
const { HALCYON } = await import('../src/halcyon/ship/ships/halcyon.js');
const { RAMP_MAX_SWING, SHIP_WALK_EYE_HEIGHT: EYE } = await import('../src/ship-view.js');
const { getShipCollisionShape } = await import('../src/ship-collision.js');
const { keys } = await import('../src/controls.js');
const { Spacewalk, EVA, outOfColumns } = await import('../src/spacewalk.js');
const { REST } = await import('../src/surface/explorer/rig.js');
const { spine, chestTurn } = await import('../src/surface/explorer/posture.js');

await MeshoptDecoder.ready;
const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
const file = fs.readFileSync('assets/halcyon/halcyon.glb');
const gltf = await new Promise((ok, no) => loader.parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '', ok, no));
const V = THREE.Vector3, D = HALCYON.dims, get = (n) => gltf.scene.getObjectByName(n), group = new THREE.Group();
const hull = get('exterior'), wings = [get('wing-port'), get('wing-stbd')]; group.add(hull, ...wings);
const ship = { def: HALCYON, ext: { group, hull, wings, gear: [] } }, shape = getShipCollisionShape(ship);

const swing = 1 * RAMP_MAX_SWING, dy = D.rampToeDy ?? D.rampTopY - D.rampHingeY, dz = D.rampToeDz ?? D.rampTopZ - D.rampHingeZ;
const tip = { y: D.rampHingeY + dy * Math.cos(swing) - dz * Math.sin(swing), z: D.rampHingeZ + dy * Math.sin(swing) + dz * Math.cos(swing) };
const view = { rampT: 1, rampTipLocal: () => tip, rampWalkable: () => true, rampFloorY: (z) => z <= D.rampHingeZ ? 0 : D.rampHingeY + (tip.y - D.rampHingeY) * Math.min(1, (z - D.rampHingeZ) / (tip.z - D.rampHingeZ)) };
const let_go = () => { for (const k of Object.keys(keys)) keys[k] = false; };
const step = 1 / 60;
const worst = { arm: 0, leg: 0, hand: 0, foot: 0, deep: 0 };
const a = new V(), b = new V(), c = new V(), chest = new THREE.Quaternion(), last = { hand: [], foot: [] };
function look(w, dt) {
  const { pose, grips } = w.floater;
  chestTurn(pose, chest); spine(pose, a); const hub = a.add(pose.pelvis); // (the head)
  const at = b.subVectors(REST.waist, REST.pelvis).applyQuaternion(pose.pelvisQ).add(pose.pelvis).add(c.subVectors(REST.chest, REST.waist).applyQuaternion(pose.pelvisQ.clone().multiply(pose.waistQ))).clone();
  assert.ok(hub.length() < .6, 'the head left the eye');
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1, shoulder = new V(s * REST.shoulder.x, REST.shoulder.y - REST.chest.y, REST.shoulder.z - REST.chest.z).applyQuaternion(chest).add(at);
    const hip = new V(s * REST.hip.x, REST.hip.y - REST.pelvis.y, 0).applyQuaternion(pose.pelvisQ).add(pose.pelvis);
    worst.arm = Math.max(worst.arm, shoulder.distanceTo(grips[i].p)); worst.leg = Math.max(worst.leg, hip.distanceTo(pose.ankle[i]));
    for (const [name, p] of [['hand', grips[i].p], ['foot', pose.ankle[i]]]) {
      assert.ok(Number.isFinite(p.x + p.y + p.z), `${name} is nowhere`);
      if (last[name][i]) worst[name] = Math.max(worst[name], last[name][i].distanceTo(p) / dt); last[name][i] = p.clone();
    }
  }
  const mid = w.pos.clone(); mid.y += EVA.middle; worst.deep = Math.max(worst.deep, outOfColumns(shape.hullGrid, mid, EVA.radius, new V()));
}
const start = (pos = [0, tip.y + EYE, tip.z + .1], vel = [0, .18, 1], yaw = Math.PI) => {
  let_go(); last.hand = []; last.foot = [];
  const w = new Spacewalk(); w.enter(ship, view, { pos: new V(...pos), vel: new V(...vel), yaw, pitch: 0 }); return w;
};
const run = (w, seconds, dt = step, each = null) => { for (let t = 0; t < seconds; t += dt) { w.update(dt); look(w, dt); if (each?.(t)) return t; } return seconds; };

// stepping off: it drifts clear, comes to rest by itself, and is not taken for coming back
{
  const w = start(); run(w, 8, step, () => { assert.ok(!w.aboard, 'taken back in at once'); });
  assert.ok(w.vel.length() < .02, 'still drifting'); assert.ok(w.pos.z > tip.z + .5 && w.pos.z < tip.z + 6, `rests at ${w.pos.z - tip.z}`);
  // ahead, along the look; and with the run key faster
  keys.KeyW = true; run(w, 4); const pace = w.vel.length(); assert.ok(Math.abs(pace - EVA.pace) < .1 && w.vel.z > 4, `goes ${pace}`);
  assert.ok(w.floater.lie.x.x > .25, 'does not lie down along its way');
  keys.ShiftLeft = true; run(w, 4); assert.ok(Math.abs(w.vel.length() - EVA.fast) < .1); assert.ok(w.lookUp !== undefined);
  let_go(); const from = w.pos.clone(); run(w, 9); assert.ok(w.vel.length() < .02); assert.ok(from.distanceTo(w.pos) > 4, 'stopped dead');
  // up and down, and turned about
  keys.Space = true; run(w, 2); assert.ok(w.vel.y > 3); let_go(); keys.KeyC = true; run(w, 4); assert.ok(w.vel.y < -3); let_go(); run(w, 5);
  for (let i = 0; i < 60; i++) { w.turn(40, i % 9 - 4, .0024); w.update(step); look(w, step); } run(w, 3);
  assert.ok(Math.abs(w.lookAside) < .02, 'the body did not come round');
}
// the leash
{
  let told = 0; const w = start(); w.onLeash = () => told++; w.pitch = .5; keys.KeyW = keys.ShiftLeft = true;
  run(w, 90, 1 / 30); assert.ok(w.away <= EVA.leash + .5 && w.away > EVA.leash - 8, `went ${w.away}`); assert.equal(told, 1);
  assert.ok(w.vel.length() < 1.5);
}
// home, from every side of her, at any frame rate, and never through her
let slowest = 0;
for (const from of [[0, 12, -30], [0, -9, -20], [30, 0, 0], [-28, 3, -12], [0, 2, 90], [60, 60, -70], [6, -5, 8], [-4, 9, 12], [0, -4, 17], [2.2, 1, 19]]) for (const dt of [1 / 60, 1 / 18]) {
  const w = start(from, [0, 0, 0], 0); w.time = 5; w.goHome();
  const took = run(w, 120, dt, () => w.aboard); assert.ok(w.aboard, `not home from ${from} (${w.pos.toArray().map((x) => x.toFixed(1))})`);
  slowest = Math.max(slowest, took); const l = w.landing(); assert.ok(Math.abs(l.eyeOffset) < 1.05 && Math.abs(l.x) < 1.7 && w.vel.length() < 2.2, `comes in at ${w.vel.length()}`);
}
// into her at full speed from many sides
for (let i = 0; i < 40; i++) {
  const turn = i * 2.399963, high = (i % 9 - 4) * 3.5, w = start([Math.sin(turn) * 34, high, Math.cos(turn) * 34], [0, 0, 0], 0); w.time = 5;
  const way = new V().copy(w.pos).negate().normalize(); w.yaw = Math.atan2(-way.x, -way.z); w.pitch = Math.asin(way.y); keys.KeyW = keys.ShiftLeft = true;
  run(w, 9, 1 / 30);
}
assert.ok(worst.deep < .12, `goes ${worst.deep} into the hull`);
const { arm, leg, hand, foot } = worst;
assert.ok(arm < REST.upper + REST.fore, `arm ${arm}`); assert.ok(leg < REST.thigh + REST.shin + .002, `leg ${leg}`);
assert.ok(hand < 3 && foot < 4, `a limb jumps: hand ${hand}, foot ${foot} m/s`);
console.log('spacewalk ok', { slowest: +slowest.toFixed(1), ...Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, +v.toFixed(3)])) });
