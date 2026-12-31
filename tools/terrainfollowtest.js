// The ground under low flight (src/flight-terrain-follow.js) on a bare globe: it bends
// the ship's path over what is in its way, and never takes her way from her.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Rig, barren } from './world-flight-rig.js';
const { TerrainFollow, TERRAIN_FOLLOW_CONFIG } = await import(process.argv[2] ?? '../src/flight-terrain-follow.js');

const R = 600000, UP = new THREE.Vector3(0, 1, 0);
// A globe that does not turn, with hills given along x.
function globe(height) {
  return {
    R, _invFrame: new THREE.Quaternion(),
    surfaceRadius: dir => R + height(Math.atan2(dir.x, dir.y) * R),
    worldPositionToLocal: (a, b) => b.copy(a), localPositionToWorld: (a, b) => b.copy(a),
    worldOffsetToLocal: (a, b) => b.copy(a), localOffsetToWorld: (a, b) => b.copy(a),
  };
}

// The ship coasts, as it does when nobody touches the controls: it keeps the velocity it has.
function coast(height, { keel, speed = 0, sink = 0, seconds = 12, pitch = 0, dt = 1 / 60, input = {}, from = 0 }) {
  const planet = globe(height), follow = new TerrainFollow();
  const nav = {
    pos: new THREE.Vector3(Math.sin(from / R), Math.cos(from / R), 0),
    quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, -Math.PI / 2, 0, 'YXZ')),
    vel: new THREE.Vector3(speed, -sink, 0),
  };
  // cockpit eye: the keel hangs 4.8 m under it when the ship is level
  nav.pos.multiplyScalar(R + height(from) + keel + 4.8);
  const out = { top: -Infinity, low: Infinity, jerk: 0, trace: [] };
  let last = null;
  for (let t = 0; t < seconds; t += dt) {
    nav.pos.addScaledVector(nav.vel, dt);
    const st = follow.update(planet, nav, dt, { cockpit: true, ...input });
    const up = nav.pos.clone().normalize(), w = nav.vel.dot(up), h = nav.pos.length() - R;
    out.top = Math.max(out.top, st.keelClearance); out.low = Math.min(out.low, st.keelClearance);
    if (last !== null) out.jerk = Math.max(out.jerk, Math.abs(w - last) / dt);
    last = w;
    out.trace.push({ t, h, w, clear: st.keelClearance, s: nav.vel.clone().addScaledVector(up, -w).length() });
  }
  out.end = out.trace.at(-1);
  return out;
}

// The same ground with a hand on the real controls: W held, the nose where the pilot put it.
function flown(height, { high = 100, nose = 0, speed = 100, seconds = 8, hz = 60, hold = ['KeyW'] }) {
  const body = Object.assign(barren(R), globe(height), { atmoHeight: 40000, atmoDensity: 1, hAmp: 1 });
  const rig = new Rig(body, UP, { high, heading: new THREE.Vector3(1, 1e-4, 0), hz }), { nav, ctl } = rig, tell = rig.tell.bind(rig);
  rig.tell = () => { tell(); ctl.world = null; };
  nav.quat.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0).applyQuaternion(nav.quat), nose * Math.PI / 180));
  nav.vel.set(0, 0, -speed).applyQuaternion(nav.quat);
  const follow = new TerrainFollow(), out = { top: -Infinity, low: Infinity, jerk: 0, slowest: Infinity, turn: 0 };
  rig.hold(...hold);
  let last = null, was = rig.pitch;
  for (let t = 0; t < seconds; t += rig.dt) {
    ctl.speedCeiling = follow.speedCeiling; rig.step();
    const st = follow.update(body, nav, rig.dt, { playerPitchRate: ctl.angularVelocity.x, thrustPose: 1, thrusting: true });
    const w = nav.vel.dot(rig.up), v = nav.vel.length();
    out.top = Math.max(out.top, st.keelClearance); out.low = Math.min(out.low, st.keelClearance); out.slowest = Math.min(out.slowest, v);
    if (last !== null) out.jerk = Math.max(out.jerk, Math.abs(w - last) / rig.dt);
    out.turn = Math.max(out.turn, Math.abs(rig.pitch - was) / rig.dt);
    last = w; was = rig.pitch;
    out.end = { clear: st.keelClearance, w, s: Math.sqrt(Math.max(0, v * v - w * w)), nose: rig.pitch * 180 / Math.PI };
  }
  return out;
}
const slope = (deg, from = 300) => x => Math.max(0, x - from) * Math.tan(deg * Math.PI / 180);

