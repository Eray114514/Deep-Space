// The way a landing takes over the ground, from pressing the key to standing still: straight to a
// place it can stop at, slowing all the time, never past it and back.
//   node tools/landingroutetest.js [--json file]   (the routes, for drawing them)
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { createLandingSequence, findLandingSite } from '../src/ship-landing.js';

const V = THREE.Vector3, Q = THREE.Quaternion, R = 2500000, DT = 1 / 30, DEG = Math.PI / 180;
const same = (v, o = new V()) => o.copy(v);
const world = (height) => {
  const at = (d) => height(d.x * R / d.length(), d.z * R / d.length());
  return {
    posUniv: new V(), frameOrientation: new Q(), R, gravity: 9.8, atmoDensity: 1, hasLiquid: false, fullMaxFreq: 1e4,
    surfaceRadius: (d) => R + at(d), height: at, sunDirLocal: new V(0.3, 0.8, 0.4).normalize(),
    worldPositionToLocal: same, localPositionToWorld: same, localOffsetToWorld: same, worldOffsetToLocal: same,
  };
};
const horizonQuat = (up, fwd, out = new Q()) => {
  const z = fwd.clone().addScaledVector(up, -fwd.dot(up)).normalize().negate(), x = new V().crossVectors(up, z).normalize();
  return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, up.clone().normalize(), z));
};
// An open wood: a stem every fourteen metres or so.
const wood = (centre, radius) => {
  const trees = [], cx = centre.x, cz = centre.z;
  for (let i = Math.floor((cx - radius) / 14); i <= (cx + radius) / 14; i++) for (let j = Math.floor((cz - radius) / 14); j <= (cz + radius) / 14; j++) {
    const n = Math.abs(Math.sin(i * 12.9898 + j * 78.233 + 1) * 43758.5453) % 1, x = 14 * i + 9 * n, z = 14 * j - 9 * n;
    if (n < 0.62 && Math.hypot(x - cx, z - cz) < radius) trees.push({ root: new V(x, Math.sqrt(R * R - x * x - z * z), z), axis: new V(0, 1, 0), height: 14 + 15 * n, crown: 3, radius: 0.3, lot: n });
  }
  return trees;
};
export const LANDS = { flat: [() => 0], slope: [(x, z) => -0.12 * z + 0.05 * x], wood: [() => 0, wood] };

/** Presses the key with the ship at `alt` metres and says where the hull is thirty times a second. */
export function fly({ land = 'flat', height = LANDS[land][0], trees = LANDS[land]?.[1], alt = 150, speed = 0, course = 0, sink = 0, pitch = 0, roll = 0, view = 'chase' }) {
  const planet = world(height), start = new V(0, R + height(0, 0) + alt, 0), q = new Q().setFromEuler(new THREE.Euler(pitch * DEG, 0, roll * DEG, 'YXZ'));
  const vel = new V(-Math.sin(course * DEG) * speed, -sink, -Math.cos(course * DEG) * speed);
  const landing = findLandingSite(planet, start, q, { horizonQuat, velocity: vel, trees });
  if (!landing.landable) return { landing };
  let pose = null;
  const ship = { def: { dims: { eyeY: 1.5, eyeZ: -7.7 } }, group: { position: new V(), quaternion: q }, gearOffsets: [0, 0, 0], parkedPosUniv: new V(), parkedQuat: new Q(), setLandingPose(p, turn) { pose = [p.clone(), turn.clone()]; }, finishLanding() {} };
  const seq = createLandingSequence({ planet, ship, nav: { pos: start.clone(), quat: q, vel }, camera: { position: new V(), quaternion: new Q() }, landing, trees, shipView: { isCockpit: () => view === 'cockpit', resetLookSway() {} } });
  const way = [], nose = new V();
  for (let t = 0; t <= seq.duration; t += DT) {
    seq.step(t / seq.duration);
    const [p, turn] = pose; nose.set(0, 0, -1).applyQuaternion(turn);
    way.push({ t, x: p.x, z: p.z, y: p.length() - R, yaw: Math.atan2(-nose.x, -nose.z) / DEG });
  }
  return { landing, way, pad: { x: landing.padLocal.x, z: landing.padLocal.z }, touch: seq.touchdownTime, speed, start: { x: 0, z: 0 } };
}

/** What the route does over the ground: metres to the pad, flown, back, off the line, and the hardest pull. */
export function measure({ way, pad, touch }) {
  const direct = Math.hypot(pad.x, pad.z), ex = direct > 1 ? pad.x / direct : 0, ez = direct > 1 ? pad.z / direct : 0;
  let flown = 0, on = 0, back = 0, most = 0, pull = 0, fastest = 0, jolt = 0, out = 0, was = null;
  const v = way.slice(1).map((p, i) => [(p.x - way[i].x) / DT, (p.z - way[i].z) / DT]);
  for (let i = 1; i < way.length; i++) {
    const p = way[i]; flown += Math.hypot(p.x - way[i - 1].x, p.z - way[i - 1].z);
    on = p.x * ex + p.z * ez; most = Math.max(most, on); back = Math.max(back, most - on); out = Math.max(out, Math.hypot(p.x - pad.x, p.z - pad.z));
    fastest = Math.max(fastest, Math.hypot(...v[i - 1]));
    if (i > 2) { const a = [(v[i - 1][0] - v[i - 3][0]) / (2 * DT), (v[i - 1][1] - v[i - 3][1]) / (2 * DT)]; pull = Math.max(pull, Math.hypot(...a) / 9.81); if (was) jolt = Math.max(jolt, Math.hypot(a[0] - was[0], a[1] - was[1]) / DT / 9.81); was = a; }
  }
  return { direct, flown, back, past: most - direct, out, pull, jolt, fastest, last: Math.hypot(...v.at(-1)), touch, end: Math.hypot(way.at(-1).x - pad.x, way.at(-1).z - pad.z) };
}

