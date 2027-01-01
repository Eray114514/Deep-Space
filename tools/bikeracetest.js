// A race on IBEX from asking for it to the book it is kept in: node tools/bikeracetest.js [-v]
// The courses and those who ride them by themselves are ibexracetest.js; this is the race that
// the game runs (src/surface/race/race.js) with the bicycle under it in place of the board.
// Nothing is drawn. The hoist is a stand-in that flies what it is given; everything else is the game's.
import assert from 'node:assert/strict';
import * as THREE from 'three';
globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { Planet } = await import('../src/planet.js'), { canonicalHomeBody } = await import('./canonical-planet-fixture.js'), { WalkControls, keys } = await import('../src/controls.js');
const { IbexRun } = await import('../src/surface/ibex/run.js'), { bikeRace } = await import('../src/surface/ibex/race-item.js'), { BoardRace } = await import('../src/surface/race/race.js');
const { gripAt } = await import('../src/surface/ibex/race-dummy.js'), { Planner } = await import('../src/surface/race/planner.js'), { Records } = await import('../src/surface/race/records.js'), { Outings } = await import('../src/surface/outings.js'), { racePilot } = await import('./race-pilot.js');

const V = THREE.Vector3, loud = process.argv.includes('-v'), say = (...a) => loud && console.log(...a), began = performance.now(), DT = 1 / 60;
// (the planets first: with a page about, they would paint their ground)
const worlds = Object.fromEntries(['planet-0', 'planet-1-moon-0'].map((bodyId) => { const { spec, tuning } = canonicalHomeBody({ bodyId }); return [bodyId, new Planet({ ...spec, tuning, posUniv: new V(), deferRoots: true })]; }));
globalThis.document ??= { addEventListener() {}, createElement: () => ({ getContext: () => null, style: {} }), body: { classList: { contains: () => false } } };
const walk = new WalkControls({ addEventListener() {}, requestPointerLock() {} });
class Hoist {
  constructor() { this.ready = true; this.where = 'orbit'; this.flight = null; this.pose = { hoist: { position: new V(), quaternion: new THREE.Quaternion() }, over: false }; }
  get free() { return !this.flight; }
  pad(patch) { const p = { planet: patch.planet, origin: patch.origin.clone(), turn: patch.turn.clone(), base: patch.base }; p.back = p.turn.clone().invert(); p.toLocal = (a, out) => out.copy(a).applyQuaternion(p.turn).add(p.origin); p.toPatch = (a, out) => out.copy(a).sub(p.origin).applyQuaternion(p.back); return p; }
  lend(job) { if (!this.free) return null; this.pose.over = false; return this.flight = { kind: 'job', t: 0, pad: job.pad, g: job.g, way: { from: { x: .6, z: -.8 }, off: { x: -.8, z: -.6 }, high: 1, at: 0 }, job }; }
  drops() { this.flight = null; } stirs() {} load() { return Promise.resolve(); }
  update(dt) { const { flight } = this; if (!flight) return; flight.job.fly(dt, flight, this.pose); if (this.pose.over) { this.flight = null; flight.job.done(); } }
}
const sfx = { play() {}, loop() {}, prewarm() {} }, audio = { sfx, cue() {} }, nav = { pos: new V() }, vec = () => ({ value: new THREE.Vector4() }), store = { kept: {}, getItem(k) { return this.kept[k] ?? null; }, setItem(k, v) { this.kept[k] = v; } }, records = new Records(store);
const ctx = { state: 'walk', paused: false, nav, night: 0, air: 1, rain: 0, environment: null, intensity: 1, zoom: 1, light: null, front: false };

