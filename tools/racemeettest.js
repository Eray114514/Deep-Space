// The races people ask one to: node tools/racemeettest.js [-v] [board|wheels|light|data]
// Each of them as its job has it, from flying up to the hill to the job being done: what is to be ridden
// lies at the start, nobody presses anything, and a race begun on one's own settles nothing.
// Nothing is drawn. The hoist is a stand-in that flies what it is given; everything else is the game's.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { raceStones } from './race-stones.js';
globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { Planet } = await import('../src/planet.js'), { canonicalHomeBody } = await import('./canonical-planet-fixture.js'), { WalkControls, keys } = await import('../src/controls.js');
const { BoardRun } = await import('../src/surface/board/run.js'), { BoardWorn } = await import('../src/surface/board/gear.js'), { IbexRun } = await import('../src/surface/ibex/run.js'), { bikeRace } = await import('../src/surface/ibex/race-item.js'), { gripAt } = await import('../src/surface/ibex/race-dummy.js');
const { BoardRace, boardKit } = await import('../src/surface/race/race.js'), { RaceMeet } = await import('../src/surface/race/meet.js'), { Planner } = await import('../src/surface/race/planner.js'), { Records } = await import('../src/surface/race/records.js'), { Outings } = await import('../src/surface/outings.js'), { racePilot } = await import('./race-pilot.js');
const { Forum } = await import('../src/farshore/forum.js'), { Record } = await import('../src/farshore/record.js'), { LETTERS } = await import('../src/farshore/letters.js'), { GROUNDS, HILL_JOBS, ground } = await import('../src/farshore/grounds.js'), { Places, angleTo } = await import('../src/atlas/places.js');

const V = THREE.Vector3, loud = process.argv.includes('-v'), say = (...a) => loud && console.log(...a), DT = 1 / 60, only = process.argv.slice(2).filter((a) => !a.startsWith('-')), key = (k) => k;
const store = () => ({ kept: {}, getItem(k) { return this.kept[k] ?? null; }, setItem(k, v) { this.kept[k] = v; }, removeItem(k) { delete this.kept[k]; } });
const forumOf = (disk) => new Forum({ i: () => 0, say: (k) => k, name: (n) => n, here: () => null, around: () => [], grant() {} }, new Record(disk));

// ---- what is asked for, on paper ---------------------------------------------------------------
function data() {
  const races = [...LETTERS, ...HILL_JOBS].filter(({ job }) => job?.want.some(({ race }) => race)); assert.ok(races.length >= 5);
  for (const { id, job } of races) {
    const hill = Object.values(GROUNDS).find(({ dir }) => dir === job.dir), sport = job.want.find(({ race }) => race).sport ?? 'board';
    assert.ok(hill, `${id}: it has its own hill`); assert.equal(hill.sport, sport, `${id}: for what is ridden there`); assert.equal(job.kind, sport === 'bike' ? 'trail' : 'slope', id); assert.ok(job.named && !hill.free, id);
  }
  // A hill for the bike is not taken for snow: not when one has been there, nor out of an old save
  const home = '0,0,0/planet-0', disk = store(), places = new Places(disk), had = places.runs(home).length, valley = ground('valley'), at = { x: valley.dir[0], y: valley.dir[1], z: valley.dir[2] };
  places.meet(home, { kind: valley.kind }, at); assert.equal(places.runs(home).length, had, 'no snow there');
  const old = (goal) => { const one = store(); one.setItem('deepspace.places.v1', JSON.stringify({ worlds: { [home]: { met: [['slope', null, .01403, .20908, -.9778], ['slope', 900, .1, .9, .1]], kept: [['slope', null, .01403, .20908, -.9778]] } }, goal })); return new Places(one); };
  { const p = old({ key: home, kind: 'slope', dir: [.01403, .20908, -.9778] }), to = p.goalOn(home); assert.equal(p.runs(home).length, had + 1, 'the one with snow on it stays'); assert.ok(p.of(home).some(({ kind, dir }) => kind === 'trail' && angleTo(dir, at) < 1e-4)); assert.ok(angleTo(to, { x: GROUNDS.first.dir[0], y: GROUNDS.first.dir[1], z: GROUNDS.first.dir[2] }) < 1e-4, 'sent on to where there is snow'); }
  { const p = old({ key: home, kind: 'slope', name: '大谷口', dir: [.01403, .20908, -.9778] }); assert.equal(p.goal.kind, 'trail'); assert.ok(angleTo(p.goalOn(home), at) < 1e-4, 'who meant that hill goes to that hill'); }
  // A hill given up for a better one near by: who had marked it, or was bound for it, goes to the new one
  { const { star, body, dir, was } = GROUNDS.slow, there = `${star}/${body}`, one = store(), now = { x: dir[0], y: dir[1], z: dir[2] }; one.setItem('deepspace.places.v1', JSON.stringify({ worlds: { [there]: { met: [['trail', null, ...was]] } }, goal: { key: there, kind: 'trail', dir: was } }));
    const p = new Places(one); assert.ok(angleTo(p.goalOn(there), now) < 1e-4); assert.ok(p.of(there).some(({ kind, dir: d }) => kind === 'trail' && angleTo(d, now) < 1e-4)); }
  // Only the race that was set up for a job settles it
  const disk2 = store(), forum = forumOf(disk2); forum.sign('x'); assert.equal(forum.races().length, 0); assert.ok(forum.take('first-race')); const [one] = forum.races(); assert.equal(one.id, 'first-race'); assert.equal(one.key, home); assert.equal(one.sport, 'board'); assert.ok(one.stand);
  assert.equal(forum.jobs.raced(home, { place: 1, sport: 'board' }), 0, 'ridden on their own'); assert.equal(forum.jobs.raced(home, { place: 1, sport: 'board', order: 'b:1' }), 0); assert.equal(forumOf(disk2).races().length, 1, 'still asked for tomorrow'); assert.equal(forum.jobs.raced(home, { place: 5, sport: 'board', order: 'first-race' }), 1); assert.equal(forum.state('first-race'), 'done'); assert.equal(forum.races().length, 0);
  console.log('race meets: what is asked for, ok');
}