const routes = {}, json = process.argv.indexOf('--json');
const check = (name, how, more) => {
  const got = fly(how); assert.ok(got.landing.landable, `${name}: there is a place`);
  const m = measure(got), v = Math.hypot(how.speed ?? 0); routes[name] = { how: { ...how, height: undefined, trees: undefined }, ...got, landing: undefined, m };
  if (json >= 0) return got;
  // (a hull on its jets is never quite still: it strays by a hand's breadth)
  assert.ok(m.back < 0.6, `${name}: it goes back ${m.back.toFixed(1)} m`);
  assert.ok(m.past < 0.6, `${name}: it runs ${m.past.toFixed(1)} m past its place`);
  assert.ok(m.flown < m.direct * 1.03 + 3.5, `${name}: ${m.flown.toFixed(0)} m flown for ${m.direct.toFixed(0)}`);
  assert.ok(m.fastest < Math.max(v * 1.03, 5), `${name}: it never goes faster than it came (${m.fastest.toFixed(0)} of ${v} m/s)`);
  assert.ok(m.out < m.direct + 0.6, `${name}: ${m.out.toFixed(0)} m from its place, which was ${m.direct.toFixed(0)} away`);
  assert.ok(m.pull < 1.35 + 1.4 * v / 115, `${name}: slowed with ${m.pull.toFixed(2)} g`);
  assert.ok(m.last < 0.05 && m.end < 0.05, `${name}: it stands on its place (${m.last.toFixed(2)} m/s, ${m.end.toFixed(2)} m off)`);
  assert.ok(m.touch < 9 + Math.max(alt(how) / 70, v / 32), `${name}: down in ${m.touch.toFixed(1)} s`);
  more?.(got, m); return got;
};
const alt = (how) => how.alt ?? 150;

for (const land of ['flat', 'slope', 'wood']) for (const height of [60, 150, 400]) for (const speed of [0, 40, 150, 300]) for (const view of ['chase', 'cockpit']) {
  check(`${land} ${height} m ${speed} m/s ${view}`, { land, alt: height, speed, view }, (_, m) => {
    if (!speed) assert.ok(m.direct < 9, `${land} ${height} m: hanging still it goes straight down (${m.direct.toFixed(1)} m)`);
    if (speed === 40) assert.ok(m.direct < 118, `${land} ${height} m: from ${speed} m/s it stops in ${m.direct.toFixed(0)} m`);
  });
}
// Hanging there nose down to look at the place, or banked in a turn, is no order to fly that way.
for (const view of ['chase', 'cockpit']) for (const pitch of [-70, -45, -20, 25]) for (const roll of [0, 40]) for (const speed of [0, 12, 40]) {
  check(`nose ${pitch} bank ${roll} ${speed} m/s ${view}`, { pitch, roll, speed, view, sink: speed / 2 });
}
// Sideways and backwards it stops the way it goes, and keeps its heading.
for (const course of [90, 180, -135]) for (const speed of [3, 8, 20]) check(`drifting ${course} at ${speed} m/s`, { course, speed }, ({ way }) => {
  assert.ok(Math.max(...way.map((p) => Math.abs(p.yaw))) < 4, 'the nose stays where it was');
});
// Rough ground right below, good ground a few metres off: a few metres, and no farther.
{
  const rough = (x, z) => 3 * Math.exp(-(x * x + z * z) / 40), { m } = (check('a boulder below', { height: rough }), routes['a boulder below']);
  if (json < 0) assert.ok(m.direct > 3 && m.direct < 29, `beside the boulder (${m.direct.toFixed(0)} m)`);
}
// Nothing ahead: it stops, turns round and goes back to the last good place, once and at an easy pace.
{
  const flat = 40, cliffs = (x, z) => (z > -flat ? 0 : 0.8 * (-flat - z)), got = fly({ height: cliffs, alt: 200, speed: 60 });
  routes['a wall ahead'] = { how: { alt: 200, speed: 60 }, ...got, landing: undefined };
  if (json < 0) {
    assert.ok(got.landing.landable && got.landing.behind, 'the place it has flown over will do');
    const z = got.way.map((p) => p.z), far = z.indexOf(Math.min(...z)), v = got.way.slice(1).map((p, i) => Math.hypot(p.x - got.way[i].x, p.z - got.way[i].z) / DT);
    for (let i = 1; i < z.length; i++) assert.ok(i <= far ? z[i] <= z[i - 1] + 0.02 : z[i] >= z[i - 1] - 0.02, 'out, a stand, and back: one turn');
    assert.ok(Math.min(...v.slice(Math.max(0, far - 20), far + 20)) < 1, 'it comes to a stand before it turns back');
    assert.ok(Math.max(...v.slice(far)) < 16, `back at an easy pace (${Math.max(...v.slice(far)).toFixed(0)} m/s)`);
  }
}
if (json >= 0) writeFileSync(process.argv[json + 1], JSON.stringify(routes));
else console.log(`PASS landing routes: ${Object.keys(routes).length} ways down, none runs past its place and back`);
