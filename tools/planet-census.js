// The same catalogue, authored overrides and scale projection used by Universe.
import { createHash } from 'node:crypto';
import { Worker, workerData, parentPort, isMainThread } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { GalaxyCatalog, flightCatalog } from '../src/galaxy-layout.js';
import { generateSystemSpec } from '../src/astronomy.js';
import { ACTIVE_GALAXY_ID as galaxyId, getGalaxyConfig, resolveBodyTuning, applySystemBodyTuning } from '../src/world-config.js';
import { measureBody } from './planet-survey.js';

export const seed = getGalaxyConfig(galaxyId).seed;
export const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
// Existing art/QA targets have already influenced development.
export const holdout = id => !['0,0,0', 'MW-0001', 'MW-0002'].includes(id)
  && parseInt(hash(['survey-1', id]).slice(0, 8), 16) % 5 === 0;
// First four-moon family in the holdout sorted by hash(parent key) at 689a8e92.
export const blindParent = 'MW-0861/planet-5';
export const fixtures = [
  '0,0,0/planet-0', '0,0,0/planet-1', '0,0,0/planet-2', '0,0,0/planet-3-moon-0',
  '0,0,0/planet-0-moon-0', 'MW-0001/planet-0-moon-0', 'MW-0001/planet-1',
  'MW-0001/planet-3-moon-0', 'MW-0001/planet-3-moon-1',
  'MW-0002/planet-0', 'MW-0002/planet-1', 'MW-0002/planet-3',
  ...[0, 1, 2, 3].map(i => 'MW-0002/planet-7-moon-' + i),
  ...[0, 1, 2, 3].map(i => blindParent + '-moon-' + i),
];

export function system(star) {
  const systemId = star.id;
  const tuning = bodyId => resolveBodyTuning({ galaxyId, seed, systemId, bodyId });
  const raw = generateSystemSpec(seed, star);
  const authored = applySystemBodyTuning(raw, tuning, null);
  const live = applySystemBodyTuning(raw, tuning);
  const rows = live.bodies.map(body => ({
    key: systemId + '/' + body.bodyId, systemId, holdout: holdout(systemId), body,
    tuning: tuning(body.bodyId),
  }));
  return { rows, digest: hash([star.positionCells, raw, authored, live, rows.map(r => r.tuning)]), raw, authored };
}

function snapshot(b) {
  return [b.type, b.radius, b.orbit.renderRadius, b.orbit.periodHours];
}

export function census(records = flightCatalog(new GalaxyCatalog(seed)).records) {
  const rows = [], digests = [], invalid = [];
  for (const star of records) {
    const { rows: bodies, digest, raw, authored } = system(star);
    digests.push([star.id, digest]);
    const rawById = new Map(raw.bodies.map(b => [b.bodyId, b]));
    const tunedById = new Map(authored.bodies.map(b => [b.bodyId, b]));
    for (const row of bodies) {
      const { body: b, key } = row;
      const { renderRadius, periodHours, eccentricity: e } = b.orbit;
      if (b.parentId && !bodies.some(p => p.body.bodyId === b.parentId)) invalid.push([key, 'orphan']);
      if (![b.massEarth, b.radius, b.equilibriumK, renderRadius, periodHours].every(v => v > 0 && Number.isFinite(v))
          || !(e >= 0 && e < 1)) invalid.push([key, 'invalid physical or projected value']);
      rows.push({ ...row, raw: snapshot(rawById.get(b.bodyId)), authored: snapshot(tunedById.get(b.bodyId)) });
    }
  }
  if (new Set(rows.map(r => r.key)).size !== rows.length) throw Error('Duplicate canonical ID');
  const moons = rows.filter(r => r.body.isMoon);
  const groups = Object.values(Object.groupBy(moons, r => r.systemId + '/' + r.body.parentId)).filter(g => g.length > 1);
  const counts = list => Object.fromEntries(Object.entries(Object.groupBy(list, r => r.body.type))
    .map(([k, v]) => [k, v.length]).sort());
  const summary = {
    seed, systems: records.length, holdoutSystems: records.filter(s => holdout(s.id)).length,
    bodies: rows.length, landable: rows.filter(r => r.body.landable).length,
    planets: counts(rows.filter(r => !r.body.isMoon)), moons: counts(moons),
    groups: groups.length, allIce: groups.filter(g => g.every(r => r.body.type === 'ice')).length,
    hotMoons: counts(moons.filter(r => r.body.equilibriumK > 620)), invalid,
    fingerprint: hash(digests.sort()),
  };
  return { rows, summary };
}

export function catalogueRow({ key, holdout, body: b, tuning, raw, authored }) {
  return {
    key, holdout, name: b.name, parent: b.parentId, landable: b.landable, raw, authored, projected: snapshot(b),
    tuning, massEarth: b.massEarth, equilibriumK: b.equilibriumK, eccentricity: b.orbit.eccentricity,
    primaryAU: b.isMoon ? null : b.orbit.semiMajorAU, formation: b.formation,
  };
}

if (!isMainThread && workerData?.survey) {
  const { rows, count, phases } = workerData;
  parentPort.postMessage(rows.map(row => measureBody(row, count, phases)));
}

// Bounded workers, deterministic result order. Do not run during frame captures.
export async function survey(rows, count, phases = [0], workers = Math.min(8, availableParallelism())) {
  const groups = Array.from({ length: Math.min(rows.length, workers) }, () => []);
  rows.forEach((row, i) => groups[i % groups.length].push(row));
  const result = await Promise.all(groups.map(batch => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { survey: true, rows: batch, count, phases },
    });
    let measured;
    worker.once('message', data => { measured = data; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code || measured?.length !== batch.length) reject(Error('Incomplete survey worker: ' + code));
      else resolve(measured);
    });
  })));
  const byKey = new Map(result.flat().map(r => [r.key, r]));
  return rows.map(r => byKey.get(r.key));
}