/** On a world of the home system, from foot to the last gate and back to the start. */
async function rides(bodyId, near, bold) {
  const planet = worlds[bodyId], pool = new Hoist(), keyOf = () => `0,0,0/${bodyId}`;
  const bike = new IbexRun({ scene: { add() {} }, walk, audio, pool, ship: () => null, cut() {}, tracks: { setPlanet() {}, rut: (r) => r.mark ?? {} } });
  bike.bike = { root: new THREE.Object3D(), engines: [{ burn: 0 }, { burn: 0 }], noses: [{ burn: 0 }, { burn: 0 }], setDetail() {}, setEnvironment() {}, pose() {}, blow() {}, uniforms: { uDust: vec(), uWet: { value: 0 }, uUp: { value: new V() }, uLampHigh: vec(), uLampLow: vec(), uGlow: vec(), uGlowA: vec(), uGlowB: vec(), uCount: { value: 0 } } };
  bike.fx = { land() {}, relay() {}, raises() {}, clear() {}, update() {}, puffs: {}, clods: {}, rear: [], nose: [], rush: { mesh: {} } }; bike.fromWorld = new THREE.Quaternion(); bike.ready = true; bike.loading = Promise.resolve();
  const race = new BoardRace({ run: bike, kit: bikeRace, planner: new Planner({ keyOf, kit: bikeRace, ridden: (p) => records.on(keyOf(p), 'bike') }), records, keyOf, nameOf: () => bodyId, audio }), told = []; race.onFinish((r) => told.push(r));
  const outings = new Outings(); outings.add('bike', bike, { keys: 'bike', about: () => ({}), call: () => bike.call() }); let clock = 0;
  const frame = (codes = []) => { for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'MouseRight']) keys[c] = codes.includes(c); clock += DT; if (!outings.carry(DT, keys, true)) walk.update(DT); pool.update(DT); bike.update(DT, ctx); outings.tell(); assert.ok(Number.isFinite(walk.posLocal.x + walk.quat.x), 'somewhere'); };
  const until = (what, most, name, codes = () => []) => { const from = clock; while (!what()) { frame(codes()); assert.ok(clock - from < most, `${bodyId}: ${name}: not within ${most} s (${race.state}, ${bike.stage})`); } say(name.padEnd(26), (clock - from).toFixed(1), 's'); return clock - from; };
  const local = (dir) => { const d = dir.clone().normalize(); return d.multiplyScalar(walk.eyeRadiusAt(planet, d)); }, key = (k) => k;

  walk.enter(planet, local(new V(...near)), new V(.3, .2, .9)); assert.equal(race.begin(), false, 'not on foot'); for (let i = 0; i < 30; i++) frame();
  bike.call(); until(() => bike.where === 'ground' && !pool.flight && !bike.held, 60, 'the bicycle is brought');
  { const at = bike.spot(planet).clone(), side = new V(1, 0, 0).applyQuaternion(bike.ground.turn.clone().multiply(bike.ride.see.turn)).multiplyScalar(-.9); walk.enter(planet, local(at.add(side)), new V(.3, .2, .9)); for (let i = 0; i < 10; i++) frame(); }
  assert.ok(bike.near(), `${bodyId}: beside it (${bike.distance().toFixed(1)} m)`); bike.use(); until(() => bike.stage === 'ride', 8, 'in the saddle'); const had = { fills: bike.ride.fills, power: bike.ride.power };

  assert.deepEqual(race.call(key), { key: 'G', say: 'race.begin' }); assert.ok(race.press()); const from = performance.now(); while (race.seeking) await new Promise((r) => setTimeout(r, 5)); say('looked for'.padEnd(26), (performance.now() - from).toFixed(0), 'ms', race.course?.kind, race.course?.long?.toFixed(0), 'm');
  assert.ok(race.on, `${bodyId}: there is a race`); until(() => race.state === 'ready', 90, 'to the start', () => (bike.mayJump ? ['Space'] : [])); const { chart } = race.course, at = () => chart.fromLocal(bike.ground.toLocal(bike.ride.pos, new V()), new V());
  assert.ok(Math.hypot(at().x - race.course.start.x, at().z - race.course.start.z) < 1.5, `in the middle of the line: ${Math.hypot(at().x - race.course.start.x, at().z - race.course.start.z).toFixed(2)}`); assert.equal(race.rivals.length, 4); assert.ok(race.rivals.every((r) => r.ride.crank !== undefined || r.constructor.name === 'BikeDummy'), 'they ride bicycles too');
  assert.ok(Math.abs(bike.ride.charge - bikeRace.PACE.first) < .12, `what one starts with: ${bike.ride.charge}`); const stood = at();
  until(() => race.state === 'run', 9, 'three, two, one', () => ['KeyW']); assert.ok(at().distanceTo(stood) < .8, `held till then: ${at().distanceTo(stood).toFixed(2)} m`);

  // (it turns as hard as the tyres hold there, which on a small world is not much)
  const pilot = racePilot(race, { bold, pull: .5 * gripAt(race.course.g), turns: false, lead: .3 }); let high = 0, said = 0; const ran = until(() => race.state === 'done', 260, 'ridden down', () => { high = Math.max(high, race.over(bike.ride.pos.x, bike.ride.pos.z)); if (loud && race.t > said) { said += 5; const { ride } = bike, { me } = race, p = at(), on = race.course.line; say(race.t.toFixed(0).padStart(4), `gate ${me.gate} at ${me.s.toFixed(0)} m, ${on.across(p.x, p.z, on.near(p.x, p.z)).toFixed(1)} off, ${ride.speed.toFixed(1)} m/s`, ride.down ? 'down' : ride.grounded ? '' : 'in the air', `tank ${ride.charge.toFixed(2)}`); } return pilot(); }), { result } = race;
  assert.ok(Math.abs(result.time - result.missed * bikeRace.MISSED - ran) < .1, `${result.time} told, ${ran.toFixed(2)} ridden`); until(() => race.result.settled, 60, 'all are down'); say('g', race.course.g.toFixed(2), 'medal', result.medal, 'place', race.me.place, 'missed', result.missed, 'points', result.tricks, 'ramps', race.course.chart.ramps.length, 'stood on', high.toFixed(2));
  assert.equal(told.length, 1); assert.equal(told[0].sport, 'bike'); assert.equal(told[0].of, 5); assert.ok(told[0].place >= 1 && told[0].place <= 5); assert.ok(result.missed < race.course.gates.length / 2, `${result.missed} gates of ${race.course.gates.length} missed`);
  // kept as the bicycle's, and the board's book knows nothing of it
  const id = race.course.id; assert.equal(records.of(keyOf(), id, 'bike').time, result.time); assert.equal(records.of(keyOf(), id), null); assert.equal(records.on(keyOf()).length, 0); assert.equal(records.on(keyOf(), 'bike').length, 1); assert.equal(records.level(), null); assert.ok(records.level('bike') > 0);
  assert.ok(bike.haul()); until(() => race.state === 'run', 9, 'from the top again'); race.press(); assert.equal(race.prompt(key), 'race.promptLeave'); race.press(); assert.equal(race.state, 'idle'); assert.deepEqual({ fills: bike.ride.fills, power: bike.ride.power }, had, 'its own jets again');
  for (let i = 0; i < 60; i++) frame(); return race;
}
await rides('planet-0', [.12398, -.681896, -.720865], .4);
await rides('planet-1-moon-0', [.222404, .974954, -.000204], .35);
console.log(`bike race: ok (${((performance.now() - began) / 1000).toFixed(1)} s)`);
