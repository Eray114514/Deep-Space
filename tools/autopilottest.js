import assert from 'node:assert/strict';
import { Euler, Quaternion, Vector3 } from 'three';
import { Autopilot, copyFlightPose, cruiseSpeed, followBody } from '../src/autopilot.js';

const R = 2800000, y = new Vector3(0, 1, 0), deg = Math.PI / 180;
const pose = (height, speed, pitch = 0, roll = 0) => ({
  pos: new Vector3(0, R + height, 0),
  vel: new Vector3(0, speed * Math.sin(pitch * deg), -speed * Math.cos(pitch * deg)),
  quat: new Quaternion().setFromEuler(new Euler(pitch * deg, 0, roll * deg, 'YXZ')),
});
const world = () => ({ R, posUniv: new Vector3(), atmoHeight: 42000, airHeight: 42000, frameOrientation: new Quaternion() });
const flat = () => 0;
const groundAt = h => v => R + h(Math.atan2(-v.z, v.y) * R);

assert.deepEqual([60, 300, 2000, 10000].map(cruiseSpeed), [45, 80, 160, 300]);
{
  const nav = pose(600, 0), helm = pose(0, 42, 34);
  const body = world(), pilot = new Autopilot(), env = { body, altitude: 600, ground: groundAt(flat) };
  const last = new Vector3(), disp = new Vector3(), frame = new Quaternion(), dq = new Quaternion();
  const relative = new Vector3(), original = nav.pos.clone();
  copyFlightPose(helm, nav);
  assert.deepEqual(helm, nav);
  pilot.engage(helm, env);
  let drift = 0;
  for (let i = 1; i <= 36000; i++) {
    last.copy(body.posUniv);
    frame.copy(body.frameOrientation);
    const seconds = i / 60;
    body.posUniv.set(3500 * seconds, 0, 2600 * seconds);
    body.frameOrientation.setFromAxisAngle(new Vector3(1, 0, 0), seconds * 60 * 2 * Math.PI / 86400);
    pilot.rotate(followBody(helm, body, last, disp, frame, false, dq));
    pilot.update(helm, env, 1 / 60);
    relative.subVectors(helm.pos, body.posUniv).applyQuaternion(frame.copy(body.frameOrientation).invert());
    drift = Math.max(drift, relative.distanceTo(original));
  }
  assert.ok(drift < .1);
  copyFlightPose(nav, helm);
  assert.deepEqual(nav, helm);
  console.log('10 min hover, peak drift (m)', drift);
}

function fly(name, h, height, speed, pitch, seconds = 1800, hz = 20, options = {}) {
  const pilot = new Autopilot(), helm = pose(height + h(0), speed, pitch, 26);
  const body = options.body ?? world();
  const env = { body, altitude: height, ground: groundAt(h), ...options };
  const up = new Vector3(), vel = new Vector3(), q = new Quaternion();
  pilot.engage(helm, env);
  let clear = Infinity, acceleration = 0, rate = 0, vertical = 0, peak = 0, slowest = speed;
  let time = 0, frames = 0, worst = 0, recovered = false;
  while (time < seconds - 1e-8) {
    const dt = Math.min(seconds - time, hz ? 1 / hz : ++frames % 17 === 0 ? .3 : .025);
    time += dt;
    vel.copy(helm.vel);
    q.copy(helm.quat);
    pilot.update(helm, env, dt);
    const radius = up.copy(helm.pos).length();
    up.normalize();
    env.altitude = radius - env.ground(up);
    clear = Math.min(clear, env.altitude);
    peak = Math.max(peak, radius - R);
    slowest = Math.min(slowest, helm.vel.length());
    const a = vel.distanceTo(helm.vel) / dt;
    if (a > acceleration) worst = time;
    acceleration = Math.max(acceleration, a);
    rate = Math.max(rate, q.angleTo(helm.quat) / (deg * dt));
    const climb = Math.abs(up.dot(helm.vel));
    // The pilot inherits the actual velocity, including an ongoing dive.
    if (climb <= 12.0001) recovered = true;
    if (recovered) vertical = Math.max(vertical, climb);
  }
  const metrics = { name, mode: pilot.mode, clear, acceleration, worst, rate, vertical, peak, slowest, travelled: pilot.travel };
  console.log(JSON.stringify(metrics, (k, v) => typeof v === 'number' ? +v.toFixed(5) : v));
  assert.ok(recovered && clear >= 5.99 && rate <= 3.001 && vertical <= 12.001, name);
  return { ...metrics, helm };
}

