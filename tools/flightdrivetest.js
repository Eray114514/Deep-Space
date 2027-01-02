// Run the actual flight controller with a deterministic clock and no renderer.
import assert from 'node:assert/strict';
import { DRIVE, brakeStep, stoppingDistance } from '../src/flight-drive.js';
import { Vector3, Quaternion } from 'three';
import { liteCloudNoiseTexture } from '../src/cloud/lite-cloud-noise.js';
import { sampleGiantBank } from '../src/giant-bank.js';
import { GiantEnvironment, driveClearance, giantCruiseFrame, giantRingFrame, solidInCorridor, distanceToExit } from '../src/giant-environment.js';
import { SpaceControls, keys } from '../src/controls.js';

const surface = { addEventListener() {}, removeEventListener() {} };
const nav = { pos: new Vector3(), vel: new Vector3(), quat: new Quaternion() };
const original = { window: globalThis.window, document: globalThis.document };
globalThis.window = globalThis.document = surface;
const ctl = new SpaceControls(surface, nav);
ctl.dispose();
for (const [k,v] of Object.entries(original)) {
  if (v === undefined) delete globalThis[k];
  else globalThis[k] = v;
}

function fly(seconds, hz, ...held) {
  for (const k in keys) delete keys[k];
  for (const k of held) keys[k] = true;
  for (let i = 0; i < Math.round(hz * seconds); ++i) ctl.update(1 / hz);
}

function near(value, expected, tolerance = 1e-6) {
  assert.ok(Math.abs(value - expected) < tolerance, value + ' vs ' + expected);
}

