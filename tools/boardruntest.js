// A board on a real hill, from asking for it to sending it back: node tools/boardruntest.js [-v]
// Nothing is drawn. The hoist is a stand-in that flies what it is given; everything else is the game's.
import assert from 'node:assert/strict';
import * as THREE from 'three';
globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { Planet } = await import('../src/planet.js');
const { canonicalHomeBody } = await import('./canonical-planet-fixture.js');
const { WalkControls, keys } = await import('../src/controls.js');
const { BoardRun, trickWords } = await import('../src/surface/board/run.js');
const { ACROSS } = await import('../src/surface/board/stance.js');
const { BoardWorn } = await import('../src/surface/board/gear.js');
const { HANG, Haul, LINE } = await import('../src/surface/board/lift.js');
const { Outings } = await import('../src/surface/outings.js');
const { runFrom } = await import('../src/atlas/slopes.js');
const { snowThere } = await import('../src/rock-paint.js');
const { frozenOver } = await import('../src/snow-depth.js');

const V = THREE.Vector3, loud = process.argv.includes('-v'), say = (...a) => loud && console.log(...a);
const { spec, tuning } = canonicalHomeBody(), planet = new Planet({ ...spec, tuning, posUniv: new V(), deferRoots: true });
globalThis.document ??= { addEventListener() {}, createElement: () => ({ getContext: () => null, style: {} }), body: { classList: { contains: () => false } } };
const walk = new WalkControls({ addEventListener() {}, requestPointerLock() {} });

class Hoist {
  constructor() { this.ready = true; this.where = 'orbit'; this.flight = null; this.pose = { hoist: { position: new V(), quaternion: new THREE.Quaternion() }, thrust: 0, speed: 0, paid: 0, carries: false, winds: 0, height: 0, over: false }; this.jobs = []; }
  get free() { return !this.flight && !this.taken; }
  pad(patch) { const p = { planet: patch.planet, origin: patch.origin.clone(), turn: patch.turn.clone(), base: patch.base }; p.back = p.turn.clone().invert(); p.toLocal = (a, out) => out.copy(a).applyQuaternion(p.turn).add(p.origin); p.toPatch = (a, out) => out.copy(a).sub(p.origin).applyQuaternion(p.back); return p; }
  lend(job) { if (!this.free) return null; this.pose.over = false; this.jobs.push(job); return this.flight = { kind: 'job', t: 0, pad: job.pad, g: job.g, way: { from: { x: .6, z: -.8 }, off: { x: -.8, z: -.6 }, high: 1, at: 0 }, job }; }
  drops() { this.flight = null; }
  stirs() {}
  load() { return Promise.resolve(); }
  update(dt) { const { flight } = this; if (!flight) return; flight.job.fly(dt, flight, this.pose); if (this.pose.over) { this.flight = null; flight.job.done(); } }
}
const heard = [], sfx = { play: (name) => heard.push(name), loop() {}, prewarm() {} }, audio = { sfx, cue: (name) => heard.push(name) };
const pool = new Hoist(), nav = { pos: new V() }, laid = [];
const tracks = { setPlanet() {}, rut: (r) => { laid.push({ ...r, from: r.from.clone(), way: r.way.clone() }); return r.mark ?? { n: laid.length }; } };
const BEST = new V(.157467, -.896439, -.414248).normalize();
const board = new BoardRun({ scene: { add() {} }, walk, audio, pool, ship: () => null, slopes: () => [BEST], cut: () => heard.push('cut'), tracks });
const part = () => ({ position: new V(), quaternion: new THREE.Quaternion() });
const seats = [[], []];
const worn = { root: Object.assign(new THREE.Object3D(), {}), nozzles: [], setDetail() {}, setEnvironment() {}, seat: (k, s) => seats[k].push(s.open), aim() {}, uniforms: { uDust: { value: new THREE.Vector4() }, uWet: { value: 0 }, uUp: { value: new V() }, uLampHigh: { value: new THREE.Vector4() }, uGlowA: { value: new V() }, uGlowC: { value: new V() } } };
const spraying = []; worn.spray = { sheet: { relay() {} }, powder: { relay() {} }, grain: { relay() {} }, update: (dt, s) => spraying.push(s.press) }; board.worn = Object.assign(Object.create(BoardWorn.prototype), { board: worn, root: worn.root, spray: worn.spray, fire: [] }); board.ready = true; void part;

