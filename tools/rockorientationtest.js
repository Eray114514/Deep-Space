// Isolate rock orientation on controlled hillsides, then check production
// terrain noise and a real worker snapshot at a cube-face boundary.
// Optional: node tools/rockorientationtest.js <parent of published/, slow/, blocked/>
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Vector3 } from '../vendor/three.core.js';
import { crustFor } from '../src/crust.js';
import { Planet } from '../src/planet.js';
import { buildRockCell } from '../src/rock-placement.js';
import { rockSnapshot, createRockProducer } from '../src/rock-stream.js';
import { discover } from '../src/vegetation/surface-cells.js';

function asset(id, role, w, h, d) {
  return { id, role, flat: role === 'scatter', longest: Math.max(w, h, d),
    footprint: Math.max(w, d) / 2, reach: Math.hypot(w, h, d) / 2, about: { size: [w, h, d] }, mean: { r: .2, g: .2, b: .2 } };
}
function set(family) {
  return {
    outcrop: [asset(family + '-crag', 'outcrop', 12, 6, 6)],
    // The scan's longer axis is Z, while the crag's is X.
    ledge: [asset('shelf', 'ledge', 2, 1.3, 6)],
    boulder: [asset(family + '-block', 'boulder', 3, 2, 2)],
    stone: [asset('stone', 'stone', .8, .65, .6)],
    cobble: [asset('pebble', 'stone', .6, .3, .5)],
    rubble: [asset('rubble', 'scatter', 2, .2, 1)],
    log: [asset('log', 'log', 3, .5, .5)],
  };
}

const far = { cell: 256, lanes: 2, salt: 0x2f6b1d93 };
const blocks = { cell: 96, lanes: 4, salt: 0x7f6a1539, blocks: true };
const near = { cell: 32, lanes: 6, salt: 0x51ed270b };
const crust = { sediment: .78, resistant: .45, extension: .4, strike: 16 };
const hillside = (gx, gy) => ({
  R: 640000, type: 'barren', intSeed: 77231, fullMaxFreq: 1e6, crust,
  biomeAt: () => 'regolith', landMoisture: () => .2, snowWeightAt: () => 0,
  height(u, f, material) {
    if (material) material.ejecta = 1;
    return 1600 + (gx * u.x + gy * u.y) * this.R;
  },
  nC: { noiseD: (x, y, z, out) => out.set(0, 0, 0) },
  nD: { noiseD: (x, y, z, out) => out.set(1, 0, 0) },
});
// a country of joints: too little of it was ever laid down in beds
const jointed = p => ({ ...p, crust: { ...p.crust, sediment: .2 } });
function sample(p, family, tier) {
  const roles = set(family), n = 2 * Math.round(p.R * Math.PI / (4 * tier.cell));
  return Array.from({ length: 64 }, (_, i) => buildRockCell(p, roles, tier,
    { face: 4, x: n/2 + i%8 - 4, y: n/2 + Math.floor(i/8) - 4, n })).flat();
}
const axis = rock => (rock.asset.about.size[0] > rock.asset.about.size[2]
  ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1)).applyQuaternion(rock.quaternion);
function alignment(rocks, role, direction) {
  const group = rocks.filter(r => r.asset.role === role);
  assert.ok(group.length >= 50);
  return group.reduce((sum, r) => sum + axis(r)[direction] ** 2, 0) / group.length;
}

const east = hillside(.24, 0), north = hillside(0, .24);
const original = sample({ ...east, crust: null }, 'strata', far);
const bed = sample(east, 'strata', far), shelves = sample(east, 'strata', blocks);
const joints = sample(jointed(east), 'joint', far);
const before = alignment(original, 'outcrop', 'y'), after = alignment(bed, 'outcrop', 'y');
assert.ok(after > .9 && after > before + .3);
assert.ok(alignment(shelves, 'ledge', 'y') > .9);
assert.ok(alignment(sample(north, 'strata', blocks), 'ledge', 'x') > .9);
const loose = alignment(bed, 'boulder', 'y');
assert.ok(loose > .68 && loose < after - .05, 'Talus keeps a wider spread than the attached bed');
const split = alignment(joints, 'outcrop', 'y');
assert.ok(split > .6 && split < after - .08, 'A secondary joint family breaks the dominant trend');
assert.ok(alignment(sample(jointed(north), 'joint', far), 'outcrop', 'y') > .6, 'The fault trend survives a change in slope');

// Short ripples turn the slope beneath each fragment independently. Loose
// blocks should still share a stronger heading with their own parent.
const ripples = hillside(0, 0);
ripples.height = function (u, f, material) {
  if (material) material.ejecta = 1;
  return 1500 + .7*Math.sin(u.x*this.R*.5) + .6*Math.cos(u.y*this.R*.72);
};
let parent, pairs = 0, inherited = 0;
for (const rock of sample(ripples, 'strata', far)) {
  if (rock.asset.role === 'outcrop') parent = axis(rock);
  else {
    inherited += parent.dot(axis(rock)) ** 2;
    pairs++;
  }
}
assert.ok(pairs > 60 && inherited / pairs > .65, 'Crag and detached blocks lost their common orientation');

