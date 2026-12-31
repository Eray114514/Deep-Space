// ARGALI on made-up ground: it settles, drives, climbs, swims and never blows up.
import assert from 'node:assert/strict';
import { Matrix3, Quaternion, Vector3 } from 'three';
import { Chassis, RADIUS } from '../src/rover/chassis.js';
import { Ruts } from '../src/rover/ruts.js';
import { GroundTracks, trackUniforms } from '../src/ground-tracks.js';
import { WheelDust } from '../src/rover/dust.js';
import { registerWebGPUPort } from '../src/webgpu/registry.js';
import { WHEEL } from '../src/webgpu/world/materials/track-wgsl.js';
import { GroundPatch } from '../src/rover/patch.js';
import { BEND, SNAP, STAND, TreeStrikes, UPROOT } from '../src/vegetation/tree-strikes.js';
import { carMeets } from '../src/vegetation/car-hull-shape.js';
import { Ride } from '../src/rover/ride.js';
import { pad } from '../src/pad-state.js';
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
// Over a rise on worlds that pull less: she may fly, but not for ever, comes down on her wheels and stays there.
// [gravity, height and length of the rise, speed, longest hop in seconds, highest in metres]
for (const [gravity, tall, long, fast, hop, up] of [
  [1.6, .3, 3, 20, .05, .5], [1.6, .6, 6, 12, .6, 1], [1.6, 1, 10, 20, 2.2, 3.4], [1.6, 2, 24, 20, 2.3, 4.5],
  [3.7, .3, 3, 20, .05, .5], [3.7, 1, 10, 12, .8, 1.4], [3.7, 1, 10, 20, 1.6, 2.7], [3.7, 2, 24, 20, 1.8, 3.8],
  [9.81, 1, 10, 20, .8, 2.1], [14, 1, 10, 20, .6, 1.6],
]) {
  const rise = (z) => { const u = (-z - 60) / long; return u > 0 && u < 1 ? tall * .5 * (1 - Math.cos(2 * Math.PI * u)) : 0; };
  const c = g(make((x, z) => rise(z)), gravity);
  c.settle(0, 0, 0); c.velocity.set(0, 0, -fast);
  let now = 0, longest = 0, high = 0, lands = 0, lean = 0;
  run(c, 12, { boost: true }, (k) => {
    k.input.throttle = k.speed < fast ? .8 : 0;
    if (k.grounded) { if (now > .1) lands++; now = 0; } else longest = Math.max(longest, now += 1 / 60);
    high = Math.max(high, k.position.y - Math.max(rise(k.position.z), rise(k.position.z - 2.2), rise(k.position.z + 2.2)));
    lean = Math.max(lean, k.lean);
  });
  log(`rise of ${tall} m, g ${gravity}`, `at ${fast} m/s: ${longest.toFixed(2)} s in the air, ${high.toFixed(1)} m up, came down ${lands} times, leaned ${(lean * 57.3).toFixed(0)} deg`);
  assert.ok(longest < hop && high < up, `flies ${longest} s, ${high} m`);
  assert.ok(lands < 2 && lean < .75 && c.grounded === 6, `lands once and level: ${lands}, ${lean}`);
}
{ // in the air the pedals tip her nose and the wheel turns her
  const fly = (input) => { const c = g(make((x, z) => (z < 0 ? -40 : 0)), 1.6); c.place(new Vector3(0, 0, -20), new Quaternion()); run(c, 1.6, input); const nose = new Vector3(0, 0, -1).applyQuaternion(c.quaternion); assert.ok(!c.grounded); return nose; };
  const none = fly({}), back = fly({ throttle: -1 }), right = fly({ steer: 1 });
  assert.ok(back.y > none.y + .12 && right.x > .4, `answers in the air: ${back.y - none.y} ${right.x}`);
}
{ // the triggers drive it, whatever the stick that steers is leaning to; without a pad the keys do
  const input = {}, ride = { stage: 'drive', crawl: false }, was = { active: pad.active, context: pad.context, pedal: pad.pedal };
  const command = (keys = {}) => { Ride.prototype.command.call(ride, keys, input); return input.throttle; };
  assert.equal(command({ KeyW: true }), 1); Object.assign(pad, { active: true, context: 'rover', pedal: .6 }); assert.equal(command(), .6, 'as far as it is pulled');
  pad.pedal = -1; assert.equal(command({ KeyW: true }), -1, 'and back'); pad.pedal = 0; assert.equal(command(), 0); Object.assign(pad, was);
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
for (const [fps, gravity] of [[60, 9.81], [12, 9.81], [60, 1.6]]) { // on to land that is still drawn roughly, over a metre too high, and split under the car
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
  const c = g(new Chassis(patch), gravity);
  c.settle(0, 0, 0);
  let under = 0, jolt = 0, flew = 0;
  const bend = () => Math.sqrt(R * R - c.position.z ** 2) - R;
  const drive = (seconds) => { for (let t = 0; t < seconds; t += 1 / fps) {
    patch.follow(c.position.x, c.position.z, false, 1 / fps);
    c.position.y += patch.heaved;
    c.input.throttle = 1; c.input.steer = 0; c.input.brake = 0; c.input.hand = false; const v = c.speed; c.update(1 / fps);
    const drawn = bend() + (seen.rough && c.position.z < seen.at ? 1.4 : 0);
    if (drawn - c.position.y > .5) under += 1 / fps;
    if (!c.grounded) flew += 1 / fps;
    jolt = Math.max(jolt, v - c.speed);
  } };
  drive(5);
  assert.ok(c.position.z < -30 && Math.abs(c.position.y - bend() - 1.4) < .35, `rides on what is drawn: ${c.position.y} at ${c.position.z}`);
  assert.ok(under < .7, `soon out of the ground: ${under} s`);
  assert.ok(jolt < 3, `and is not stopped by it: ${jolt}`);
  seen.rough = false;
  drive(3);
  assert.ok(Math.abs(c.position.y - bend()) < .3 && c.lean < .3, `and comes down again: ${c.position.y}`);
  assert.ok(flew < .1, `the picture does not throw her: ${flew} s`);
  log(`rough land at ${fps} fps`, `g ${gravity}`, 'in it for', under.toFixed(2), 's, lost', jolt.toFixed(1), 'm/s');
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
{ // snow flies from under the wheels on snow and red dust from those on red sand; what is thrown keeps its colour
  registerWebGPUPort('rover-dust', portRoverDust);
  const R = 2.5e6, light = { sun: new Vector3(.8, .3, .5).normalize(), key: { r: 2, g: 1, b: .4 }, sky: { r: .3, g: .3, b: .4 } };
  const planet = { R, fullMaxFreq: 1, height: (d) => d.x > 3000 / R ? 3000 : 0, hasLiquid: false, seaLevel: 0, atmoDensity: 1, pal: {}, landT: () => 0, landMoisture: () => -.8, colorAt: (d, h, k, f, out) => out.setRGB(.45, .22, .08), snowWeightAt: (d) => d.x * R > 0 ? 1 : 0 };
  const patch = { planet, turn: new Quaternion(), water: () => -Infinity, toLocal: (p, out) => out.copy(p).setY(p.y + R) };
  const c = make(flat), dust = new WheelDust({ add() {} }); c.settle(0, 0, 0);
  run(c, 4, { throttle: 1 }, () => dust.update(1 / 60, c, patch, light, 9.81));
  let white = 0, red = 0;
  for (let n = 0; n < dust.count; n++) if (dust.life[n] > dust.age[n] && Math.abs(dust.at[4 * n]) > .8) {
    const [r, , b] = dust.tint.subarray(4 * n);
    if (dust.at[4 * n] > 0) { white++; assert.ok(b > r, 'white on the snowy side'); } else { red++; assert.ok(r > 2 * b, 'red on the other'); }
  }
  assert.ok(white > 8 && red > 8, `both sides throw: ${white}, ${red}`);
  assert.ok(dust.open < .6, `behind a hill the low sun does not reach it: ${dust.open.toFixed(2)}`);
  planet.snowWeightAt = () => 0; run(c, .5, { throttle: 1 }, () => dust.update(1 / 60, c, patch, light, 9.81));
  assert.ok([...dust.tint.filter((_, i) => i % 4 === 2)].some((b) => b > .9), 'what hangs in the air stays white over sand');
  const t0 = performance.now(); for (let i = 0; i < 600; i++) dust.update(1 / 60, c, patch, light, 9.81);
  log('dust', white, 'white,', red, 'red;', ((performance.now() - t0) / 600 * 1000).toFixed(0), 'us a frame');
}
// The same exterior the walking collision uses, mounted in ship coordinates.
{
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  const { readFileSync } = await import('node:fs');
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js');
  const { Matrix4, Scene } = await import('three');
  const { MotorPool } = await import('../src/rover/rover.js');
  const { shipOverCar } = await import('../src/rover/ship-contact.js');
  const { findLandingSite, findRecallSite, GEAR_GROUND_Y } = await import('../src/ship-landing.js');
  await MeshoptDecoder.ready;
  const bytes = readFileSync('assets/halcyon/halcyon.glb');
  const { scene: group } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  const node = (name) => group.getObjectByName(name);
  const model = { ext: { group, hull: node('exterior'), wings: [node('wing-port'), node('wing-stbd')] }, gearT: 1 };
  const R = 6e6, planet = { R, gravity: 9.81, fullMaxFreq: 1, height: flat, surfaceRadius: () => R,
    localPositionToWorld: (p, out) => out.copy(p), frameOrientation: new Quaternion() };
  const tip = { z: 19.3, y: -2.2 };
  const ship = { planet, local: new Vector3(0, R - GEAR_GROUND_Y, 0), turn: new Quaternion(), model, view: { rampTipLocal: () => tip } };
  const car = (x, z, yaw, speed = 0, slope = 0) => {
    const patch = new GroundPatch();
    patch.lay(planet, ship.local);
    patch.height = (_, along) => (along - 21) * slope;
    patch.gather(x, 0, z, ship);
    const c = g(new Chassis(patch), planet.gravity);
    c.settle(x, z, yaw);
    c.velocity.set(0, 0, -speed).applyQuaternion(c.quaternion);
    return c;
  };
  const inside = (c) => c.ground.shipContact.intersects(c.position, c.quaternion, c.wheels);
  const side = -Math.PI / 2;
  for (const [name, x, z, yaw, speed, power, edge] of [
    ['port', -22, -5.5, side, 0, 1, 10], ['wing', -25, 4.7, side, 0, 1, 16],
    ['nose', 0, -34, Math.PI, 0, 1, 23], ['ramp', 0, 32, 0, 0, 1, 22],
    ['tail first', -22, -6, -side, 0, -1, 10], ['fast', -26, -6, side, 34, 1, 9.5],
    ['glancing', -27, -9, -1.92, 16, 1, 10], ['coasting downhill', 0, 38, 0, 2, 0, 21],
  ]) {
    const c = car(x, z, yaw, speed, power ? 0 : .16);
    const dt = speed > 30 ? .1 : 1 / 60;
    Object.assign(c.input, { throttle: power, hand: false, boost: true });
    let knock = 0;
    for (let t = 0; t < (power ? 4 : 9); t += dt) {
      c.update(dt);
      knock = Math.max(knock, c.takeHit());
      assert.ok(!inside(c) && c.lean < .4, name);
    }
    const distance = () => x ? -c.position.x : Math.sign(z) * c.position.z;
    const stop = distance();
    assert.ok(stop > edge && stop < edge + 4 && knock > 1, name + ' stops and sounds at the skin ' + stop);
    if (!power) continue;
    run(c, 1.8, { throttle: -power });
    assert.ok(distance() > stop + 3, name + ' can back out');
  }

  const { Pilot } = await import('../src/rover/pilot.js');
  const pilot = new Pilot(), auto = car(-27, 5, side);
  for (let i = 0; i < 1500 && !(pilot.done && Math.abs(auto.speed) < .4); i++) {
    pilot.steer(1 / 60, auto, auto.ground, 20, 0, 2.6);
    auto.update(1 / 60);
    assert.ok(!inside(auto), 'called rover goes around the ship');
  }
  assert.ok(pilot.done && Math.hypot(auto.position.x - 20, auto.position.z) < 3);
  const roof = car(-14, 4.7, side), patch = roof.ground, contact = patch.shipContact;
  assert.ok(inside(roof), 'low wing catches the roof');
  ship.local.y += 1.8;
  patch.gather(-14, 0, 4.7, ship);
  assert.ok(!inside(roof), 'same wheels can pass with headroom');
  ship.local.y -= 1.8;
  patch.gather(-14, 0, 4.7, ship);
  assert.ok(inside(roof), 'settling hull changes despite the tree cache');
  assert.ok(contact.occupied(0, 0, -7.6, .2, .4), 'deployed foot');
  model.gearT = 0;
  patch.gather(-14, 0, 4.7, ship);
  assert.ok(!contact.occupied(0, 0, -7.6, .2, .4), 'retracted foot');
  model.gearT = 1;
  assert.ok(contact.occupied(0, 0, 19.1, .2, .5), 'open ramp toe');
  tip.y = 3; tip.z = 16;
  patch.gather(-14, 0, 4.7, ship);
  assert.ok(!contact.occupied(0, 0, 19.1, .2, .5), 'closed ramp');
  const turn = car(-10.8, -6, 0), sweep = turn.ground.shipContact;
  for (let i = 0; i < 80; i++) {
    sweep.begin(turn);
    turn.quaternion.multiply(new Quaternion().setFromAxisAngle(turn.up, Math.PI / 180));
    sweep.resolve(turn, 1 / 60);
    assert.ok(!inside(turn), 'swinging a corner round');
  }
  assert.ok(turn.position.x < -10.85, 'turn meets hull');
  const old = car(0, 0, 0), last = old.position.clone();
  old.asleep = true;
  run(old, 7, { hand: true }, () => {
    assert.ok(last.distanceTo(old.position) < .055 && old.velocity.length() < .4, 'old park eases out');
    last.copy(old.position);
  });
  assert.ok(!inside(old) && old.asleep);

  const up = new Vector3(0, 1, 0), fwd = new Vector3(0, 0, -1);
  const horizonQuat = (u, f, out) => out.setFromRotationMatrix(new Matrix4().makeBasis(new Vector3().crossVectors(f, u).normalize(), u, f.clone().negate()));
  const start = up.clone().multiplyScalar(R + 50);
  for (const pick of [
    (clearPad) => findLandingSite(planet, start, ship.turn, { horizonQuat, clearPad }),
    (clearPad) => findRecallSite(planet, start, fwd, { horizonQuat, clearPad }),
  ]) {
    const booked = pick().padLocal;
    const free = (p, q) => !shipOverCar(model, p, q, booked);
    const next = pick(free);
    assert.ok(free(next.padLocal, next.parkedLocalQuat) && next.padLocal.distanceTo(booked) < 50, 'chooses another pad');
  }
  const walk = { planet, active: true, posLocal: new Vector3(0, R + 1.7, 25), quat: new Quaternion() };
  const pool = new MotorPool({ scene: new Scene(), walk, ship: () => ship, audio: { cue() {} } });
  pool.sound.once = () => {};
  pool.wash = { flow: {}, begin() {}, stop() {} };
  pool.send(new Vector3(0, R, 0), fwd);
  assert.equal(pool.flight.kind, 'down');
  assert.ok(pool.clearForShip(planet, ship.local, ship.turn, model), 'hoist found room beside the ship');
  assert.ok(!pool.clearForShip(planet, pool.target.local, ship.turn, model), 'protect reserved drop');
  pool.flight = null; pool.where = 'ground';
  pool.patch.lay(planet, ship.local);
  pool.patch.gather(-10.3, 0, -5, ship);
  pool.chassis.settle(-10.3, -5, 0);
  pool.patch.toLocal(pool.chassis.position, pool.stand.local);
  walk.posLocal.copy(pool.stand.local).add(new Vector3(2.35, 1.7, -.62));
  assert.equal(pool.door(), 0, 'cannot board through the hull');
  walk.posLocal.x -= 4.7;
  assert.equal(pool.door(), -1);
  pool.ride.stage = 'drive';
  pool.use();
  assert.equal(pool.ride.side, -1, 'leave at the free door');
  pool.ride.stage = null;
  { // on its side, and on its roof: out beside it, and never through the ground
    const was = pool.stand.quat?.clone(), { chassis } = pool, turned = chassis.quaternion.clone(), up = new Vector3();
    walk.eyeRadiusAt = () => R + 1.7; walk.hSpeed = new Vector3(); walk.frame = (u, e, n) => { e.set(1, 0, 0); n.set(0, 0, -1); }; walk.enter = () => {};
    for (const roll of [Math.PI / 2, -Math.PI / 2, Math.PI]) for (const view of ['cab', 'chase']) {
      chassis.quaternion.copy(turned).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), roll));
      pool.stand.quat.copy(chassis.quaternion);
      const hull = { planet, local: pool.stand.local, quat: pool.stand.quat, speed: 0, height: (p) => p.length() - R };
      Object.assign(pool.ride, { stage: 'drive', view }); walk.quat = new Quaternion();
      walk.posLocal.copy(pool.stand.local).add(up.set(0, view === 'cab' ? .5 : 3, view === 'cab' ? 0 : 7));
      pool.use();
      assert.equal(pool.ride.stage, 'out');
      let low = Infinity, left = null;
      for (let t = 0; t < 2.5 && !left; t += 1 / 60) { left = pool.ride.update(1 / 60, hull); low = Math.min(low, hull.height(walk.posLocal)); }
      assert.equal(left, 'left'); assert.ok(low > .4, `the eyes stay above the ground: ${low.toFixed(2)} m, over by ${roll.toFixed(1)}, ${view}`);
      const aside = walk.posLocal.clone().sub(pool.stand.local); aside.y = 0;
      assert.ok(aside.length() > 2.8 && aside.length() < 4.5, `stands beside it, not in it: ${aside.length().toFixed(1)} m`);
    }
    if (was) pool.stand.quat.copy(was); chassis.quaternion.copy(turned); pool.ride.stage = null;
  }
  pool.fetch(true);
  assert.equal(pool.errand, 'clear', 'the lines must not lift a machine through the wing');
  assert.equal(pool.flight, null);
  assert.ok(!shipOverCar(model, ship.local, ship.turn, pool.goal), 'room to lift after rolling out');
  pool.farewell();
  assert.equal(pool.flight.kind, 'up');
  assert.equal(pool.flight.again, false);
  log('ship contact', 'hull, wings, gear, ramp, recovery, pads and doors');
}