class Hoist {
  constructor() { this.ready = true; this.where = 'orbit'; this.flight = null; this.jobs = 0; this.pose = { hoist: { position: new V(), quaternion: new THREE.Quaternion() }, over: false }; }
  get free() { return !this.flight; }
  pad(patch) { const p = { planet: patch.planet, origin: patch.origin.clone(), turn: patch.turn.clone(), base: patch.base }; p.back = p.turn.clone().invert(); p.toLocal = (a, out) => out.copy(a).applyQuaternion(p.turn).add(p.origin); p.toPatch = (a, out) => out.copy(a).sub(p.origin).applyQuaternion(p.back); return p; }
  lend(job) { if (!this.free) return null; this.jobs++; this.pose.over = false; return this.flight = { kind: 'job', t: 0, pad: job.pad, g: job.g, way: { from: { x: .6, z: -.8 }, off: { x: -.8, z: -.6 }, high: 1, at: 0 }, job }; }
  drops() { this.flight = null; } stirs() {} load() { return Promise.resolve(); }
  update(dt) { const { flight } = this; if (!flight) return; flight.job.fly(dt, flight, this.pose); if (this.pose.over) { this.flight = null; flight.job.done(); } }
}
const vec = () => ({ value: new THREE.Vector4() }), one = () => ({ value: new V() }), sfx = { play() {}, loop() {}, prewarm() {} }, audio = { sfx, cue() {} }, tracks = { setPlanet() {}, rut: (r) => r.mark ?? {} };
function boardOf(walk, pool) {
  const board = new BoardRun({ scene: { add() {} }, walk, audio, pool, ship: () => null, slopes: () => [], cut() {}, tracks });
  const worn = { root: new THREE.Object3D(), nozzles: [], setDetail() {}, setEnvironment() {}, seat() {}, aim() {}, uniforms: { uDust: vec(), uWet: { value: 0 }, uUp: one(), uLampHigh: vec(), uGlowA: one(), uGlowC: one() } };
  const spray = { sheet: { relay() {} }, powder: { relay() {} }, grain: { relay() {} }, update() {} }; board.worn = Object.assign(Object.create(BoardWorn.prototype), { board: worn, root: worn.root, spray, fire: [] }); board.ready = true; board.loading = Promise.resolve(); return board;
}
function bikeOf(walk, pool) {
  const bike = new IbexRun({ scene: { add() {} }, walk, audio, pool, ship: () => null, cut() {}, tracks });
  bike.bike = { root: new THREE.Object3D(), engines: [{ burn: 0 }, { burn: 0 }], noses: [{ burn: 0 }, { burn: 0 }], setDetail() {}, setEnvironment() {}, pose() {}, blow() {}, uniforms: { uDust: vec(), uWet: { value: 0 }, uUp: one(), uLampHigh: vec(), uLampLow: vec(), uGlow: vec(), uGlowA: vec(), uGlowB: vec(), uCount: { value: 0 } } };
  bike.fx = { land() {}, relay() {}, raises() {}, clear() {}, update() {}, puffs: {}, clods: {}, rear: [], nose: [], rush: { mesh: {} } }; bike.fromWorld = new THREE.Quaternion(); bike.ready = true; bike.loading = Promise.resolve(); return bike;
}