const giant = { R: 1694408, isGasGiant: true, posUniv: new Vector3() };
const direction = new Vector3(0, 0, -1);
const centre = new Vector3();
{
  const ringed = { ...giant, R: 16e6, ringNormalLocal: new Vector3(0, 1, 0),
    ringSpec: { present: true, innerR: 21e6, outerR: 48e6 },
    worldPositionToLocal: (p, out) => out.copy(p) };
  const bodies = [{ R: 8e5 }, ringed];
  assert.equal(giantRingFrame(bodies, new Vector3(44e6, 250, 0)), ringed);
  assert.equal(giantRingFrame(bodies, new Vector3(44e6, 81000, 0)), null);
  assert.equal(giantRingFrame(bodies, new Vector3(20e6, 0, 0)), null);
  assert.equal(giantRingFrame(bodies, new Vector3(49e6, 0, 0)), null);
}
{
  // The G course goes past a nearer moon toward the parent storm. A
  // deliberate turn or approach to the moon keeps the ordinary frame.
  const eye = new Vector3(0, 0, 4.65 * giant.R);
  const moon = { R: 130000, parentPlanet: giant, posUniv: new Vector3(1e6, 0, eye.z - 1.5e6) };
  const bodies = [giant, moon];
  const course = (pos, axis = direction) => giantCruiseFrame(bodies, moon, pos, axis);
  assert.equal(course(eye), giant);
  assert.equal(giantCruiseFrame(bodies, giant, eye, direction), giant);
  assert.equal(course(eye, direction.clone().negate()), null);
  assert.equal(course(eye, new Vector3(1, 0, 0)), null);
  assert.equal(course(eye.clone().multiplyScalar(2)), null);
  assert.equal(course(centre), null);
  assert.equal(course(moon.posUniv.clone().add(new Vector3(0, 0, 170000))), null);
  moon.posUniv.x = 0;
  assert.equal(course(eye), null);
  moon.posUniv.z = -2 * giant.R;
  assert.equal(course(eye), giant);
  giant.group = { visible: false };
  assert.equal(course(eye), null);
  delete giant.group;
}
for (const type of ['gasGiant', 'iceGiant']) {
  const env = new GiantEnvironment('descent', type, giant.R);
  const a = env.sample(centre, direction);
  near(distanceToExit(centre, direction, giant.R), giant.R);
  near(env.sample(direction.clone().multiplyScalar(a.exit)).cloudHeight, 0);
  const nearDeck = direction.clone().multiplyScalar(a.exit - 350);
  near(env.sample(nearDeck, direction).exit, 350);
  assert.equal(env.sample(direction.clone().multiplyScalar(a.exit + 350), direction).exit, null);
  near(a.height, -giant.R);
  assert.equal(a.layer, 'core');
  assert.equal(a.wind.length() + a.sunlight + a.upWeight, 0);
  assert.ok(a.extinction > 0);
  const pole = new Vector3(0, giant.R, 0);
  near(distanceToExit(pole, direction, giant.R), 0);
  near(distanceToExit(pole, pole.clone().negate(), giant.R), 2 * giant.R);
  near(distanceToExit(new Vector3(giant.R * .6, 0, 0), direction, giant.R), .8 * giant.R);
  assert.equal(distanceToExit(centre, centre, giant.R), null);
  const weather = env.weather;
  const snapshot = () => weather.storms.flatMap(s => [...s.center.toArray(), ...s.shape.toArray()]);
  const initial = snapshot();
  const clone = new GiantEnvironment('descent', type, giant.R);
  const plumeSite = new Vector3(.91 * giant.R, 0, 0);
  const cell = env.interior, twin = clone.interior;
  for (let i = 0; i < 80 && !cell.light; i++) {
    cell.advance(.06, plumeSite);
    twin.advance(.06, plumeSite, true);
  }
  assert.ok(cell.light > 0 && twin.light > 0 && twin.light < cell.light * .1);
  assert.equal(twin.energy, cell.energy, 'dim lightning must retain thunder');
  assert.deepEqual(twin.source, cell.source);
  const anchor = cell.source.clone(), phase = cell.flow;
  cell.advance(0, plumeSite.clone().addScalar(200));
  assert.equal(cell.flow, phase);
  assert.deepEqual(cell.source, anchor);
  cell.advance(.1, centre);
  assert.equal(cell.flash.w + cell.energy + cell.light, 0, 'no flash at core');
  const depths = [.04, .16, .42, .65, .82, 1].map(d =>
    env.sample(new Vector3(giant.R * (1 - d), 0, 0), direction));
  assert.deepEqual(depths.map(a => a.layer), ['storm', 'storm', 'deep', 'deep', 'core', 'core']);
  assert.ok(depths.every((a, i) => a.sunlight === 0 && a.immersion === 1 && a.shearLoad > 0
    && (!i || a.pressure >= depths[i - 1].pressure)));
  assert.ok(depths[0].heat === 0 && depths.at(-1).heat > .5);
  assert.ok(depths[1].wind.length() > 0 && depths.at(-1).wind.length() === 0);
  const primary = weather.storms[0];
  // Look straight into the light across an eye, its collar and the
  // lower deck. The pressure datum must not follow the nearest tower.
  const image = liteCloudNoiseTexture().image;
  const field = { size: image.width, data: image.data, channels: 4 };
  const bank = (angle, distance, height) => {
    const local = primary.axis.clone().addScaledVector(primary.east, Math.cos(angle) * primary.center.w * distance)
      .addScaledVector(primary.north, Math.sin(angle) * primary.center.w * primary.aspect * distance)
      .normalize().multiplyScalar(giant.R * (1 + height));
    const air = env.sample(local);
    const datum = air.cloudHeight;
    sampleGiantBank(env, air, local, field, primary.axis);
    assert.equal(air.cloudHeight, datum);
    assert.ok(air.sunlight >= 0 && air.sunlight <= 1 && air.immersion >= 0 && air.immersion <= 1);
    return air;
  };
  assert.ok(bank(0, 0, 0).sunlight > .9);
  assert.ok(bank(0, 0, -.015).immersion > .9);
  let dark = 0, open = 0, gap = 0;
  for (let i = 0; i < 80; i++) {
    const angle = 2 * Math.PI * i / 80;
    const plume = bank(angle, .56, .003);
    assert.ok(plume.wall > .8);
    if (plume.immersion > .8 && plume.sunlight < .2) dark++;
    if (plume.immersion < .2 && plume.sunlight > .7) open++;
    if (bank(angle, .56, -.006).immersion < .2) gap++;
  }
  assert.ok(dark > 10 && open > 3 && gap > 12, JSON.stringify({ type, dark, open, gap }));
  const checkEye = () => {
    const location = primary.axis.clone().multiplyScalar(giant.R);
    const sample = env.sample(location, direction);
    assert.equal(sample.storm, primary.id);
    assert.ok(sample.eye > .8 && sample.cloudHeight > 0);
    near(primary.axis.length(), 1);
    near(primary.axis.dot(primary.north), 0);
    near(sample.wind.dot(primary.axis), 0);
    const flank = primary.axis.clone().addScaledVector(primary.north, primary.center.w * primary.aspect)
      .normalize().multiplyScalar(giant.R);
    const wall = env.sample(flank, direction);
    assert.ok(wall.cloudHeight < sample.cloudHeight - 2000);
    assert.ok(wall.coverage > sample.coverage && wall.condensate > sample.condensate);
    assert.ok(wall.density > sample.density && wall.extinction > sample.extinction);
  };
  checkEye();
  for (const t of [0, 2.45, 600, 1234567.89, -35]) {
    env.setTime(t);
    const at = snapshot();
    env.setTime(t);
    assert.deepEqual(snapshot(), at);
    clone.setTime(t);
    assert.deepEqual(clone.weather.storms[0].center, primary.center);
    checkEye();
  }
  env.setTime(0);
  assert.deepEqual(snapshot(), initial);
  const tower = new Vector3(-giant.R, 0, 0);
  const before = env.sample(tower, direction);
  env.setTime(30);
  assert.notEqual(env.sample(tower, direction).cloudHeight, before.cloudHeight);
  env.setTime(0);
  assert.deepEqual(env.sample(tower, direction), before);
  const across = env.sample(tower.clone().setZ(-1e-6), direction);
  near(across.cloudHeight, before.cloudHeight, 1e-5);
  near(across.wind.distanceTo(before.wind), 0);
  // Opposed jets must survive interpolation, even at a seam. At a pole
  // longitude is undefined but both the weather and tangent flow are finite.
  const speeds = [];
  for (let i = -90; i <= 90; i++) {
    const lat = i * Math.PI / 180;
    const pos = new Vector3(Math.cos(lat), Math.sin(lat), 0).multiplyScalar(giant.R);
    const air = env.sample(pos, direction);
    assert.ok(air.coverage >= 0 && air.coverage <= 1 && air.extinction >= 0);
    near(air.wind.dot(pos.normalize()), 0);
    speeds.push(air.wind.z);
  }
  assert.ok(Math.max(...speeds) > 100 && Math.min(...speeds) < -100);
  const farPole = env.sample(pole, direction);
  const adjacent = env.sample(pole.clone().setX(.001), direction);
  near(adjacent.wind.distanceTo(farPole.wind), 0, 1e-4);
  near(adjacent.cloudHeight, farPole.cloudHeight, .001);
  assert.notDeepEqual(new GiantEnvironment('other', type, giant.R).weather.profile, weather.profile);
}

