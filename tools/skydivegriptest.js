// Hands, loops, lines and straps through a whole jump: the hands have hold of
// what they hold, within reach of the shoulders, and nothing comes undone.
import assert from 'node:assert/strict';
import * as THREE from 'three';

// (the rig paints its cloth and its dial on a canvas, and here nobody looks at them)
const brush = new Proxy({}, { get: () => () => {}, set: () => true });
globalThis.document ??= { createElement: () => ({ getContext: () => brush }) };
const { createSkydiveRig } = await import('../src/skydive-rig.js');
const { Motion } = await import('../src/skydive/motion.js');
const { BEATS } = await import('../src/skydive/opening.js');
const { REST } = await import('../src/surface/explorer/rig.js');

const V = THREE.Vector3, rig = createSkydiveRig(), still = new THREE.Quaternion(), reach = REST.upper + REST.fore;
const worst = { arm: 0, fist: 0, eye: 0, riser: 9, jump: 0 };
const a = new V(), b = new V(), c = new V(), line = new THREE.Line3();
for (const external of [false, true]) for (const aspect of [1.67, .61]) for (const dt of [1 / 60, 1 / 20]) {
  const m = new Motion().reset(54, 0), body = new THREE.Quaternion(), last = [];
  m.time = 6; rig.root.userData.external = external;
  for (let t = 0; t < 12; t += dt) {
    const pull = t > 1 ? t - 1 : -1, fore = t > 9 ? -1 : t < .8 ? 1 : 0, side = t > 5.5 && t < 7 ? 1 : t > 7 && t < 8.5 ? -1 : 0;
    m.update(dt, { pull, fore, side, agl: 900 });
    body.setFromEuler(new THREE.Euler(m.hung ? m.pitch : 0, 0, -(m.hung ? m.roll : m.bank)));
    rig.update({ planet: { frameOrientation: still }, posLocal: new V(0, 1, 0), heading: still, body, velocity: new V(m.aside, -m.down, -m.ahead), hang: m, pull, time: t, agl: 900,
      jump: { tuck: m.dive, slow: m.slow, lean: m.lean, brace: t > 10 ? 1 : 0, buffet: m.buffet }, brakeLeft: m.brakeLeft, brakeRight: m.brakeRight, gust: m.gust, tips: m.tips, shock: m.shock }, dt, aspect);
    rig.root.updateMatrixWorld(true);
    const { jumper } = rig, chest = new THREE.Quaternion().copy(jumper.pose.pelvisQ).multiply(jumper.pose.waistQ), hub = new V().subVectors(REST.waist, REST.pelvis).applyQuaternion(jumper.pose.pelvisQ).add(jumper.pose.pelvis).add(a.subVectors(REST.chest, REST.waist).applyQuaternion(chest)).clone();
    chest.multiply(jumper.pose.chestQ);
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, shoulder = new V(s * REST.shoulder.x, REST.shoulder.y - REST.chest.y, REST.shoulder.z - REST.chest.z).applyQuaternion(chest).add(hub), g = jumper.grips[i];
      const arm = shoulder.distanceTo(g.p); if (arm > worst.arm) { worst.arm = arm; worst.armAt = `${external ? 'outside' : 'inside'} ${i ? 'right' : 'left'} pull ${pull.toFixed(2)} aspect ${aspect}`; }
      if (last[i]) { const v = last[i].distanceTo(g.p) / dt; if (v > worst.jump) { worst.jump = v; worst.jumpAt = `pull ${pull.toFixed(2)} ${i}`; } } else last[i] = new V(); last[i].copy(g.p);
      if (pull < BEATS.toggles[1] + .02) continue;
      // the bar of the loop is in the fist, and its eye looks up its own line
      const toggle = rig.toggles[i], palm = a.copy(jumper.palms[i]).applyMatrix4(rig.root.matrixWorld);
      worst.fist = Math.max(worst.fist, palm.distanceTo(toggle.getWorldPosition(b)));
      const ring = c.copy(jumper.rings[i]).applyMatrix4(rig.root.matrixWorld); b.sub(ring).negate().normalize();
      if ((i ? m.brakeRight : m.brakeLeft) > .8) worst.eye = Math.max(worst.eye, new V(0, 1, 0).applyQuaternion(toggle.getWorldQuaternion(new THREE.Quaternion())).angleTo(b));
      line.set(jumper.anchors[i], jumper.links[i * 2 + 1]); line.closestPointToPoint(jumper.palms[i], true, b); worst.riser = Math.min(worst.riser, b.distanceTo(jumper.palms[i]));
    }
  }
}
console.log(worst, 'arm', reach.toFixed(3));
assert.ok(worst.fist < 1e-4, 'the loops stay in the fists');
assert.ok(worst.eye < .12, 'and stand to their lines when they are hauled on');
assert.ok(worst.arm < reach * 1.02, 'no hand is out of the reach of its arm');
assert.ok(worst.riser > .045, 'a fist does not go through a riser');
assert.ok(worst.jump < 9, 'and none jumps from place to place');

// Out of the door and looking straight down: where the suit is open at the neck is never in the picture.
const m = new Motion().reset(8, 0), upright = new THREE.Quaternion(), sight = new THREE.Quaternion(), half = 38 * Math.PI / 180;
rig.root.userData.external = false;
for (let t = 0; t < 2.4; t += 1 / 60) {
  m.update(1 / 60, { pull: -1, fore: 0, side: 0, agl: 900 });
  for (const down of [0, -.7, -1.1, -1.32, -1.45]) {
    sight.setFromAxisAngle(new V(1, 0, 0), down);
    rig.update({ planet: { frameOrientation: still }, posLocal: new V(0, 1, 0), heading: still, body: upright, velocity: new V(m.aside, -m.down, -m.ahead), hang: m, pull: -1, time: t, agl: 900,
      jump: { tuck: 0, slow: 0, lean: 0, brace: 0, buffet: m.buffet, sight }, brakeLeft: 0, brakeRight: 0, gust: 0, tips: m.tips, shock: 0 }, 0);
    const p = a.copy(rig.jumper.collar).applyQuaternion(sight.invert());
    assert.ok(Math.atan2(-p.y, -p.z) > half, `the open neck is out of sight, ${t.toFixed(2)} s out and looking ${down}`);
  }
}
rig.dispose();
console.log('PASS: hands, loops and straps');
