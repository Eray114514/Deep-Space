// Rides a way on paper, as the film will: where it flies, for how long and how far down, what is done there, and whether
// it is stood. Nothing is drawn. node tools/cinema/stuntrun.js <shots.json> [name ...] [--find]
//   shots.json: { name: { star, body, sport, dir, way?, from?, top?, carve?, script? } }
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { generateSystemSpec } from '../../src/astronomy.js';
import { GalaxyCatalog } from '../../src/galaxy-layout.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../../src/world-config.js';
import { Stunts, wayOf } from './stunts.js';
globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const { Planet } = await import('../../src/planet.js'), { runFrom } = await import('../../src/atlas/slopes.js'), { trailFrom } = await import('../../src/surface/ibex/race-course.js'), { Ride } = await import('../../src/surface/board/ride.js'), { IbexRide } = await import('../../src/surface/ibex/ride.js');
const V = THREE.Vector3, seed = getGalaxyConfig().seed, catalog = new GalaxyCatalog(seed), worlds = {};
export function worldOf(star, body) {
  const tuning = (bodyId) => resolveBodyTuning({ galaxyId: ACTIVE_GALAXY_ID, seed, systemId: star, bodyId });
  return worlds[star + body] ??= (() => { const spec = applySystemBodyTuning(generateSystemSpec(seed, catalog.getSystem(star)), tuning).bodies.find((b) => b.bodyId === body); return Object.assign(new Planet({ ...spec, tuning: tuning(body), posUniv: new V(), deferRoots: true }), { spec }); })();
}
/** The country about a place, laid out flat: heights kept every half metre. */
export class Flat {
  constructor(planet, middle, cell = .5) { const up = this.up = middle.clone().normalize(); this.planet = planet; this.cell = cell; this.e = new V(up.z, 0, -up.x).normalize(); this.n = new V().crossVectors(up, this.e); this.base = planet.height(up, planet.fullMaxFreq); this.kept = new Map(); this.d = new V(); }
  toPatch(local, out) { const r = local.length(), { e, n, up, planet } = this, c = local.dot(up) / r, x = local.dot(e) / r, z = -local.dot(n) / r, k = Math.acos(Math.min(1, c)) / Math.max(1e-12, Math.hypot(x, z)) * planet.R; return out.set(x * k, r - planet.R - this.base, z * k); }
  dir(x, z, out) { const m = Math.hypot(x, z), a = m / this.planet.R, s = m ? Math.sin(a) / m : 0; return out.copy(this.up).multiplyScalar(Math.cos(a)).addScaledVector(this.e, x * s).addScaledVector(this.n, -z * s); }
  toLocal(p, out) { const { x, y, z } = p; return this.dir(x, z, out).multiplyScalar(this.planet.R + this.base + y); }
  node(i, j) { const k = i * 100003 + j; let h = this.kept.get(k); if (h === undefined) { h = this.planet.height(this.dir(i * this.cell, j * this.cell, this.d), this.planet.fullMaxFreq) - this.base; this.kept.set(k, h); } return h; }
  height(x, z) { const u = x / this.cell, v = z / this.cell, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j; return (this.node(i, j) * (1 - a) + this.node(i + 1, j) * a) * (1 - b) + (this.node(i, j + 1) * (1 - a) + this.node(i + 1, j + 1) * a) * b; }
  ahead(x, z) { return this.height(Math.round(x / 2) * 2, Math.round(z / 2) * 2); }
}
export function ridden(shot, { seconds = Number(process.env.SECS ?? 120), dt = 1 / 60 } = {}) {
  const planet = worldOf(shot.star, shot.body), board = shot.sport === 'board';
  const run = shot.path ? { path: shot.path, long: 0, drop: 0 } : (board ? runFrom : trailFrom)(planet, new V(...shot.dir)); if (!run) return null;
  const way = wayOf(run.path, planet.R), ground = new Flat(planet, way[way.length >> 1]), make = { height: (x, z) => ground.height(x, z), ahead: (x, z) => ground.ahead(x, z), gravity: planet.gravity }, ride = board ? new Ride(make) : new IbexRide(make);
  const from = Math.round((shot.from ?? 0) / 4), a = ground.toPatch(way[from].clone().multiplyScalar(planet.R), new V()), b = ground.toPatch(way[from + 2].clone().multiplyScalar(planet.R), new V()); ride.reset(a.x, a.z, Math.atan2(-(b.x - a.x), -(b.z - a.z)));
  const rider = new Stunts({ ...shot, script: structuredClone(shot.script ?? []), ride, ground, way, sport: shot.sport, from }), input = {}, said = []; let falls = 0, fast = 0, up = null, sum = 0, n = 0;
  for (let t = 0; t < seconds && !rider.done; t += dt) {
    const was = ride.grounded; ride.update(dt, rider.drive(dt, input)); const y = (board ? ride.pos : ride.mass).y; fast = Math.max(fast, ride.speed); sum += ride.speed; n++;
    if (was && !ride.grounded) up = { t, y, v: ride.speed, s: Math.round(rider.i * 4) };
    for (const e of ride.events.splice(0)) { if (e.kind === 'fall') falls++; if (/land|fall|down/.test(e.kind) && up && (e.air ?? t - up.t) > .9) said.push({ t: +up.t.toFixed(1), s: up.s, air: +(t - up.t).toFixed(2), fell: Math.round(up.y - y), v: Math.round(up.v), hit: +(e.impact ?? 0).toFixed(1), did: rider.log.filter((l) => l.t >= up.t - .1).map(({ trick }) => ['over', 'half', 'grab', 'acts'].filter((k) => trick[k]).map((k) => k + ':' + trick[k]).join('+')).join(' | ') || '-', ...(e.kind === 'fall' ? { FALL: 1 } : e.saved ? { saved: 1 } : {}) }); }
  }
  return { run, way, said, falls, fast, mean: sum / n, time: rider.t, done: rider.done, wide: rider.wide };
}
if (process.argv[1]?.endsWith('stuntrun.js')) {
  const shots = JSON.parse(readFileSync(process.argv[2], 'utf8')), names = process.argv.slice(3);
  for (const [name, shot] of Object.entries(shots)) { if (names.length && !names.includes(name)) continue; const t0 = Date.now(), r = ridden(shot); if (!r) { console.log(`## ${name}: no way down`); continue; }
    console.log(`## ${name} ${worldOf(shot.star, shot.body).spec.name} ${shot.sport}: ${Math.round(r.run.long)} m, ${Math.round(r.run.drop)} down, ${r.time.toFixed(0)} s, mean ${r.mean.toFixed(0)} top ${r.fast.toFixed(0)} m/s, ${r.falls} falls${r.done ? '' : ', NOT to the end'} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    for (const s of r.said) console.log('  ' + Object.entries(s).map(([k, v]) => `${k} ${v}`).join('  ')); }
}
