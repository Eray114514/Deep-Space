// The hills people send one another to: each is ridden again on paper, and what is said of its sky looked up. No browser.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { generateSystemSpec } from '../src/astronomy.js';
import { GalaxyCatalog } from '../src/galaxy-layout.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';
import { SkyEvents, finish } from '../src/sky-events.js';
import { GROUNDS, HILLS, HILL_JOBS } from '../src/farshore/grounds.js';
import { LETTERS } from '../src/farshore/letters.js';
import { raceStones } from './race-stones.js';

globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { Planet } = await import('../src/planet.js'), { runFrom } = await import('../src/atlas/slopes.js'), { planCourse } = await import('../src/surface/race/course.js');
const { stonesOf } = await import('../src/surface/race/planner.js'), bike = await import('../src/surface/ibex/race-course.js').catch((e) => { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; return null; });
const V = THREE.Vector3, seed = getGalaxyConfig().seed, catalog = new GalaxyCatalog(seed), worlds = {}, skies = {};
const worldOf = ({ star, body }) => {
  const tuning = (bodyId) => resolveBodyTuning({ galaxyId: ACTIVE_GALAXY_ID, seed, systemId: star, bodyId }), spec = applySystemBodyTuning(generateSystemSpec(seed, catalog.getSystem(star)), tuning).bodies.find(({ bodyId }) => bodyId === body);
  return worlds[star + body] ??= { spec, planet: new Planet({ ...spec, tuning: tuning(body), posUniv: new V(), deferRoots: true }) };
};
const spoken = new Set([...HILLS.flatMap(({ posts }) => posts.map(([, , , at]) => at)), ...[...HILL_JOBS, ...LETTERS].map(({ job }) => job)].filter(Boolean).map(({ dir }) => dir));
for (const [id, hill] of Object.entries(GROUNDS)) {
  const { spec, planet } = worldOf(hill), at = new V(...hill.dir), way = new V(...hill.way), sky = skies[hill.star] ??= new SkyEvents(generateSystemSpec(seed, catalog.getSystem(hill.star)));
  assert.ok(spec.landable && Math.abs(at.length() - 1) < 1e-4, id); assert.equal(spoken.has(hill.dir), !hill.shut, `${id}: ${hill.shut ? 'not yet' : 'nobody speaks of it'}`);
  if (hill.sport === 'bike' && !bike) { assert.ok(hill.shut, `${id}: there is no bike`); console.log(`${id}: ${spec.name}, for the bike, not ridden here: there is none yet`); continue; }
  const run = (hill.sport === 'bike' ? bike.trailFrom : runFrom)(planet, at); assert.ok(run && run.long > hill.long * .7 && run.drop > hill.drop * .7, `${id}: ${run?.long} m, ${Math.round(run?.drop)} down`);
  const course = (hill.sport === 'bike' ? bike.planCourse : planCourse)(planet, run); assert.ok(course || hill.free, `${id}: a race is to be had`);
  // (where one is asked to a race it is had between the stones as well, whichever they are)
  if (hill.stand) for (const [sort, field] of Object.entries(await raceStones(planet))) if (field) assert.ok((hill.sport === 'bike' ? bike.planCourse : planCourse)(planet, run, { rocks: stonesOf(field, planet) }), `${id}: a race between its stones (${sort})`);
  // nowhere the sun never comes: what is locked to it has a side like that
  assert.ok(!spec.tidallyLocked || spec.isMoon, `${id}: day and night`); const set = sky.horizon(hill.body, at, 'sunset', 100), rise = sky.horizon(hill.body, at, 'sunrise', 100); assert.ok(set && rise, `${id}: the sun comes up`);
  if (hill.sky === 'dusk') assert.ok(new V().copy(sky.sun(hill.body, set)).normalize().dot(way) < -.9, `${id}: the sun goes down behind`);
  if (hill.sky === 'mouth') for (let n = 0, from = set - 1; n < 6; n++) { const down = sky.horizon(hill.body, at, 'sunset', from), sun = new V().copy(sky.sun(hill.body, down)).normalize(); assert.ok(sun.addScaledVector(at, -sun.dot(at)).normalize().dot(way) > .8, `${id}: the sun goes down where it leads`); from = down + 1; }
  if (hill.sky === 'parent') { const over = new V(-1, 0, 0), high = Math.asin(over.dot(at)) * 180 / Math.PI; assert.ok(high > 5 && high < 30 && over.addScaledVector(at, -over.dot(at)).normalize().dot(way) > .8, `${id}: down toward what it circles`); }
  if (hill.sky === 'black') assert.ok(spec.atmosphere.pressureBar < .01, `${id}: no air`);
  if (hill.sky === 'eclipse') for (let n = 0, from = rise - 1; n < 8; n++) { const up = sky.horizon(hill.body, at, 'sunrise', from), { here } = finish(sky.eclipse(hill.body, at, up)); assert.ok(here && here.hidden > .99 && here.deep - up > 2 && here.deep - up < 6, `${id}: morning ${n}`); from = up + 5; }
  console.log(`${id}: ${spec.name}, ${run.long} m, ${Math.round(run.drop)} down; ${course ? `the race ${Math.round(course.long)} m, gold ${course.medals.gold}` : 'no race'}`);
}
console.log('Grounds: all there.');
