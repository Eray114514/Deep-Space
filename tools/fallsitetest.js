// Whatever is called a waterfall is one: water comes down there, no snow lies on it, and the ship stops where it is
// seen without looking for it. Over several worlds, by everybody who proposes places, with the real controls. No browser.
import assert from 'node:assert/strict';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { generateSystemSpec } from '../src/astronomy.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { Planet } from '../src/planet.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';
import { SkyEvents } from '../src/sky-events.js';
import { around, ahead } from '../src/atlas/around.js';
import { FALLS, fallAt, siteOf, trueFall } from '../src/atlas/falls.js';
import { survey } from '../src/atlas/notable.js';
import { Places, angleTo } from '../src/atlas/places.js';
import { fallsOfNode } from '../src/landform/fall-places.js';
import { WristInGame } from '../src/atlas/in-game.js';
import { LETTERS } from '../src/farshore/letters.js';
import { findLandingSite } from '../src/ship-landing.js';
import { WorldCourse } from '../src/world-course.js';
import { TIANQUE } from '../src/station/sites.js';
import { Rig } from './world-flight-rig.js';

const galaxyId = ACTIVE_GALAXY_ID, { seed } = getGalaxyConfig(galaxyId), catalog = new GalaxyCatalog(seed), V = Vector3, v = ({ x, y, z }) => new V(x, y, z), finish = (walk) => { let step; while (!(step = walk.next()).done); return step.value; };
function worldOf(systemId, bodyId) {
  const tuningOf = (id) => resolveBodyTuning({ galaxyId, seed, systemId, bodyId: id }), system = applySystemBodyTuning(generateSystemSpec(seed, catalog.getSystem(systemId)), tuningOf), spec = system.bodies.find((b) => b.bodyId === bodyId);
  return new Planet({ ...spec, tuning: tuningOf(bodyId), posUniv: new V(), deferRoots: true });
}

const horizonQuat = (up, ahead, out = new Quaternion()) => { const back = ahead.clone().addScaledVector(up, -ahead.dot(up)).normalize().negate(); return out.setFromRotationMatrix(new Matrix4().makeBasis(new V().crossVectors(up, back), up, back)); };

/** What a mark that says `falls` has to be, read off the ground alone. */
function holds(planet, { dir }, of) {
  const { R } = planet, full = planet.fullMaxFreq, site = fallAt(planet, dir, 60); assert.ok(site, `${of}: a fall with a place to see it from`);
  const brink = v(site.dir).normalize(), stand = v(site.stand).normalize(), water = v(site.water), top = planet.height(brink, full), seat = planet.height(stand, full), low = water.length() - R - site.high * .5;
  assert.ok(planet.snowWeightAt(brink, top) < .15 && planet.snowWeightAt(stand, seat) < .6, `${of}: not in the snow (${top.toFixed(0)} m up)`);
  const wet = [-8, -3, 0, 3, 8].some((z) => { const d = brink.clone().addScaledVector(stand.clone().sub(brink).normalize(), z / R).normalize(); return planet.groundAt(d, full).river < 0; }); assert.ok(wet, `${of}: the river runs over it`);
  const foot = Math.min(...Array.from({ length: 24 }, (_, i) => planet.height(water.clone().normalize().addScaledVector(stand.clone().sub(brink).normalize(), i * 2 / R).normalize(), full))); assert.ok(top - foot > .6 * site.high, `${of}: and falls ${site.high.toFixed(0)} m (${(top - foot).toFixed(0)})`);
  assert.ok(site.high >= FALLS.high && site.wide >= FALLS.wide && site.high / site.far > .04 && site.far < 560 && low < top, `${of}: large enough to be seen from there`);
  seen(planet, stand.clone().multiplyScalar(R + site.over), site, of); return site;
}
/**
 * From a place in the world's own frame, the middle of the water and the upper part of it are seen: the lines to them go over the ground and over
 * the crowns of whatever wood stands on it, all but the last of the way, where the pool is and its spray.
 */
