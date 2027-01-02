// Races for the bicycle: that the same place gives the same one, on a green world, on ice and on
// a moon with no air, and that those made of light ride it: node tools/ibexracetest.js [-v]
import assert from 'node:assert/strict';
import * as THREE from 'three';
globalThis.window ??= globalThis;
const { Planet } = await import('../src/planet.js'), { TerrainHeightField } = await import('../src/terrain-height-field.js'), { canonicalHomeBody } = await import('./canonical-planet-fixture.js');
const { findCourse, likely, planned, revive, trailFrom, worth } = await import('../src/surface/ibex/race-course.js'), { BikeDummy } = await import('../src/surface/ibex/race-dummy.js'), { points, charge, told } = await import('../src/surface/ibex/race-points.js'), { worldOf } = await import('../src/surface/race/planner.js');
const loud = process.argv.includes('-v'), say = (...a) => loud && console.log(...a), V = THREE.Vector3, began = performance.now();
const world = (bodyId) => { const { spec, tuning } = canonicalHomeBody({ bodyId }); return new Planet({ ...spec, tuning, posUniv: new V(), deferRoots: true }); };

{ // what is done in the air
  const e = { kind: 'land', air: 1.4, turns: 0, over: 0, tricks: [] }, worths = [e, { ...e, tricks: ['whip'] }, { ...e, turns: 360 }, { ...e, over: 1 }, { ...e, over: 1, turns: 360, tricks: ['superman'] }].map(points); for (let i = 1; i < worths.length; i++) assert.ok(worths[i] > worths[i - 1], worths.join()); assert.equal(points({ ...e, kind: 'fall', over: 2 }), 0); assert.equal(points({ ...e, air: .5 }), 0); assert.ok(points({ ...e, tricks: ['whip', 'whip'] }) < points({ ...e, tricks: ['whip', 'table'] }), 'the same again is worth less'); assert.ok(charge(300) > .2 && charge(5000) === 1); assert.equal(told({ kind: 'land', turns: -1 }).turns, -360);
}
for (const [body, at, reach] of [['planet-0', [.12398, -.681896, -.720865], 900], ['planet-1-moon-0', [.222404, .974954, -.000204], 700], ['planet-2', [.44151, -.575739, -.688181], 700]]) {
  const planet = world(body), dir = new V(...at).normalize(), { course, far } = findCourse(planet, dir, { reach }); assert.ok(course && far < 3200, `${body}: there is a race`); const { medals, line, gates, chart } = course;
  say(body, course.kind, `${course.long.toFixed(0)} m, down ${course.drop.toFixed(0)} m, ${gates.length} gates, ${chart.ramps.length} ramps, ${far.toFixed(0)} m off`, medals);
  assert.ok(course.long > 330 && course.drop > 20 && gates.length >= (course.g < 5 ? 3 : 4) && gates.at(-1).last && course.sport === 'bike'); assert.ok(medals.gold < medals.silver && medals.silver < medals.bronze && medals.gold > 34 && medals.bronze < 170, JSON.stringify(medals)); for (const p of course.par) assert.ok(p.missed <= 1 && p.fell <= 2 && p.airs >= 1, `${p.name} missed ${p.missed}, fell ${p.fell}`);
  // out of a thread, and out of a drawer, it is the same
  const { snapshot, more } = structuredClone(worldOf(planet)), field = Object.assign(TerrainHeightField.fromSnapshot(snapshot), { gravity: more.gravity, landTCurve: more.landTCurve ?? undefined }); field.pal = { ...field.pal, ...more.pal }; if (body !== 'planet-2') assert.deepEqual(planned(findCourse(field, dir, { reach }).course), planned(course), `${body}: told from a copy of the planet it is the same`);
  const again = revive(planet, JSON.parse(JSON.stringify(planned(course)))), time = (c) => { const d = new BikeDummy(c, { risk: .5, seed: 'same' }); d.run(200); return d.finished; }; assert.equal(time(again), time(course), 'out of a drawer it is the same');
  // whatever a frame takes, and the more one dares the sooner one is down
  const a = new BikeDummy(course, { risk: .6, seed: 'x' }), b = new BikeDummy(course, { risk: .6, seed: 'x' }); for (let i = 0; i < 1200; i++) a.update(1 / 60); for (let i = 0; i < 480; i++) b.update(1 / 24); assert.ok(a.ride.mass.distanceTo(b.ride.mass) < 1.5, `${a.ride.mass.distanceTo(b.ride.mass)} m apart`);
  const times = [.1, .45, .8].map((risk) => { let sum = 0; for (const seed of 'pq') { const d = new BikeDummy(course, { risk, sure: true, seed }); d.run(260); assert.ok(d.finished, `${body}: risk ${risk} comes down`); assert.equal(d.unstuck, 0, `${body}: risk ${risk} sticks`); sum += d.finished / 2; } return sum; }); say('  dared', times.map((t) => t.toFixed(1)).join(' ')); assert.ok(times[0] > times[2] + 3, times.join());
  // at the start they stay where they are
  const w = new BikeDummy(course, { risk: .5 }), from = w.ride.mass.clone(); for (let i = 0; i < 240; i++) w.waits(1 / 60, i > 180); assert.ok(w.ride.mass.distanceTo(from) < .5, `at the start it rolls ${w.ride.mass.distanceTo(from).toFixed(2)} m`);
  // nobody waits for the start in the crown of a tree
  if (body === 'planet-0') { const wood = [[6, 0], [14, 2], [22, -2]].map(([s, off]) => { const p = line.beside(s, off); return { root: chart.toLocal(new V(p.x, chart.snow(p.x, p.z), p.z), new V()), radius: .4 }; }), out = findCourse(planet, dir, { reach, trees: wood }).course; assert.ok(out); let near = 99; for (const t of wood) { const q = out.chart.fromLocal(t.root, new V()); near = Math.min(near, Math.hypot(out.start.x - q.x, out.start.z - q.z)); } say('  start in a wood', near.toFixed(1)); assert.ok(near > 6, `the start is ${near.toFixed(1)} m from a tree`); }
  // what stands in the way is gone round
  if (body === 'planet-0') { const trees = [.22, .41, .63, .8].map((k, i) => { const p = line.beside(course.long * k, [0, 1, -1, .5][i]); return { root: chart.toLocal(new V(p.x, chart.snow(p.x, p.z), p.z), new V()), radius: [.4, 1.2, .8, 1.5][i] }; }), past = findCourse(planet, dir, { reach, trees }).course; assert.ok(past); if (past.id === course.id) { let least = 99; for (const o of past.stones) if (o.s > 0 && o.s < past.long) least = Math.min(least, Math.abs(o.off) - o.r); say('  trees', past.stones.length, 'nearest', least.toFixed(1)); assert.ok(least > .9, `${least} m between the line and a tree`); } }
}
{ const planet = world('planet-1'), sea = new V(0, 1, 0); for (let k = 0; k < 400; k++) { sea.set(Math.sin(k), Math.cos(k * 1.7), Math.cos(k)).normalize(); if (planet.height(sea, planet.fullMaxFreq) < planet.seaLevel - 60) break; } assert.equal(trailFrom(planet, sea), null, 'none on the sea'); assert.equal(worth(null), 0); assert.ok(Array.isArray(likely(planet, sea, 400))); }
console.log(`ibex races: ok (${((performance.now() - began) / 1000).toFixed(1)} s)`);
