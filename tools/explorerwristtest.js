// The projector on the forearm: node tools/explorerwristtest.js
// Bones only, no browser: how long the arm takes, that it can turn back
// anywhere without a jump, that the picture stands still before the eyes, and
// that the finger is on its point.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Pose, Rig, DEVICE } from '../src/surface/explorer/rig.js';
import { Wrist } from '../src/surface/explorer/wrist.js';
import { PACE } from '../src/locomotion.js';

const { Vector3, Quaternion, Matrix4 } = THREE, DT = 1 / 60, EYE = PACE.eye;
const at = new Vector3(120, 3, -40), root = { matrixWorld: new Matrix4().compose(at, new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), .7), new Vector3(1, 1, 1)) };

function wearer({ external = false, moving = 0, pitch = 0, fov = 62 } = {}) {
  const body = {
    external, time: 0, lean: 0, wMove: moving, wSlide: 0, wAir: 0, rise: 0, root, rig: new Rig(),
    gait: { moving, phase: 0 }, hands: { finger: { tip: new Vector3(-.03, -.01, -.19), along: new Vector3(.03, -.10, -1).normalize() } },
    light: { lit: { value: 0 }, tint: { value: new THREE.Color() }, beam: { value: new THREE.Vector4() } },
  };
  const wrist = new Wrist(), origin = new Vector3();
  body.wrist = wrist;
  const step = (ask) => {
    body.time += DT; body.gait.phase = (body.gait.phase + DT * 1.1 * moving) % 1; body.rise = moving * Math.cos(4 * Math.PI * body.gait.phase);
    const pose = new Pose(), on = wrist.ask(DT, ask, body);
    if (on) { wrist.posture(pose, body); body._view = { pitch, yaw: 0, eye: EYE, fov, dt: DT }; wrist.aim(pose, body, origin, body._view); }
    body.rig.lay(pose, origin, 0, null, on ? wrist.raise : null);
    if (on) wrist.settle(body);
    return on;
  };
  const eyes = () => new Matrix4().compose(new Vector3(0, EYE + .013 * body.wMove * body.rise, 0), new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), pitch), new Vector3(1, 1, 1)).premultiply(root.matrixWorld);
  return { body, wrist, step, eyes };
}
const seconds = (limit, done) => { let t = 0; while (t < limit) { t += DT; if (done()) return t; } return Infinity; };

// How long it takes, and that nothing is left of it
{
  const { body, wrist, step } = wearer(), still = new Rig();
  still.lay(new Pose(), new Vector3(), 0);
  assert.equal(step(null), false);
  const up = seconds(2, () => { step({ open: true }); return wrist.amount === 1; });
  assert.ok(up > .45 && up < .68, `up in ${up.toFixed(2)} s`);
  const down = seconds(2, () => { step({ open: false }); return wrist.amount < .02; });
  assert.ok(down < up && down > .3, `down in ${down.toFixed(2)} s`);
  assert.ok(seconds(1, () => !step(null)) < .6, 'and then asleep');
  body.rig.bones.forEach((b, i) => assert.deepEqual(b.matrix.elements, still.bones[i].matrix.elements, `${b.name} as if it had never been`));
  console.log(`up ${up.toFixed(2)} s, down ${down.toFixed(2)} s`);
}

