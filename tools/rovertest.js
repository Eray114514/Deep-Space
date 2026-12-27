// ARGALI on made-up ground: it settles, drives, climbs, swims and never blows up.
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { Chassis, RADIUS } from '../src/rover/chassis.js';
import { GroundPatch } from '../src/rover/patch.js';
import { BEND, SNAP, STAND, TreeStrikes, UPROOT } from '../src/vegetation/tree-strikes.js';
import { carMeets } from '../src/vegetation/car-hull-shape.js';
import { Ride } from '../src/rover/ride.js';
import { portRoverDust, portRoverMarker, portRoverShade } from '../src/webgpu/world/materials/rover-fx-wgsl.js';

const flat = () => 0;
const make = (height, extra = {}) => new Chassis({ height, trunks: [], ...extra });
const run = (c, seconds, input = {}, watch = null) => {
  Object.assign(c.input, { throttle: 0, steer: 0, brake: 0, hand: false, boost: false }, input);
  for (let t = 0; t < seconds; t += 1 / 60) {
    c.update(1 / 60);
    assert.ok(Number.isFinite(c.position.x + c.position.y + c.position.z + c.quaternion.w), 'stays finite');
    // the sounds, the dust and the screens read these
    for (const w of c.wheels) assert.ok(Number.isFinite(w.slip + w.load + w.omega + w.q), 'wheels stay finite');
    watch?.(c, t);
  }
  return c;
};
const g = (c, v) => { c.gravity = v; return c; };
const log = (name, ...rest) => console.log('  ' + name.padEnd(26), ...rest);

