// Races down a hill: that the same hill gives the same race, that those made of light ride it
// as anybody would, and the whole of one from the key to the time: node tools/racetest.js [-v]
// Nothing is drawn. The hoist is a stand-in, as in boardruntest.js; everything else is the game's.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { Planet } = await import('../src/planet.js');
const { TerrainHeightField } = await import('../src/terrain-height-field.js');
const { canonicalHomeBody } = await import('./canonical-planet-fixture.js');
const { WalkControls, keys } = await import('../src/controls.js');
const { BoardRun } = await import('../src/surface/board/run.js'), { BoardWorn } = await import('../src/surface/board/gear.js');
const { ACROSS } = await import('../src/surface/board/stance.js');
const { Outings } = await import('../src/surface/outings.js');
const { LAND, findCourse, planned, revive } = await import('../src/surface/race/course.js');
const { Dummy } = await import('../src/surface/race/dummy.js');
const { Planner, worldOf } = await import('../src/surface/race/planner.js');
const { BoardRace } = await import('../src/surface/race/race.js');
const { Records } = await import('../src/surface/race/records.js');
const { rampAt, rampUnder } = await import('../src/surface/race/ramps.js');
const { points } = await import('../src/surface/race/tricks.js');
const { racePilot } = await import('./race-pilot.js');

const V = THREE.Vector3, loud = process.argv.includes('-v'), say = (...a) => loud && console.log(...a), began = performance.now();
const { spec, tuning } = canonicalHomeBody(), planet = new Planet({ ...spec, tuning, posUniv: new V(), deferRoots: true }), BEST = new V(.157467, -.896439, -.414248).normalize();

// ---- a ramp bears whoever comes up it, and nobody else -----------------------------------------
{
  const r = { x: 0, z: 0, yaw: 0, long: 9, half: 3, high: 2 }; assert.ok(Math.abs(rampAt(r, 0, 0) - 2) < 1e-9, 'its lip'); assert.equal(rampAt(r, 0, 9.1), 0); assert.equal(rampAt(r, 4, 0), 0); assert.equal(rampAt(r, 0, -4), 0);
  assert.equal(rampUnder([r], null, 0, 8.8), r, 'from its foot'); assert.equal(rampUnder([r], null, 0, .4), null, 'under its lip one goes through it'); assert.equal(rampUnder([r], r, 0, .4), r); assert.equal(rampUnder([r], r, 0, -4), null);
}
// ---- what is done in the air is worth something, and a fall nothing ------------------------------
{
  const e = { kind: 'land', air: 1.2, turns: 0, over: 0, grab: 0 }; assert.equal(points({ ...e, kind: 'fall', turns: 360 }), 0); assert.equal(points({ ...e, air: .5 }), 0); const worth = [points(e), points({ ...e, grab: 1 }), points({ ...e, turns: 360 }), points({ ...e, turns: 360, grab: 1 }), points({ ...e, over: 1, turns: 360, grab: 1 })]; for (let i = 1; i < worth.length; i++) assert.ok(worth[i] > worth[i - 1], worth.join()); say('points', worth.join(' '));
}

// ---- the same hill, the same race; in a thread as here --------------------------------------------
const wide = { reach: 700 }, { course, far } = findCourse(planet, BEST, wide); assert.ok(course, 'there is a race'); assert.ok(far < 1300);
{
  const { snapshot, more } = structuredClone(worldOf(planet)), field = Object.assign(TerrainHeightField.fromSnapshot(snapshot), { gravity: more.gravity, landTCurve: more.landTCurve ?? undefined }); field.pal = { ...field.pal, ...more.pal };
  const there = findCourse(field, BEST, wide); assert.deepEqual(planned(there.course), planned(course), 'told from a copy of the planet it is the same');
}
const { gates, medals, line, chart, par } = course; say('course', course.id, `${course.long.toFixed(0)} m, down ${course.drop.toFixed(0)} m, ${gates.length} gates, ${chart.ramps.length} ramps`, medals);
assert.ok(course.long > 360 && course.drop > 60 && gates.length >= 4 && gates.at(-1).last); assert.ok(medals.gold < medals.silver && medals.silver < medals.bronze && medals.silver > 42 && medals.bronze < 160, JSON.stringify(medals));
for (const g of gates) for (const o of course.stones) assert.ok(Math.hypot(o.x - g.x, o.z - g.z) > o.r + 1, 'no stone in a gate');
{ const again = revive(planet, JSON.parse(JSON.stringify(planned(course)))), time = (c) => { const d = new Dummy(c, { risk: .5, seed: 'same' }); d.run(200); return d.finished; }; assert.equal(time(again), time(course), 'out of a drawer it is the same course'); }

