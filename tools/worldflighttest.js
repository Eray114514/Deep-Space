// Flying over a world: how fast height lets her go, the ship's program from here to there with the
// real controls over the real ground of the home world, taking the stick back from it, and what
// is come upon on the way. No browser.
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { Rig, barren, homeWorld } from './world-flight-rig.js';
import { WORLD_FLIGHT, holdsShip, timeThere, worldPace } from '../src/world-flight.js';
import { WorldCourse } from '../src/world-course.js';
import { WorldSights, reachOf, stormAhead } from '../src/world-sights.js';
import { DRIVE } from '../src/flight-drive.js';
import { ahead, around } from '../src/atlas/around.js';
import { keys } from '../src/controls.js';
import { Places } from '../src/atlas/places.js';

const U = (x, y, z) => new Vector3(x, y, z).normalize(), home = homeWorld(), from = U(.15436, -.62703, .76355), R = home.R;
const off = (km, about = U(.3, .5, .4)) => from.clone().applyAxisAngle(about.clone().cross(from).normalize(), km * 1000 / R);

// ---- the higher, the faster, and near the ground no faster than the engines
{
  let last = 0;
  for (let high = 0; high < 2.4 * R; high = high * 1.3 + 500) { const v = worldPace(high, R); assert.ok(v >= last, 'never slower for being higher'); last = v; }
  assert.equal(worldPace(8000, R), DRIVE.boostLimit); assert.ok(Math.abs(worldPace(120000, R) - 14400) < 900, 'some 15 km/s at 120 km');
  assert.ok(worldPace(400000, R) <= WORLD_FLIGHT.most * 1.05);
  assert.ok(holdsShip(home, 1000) && !holdsShip(home, 2.6 * R) && !holdsShip({ ...barren(R), isGasGiant: true }, 1000) && !holdsShip(null, 0));
}

// ---- the program: there and stopped over it, by the law, clear of the hills, in the time it said
function sail(km, { hz = 30, high = 80, body = home, start = from, place = off(km), slack = 26, wide = 60 } = {}) {
  const rig = new Rig(body, start, { high, hz }), p = rig.bound(place), told = timeThere(Math.max(0, start.angleTo(place) * body.R - p.end.short), rig.nav.pos.length(), 0, p.end);
  let low = Infinity, most = 0, tip = 0, was = rig.pitch, over = 0, lit = null, turns = 0, kicks = 0;
  while (!p.done && rig.seconds < 900) {
    rig.step(); const v = rig.ctl.speed, burns = rig.ctl.throttleInput > .03; if (lit !== null && burns !== lit) turns++; lit = burns; if (rig.ctl.boostKick === 1) kicks++; most = Math.max(most, v); over = Math.max(over, v / worldPace(rig.high, body.R));
    if (rig.seconds > 4) low = Math.min(low, rig.clear); tip = Math.max(tip, Math.abs(rig.pitch - was) * hz); was = rig.pitch;
  }
  assert.ok(p.done, `${km} km: there within a quarter of an hour`);
  assert.ok(low > 45, `${km} km: ${low.toFixed(0)} m over the ground at the least`);
  assert.ok(p.left < wide && rig.clear > 220 && rig.clear < 1000 && rig.ctl.speed < 3, `${km} km: it stops over the place (${p.left.toFixed(0)} m, ${rig.clear.toFixed(0)} m up, ${rig.ctl.speed.toFixed(1)} m/s)`);
  assert.ok(over < 1.12, `${km} km: no faster than a hand could have her (${over.toFixed(2)})`);
  assert.ok(tip < .2, `${km} km: no jerk of the nose`);
  assert.ok(turns <= 12 && kicks <= 5, `${km} km: the engines burn steadily and do not stutter (on and off ${turns} times, ${kicks} kicks)`);
  assert.ok(Math.abs(told - rig.seconds) < slack, `${km} km: told ${told.toFixed(0)} s, took ${rig.seconds.toFixed(0)}`);
  return { seconds: rig.seconds, most, rig, p };
}
const near = sail(40), mid = sail(300), far = sail(6900);
assert.ok(near.seconds > 45 && near.seconds < 100 && mid.seconds > 120 && mid.seconds < 200 && far.seconds > 280 && far.seconds < 420, 'a far place is far, and none takes for ever');
const rates = [30, 60, 120].map((hz) => sail(100, { hz }).seconds); assert.ok(Math.max(...rates) - Math.min(...rates) < 4, `alike at every rate of frames: ${rates.map((s) => s.toFixed(1))}`);
sail(2000, { high: 1.2 * R, slack: 60 });      // (from out there it is told again on the way)
 sail(900, { high: 420000 });
{ const moon = barren(1737000), start = U(.2, .3, .9), place = start.clone().applyAxisAngle(U(0, 1, 0), .3); sail(521, { body: moon, start, place, wide: 160, slack: 45 }); }