for (const gravity of [1.57, 3.14, 9.81]) {
  const c = g(make(flat), gravity);
  c.settle(0, 0, 0);
  run(c, 3);
  assert.ok(Math.abs(c.position.y) < .02 && c.lean < .01, `rests level at g ${gravity}: ${c.position.y}`);
  let t25 = 0;
  run(c, 9, { throttle: 1 }, (k, t) => { if (!t25 && k.speed > 20) t25 = t; });
  assert.ok(c.speed > 21 && c.speed < 26, `cruises: ${c.speed}`);
  assert.ok(Math.abs(c.position.x) < .3, 'runs straight');
  const from = c.position.z;
  run(c, 6, { brake: 1 });
  assert.ok(Math.abs(c.speed) < .1, 'stops');
  log(`flat, g ${gravity}`, '20 m/s in', t25.toFixed(1), 's; stops in', Math.abs(c.position.z - from).toFixed(0), 'm; stands at', c.position.y.toFixed(3));
}
{ // a turn at walking pace is a circle some thirteen metres across, to the right
  const c = g(make(flat), 3.14);
  c.settle(0, 0, 0);
  let x = 0;
  run(c, 14, { throttle: .3, steer: 1 }, (k) => { x = Math.max(x, k.position.x); k.input.throttle = k.speed < 3 ? .3 : 0; });
  assert.ok(x > 9 && x < 19 && c.lean < .1, `turning circle ${x}`);
  log('turning circle', x.toFixed(1), 'm');
}
{ // a wheel can touch with nothing on it: set down askew on a bank it must still have a number for its slip
  for (let i = 0; i < 24; i++) {
    const c = g(make((x, z) => .34 * x + .22 * z + .16 * Math.sin(x * 1.7 + i) + .12 * Math.sin(z * 2.3 - i)), 9.81);
    c.settle(0, 0, i * .26);
    c.position.y += .02 * (i % 5);
    run(c, 1.5);
  }
}
{ // full lock at full speed: it slides wide, it does not roll
  const c = g(make(flat), 3.14);
  c.settle(0, 0, 0);
  run(c, 8, { throttle: 1, boost: true });
  let lean = 0;
  run(c, 5, { throttle: 1, steer: 1, boost: true }, (k) => { lean = Math.max(lean, k.lean); });
  assert.ok(lean < .3, `leans ${lean}`);
  log('full lock at speed', 'leans', (lean * 57.3).toFixed(1), 'deg at', c.speed.toFixed(1), 'm/s');
}
for (const deg of [25, 38, 45]) {
  const k = Math.tan(deg / 57.2958);
  const c = g(make((x, z) => (z < -6 ? (-z - 6) * k : 0)), 3.14);
  c.settle(0, 0, 0);
  run(c, 9, { throttle: 1 });
  assert.ok(c.position.y > 9, `climbs ${deg} degrees: ${c.position.y}`);
  log(`slope of ${deg} degrees`, 'up', c.position.y.toFixed(1), 'm in 9 s');
}
{ // a field of half-metre boulders
  const rocks = Array.from({ length: 260 }, (_, i) => { const r = (k) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5; return s - Math.floor(s); }; return [r(1) * 9 - 4.5, -5 - r(2) * 60, .25 + r(3) * .55, .15 + r(4) * .42]; });
  const c = g(make((x, z) => rocks.reduce((h, [a, b, r, t]) => { const d = 1 - ((x - a) ** 2 + (z - b) ** 2) / (r * r); return d > 0 ? Math.max(h, t * Math.sqrt(d)) : h; }, 0)), 3.14);
  c.settle(0, 0, 0);
  let lean = 0, jolt = 0, before = 0;
  run(c, 14, { throttle: .5 }, (k) => { lean = Math.max(lean, k.lean); jolt = Math.max(jolt, Math.abs(k.velocity.y - before) * 60); before = k.velocity.y; });
  assert.ok(c.position.z < -50 && lean < .6, `crosses boulders: ${c.position.z}, lean ${lean}`);
  log('boulders to 57 cm', 'crossed', (-c.position.z).toFixed(0), 'm, leaned', (lean * 57.3).toFixed(0), 'deg, worst jolt', (jolt / 9.81).toFixed(1), 'g');
}
// left on a slope it stays where it was left, on whatever it still has a hold of (src/rover/rover.js sets it down up to 33 degrees)
for (const [deg, grip] of [[20, .62], [28, .62], [31, .72], [33, .86], [33, 1]]) for (const across of [false, true]) {
  const k = Math.tan(deg * Math.PI / 180), c = g(make(across ? (x) => x * k : (x, z) => -z * k, { grip: () => grip }), 9.81);
  c.settle(0, 0, 0); run(c, 1.5, { hand: true });
  const at = c.position.clone(); run(c, 20, { hand: true });
  const crept = c.position.distanceTo(at);
  if (!across) log(`parked on ${deg} degrees`, `grip ${grip}, crept ${(100 * crept).toFixed(1)} cm in 20 s`);
  assert.ok(crept < .05, `stays put on ${deg} degrees at grip ${grip}: ${crept}`);
}
{ // a wall two metres high stops it
  const c = g(make((x, z) => (z < -12 ? 2 : 0)), 3.14);
  c.settle(0, 0, 0);
  run(c, 6, { throttle: 1 });
  assert.ok(c.position.z > -11.5 && c.position.y < .8, `stops at a wall: ${c.position.z} ${c.position.y}`);
  log('wall', 'stopped at', (-c.position.z).toFixed(2), 'm');
}
{ // a trunk stops it too, and it can back away
  const c = g(make(flat, { trunks: [{ x: .4, z: -10, r: .3 }] }), 3.14);
  c.settle(0, 0, 0);
  run(c, 5, { throttle: 1 });
  assert.ok(c.position.z > -8, `stops at a trunk: ${c.position.z}`);
  run(c, 3, { throttle: -1 });
  assert.ok(c.position.z > -2, 'backs off');
}
{ // off a three metre ledge at speed, and lands on its wheels
  const c = g(make((x, z) => (z < -40 ? 0 : 3)), 3.14);
  c.settle(0, 0, 0);
  let air = 0;
  run(c, 9, { throttle: 1 }, (k) => { if (!k.grounded) air += 1 / 60; });
  assert.ok(c.lean < .2 && Math.abs(c.position.y) < .15, `lands: ${c.lean} ${c.position.y}`);
  log('ledge of 3 m', 'in the air', air.toFixed(1), 's, hit', c.takeHit().toFixed(1));
}
{ // deep water: it floats level and paddles
  const c = g(make((x, z) => (z < -8 ? Math.max(-4, (z + 8) * .3) : 0), { water: () => -.4 }), 3.14);
  c.settle(0, 0, 0);
  run(c, 26, { throttle: 1 });
  assert.ok(c.afloat && c.lean < .15 && c.position.z < -30, `swims: ${c.position.z} ${c.lean}`);
  log('deep water', 'out', (-c.position.z).toFixed(0), 'm, sits', (-.4 - c.position.y).toFixed(2), 'm deep, at', c.speed.toFixed(1), 'm/s');
}
{ // parked on a slope it stays where it is
  const c = g(make((x, z) => -z * .5), 3.14);
  c.settle(0, 0, .6);
  run(c, 3, { hand: true });
  const at = c.position.clone();
  run(c, 20, { hand: true });
  assert.ok(c.asleep && at.distanceTo(c.position) < .02, 'parks on a slope');
}
{ // upside down it says so
  const c = g(make(flat), 3.14);
  c.place(new Vector3(0, 3, 0), new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI));
  run(c, 4);
  assert.ok(c.lean > 2 && c.position.y < 3.2, 'lies on its roof');
}
{
  const c = g(make(flat), 3.14); c.settle(0, 0, 0);
  const t = performance.now(); run(c, 10, { throttle: 1, steer: .2 });
  log('cost', ((performance.now() - t) / 600 * 1000).toFixed(0), 'us a frame');
}
for (const fps of [60, 12]) { // on to land that is still drawn roughly, over a metre too high, and split under the car
  const R = 6000, seen = { rough: true, at: -14 };
  const planet = { R, fullMaxFreq: 1, height: () => 0, surfaceRadius: () => R };
  const patch = new GroundPatch();
  // rough beyond a line fourteen metres off
  planet.lod = { renderedRadiusAt(dir, sample) {
    const z = dir.dot(new Vector3(0, 0, 1).applyQuaternion(patch.turn)) * R, rough = seen.rough && z < seen.at;
    sample.cellSize = rough ? 30 : 1.9;
    return R + (rough ? 1.4 : 0);
  } };
  patch.lay(planet, new Vector3(0, R, 0), new Vector3(0, 0, -1));
  const c = g(new Chassis(patch), 9.81);
  c.settle(0, 0, 0);
  let under = 0, jolt = 0;
  const bend = () => Math.sqrt(R * R - c.position.z ** 2) - R;
  const drive = (seconds) => { for (let t = 0; t < seconds; t += 1 / fps) {
    patch.follow(c.position.x, c.position.z, false, 1 / fps);
    c.input.throttle = 1; c.input.steer = 0; c.input.brake = 0; c.input.hand = false; const v = c.speed; c.update(1 / fps);
    const drawn = bend() + (seen.rough && c.position.z < seen.at ? 1.4 : 0);
    if (drawn - c.position.y > .5) under += 1 / fps;
    jolt = Math.max(jolt, v - c.speed);
  } };
  drive(5);
  assert.ok(c.position.z < -30 && Math.abs(c.position.y - bend() - 1.4) < .35, `rides on what is drawn: ${c.position.y} at ${c.position.z}`);
  assert.ok(under < .7, `soon out of the ground: ${under} s`);
  assert.ok(jolt < 3, `and is not stopped by it: ${jolt}`);
  seen.rough = false;
  drive(3);
  assert.ok(Math.abs(c.position.y - bend()) < .3 && c.lean < .3, `and comes down again: ${c.position.y}`);
  log(`rough land at ${fps} fps`, 'in it for', under.toFixed(2), 's, lost', jolt.toFixed(1), 'm/s');
}
// into the trees: [height, radius of the stem, speed, what becomes of it]
for (const [height, trunkRadius, fast, kinds, keeps] of [
  [3, .03, 6, [BEND], .9], [6, .07, 3, [BEND], .7], [11, .12, 3, [UPROOT], 0], [11, .12, 9, [SNAP], .75], [16, .2, 15, [SNAP], .5], [22, .4, 20, [STAND], 0],
]) for (const fps of [60, 20]) {
  const R = 6e6, planet = { R, gravity: 9.81, fullMaxFreq: 1, height: () => 0, surfaceRadius: () => R }, up = new Vector3(0, 1, 0);
  const trees = Array.from({ length: 5 }, (_, k) => ({ id: `${(k + 1).toString(16)}/0/0`, species: 0, root: new Vector3(.9 * Math.sin(2.1 * k), R, -14 - 26 * k), up, width: 1, height: 1, yaw: k, variation: (k * .755 + .1) % 1 }));
  const flora = { planet, density: 1, speciesForField: () => [{ name: 'none', height, trunkRadius, width: height * .4 }],
    field: { cells: [1], revision: 1, boxVersion: 0, job: null, nearby: (at, reach) => trees.filter((t) => t.root.distanceTo(at) < reach) } };
  const strikes = new TreeStrikes(false); strikes.setWorld('', planet); strikes.attach(flora);
  const patch = new GroundPatch({ trees: flora, struck: strikes });
  patch.lay(planet, new Vector3(0, R, 0), new Vector3(0, 0, -1));
  const c = g(new Chassis(patch), 9.81); c.settle(0, 0, 0);
  const stand = new Vector3(), quat = new Quaternion(), dt = 1 / fps, inv = new Quaternion(), way = new Vector3(), p = new Vector3(), d = new Vector3();
  const lay = new Map();
  let deep = 0, least = 99, first = null, before = 0, high = 0, into = 0;
  for (let t = 0; t < 9; t += dt) {
    patch.gather(c.position.x, c.position.y, c.position.z, null, dt);
    Object.assign(c.input, { throttle: c.speed < fast ? 1 : 0, steer: 0, brake: 0, hand: false, boost: fast > 12 });
    const was = c.speed; c.update(dt);
    if (first === null && was - c.speed > .4) { first = was; before = c.speed; }
    high = Math.max(high, c.position.y);
    for (const q of patch.trunks) if (q.given && !q.told) { q.told = true; strikes.fell(q.plant, way.copy(q.way).applyQuaternion(patch.turn), q.speed); } else if (q.struck > 1.4) { strikes.shake(q.plant, way.copy(q.way).applyQuaternion(patch.turn), q.struck); q.struck = 0; }
    patch.toLocal(p.copy(c.position).addScaledVector(c.velocity, c.spare), stand); quat.copy(patch.turn).multiply(c.quaternion);
    strikes.drive(stand, quat); strikes.sweep(null, null, dt);
    // nothing that stands or lies is seen in the cab
    inv.copy(quat).invert();
    for (const s of strikes.rows) for (const rod of s ? [s.a, s.b] : []) {
      if (!rod) continue;
      if (rod === (s.b || s.a) && rod.landed && !lay.has(s.row)) lay.set(s.row, [s.kind, rod.s[2]]);
      p.set(...rod.p0).add(s.tree.root).sub(stand).applyQuaternion(inv); d.set(...rod.s).multiplyScalar(rod.length).applyQuaternion(inv);
      const met = carMeets(p.x, p.y, p.z, d.x, d.y, d.z, -.25);
      if (met) { deep += dt; into = Math.max(into, Math.hypot(met.x1 - met.x0, met.y1 - met.y0, met.z1 - met.z0)); }
    }
  }
  const seen = trees.filter((q) => q.root.z > c.position.z + 2).map((q) => strikes.poseOf(q.id)?.kind ?? STAND);
  log(`stem of ${(200 * trunkRadius).toFixed(0)} cm at ${fast} m/s`, `${fps} fps:`, `${seen.length} passed`, seen.join(''), `went ${(-c.position.z).toFixed(0)} m, ${first === null ? 'not felt' : `${first.toFixed(1)} -> ${before.toFixed(1)} m/s`}, wood in the cab ${deep.toFixed(2)} s, ${into.toFixed(1)} m, rose ${high.toFixed(2)}`);
  if (kinds[0] === STAND) assert.ok(-c.position.z < 11.8, `a grown tree holds: ${c.position.z}`);
  else { assert.ok(seen.length >= 1 && seen.every((k) => kinds.includes(k)), `what is driven through goes down: ${seen}`); }
  assert.ok(deep < (trunkRadius < .1 ? 1.2 : .1), `the stems keep out of the car: ${deep} s`);
  // (she drives towards -z) struck off, the foot is knocked on and the crown comes down behind it; leaned on, it goes over before her
  for (const [kind, z] of lay.values()) if (kind === SNAP) assert.ok(z > .5, `turned over backwards: ${z}`); else if (kind === UPROOT) assert.ok(z < -.5, `leaned over forwards: ${z}`);
}

// The wheel of the mouse: nearer and further from behind, between two ends, and held at the usual distance on the way.
{
  const ride = new Ride({}), turn = (n, by) => { for (let i = 0; i < n; i++) ride.stretch(by); return ride.zoomTo; };
  const far = turn(30, 120), near = turn(60, -120);
  assert.ok(far > 2 && near < .7 && near > .5, `${near} to ${far}`);
  ride.zoomTo = 1.1; ride.stretch(-240); assert.equal(ride.zoomTo, 1, 'stops at the usual on the way in');
  ride.stretch(-120); assert.ok(ride.zoomTo < 1, 'and goes on from there');
  ride.stretch(1e6); assert.ok(ride.zoomTo <= 1.1, 'one mad turn is not the whole way');
}

// What is laid over the ground leaves on record what the ground is: or the air lights the whole sheet as if nothing were there.
for (const port of [portRoverShade, portRoverMarker, portRoverDust]) {
  const material = { uniforms: {}, userData: {} }; port(material);
  assert.ok(material.userData.wgslWorld.state.decal, `${port.name} is a decal`);
}
console.log('rover: ok, wheel', RADIUS);