// ---- its light is drawn at every quality: where history is kept a shader is written over for it --------
{
  const { temporalShader } = await import('../src/webgpu/world/temporal-material.js'), { raceLightWGSL, raceGhostWGSL, raceGhostDepthWGSL, raceTrailWGSL } = await import('../src/webgpu/world/materials/race-wgsl.js');
  for (const [what, code] of Object.entries({ raceLightWGSL, raceGhostWGSL, raceGhostDepthWGSL, raceTrailWGSL })) for (const lighting of [false, true]) { const made = temporalShader(code, 'vs', true, 0, [], false, false, lighting); assert.ok(/fn temporalVertex/.test(made) && /prior\.?/.test(made), what); }
}

// ---- what stands on the line is gone round -----------------------------------------------------------
{
  const trees = [.22, .41, .63, .8].map((k, i) => { const p = line.beside(course.long * k, [0, 1, -1, .5][i]); return { root: chart.toLocal(new V(p.x, chart.snow(p.x, p.z), p.z), new V()), radius: [.4, 2, 1.2, 2.5][i] }; }), past = findCourse(planet, BEST, { ...wide, trees }).course; assert.ok(past, 'a race among trees');
  let least = 99; for (const o of past.stones) if (o.s > 0 && o.s < past.long) least = Math.min(least, Math.abs(o.off) - o.r); say('trees', past.stones.length, 'nearest to the line', least.toFixed(1)); assert.ok(past.stones.length >= 3 && least > 1.6, `${least} m between the line and a tree`);
  // and nobody waits for the start in the crown of one
  const wood = [[6, 0], [14, 2], [22, -2]].map(([s, off]) => { const p = line.beside(s, off); return { root: chart.toLocal(new V(p.x, chart.snow(p.x, p.z), p.z), new V()), radius: .4 }; }), clear = findCourse(planet, BEST, { ...wide, trees: wood }).course; assert.ok(clear, 'a race out of a wood');
  let near = 99; for (const o of clear.stones.filter((q) => q.tree)) for (const back of [0, 7]) near = Math.min(near, Math.hypot(clear.start.x + back * Math.sin(clear.start.yaw) - o.x, clear.start.z + back * Math.cos(clear.start.yaw) - o.z)); for (const t of wood) { const q = clear.chart.fromLocal(t.root, new V()); near = Math.min(near, Math.hypot(clear.start.x - q.x, clear.start.z - q.z)); }
  say('start in a wood', near.toFixed(1), 'm from a tree'); assert.ok(near > 6, `the start is ${near.toFixed(1)} m from a tree`);
}