// ---- by hand
{
  const rig = new Rig(home, from, { high: 21000 }); rig.tell(); rig.ctl.toggleCruise(); assert.ok(rig.ctl.cruise, 'it is taken at any height');
  for (let i = 0; i < 60 * 45; i++) rig.step();
  assert.ok(Math.abs(rig.high - 21000) < 2600, `with the nose level she keeps her height: ${rig.high.toFixed(0)}`);
  assert.ok(rig.ctl.speed > .85 * worldPace(rig.high, R) && rig.ctl.speed < 1.1 * worldPace(rig.high, R), 'at what that height allows');
  rig.hold('KeyS'); for (let i = 0; i < 21; i++) rig.step(); rig.hold(); for (let i = 0; i < 240; i++) rig.step();
  assert.ok(rig.ctl.cruise && rig.ctl.speed < .8 * worldPace(rig.high, R), 'and slower where that is asked for');
  rig.hold('KeyS'); for (let i = 0; i < 60 * 6; i++) rig.step(); rig.hold(); assert.ok(!rig.ctl.cruise, 'down to what the engines give');
  const low = new Rig(home, from, { high: 400 }); low.hold('KeyW', 'ShiftLeft'); let most = 0; for (let i = 0; i < 60 * 25; i++) { low.step(); most = Math.max(most, low.ctl.speed); }
  assert.ok(most < DRIVE.boostLimit * 1.02 && most > 500, `without it she flies as ever (${most.toFixed(0)} m/s)`); low.hold();
}

// ---- the stick is taken back, and she may be sent elsewhere on the way
{
  const rig = new Rig(home, from, { high: 3000 }), said = [], arrived = []; let goal = { name: 'a' }, dir = off(400);
  rig.nav.quat.normalize(); const body = Object.assign(Object.create(home), { frameOrientation: new Quaternion(), worldPositionToLocal: (v, out) => out.copy(v) });
  rig.body = body;
  const course = new WorldCourse({ ctl: rig.ctl, place: () => (goal ? { body, dir, mark: goal } : null), clear: () => rig.clear, said: (kind) => said.push(kind), arrived: (g) => arrived.push(g) });
  const go = (seconds, hands = true) => { for (let i = 0; i < seconds * 60; i++) { rig.tell(); course.tell(body, rig.nav); course.update(rig.dt); course.fly(rig.dt, rig.nav, hands); rig.ctl.update(rig.dt); rig.seconds += rig.dt; } rig.tell(); };
  course.tell(body, rig.nav); rig.hold('KeyW'); assert.ok(course.engage(rig.nav)); go(.5); assert.ok(course.flying, 'a key that was down already takes nothing back'); rig.hold(); go(40);
  assert.ok(course.flying && rig.ctl.cruise && rig.ctl.speed > 1000); const a = course.way(rig.nav), v = rig.nav.vel.length() + rig.ctl.fieldSpeed; go(5); assert.ok(course.way(rig.nav).seconds < a.seconds - 2, 'the time left goes by');
  rig.hold('KeyD'); go(1 / 60); assert.ok(!course.flying && said.at(-1) === 'taken' && rig.ctl.cruise, 'a hand on the controls has her, still at speed');
  assert.ok(Math.abs(rig.nav.vel.length() + rig.ctl.fieldSpeed - v) < .5 * v, 'and nothing jumps'); rig.hold(); go(2);
  assert.ok(course.engage(rig.nav)); goal = { name: 'b' }; dir = off(250, U(.9, .1, .2)); go(1); assert.ok(course.flying && rig.ctl.program.goal === goal, 'bound elsewhere, she turns there');
  rig.hold('KeyD'); go(1, false); assert.ok(course.flying, 'with nobody in the seat no key is the pilot’s'); rig.hold();
  goal = null; go(.1); assert.ok(!course.flying && said.at(-1) === 'dropped', 'and bound nowhere she is let go');
  assert.ok(!course.engage(rig.nav) && said.at(-1) === 'nowhere');
  const pose = WorldCourse.settle({ body, place: off(400), end: { radius: R + 500, short: 900, R } }, from, { pos: new Vector3(), quat: new Quaternion() });
  assert.ok(Math.abs(pose.pos.length() - R - 500) < 1e-3 && Math.abs(pose.pos.angleTo(off(400)) * R - 900) < 1, 'whoever slept wakes before the place');
  assert.ok(new Vector3(0, 0, -1).applyQuaternion(pose.quat).dot(off(400).sub(pose.pos.clone().normalize()).normalize()) > .99 && new Vector3(0, 1, 0).applyQuaternion(pose.quat).dot(pose.pos.clone().normalize()) > .999, 'upright, and looking at it');
}