async function rides(id, bold) {
  const { job } = LETTERS.find((letter) => letter.id === id), { spec, tuning } = canonicalHomeBody({ bodyId: job.body }), had = globalThis.document; delete globalThis.document; const planet = new Planet({ ...spec, tuning, posUniv: new V(), deferRoots: true });
  globalThis.document = had ?? { addEventListener() {}, createElement: () => ({ getContext: () => null, style: {} }), body: { classList: { contains: () => false } } };
  const walk = new WalkControls({ addEventListener() {}, requestPointerLock() {} }), pool = new Hoist(), nav = { pos: new V() }, sport = job.want[0].sport ?? 'board', bike = sport === 'bike', worldKey = `${job.star}/${job.body}`, keyOf = () => worldKey, records = new Records(store());
  const run = bike ? bikeOf(walk, pool) : boardOf(walk, pool), kit = bike ? bikeRace : boardKit, { made, scans } = await raceStones(planet), planner = new Planner({ rocks: scans ?? made, keyOf, ...(bike && { kit: bikeRace }) }), race = new BoardRace({ run, kit, planner, records, keyOf, audio }), outings = new Outings(); outings.add(sport, run, { keys: sport });
  const forum = forumOf(store()); forum.sign('x'); forum.record.jobs[id] = { state: 'taken', at: 0, got: [false] }; forum.reload = null; const again = new Forum(forum.g, forum.record), told = [], barren = []; race.onPlaced(({ key: k, ...how }) => { told.push(how); again.jobs.raced(k, how); });
  const ctx = { state: 'space', paused: false, nav, night: 0, air: 1, rain: 0, environment: null, intensity: 1, zoom: 1, light: null, front: false }, here = { planet, at: new V(), foot: false };
  const meet = new RaceMeet({ asked: () => again.races(), key: keyOf, here: () => { if (here.away) return null; here.foot = ctx.state === 'walk'; if (here.foot) here.at.copy(walk.posLocal); return here; }, races: { [sport]: race }, known: () => true, idle: () => walk.grounded && !outings.aboard, free: () => true, barren: (x) => barren.push(x) });
  let clock = 0; const frame = (codes = []) => { for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'MouseRight']) keys[c] = codes.includes(c); clock += DT; if (ctx.state === 'walk' && !outings.carry(DT, keys, true)) walk.update(DT); pool.update(DT); meet.update(DT); run.update(DT, ctx); outings.tell(); assert.ok(Number.isFinite(walk.posLocal.x + walk.quat.x), 'somewhere'); };
  const until = (what, most, name, codes = () => []) => { const from = clock; while (!what()) { frame(codes()); assert.ok(clock - from < most, `${id}: ${name}: not within ${most} s (${race.state}, ${run.stage}, ${run.where}, ${meet.order?.far.toFixed(1)} m)`); } say(id.padEnd(12), name.padEnd(30), (clock - from).toFixed(1), 's'); return clock - from; };
  const settle = async (what, name) => { const from = performance.now(); while (!what()) { await new Promise((r) => setTimeout(r, 5)); frame(); assert.ok(performance.now() - from < 40000, `${id}: ${name}`); } say(id.padEnd(12), name.padEnd(30), (performance.now() - from).toFixed(0), 'ms'); };
  const dirOf = (d) => new V(...d).normalize(), stood = (dir, way) => { const d = dir.clone().normalize(); walk.enter(planet, d.multiplyScalar(walk.eyeRadiusAt(planet, d)), way); };

  // ---- flown up to: from far off there is a mark; nearer the hill is read, and what is to be ridden lies there before anybody could see it
  const start = dirOf(job.dir), place = start.clone().multiplyScalar(planet.surfaceRadius(start)), side = new V().crossVectors(start, new V(0, 1, 0)).normalize(), flies = (far, high) => here.at.copy(place).addScaledVector(side, far).addScaledVector(start, high);
  flies(9000, 1200); frame(); assert.equal(meet.order, null); assert.equal(planner.busy || planner.answers.length > 0, planet.type === 'barren', 'where no trees grow it is worked out on the way'); assert.equal(meet.mark(planet, nav.pos), null); flies(3200, 700); for (let i = 0; i < 40; i++) frame(); assert.equal(meet.order?.id, id, 'pointed at from there'); assert.ok(meet.mark(planet, nav.pos)); assert.equal(meet.order.asked, false);
  flies(1500, 300); await settle(() => meet.order?.course, 'the hill is read'); const { order } = meet, { course } = order; assert.ok(course.dir.angleTo(start) * planet.R < 130, 'it begins where it was said'); assert.equal(planner.serial, 1, 'asked for once'); frame(); assert.notEqual(run.where, 'orbit', 'and it lies there'); assert.ok(run.spot(planet).distanceTo(order.spot) < 1.2, `${run.spot(planet).distanceTo(order.spot).toFixed(2)} m off`); assert.equal(pool.jobs, 0, 'nobody had to bring it');
  assert.equal(race.state, 'idle', 'not lit from so far'); flies(500, 120); frame(); assert.equal(race.state, 'wait'); assert.equal(race.on, false); assert.equal(race.rivals.length, 4, 'they stand there already'); let others = race.rivals;
  // nowhere for a while, as between two places: nobody comes for it
  here.away = true; for (let i = 0; i < 90; i++) frame(); assert.equal(race.state, 'idle'); assert.equal(meet.order, order, 'still asked to it'); assert.notEqual(run.where, 'orbit'); here.away = false; frame(); assert.equal(race.state, 'wait'); assert.equal(pool.jobs, 0); others = race.rivals;

  // ---- set down where there is room, walked up to, and in the race: no key for any of it
  const view = meet.view(planet, start), stand = dirOf(job.stand); assert.ok(view.stand.angleTo(stand) < 1e-9 && view.over > 60); ctx.state = 'walk'; stood(stand, new V(.3, .2, .9)); frame(); assert.ok(order.far > 40 && order.far < 130, `${order.far.toFixed(0)} m to walk`);
  const towards = () => { const up = walk.posLocal.clone().normalize(), east = new V(), north = new V(); walk.frame(up, east, north); const way = order.spot.clone().sub(walk.posLocal); walk.yaw = Math.atan2(way.dot(east), way.dot(north)); return ['KeyW']; };
  assert.equal(race.says(key), 'race.meetHint', 'told once on foot'); until(() => run.stage === 'walk', 90, 'walked up to', towards); until(() => run.stage === 'ride', 14, 'on it'); until(() => race.on, 2, 'and in the race'); assert.equal(race.rivals, others, 'those who stood there are those who ride'); until(() => race.state === 'count', 6, 'counted down');
  // left again, it does not begin anew by itself; its key has the same one
  assert.ok(race.press()); frame(); assert.equal(race.state, 'wait'); for (let i = 0; i < 240; i++) frame(); assert.equal(race.state, 'wait', 'left is left'); assert.equal(race.call(key).say, 'race.begin'); assert.ok(race.press()); assert.ok(race.on); assert.equal(race.course, course, 'the same hill');
  until(() => race.state === 'run', 12, 'off', () => ['KeyW']);
  const pilot = racePilot(race, bike ? { bold, pull: .5 * gripAt(race.course.g), turns: false, lead: .3 } : { bold }); until(() => race.state === 'done', 260, 'ridden down', pilot); until(() => race.result.settled, 60, 'all are down');
  assert.equal(told.length, 1, 'told once'); assert.deepEqual({ ...told[0], place: 0 }, { sport, order: id, place: 0 }); say(id.padEnd(12), 'came in', told[0].place, 'of 5, asked for', order.place);
  if (told[0].place > order.place) { assert.equal(again.state(id), 'taken'); race.me.place = 1; again.jobs.raced(worldKey, { ...told[0], place: order.place }); } assert.equal(again.state(id), 'done', 'and that was the job'); frame(); for (let i = 0; i < 40; i++) frame(); assert.equal(meet.order, null, 'nothing waits there any more'); assert.equal(race.agreed, null); assert.equal(race.state, 'done', 'how it went is still told'); assert.equal(barren.length, 0);
  race.press(); for (let i = 0; i < 40; i++) frame(); assert.equal(race.state, 'idle');
  // ---- asked for by somebody who stands there already: it is sent down, and does not come out of thin air
  run.stow(); run.touched = false; if (walk.planet) walk.exit?.(); again.record.jobs[id] = { state: 'taken', at: 0, got: [false] }; const third = new Forum(forum.g, again.record); meet.g.asked = () => third.races(); stood(stand, new V(.3, .2, .9)); ctx.state = 'walk'; const jobs = pool.jobs; frame(); await settle(() => meet.order?.course, 'read from close by'); frame(); assert.ok(run.where === 'orbit' || run.where === 'slung', 'not there yet, or on the line'); until(() => run.where !== 'orbit' && run.where !== 'slung', 90, 'brought'); assert.equal(pool.jobs, jobs + 1); assert.ok(run.spot(planet).distanceTo(meet.order.spot) < 1.5);
  // given up, it is taken home again
  meet.g.asked = () => []; until(() => run.where === 'orbit', 120, 'and fetched when nobody asks'); assert.equal(race.state, 'idle');
  console.log(`race meets: ${id}, ok`);
}
const all = { data, board: () => rides('first-race', .45), wheels: () => rides('ask-wheels', .4), light: () => rides('ask-light', .3) };
for (const [name, go] of Object.entries(all)) if (!only.length || only.includes(name)) await go();
