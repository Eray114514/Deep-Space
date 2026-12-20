import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { ShipHUD } from '../src/ship-hud.js';
import { FlightAudio } from '../src/audio.js';
import { portGiantVolume } from '../src/webgpu/world/materials/giant-volume-wgsl.js';
import { temporalShader } from '../src/webgpu/world/temporal-material.js';
import { BOLT_ROWS, BOLT_STEPS, BOLT_RUNS } from '../src/giant-lightning.js';
import { GiantInterior } from '../src/giant-interior.js';
import { POLAR_SPIN } from '../src/giant-weather.js';
import { GiantEnvironment } from '../src/giant-environment.js';
import { GiantOcclusion, giantApproachRange, prepareGiantVolume, updateGiantVolume } from '../src/giant-volume.js';
import { GasGiant } from '../src/gas-giant-webgl.js';
import { captureWorldPublication } from '../src/world-publication.js';
import { SAVES_ENABLED } from '../src/game-save.js';

// Material preparation must lead first light even on a fast approach.
const firstLight = 3.2e6;
assert.equal(giantApproachRange(1e6, -32000), firstLight + 90000);
assert.equal(giantApproachRange(1e6, 32000), firstLight + 5 * 32000);
assert.equal(giantApproachRange(1e6, 1e8), firstLight + 540000);

const makeBody = (type, radius) => new GasGiant({ seed: type, type, name: type,
  radius, posUniv: new Vector3(), equilibriumK: 170 });
const gas = makeBody('gasGiant', 1700000), ice = makeBody('iceGiant', 990000);
assert.equal(gas.mesh.geometry, ice.haze.geometry);
assert.equal(ice.mesh.scale.x, ice.R);
assert.equal(gas.hazeMaterial.uniforms.uShellScale.value, gas.haze.scale.x);
// The pole has no preferred longitude. A polar wall must lift above the
// eye, and the supporting wind must be tangent and continuous even where
// the nearest circumpolar cyclone changes.
for (const body of [gas, ice]) {
  const { weather } = body.environment;
  for (const pole of [-1, 1]) {
    const cap = {}, rim = {};
    const low = weather.sample(0, pole, 0, cap);
    const high = weather.sample(.042, pole * Math.sqrt(1 - .042 ** 2), 0, rim);
    assert.ok(cap.eye > .98 && rim.wall > .94 && high - low > .006);
    assert.ok(cap.wind.length() < 1e-8);
    const { profile, drift } = weather;
    const jet = pole * profile.x + 1.18 * Math.sin(9 * pole + profile.y) + profile.y;
    assert.ok(Math.abs(cap.shear - (.83 * Math.cos(jet) + .5 * POLAR_SPIN * pole)) < 1e-8);
    const count = 6 + pole + (Math.sin(profile.y + pole) >= 0 ? 1 : 0);
    const turn = 2 * Math.PI / count;
    const phase = profile.y + .26 * drift.w;
    const at = (theta, out) => {
      const v = new Vector3(.166 * Math.cos(theta), pole * Math.sqrt(1 - .166 ** 2), .166 * Math.sin(theta));
      const level = weather.sample(v.x, v.y, v.z, out);
      assert.ok(Math.abs(out.wind.dot(v)) < 1e-8);
      return level;
    };
    for (let i = 0; i < count; i++) {
      const boundary = phase + (i + .5) * turn;
      assert.ok(Math.abs(at(boundary - 1e-7, rim) - at(boundary + 1e-7, cap)) < 1e-6);
      assert.ok(cap.wind.distanceTo(rim.wind) < 1e-5);
    }
    assert.ok(Math.abs(at(-Math.PI, rim) - at(Math.PI, cap)) < 1e-9);
  }
}

// The return stroke reuses the same connected discharge on both
// backends. Its bounds must include the scattering halo as well.
const storm = new GiantInterior('squall', 1e6);
const replay = new GiantInterior('squall', 1e6);
const observer = new Vector3(0, 0, 870000);
for (let event = 0; event < 12; event++) {
  for (const cell of [storm, replay]) cell.advance(cell.delay + .145, observer);
  assert.ok(storm.flash.w > 0);
  const channel = storm.channel.slice();
  assert.equal(channel.length, BOLT_ROWS * 4);
  assert.deepEqual(channel, replay.channel);
  const trunk = new Set();
  for (let j = 0; j < BOLT_RUNS; j++) {
    const b = j * (BOLT_STEPS + 2) * 4;
    const center = new Vector3().fromArray(channel, b);
    for (let i = 0; i <= BOLT_STEPS; i++) {
      const row = b + 4 * (i + 1);
      const point = new Vector3().fromArray(channel, row);
      assert.ok(point.distanceTo(center) + .149 < channel[b + 3]);
      if (j < 3) trunk.add(point.toArray().join(','));
      else if (i === 0) assert.ok(trunk.has(point.toArray().join(',')));
      if (j && j < 3 && i === 0) assert.deepEqual(channel.slice(row, row + 4), channel.slice(b - 4, b));
      if ((j >= 2 && i === BOLT_STEPS) || (j === 0 && !i)) assert.equal(channel[row + 3], 0);
    }
  }
  storm.advance(.3, observer);
  assert.deepEqual(storm.channel, channel);
}