const CROWN = 32, BY_THE_POOL = 60;
function seen(planet, eye, site, of) {
  const full = planet.fullMaxFreq, water = v(site.water), up = water.clone().normalize(), q = new V();
  for (const [what, to] of [['the middle of it', water], ['the upper part', water.clone().addScaledVector(up, .33 * site.high)]]) {
    const far = eye.distanceTo(to); for (let s = 10; s < far - 25; s += 5) {
      const r = q.lerpVectors(eye, to, s / far).length(); q.divideScalar(r); const h = planet.height(q, full), wood = far - s > BY_THE_POOL && planet.woodlandCover(q, planet.landT(h), planet.landMoisture(q, full), full) > .15;
      assert.ok(r - planet.R > h + (wood ? CROWN : 0), `${of}: ${what} is seen over the ${wood ? 'trees' : 'ground'} (${(r - planet.R - h).toFixed(0)} m over the ground, ${s} m out of ${far.toFixed(0)})`);
    }
  }
}

/** The ship's program, with the real controls, from so far off to a fall: she stops before it, turned to it, with nothing in between. */
function fly(planet, site, from, of, { high = 300, hz = 30 } = {}) {
  const { R } = planet, rig = new Rig(planet, from, { high, hz }), program = rig.bound(v(site.stand).normalize(), site); let low = Infinity;
  while (!program.done && rig.seconds < 420) { rig.step(); low = Math.min(low, rig.clear); }
  assert.ok(program.done && rig.ctl.speed < 3, `${of}: there, and stopped`); assert.ok(low > 40, `${of}: clear of the ground all the way (${low.toFixed(0)} m)`);
  const off = rig.up.angleTo(v(site.stand)) * R; assert.ok(off < 30, `${of}: and where she was to stop (${off.toFixed(0)} m from it)`);
  const water = v(site.water), to = water.clone().sub(rig.nav.pos), far = to.length(), at = to.applyQuaternion(rig.nav.quat.clone().invert()), side = Math.atan2(at.x, -at.z), up = Math.atan2(at.y, -at.z);
  assert.ok(Math.abs(side) < .06 && up > -.03 && up < .12, `${of}: it is before the glass (${side.toFixed(2)}, ${up.toFixed(2)})`); assert.ok(site.high / far > .09, `${of}: and large in it (${(site.high / far).toFixed(2)})`);
  seen(planet, rig.nav.pos, site, of); assert.ok(rig.clear > 45 && rig.clear < 260, `${of}: over the trees, and low enough to land from (${rig.clear.toFixed(0)} m)`); return { rig, program };
}