// ---- there is something to go and see wherever one lands
{
  const run = (walk) => { let step; while (!(step = walk.next()).done); return step.value; }, metres = (a, b) => Math.acos(Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z)) * R;
  let seed = 5, spots = 0; const chance = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  while (spots < 5) {
    const y = chance() * 1.8 - .9, a = chance() * 2 * Math.PI, k = Math.sqrt(1 - y * y), d = { x: k * Math.cos(a), y, z: k * Math.sin(a) }; if (home.height(d, 200) < 5) continue; spots++;
    const found = run(around(home, d)); assert.ok(found.length >= 3, `${found.length} within a drive`);
    assert.ok(new Set(found.map(({ kind }) => kind)).size >= 3, 'and not three of the same');
    for (const one of found) { assert.ok(metres(one.dir, d) < 46000, one.kind + ' is near'); assert.ok(home.height(one.dir, R / 60) > -40, one.kind + ' is on land'); for (const other of found) assert.ok(other === one || metres(one.dir, other.dir) > 2000, 'none on top of another'); }
  }
  const way = U(.9, .1, .2).addScaledVector(from, -U(.9, .1, .2).dot(from)).normalize(), one = run(ahead(home, from, way, { from: 12000, to: 60000 }));
  if (one) assert.ok(metres(one.dir, from) > 11000 && metres(one.dir, from) < 66000 && new Vector3(one.dir.x, one.dir.y, one.dir.z).sub(from).dot(way) > 0, 'ahead of her');
}

// ---- one thing at a time is offered, and let go when it is passed
{
  const heard = []; let asked = 0; const body = { R, surfaceRadius: () => R, worldPositionToLocal: (v, out) => out.copy(v) }, pose = { pos: from.clone().multiplyScalar(R + 9000), quat: new Quaternion() };
  const way = U(.9, .1, .2).addScaledVector(from, -U(.9, .1, .2).dot(from)).normalize(); pose.quat.setFromUnitVectors(new Vector3(0, 0, -1), way);
  const at = (km) => from.clone().multiplyScalar(Math.cos(km * 1000 / R)).addScaledVector(way, Math.sin(km * 1000 / R));
  const sights = new WorldSights({ marks: () => [], heard: (s) => heard.push(s.kind), ask(q, then) { asked++; assert.ok(q.from < q.to); then(asked === 1 ? null : { kind: 'falls', figure: 80, dir: { x: at(24).x, y: at(24).y, z: at(24).z } }); return true; } });
  const world = { body, high: 9000 }, on = (seconds) => { for (let t = 0; t < seconds; t += .1) sights.update(.1, { world, pose, speed: 1200 }); };
  on(5); assert.equal(asked, 0, 'not in the first moments'); on(12); assert.deepEqual(heard, ['falls'], 'offered once it is found'); assert.ok(Math.abs(sights.sight.metres - 24000) < 300);
  sights.drop(); const before = asked; for (let t = 0; t < 40; t += .1) sights.update(.1, { world, pose, speed: 1200, left: 20000 }); assert.equal(asked, before, 'nothing beyond where she is bound is on the way'); on(8); assert.ok(sights.sight, 'with nowhere to go it is offered'); heard.length = 1;
  pose.pos.copy(at(29)).multiplyScalar(R + 9000); on(.2); assert.equal(sights.sight, null, 'passed'); on(10); assert.equal(heard.length, 1, 'and then it is quiet for a while');
  // a storm is seen from high up, or where the ground has nothing
  const eye = at(300), wet = { ...body, weatherAt: (d) => ({ kind: d.distanceTo(eye) * R < 60000 ? 'storm' : 'rain', storm: d.distanceTo(eye) * R < 60000 ? .8 : .2 }) }, seen = [];
  const up = from.clone(), found = stormAhead(wet, up, way, { from: 200000, to: 450000 }); assert.ok(found && found.distanceTo(eye) * R < 60000 && Math.abs(found.length() - 1) < 1e-9); assert.equal(stormAhead(wet, up, way, { from: 9000, to: 90000 }), null);
  const above = new WorldSights({ marks: () => [], heard: (s) => seen.push(s.kind), ask: (q, then) => { then(null); return true; }, storm: () => found }); pose.pos.copy(from).multiplyScalar(R + 90000);
  for (let t = 0; t < 12; t += .1) above.update(.1, { world: { body, high: 90000 }, pose, speed: 9000 }); assert.deepEqual(seen, ['storm']); above.drop(); for (let t = 0; t < 60; t += .1) above.update(.1, { world: { body, high: 90000 }, pose, speed: 9000 }); assert.equal(seen.length, 1, 'not one storm after another');
  assert.ok(reachOf(9000, 1500).from < 25000 && reachOf(100000, 14000).from > 150000, 'the faster and the higher, the farther ahead');
}

// ---- what is only suggested is on the map while one is about there, and is not written down
{
  const kept = new Map(), store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) }, places = new Places(store), key = Places.key('MW-0010', 'planet-1');
  places.about(key, from, [{ kind: 'gorge', figure: 212.4, dir: off(9) }]); const [mark] = places.of(key).filter(({ sort }) => sort === 'near');
  assert.ok(mark.kind === 'gorge' && mark.figure === 212); assert.ok(!new Places(store).of(key).length);
  places.meet(key, { kind: 'gorge' }, mark.dir); assert.deepEqual(places.of(key).map(({ sort }) => sort), ['met'], 'been to, it is there once');
}
for (const k in keys) delete keys[k];
console.log(`world flight ok: 40 km ${near.seconds.toFixed(0)} s, 300 km ${mid.seconds.toFixed(0)} s, 6900 km ${far.seconds.toFixed(0)} s`);