const DT = 1 / 60, ctx = { state: 'walk', paused: false, nav, night: 0, air: 1, rain: 0, environment: null, intensity: 1, zoom: 1, light: null, front: false };
const outings = new Outings(); outings.add('board', board, { keys: 'board', about: () => ({}), call: () => board.call() });
const eyeAt = new V(), eyeQ = new THREE.Quaternion(), seen = { step: 0, turn: 0 }; let first = true, clock = 0;
const hold = (...codes) => { for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft']) keys[c] = codes.includes(c); };
function frame(each) {
  clock += DT; if (!outings.carry(DT, keys, true)) walk.update(DT); pool.update(DT); board.update(DT, ctx); outings.tell();
  // the eye never jumps: how far off the way it was going, and how far it turned
  const speed = eyeAt.distanceTo(walk.posLocal) / DT, turn = eyeQ.angleTo(walk.quat); if (!first && !each?.jumps) { const off = Math.abs(speed - (seen.speed ?? speed)); if (off > seen.step) { seen.step = off; seen.when = `${board.stage} ${board.t.toFixed(2)}`; } if (turn > seen.turn) { seen.turn = turn; seen.turned = `${board.stage} ${board.t.toFixed(2)}`; } }
  seen.speed = first ? undefined : speed; first = false; eyeAt.copy(walk.posLocal); eyeQ.copy(walk.quat);
  assert.ok(Number.isFinite(walk.posLocal.x + walk.quat.x), 'the eye is somewhere');
}
const until = (what, most, name, each) => { const from = clock; while (!what()) { frame(); each?.(); assert.ok(clock - from < most, `${name}: not within ${most} s`); } say(name.padEnd(28), (clock - from).toFixed(1) + ' s', 'eye', seen.step.toFixed(2), seen.when, 'turned', (seen.turn * 57.3).toFixed(1), seen.turned); const was = { ...seen, took: clock - from }; seen.step = seen.turn = 0; return was; };

// ---- where there is no snow, and where the snow lies level --------------------------------
const stand = (dir, way = new V(.3, .2, .9)) => { const d = dir.clone().normalize(); walk.enter(planet, d.clone().multiplyScalar(walk.eyeRadiusAt(planet, d)), way); };
stand(new V(.12398, -.681896, -.720865)); assert.equal(board.about().why, 'board.no.snow'); board.call(); assert.equal(board.where, 'orbit'); assert.equal(board.hint((k) => k), 'board.no.snow');

// ---- brought ---------------------------------------------------------------------------------
const run = runFrom(planet, BEST); assert.ok(run.long > 1500 && run.drop > 400, 'the hill is there');
stand(BEST); for (let i = 0; i < 40; i++) frame(); board.seen = null; first = true;
assert.ok(board.about().can, 'a hill to ride down: ' + board.about().why); pool.taken = true; board.call(); assert.equal(board.due, 'bring'); assert.equal(board.hint((k) => k), 'board.busy'); for (let i = 0; i < 20; i++) frame(); assert.equal(board.where, 'orbit'); pool.taken = false; frame(); assert.equal(board.where, 'slung');
const far = board.distance(); assert.ok(far > 7 && far < 26, `set down ${far.toFixed(1)} m off`);
let low = Infinity; until(() => board.where === 'snow', 20, 'brought', () => { const { ride, ground } = board; low = Math.min(low, ride.at.y - ground.height(ride.at.x, ride.at.z)); });
assert.ok(low > -.05, `never in the snow: ${low.toFixed(3)}`); until(() => !pool.flight, 20, 'and it is gone'); assert.equal(board.where, 'snow');
assert.equal(board.use(), false, 'too far to step on'); assert.ok(outings.clearForShip(planet, BEST.clone().multiplyScalar(planet.surfaceRadius(BEST) + 400)));

// ---- stepped on, from both sides --------------------------------------------------------------
const beside = (back, along = 0) => { const at = new V(along, 0, back).applyQuaternion(board.ride.turn.clone().multiply(ACROSS)).add(board.ride.at), dir = board.ground.toLocal(at, new V()).normalize(); stand(dir); first = true; };
for (const [back, along] of [[1.4, .3], [-1.3, .2], [.2, 1.7]]) {
  beside(back, along); assert.ok(board.near(), `at hand: ${board.distance().toFixed(2)} m, ${board.where} ${board.stage} ${!!board.work}`); assert.equal(board.prompt((k) => k), 'board.promptOn'); assert.ok(outings.use()); assert.equal(board.stage, 'walk'); assert.equal(outings.aboard, false);
  until(() => board.stage === 'on', 6, `walked round (${back})`); assert.ok(!keys.KeyW, 'their keys are their own again');
  const on = until(() => board.stage === 'ride', 3, 'stepped on'); assert.ok(on.step < 6 && on.turn < .12, `smoothly: ${on.step.toFixed(2)} m/s ${on.when}, ${(on.turn * 57.3).toFixed(1)} deg ${on.turned}`); assert.ok(outings.aboard);
  assert.ok(seats[0].at(-1) < .01 && seats[1].at(-1) < .01, 'buckled');
  for (let i = 0; i < 90; i++) frame(); assert.ok(board.ride.speed < .1, 'it waits for who rides'); assert.ok(!board.eye.within, 'seen from behind');
  assert.ok(outings.use()); const off = until(() => !board.stage, 3, 'stepped off'); assert.ok(off.step < 6 && off.turn < .13, `smoothly: ${off.step.toFixed(2)} m/s ${off.when}, ${(off.turn * 57.3).toFixed(1)} deg ${off.turned}`);
  assert.ok(board.distance() < REACHED(), 'beside it'); for (let i = 0; i < 20; i++) frame();
}
function REACHED() { return 2.4; }

// ---- ridden ----------------------------------------------------------------------------------
beside(1); outings.use(); until(() => board.stage === 'ride', 9, 'on again'); const top = walk.posLocal.length(); laid.length = 0;
let most = 0, airs = 0, falls = 0, shown = new Set(), edge = 0; const went = clock; seen.step = seen.turn = 0;
while (clock - went < 32) {
  const t = clock - went, { ride } = board, lean = Math.sin(t * 1.25), want = new V(); ride.level(ride.pos.x, ride.pos.z, want, 8); const down = Math.atan2(-want.x, -want.z), head = Math.atan2(-ride.travel.x, -ride.travel.z), off = Math.atan2(Math.sin(head - down), Math.cos(head - down)) - .7 * lean;
  hold(...(t < 5 ? ['KeyW'] : []), ...(ride.grounded && Math.abs(off) > .12 ? [off > 0 ? 'KeyD' : 'KeyA'] : []), ...(t % 6 > 4.6 && t % 6 < 5.6 ? ['Space'] : [])); frame();
  most = Math.max(most, ride.speed); if (!ride.grounded) airs += DT; edge = Math.max(edge, spraying.at(-1)); if (board.trick?.fell) falls = 1; const words = board.hint((k, v) => (v ? trick(k, v) : k)); if (words) shown.add(words);
}
function trick(k, v) { return `${k} ${v.what ?? ''} ${v.seconds ?? ''}`; }
say('ridden: most', most.toFixed(1), 'm/s; in the air', airs.toFixed(1), 's; down', (top - walk.posLocal.length()).toFixed(0), 'm; eye', seen.step.toFixed(2), seen.when, 'turned', (seen.turn * 57.3).toFixed(1), seen.turned, [...shown].slice(0, 6));
assert.ok(most > 12, 'it goes'); assert.ok(edge > .3, 'snow flies'); assert.ok(shown.has('board.hintGo') && shown.has('board.hintAir')); assert.ok(seen.turn < .30, `the eye turned by ${(seen.turn * 57.3).toFixed(1)} deg in a frame`);
assert.ok(laid.length > 40, 'it leaves its mark'); { const newest = laid.at(-1).from; assert.ok(newest.distanceTo(board.ground.toLocal(board.ride.pos, new V())) < 40, 'and where it went'); assert.ok(new Set(laid.map((r) => r.wide)).size > 1, 'thin and broad'); }
assert.equal(trickWords((k, v) => (v ? `${k}:${v.what ?? v.n ?? ''}` : k), { over: 1, turns: 360, grab: 2, air: 1.4 }), 'board.trick:board.backflip:1 · 360 · board.grab');

// ---- the ways over the hill: whoever hangs there is never near the ground, however steep it is -------------
{
  const see = planet.R / 30, high = (d) => planet.surfaceRadius(d, see), E = new V(-BEST.z, 0, BEST.x).normalize(), N = new V().crossVectors(BEST, E), step = (d, a, far) => d.clone().addScaledVector(E, Math.cos(a) * far / planet.R).addScaledVector(N, Math.sin(a) * far / planet.R).normalize();
  let worst = Infinity, ways = 0; const at = new V();
  for (let k = 0; k < 24; k++) {
    const from = step(BEST, k * 2.4, 30 + k * 137 % 900), r0 = high(from), x = new V(-from.z, 0, from.x).normalize(), z = new V().crossVectors(x, from); let goal = null;
    for (let j = 0; j < 40 && !goal; j++) { const d = step(from, j * 1.7 + k, 90 + (j * 211 + k * 97) % 1400); if (high(d) > r0 + 25) goal = d; } if (!goal) continue;
    const ground = (px, pz) => { const r = high(from.clone().multiplyScalar(r0).addScaledVector(x, px).addScaledVector(z, pz).normalize()); return Math.sqrt(r * r - px * px - pz * pz) - r0; };
    const p = goal.multiplyScalar(high(goal)), to = { x: p.dot(x), z: p.dot(z) }; to.y = ground(to.x, to.z); const way = new Haul({ to, ground, g: 9.81 }); ways++;
    for (let t = 0; t < way.time; t += .2) { way.at(t, at); if (Math.min(Math.hypot(at.x, at.z), Math.hypot(at.x - to.x, at.z - to.z)) > 4) worst = Math.min(worst, at.y - LINE - HANG - ground(at.x, at.z)); }
  }
  say('ways over the hill', ways, 'the nearest', worst.toFixed(1), 'm'); assert.ok(ways > 18 && worst > 3.5, `clear of the hill: ${worst.toFixed(1)} m`);
}

// ---- lifted to the top ---------------------------------------------------------------------------
hold('KeyS'); until(() => board.ride.speed < .3 && board.ride.grounded, 14, 'stopped'); hold(); const bottom = walk.posLocal.length();
assert.ok(board.haul()); seen.step = seen.turn = 0; until(() => board.stage === 'haul', 8, 'it comes'); assert.equal(outings.use(), true, 'no stepping off in the air');
let least = Infinity, held = 0, fast = 0, sway = 0;
const up = until(() => board.stage === 'ride', 110, 'lifted', () => {
  const { ride, ground, work } = board; held = Math.max(held, Math.min(...board.holds ?? [0])); fast = Math.max(fast, ride.speed);
  if (work && work.t > work.when.taut + 1 && work.t < work.when.there) { const at = ground.toLocal(ride.at, new V()), d = at.clone().normalize(); least = Math.min(least, at.length() - planet.surfaceRadius(d)); sway = Math.max(sway, board.swing.up.angleTo(new V(0, 1, 0))); }
});
assert.equal(board.lift((k) => k).key, 'R', 'set down, it no longer comes for them');
say('lifted: over the ground', least.toFixed(1), 'fastest', fast.toFixed(0), 'sway', (sway * 57.3).toFixed(0), 'hand', held.toFixed(2));
assert.ok(least > .8, `over the ground: ${least.toFixed(2)} m`); assert.ok(held > .95, 'both hands on the line'); assert.ok(sway < .8); assert.ok(up.turn < .14, `the eye turned by ${(up.turn * 57.3).toFixed(1)} deg, ${up.turned}`); assert.ok(up.step < 9, `the eye jumped by ${up.step.toFixed(1)} m/s, ${up.when}`);
assert.ok(walk.posLocal.length() > bottom + 60 && walk.posLocal.clone().normalize().angleTo(BEST) * planet.R < 90, 'at the top'); for (let i = 0; i < 120; i++) frame(); assert.ok(board.ride.speed < 1, 'and it waits there'); assert.ok(board.ride.grounded);
until(() => !pool.flight, 20, 'the hoist goes'); assert.equal(board.stage, 'ride'); say('at the top', (walk.posLocal.clone().normalize().angleTo(BEST) * planet.R).toFixed(1), 'm from the best,', (planet.surfaceRadius(BEST) - board.ground.toLocal(board.ride.pos, new V()).length()).toFixed(1), 'm under it'); assert.ok(board.haul()); if (board.goes) assert.ok(planet.surfaceRadius(board.goes) > walk.posLocal.length() + 30, 'from the top only to somewhere higher'); board.due = board.goes = null;

// ---- and back up, in the blink of an eye
hold('KeyW'); for (let i = 0; i < 1100; i++) { frame(); } hold('KeyS'); until(() => board.ride.speed < .3 && board.ride.grounded, 24, 'down again'); hold();
assert.ok(board.haul()); until(() => board.stage === 'haul', 8, 'it comes'); assert.ok(board.chase); assert.ok(!board.view() && board.eye.first, 'out of their own eyes, and not otherwise');
until(() => board.mayJump, 30, 'may be skipped');
{ // all the way round, whatever a neck can do
  const way = () => { const f = new V(0, 0, -1).applyQuaternion(board.eye.quaternion); return Math.atan2(-f.x, -f.z); }; let round = 0, was = way(), most = 0;
  for (let i = 0; i < 150; i++) { if (i < 126) walk.yaw += .05; frame(); const now = way(), d = Math.atan2(Math.sin(now - was), Math.cos(now - was)); round += d; most = Math.max(most, Math.abs(d)); was = now; }
  say('looked round', (round * 57.3).toFixed(0), 'deg, the most in a frame', (most * 57.3).toFixed(1)); assert.ok(Math.abs(round) > 5.6 && most < .12);
}
hold('Space'); let dark = 0; const quick = until(() => board.stage === 'ride', 14, 'skipped', () => { hold(); dark = Math.max(dark, board.black); }); assert.ok(heard.includes('cut') && dark > .98 && quick.took < 12); for (let i = 0; i < 90; i++) frame(); assert.equal(board.black, 0, 'light again'); assert.ok(!board.eye.first && board.eye.inside < .05, 'and seen as they were before');

// ---- over a river: where ice is seen it is ice, and where it is not the board floats ------------
{
  const to = (dir) => { const { ground, ride } = board; ground.lay(planet, dir.clone().multiplyScalar(planet.surfaceRadius(dir))); ground.gather(0, 0, 0, null, 0); board.eye.fresh = true; ride.parked = false; ride.reset(0, 0, 0); ride.update(1e-3, { steer: 0 }); first = true; };
  const over = () => { const { ride, ground } = board, d = ground.toLocal(ride.pos, new V()).normalize(), g = planet.groundAt(d, planet.fullMaxFreq); return { g: { ...g }, by: ground.toLocal(ride.pos, new V()).length() - planet.R - Math.max(g.h, planet.seaLevel) }; };
  until(() => !pool.flight, 20, 'the hoist goes'); let shut = 0, open = 0;
  // frozen as drawn (snowThere is the picture's own arithmetic), though the line for whole countries lies higher; a thread
  // that stays open amid the ice; and a river of a warmer country
  for (const [x, y, z, ice, white = ice] of [[-.0619794, -.8571724, -.5112866, true], [-.5245794, .8509879, -.0252204, false, true], [.4702404, .8167962, -.3342425, false]]) {
    const dir = new V(x, y, z).normalize(), { h, rel } = planet.groundAt(dir, planet.fullMaxFreq); assert.ok(rel < -1.5 && h > planet.seaLevel, 'a river');
    assert.equal(snowThere(planet, dir) > .9, white); assert.equal(frozenOver(planet, dir, h), ice); if (ice) assert.ok(planet.snowWeightAt(dir, h) < .5);
    hold('KeyS'); to(dir); for (let i = 0; i < 240; i++) frame(); hold(); assert.equal(board.stage, 'ride', 'nobody is put off it'); assert.ok(Math.abs(over().by) < .09, `on top: ${over().by.toFixed(2)} m`);
    if (ice) { shut++; assert.ok(board.ground.kind === 'snow' && board.ride.rough < .2, 'it glides'); assert.ok(outings.use()); until(() => !board.stage, 3, 'off on the ice'); assert.ok(!walk.swimming && walk.waterDepth < .05); assert.ok(outings.use()); until(() => board.stage === 'ride', 9, 'and on again'); for (let i = 0; i < 120; i++) frame(); assert.equal(board.stage, 'ride'); }
    else { open++; assert.ok(outings.use()); assert.equal(board.stage, 'ride', 'not into deep water'); assert.equal(board.words.key, 'board.ashore'); hold('KeyW', 'ShiftLeft'); let fast = 0; for (let i = 0; i < 90; i++) { frame(); fast = Math.max(fast, board.ride.speed); } hold(); say('afloat', fast.toFixed(1), 'm/s'); assert.ok(fast > 1.2, `its engine moves it: ${fast.toFixed(2)} m/s`); }
  }
  assert.ok(shut === 1 && open === 2); hold('KeyS'); to(BEST); until(() => board.ride.speed < .3 && board.ride.grounded, 24, 'back'); hold();
}

// ---- sent back: left lying, it is fetched -----------------------------------------------------
until(() => !pool.flight, 20, 'the hoist goes'); assert.ok(outings.use()); until(() => !board.stage, 4, 'off'); stand(board.ground.toLocal(new V(0, 0, 70), new V())); first = true;
until(() => board.where === 'orbit', 40, 'fetched'); assert.equal(pool.jobs.length, 4); assert.equal(board.spot(planet), null); assert.equal(outings.aboard, false);
// ---- and stepped on as soon as it lies there, with the hoist still over it ----------------------
stand(BEST); for (let i = 0; i < 40; i++) frame(); board.seen = null; first = true; board.call(); until(() => board.where === 'snow', 60, 'brought again');
assert.ok(pool.flight && !board.near(), 'not while the straps are on it'); let waited = 0; while (board.held) { frame(); waited += DT; } assert.ok(waited < 1.2 && pool.flight, `free after ${waited.toFixed(2)} s`);
beside(1.2, .2); assert.ok(board.near() && board.prompt((k) => k) === 'board.promptOn' && outings.use()); until(() => board.stage === 'on', 4, 'to it'); assert.ok(pool.flight, 'the hoist is still about');
const under = until(() => board.stage === 'ride', 3, 'stepped on under the hoist'); assert.ok(under.step < 6 && under.turn < .12, `smoothly: ${under.step.toFixed(2)} m/s ${under.when}`); assert.ok(board.fold < .01 && seats[0].at(-1) < .01, 'and buckled');
hold('KeyW'); until(() => !pool.flight, 20, 'it goes'); assert.ok(board.stage === 'ride' && board.ride.speed > 1, 'while they are away already'); hold('KeyS'); until(() => board.ride.speed < .3 && board.ride.grounded, 24, 'stood'); hold();
assert.ok(board.haul(), 'and it comes again when it is asked'); until(() => board.stage === 'haul', 8, 'it comes');

console.log('board run: ok');
process.exit(0);
