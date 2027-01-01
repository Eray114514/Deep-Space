// A pair of skis on a real hill, from asking for them to sending them back, by keys and then by a
// controller, and a race on them: node tools/skiruntest.js [-v]
// Nothing is drawn. The hoist is a stand-in that flies what it is given, as in boardruntest.js; everything
// else is the game's. What a board and skis have in common is looked at there.
import assert from 'node:assert/strict';
import * as THREE from 'three';
globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { Planet } = await import('../src/planet.js');
const { canonicalHomeBody } = await import('./canonical-planet-fixture.js');
const { WalkControls, keys } = await import('../src/controls.js');
const { pad } = await import('../src/pad-state.js');
const { BoardRun } = await import('../src/surface/board/run.js');
const { SkiWorn, skiGear } = await import('../src/surface/ski/gear.js');
const { skiRace } = await import('../src/surface/ski/race-item.js');
const { Outings } = await import('../src/surface/outings.js');
const { Planner } = await import('../src/surface/race/planner.js');
const { BoardRace } = await import('../src/surface/race/race.js');
const { Records } = await import('../src/surface/race/records.js');
const { racePilot } = await import('./race-pilot.js');

const V = THREE.Vector3, loud = process.argv.includes('-v'), say = (...a) => loud && console.log(...a), key = (k) => k;
const { spec, tuning } = canonicalHomeBody(), planet = new Planet({ ...spec, tuning, posUniv: new V(), deferRoots: true }), BEST = new V(.157467, -.896439, -.414248).normalize();
globalThis.document ??= { addEventListener() {}, createElement: () => ({ getContext: () => null, style: {} }), body: { classList: { contains: () => false } } };
const walk = new WalkControls({ addEventListener() {}, requestPointerLock() {} });
class Hoist {
  constructor() { this.ready = true; this.where = 'orbit'; this.flight = null; this.pose = { hoist: { position: new V(), quaternion: new THREE.Quaternion() }, thrust: 0, speed: 0, paid: 0, carries: false, winds: 0, height: 0, over: false }; this.jobs = 0; }
  get free() { return !this.flight; }
  pad(patch) { const p = { planet: patch.planet, origin: patch.origin.clone(), turn: patch.turn.clone(), base: patch.base }; p.back = p.turn.clone().invert(); p.toLocal = (a, out) => out.copy(a).applyQuaternion(p.turn).add(p.origin); p.toPatch = (a, out) => out.copy(a).sub(p.origin).applyQuaternion(p.back); return p; }
  lend(job) { if (!this.free) return null; this.pose.over = false; this.jobs++; return this.flight = { kind: 'job', t: 0, pad: job.pad, g: job.g, way: { from: { x: .6, z: -.8 }, off: { x: -.8, z: -.6 }, high: 1, at: 0 }, job }; }
  drops() { this.flight = null; }
  stirs() {}
  load() { return Promise.resolve(); }
  update(dt) { const { flight } = this; if (!flight) return; flight.job.fly(dt, flight, this.pose); if (this.pose.over) { this.flight = null; flight.job.done(); } }
}
const heard = [], audio = { sfx: { play: (name) => heard.push(name), loop() {}, prewarm() {} }, cue: (name) => heard.push(name) }, pool = new Hoist(), nav = { pos: new V() }, laid = [];
const run = new BoardRun({ scene: { add() {} }, walk, audio, pool, gear: skiGear, ship: () => null, slopes: () => [BEST], cut: () => heard.push('cut'), tracks: { setPlanet() {}, rut: (r) => { laid.push({ from: r.from.clone(), wide: r.wide }); return r.mark ?? { n: laid.length }; } } });
const value = (v) => ({ value: v }), four = () => value(new THREE.Vector4()), three = () => value(new V()), thrown = [], node = () => new THREE.Object3D();
const skis = { root: node(), pair: [node(), node()], poles: [node(), node()], jets: [], setDetail() {}, setEnvironment() {}, seat() {}, uniforms: { uDust: four(), uWet: value(0), uUp: three(), uLampHigh: four(), uGlowA: three(), uGlowC: three() } };
const spray = { sheet: { relay() {} }, powder: { relay() {} }, grain: { relay() {} }, update: (dt, s) => thrown.push(s.press) };
run.worn = Object.assign(Object.create(SkiWorn.prototype), { skis, root: skis.root, fire: [], spray, turnOf: 0 }); run.ready = true;
const store = { kept: {}, getItem(k) { return this.kept[k] ?? null; }, setItem(k, v) { this.kept[k] = v; } }, keyOf = () => 'MW-0/planet-0', records = new Records(store);
const race = new BoardRace({ run, kit: skiRace, planner: new Planner({ kit: skiRace, keyOf, known: () => [BEST] }), records, keyOf, nameOf: () => 'home', audio }), told = []; race.onFinish((r) => told.push(r));