const hills = x => 65 * Math.sin(x / 2400) + 10 * Math.sin(x / 440);
const cliff = x => Math.max(0, Math.min(780, (x - 2800) * 2));
const ridge = x => Math.max(0, 310 - Math.abs(x - 4200) * 3.8);
const valley = x => Math.max(0, Math.min(630, Math.abs(x - 5200) * .85 - 700));
const runs = [
  ['plain', flat, 60, 0, 0], ['low', flat, 60, 60, 0], ['hills', hills, 300, 150, 0],
  ['cliff', cliff, 150, 115, 0], ['ridge', ridge, 60, 150, 0], ['sea', flat, 60, 45, 0],
  ['valley', valley, 600, 1500, 0], ['high', hills, 10000, 1500, 0],
  ['dive', flat, 3000, 500, -60], ['climb', flat, 2000, 500, 60], ['orbit', flat, 120000, 800, 0],
];
for (const args of runs) {
  const trip = fly(...args);
  assert.ok(trip.acceleration < (args[4] ? 70.01 : 12.01), args[0]);
  if (args[3] > 0) assert.ok(trip.travelled > 30000);
}
// A fresh low-level route must not query an entire minute of terrain on
// the very first frame. Subsequent samples should reach the full horizon.
{
  const pilot = new Autopilot(), helm = pose(2000, 130);
  let queries = 0, range = 0;
  const env = { body: world(), altitude: 2000, ground: d => {
    queries++;
    range = Math.max(range, -R * Math.atan2(d.z, d.y));
    return R;
  } };
  pilot.engage(helm, env);
  for (let frame = 0; frame < 120; frame++) {
    queries = 0;
    pilot.update(helm, env, 1 / 60);
    assert.ok(queries <= 2);
  }
  assert.ok(range >= 130 * 45);
}

const reference = fly('reference', hills, 300, 80, 0, 120, 60);
for (const fps of [20, 144, 0]) {
  const other = fly('cadence ' + fps, hills, 300, 80, 0, 120, fps);
  assert.ok(reference.helm.pos.distanceTo(other.helm.pos) < 1);
}

// A near tangent to a broad rim needs more warning than a frontal stop.
for (const miss of [590, 650]) {
  const pilot = new Autopilot(), helm = pose(0, 184), centre = new Vector3();
  const radius = 38000;
  helm.pos.set(radius + miss, 0, 15000);
  const env = { obstacles: [{ centre, radius, clearance: p => p.distanceTo(centre) - radius }] };
  pilot.engage(helm, env);
  for (let frame = 0; frame < 2000; frame++) pilot.update(helm, env, .05);
  if (miss < 600) {
    assert.equal(pilot.mode, 'hover');
    assert.ok(helm.pos.length() - radius > 1500 && helm.vel.length() < .01);
  } else {
    assert.equal(pilot.mode, 'coast');
    assert.ok(helm.pos.z < 0 && helm.vel.length() === 184);
  }
}

for (const kind of ['station', 'star', 'black hole', 'ring', 'coplanar ring']) {
  const pilot = new Autopilot(), helm = pose(0, 320);
  helm.pos.set(0, 0, 13000);
  const centre = new Vector3();
  const obstacle = { centre, radius: 3000 };
  if (kind === 'station') obstacle.clearance = p => p.distanceTo(centre) - obstacle.radius;
  if (kind.includes('ring')) {
    obstacle.normal = kind === 'ring' ? new Vector3(0, 0, 1) : y;
    obstacle.thickness = 300;
    obstacle.inner = 900;
    if (kind === 'ring') helm.pos.x = 1500;
  }
  const env = { obstacles: [obstacle] };
  pilot.engage(helm, env);
  for (let i = 0; i < 3000; i++) pilot.update(helm, env, .025);
  const gap = helm.pos.z - (kind === 'ring' ? 300 : obstacle.radius);
  console.log(kind, 'stopped with', Math.round(gap), 'm to spare');
  assert.ok(gap > 1500 && helm.vel.length() < .01 && pilot.mode === 'hover');
}
{
  const pilot = new Autopilot(), helm = pose(900000, 900, -60);
  const env = { body: world(), altitude: 900000, ground: groundAt(flat) };
  pilot.engage(helm, env);
  assert.equal(pilot.mode, 'orbit');
  for (let i = 0; i < 36000; i++) {
    pilot.update(helm, env, .05);
    env.altitude = helm.pos.length() - R;
    assert.ok(env.altitude > 800000);
  }
  assert.ok(Math.abs(helm.vel.length() - 900) < .001);
  const gas = { body: { ...world(), gas: true }, altitude: 6000 };
  const above = pose(6000, 200);
  pilot.engage(above, gas);
  for (let i = 0; i < 6000; i++) pilot.update(above, gas, .05);
  assert.equal(pilot.mode, 'cruise');
  assert.ok(Math.abs(above.pos.length() - R - 6000) < .001);
  const escape = pose(600000, 800, 45);
  pilot.engage(escape, env);
  const q = escape.quat.clone();
  for (let i = 0; i < 6000; i++) pilot.update(escape, env, .05);
  assert.equal(pilot.mode, 'coast');
  assert.ok(escape.quat.equals(q));
}