// Turned back at every moment: no joint goes further in a frame than in a plain raise
for (const external of [false, true]) {
  const far = (spans) => {
    const { body, wrist, step } = wearer({ external });
    let most = 0, kick = 0, was = null, before = null;
    for (let k = 0; k < 150; k++) {
      step({ open: spans.some(([a, b]) => k * DT >= a && k * DT < b) });
      const now = [body.rig.at.wrist[0], body.rig.at.elbow[0], new Vector3().setFromMatrixPosition(wrist.awake ? wrist.frame : root.matrixWorld)].slice(0, 2).map((v) => v.clone());
      if (was) { const go = now.map((v, i) => v.clone().sub(was[i])); most = Math.max(most, ...go.map((v) => v.length())); if (before) kick = Math.max(kick, ...go.map((v, i) => v.distanceTo(before[i]))); before = go; }
      was = now;
    }
    return { most, kick };
  };
  const plain = far([[.1, 1.2]]);
  let most = 0, kick = 0;
  for (let k = 1; k < 40; k++) { const cut = .1 + k * DT; for (const r of [far([[.1, cut]]), far([[.1, cut], [cut + .1, 1.6]]), far([[.1, 1], [1 + k * DT, 2.4]])]) { most = Math.max(most, r.most); kick = Math.max(kick, r.kick); } }
  assert.ok(most < plain.most * 1.35, `hand ${most.toFixed(3)} m a frame, plain ${plain.most.toFixed(3)}`);
  assert.ok(kick < plain.kick * 1.8, `kick ${kick.toFixed(4)}, plain ${plain.kick.toFixed(4)}`);
  console.log(`${external ? 'outside' : 'inside '}: fastest ${(plain.most * 60).toFixed(1)} m/s, turned back ${(most * 60).toFixed(1)} m/s; change of it in a frame ${(plain.kick * 60).toFixed(2)} and ${(kick * 60).toFixed(2)} m/s`);
}

// The picture before the eyes, at every pitch and width the player may have
for (const moving of [0, 1]) for (const pitch of [-.55, 0, .45]) for (const fov of [62, 78]) {
  const { wrist, step, eyes } = wearer({ moving, pitch, fov });
  let off = 0, turned = 0;
  for (let k = 0; k < 400; k++) {
    step({ open: true });
    if (k < 60) continue;
    const m = eyes().invert().multiply(wrist.frame).multiply(wrist.picture);
    off = Math.max(off, new Vector3().setFromMatrixPosition(m).distanceTo(new Vector3(0, .034, -.47)));
    turned = Math.max(turned, 2 * Math.acos(Math.min(1, Math.abs(new Quaternion().setFromRotationMatrix(m).w))) * 57.3);
  }
  assert.ok(off < (moving ? .010 : .005) && turned < 1.2, `${moving ? 'walking' : 'standing'} at ${pitch}, ${fov}: ${(off * 1000).toFixed(1)} mm, ${turned.toFixed(2)} deg`);
}

// The finger on its point, over the whole of the picture
{
  const { body, wrist, step, eyes } = wearer(), tip = new Vector3(), point = new Vector3(), eye = new Vector3();
  let worst = 0, closest = 1;
  for (const press of [0, 1]) for (const x of [-.10, 0, .13, .28]) for (const y of [-.145, -.05, .09]) {
    for (let k = 0; k < 90; k++) step({ open: true, touch: wrist.amount === 1 ? point.set(x, y, 0).applyMatrix4(wrist.picture).applyMatrix4(wrist.frame).lerp(eye.setFromMatrixPosition(eyes()), 1 - .80) : null, press });
    tip.copy(body.hands.finger.tip).applyQuaternion(body.rig.turn.hand[1]).add(body.rig.at.wrist[1]).applyMatrix4(root.matrixWorld);
    worst = Math.max(worst, tip.distanceTo(point) - (press ? 0 : .016));
    // the hand over the left forearm, not in it
    const e = body.rig.at.elbow[0], f = body.rig.at.wrist[0].clone().sub(e), palm = body.rig.at.wrist[1].clone().add(new Vector3(0, 0, -.055).applyQuaternion(body.rig.turn.hand[1])).sub(e);
    closest = Math.min(closest, palm.distanceTo(f.multiplyScalar(THREE.MathUtils.clamp(palm.dot(f) / f.lengthSq(), 0, 1.35))));
  }
  assert.ok(worst < .006, `finger off by ${(worst * 1000).toFixed(1)} mm`);
  assert.ok(closest > .10, `hands ${(closest * 100).toFixed(1)} cm apart`);
  console.log(`finger within ${(worst * 1000).toFixed(1)} mm of its point; the hand no nearer the left arm than ${(closest * 100).toFixed(1)} cm`);
}
assert.ok(DEVICE.travel > 0);
console.log('explorer wrist: ok');
