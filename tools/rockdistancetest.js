// The stones out to where they are a speck must be the very ones the walker
// comes to: the same places, sizes, turns, coats and colours, each of them
// once, on every kind of world, and one of the two must always be there.
//   node tools/rockdistancetest.js [--time]
// No browser: what the worker works out (src/rock-horizon.js) is held against
// what the walker's own cells hold, and what the scene keeps of it
// (src/rock-distance.js) against what it was sent.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { generateSystemSpec } from '../src/astronomy.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';
import { Planet } from '../src/planet.js';
import { RockField } from '../src/rock-field.js';
import { buildRockCell } from '../src/rock-placement.js';
import { paintCell } from '../src/rock-paint.js';
import { rockPlanet, rockSnapshot, scanOf } from '../src/rock-stream.js';
import { RockHorizon } from '../src/rock-horizon.js';
import { FarStones } from '../src/rock-distance.js';
import { unpackGround, unpackTint } from '../src/rock-lanes.js';
import { farRings, HAND, handAt, LOST, splitAt, TIERS } from '../src/rock-reach.js';
import { discover } from '../src/vegetation/surface-cells.js';

const timed = process.argv.includes('--time');
globalThis.location ??= { search: '?rocks=0' };
const LIST = 'assets/fab/rock/manifest.json';
// (the scans are not in the repository: without them, stones of about their sizes)
const standIn = (id) => ({ size: /wall|ledge|shelf|slab/.test(id) ? [4, 1.1, 2.6] : /crag|butte/.test(id) ? [7, 5, 6] : [1.3, 0.8, 1.1], mean: [0.21, 0.19, 0.17],
  role: /rubble|pebbles/.test(id) ? 'scatter' : /log|trunk/.test(id) ? 'log' : /crag|butte/.test(id) ? 'outcrop' : /ledge|shelf|slab/.test(id) ? 'ledge' : 'stone' });
const lib = existsSync(LIST) ? JSON.parse(readFileSync(LIST, 'utf8')) : { rocks: new Proxy({}, { get: (_, id) => typeof id === 'string' ? standIn(id) : undefined }) };

const galaxyId = ACTIVE_GALAXY_ID, seed = getGalaxyConfig(galaxyId).seed, star = new GalaxyCatalog(seed).getSystem(HOME_SYSTEM_ID);
const tuningOf = (bodyId) => resolveBodyTuning({ galaxyId, seed, systemId: star.id, bodyId });
const system = applySystemBodyTuning(generateSystemSpec(seed, star), tuningOf);
const SITES = {
  'planet-0': [[-0.3705707, 0.2803765, 0.8854752], [0.0745534, 0.5222912, -0.849502]],
  'planet-1-moon-0': [[0.3044424, 0.3635349, 0.8804301]],
  'planet-2': [[-0.6869282, 0.153157, 0.7104031]],
  'planet-0-moon-0': [[-0.9960202, -0.0167704, -0.0875359]],
};
const V = THREE.Vector3, _m = new THREE.Matrix4();
const near = (x) => Math.round(x * 20);
const spots = (map, asset, at) => {
  const found = [];
  for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) found.push(...(map.get([asset, near(at.x) + i, near(at.y) + j, near(at.z) + k].join()) ?? []));
  return found;
};
const put = (map, asset, at, value) => { const key = [asset, near(at.x), near(at.y), near(at.z)].join(); if (!map.has(key)) map.set(key, []); map.get(key).push(value); };
const drain = (horizon) => { const out = []; for (let batch; (batch = horizon.work(1e6));) out.push(batch); return out; };