// Exercise the real seat animation and drive without a renderer.
{
  const { Group, PerspectiveCamera } = await import('three');
  const { HALCYON } = await import('../src/halcyon/ship/ships/halcyon.js');
  const { ShipView } = await import('../src/ship-view.js');
  const { SpaceControls } = await import('../src/controls.js');
  const surface = { addEventListener() {}, removeEventListener() {} };
  globalThis.document = globalThis.window = surface;
  const camera = new PerspectiveCamera();
  camera.domElement = surface;
  const nav = pose(600, 82, 6, 12);
  const control = new SpaceControls(surface, nav);
  const ship = { group: new Group(), def: HALCYON };
  const view = new ShipView(ship, camera);
  view.viewMode = 'cockpit';
  const step = landed => {
    view.tick(1 / 60, { nav, landed, planet: ship.parkedPlanet });
    camera.quaternion.copy(nav.quat);
    view.applyShipPose(1 / 60, nav, view.shipwalk ? 'shipwalk' : 'space');
  };
  step(false);
  assert.ok(view.standUp(nav));
  assert.deepEqual(view.helm, nav);
  while (view.seatT < 1) step(false);
  assert.ok(view.interact(nav));
  const delivered = view.helm;
  while (view.seatT < 1) {
    delivered.pos.addScaledVector(delivered.vel, 1 / 60);
    step(false);
  }
  assert.deepEqual(nav, delivered);
  assert.equal(view.helm, null);
  control.cruise = true;
  control.fieldTime = 7;
  control.fieldSpeed = 30500;
  control.releaseToAutopilot();
  const start = nav.pos.clone();
  for (let i = 1; i <= 168; i++) {
    control.updateField(1 / 60, nav);
    assert.ok(Math.abs(control.fieldSpeed - 30500 * (1 - i / 168)) < .00001);
  }
  assert.ok(Math.abs(start.distanceTo(nav.pos) - 42700) < .001);
  for (const mode of ['ground', 'water', 'high']) {
    ship.afloat = mode === 'water';
    ship.hoverMode = mode === 'high' ? 'high' : null;
    ship.parkAmt = 1;
    ship.parkedPosUniv = new Vector3(101, R, 37);
    ship.parkedQuat = new Quaternion();
    ship.parkedLocal = ship.parkedPosUniv.clone();
    ship.parkedLocalQuat = ship.parkedQuat.clone();
    view.stationRampLimit = 1;
    nav.vel.setScalar(0);
    nav.pos.copy(ship.parkedPosUniv).add(view.seatedPose().p);
    nav.quat.identity();
    const expected = nav.pos.clone();
    assert.ok(view.standUp(nav, { landed: true }));
    while (view.seatT < 1) step(true);
    assert.equal(view.helm, null);
    assert.ok(view.interact(nav));
    while (view.seatT < 1) step(true);
    assert.ok(nav.pos.equals(expected) && nav.quat.equals(ship.parkedQuat) && !nav.vel.lengthSq());
  }
  control.dispose();
  delete globalThis.window;
  delete globalThis.document;
  console.log('PASS seat transfers, field release, ground, afloat and high hover');
}

{
  const pilot = new Autopilot(), helm = pose(600, 60);
  const env = { body: world(), altitude: 600, ground: groundAt(flat) };
  pilot.engage(helm, env);
  pilot.requestRamp();
  for (let frame = 0; frame < 1200 && !pilot.rampReady(helm, 0); frame++) {
    pilot.update(helm, env, 1 / 60);
    assert.ok(!pilot.rampReady(helm, 100));
    if (frame < 300) assert.ok(!pilot.rampReady(helm, 0));
  }
  assert.ok(pilot.rampReady(helm, 0));
  assert.ok(helm.vel.length() < .05);
}

// Optional full 30-minute sweep. Report physically impossible entries
// separately so an emergency clamp cannot hide in the ordinary-flight limits.
if (process.argv.includes('--stress')) {
  const landscapes = {
    plain: flat, hills,
    cliff: x => Math.max(0, Math.min(800, (x - 4800) * 2)),
    ridge: x => Math.max(0, 320 - Math.abs(x - 3400) * 3.2),
    ocean: () => 0,
    canyon: x => Math.max(0, Math.min(680, Math.abs(x - 5700) * .72 - 650)),
  };
  let trips = 0, emergencies = 0, minimum = Infinity;
  for (const [name, terrain] of Object.entries(landscapes)) {
    const body = world();
    if (name === 'ocean') body.seaRadius = R;
    for (const height of [60, 300, 2000, 10000]) {
      for (const speed of [0, 45, 160, 500, 1500]) {
        for (const pitch of speed ? [0, -60, 60] : [0]) {
          const label = [name, height, speed, pitch].join('/');
          const trip = fly(label, terrain, height, speed, pitch, 1800, 20, { body });
          trips++;
          minimum = Math.min(minimum, trip.clear);
          if (trip.acceleration > 70.1) {
            const descent = Math.max(0, -speed * Math.sin(pitch * deg));
            const tooLow = descent ** 2 / 140 > height - 8;
            const overspeed = !pitch && speed === 1500 && height <= 300 && terrain !== flat && name !== 'ocean';
            assert.ok(tooLow || overspeed, label);
            emergencies++;
          } else if (!pitch && speed <= 160) assert.ok(trip.acceleration <= 12.01, label);
        }
      }
    }
  }
  console.log({ trips, emergencies, minimum });
}