const flat = () => 0, held = TERRAIN_FOLLOW_CONFIG.keelClearanceBase, show = r => `top ${r.top.toFixed(1)} low ${r.low.toFixed(1)} end ${r.end.clear.toFixed(1)} m, climbing ${r.end.w.toFixed(2)} m/s, along ${r.end.s.toFixed(1)} m/s, hardest ${r.jerk.toFixed(0)} m/s²`;
const cases = {
  // put down too low, at rest: up to the height the cushion holds, and it stays there
  'too low, at rest': [coast(flat, { keel: -3 }), r => r.top < held + 3 && Math.abs(r.end.w) < 0.1 && r.end.clear > held - 0.1],
  'nose down, too low': [coast(flat, { keel: -1, pitch: -0.35 }), r => r.top < held + 6 && Math.abs(r.end.w) < 0.1],
  // at rest beside a slope: nothing is coming closer, so nothing to climb for
  'at rest by a slope': [coast(x => Math.max(0, x - 25) * 0.6, { keel: 6, seconds: 20 }), r => Math.abs(r.end.w) < 0.05 && r.top < 7],
  // over a ridge and out the other side: level again, with the speed it came with
  'over a ridge': [coast(x => 40 * Math.exp(-(((x - 500) / 120) ** 2)), { keel: 12, speed: 70, seconds: 14 }), r => r.low > 1.5 && Math.abs(r.end.w) < 0.5 && r.end.s > 66],
  'rolling ground': [coast(x => 14 * Math.sin(x / 90), { keel: 16, speed: 60, seconds: 30, from: 0 }), r => r.low > 1.2 && r.top < 45 && r.end.s > 52],
  // a steep dive onto the ground still ends on the cushion
  'dive': [coast(flat, { keel: 200, speed: 40, sink: 60 }), r => r.low > 0.8 && r.top < 201 && r.end.clear < 12],
  // flown at the ground she pulls out along it with the way she came down with, and is never held off it
  'nose 30 down, W': [flown(flat, { nose: -30 }), r => r.slowest > 60 && r.low > 1 && r.end.clear < 8 && r.end.s > 60 && r.end.nose > -10 && r.turn < 0.8],
  'nose 50 down, W': [flown(flat, { nose: -50 }), r => r.slowest > 60 && r.low > 1 && r.end.clear < 8 && r.end.s > 60],
  'nose 80 down, slowly': [flown(flat, { nose: -80, speed: 40, seconds: 9 }), r => r.slowest > 18 && r.low > 0.5 && r.end.clear < 8 && r.end.s > 55],
  'the same at 20 frames': [flown(flat, { nose: -50, hz: 20 }), r => r.slowest > 55 && r.low > 0.3 && r.end.clear < 9 && r.end.s > 60],
  'fast, 45 down': [flown(flat, { nose: -45, speed: 420, high: 1500, seconds: 14 }), r => r.low > 1 && r.end.clear < 8 && r.end.s > 60],
  // a mountainside is gone up along its face, not stopped at
  'up a slope of 35': [flown(slope(35), { high: 25, speed: 80 }), r => r.slowest > 60 && r.low > 1.5 && r.end.w > 35],
  'up a slope of 55': [flown(slope(55), { high: 25, speed: 80, seconds: 10 }), r => r.slowest > 55 && r.low > 1 && r.end.w > 45],
  // let go of, with the nose down, she does not go on by herself for ever
  'nose down, hands off': [flown(flat, { nose: -40, speed: 0, high: 30, hold: [], seconds: 6 }), r => Math.abs(r.end.s) < 0.5 && Math.abs(r.end.w) < 0.1],
  // the pilot's own climb is the pilot's
  'pilot climbs': [coast(flat, { keel: -3, input: { liftCommand: 1 } }), r => r.end.clear > 20],
};
let bad = 0;
for (const [name, [run, ok]] of Object.entries(cases)) { const pass = ok(run); if (!pass) bad++; console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}: ${show(run)}`); }
assert.equal(bad, 0, `${bad} of ${Object.keys(cases).length} flights went wrong`);