let compared = 0, store;
for (const spec of system.bodies) {
  if (!SITES[spec.bodyId]) continue;
  const planet = new Planet({ ...spec, tuning: tuningOf(spec.bodyId), posUniv: new V(), deferRoots: true });
  const field = new RockField();
  field.setPlanet(planet);
  await field.beginScans(lib, () => new Promise(() => {}));
  const barren = planet.type === 'barren', assets = [...new Set(Object.values(field.roles).flat().filter((a) => a).map((a) => a.id))];
  const scans = { dryland: [0.2, 0.17, 0.12], other: [0.16, 0.15, 0.1] };
  const snapshot = structuredClone(rockSnapshot(planet, field.roles, field.tiers, [], scans)), world = rockPlanet(snapshot), means = scanOf(world);
  assert.ok(snapshot.paint, 'a worker can colour this world: ' + planet.type);
  for (const [site, dir] of SITES[spec.bodyId].entries()) {
    const up = new V(...dir).normalize(), eye = up.clone().multiplyScalar(planet.R);
    // The walker's own stones, as the render thread itself works them out.
    const own = new Map(), started = performance.now();
    let stones = 0;
    for (const tier of field.tiers) for (const cell of discover(up, planet, tier.cell, tier.radius)) {
      const rocks = paintCell(planet, buildRockCell(planet, field.roles, tier, cell), (biome) => scans[biome] ?? scans.other);
      for (const rock of rocks) if (!rock.asset.wood) { put(own, rock.asset.id, rock.root.clone().sub(eye), { rock, tier, met: 0 }); stones++; }
    }
    const middle = performance.now();
    // And those the worker sends for the same country.
    const rings = farRings(barren).map((ring) => ({ ...ring, whole: ring.radius, radius: Math.min(ring.radius, ring.cell > 100 ? 3500 : ring.cell > 40 ? 1400 : 900) }));
    const horizon = new RockHorizon(world, { roles: snapshot.roles, rings, assets, split: splitAt(1) }, means);
    horizon.look({ up: up.toArray(), alt: 0 });
    let far = 0, alone = 0, apart = 0;
    for (const { origin, keys, counts, kinds, lanes, tints } of drain(horizon)) {
      assert.equal(keys.length, counts.length);
      assert.equal(lanes.length, kinds.length * 16);
      const shift = new V(...origin).sub(eye);
      for (let i = 0; i < kinds.length; i++) {
        _m.fromArray(lanes, i * 16);
        const e = _m.elements, id = assets[kinds[i]], at = new V(e[12], e[13], e[14]).add(shift), away = at.length(), [r, g, b, kin] = unpackTint(tints[i * 3], tints[i * 3 + 2]);
        far++;
        assert.ok(e[3] < 0, 'a far stone says so');
        assert.ok(e[15] !== 0, 'an instance of nothing');
        const tier = field.tiers.find((t) => t.kin === kin), twins = spots(own, id, at).filter((o) => o.tier === tier && o.rock.root.clone().sub(eye).distanceTo(at) < 0.004);
        if (!twins.length) { if (away < tier.radius - tier.cell) assert.fail(`${planet.type}: a far ${id} of tier ${kin} at ${away.toFixed(1)} m that the walker never finds`); alone++; continue; }
        const twin = twins.find((o) => Math.abs(o.rock.scale - Math.hypot(e[0], e[1], e[2])) < 1e-5 * o.rock.scale) ?? twins[0], { rock } = twin;
        assert.equal(++twin.met, 1, 'sent twice');
        apart = Math.max(apart, rock.root.clone().sub(eye).distanceTo(at));
        const same = new THREE.Matrix4().compose(new V(), rock.quaternion, new V(rock.scale, rock.tall, rock.scale)).elements;
        // (it leans as the ground does, and two lists of the valleys about it may differ in one that is all but out of reach)
        for (const k of [0, 1, 2, 4, 5, 6, 8, 9, 10]) assert.ok(Math.abs(same[k] - e[k]) < 1e-4, 'turned or sized otherwise');
        assert.equal(e[3], -Math.fround(rock.sight), 'seen as far as its size');
        assert.equal(e[7], rock.soil, 'the soil it lies in'); assert.equal(e[11], Math.fround(rock.cover), 'its coat');
        // (packed in steps: what falls between two may come out as either)
        const under = unpackGround(e[15]), lies = unpackGround(Math.fround(rock.bed)); assert.ok(under.every((v, k) => Math.abs(v - lies[k]) < (k ? 0.03 : 0.0015)), 'the ground under it');
        for (const [c, v] of [[r, rock.tint.r], [g, rock.tint.g], [b, rock.tint.b]]) assert.ok(Math.abs(Math.sqrt(c) - Math.sqrt(v * rock.shade)) < 0.0012, `colour ${c} for ${v * rock.shade}`);
        compared++;
      }
    }
    for (const list of own.values()) for (const { rock, tier, met } of list) {
      const away = rock.root.distanceTo(eye);
      if (!met && away < Math.min(tier.radius - tier.cell, LOST * rock.sight)) assert.fail(`${planet.type}: ${rock.asset.id} of ${rock.sight.toFixed(2)} m, tier ${tier.kin}, ${away.toFixed(0)} m off, has no far one`);
    }
    console.log(`${planet.type.padEnd(7)} ${site}: ${stones} of the walker's own (${(middle - started).toFixed(0)} ms), ${far} far (${(performance.now() - middle).toFixed(0)} ms with the comparison), ${alone} of them beyond the walker's; at worst ${(apart * 1000).toFixed(2)} mm apart`);
    assert.ok(far > 100 && stones > 100);
    store ??= { planet, world, snapshot, assets, field, up, barren, means };
  }
}
assert.ok(compared > 5000, 'stones to compare: ' + compared);

