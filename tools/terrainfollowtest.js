// The cushion under low flight (src/flight-terrain-follow.js) on a bare globe:
// it lifts the ship over what is in its way, and then hands back what it lent.
import assert from 'node:assert/strict';
import * as THREE from 'three';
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
  // the pilot's own climb is the pilot's
  'pilot climbs': [coast(flat, { keel: -3, input: { liftCommand: 1 } }), r => r.end.clear > 20],
};
let bad = 0;
for (const [name, [run, ok]] of Object.entries(cases)) { const pass = ok(run); if (!pass) bad++; console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}: ${show(run)}`); }
assert.equal(bad, 0, `${bad} of ${Object.keys(cases).length} flights went wrong`);