// ---- they ride it as fast as they dare, whatever a frame takes --------------------------------------
{
  const a = new Dummy(course, { risk: .6, seed: 'x' }), b = new Dummy(course, { risk: .6, seed: 'x' }); for (let i = 0; i < 1800; i++) a.update(1 / 60); for (let i = 0; i < 720; i++) b.update(1 / 24); assert.ok(a.ride.pos.distanceTo(b.ride.pos) < 1.5, `${a.ride.pos.distanceTo(b.ride.pos)} m apart`);
  const times = [.1, .45, .8].map((risk) => { const d = new Dummy(course, { risk, sure: true, seed: 'q' }); d.run(240); assert.ok(d.finished, `risk ${risk} comes down`); return d.finished; }); say('dared', times.map((t) => t.toFixed(1)).join(' ')); assert.ok(times[0] > times[1] && times[1] > times[2] - 1 && times[0] > times[2] + 6, times.join());
  // a ramp does throw them up
  const tops = new Map(chart.ramps.map((r) => [r, []])); for (const risk of [.25, .45, .65, .8]) { const d = new Dummy(course, { risk, seed: 'r' }); let from = null; while (d.finished === null && d.t < 200) { d.run(1 / 60); if (d.on) from = d.on; if (from && d.s > from.s && d.s < from.s + 30) { const list = tops.get(from), k = `${risk}`, top = d.ride.pos.y - chart.snow(d.ride.pos.x, d.ride.pos.z); list[k] = Math.max(list[k] ?? 0, top); } } }
  for (const [r, list] of tops) { const all = Object.values(list); say('ramp', r.high.toFixed(2), 'tops', all.map((h) => h.toFixed(1)).join(' ')); assert.ok(all.length >= 2, `ridden by ${all.length} of four`); assert.ok(all.every((h) => h > r.high + .1), 'and it throws them up'); }
}

// ---- the whole of it ----------------------------------------------------------------------------------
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
const heard = [], sfx = { play() {}, loop() {}, prewarm() {} }, audio = { sfx, cue: (name) => heard.push(name) }, pool = new Hoist(), nav = { pos: new V() }, cuts = { n: 0 };
const board = new BoardRun({ scene: { add() {} }, walk, audio, pool, ship: () => null, slopes: () => [BEST], cut: () => cuts.n++, tracks: { setPlanet() {}, rut: (r) => r.mark ?? {} } });
const worn = { root: new THREE.Object3D(), nozzles: [], setDetail() {}, setEnvironment() {}, seat() {}, aim() {}, uniforms: { uDust: { value: new THREE.Vector4() }, uWet: { value: 0 }, uUp: { value: new V() }, uLampHigh: { value: new THREE.Vector4() }, uGlowA: { value: new V() }, uGlowC: { value: new V() } } };
const spray = { sheet: { relay() {} }, powder: { relay() {} }, grain: { relay() {} }, update() {} }; board.worn = Object.assign(Object.create(BoardWorn.prototype), { board: worn, root: worn.root, spray, fire: [] }); board.ready = true;
const store = { kept: {}, getItem(k) { return this.kept[k] ?? null; }, setItem(k, v) { this.kept[k] = v; } }, keyOf = () => 'MW-0/planet-0', planner = new Planner({ keyOf, known: () => [BEST] });
const race = new BoardRace({ run: board, planner, records: new Records(store), keyOf, nameOf: () => 'home', audio }), told = []; race.onFinish((r) => told.push(r));
const DT = 1 / 60, ctx = { state: 'walk', paused: false, nav, night: 0, air: 1, rain: 0, environment: null, intensity: 1, zoom: 1, light: null, front: false }, outings = new Outings(); outings.add('board', board, { keys: 'board' });
const KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft'], hold = (codes) => { for (const c of KEYS) keys[c] = codes.includes(c); }; let clock = 0; const eye = new V(); let leap = 0;
function frame(codes = []) { hold(codes); clock += DT; eye.copy(walk.posLocal); if (!outings.carry(DT, keys, true)) walk.update(DT); pool.update(DT); board.update(DT, ctx); outings.tell(); leap = Math.max(leap, eye.distanceTo(walk.posLocal)); assert.ok(Number.isFinite(walk.posLocal.x + walk.quat.x)); }
const until = (what, most, name, codes = () => []) => { const from = clock; while (!what()) { frame(codes()); assert.ok(clock - from < most, `${name}: not within ${most} s (${race.state}, ${board.stage})`); } say(name.padEnd(26), (clock - from).toFixed(1) + ' s'); return clock - from; };