{ // the ruts begin where the tyres stand, and lie nowhere that no tyre has been
  assert.equal(WHEEL, RADIUS);
  const soft = .1, base = 2.5e6, turn = new Quaternion().setFromAxisAngle(new Vector3(.6, .48, .64), .9), origin = new Vector3(0, base, 0).applyQuaternion(turn), back = turn.clone().invert();
  const scene = () => {
    // told once and never again, as what a board lies in is: every number of it has to be one
    const once = new GroundTracks(), { out } = trackUniforms(); once.setPlanet('p');
    once.rut({ from: new Vector3(), way: new Vector3(0, 0, 1), long: 1.6, open: [true, true], ground: 'snow', wide: 4, press: .03 });
    once.fill(new Vector3(), new Matrix3(), 'p', out); assert.equal(out.count, 1); assert.ok(out.kind[0] > 4 && out.at.every(Number.isFinite), `a rut laid at one go is drawn: ${out.kind[0]}`);
    const tracks = new GroundTracks(), ruts = new Ruts(tracks), c = make(flat), been = [];
    const patch = { planet: { bodyId: 'a' }, under: 'snow', rise: Infinity, soft, turn, lift: 0, toLocal: (p, out) => { out.copy(p); out.y += patch.lift; return out.applyQuaternion(turn).add(origin); } };
    c.settle(0, 0, 0);
    // how deep it is pressed at a place, as the shader has it
    const deep = (x, z) => {
      let sum = 0, left = 1;
      for (let i = tracks.marks.length - 1; i >= 0; i--) {
        const m = tracks.marks[i], at = new Vector3(...m.place).sub(origin).applyQuaternion(back), e = new Vector3(...m.point).applyQuaternion(back), u = (x - at.x) * e.x + (z - at.z) * e.z, v = (z - at.z) * e.x - (x - at.x) * e.z;
        if (Math.abs(u) > m.long || Math.abs(v) > m.half) continue;
        const round = Math.sqrt(2 * WHEEL * m.deep), t = Math.min(1, m.open[0] ? (u + m.long) / round : 1, m.open[1] ? (m.long - u) / round : 1), part = t * (2 - t);
        sum += left * m.deep * part; left *= 1 - part;
      }
      return sum;
    };
    const roll = (seconds, input, watch) => run(c, seconds, input, () => {
      ruts.update(1 / 60, c, patch); tracks.update(1 / 60);
      for (const w of c.wheels) if (w.contact) been.push([w.point.x, w.point.z, w.axle]);
      watch?.();
    });
    const check = (name) => {
      for (let i = 0; i < been.length; i += 11) if (been[i][2] !== 1) assert.ok(deep(...been[i]) > soft * .8, `${name}: pressed where a tyre was, ${deep(...been[i]).toFixed(3)} at ${been[i]}`);
      for (const m of tracks.marks) for (const k of [-1, -.5, 0, .5, 1]) {
        const at = new Vector3(...m.point).multiplyScalar(k * m.long).add(new Vector3(...m.place)).sub(origin).applyQuaternion(back);
        const off = been.reduce((d, [x, z]) => Math.min(d, Math.hypot(x - at.x, z - at.z)), 9);
        assert.ok(off < Math.sqrt(2 * WHEEL * m.deep) + .06, `${name}: no rut ${off.toFixed(2)} m from any tyre`);
      }
    };
    return { tracks, ruts, c, patch, been, deep, roll, check };
  };
  const s = scene();
  s.roll(.3, { brake: 1 }); s.check('stands'); assert.equal(s.tracks.marks.length, 6, 'an imprint under each wheel');
  let behind = 0;
  s.roll(1.2, { throttle: .3 }, () => { for (const w of s.c.wheels) if (w.axle === 2) for (let d = .4; d < 1.6; d += .1) behind = Math.max(behind, s.deep(w.x, 2.25 + d)); });
  assert.ok(behind < .002, `nothing comes up behind her as she sets off: ${behind}`);
  s.roll(1.5, { throttle: .5 }); s.check('ahead');
  const laid = s.tracks.marks.length;
  s.roll(1.2, { brake: 1 }); s.roll(1, { throttle: -.4 }); s.roll(.7, { brake: 1 });
  assert.ok(s.tracks.marks.length <= laid + 6, 'back in her own ruts she lays no others'); s.check('back');
  s.roll(2.5, { throttle: -.5, steer: -.7 }); s.check('backs away, turning');
  s.roll(1.2, { brake: 1 }); s.patch.lift = .4; s.roll(.5, { brake: 1 }); s.roll(1.6, { throttle: .5, steer: .5 }); s.check('the ground is drawn anew');
  s.ruts.end(); s.c.settle(s.c.position.x + 4, s.c.position.z + 1, 0); s.roll(.2, { brake: 1 }); s.roll(1, { throttle: .5 }); s.check('set down again near by');
  const far = scene(); far.roll(9, { throttle: 1 }); const long = Math.abs(far.c.position.z) / (far.tracks.marks.length / 2);
  assert.ok(long > 1.9, `long lengths where it runs straight: ${long.toFixed(2)} m`);
  log('ruts', s.tracks.marks.length, 'lengths; straight ahead', long.toFixed(2), 'm each');
}

console.log('rover: ok, wheel', RADIUS);