const near = prepareGiantVolume(gas);
assert.equal(near.material.uniforms.uBolt.value, gas.environment.interior.channel);
assert.equal(near.geometry, gas.mesh.geometry);

// Transparent cloud motion follows the integrated bank, never the proxy
// sphere. Only the temporal variant may reference previous-frame uniforms.
const material = { userData: {}, uniforms: near.material.uniforms };
portGiantVolume(material);
const desc = material.userData.wgslWorld;
const headers = 'var<uniform> frame: Frame; var<uniform> object: ObjectData;\n';
for (const lighting of [false, true]) {
  const full = temporalShader(headers + desc.code, 'vs', true, 0, desc.attributes, false, false, lighting);
  assert.match(full, /MaterialPairData\.current\.uEye - MaterialPairData\.previous\.uEye/);
  assert.match(full, /motionClip\.xy/);
  assert.match(full, /motionSurface\.x/);
  assert.match(full, /@location\(2\) reactive: vec4f/);
  assert.match(full, /vec4f\(motionSurface\.z,0\.0,0\.0,c\.a\)/);
  assert.match(full, /cloudDistance \* MaterialPairData\.current\.uRadius/);
  const preview = temporalShader(headers + desc.pendingCode, 'vs', true, 0, desc.attributes, false, false, lighting);
  assert.doesNotMatch(preview, /motionSurface|motionClip/);
  assert.match(preview, /prior\.xy/);
  assert.match(preview, /@location\(2\) reactive: f32/);
}
assert.equal(near.visible, false);
updateGiantVolume(gas, new Vector3());
assert.equal(near.visible, true);
let disposed = 0;
near.material.addEventListener('dispose', () => disposed++);
// The volume has full weight across the old handoff. Only the order
// relative to the ring changes as we enter its central opening.
for (const h of [1.50, .65, .285, .18, .101, .099, .076, .074, .055, .026, 0, -.2]) {
  updateGiantVolume(gas, new Vector3((1 + h) * gas.R, 0, 0));
  assert.equal(near.visible, true);
  assert.equal(near.material.uniforms.uBlend.value, 1);
  assert.equal(gas.haze.visible, false);
  assert.equal(gas.mesh.visible, false);
  assert.equal(near.renderOrder, h > .1 ? 2.5 : 4);
}
// The volume needs a backing again when the body itself is fading in.
gas.appear = .83;
updateGiantVolume(gas, new Vector3(1.7 * gas.R, 0, 0));
assert.equal(gas.mesh.visible, true);
assert.equal(near.material.uniforms.uBlend.value, .83);
gas.appear = 1;
updateGiantVolume(gas, new Vector3(3.35 * gas.R, 0, 0));
assert.ok(Math.abs(near.material.uniforms.uBlend.value - .5) < 1e-6);
assert.equal(gas.mesh.visible, true);
updateGiantVolume(gas, new Vector3(4.4 * gas.R, 0, 0));
assert.equal(near.visible, false);
assert.equal(gas.volume, near);
updateGiantVolume(gas, new Vector3(5 * gas.R, 0, 0));
assert.equal(near.parent, null);
assert.equal(gas.cloudField, null);
assert.equal(disposed, 1);
const another = prepareGiantVolume(ice);
assert.equal(near.geometry, another.geometry);
for (const key of ['uPattern', 'uCloud']) {
  assert.equal(near.material.uniforms[key].value, another.material.uniforms[key].value);
}
assert.notEqual(near.material.uniforms.uEye, another.material.uniforms.uEye);
gas.dispose();
ice.dispose();
assert.equal(another.parent, null);
assert.equal(disposed, 1);

// Missing faces on other bodies must not block an unrelated publication.
const deferred = () => ({ deferRoots: true, group: { visible: true },
  lod: { roots: [{}] }, waterLod: { roots: [{}] }, waitingForWeather: () => true });
const staging = { planets: [deferred()] }, next = deferred();
const batch = captureWorldPublication(staging, { build: () => staging.planets.push(next) });
assert.equal(next.group.visible, false);
assert.ok(batch.waitingForSurface);
next.lod.roots[0].mesh = {};
next.waterLod.roots[0].mesh = {};
assert.ok(batch.waitingForSurface);
next.waitingForWeather = () => false;
assert.ok(!batch.waitingForSurface);
next.waterLod.roots[0].mesh = null;
assert.ok(batch.waitingForSurface);
batch.abandon();
assert.ok(!batch.waitingForSurface);

const env = new GiantEnvironment('descent', 'gasGiant', 1e6, 170);
const pos = new Vector3(0, 0, 300000);
const velocity = new Vector3(0, 0, -10000);
const hud = Object.create(ShipHUD.prototype);
const elem = () => ({ style: {}, classList: { toggle() {} } });
const label = elem(), arrow = elem(), exit = elem();
hud.course = { children: [label, arrow, exit] };
hud.track = elem();
hud.drive = elem();
const camera = { projectionMatrix: { elements: new Float32Array(16) } };
const drive = { fieldSpeed: 0, stopDistance: 2000, cruise: false, charge: 1 };

