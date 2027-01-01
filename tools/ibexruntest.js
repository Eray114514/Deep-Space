// IBEX on real ground, from asking for it to sending it back: node tools/ibexruntest.js [-v]
// Nothing is drawn. The hoist is a stand-in that flies what it is given; everything else is the game's.
import assert from 'node:assert/strict';
import * as THREE from 'three';
globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { Planet } = await import('../src/planet.js');
const { canonicalHomeBody } = await import('./canonical-planet-fixture.js');
const { WalkControls, keys } = await import('../src/controls.js');
const { IbexRun, trickWords } = await import('../src/surface/ibex/run.js');
const { Outings } = await import('../src/surface/outings.js');

const V = THREE.Vector3, loud = process.argv.includes('-v'), say = (...a) => loud && console.log(...a), DEG = 57.2958;
const { spec, tuning } = canonicalHomeBody(), planet = new Planet({ ...spec, tuning, posUniv: new V(), deferRoots: true });
globalThis.document ??= { addEventListener() {}, createElement: () => ({ getContext: () => null, style: {} }), body: { classList: { contains: () => false } } };
const walk = new WalkControls({ addEventListener() {}, requestPointerLock() {} });

class Hoist {
  constructor() { this.ready = true; this.where = 'orbit'; this.flight = null; this.pose = { hoist: { position: new V(), quaternion: new THREE.Quaternion() }, over: false }; this.jobs = []; }
  get free() { return !this.flight && !this.taken; }
  pad(patch) { const p = { planet: patch.planet, origin: patch.origin.clone(), turn: patch.turn.clone(), base: patch.base }; p.back = p.turn.clone().invert(); p.toLocal = (a, out) => out.copy(a).applyQuaternion(p.turn).add(p.origin); p.toPatch = (a, out) => out.copy(a).sub(p.origin).applyQuaternion(p.back); return p; }
  lend(job) { if (!this.free) return null; this.pose.over = false; this.jobs.push(job); return this.flight = { kind: 'job', t: 0, pad: job.pad, g: job.g, way: { from: { x: .6, z: -.8 }, off: { x: -.8, z: -.6 }, high: 1, at: 0 }, job }; }
  drops() { this.flight = null; } stirs() {} load() { return Promise.resolve(); }
  update(dt) { const { flight } = this; if (!flight) return; flight.job.fly(dt, flight, this.pose); if (this.pose.over) { this.flight = null; flight.job.done(); } }
}
const heard = [], sfx = { play: (name) => heard.push(name), loop() {}, prewarm() {} }, audio = { sfx, cue: (name) => heard.push(name) }, pool = new Hoist(), nav = { pos: new V() }, laid = [];
const tracks = { setPlanet() {}, rut: (r) => { laid.push({ ...r, from: r.from.clone(), way: r.way.clone() }); return r.mark ?? { n: laid.length }; } };
const bike = new IbexRun({ scene: { add() {} }, walk, audio, pool, ship: () => null, cut: () => heard.push('cut'), tracks });
// what is drawn of it
const vec = () => ({ value: new THREE.Vector4() }), landed = []; let blown = 0;
bike.bike = { root: new THREE.Object3D(), engines: [{ burn: 0 }, { burn: 0 }], noses: [{ burn: 0 }, { burn: 0 }], setDetail() {}, setEnvironment() {}, pose(p) { this.last = p; }, blow(dt, thrust) { blown = Math.max(blown, thrust.y); }, uniforms: { uDust: vec(), uWet: { value: 0 }, uUp: { value: new V() }, uLampHigh: vec(), uLampLow: vec(), uGlowA: { value: new V() } } };
bike.fx = { land: (r, hard) => landed.push(hard), relay() {}, raises() {}, clear() {}, update() {}, puffs: {}, clods: {}, rear: [], nose: [], rush: { mesh: {} } }; bike.fromWorld = new THREE.Quaternion(); bike.ready = true; bike.loading = Promise.resolve();

