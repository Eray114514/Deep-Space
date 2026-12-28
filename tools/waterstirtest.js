// Who stands in the water, told to the waves: the plane that goes along with them, the
// two windows in it, and the drops that are thrown up.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WaterBodies, hullSlices } from '../src/water-bodies.js';
import { WaterSpray, DROP } from '../src/water-spray.js';
import { registerWebGPUPort } from '../src/webgpu/registry.js';
import { RIPPLE_SIZES, RIPPLE_WRAP } from '../src/webgpu/world/water-ripples.js';

const V = THREE.Vector3, Q = THREE.Quaternion, R = 61000, dt = 1 / 60;
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
const apart = (a, b) => { const d = a - b; return Math.abs(d - RIPPLE_WRAP * Math.round(d / RIPPLE_WRAP)); };
const water = (flow = [0, 0, 0], river = false) => ({ radius: R, depth: 1.2, river, flow: new V(...flow) });
const planet = { id: 'here' };
const heard = () => { const steps = []; return { steps, last: [null, null], forgot: 0, step(i, s) { steps.push(i); this.last[i] = { ...s, bodies: s.bodies.map((b) => ({ ...b, turn: b.turn.clone() })) }; }, forget() { this.forgot++; } }; };

// Somebody walks a long way round the world and back over their own tracks
{
  const bodies = new WaterBodies(), waves = heard(), start = new V(.31, .62, -.72).normalize(), way = new V(0, 1, 0).projectOnPlane(start).normalize(), axis = new V().crossVectors(start, way).normalize();
  const at = (m) => start.clone().applyAxisAngle(axis, m / R).multiplyScalar(R), w = water(), speed = new V();
  let first = null, m = 0;
  for (let i = 0; i < 6000; i++) {
    m = 300 * Math.sin(i / 6000 * Math.PI * 2);
    bodies.begin(planet, dt);
    const here = at(m), up = here.clone().normalize();
    bodies.limb('leg', w, here.clone().addScaledVector(up, .4), here.clone().addScaledVector(up, -.6), .06);
    bodies.end(waves, { centre: { at: here, speed, water: w } });
    near(bodies.along.dot(bodies.up), 0, 1e-9, 'the axis along lies in the plane'); near(bodies.along.length(), 1, 1e-9, 'and is one metre long');
    if (i === 0) first = [bodies.x, bodies.z];
  }
  assert.equal(waves.forgot, 1, 'the window goes along and is not laid anew');
  assert.ok(apart(bodies.x, first[0]) < .4 && apart(bodies.z, first[1]) < .4, 'back at the start one is on the same water again');
  const [leg] = waves.last[0].bodies;
  near(Math.hypot(leg.x, leg.z), 0, .02, 'the leg stands in the middle of a window that rests'); near(leg.y, -.1, .001, 'and its middle is as deep as it is');
  near(new V(0, 1, 0).applyQuaternion(leg.turn).y, -1, 1e-4, 'and upright');
  assert.equal(waves.last[1], null, 'one on foot has no use for the wide window');
}

// What draws the water finds the leg where it stands, from wherever it measures
{
  const bodies = new WaterBodies(), waves = heard(), w = water([.4, 0, .1], true), foot = new V(.2, -.5, .84).normalize().multiplyScalar(R), up = foot.clone().normalize();
  const beside = new V(1, 0, 0).projectOnPlane(up).normalize();
  for (let i = 0; i < 90; i++) {
    bodies.begin(planet, dt); const leg = foot.clone().addScaledVector(beside, 3 + i * .03);
    bodies.limb('leg', w, leg.clone().addScaledVector(up, .3), leg.clone().addScaledVector(up, -.3), .06);
    bodies.end(waves, { centre: { at: foot, speed: new V(), water: w } });
  }
  const leg = foot.clone().addScaledVector(beside, 3 + 89 * .03), { middle, bodies: [seen] } = waves.last[0], e = new THREE.Vector4(), n = e.clone(), at = e.clone(), on = e.clone(), run = e.clone();
  for (const off of [[0, 0, 0], [140, -60, 25], [-900, 400, 300]]) {
    const origin = foot.clone().add(new V(...off)), rel = leg.clone().sub(origin);
    bodies.seenFrom(origin, e, n, at, on, run);
    const x = rel.dot(new V(e.x, e.y, e.z)), z = rel.dot(new V(n.x, n.y, n.z));
    assert.ok(apart(x + e.w, middle[0] + seen.x) < .02 && apart(z + n.w, middle[1] + seen.z) < .02, 'the same place on the wrapped plane');
    near(x - at.x, seen.x, .02, 'and as far from the middle of the window');
  }
  near(on.x, 1, 1e-6, 'the window has faded in'); assert.equal(bodies.river, true, 'and lies on a river');
  assert.ok(Math.hypot(run.x, run.y) > 0, 'whose froth goes with the stream');
}