// Keep the full seeded population and the support transform, including the
// small fragments placed after a rotated parent.
const forest = { ...hillside(.04, 0), type: 'lush', biomeAt: () => 'forest' };
const steep = hillside(.85, 0);
const normal = r => new Vector3(0, 1, 0).applyQuaternion(r.quaternion);
for (const [tier, p] of [[near, steep], [far, steep], [blocks, steep], [near, forest]]) {
  const plain = sample({ ...p, crust: null }, 'strata', tier);
  const placed = sample(p, 'strata', tier);
  assert.equal(placed.length, plain.length);
  if (p === forest) assert.ok(plain.some(r => r.asset.role === 'log'));
  else if (tier === near) assert.ok(plain.some(r => r.asset.flat));
  for (const [i, rock] of placed.entries()) {
    const ref = plain[i];
    assert.deepEqual(rock.root, ref.root);
    assert.equal(rock.asset.id, ref.asset.id);
    assert.equal(rock.ground, ref.ground);
    assert.equal(rock.scale, ref.scale);
    assert.ok(normal(rock).distanceTo(normal(ref)) < 1e-12);
    if (['stone', 'scatter', 'log'].includes(rock.asset.role)) assert.deepEqual(rock.quaternion, ref.quaternion);
  }
}

const moon = new Planet({ seed: 'rock-strike', name: 'test', type: 'barren', radius: 66000,
  deferRoots: true, posUniv: new Vector3() });
moon.crust = crustFor(moon, { extension: .42, tectonicActivity: .4, metal: .2, ridges: .51, erosion: .6,
  impactRetention: .55, recycling: .12, volcanicActivity: 0, climate: { rain: 0, wind: 0 } });
const seam = new Vector3(1, 0, 1).normalize();
const cells = discover(seam, moon, blocks.cell, 320);
assert.ok(new Set(cells.map(c => c.face)).size > 1);
for (const family of ['strata', 'joint']) {
  const roles = set(family);
  Object.assign(moon.crust, { molten: false, resistant: .4, sediment: family === 'strata' ? .7 : .2 });
  const worker = createRockProducer(structuredClone(rockSnapshot(moon, roles, [blocks])));
  const results = worker([cells.slice().reverse()])[0].reverse();
  assert.ok(results.some(r => r.rocks.length));
  for (const [i, cell] of cells.entries()) {
    const local = buildRockCell(moon, roles, blocks, cell);
    assert.deepEqual(local.map(r => [r.asset.id, r.root.toArray(), r.quaternion.toArray()]),
      results[i].rocks.map(r => [r.id, r.root, r.quaternion]));
  }
}
moon.dispose();
console.log('Squared alignment to the contour', { before, after, loose, split });

if (process.argv[2]) await compareFlights(process.argv[2]);