const down = env.sample(pos, velocity);
hud.setGiantCourse(down, pos, true);
assert.match(exit.textContent, /正后方.*700 km/);
hud.setFlightPath(true, velocity, camera, drive, false, down.exit);
assert.match(hud.drive.textContent, /1301 km.*3 min/);
hud.setFlightPath(true, new Vector3(0, 0, -5), camera, { ...drive, fieldSpeed: 5, cruise: true }, false, down.exit);
assert.match(hud.drive.textContent, /1301 km.*48 s/);
velocity.negate();
const back = env.sample(pos, velocity);
hud.setFlightPath(true, velocity, camera, drive, false, back.exit);
assert.match(hud.drive.textContent, /701 km.*71 s/);
hud.setGiantCourse(back, pos.clone().negate(), true);
assert.match(exit.textContent, /正前方/);
hud.setGiantCourse(back, pos, false);
assert.equal(exit.textContent, '');
assert.equal(arrow.hidden, true);
hud.setGiantCourse(env.sample(pos.setScalar(0)), pos, true);
assert.match(exit.textContent, /任意方向/);
hud.setFlightPath(true, velocity.setScalar(0), camera, { ...drive, cruise: false }, false, null);
assert.equal(hud.drive.hidden, true);
hud.setGiantCourse(null, pos, true);
assert.equal(hud.course.hidden, true);

// Run the weather mixer with a controlled audio clock. Reduced light must
// not cancel the roll, and a paused or abandoned dive cannot play a late hit.
const audio = Object.create(FlightAudio.prototype);
const sounds = [];
const gain = { setTargetAtTime(v) { this.target = v; } };
Object.assign(audio, {
  ready: true, ctx: { currentTime: 0 },
  rumble: { osc: { frequency: { ...gain } }, amp: { gain } },
  sfx: { loop() {}, play(name, options) { sounds.push({ name, options }); } },
});
const event = { dt: .05, body: { isGasGiant: true }, pressure: .6, distance: 13000, pan: -.85, lightning: .6 };
audio.weather(event);
assert.ok(gain.target > 0 && audio.echoes.length === 1);
audio.paused = true;
for (let i = 0; i < 80; i++) audio.weather(event);
assert.equal(sounds.length, 0);
assert.equal(gain.target, 0);
audio.paused = false;
for (let i = 0; i < 50; i++) audio.weather(event);
assert.equal(sounds.length, 2);
assert.ok(sounds.every(s => s.name === 'thunder' && s.options.pan < 0));
audio.weather({ ...event, lightning: 0 });
audio.weather(event);
audio.weather({ body: null, dt: 1 });
assert.equal(audio.echoes.length, 0);
assert.equal(gain.target, 0);

// Obscure background draws only for the opaque part of the main view.
// Never re-enable a hidden object, disable a light or hide the volume itself.
const occlusion = new GiantOcclusion();
const blend = { value: 1 };
const giant = {
  isGasGiant: true, R: 1e6, group: { visible: true }, posUniv: new Vector3(),
  volume: { visible: true, position: new Vector3(940000, 0, 0),
    material: { visible: true, uniforms: { uBlend: blend } } },
};
const star = { group: { visible: true }, light: { visible: true } };
const other = { group: { visible: true }, posUniv: new Vector3(3e6, 0, 0) };
const universe = { system: { planets: [giant, other], starViews: [star] }, backdropMesh: { visible: false } };
occlusion.begin(universe, giant);
assert.ok(!star.group.visible && !other.group.visible && giant.group.visible && star.light.visible);
occlusion.restore();
assert.ok(star.group.visible && other.group.visible && !universe.backdropMesh.visible);
for (const [radius, weight] of [[950000, 1], [940000, .99]]) {
  giant.volume.position.x = radius;
  blend.value = weight;
  occlusion.begin(universe, giant);
  assert.ok(star.group.visible && other.group.visible);
  occlusion.restore();
}

assert.equal(SAVES_ENABLED, false);
globalThis.location = { search: '?save=1' };
let stored;
globalThis.localStorage = { getItem: () => stored, setItem: (_, value) => { stored = value; } };
const { readSave, writeSave } = await import('../src/game-save.js?giant');
assert.ok(writeSave({ systemId: 'MW-0002', mode: 'giant', bodyId: 'planet-7', local: [0, 0, 0] }));
assert.deepEqual(readSave().local, [0, 0, 0]);
writeSave({ systemId: 'MW-0002', mode: 'giant', bodyId: 'planet-7', local: [null, 0, 0] });
assert.equal(readSave().mode, 'orbit');
writeSave({ systemId: 'MW-0001', mode: 'surface', bodyIndex: 2, dir: [0, 1, 0] });
assert.equal(readSave().bodyIndex, 2);
console.log('PASS: giant flight director, centre, reverse velocity, delayed thunder and opt-in saves');