const DT = 1 / 60, ctx = { state: 'walk', paused: false, nav, night: 0, air: 1, rain: 0, environment: null, intensity: 1, zoom: 1, light: null, front: false };
const outings = new Outings(); outings.add('ski', run, { keys: 'board', about: () => ({}), call: () => run.call() });
const KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft'], hold = (...codes) => { for (const c of KEYS) keys[c] = codes.includes(c); };
const eye = new V(), look = new THREE.Quaternion(), seen = { step: 0, turn: 0, speed: null }; let clock = 0;
const settle = () => { seen.speed = null; seen.step = seen.turn = 0; };
/** Where each of the four is, in the world: nothing that is not being picked up or stepped into may jump. */
const where = () => run.where === 'orbit' ? null : [...skis.pair, ...skis.poles].map((n) => run.ground.toLocal(n.position.clone().applyQuaternion(run.ride.turn).add(run.ride.at), new V())), gone = { far: 0, when: '' }; let lay = null;
function frame() {
  clock += DT; if (!outings.carry(DT, keys, true)) walk.update(DT); pool.update(DT); run.update(DT, ctx); outings.tell(); pad.context = pad.active && pad.riding ? pad.riding : 'foot';
  const speed = eye.distanceTo(walk.posLocal) / DT; if (seen.speed !== null) { const off = Math.abs(speed - seen.speed), turn = look.angleTo(walk.quat); if (off > seen.step) { seen.step = off; seen.when = `${run.stage} ${run.t.toFixed(2)}`; } if (turn > seen.turn) { seen.turn = turn; seen.turned = `${run.stage} ${run.t.toFixed(2)}`; } }
  seen.speed = seen.speed === null && eye.lengthSq() === 0 ? null : speed; eye.copy(walk.posLocal); look.copy(walk.quat); assert.ok(Number.isFinite(walk.posLocal.x + walk.quat.x), 'the eye is somewhere');
  const now = where(); if (now && lay) now.forEach((p, i) => { const far = p.distanceTo(lay[i]) - run.ride.speed * DT; if (far > gone.far) { gone.far = far; gone.when = `${i < 2 ? 'ski' : 'pole'} ${i & 1}, ${run.where} ${run.stage} ${run.t.toFixed(2)}`; } }); lay = now;
}
const until = (what, most, name, each) => { const from = clock; while (!what()) { frame(); each?.(); assert.ok(clock - from < most, `${name}: not within ${most} s (${run.where} ${run.stage} ${race.state})`); } say(name.padEnd(28), (clock - from).toFixed(1) + ' s', 'eye', seen.step.toFixed(2), seen.when, 'turned', (seen.turn * 57.3).toFixed(1), seen.turned); const was = { ...seen, took: clock - from }; seen.step = seen.turn = 0; return was; };
const stand = (dir, way = new V(.3, .2, .9)) => { const d = dir.clone().normalize(); walk.enter(planet, d.clone().multiplyScalar(walk.eyeRadiusAt(planet, d)), way); settle(); frame(); settle(); };
const beside = (x, z) => stand(run.ground.toLocal(new V(x, 0, z).applyQuaternion(run.ride.turn).add(run.ride.at), new V()));

// ---- brought -------------------------------------------------------------------------------------
stand(BEST); for (let i = 0; i < 40; i++) frame(); run.seen = null; assert.ok(run.about().can, 'a hill to ride down: ' + run.about().why);
outings.call('ski'); frame(); assert.equal(run.about().why, 'board.coming');  let low = Infinity; until(() => run.where === 'snow', 30, 'brought', () => { const { ride, ground } = run; low = Math.min(low, ride.at.y - ground.height(ride.at.x, ride.at.z)); }); assert.ok(low > -.05, `never in the snow: ${low.toFixed(3)}`);
until(() => !pool.flight, 20, 'and it is gone'); const far = run.distance(); assert.ok(far > 7 && far < 26, `set down ${far.toFixed(1)} m off`); assert.equal(outings.use(), false, 'too far to step into');
for (const p of run.rider.poles) assert.ok(Math.abs(p.at.y) < .25, 'the poles lie on the skis');