for (const hz of [30, 60, 120]) {
  ctl.clearTransientInput();
  ctl.atmosphereFactor = 0;
  ctl.altitude = 300;
  ctl.density = 0;
  nav.pos.setScalar(0);
  ctl.surfaceUp.set(0, 1, 0);
  nav.quat.identity();
  nav.vel.set(-22, 38, 108);
  fly(1, hz, 'ShiftLeft', 'KeyW');
  near(nav.vel.x, 0);
  near(nav.vel.y, 0);
  assert.ok(nav.vel.z < 0);
  nav.vel.set(0, 0, 360);
  fly(3, hz, 'ShiftLeft', 'KeyW');
  assert.ok(nav.vel.z < -80);
  nav.vel.set(0, -19, -60);
  fly(1, hz, 'KeyW');
  const forward = -nav.vel.z;
  assert.ok(forward > 80 && forward < 120);
  near(nav.vel.y, 0);
  near(nav.vel.z, -forward);
  fly(4, hz, 'KeyR');
  near(nav.vel.y, DRIVE.trimSpeed);
  fly(1, hz, 'KeyC');
  assert.ok(nav.vel.y < -2);
  fly(1, hz);
  near(nav.vel.y, 0);
  near(nav.vel.z, -forward);
  nav.vel.set(-40, 4, -11);
  fly(.5, hz, 'KeyC');
  fly(.5, hz);
  near(nav.vel.x, -40);
  near(nav.vel.y, 0);
  near(nav.vel.z, -11);
  nav.vel.setScalar(0);
  nav.quat.identity();
  // Pulse reach, proximity and heading must have no influence on thrust.
  let reference;
  for (const [altitude, reach, sign] of [[420000, 28, 1], [80000, 220000, -1], [Infinity, 9000, 1]]) {
    ctl.clearTransientInput();
    ctl.altitude = altitude;
    ctl.speedScale = reach;
    ctl.surfaceUp.set(0, 0, sign);
    nav.vel.setScalar(0);
    fly(3, hz, 'ShiftLeft');
    reference ??= nav.vel.length();
    near(nav.vel.length(), reference);
    // (the rated thrust from the first moment would make 450 of it: the blow as she catches is worth fifty)
    assert.ok(reference > 470 && reference < 520, `${reference} m/s`);
    fly(20, hz, 'ShiftLeft');
    near(nav.vel.length(), DRIVE.boostLimit);
    near(ctl.boostLevel, .8);
    fly(2, hz, 'KeyW');
    near(nav.vel.length(), DRIVE.boostLimit);
    fly(2, hz);
    near(nav.vel.length(), DRIVE.boostLimit);
    near(ctl.boostLevel, 0);
  }
  nav.vel.set(0, 0, -120);
  fly(1, hz, 'KeyR', 'KeyD');
  near(nav.vel.x, 5);
  near(nav.vel.y, 6);
  fly(.4, hz);
  near(nav.vel.x, 0);
  near(nav.vel.y, 0);
  near(nav.vel.z, -120);
  nav.vel.set(5, 6, -108);
  const coast = nav.vel.clone();
  ctl.captureSteering(280, 0, .0034);
  fly(4, hz);
  assert.ok(nav.quat.angleTo(new Quaternion()) > .10);
  near(nav.vel.distanceTo(coast), 0);
  near(ctl.angularVelocity.length(), 0);
  near(ctl.throttleInput, 0);
  nav.quat.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
  const start = nav.pos.clone();
  ctl.toggleBrake();
  fly(1, hz);
  near(nav.vel.length(), brakeStep(coast.length(), 1));
  assert.ok(ctl.throttleInput > 0, 'braking tail first needs the main drive');
  fly(5, hz);
  near(nav.pos.distanceTo(start), stoppingDistance(coast.length()));
  assert.equal(ctl.braking, false);
  assert.equal(nav.vel.length(), 0);
  nav.quat.identity();
  fly(1, hz, 'KeyS');
  near(nav.vel.z, 8);
  ctl.toggleBrake();
  fly(.1, hz, 'KeyS');
  near(nav.vel.z, .8);
  fly(.1, hz, 'KeyA');
  assert.equal(ctl.braking, false);
  near(nav.vel.x, -.5);
  nav.vel.setScalar(0);
  ctl.altitude = Infinity;
  ctl.toggleCruise();
  fly(.5, hz);
  near(nav.vel.length(), 0);
  fly(30, hz);
  near(nav.vel.length(), DRIVE.boostLimit);
  near(ctl.speed, DRIVE.cruiseLimit);
  ctl.clearTransientInput(true);
  near(ctl.speed, DRIVE.cruiseLimit);
  assert.equal(ctl.cruise, true);
  ctl.toggleCruise();
  fly(5, hz, 'ShiftLeft');
  near(ctl.fieldSpeed, 0);
  fly(1, hz);
  near(nav.vel.length(), DRIVE.boostLimit);
  ctl.toggleBrake();
  fly(1, hz);
  ctl.toggleBrake();
  fly(1, hz);
  const cutoff = brakeStep(DRIVE.boostLimit, 1);
  near(nav.vel.length(), cutoff);
  const marker = nav.pos.clone();
  const predicted = ctl.stopDistance;
  const seconds = ctl.stopTime;
  ctl.toggleBrake();
  fly(Math.ceil(seconds), hz);
  near(nav.vel.length(), 0);
  near(marker.distanceTo(nav.pos), predicted);
  ctl.altitude = 420000;
  ctl.clearCorridor = () => false;
  ctl.toggleCruise();
  fly(4, hz, 'ShiftRight');
  assert.equal(ctl.cruise, false);
  assert.ok(nav.vel.length() > 500);
  ctl.clearCorridor = () => true;
  ctl.toggleCruise();
  fly(13, hz, 'ShiftRight');
  assert.ok(ctl.speed > 20000);
  near(ctl.heat, 0);
  const xStart = nav.pos.clone(), stop = ctl.stopDistance;
  ctl.toggleBrake();
  fly(8, hz);
  near(nav.pos.distanceTo(xStart), stop, .001);
  near(ctl.speed, 0);
  fly(12, hz, 'ShiftRight');
  ctl.captureSteering(280, 0, .0034);
  fly(.3, hz, 'ShiftRight');
  const lead = nav.vel.angleTo(new Vector3(0, 0, -1).applyQuaternion(nav.quat));
  assert.ok(lead > .01 && lead < .15, 'bank should lead the flight path');
  fly(1.7, hz, 'ShiftRight');
  assert.ok(nav.vel.angleTo(new Vector3(0, 0, -1).applyQuaternion(nav.quat)) < .01);
  ctl.toggleBrake();
  fly(12, hz, 'ShiftRight');
  near(nav.vel.length(), 0);
  fly(.1, hz, 'ShiftRight');
  near(nav.vel.length(), 0);
  fly(.1, hz);
  ctl.clearTransientInput();
  nav.quat.identity();
  ctl.surfaceUp.set(0, 0, 1);
  ctl.altitude = 420000;
  ctl.atmoHeight = 126000;
  ctl.density = 1;
  nav.pos.set(0, 0, ctl.altitude);
  ctl.toggleCruise();
  keys.ShiftLeft = true;
  let frames = 0, peak = 0, sawApproach = false, sawReentry = false;
  while (nav.pos.z > 1500 && frames < 100 * hz) {
    ctl.altitude = nav.pos.z;
    ctl.atmosphereFactor = Math.max(0, Math.min(1, (1.12 - ctl.altitude / ctl.atmoHeight) / .7));
    ctl.update(1 / hz);
    assert.ok(ctl.boostLevel >= .8 && ctl.throttleInput >= .8);
    if (ctl.approach && !ctl.reentry) sawApproach = true;
    if (ctl.reentry) sawReentry = true;
    peak = Math.max(peak, ctl.heat);
    frames++;
  }
  console.log(hz, 'Hz descent to 1500 m:', frames / hz, 's');
  assert.ok(frames / hz > 50 && frames / hz < 95);
  assert.ok(sawApproach && sawReentry);
  assert.ok(peak > .7 && ctl.heat < .01);
  assert.equal(ctl.cruise, false);
  near(ctl.fieldSpeed, 0);
  assert.ok(nav.vel.length() > 1100 && nav.vel.length() < 1300);

  // Outbound and level high-speed cruise inside atmosphere must not report reentry.
  for (const up of [new Vector3(0, 0, -1), new Vector3(0, 1, 0)]) {
    ctl.clearTransientInput();
    nav.quat.identity();
    nav.vel.setScalar(0);
    ctl.surfaceUp.copy(up);
    ctl.altitude = 40000;
    ctl.atmoHeight = 126000;
    ctl.density = 1;
    ctl.atmosphereFactor = 1;
    ctl.toggleCruise();
    fly(4, hz);
    assert.equal(ctl.cruise, true);
    assert.ok(ctl.fieldSpeed > 0);
    assert.equal(ctl.reentry, false);
    assert.equal(ctl.approach, false);
  }

  // Turning away during atmospheric reentry clears reentry once the flight path climbs.
  ctl.clearTransientInput();
  nav.quat.identity();
  nav.vel.setScalar(0);
  ctl.surfaceUp.set(0, 0, 1);
  ctl.altitude = 80000;
  ctl.atmoHeight = 126000;
  ctl.density = 1;
  ctl.atmosphereFactor = .7;
  ctl.toggleCruise();
  fly(4, hz);
  assert.equal(ctl.reentry, true);
  assert.equal(ctl.approach, true);
  nav.quat.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI * .75);
  fly(2, hz);
  assert.equal(ctl.cruise, true);
  assert.equal(ctl.reentry, false);
  assert.equal(ctl.approach, false);

  // An uninterrupted diameter, then a smaller solid in the path with
  // the gas giant still selected. Use the actual G controller and X brake.
  ctl.clearTransientInput();
  ctl.atmosphereFactor = ctl.atmoHeight = ctl.density = 0;
  ctl.surfaceUp.set(0, 0, 1);
  nav.quat.identity();
  nav.vel.setScalar(0);
  nav.pos.set(0, 0, giant.R * 1.1);
  ctl.altitude = driveClearance(giant, nav.pos.z - giant.R);
  ctl.toggleCruise();
  const habitat = { R: 1250, deckTop: 11, posUniv: new Vector3(0, 0, -giant.R * 1.2) };
  const bodies = [giant, habitat];
  const moon = { R: 46000, posUniv: new Vector3(0, 0, -95000) };
  assert.equal(solidInCorridor([moon], giant, centre, direction, 50000), moon);
  assert.equal(solidInCorridor([moon], giant, centre, direction, 48000), null);
  assert.equal(solidInCorridor([moon], giant, centre, new Vector3(1, 0, 0), 120000), null);
  ctl.clearCorridor = () => {
    if (!solidInCorridor(bodies, giant, nav.pos, direction, ctl.stopDistance + ctl.speed * 2.5)) return true;
    ctl.toggleBrake();
    return false;
  };
  for (let i = 0; i < 160 * hz; i++) {
    ctl.altitude = driveClearance(giant, nav.pos.length() - giant.R);
    const z = nav.pos.z;
    ctl.update(1 / hz);
    if (Math.abs(nav.pos.z) < giant.R) assert.ok(ctl.cruise);
    assert.ok(z - nav.pos.z >= 0 && z - nav.pos.z <= DRIVE.cruiseLimit / hz + 1e-6);
    if (!ctl.cruise && !ctl.speed) break;
  }
  assert.ok(nav.pos.z < -giant.R && nav.pos.z > habitat.posUniv.z + habitat.R);
  near(ctl.speed, 0);
  ctl.clearCorridor = () => true;
  ctl.altitude = driveClearance(habitat, 5000);
  ctl.toggleCruise();
  assert.equal(ctl.cruise, false);
}
console.log('HALCYON inertial drive: 30/60/120 Hz coast, thrust, steering, giant transit, braking and cruise OK');
