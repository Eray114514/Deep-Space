// Which worlds stand on a landform map, what theirs is made from, and the
// maps themselves. A map takes seconds to solve, so it is asked for ahead of
// time on a thread of its own; a body built sooner solves it on the spot.
import { clamp } from '../noise.js';
import { makeRng } from '../rng.js';
import { buildLandform } from './build.js';
import { beltsFor } from '../climate-belts.js';
import { scriptBack, scriptLost } from '../worker-loss.js';

const KEEP = 8, THREADS = 2, maps = new Map(), pending = new Map();
let crew = null, serial = 0, losses = 0;

const AT_HOME = /:[pm]:0,0,0:/;                   // (the home world is as it was chosen)
// A volcano or a mass of hard rock that stands alone in low country: on two worlds in five, one or two.
function loneOn(seed, R) { const rng = makeRng(seed + ':lone:0'); return AT_HOME.test(seed) || R < 8e5 || rng() > 0.4 ? {} : { lone: rng() < 0.6 ? 1 : 2 }; }

// A great volcano, its cone still whole: one on every third living world. Where it stands is asked of the map;
// that of the home world has its place (world-config.js).
function hillOn(seed, R, tuning) { const rng = makeRng(seed + ':landform:fire-hill:0'); return tuning?.volcano ? { hill: { dir: [...tuning.volcano.direction], high: tuning.volcano.high } } : AT_HOME.test(seed) || R < 8e5 || rng() > 0.34 ? {} : { hill: {} }; }

export function landformSpec({ seed, R, type, formation, tuning }) {
  // acid stands in the lowest basins only, and what holds a slope is the rock
  if (type === 'toxic') return { seed, R, water: true, land: 0.85 + 0.08 * makeRng(seed + ':minerals')(), islands: 0.3,
    activity: clamp((formation?.tectonicActivity ?? 0.75) * 0.8, 0.45, 0.9), relief: 1, snow: 2400, rain: 0.34, ...loneOn(seed, R) };
  if (type !== 'lush' && type !== 'ocean') return null;
  const wet = type === 'ocean' ? 0.17 : 0.78 * (1 - (formation?.climate?.sea?.coverage ?? 0.54));
  const { where, cold } = beltsFor({ seed, type, formation, tuning });
  return { seed, R, water: true, ...(where && { where, cold }), land: tuning?.landShare ?? clamp(wet, 0.05, 0.7), islands: type === 'ocean' ? 0.95 : 0.5,
    activity: clamp((formation?.tectonicActivity ?? 0.75) * 0.8, 0.2, 0.9), relief: 1,
    // the height of the snow line on the equator, as Planet's palette has it
    snow: Math.round(clamp(((formation?.climate?.meanK ?? 288) - 261) / 0.0061 * 0.78, 900, 4600)),
    rain: clamp(formation?.climate?.rain ?? 0.5, 0, 1), ...(type === 'lush' ? { ...loneOn(seed, R), ...hillOn(seed, R, tuning) } : {}) };
}

const keyOf = (spec) => JSON.stringify(spec);

export function storeLandform(spec, map) {
  const key = keyOf(spec); maps.delete(key); maps.set(key, map);
  if (maps.size > KEEP) maps.delete(maps.keys().next().value);
  return map;
}

// Whether a world could be built now without stopping to solve its land.
// Where it could not, its map is on order.
export function landformReady(spec) {
  if (!spec || maps.has(keyOf(spec))) return true;
  requestLandform(spec);
  return !crew;
}

// Ask for a map ahead of time. Resolves once it is kept, or once it is clear
// that no thread will make it.
export function requestLandform(spec) {
  const key = keyOf(spec);
  if (maps.has(key)) return Promise.resolve();
  if (pending.has(key)) return pending.get(key).promise;
  if (typeof Worker === 'undefined' || crew === false) return Promise.resolve();
  try { crew ??= Array.from({ length: THREADS }, hire); } catch { dismiss(); return Promise.resolve(); }
  const job = { id: ++serial, spec }; job.promise = new Promise((done) => { job.done = done; });
  pending.set(key, job);
  if (crew.length) give(job);
  return job.promise;
}

function give(job) {
  const worker = job.worker = crew.reduce((a, b) => b.jobs < a.jobs ? b : a);
  worker.jobs++; worker.postMessage({ id: job.id, spec: job.spec });
}

function hire() {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.jobs = 0;
  worker.onmessage = ({ data }) => {
    worker.heard = true; losses = 0; worker.jobs--;
    for (const [key, job] of pending) if (job.id === data.id) { pending.delete(key); storeLandform(job.spec, data.map); job.done(); }
  };
  worker.onerror = (event) => { if (worker.heard || !scriptLost(event)) dismiss(); else miss(worker); };
  return worker;
}

// The script of one did not come down: what it was given waits for another.
function miss(worker) {
  if (!crew || !crew.includes(worker)) return;
  crew.splice(crew.indexOf(worker), 1); worker.terminate();
  const left = [...pending.values()].filter((job) => job.worker === worker);
  for (const job of left) job.worker = null;
  scriptBack(new URL('./worker.js', import.meta.url), losses++).then(() => {
    if (!crew) return;
    crew.push(hire());
    for (const job of pending.values()) if (!job.worker) give(job);
  }, dismiss);
}

// No thread will come: whoever waits is let go, and solves its own land.
function dismiss() {
  for (const worker of crew || []) worker.terminate();
  crew = false;
  for (const job of pending.values()) job.done();
  pending.clear();
}

export function landformMap(spec) { return maps.get(keyOf(spec)) ?? storeLandform(spec, buildLandform(spec)); }
