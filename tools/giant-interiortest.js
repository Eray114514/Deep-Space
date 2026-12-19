import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { ShipHUD } from '../src/ship-hud.js';
import { FlightAudio } from '../src/audio.js';
import { GiantEnvironment } from '../src/giant-environment.js';
import { SAVES_ENABLED } from '../src/game-save.js';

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