const DT = 1 / 60, ctx = { state: 'walk', paused: false, nav, night: 0, air: 1, rain: 0, environment: null, intensity: 1, zoom: 1, light: null, front: false };
const outings = new Outings(); outings.add('bike', bike, { keys: 'bike', about: () => ({}), call: () => bike.call() });
const eyeAt = new V(), eyeQ = new THREE.Quaternion(), frameAt = new V(), frameQ = new THREE.Quaternion(), seen = {}; let first = true, clock = 0, stage = null; const mark = () => { Object.assign(seen, { step: 0, turn: 0, slip: 0, spun: 0 }); }; mark();
const hold = (...codes) => { for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'MouseRight']) keys[c] = codes.includes(c); };
function frame(jumps) {
  clock += DT; if (!outings.carry(DT, keys, true)) walk.update(DT); pool.update(DT); bike.update(DT, ctx); outings.tell();
  const speed = eyeAt.distanceTo(walk.posLocal) / DT, turn = eyeQ.angleTo(walk.quat), at = bike.where === 'orbit' || bike.work?.kind === 'bring' && !bike.work.t ? null : bike.ground.toLocal(bike.shown.at, new V()), q = !at ? null : bike.ground.turn.clone().multiply(bike.shown.turn), tell = `${stage ?? 'foot'}>${bike.stage ?? 'foot'} ${bike.t.toFixed(2)}`;
  if (!first && !jumps) {
    // neither the eye nor the bicycle ever jumps
    const off = Math.abs(speed - (seen.speed ?? speed)); if (off > seen.step) { seen.step = off; seen.when = tell; } if (turn > seen.turn) { seen.turn = turn; seen.turned = tell; }
    if (at && seen.had) { const v = at.clone().sub(frameAt).divideScalar(DT), slip = v.clone().sub(seen.v ?? v).length(), spun = frameQ.angleTo(q); if (slip > seen.slip) { seen.slip = slip; seen.slipped = tell; } if (spun > seen.spun) { seen.spun = spun; seen.spunAt = tell; } seen.v = v; } else seen.v = undefined;
  } else seen.v = undefined;
  seen.had = !!at; if (at) { frameAt.copy(at); frameQ.copy(q); } seen.speed = first ? undefined : speed; first = false; stage = bike.stage; eyeAt.copy(walk.posLocal); eyeQ.copy(walk.quat); assert.ok(Number.isFinite(walk.posLocal.x + walk.quat.x + bike.shown.at.x + bike.shown.turn.x), `all is somewhere: ${tell}`);
}
const until = (what, most, name, each) => { const from = clock; mark(); while (!what()) { frame(); each?.(); assert.ok(clock - from < most, `${name}: not within ${most} s (${bike.where} ${bike.stage} ${bike.t.toFixed(1)})`); } const took = clock - from; say(name.padEnd(28), took.toFixed(1) + ' s | eye', seen.step.toFixed(2), seen.when, '| turned', (seen.turn * DEG).toFixed(1), seen.turned, '| bike', seen.slip.toFixed(2), seen.slipped, (seen.spun * DEG).toFixed(1), seen.spunAt); return { ...seen, took }; };
const wait = (seconds) => { for (let i = 0; i < seconds * 60; i++) frame(); };
const stand = (dir, way = new V(.3, .2, .9)) => { const d = dir.clone().normalize(); walk.enter(planet, d.clone().multiplyScalar(walk.eyeRadiusAt(planet, d)), way); first = true; };

// ---- not on the sea; and everywhere else ----------------------------------------------------
const MEADOW = new V(.12398, -.681896, -.720865).normalize(), PEAK = new V(.157467, -.896439, -.414248).normalize();
stand(MEADOW); assert.ok(bike.about().can); walk.swimming = true; assert.equal(bike.about().why, 'bike.no.ground'); walk.swimming = false;