if (!isMainThread) {
  // ---- what a first look over a world marks, and what is offered on the way about it
  const { system, body, looks } = workerData, planet = worldOf(system, body), marked = finish(survey(planet)).filter(({ kind }) => kind === 'falls'), count = { first: marked.length, around: 0, ahead: 0, snowed: 0 };
  for (const mark of marked) holds(planet, { dir: { x: mark.dir[0], y: mark.dir[1], z: mark.dir[2] } }, `${body} of ${system}, first looked over`);
  // (to the first of them from some thousands of kilometres, as from an orbit)
  const [x, y, z] = marked[0].dir, site = fallAt(planet, { x, y, z }, 60), far = v(site.stand).normalize(); fly(planet, site, far.clone().applyAxisAngle(new V(.3, .5, .4).cross(far).normalize(), .8), `${body} of ${system}, from far off`, { high: 390000, hz: 12 });
  let roll = 11; const chance = () => (roll = roll * 16807 % 2147483647) / 2147483647;
  for (let spots = 0; spots < looks;) {
    const y = chance() * 1.7 - .85, a = chance() * 2 * Math.PI, k = Math.sqrt(1 - y * y), d = { x: k * Math.cos(a), y, z: k * Math.sin(a) }; if (planet.height(d, 200) < 5) continue; spots++;
    const up = v(d), way = new V(chance() - .5, chance() - .5, chance() - .5); way.addScaledVector(up, -way.dot(up)).normalize();
    for (const mark of finish(around(planet, d))) if (mark.kind === 'falls') { count.around++; holds(planet, mark, `${body} of ${system}, about a place`); }
    const one = finish(ahead(planet, d, way, { from: 8000, to: 40000 })); if (one?.kind === 'falls') { count.ahead++; holds(planet, one, `${body} of ${system}, on the way`); }
  }
  // The steps of the rivers that lie under snow, from all over the world: none of them is a waterfall
  const { landform } = planet, cells = 6 * landform.n ** 2; for (let i = 0; i < cells && count.snowed < 60; i++) for (const fall of fallsOfNode(landform, i * 7919 % cells)) {
    const d = { x: fall.dir[0], y: fall.dir[1], z: fall.dir[2] }; if (fall.high < FALLS.high || planet.snowWeightAt(d, planet.height(d, planet.fullMaxFreq)) < .5) continue; count.snowed++; assert.equal(siteOf(planet, fall), null, `${body} of ${system}: a step under snow is no waterfall`);
  }
  parentPort.postMessage(count);
} else {
  const others = [[HOME_SYSTEM_ID, 'planet-0', 14], ['MW-0925', 'planet-2', 8], ['MW-0903', 'planet-0', 8], ['MW-0905', 'planet-0', 8]].map(([system, body, looks]) => new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { system, body, looks } }); worker.once('message', (count) => done({ system, body, ...count })); worker.once('error', fail);
  }));
  const home = Object.assign(worldOf(HOME_SYSTEM_ID, 'planet-0'), { bodyId: 'planet-0' }), { R } = home, key = Places.key(HOME_SYSTEM_ID, 'planet-0');

  // ---- the first job of all: one that is easy to find and good to look at, by day, with ground to set down on
  const { job } = LETTERS.find(({ id }) => id === 'first-wall'), first = holds(home, { dir: { x: job.dir[0], y: job.dir[1], z: job.dir[2] } }, 'the first job');
  assert.ok(first.high > 40 && first.wide > 20 && first.walked && !first.wood, `it is a great one, seen from the ground too, and that is no wood (${first.high.toFixed(0)} x ${first.wide.toFixed(0)})`);
  const sky = new SkyEvents(generateSystemSpec(seed, catalog.getSystem(HOME_SYSTEM_ID)));
  for (let hour = 23; hour <= 31; hour++) assert.ok(sky.sun('planet-0', hour).dot(v(first.dir).normalize()) > .12, `the sun is up there ${((hour - 19) * 3).toFixed(0)} minutes after the morning in port`);
  const marks = new Places({ getItem: () => null, setItem() {} }).of(key).filter(({ kind }) => kind === 'falls'); assert.ok(marks.length); for (const mark of marks) holds(home, mark, 'picked by eye');

  // ---- the ship's program brings her before it, turned to it, with nothing in between
  const sights = [first, ...[[.61529, .47618, .62823], [.58107, .41973, .69727], [-.15265, -.61891, .77048]].map(([x, y, z]) => trueFall(home, { x, y, z }).site)];
  // (the first job is flown to from over the port, a thousand kilometres, at the few pictures a second of a slow machine, and at many)
  const round = TIANQUE.longitude * Math.PI / 180, below = new V(Math.cos(round), 0, Math.sin(round)); assert.ok(below.angleTo(v(first.dir)) * R < 1.2e6, 'and not half a world away');
  // (and what lies under the port is mostly land, with a sea in it: whoever leaves it looks down on that)
  { let land = 0, all = 0; const from = below.clone().multiplyScalar(R + TIANQUE.altitude), horizon = Math.acos(R / (R + TIANQUE.altitude)), side = new V(0, 1, 0), east = new V().crossVectors(side, below); for (let i = 0; i < 400; i++) { const a = i * 2.39996, r = horizon * Math.sqrt((i + .5) / 400), d = below.clone().multiplyScalar(Math.cos(r)).addScaledVector(side, Math.sin(r) * Math.sin(a)).addScaledVector(east, Math.sin(r) * Math.cos(a)); const to = d.clone().multiplyScalar(R).sub(from), far = to.length(), w = -to.dot(d) / far ** 3; all += w; if (home.height(d, 512) > home.seaLevel) land += w; } assert.ok(land / all > .5 && land / all < .95, `land under the port: ${(100 * land / all).toFixed(0)}%`); }
  const { rig: late } = fly(home, first, below, 'the first job, from the port', { high: 390000, hz: 9 }); assert.ok(late.seconds < 240); fly(home, first, below, 'the first job, from the port', { high: 390000, hz: 50 });
  for (const [i, site] of sights.entries()) for (const km of i ? [30] : [60, 1]) {
    const stand = v(site.stand).normalize(), start = stand.clone().applyAxisAngle(new V(.3, .5 + i, .4).cross(stand).normalize(), km * 1000 / R), of = `fall ${i} from ${km} km`, { rig, program } = fly(home, site, start, of), water = v(site.water);
    if (!i) assert.ok(findLandingSite(home, rig.nav.pos.clone(), rig.nav.quat.clone(), { horizonQuat }).landable, `${of}: and there is ground to set down on`);
    // whoever slept through it wakes to the same picture
    const pose = WorldCourse.settle({ body: home, place: program.end.place, end: program.end }, start, { pos: new V(), quat: new Quaternion() }), look = water.clone().sub(pose.pos).normalize().applyQuaternion(pose.quat.clone().invert());
    assert.ok(look.z < -.99 && look.y > 0 && Math.abs(look.x) < .01 && Math.abs(pose.pos.length() - R - site.over) < 1, `${of}: also out of the bunk`);
  }

  // ---- a goal out of an old save, among the snows, becomes the true one, and that is said; a good one stays
  const bad = [[.61443, .48188, .62471], [.61529, .47618, .62823], [.58059, .41535, .70029]], said = [];
  for (const [x, y, z] of [...bad, job.dir]) {
    const places = new Places({ getItem: () => null, setItem() {} }); places.setGoal({ key, kind: 'falls', dir: { x, y, z } }); const was = places.goal;
    const wrist = Object.assign(Object.create(WristInGame.prototype), { places, map: {}, g: { wrist: { key: () => key }, say: (words) => said.push(words()) } }), site = wrist.sight(home);
    assert.ok(site, 'there is one to go to'); holds(home, { dir: places.goalOn(key) }, 'instead of an old goal'); assert.equal(wrist.sight(home), site);
    assert.equal(places.goal === was, [x, y, z].join() === job.dir.join(), 'only what was wrong is changed'); assert.ok(angleTo(places.goalOn(key), { x, y, z }) * R < FALLS.other);
  }
  assert.equal(said.length, bad.length, 'and it is told each time');

  const told = await Promise.all(others); for (const { first, system } of told) assert.ok(first, `the map of ${system} begins with one`); 
  // (A fall is among what is offered about one place in six. Held against the rule that asked for neither water nor snow, over 78 places of these
  // worlds: that one offered 14, of which 9 were true; this one 12, all true, and no place that had a true one before is without one.)
  const offered = told.reduce((sum, { around, ahead }) => sum + around + ahead, 0); assert.ok(offered >= 4, `and more are offered on the way: ${offered}`);
  assert.ok(told.reduce((sum, { snowed }) => sum + snowed, 0) > 60, 'steps under snow there are, and none of them is told of');
  console.log(`falls ok: ${told.map(({ system, body, first, around, ahead, snowed }) => `${system}/${body} ${first}+${around}+${ahead}, ${snowed} under snow`).join('; ')}`);
}