// A window goes on for a while when nobody is in it any more, and then no longer
{
  const bodies = new WaterBodies(), waves = heard(), w = water(), foot = new V(0, 0, R), who = { at: foot, speed: new V(), water: w };
  bodies.begin(planet, dt); bodies.end(waves, { centre: who });
  let went = 0; for (let i = 0; i < 60 * 14; i++) { bodies.begin(planet, dt); bodies.end(waves, {}); if (bodies.live) went++; }
  assert.ok(went > 60 * 5 && went < 60 * 12, `the rings run out (${went / 60} s)`); assert.equal(bodies.live, false, 'and then it costs nothing');
  bodies.begin({ id: 'elsewhere' }, dt); bodies.end(waves, {}); assert.equal(bodies.live, false, 'nor does another world know of it');
}

// Put down a few steps off, one does not bring the old waves along; a fast car on a slow machine does
{
  const bodies = new WaterBodies(), waves = heard(), w = water(), at = new V(0, 0, R), who = { at, speed: new V(), water: w }, go = (x, t = dt) => { at.set(x, 0, R).setLength(R); bodies.begin(planet, t); bodies.end(waves, { centre: who }); };
  for (let i = 0; i < 20; i++) go(i * .02);
  assert.equal(waves.forgot, 1); go(14); assert.equal(waves.forgot, 2, 'the water there is still');
  for (let i = 1; i < 20; i++) go(14 + i * 1.6, .1);
  assert.equal(waves.forgot, 2, 'driving is not that');
}

// A car is in both windows, a hull in the wide one alone
{
  const bodies = new WaterBodies(), waves = heard(), w = water(), at = new V(R, 0, 0), who = { at, speed: new V(4, 0, 0), water: w };
  for (let i = 0; i < 40; i++) {
    bodies.begin(planet, dt);
    bodies.add('tub', w, { at, turn: new Q(), half: [1, .3, 2], round: .3, big: true }); bodies.add('hull', w, { at, turn: new Q(), half: [3, 1, 5], round: .5, big: true, wide: true });
    bodies.end(waves, { centre: who, vehicle: who });
  }
  assert.deepEqual([waves.last[0].bodies.length, waves.last[1].bodies.length], [1, 2]);
  assert.ok(Math.abs(waves.last[1].middle[0]) <= RIPPLE_WRAP && RIPPLE_SIZES[1] > RIPPLE_SIZES[0]);
}

// Slices of a hull reach from its keel to over the water, where it is under it
{
  const nx = 9, nz = 21, step = 1, minY = new Float32Array(nx * nz).fill(Infinity);
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) { const a = (x - 4) / 4, b = (z - 10) / 10; if (a * a + b * b < 1) minY[z * nx + x] = -2.4 + 2 * (a * a + b * b); }
  const cut = hullSlices({ minX: -4, minZ: -10, step, nx, nz, minY }, -.65);
  assert.ok(cut.length >= 6 && cut.length <= 13, `${cut.length} slices`);
  for (const s of cut) { const low = s.y - s.half[1] - s.round; assert.ok(low > -2.6 && low < -.3 && Math.abs(s.x) < .6, 'they lie on the keel'); }
  assert.ok(cut[Math.floor(cut.length / 2)].half[0] > cut[0].half[0], 'and are widest amidships');
  assert.deepEqual(hullSlices(null, 0), []);
}

// A drop is gone where it meets the water again
{
  registerWebGPUPort('water-spray', () => {});
  const spray = new WaterSpray(new THREE.Scene()), at = new V(0, R, 0), up = new V(0, 1, 0), gravity = 9.81;
  spray.begin(planet, dt, at); spray.burst(at, new V(3, -1, 0), .1, 400, { gravity, clumps: 0, mist: 0 });
  let high = 0;
  for (let n = 0; n < 400; n++) {
    const k = 4 * n, t = spray.look[k], held = spray.go[k + 3], rise = spray.go[k + 1], y = -gravity / held * t + (rise + gravity / held) * (1 - Math.exp(-held * t)) / held;
    assert.ok(t > 0 && t < 3, `it is in the air for ${t} s`); if (rise > .5) near(y, 0, .02, 'it comes down on the water'); high = Math.max(high, rise);
  }
  assert.ok(high > 1 && high < 6, `and none goes up like a shot (${high} m/s)`);
  const drip = spray.next; spray.burstless(at.clone().addScaledVector(up, .8), new V(), .004, .8, gravity); near(spray.look[4 * drip], Math.sqrt(2 * .8 / gravity), .08, 'one that falls off a knee takes as long as it takes');
  assert.equal(DROP, 0);
}
console.log('water stir: ok');