// Whichever way the eye comes, the near one or the far one is there, whole,
// from the moment it is under a pixel tall. (The shader's rule: rock-wgsl.js.)
const farShown = (sight, away, hand) => {
  const rim = LOST * sight, t = Math.min(1, Math.max(0, (away - 0.72 * rim) / (0.28 * rim)));
  return away < Math.min(HAND * sight, hand) ? 0 : 1 - t * t * (3 - 2 * t);
};
for (const { kin, radius } of [...TIERS, { kin: 3, radius: 700 }, { kin: 4, radius: 1150 }]) for (const sight of [0.05, 0.14, 0.4, 1.13, 2.4, 5, 11]) {
  for (const ready of [0, 30, 0.5 * radius, 0.9 * radius]) for (let away = 1; away < 0.7 * LOST * sight; away *= 1.013) {
    // the near one stands where its cell has come in; what lies nearer than the first gap has
    const mine = away < handAt(sight, radius) * 1.05 + 10 && away < ready + 10, theirs = farShown(sight, away, Math.min(ready, 0.9 * radius));
    assert.ok(mine || theirs === 1, `tier ${kin}: nothing at ${away.toFixed(0)} m of a stone of ${sight} m, ready to ${ready} m`);
  }
}

// What the scene holds after a flight is what it would hold had it begun there,
// and the card has been told of every change.
{
  const { planet, world, snapshot, assets, up, barren, means, field } = store, geometry = new THREE.BoxGeometry(), material = new THREE.MeshStandardMaterial();
  const kinds = assets.map((id) => ({ ...Object.values(field.roles).flat().find((a) => a.id === id), geometries: [geometry], material, fades: true }));
  const make = () => new RockHorizon(world, { roles: snapshot.roles, rings: farRings(barren).map((r) => ({ ...r, radius: Math.min(r.radius, 700) })), assets, split: splitAt(1) }, means);
  const horizon = make(), far = new FarStones(), group = new THREE.Group(), card = new Map();
  far.begin(Object.assign(Object.create(planet), { group }), kinds);
  // (a card that takes only the pieces it is told of, as buffer-streams.js does)
  const upload = () => {
    for (const { mesh } of far.banks) for (const attribute of mesh ? [mesh.instanceMatrix, mesh.instanceColor] : []) {
      const held = card.get(attribute);
      if (!held) card.set(attribute, { data: attribute.array.slice(), version: attribute.version });
      else if (held.version !== attribute.version) {
        assert.equal(attribute.version, held.version + 1, 'told of twice between two frames');
        assert.ok(attribute.updateRanges.length);
        for (const { start, count } of attribute.updateRanges) held.data.set(attribute.array.subarray(start, start + count), start);
        held.version = attribute.version;
      }
      attribute.clearUpdateRanges();
    }
  };
  const standing = () => {
    const list = [];
    for (const bank of far.banks) if (bank.mesh) for (let i = 0; i < bank.mesh.count; i++) {
      const lanes = card.get(bank.mesh.instanceMatrix).data.subarray(i * 16, i * 16 + 16), tints = card.get(bank.mesh.instanceColor).data;
      if (lanes[15]) list.push([bank.id, ...[12, 13, 14].map((k, j) => Math.round((lanes[k] + bank.mesh.position.getComponent(j)) * 50) / 50), Math.round(lanes[3] * 1e4), lanes[15], tints[i * 3], tints[i * 3 + 2]].join());
    }
    return list.sort();
  };
  const ahead = new V(0, 1, 0).cross(up).normalize(), at = up.clone(), took = [];
  kinds.slice(1).forEach((asset) => far.publish(asset, 0));
  for (let step = 0, now = 1; step < 24; step++, now++) {
    at.addScaledVector(ahead, 90 / planet.R).normalize();
    if (step === 6) far.publish(kinds[0], now);               // a scan that comes late
    horizon.look({ up: at.toArray(), alt: 60 });
    for (let k = 0, batch; k < 40 && (batch = horizon.work(2)); k++) far.receive(batch, () => took.push(step));
    const eye = at.clone().multiplyScalar(planet.R + 60);
    if (step === 15) far.rebase(eye);
    for (let k = 0; k < 400 && far.batches.length; k++) { far.update(eye, now); upload(); }
  }
  for (let batch; (batch = horizon.work(1e6));) far.receive(batch);
  while (far.batches.length) { far.update(at.clone().multiplyScalar(planet.R), 40); upload(); }
  far.update(at.clone().multiplyScalar(planet.R), 40); upload();
  const flown = standing();
  assert.ok(took.length, 'the worker hears when its batches are in');
  assert.equal(flown.length, far.count);
  // (squares are kept a little longer than they are asked for)
  const fresh = make(), again = new FarStones();
  fresh.look({ up: at.toArray(), alt: 60 });
  again.begin(Object.assign(Object.create(planet), { group }), kinds);
  kinds.forEach((asset) => again.publish(asset, 0));
  for (const batch of drain(fresh)) again.receive(batch);
  const set = new Set(flown);
  assert.equal(set.size, flown.length, 'no stone twice');
  let blocks = 0;
  for (const bank of far.banks) { blocks += bank.high; assert.equal(new Set(bank.free).size, bank.free.length, 'a run handed back twice'); }
  while (again.batches.length) again.update(at.clone().multiplyScalar(planet.R), 41);
  assert.ok(again.count > 500 && far.count >= again.count);
  // the same stones by name and place, whatever the origin they are told from
  const names = (store) => { const out = new Set(); for (const bank of store.banks) for (let i = 0; i < bank.high * 4; i++) if (bank.lanes[i * 16 + 15]) out.add([bank.id, bank.lanes[i * 16 + 15], ...[12, 13, 14].map((k, j) => Math.round((bank.lanes[i * 16 + k] + store.origin.getComponent(j)) * 4) / 4)].join()); return out; };
  const kept = names(far); let missing = 0; for (const name of names(again)) if (!kept.has(name)) missing++;
  assert.ok(missing < 0.03 * again.count, 'lost on the way: ' + missing);   // (rounding puts a few either side)
  // paint of another colour replaces every stone where it lies
  const before = far.count; world.scans = { other: [0.4, 0.1, 0.1] };
  horizon.repaint();
  for (const batch of drain(horizon)) far.receive(batch);
  while (far.batches.length) { far.update(at.clone().multiplyScalar(planet.R), 50); upload(); }
  assert.ok(Math.abs(far.count - before) <= before * 0.05, `repainted in place: ${far.count} of ${before}`);
  assert.equal(new Set(standing()).size, far.count);
  far.clear();
  again.clear();
  assert.equal(group.children.length, 0, 'nothing is left in the scene');
  console.log(`store: ${flown.length} stones after 2 km of flight in ${blocks} runs of four`);
}
console.log(`PASS: ${compared} far stones are the walker's own`);
if (timed) process.exitCode = 0;
process.exit(process.exitCode ?? 0);