async function compareFlights(parent) {
  const modes = ['published', 'slow', 'blocked'];
  const flights = await Promise.all(modes.map(async mode => {
    const report = JSON.parse(await readFile(join(parent, mode, 'flight.json'), 'utf8'));
    assert.equal(report.network.mode, mode);
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.stops.map(s => s.name), ['approach', 'stop', 'turn', 'return']);
    for (const stop of report.stops) {
      if (!stop.fingerprints) continue;
      assert.equal(stop.identities, stop.count, mode + ' ' + stop.name + ' missing assigned rocks');
      assert.ok(stop.nearby > 0, mode + ' ' + stop.name + ' empty root sample');
      for (const key of ['terrain', 'catalogue', 'nearby', 'assigned', 'contacts']) {
        assert.match(stop.fingerprints[key], /^[0-9a-f]{64}$/);
      }
    }
    return report;
  }));
  const [fast, slow, blocked] = flights;
  const files = report => [...new Set(report.network.hits.map(r => new URL(r.url).pathname.split('/').pop())
    .filter(file => file.endsWith('.glb')))];
  assert.ok(fast.network.summary.glbOK && slow.network.summary.throttledGlbOK && blocked.network.summary.blocked);
  assert.deepEqual(new Set(files(fast)), new Set(files(slow)), 'Different rock packages requested');
  const counts = s => Object.fromEntries(s.assets.map(a => [a.id, a.count]));
  const recorded = [fast, slow].every(r => r.stops.every(s => s.fingerprints));
  for (const [i, a] of fast.stops.entries()) {
    const b = slow.stops[i], c = blocked.stops[i];
    for (const other of [b, c]) {
      assert.ok(Math.hypot(...a.position.map((v, j) => v - other.position[j])) < .1, a.name + ' camera mismatch');
      if (a.fingerprints && other.fingerprints) {
        assert.equal(a.fingerprints.terrain, other.fingerprints.terrain, a.name + ' terrain changed');
      }
    }
    if (recorded) {
      assert.equal(a.nearby, b.nearby);
      for (const k of ['catalogue', 'nearby', 'assigned', 'contacts']) {
        assert.equal(a.fingerprints[k], b.fingerprints[k], a.name + ' same-site ' + k + ' changed');
      }
    }
    assert.equal(a.count, b.count);
    assert.deepEqual(counts(a), counts(b), a.name + ' same-site per-model draw counts changed');
    assert.equal(a.contacts, b.contacts);
    console.log(a.name, 'drawn (published / slow / blocked)', a.count, b.count, c.count);
  }
  if (recorded) {
    const fixed = fast.stops[1].fingerprints, fallback = blocked.stops[1].fingerprints;
    console.log('Browser snapshots match across transfer speeds. Offline at 40 m', fallback ? {
      sameCatalogue: fixed.catalogue === fallback.catalogue, sameNearbyRoots: fixed.nearby === fallback.nearby,
    } : 'no browser fingerprint');
    return;
  }

  // Older reports have counts but no cross-run root identities. Replay the
  // recorded 40 m position with the corresponding local catalogue. Never fetch
  // packages or persist dimensions. This is separate evidence from a browser.
  const { GalaxyCatalog, flightCatalog } = await import('../src/galaxy-layout.js');
  const { seed, system } = await import('./planet-census.js');
  const { RockField, rockTiers, rockPresence } = await import('../src/rock-field.js');
  const star = flightCatalog(new GalaxyCatalog(seed)).getSystem('MW-0001');
  const { body, tuning } = system(star).rows.find(r => r.body.bodyId === 'planet-0-moon-0');
  const planet = new Planet({ ...body, tuning, posUniv: new Vector3(), deferRoots: true });
  const lib = JSON.parse(await readFile(new URL('../assets/fab/rock/manifest.json', import.meta.url), 'utf8'));
  const ids = new Map(Object.entries(lib.rocks).map(([id, entry]) => [entry.file, id]));
  const set = {};
  // prepareApproach requests each role list in selection order on this moon.
  for (const file of files(fast)) {
    const id = ids.get(file);
    assert.ok(id, 'Local catalogue must match recorded package ' + file);
    // On Lovelace the scatter asset occupies the rubble lane.
    const role = lib.rocks[id].role;
    (set[role === 'scatter' ? 'rubble' : role] ??= []).push(id);
  }
  const digest = rows => createHash('sha256').update(rows.sort().join('\n')).digest('hex');
  function replay(report, field) {
    const s = report.stops[1], camera = new Vector3(...s.position), up = camera.clone().normalize();
    const ground = planet.height(up, planet.fullMaxFreq);
    assert.ok(Math.abs(camera.length() - planet.R - ground - 40) < .1, 'Recorded terrain or pose changed');
    const nearby = [], assigned = [], contacts = [], drawn = Object.fromEntries(s.assets.map(a => [a.id, 0]));
    let candidates = 0;
    for (const tier of field.tiers) {
      field.schedule(tier, up);
      for (const cell of tier.queue) for (const rock of field.build(tier, cell)) {
        candidates++;
        const key = [rock.asset.id, ...rock.root.toArray()].join('/');
        if (rock.up.distanceToSquared(up) * planet.R ** 2 < 96 ** 2) nearby.push(key);
        const distance = rock.root.distanceTo(camera);
        const grown = rockPresence(distance, rock.reach, rock.asset.flat, tier.radius, tier.padding, tier.regolith);
        if (grown < .02) continue;
        assigned.push(key);
        drawn[rock.asset.id]++;
        if (distance < 540 && !rock.asset.flat && rock.footprint * grown > .45) contacts.push(key);
      }
    }
    assert.deepEqual(drawn, counts(s), 'Replay did not reproduce per-model draw counts');
    assert.equal(contacts.length, s.contacts);
    console.log('Node replay', report.network.mode, { ground, candidates, nearby: nearby.length,
      assigned: assigned.length, contacts: contacts.length });
    return { nearby: digest(nearby), assigned: digest(assigned), contacts: digest(contacts) };
  }
  const result = [];
  for (const report of flights) {
    assert.equal(planet.intSeed, report.info.seed);
    const field = new RockField({ reach: 1.2 });
    field.planet = planet;
    field.set = set;
    field.tiers = rockTiers(field.reach, true);
    await field.beginScans(report === blocked ? { rocks: {} } : lib, (_, id) =>
      Promise.resolve(report === fast ? { about: { size: lib.rocks[id].size } } : null), field.startBlocks());
    result.push(replay(report, field));
    field.clear();
  }
  planet.dispose();
  assert.deepEqual(result[0], result[1], 'Replay changed anchor or contact coordinates');
  console.log('40 m Node replay matches across transfer speeds. Offline roots match:', result[0].nearby === result[2].nearby);
}