// ---- stepped into, from every side: between them from behind, and across neither ---------------------
gone.far = 0;
for (const [x, z] of [[-1.3, .1], [1.4, .3], [.1, 1.7], [.1, -1.6], [0, .6]]) {
  beside(x, z); for (let i = 0; i < 4; i++) frame(); assert.ok(run.near(), `at hand from ${x}, ${z}: ${run.distance().toFixed(2)} m`); assert.equal(run.prompt(key), 'ski.promptOn'); assert.ok(outings.use());
  const at = new V(); let over = 0; settle();
  until(() => run.stage === 'on', 9, `walked round (${x}, ${z})`, () => { run.ground.toPatch?.(walk.posLocal, at); if (run.stage !== 'walk' || !run.ground.toPatch) return; at.sub(run.ride.at).applyQuaternion(run.ride.turn.clone().invert()); if (Math.abs(Math.abs(at.x) - .24) < .05 && Math.abs(at.z) < .75) over++; });
  assert.ok(over < 4, `steps on neither ski: ${over} frames`); assert.ok(run.rider.taken.every((v) => v === 0), 'the poles lie there yet'); let down = Infinity; const was = walk.posLocal.length();
  const on = until(() => run.stage === 'ride', 4, 'stepped into', () => { down = Math.min(down, walk.posLocal.length()); }); assert.ok(on.step < 6 && on.turn < .12, `smoothly: ${on.step.toFixed(2)} m/s ${on.when}, ${(on.turn * 57.3).toFixed(1)} deg ${on.turned}`);
  assert.ok(was - down > .35, `down to the poles: ${(was - down).toFixed(2)} m`); assert.ok(run.rider.taken.every((v) => v === 1), 'the poles are in hand'); for (let i = 0; i < 60; i++) frame(); assert.ok(run.ride.speed < .1, 'they wait for who rides'); assert.ok(!run.eye.within, 'seen from behind');
  assert.ok(outings.use()); settle(); const off = until(() => !run.stage, 4, 'stepped out of'); assert.ok(off.step < 6 && off.turn < .13, `smoothly: ${off.step.toFixed(2)} m/s ${off.when}, ${(off.turn * 57.3).toFixed(1)} deg ${off.turned}`); assert.ok(run.rider.taken.every((v) => v === 0), 'the poles are left on them'); assert.ok(run.distance() < 2.4, 'beside them'); for (let i = 0; i < 20; i++) frame();
}
say('moved in a frame, at the most', (gone.far * 100).toFixed(1), 'cm', gone.when); assert.ok(gone.far < .16, `nothing jumps: ${(gone.far * 100).toFixed(0)} cm, ${gone.when}`);

// ---- ridden, by keys and by a controller ------------------------------------------------------------
beside(.1, 1.5); outings.use(); until(() => run.stage === 'ride', 12, 'on again');
/** Down the hill from side to side for so many seconds, leaping now and then. */
function down(seconds, name) {
  const top = walk.posLocal.length(), from = clock, shown = new Set(), did = new Set(); let most = 0, airs = 0, traces = new Set(); laid.length = 0; settle();
  while (clock - from < seconds) {
    const t = clock - from, { ride } = run, want = new V(); ride.level(ride.pos.x, ride.pos.z, want, 8); const to = Math.atan2(-want.x, -want.z), head = Math.atan2(-ride.travel.x, -ride.travel.z), off = Math.atan2(Math.sin(head - to), Math.cos(head - to)) - .7 * Math.sin(t * 1.5), go = t < 5, air = !ride.grounded, leap = air ? ride.air > .3 : t % 6 > 4.6;
    const turn = air ? 0 : Math.abs(off) > .12 ? Math.sign(off) : 0;
    if (pad.active) { hold(...(leap ? ['Space'] : [])); pad.move.x = turn * .9; pad.move.y = go ? -1 : 0; }
    else hold(...(go ? ['KeyW'] : []), ...(turn ? [turn > 0 ? 'KeyD' : 'KeyA'] : []), ...(leap ? ['Space'] : []));
    frame(); most = Math.max(most, ride.speed); if (air) airs += DT; if (ride.grab) did.add(ride.grab); const words = run.hint(key); if (words) shown.add(words);
  }
  hold(); pad.move.x = pad.move.y = 0; for (const r of laid) traces.add(r.wide);
  say(name, 'most', most.toFixed(1), 'm/s; in the air', airs.toFixed(1), 's; down', (top - walk.posLocal.length()).toFixed(0), 'm; eye', seen.step.toFixed(2), seen.when, 'turned', (seen.turn * 57.3).toFixed(1), seen.turned, 'held', [...did].join(), [...shown].slice(0, 6));
  assert.ok(most > 12, 'they go'); assert.ok(seen.turn < .30, `the eye turned by ${(seen.turn * 57.3).toFixed(1)} deg in a frame`); assert.ok(laid.length > 80, 'two lines are left'); assert.ok(did.size, 'something is shown in the air'); return { shown, did };
}
{ const { shown } = down(28, 'by keys:'); assert.ok(shown.has('ski.hintGo') && shown.has('ski.hintAir')); assert.ok(Math.max(...thrown) > .3, 'snow flies'); }
hold('KeyS'); until(() => run.ride.speed < .3 && run.ride.grounded, 16, 'stopped'); hold();