const local = (dir) => { const d = dir.clone().normalize(); return d.multiplyScalar(walk.eyeRadiusAt(planet, d)); }; walk.enter(planet, local(BEST), new V(.3, .2, .9)); assert.equal(race.begin(), false, 'not on foot'); for (let i = 0; i < 30; i++) frame(); board.seen = null;
board.call(); until(() => board.where === 'snow' && !pool.flight, 40, 'the board is brought'); { const at = board.ground.toLocal(new V(.3, 0, 1.4).applyQuaternion(board.ride.turn.clone().multiply(ACROSS)).add(board.ride.at), new V()); walk.enter(planet, local(at), new V(.3, .2, .9)); } board.use(); until(() => board.stage === 'ride', 14, 'stepped on');

const key = (k) => k; assert.deepEqual(race.call(key), { key: 'G', say: 'race.begin' }); assert.ok(race.press()); assert.ok(race.seeking); assert.equal(race.call(key).say, 'race.seeking');
{ const from = performance.now(); while (race.seeking) await new Promise((r) => setTimeout(r, 5)); say('looked for', (performance.now() - from).toFixed(0), 'ms'); } assert.equal(race.state, 'lift', 'up to the start'); assert.ok(race.on);
until(() => board.stage === 'haul', 5, 'the hoist takes them'); until(() => board.mayJump, 25, 'on the line'); until(() => race.state === 'ready', 60, 'to the start', () => ['Space']);
const { chart: c } = race.course, stands = () => c.fromLocal(board.ground.toLocal(board.ride.pos, new V())), slot = race.course.start; assert.ok(Math.hypot(stands().x - slot.x, stands().z - slot.z) < .4, 'in the middle of the line'); assert.equal(race.rivals.length, 4);
assert.equal(race.lift(key), null); assert.equal(race.call(key).say, 'race.leave'); until(() => race.state === 'count', 4, 'looked at'); const nose = board.ground.toLocal(board.ride.nose.clone(), new V()).sub(board.ground.origin); { const way = c.wayAt(nose, slot.x, slot.z); assert.ok((way.x * -Math.sin(slot.yaw) + way.z * -Math.cos(slot.yaw)) / Math.hypot(way.x, way.z) > .99, 'and down the way'); }
{ const at = stands().clone(); until(() => race.state === 'run', 4, 'three, two, one', () => ['KeyW']); assert.ok(stands().distanceTo(at) < .3, `held till then: ${stands().distanceTo(at).toFixed(2)} m`); } assert.equal(race.told.filter((e) => e.kind === 'count').length, 3);

// off, by the keys alone
const pilot = racePilot(race, { bold: .45 }), places = new Set(); let overs = 0; leap = 0;
const ran = until(() => race.state === 'done', 200, 'ridden down', () => { places.add(race.me.place); overs = Math.max(overs, race.over(board.ride.pos.x, board.ride.pos.z)); return pilot(); });
assert.ok(leap < 1.6, `no leap of the eye: ${leap.toFixed(2)} m`); const { result } = race; assert.ok(Math.abs(result.time - result.missed * 3 - ran) < .1, `${result.time} told, ${ran.toFixed(2)} ridden`); assert.equal(result.splits.length, race.course.gates.length); assert.ok(result.best && result.first); say('time', result.time, 'medal', result.medal, 'missed', result.missed, 'places', [...places].join(), 'tricks', result.tricks, 'ramp', overs.toFixed(2)); assert.ok(places.size > 1, 'and was passed, or passed them'); if (race.course.chart.ramps.length && result.missed === 0) assert.ok(overs > 1, 'over what is made of light');
until(() => race.result.settled, 40, 'all are down'); assert.equal(told.length, 1); { const [r] = told; assert.equal(r.key, 'MW-0/planet-0'); assert.equal(r.course, race.course.id); assert.equal(r.of, 5); assert.equal(r.rivals.length, 4); assert.equal(r.place, 1 + r.rivals.filter((o) => o.time < r.time).length); assert.ok(r.rivals.every((o) => o.time > 20 && o.name)); assert.equal(r.best, true); say('came in', r.place, 'of', r.of, r.rivals.map((o) => o.time.toFixed(1)).join(' ')); }
assert.ok(board.ride.speed < 1, 'and they stand');