for (const [name, place] of [['a meadow', MEADOW], ['the snow', PEAK]]) {
  // ---- brought ---------------------------------------------------------------------------------
  stand(place); wait(.7); pool.taken = true; const way = new V(0, 0, -1).applyQuaternion(walk.quat); bike.call(); assert.equal(bike.due, 'bring'); assert.equal(bike.hint((k) => k), 'bike.busy'); wait(.3); assert.equal(bike.where, 'orbit'); pool.taken = false; frame(); assert.equal(bike.where, 'slung');
  const far = bike.distance(), off = bike.spot(planet).clone().sub(walk.posLocal); assert.ok(far > 4 && far < 27, `set down ${far.toFixed(1)} m off`); say(name, 'set down', far.toFixed(1), 'm off,', (off.normalize().angleTo(way) * DEG).toFixed(0), 'deg from the way they look');
  let low = Infinity; const wheels = () => { const { ground, shown } = bike; for (const z of [-.62, .62]) { const p = new V(0, 0, z).applyQuaternion(shown.turn).add(shown.at); low = Math.min(low, p.y - ground.height(p.x, p.z)); } };
  const come = until(() => bike.where === 'ground', 20, `brought to ${name}`, wheels); assert.ok(low > -.12, `never in the ground: ${low.toFixed(3)}`); void come;
  const down = until(() => !bike.moves && !pool.flight, 20, 'it lies, and the hoist is gone'); assert.ok(down.slip < 9, `it does not jump: ${down.slip.toFixed(1)} m/s ${down.slipped}`); assert.ok(bike.tilt < -.6, 'it lies'); assert.equal(bike.use(), false, 'too far to take');

  // ---- taken up, from all sides -----------------------------------------------------------------
  const beside = (x, z) => { const at = new V(x, 0, z).applyQuaternion(bike.ride.see.turn).add(bike.ride.see.at), dir = bike.ground.toLocal(at, new V()).normalize(); stand(dir, new V(0, 0, -1).applyQuaternion(bike.ground.turn)); };
  for (const [x, z] of [[-1.3, .3], [1.6, .1], [.1, 1.9], [-.2, -2]]) {
    beside(x, z); assert.ok(bike.near(), `at hand: ${bike.distance().toFixed(2)} m`); assert.equal(bike.prompt((k) => k), 'bike.promptOn'); assert.ok(outings.use()); assert.equal(bike.stage, 'walk'); assert.equal(outings.aboard, false); const walked = until(() => bike.stage === 'on', 7, `walked round (${x}, ${z})`); assert.ok(!keys.KeyW, 'their keys are their own again'); assert.ok(walked.slip < 6, `it stands up smoothly: ${walked.slip.toFixed(1)}`);
    const on = until(() => bike.stage === 'ride', 3, 'got on'); assert.ok(on.step < 5 && on.turn < .11, `smoothly: ${on.step.toFixed(2)} m/s ${on.when}, ${(on.turn * DEG).toFixed(1)} deg ${on.turned}`); assert.ok(on.slip < 2.5, `the bicycle too: ${on.slip.toFixed(2)} ${on.slipped}`);
    mark(); wait(1.5); assert.ok(bike.ride.speed < .1, 'it waits for who rides'); assert.ok(!bike.eye.first, 'seen from behind'); assert.ok(seen.turn < .12 && seen.step < 6, `out of the helmet smoothly: ${seen.step.toFixed(2)} ${seen.when}, ${(seen.turn * DEG).toFixed(1)} ${seen.turned}`); assert.ok(outings.view() && bike.eye.first); wait(1); assert.ok(outings.view()); wait(1);
    assert.ok(outings.use()); const left = until(() => !bike.stage, 4, 'got off'); assert.ok(left.step < 6 && left.turn < .13, `smoothly: ${left.step.toFixed(2)} m/s ${left.when}, ${(left.turn * DEG).toFixed(1)} deg ${left.turned}`); assert.ok(bike.distance() < 2.4, 'beside it');
    mark(); wait(.5); assert.ok(seen.step < 2.5 && seen.turn < .08 && seen.slip < 3, `and nothing jumps after: ${seen.step.toFixed(2)} ${(seen.turn * DEG).toFixed(1)} ${seen.slip.toFixed(2)} ${seen.slipped}`); assert.ok(bike.tilt < -.6, 'laid down');
  }
  // ---- ridden ----------------------------------------------------------------------------------
  beside(-1, .2); outings.use(); until(() => bike.stage === 'ride', 9, 'on again'); laid.length = 0; let most = 0, air = 0, best = 0; const went = clock; mark(); const lays = bike.ground.origin.clone(); let relaid = 0;
  while (clock - went < 26) { const t = clock - went; hold('KeyW', ...(t % 5 > 3 ? ['MouseRight'] : []), ...(t % 4 < 1 ? [t % 8 < 4 ? 'KeyA' : 'KeyD'] : []), ...(t % 6 > 4.4 && t % 6 < 5 ? ['Space'] : [])); frame(); most = Math.max(most, bike.ride.speed); if (!bike.ride.grounded) air += DT; best = Math.max(best, bike.eye.rush); if (!lays.equals(bike.ground.origin)) { relaid++; lays.copy(bike.ground.origin); } }
  hold(); say('ridden: most', most.toFixed(1), 'm/s, in the air', air.toFixed(1), 's, laid anew', relaid, '| eye', seen.step.toFixed(2), seen.when, (seen.turn * DEG).toFixed(1), seen.turned, '| ruts', laid.length); assert.ok(most > 8, 'it goes'); assert.ok(seen.step < 24, `the eye jumped by ${seen.step.toFixed(1)} m/s ${seen.when}`); assert.ok(seen.turn < .3, `the eye turned by ${(seen.turn * DEG).toFixed(1)} deg in a frame`); assert.ok(laid.length > 20, 'it leaves its mark'); assert.ok(relaid > 0, 'over more than one piece of ground');
  hold('KeyS'); until(() => bike.ride.speed < .3 && bike.ride.grounded && !bike.ride.down, 24, 'stopped'); hold();

  // ---- lifted, and looked round from there ------------------------------------------------------
  if (bike.haul()) {
    until(() => bike.stage === 'haul', 12, 'it comes'); assert.equal(outings.use(), true, 'no stepping off in the air'); assert.ok(!bike.view() && bike.eye.first); let least = Infinity, high = walk.posLocal.length();
    const up = until(() => bike.stage === 'ride', 130, 'lifted', () => { const { ground, work } = bike; if (work && work.t > work.when.taut + 1.5 && work.t < work.when.there) { const at = ground.toLocal(bike.shown.at, new V()); least = Math.min(least, at.length() - planet.surfaceRadius(at.normalize())); } });
    say('over the ground', least.toFixed(2)); assert.ok(least > .4, `over the ground: ${least.toFixed(2)} m`); assert.ok(up.turn < .14, `the eye turned by ${(up.turn * DEG).toFixed(1)} deg, ${up.turned}`); assert.ok(up.step < 9, `the eye jumped by ${up.step.toFixed(1)} m/s, ${up.when}`); assert.ok(up.slip < 9, `the bicycle by ${up.slip.toFixed(1)}, ${up.slipped}`); assert.ok(walk.posLocal.length() > high + 8, 'higher up'); wait(2); assert.ok(bike.ride.speed < 1 && bike.ride.grounded, 'and it waits there');
    hold('KeyW'); wait(8); hold('KeyS'); until(() => bike.ride.speed < .3 && bike.ride.grounded && !bike.ride.down, 24, 'down again'); hold(); if (bike.haul()) { until(() => bike.mayJump, 40, 'may be skipped'); hold('Space'); let dark = 0; until(() => bike.stage === 'ride', 14, 'skipped', () => { hold(); dark = Math.max(dark, bike.black); }); assert.ok(heard.includes('cut') && dark > .98); wait(1.5); assert.equal(bike.black, 0, 'light again'); }
  } else say('nothing higher by', name);
  // ---- left lying, it is fetched --------------------------------------------------------------
  until(() => !pool.flight, 20, 'the hoist goes'); assert.ok(outings.use()); until(() => !bike.stage, 9, 'off'); stand(bike.ground.toLocal(new V(0, 0, 70), new V())); until(() => bike.where === 'orbit', 40, 'fetched'); assert.equal(bike.spot(planet), null); assert.equal(outings.aboard, false);
}
assert.equal(trickWords((k, v) => (v ? `${k}:${v.what ?? v.n ?? ''}` : k), { over: 1, turns: 0, tricks: [], air: 1.4 }), 'bike.trick:bike.backflip:1');
console.log('ibex run: ok'); process.exit(0);