// ---- lifted, seen out of their own eyes; then left in the blink of an eye ------------------------------
const bottom = walk.posLocal.length(); assert.ok(run.haul()); settle(); gone.far = 0; lay = null; until(() => run.stage === 'haul', 8, 'it comes'); assert.ok(!run.view() && run.eye.first, 'out of their own eyes, and not otherwise'); assert.equal(outings.use(), true, 'no stepping off in the air'); let held = 0;
const up = until(() => run.stage === 'ride', 110, 'lifted', () => { held = Math.max(held, Math.min(...run.holds ?? [0])); }); assert.ok(held > .95, 'both hands on the line'); assert.ok(up.turn < .14 && up.step < 9, `${(up.turn * 57.3).toFixed(1)} deg ${up.turned}, ${up.step.toFixed(1)} m/s ${up.when}`); assert.ok(walk.posLocal.length() > bottom + 60, 'higher up');
say('moved in a frame', (gone.far * 100).toFixed(1), 'cm', gone.when); assert.ok(gone.far < .45, `nothing jumps on the way: ${(gone.far * 100).toFixed(0)} cm, ${gone.when}`); for (let i = 0; i < 90; i++) frame(); assert.ok(run.rider.taken.every((v) => v === 1) && run.ride.speed < 1); until(() => !pool.flight, 20, 'the hoist goes');
pad.active = true; { const { shown } = down(20, 'by a controller:'); assert.ok(shown.size); assert.equal(pad.context, 'board', 'its keys are those of a board'); }
pad.active = false; hold('KeyS'); until(() => run.ride.speed < .3 && run.ride.grounded, 16, 'stopped'); hold(); assert.ok(run.haul()); until(() => run.stage === 'haul', 8, 'it comes'); until(() => run.mayJump, 30, 'may be skipped'); let dark = 0; until(() => run.stage === 'ride', 14, 'skipped', () => { keys.Space = !run.black; dark = Math.max(dark, run.black); }); hold(); assert.ok(heard.includes('cut') && dark > .98); for (let i = 0; i < 90; i++) frame(); assert.equal(run.black, 0);

// ---- fallen, and up again -------------------------------------------------------------------------------
hold('KeyW'); until(() => run.ride.speed > 9, 20, 'under way'); hold(); { const { ride } = run; ride.strike(ride.travel.x, ride.travel.z, 0, 3); } until(() => run.ride.down > 0, 1, 'fallen'); until(() => !run.ride.down, 9, 'and up again'); assert.equal(run.stage, 'ride', 'on their skis still'); hold('KeyS'); until(() => run.ride.speed < .3 && run.ride.grounded, 16, 'stopped'); hold();

// ---- a race on them ----------------------------------------------------------------------------------------
until(() => !pool.flight, 20, 'the hoist goes'); assert.ok(race.press(), 'asked for'); while (race.seeking) await new Promise((r) => setTimeout(r, 5)); assert.equal(race.state, 'lift', 'up to the start');
until(() => race.state === 'ready', 90, 'to the start', () => { keys.Space = run.mayJump && !run.black; }); hold(); assert.equal(race.rivals.length, 4); until(() => race.state === 'run', 9, 'three, two, one');
{ const pilot = racePilot(race, { bold: .45 }); until(() => race.state === 'done', 240, 'ridden down', () => hold(...pilot())); hold(); const { result } = race; say('time', result.time, 'medal', result.medal, 'missed', result.missed, race.course.medals, 'rivals', race.rivals.map((r) => r.finished ?? r.dummy?.finished)); assert.ok(result.missed < 3); until(() => race.result.settled, 60, 'all are down'); }
assert.equal(told.length, 1); { const [r] = told; assert.equal(r.sport, 'ski'); assert.equal(r.of, 5); assert.ok(r.rivals.every((o) => o.time > 20 && o.name), 'everyone comes down'); assert.ok(records.on('MW-0/planet-0', 'ski').length === 1 && !records.on('MW-0/planet-0').length, 'kept apart from the board'); say('place', r.place, r.rivals.map((o) => o.time.toFixed(1)).join(' ')); }

// ---- and sent back ------------------------------------------------------------------------------------------
if (race.on) { race.press(); race.press(); } hold('KeyS'); until(() => run.ride.speed < .3 && run.ride.grounded, 24, 'stood'); hold(); until(() => !pool.flight, 40, 'nothing is about'); assert.ok(outings.use()); until(() => !run.stage, 4, 'off'); stand(run.ground.toLocal(new V(0, 0, 70).add(run.ride.at), new V())); until(() => run.where === 'orbit', 50, 'fetched'); assert.equal(run.spot(planet), null); assert.equal(outings.aboard, false);
console.log('ski run: ok');