// once more, at once; then left in the middle, which takes two
assert.ok(board.haul()); { const took = until(() => race.state === 'run', 6, 'from the top again'); assert.ok(took < 3.6, `${took.toFixed(1)} s`); } until(() => race.me.gate > 0, 40, 'to the first gate', pilot); assert.ok(race.told.some((e) => e.kind === 'gate' && e.than !== null), 'told against the best');
assert.equal(race.press(), true); assert.equal(race.state, 'run'); assert.equal(race.prompt(key), 'race.promptLeave'); race.press(); assert.equal(race.state, 'idle'); assert.equal(board.ride.power, 1); assert.equal(told.length, 1, 'nothing is told of a race that was left'); for (let i = 0; i < 30; i++) frame(['KeyS']); assert.equal(board.stage, 'ride'); assert.equal(board.lift(key).key, 'R');

// ---- what is kept -----------------------------------------------------------------------------------------
{
  const kept = JSON.parse(store.kept['deepspace.races.v1']), [id] = Object.keys(kept.courses); assert.equal(id, `MW-0/planet-0|${race.course?.id ?? told[0].course}|${LAND}`); const book = new Records(store), [r] = book.all(); assert.equal(r.time, told[0].time); assert.equal(r.runs, 1); assert.equal(r.place, told[0].place); assert.ok(book.level() > 0); assert.equal(book.on('MW-0/planet-0').length, 1);
  const { course: one } = findCourse(planet, new V(...r.dir), { ridden: book.on('MW-0/planet-0') }); assert.equal(one.id, r.course, 'the hill that was ridden is found again');
  const worse = book.enter(r.key, one, { time: r.time + 5, splits: r.splits, medal: null }); assert.equal(worse.best, false); assert.equal(book.of(r.key, r.course).time, r.time); assert.equal(book.of(r.key, r.course).medal, r.medal); assert.equal(book.of(r.key, r.course).runs, 2); assert.equal(book.enter(r.key, one, { time: r.time - 5, splits: r.splits, medal: 'gold' }).best, true); assert.equal(book.of(r.key, r.course).medal, 'gold');
  assert.equal(book.enter(r.key, one, { time: 99, splits: r.splits, medal: null, sport: 'bike' }).first, true, 'the same hill on two wheels is another matter'); assert.notEqual(book.of(r.key, r.course).time, 99); book.learn(.9, 'bike'); assert.notEqual(new Records(store).level(), .9); assert.deepEqual(new Records(store).all().map(({ sport }) => sport).sort(), ['bike', 'board']);
}
// ---- the thread that looks for them ------------------------------------------------------------------------
{ // (a name like 'three' means something to the page alone: one of those anywhere below it, and no race is ever found)
  const seen = new Set(), walk = (url) => { if (seen.has(url.href)) return; seen.add(url.href); for (const [, name] of readFileSync(url, 'utf8').matchAll(/(?:^|\n)(?:import|export)\s+(?:[\w*{][^;'"]*?\sfrom\s+)?'([^']+)'/g)) { assert.ok(/^\.{1,2}\//.test(name), `${name} in ${url.pathname}`); walk(new URL(name, url)); } };
  walk(new URL('../src/surface/race/planner-worker.js', import.meta.url)); assert.ok(seen.size > 40, `${seen.size}`);
}
say(((performance.now() - began) / 1000).toFixed(1), 's in all'); console.log('race: ok');
