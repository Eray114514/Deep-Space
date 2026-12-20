// A 96 km great-circle transect is independent of the current render LOD.
// node tools/planet-transects.js out [baseline/routes.json]
import { Vector3 } from 'three';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Planet } from '../src/planet.js';
import { census } from './planet-census.js';
import { sphere } from './planet-survey.js';
import { makeRng } from '../src/rng.js';

const [out, reference] = process.argv.slice(2);
const stars = new Map(census().rows.map(r => [r.key, r]));
const home = '0,0,0/planet-0';
const planets = new Map();
function sample(key) {
  if (!planets.has(key)) {
    const { body, tuning } = stars.get(key);
    planets.set(key, new Planet({ ...body, tuning, posUniv: new Vector3(), deferRoots: true, streamWeather: true }));
  }
  return planets.get(key);
}

function profile({ key, axis, forward }, step) {
  const p = sample(key);
  const a = new Vector3(...axis), b = new Vector3(...forward), d = new Vector3();
  const heights = [];
  for (let m = 0; m <= 96000; m += step) {
    d.copy(a).multiplyScalar(Math.cos(m / p.R)).addScaledVector(b, Math.sin(m / p.R));
    heights.push(Math.round(p.height(d, p.fullMaxFreq) - (p.hasLiquid ? p.seaLevel : p.landDatum)));
  }
  const visible = heights.map(h => p.hasLiquid ? Math.max(0, h) : h);
  const spans = [];
  for (let i = 0; i + 8000 / step < visible.length; i += 8000 / step) {
    const block = visible.slice(i, i + 8000 / step + 1);
    spans.push(Math.max(...block) - Math.min(...block));
  }
  return { min: Math.min(...heights), max: Math.max(...heights), spans, step, heights };
}

function candidates(key) {
  const rng = makeRng(key + ':transects:1');
  return sphere(256).points.map(d => {
    const axis = d.toArray();
    const forward = new Vector3(0, 1, 0).cross(d).normalize().applyAxisAngle(d, rng() * 6.28318530718).toArray();
    const route = { key, axis, forward };
    return { ...route, ...profile(route, 2000) };
  }).filter(r => r.min > 30 && Math.abs(r.axis[1]) < .79);
}
function pick() {
  const rows = candidates(home);
  const ordinary = rows[Math.floor(makeRng('ordinary:1')() * rows.length)];
  const rank = rows.filter(r => r !== ordinary).sort((a, b) => a.max - a.min - (b.max - b.min));
  const selected = [ordinary, rank[Math.floor(rank.length * .22)], rank.at(-1)];
  // Original near neighbour, median-distance world, independent holdout.
  for (const key of ['MW-0611/planet-4', 'MW-0181/planet-1', 'MW-0378/planet-0']) {
    const a = candidates(key);
    selected.push(a[a.length >> 1]);
  }
  return selected.map(({ key, axis, forward }, i) => ({
    id: ['ordinary', 'plain', 'range', 'near', 'median', 'holdout'][i], key, axis, forward,
  }));
}
const routes = reference ? JSON.parse(await readFile(reference, 'utf8')) : pick();
const results = routes.map(r => ({ ...r, ...profile(r, 250) }));
await mkdir(out, { recursive: true });
for (const [k, list] of Object.entries({ routes, profiles: results })) {
  await writeFile(out + '/' + k + '.json', JSON.stringify(list, null, 2));
}
for (const r of results) console.log(r.id, r.min, r.max, r.spans.join(' '));
