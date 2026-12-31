// Landing scars, downwash records and struck trees (pure Node): per-planet &
// global persistence, non-replay on reload, CPU TerrainHeightField patch baking,
// origin-relative copies; which trees the hull strikes, how long they take to
// come down, where they may not go, and what is kept of them.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  HULL_SLOT,
  SCAR_CAP,
  SETTLED_AGE,
  TOTAL_PERSISTED_SCARS_CAP,
  VegetationDisturbance,
  WASH_SLOT,
  disturbanceUniforms,
  sampleScarPatch,
  scarSpan,
} from '../src/vegetation/disturbance.js';
import {
  BEND, SNAP, STAND, STRIKE_PROBES, STRIKE_ROWS, STRIKE_SLOTS, TreeStrikes, UPROOT, toppleTime,
} from '../src/vegetation/tree-strikes.js';
import { plantSeed, randomLane } from '../src/vegetation/cell-sampling.js';
import { hullDistance } from '../src/vegetation/ship-hull-shape.js';
import { BESIDE, HULL_CELL, LEAN_CELL, OPEN, WASH_SIDE, WashField, hullUnderside } from '../src/vegetation/wash-field.js';
import { LandingWash, WashFlow } from '../src/landing-wash.js';
import { registerWebGPUPort } from '../src/webgpu/registry.js';
import { setDown, pickUp } from '../src/rover/delivery.js';
import { galeAt, laidFlat } from '../src/landing-clearing.js';

// The downwash slot is processed separately. Holes cannot renumber the
// terrain patches used by trees and grass, including after clearing a scar.
const records = disturbanceUniforms().uDistData.value;
records[SCAR_CAP].y = 0.9;
assert.equal(scarSpan(records), 0);
records[0].x = 0.5;
records[SCAR_CAP - 1].z = 1;
assert.equal(scarSpan(records), SCAR_CAP);
records[SCAR_CAP - 1].z = 0;
assert.equal(scarSpan(records), 1);
records[3].y = 0.4;
assert.equal(scarSpan(records), 4);

function createMockStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

// Synthetic planet with a clean 25-degree slope along +X near the north pole (0, R, 0).
function makeSlopedPlanet(slopeDeg = 25, R = 120000) {
  const tanSlope = Math.tan((slopeDeg * Math.PI) / 180);
  return {
    R,
    fullMaxFreq: 1e6,
    height(dir) {
      return dir.x * R * tanSlope;
    },
    surfaceRadius(dir) {
      return R + this.height(dir);
    },
  };
}

// 1. Core record lifecycle, monotonic fall, downwash fade-out, planet isolation.
const field = new VegetationDisturbance();
const { uDistPos, uDistData, uDistFwd, uDistRight } = disturbanceUniforms();
const origin = new THREE.Vector3(1200000, 3, -4);
const copy = (planetId) => field.copyRelative(
  uDistPos.value, uDistData.value, origin, planetId, uDistFwd.value, uDistRight.value,
);

field.setPlanet('a');
const scar = field.addScar(new THREE.Vector3(1200010, 3, -4), 30);
field.setFell(scar, 0.4);
field.setFell(scar, 0.2);
assert.equal(scar.fell, 0.4, 'a fallen tree never stands back up');
field.setFell(scar, 5);
assert.equal(scar.fell, 1);
copy('a');
assert.deepEqual(uDistPos.value[0].toArray(), [10, 0, 0, 30]);
assert.equal(uDistData.value[0].x, 1);
assert.equal(uDistRight.value[0].w, 1, 'hullClear flag forwarded to shader uniform');
copy('b');
assert.ok(uDistPos.value[0].x > 1e8, 'another planet must not see this scar');

field.setDownwash(new THREE.Vector3(1200000, 3, -4), 36, 0.8);
field.update(0.016);
copy('a');
assert.equal(uDistData.value[SCAR_CAP].y, 0.8, 'a refreshed downwash holds its strength');
for (let i = 0; i < 120; i++) field.update(0.016);
copy('a');
assert.ok(uDistPos.value[SCAR_CAP].x > 1e8, 'the downwash fades once the ship is gone');

// Deduplication on near-identical spot vs per-planet SCAR_CAP on distinct spots.
field.setPlanet('b');
field.addScar(new THREE.Vector3(0, 120000, 0), 30);
field.addScar(new THREE.Vector3(2, 120000, 1), 30);
assert.equal(field.scars.length, 1, 're-landing within 5 m replaces the existing scar');
for (let i = 1; i <= SCAR_CAP + 3; i++) {
  field.addScar(new THREE.Vector3(i * 60, 120000, 0), 30);
}
assert.equal(field.scars.length, SCAR_CAP, 'only the newest SCAR_CAP scars per planet are kept');
field.setPlanet('a');
assert.equal(field.scars.length, 1, 'scars survive leaving and returning to a planet');
assert.equal(field.scars[0], scar);

// 2. Save/reload persistence, canonical-only payload, global cap, no replay on reload.
const storage = createMockStorage();
const storageKey = 'deep-space:test:MILKY-038:landing-scars-v1';
const saver = new VegetationDisturbance({ storage, storageKey });
saver.setPlanet('planet-0');
const liveScar = saver.addScar(new THREE.Vector3(0, 120000, 0), 30, { fwd: new THREE.Vector3(0, 0, -1) });
assert.equal(liveScar.live, true);
assert.equal(liveScar.age, 0);
saver.setFell(liveScar, 0.6); // crosses persist threshold
assert.ok(storage.getItem(storageKey), 'scar persists once landing fells trees');
const parsed = JSON.parse(storage.getItem(storageKey));
assert.equal(parsed.planets['planet-0'].length, 1);
assert.equal(parsed.planets['planet-0'][0].patch, undefined, 'serialized save stores canonical data only, no render/patch arrays');

const reloaded = new VegetationDisturbance({ storage, storageKey });
reloaded.setPlanet('planet-0');
assert.equal(reloaded.scars.length, 1, 'reloaded instance restores persisted scar');
assert.equal(reloaded.scars[0].fell, 1, 'reloaded scar is already felled');
assert.equal(reloaded.scars[0].age, SETTLED_AGE, 'reloaded scar starts settled so falling animation does not replay');
assert.equal(reloaded.scars[0].blast, 0, 'reloaded scar has no live blast');
assert.equal(reloaded.scars[0].live, false, 'reloaded scar is settled, not animating');

// Global cap across many planets.
for (let p = 0; p < 10; p++) {
  saver.setPlanet(`planet-${p}`);
  for (let k = 0; k < SCAR_CAP; k++) {
    saver.addScar(new THREE.Vector3(k * 80, 120000, p * 80), 30, { instant: true });
  }
}
let totalSaved = 0;
for (const list of saver.scarsByPlanet.values()) totalSaved += list.length;
assert.equal(totalSaved, TOTAL_PERSISTED_SCARS_CAP, 'global persisted scar count obeys TOTAL_PERSISTED_SCARS_CAP');

// 3. CPU TerrainHeightField patch baking + uphill/flat/downhill slope conformation.
const slopedPlanet = makeSlopedPlanet(25, 120000);
const flatPlanet = makeSlopedPlanet(0, 120000);
const slopeField = new VegetationDisturbance();
slopeField.setPlanet('slope', slopedPlanet);
// Ship heading -Z (fwd = (0,0,-1)), up = (0,1,0), right = fwd x up = (+1,0,0) = uphill!
const centerOnSlope = new THREE.Vector3(0, slopedPlanet.surfaceRadius(new THREE.Vector3(0, 1, 0)), 0);
const slopeScar = slopeField.addScar(centerOnSlope, 30, {
  fwd: new THREE.Vector3(0, 0, -1),
  planet: slopedPlanet,
  instant: true,
});
assert.ok(slopeScar.patch instanceof Float32Array, 'scar bakes CPU TerrainHeightField patch');
const sCenter = sampleScarPatch(slopeScar.patch, 0, 0);
const sUphill = sampleScarPatch(slopeScar.patch, 20, 0);
const sDownhill = sampleScarPatch(slopeScar.patch, -20, 0);
const expectedRise = 20 * Math.tan((25 * Math.PI) / 180);
assert.ok(Math.abs(sCenter.h) < 0.05, `center height error small: ${sCenter.h}`);
assert.ok(Math.abs(sUphill.h - expectedRise) < 0.25, `uphill height matches 25 deg slope: ${sUphill.h} vs ${expectedRise}`);
assert.ok(Math.abs(sDownhill.h + expectedRise) < 0.25, `downhill height matches 25 deg slope: ${sDownhill.h} vs ${-expectedRise}`);

// 4. Struck trees. A made-up wood on rolling ground, asked for as the tree field is.
const R = 3e6;
const rolling = (x, z) => 0.03 * x + 1.2 * Math.sin(x * 0.05) * Math.cos(z * 0.04);
const world = { gravity: 9.8, surfaceRadius: (d) => (R + rolling((d.x / d.y) * R, (d.z / d.y) * R)) / d.y };
const SPECIES = [
  { name: 'oak', height: 28, trunkRadius: 0.3, width: 9 }, { name: 'birch', height: 21, trunkRadius: 0.16, width: 6 },
  { name: 'oak', height: 7, trunkRadius: 0.05, width: 3 },
];
function makeWood(places) {
  const trees = places.map(([x, z, species], k) => ({
    id: `${(k + 1).toString(16)}/1/0`, species, root: new THREE.Vector3(x, R + rolling(x, z), z), up: new THREE.Vector3(0, 1, 0),
    width: 1, height: 1, yaw: randomLane(k, 3), variation: randomLane(k, 4),
  }));
  const field = { cells: [1], revision: 1, boxVersion: 0, job: null, nearby: (p, reach) => trees.filter((t) => t.root.distanceTo(p) < reach) };
  return { planet: world, density: 1, field, speciesForField: () => SPECIES, trees };
}
const seedOf = (t) => plantSeed(parseInt(t.id, 16), 0, 1) >>> 0;
const strikesIn = (wood, id = 'w') => { const s = new TreeStrikes(); s.setWorld(id, world); s.attach(wood); return s; };
const level = new THREE.Quaternion();
const at = new THREE.Vector3();
// the hull's own way through it, nose toward -Z; `each` is called after every frame
function fly(strikes, path, seconds, fps, each = null) {
  for (let i = 0; i <= seconds * fps; i++) {
    const p = path(i / fps);
    strikes.sweep(p && at.set(p[0], R + p[1], p[2]), level, 1 / fps);
    each?.(i / fps, p);
  }
}
const dense = makeWood(Array.from({ length: 900 }, (_, k) => [(randomLane(9, 2 * k) - 0.5) * 90, (randomLane(9, 2 * k + 1) - 0.5) * 300, Math.floor(randomLane(8, k) * 3)]));

// 4a. The scale of time: a 28 m tree that has begun to lean needs about four seconds.
{
  const wood = makeWood([[0, 0, 0]]), strikes = strikesIn(wood);
  strikes.gather(new THREE.Vector3(0, R, 0));
  const s = strikes.strike(strikes.near[0]), lean = 4 * Math.PI / 180;
  strikes.breakAt(s, 0, [1, 0, 0], 0);
  assert.equal(s.kind, UPROOT);
  const { a } = s;
  a.v1.fill(0);
  a.p1 = [a.p0[0] + Math.sin(lean) * a.l, a.p0[1] + Math.cos(lean) * a.l, a.p0[2]];
  let time = 0;
  while (!a.landed && time < 12) { strikes.sweep(null, null, 1 / 60); time += 1 / 60; }
  const free = toppleTime(28, 9.8, lean);
  assert.ok(free > 3.6 && free < 4.6, `the closed form gives ${free.toFixed(2)} s`);
  assert.ok(time > 0.85 * free && time < 1.5 * free, `28 m tree is down after ${time.toFixed(2)} s, a free rod after ${free.toFixed(2)} s`);
}

// 4b. At 70 m/s no tree in the way is missed, whatever the frame rate, and a struck
// one takes a second or more to come down.
const through = (t) => [0, 11, 140 - 70 * t];
const inTheWay = dense.trees.filter((t) => Math.abs(t.root.x) < 6 && t.root.z < 120 && t.root.z > -80 && t.species < 2);
assert.ok(inTheWay.length > 40);
for (const fps of [60, 20, 12]) {
  const strikes = strikesIn(dense), started = new Map(), took = [];
  fly(strikes, through, 7, fps, (t) => {
    for (const e of strikes.events) {
      if (e.kind === 'break') started.set(e.strike, t);
      else if (e.kind === 'land' && started.has(e.strike) && e.tree.height > 15) took.push(t - started.get(e.strike));
    }
  });
  const missed = inTheWay.filter((t) => !(strikes.bySeed.get(seedOf(t))?.kind > STAND));
  assert.equal(missed.length, 0, `${fps} fps: ${missed.length} of ${inTheWay.length} trees in the way still stand`);
  took.sort((a, b) => a - b);
  assert.ok(took.length > 25 && took[took.length >> 1] > 0.9 && took[took.length >> 1] < 2.6, `${fps} fps: median ${took[took.length >> 1]?.toFixed(2)} s to the ground`);
  // a whole wood does not stop the ship
  assert.ok(strikes.way >= 0);
}

// 4c. Coming down on a wood: one after the other, none through the ship, none through the ground.
{
  const strikes = strikesIn(dense), begun = [];
  let deep = 0, inside = 0;
  const foot = rolling(0, 0) + 2.3;
  fly(strikes, (t) => [0, foot + 40 * Math.max(0, 1 - t / 11) ** 1.7, 0], 19, 30, (t, p) => {
    for (const e of strikes.events) if (e.kind === 'break') begun.push(t);
    for (const s of strikes.rows) if (s && s.kind !== STAND) for (const rod of [s.a, s.b]) if (rod && !rod.stand) for (const f of [0.35, 0.66, 0.94]) {
      const k = (f * rod.length) / rod.l, [x, y, z] = [0, 1, 2].map((j) => rod.p0[j] + (rod.p1[j] - rod.p0[j]) * k + [s.tree.root.x, s.tree.root.y - R, s.tree.root.z][j]);
      deep = Math.min(deep, y - rolling(x, z));
      // the last thin metres of a top may bend against the belly: the shader keeps those out of the hull
      if (f < 0.9) inside = Math.min(inside, hullDistance(x - p[0], y - p[1], z - p[2], null));
    }
  });
  assert.ok(begun.length > 12 && begun.at(-1) - begun[0] > 2, `${begun.length} trees over ${(begun.at(-1) - begun[0]).toFixed(1)} s`);
  assert.ok(deep > -0.5, `stems stay out of the ground (${deep.toFixed(2)} m)`);
  assert.ok(inside > -2, `stems stay out of the hull (${inside.toFixed(2)} m)`);
  assert.equal(strikes.live.filter((s) => s.kind > BEND).length, 0, 'all of it has come to rest');
  // and they do not lie like the rays of a star
  const lying = strikes.rows.filter((s) => s && s.kind > BEND).map((s) => {
    const rod = s.b || s.a, l = Math.hypot(rod.s[0], rod.s[2]) || 1, far = Math.hypot(s.tree.root.x, s.tree.root.z) || 1;
    return (rod.s[0] * s.tree.root.x + rod.s[2] * s.tree.root.z) / (l * far);
  });
  assert.ok(lying.filter((c) => c > 0.94).length < 0.65 * lying.length, 'not radial');

  // 4d. What is kept of it comes back as it lay, at rest.
  const kept = JSON.parse(JSON.stringify(strikes.serialize()));
  const again = new TreeStrikes();
  again.load(kept); again.setWorld('w', world);
  const before = strikes.rows.filter((s) => s && s.kind !== STAND);
  assert.equal(again.rows.filter(Boolean).length, before.length);
  for (const s of before) {
    const t = again.bySeed.get(s.tree.seed);
    assert.equal(t.kind, s.kind);
    for (const k of ['a', 'b']) {
      if (!s[k]) { assert.equal(t[k], null); continue; }
      for (const v of ['p0', 's', 'q']) s[k][v].forEach((x, i) => assert.ok(Math.abs(x - t[k][v][i]) < 0.002, `${v} of a kept tree`));
    }
  }
  assert.equal(again.live.length, 0, 'at rest from the start');
  for (const s of again.rows) if (s) again.wake(s);
  for (let i = 0; i < 90; i++) again.sweep(null, null, 1 / 60);
  let stirred = 0;
  // (what leaned on the ship goes on down, now that it is not there)
  for (const s of before) if (!s.leans) { const a = s.b || s.a, b = again.bySeed.get(s.tree.seed); stirred = Math.max(stirred, Math.hypot(...a.p1.map((v, i) => v - (b.b || b.a).p1[i]))); }
  assert.ok(stirred < 0.6, `nothing falls a second time (${stirred.toFixed(2)} m)`);
  assert.ok(JSON.stringify(kept).length / before.length < 420, 'a tree is a few hundred bytes');
}

// 4e. A wing through the leaves of a tree: it sways and stands.
{
  const strikes = strikesIn(makeWood([[0, 0, 0]]));
  let far = 0;
  fly(strikes, (t) => (t < 3 ? [-20.6, 19, 60 - 50 * t] : null), 30, 60, () => { const s = strikes.rows.find(Boolean); if (s) far = Math.max(far, Math.acos(s.a.s[1])); });
  const s = strikes.rows.find(Boolean);
  assert.equal(s?.kind, STAND, 'a tree that was brushed still stands');
  assert.ok(far > 0.01 && far < 0.35, `it swayed (${far.toFixed(3)} rad)`);
  assert.equal(strikes.live.length, 0, 'and is still again');
  assert.equal(strikes.serialize().w, undefined, 'that is not worth keeping');
}

// 4f. A trunk nearly two metres thick, and a slow ship. Head-on it is stopped short
// and thrown back a little, off the middle it is turned aside; it never cuts through
// the stem, and under power it gets by all the same.
for (const [thrust, aside] of [[0, 0], [30, 0], [30, 1.5], [30, 12]]) {
  const wood = makeWood([[aside, 0, 0]]); wood.trees[0].width = 3;
  const strikes = strikesIn(wood), p = new THREE.Vector3(0, 9, 45), v = new THREE.Vector3(0, 0, -14);
  let slowest = -99, sideways = 0, inside = 9, time = 0;
  for (; time < 9 && p.z > -50; time += 1 / 60) {
    v.z -= Math.min(thrust / 60, Math.max(0, v.z + 14));
    p.addScaledVector(v, 1 / 60);
    const hit = strikes.sweep(at.set(p.x, R + p.y, p.z), level, 1 / 60, true), s = strikes.rows.find(Boolean);
    v.multiplyScalar(1 - hit.slow).add(new THREE.Vector3(...hit.push)); p.add(new THREE.Vector3(...hit.shift));
    slowest = Math.max(slowest, v.z); sideways = Math.max(sideways, Math.abs(v.x));
    if (s?.kind === STAND || s?.kind === UPROOT) for (const k of [0.2, 0.4, 0.6, 0.8]) {
      const [x, y, z] = [0, 1, 2].map((j) => s.a.p0[j] + (s.a.p1[j] - s.a.p0[j]) * k + [s.tree.root.x, s.tree.root.y - R, s.tree.root.z][j]);
      inside = Math.min(inside, hullDistance(x - p.x, y - p.y, z - p.z, null));
    }
  }
  const s = strikes.rows.find(Boolean);
  assert.ok(inside > -0.7, `the stem is not in the hull (${inside.toFixed(2)} m)`);
  assert.ok(slowest > (aside ? -10.5 : -1) || (aside && sideways > 3), `the ship feels it (${slowest.toFixed(1)} m/s on, ${sideways.toFixed(1)} aside)`);
  if (thrust) assert.ok(p.z <= -50, `nothing holds it for good (${p.z.toFixed(0)} m after ${time.toFixed(1)} s)`);
  else assert.ok(s.kind === STAND && p.z > 15 && v.z > -0.5, `the tree stands, the ship is off it (${p.z.toFixed(1)} m, ${v.z.toFixed(1)} m/s)`);
}

// 4g. Never more records than there are rows, and the newest are always found the way the shader looks for them.
{
  const strikes = strikesIn(makeWood([]));
  const tree = (k) => ({ seed: plantSeed(k + 1, 5, 1) >>> 0, root: new THREE.Vector3(k, R, 0), up: [0, 1, 0], height: 20, radius: 0.2, crown: 3, base: 0.3, rand: 0.5, yaw: 0, species: 0 });
  for (let k = 0; k < STRIKE_ROWS + 200; k++) { const s = strikes.strike(tree(k)); s.live = false; s.kind = k % 3 ? SNAP : UPROOT; }
  strikes.live.length = 0; strikes.index();
  assert.equal(strikes.count, STRIKE_ROWS);
  let lost = 0;
  for (let k = 200; k < STRIKE_ROWS + 200; k++) {
    const { seed } = tree(k); let slot = seed & (STRIKE_SLOTS - 1), row = 0;
    for (let i = 0; i < STRIKE_PROBES && strikes.table[2 * slot + 1]; i++, slot = (slot + 1) & (STRIKE_SLOTS - 1)) if (strikes.table[2 * slot] === seed) { row = strikes.table[2 * slot + 1] & 2047; break; }
    if (!row || strikes.rows[row - 1].tree.seed !== seed) lost++;
  }
  assert.equal(lost, 0, `${lost} struck trees are not in the table`);
  assert.ok(!strikes.bySeed.has(tree(0).seed), 'the oldest gave way');
}

// 4h. A ship that comes down over a wood blows a hole in it: what stands in the way
// is over before the hull gets there, away from it and past the camera, and the
// wood round the hole stands.
{
  const wood = makeWood(Array.from({ length: 460 }, (_, k) => [(randomLane(21, 2 * k) - 0.5) * 130, (randomLane(21, 2 * k + 1) - 0.5) * 130, Math.floor(randomLane(22, k) * 3)]));
  const strikes = strikesIn(wood), post = { x: 30, z: 28 }, begun = [], foot = rolling(0, 0) + 2.3, high = (t) => Math.max(0, t < 3 ? 60 - 8 * t : 36 * (1 - (t - 3) / 6));
  const hole = strikes.clearAround(new THREE.Vector3(0, R + foot, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), post);
  let most = 0;
  fly(strikes, (t) => { if (t < 11) { hole.told = true; hole.blow = galeAt(high(t), 0); } return [0, foot + high(t), 0]; }, 17, 30, (t) => {
    for (const e of strikes.events) if (e.kind === 'break') begun.push([e.tree.seed, high(t)]);
    most = Math.max(most, strikes.rows.filter(Boolean).length);
  });
  assert.equal(strikes.clearing, null, 'it is over when the jets are');
  const spot = (t) => ({ x: t.root.x, z: t.root.z, crown: SPECIES[t.species].width / 2, radius: SPECIES[t.species].trunkRadius });
  let left = 0, gone = 0, over = 0, near = 99;
  for (const t of wood.trees) {
    const s = strikes.bySeed.get(seedOf(t)), down = s?.kind > STAND;
    if (laidFlat(spot(t), post)) { gone++; if (!down) left++; } else if (down) over++;
    if (!down || t.species > 1) continue;
    const rod = s.b || s.a, tip = [0, 2].map((i) => [t.root.x, 0, t.root.z][i] + rod.p1[i]);
    near = Math.min(near, Math.hypot(tip[0] - post.x, tip[1] - post.z));
  }
  assert.ok(gone > 40 && left < 0.04 * gone, `the hole is empty (${left} of ${gone} left standing)`);
  assert.ok(over < 0.12 * gone, `the wood round it stands (${over} fell with them)`);
  const early = begun.filter(([, h]) => h > 20).length;
  assert.ok(early > 0.8 * begun.length, `they go before the hull is among them (${early} of ${begun.length})`);
  assert.ok(near > 3, `none comes down on the camera (${near.toFixed(1)} m)`);
}

// 5. The wind of a ship over a meadow, and its hull.
{
  const up = new THREE.Vector3(0.3, 0.9, -0.2).normalize(), middle = up.clone().multiplyScalar(2.5e6);
  // every patch between two distances: how far it leans, and how much of that is away from the ship
  const ring = (w, from, to) => {
    const found = [];
    for (let k = 0; k < WASH_SIDE ** 2; k++) {
      const x = ((k % WASH_SIDE) + 0.5 - WASH_SIDE / 2) * LEAN_CELL, z = (Math.floor(k / WASH_SIDE) + 0.5 - WASH_SIDE / 2) * LEAN_CELL, r = Math.hypot(x, z);
      if (r >= from && r < to) found.push([Math.hypot(w.lean[2 * k], w.lean[2 * k + 1]), (w.lean[2 * k] * x + w.lean[2 * k + 1] * z) / r]);
    }
    return found;
  };
  const mean = (list, i = 0) => list.reduce((a, v) => a + v[i], 0) / list.length;
  const land = (seconds, fps, flow) => {
    const w = new WashField();
    for (let i = 0; i < seconds * fps; i++) {
      const push = i < 9 * fps ? 1 : 0;
      if (flow) { flow.update(1 / fps, push, 2); w.blow(middle, flow); } else if (push) w.blow(middle, null, push);
      w.update(1 / fps);
    }
    return w;
  };
  for (const flow of [null, new WashFlow()]) {
    flow?.reset('soil');
    const w = land(8.5, 60, flow), near = ring(w, 14, 26), far = ring(w, 38, 46);
    assert.ok(mean(near) > 0.75 && mean(near) < 1.3, `20 m off it is laid over (${mean(near).toFixed(2)})`);
    assert.ok(mean(near, 1) > 0.85 * mean(near), 'and away from the ship');
    assert.ok(mean(far) < 0.8 * mean(near), `less so farther out (${mean(far).toFixed(2)})`);
    const lean = near.map((v) => v[0]).sort((a, b) => a - b), at = (q) => lean[Math.floor(q * (lean.length - 1))];
    assert.ok(at(0.95) - at(0.05) > 0.35, `it comes in gusts, not as one ring (${at(0.05).toFixed(2)} to ${at(0.95).toFixed(2)})`);
  }
  // it gets up again, all the way, and then costs nothing
  const after = (s) => mean(ring(land(9 + s, 60), 14, 26));
  assert.ok(mean(ring(land(19, 30, new WashFlow('grass')), 14, 26)) < 0.13, 'the grass stands up as the sheet settles');
  assert.ok(after(3) < 0.4, 'most of the way within three seconds of the jets');
  assert.ok(after(20) < 0.05, 'and stands as it stood');
  const still = land(75, 60);
  assert.equal(still.active, false); assert.equal(still.update(1 / 60), false);
  assert.ok(still.lean.every((v) => v === 0));
  // the same on every machine, and near enough the same at any rate of frames
  assert.deepEqual(land(3, 60).lean, land(3, 60).lean);
  assert.ok(Math.abs(mean(ring(land(6, 25), 14, 26)) - mean(ring(land(6, 60), 14, 26))) < 0.12);
  // a ship on its way takes its wind along, and leaves the grass behind it to get up
  const moving = new WashField(), way = new THREE.Vector3(1, 0, 0).cross(up).normalize(), at = new THREE.Vector3();
  let most = 0;
  for (let i = 0; i < 180; i++) { at.copy(middle).addScaledVector(way, i * 0.9); moving.blow(at, null, 0.8); moving.update(1 / 60); most = Math.max(most, moving.centre.distanceTo(at)); }
  assert.ok(most < 6 * LEAN_CELL, `the field stays with it (${most.toFixed(1)} m)`);
  assert.ok(Math.abs(moving.right.dot(moving.aft)) < 1e-6 && Math.abs(moving.right.dot(moving.centre.clone().normalize())) < 1e-6, 'level');

  // the hull: low in the middle, higher under the wings, open past its outline; the shader reads the same
  assert.ok(hullUnderside(0, 4) < -1.3 && hullUnderside(0, 4) > -1.7);
  assert.ok(hullUnderside(14, 6) > hullUnderside(0, 4) && hullUnderside(30, 0) === Infinity);
  const texel = (x, z) => still.data[(Math.floor(z / HULL_CELL + WASH_SIDE / 2) * WASH_SIDE * 2 + WASH_SIDE + Math.floor(x / HULL_CELL + WASH_SIDE / 2)) * 4];
  assert.ok(Math.abs(texel(0.1, 4.1) - hullUnderside(0.375, 4.125)) < 1e-5);
  // beside her a plant has the more room the further off it stands, and nowhere does that go in a step:
  // leaves were drawn out into ribbons between the two sides of one
  assert.ok(texel(-23, 20) > 8 && texel(-23, 20) < OPEN);
  let step = 0;
  for (let j = 0; j < WASH_SIDE; j++) for (let i = 0; i < WASH_SIDE; i++) {
    const at = (a, b) => still.data[(b * WASH_SIDE * 2 + WASH_SIDE + a) * 4], x = (i + 0.5 - WASH_SIDE / 2) * HULL_CELL, z = (j + 0.5 - WASH_SIDE / 2) * HULL_CELL;
    if (i) step = Math.max(step, Math.abs(at(i, j) - at(i - 1, j)));
    if (j) step = Math.max(step, Math.abs(at(i, j) - at(i, j - 1)));
    assert.ok(at(i, j) <= hullUnderside(x, z) + 1e-5, 'and never into the hull');
  }
  assert.ok(step < BESIDE * HULL_CELL + 1e-3, `a step of ${step} m under the hull`);
  // it is told where the ship is only while there is one over its place
  const field = new VegetationDisturbance(), turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up), stand = middle.clone().addScaledVector(up, 2.26);
  field.patches = false; field.setPlanet('m', makeSlopedPlanet(0, 2.5e6));
  const landing = field.addScar(middle, 30, { fwd: way, planet: makeSlopedPlanet(0, 2.5e6), hull: { at: stand, turn } });
  assert.equal(landing.patch, null, 'nobody asks for the ground round it');
  const told = () => { field.copyRelative(uDistPos.value, uDistData.value, middle, 'm', uDistFwd.value, uDistRight.value); return uDistData.value[HULL_SLOT]; };
  field.wash.follow(stand.clone().addScaledVector(up, 12), { y: 2.2, z: 18.2 });
  assert.ok(Math.abs(told().x - 12) < 1e-3 && told().w === 0, 'twelve metres over it, and never yet down');
  const place = uDistPos.value[HULL_SLOT];
  assert.ok(Math.abs(Math.hypot(place.x, place.y, place.z) - 2.26) < 1e-3 && place.w === 1);
  field.wash.follow(stand, { y: -2.1, z: 17 });
  assert.deepEqual(told().toArray().map((v) => +v.toFixed(3) + 0), [0, -2.1, 17, 1], 'down, with its ramp out');
  field.trees.hullAt.set(0, 0, 0, 1); assert.ok(Math.abs(field.trees.hullRelative(new THREE.Vector3()).w - 1 - (17 - 15.15)) < 1e-6, 'the trees keep off the way over it');
  field.wash.follow(stand, { y: 2.2, z: 18.2 }); assert.equal(field.trees.hullRelative(new THREE.Vector3()).w, 1, 'and not when it is shut');
  field.wash.follow(null, null);
  assert.ok(told().x > 30 && told().w === 1, 'gone again: what it stood on stays bowed');
  assert.equal(uDistPos.value[WASH_SLOT].w, 0);
  field.setDownwash(middle, 36, 1); field.update(1 / 60); told();
  assert.equal(uDistPos.value[WASH_SLOT].w, 1, 'a ship that hovers blows as well');
}

// Wind, cloud, loose pieces and light must all run down, including on slow
// frames. Stub only the material registrations, so draw visibility is tested.
{
  for (const key of ['landing-wash', 'landing-bits', 'lift-jets']) registerWebGPUPort(key, () => {});
  const wash = new LandingWash(new THREE.Scene(), 1);
  const pad = new THREE.Vector3(0, 100000, 0), forward = new THREE.Vector3(0, 0, -1);
  const copy = (p, out) => out.copy(p);
  const planet = { localOffsetToWorld: copy, localPositionToWorld: copy, worldOffsetToLocal: copy, height: () => 0, R: 100000,
    surfaceRadius: () => pad.length(), colorAt: () => {}, atmoDensity: 1, gravity: 9.81 };
  const ctx = { ship: { group: new THREE.Group() }, nav: { pos: pad }, inFront: true,
    light: { sun: forward, sky: new THREE.Color(), key: new THREE.Color(), bounce: new THREE.Color(), lamp: 0 } };
  const off = () => !wash.active && [wash.mesh, wash.pieces, wash.jets, wash.lamp].every(o => !o.visible);
  const prepare = kind => {
    wash.begin(planet, pad, forward);
    wash.flow.reset(kind);
    wash.bits.reset(kind, 17, () => 0);
    planet.gravity = kind === 'regolith' ? 1.62 : 9.81;
  };
  for (const kind of ['wood', 'grass', 'sand', 'soil', 'rock', 'snow', 'water', 'regolith']) {
    for (const fps of [10, 60]) {
      prepare(kind);
      const dt = 1 / fps, jet = { lift: 1, height: 3 };
      for (let i = 0; i < fps * 5; i++) wash.update(dt, { ...jet, touched: i >= 4 * fps }, ctx);
      assert.ok(wash.mesh.visible && wash.jets.visible && wash.bits.live, kind);
      const flow = wash.flow, before = flow.total;
      for (let i = 0; i < 50; i++) wash.update(0, null, ctx);
      assert.equal(flow.total, before, 'a paused world holds its dust');
      wash.begin(planet, pad, forward);
      assert.equal(flow.total, before, 'takeoff from the same pad keeps the cloud');
      for (let i = 0; i < fps; i++) wash.update(dt, jet, ctx);
      assert.ok(wash.mesh.visible && flow.total > 0.1, 'a fresh burst feeds the flow');
      const tall = Math.max(...flow.high);
      for (let i = 1; i <= 10 * fps; i++) {
        const last = flow.peak;
        wash.update(dt, null, ctx);
        if (kind !== 'regolith') {
          if (i === fps) assert.ok(wash.mesh.visible, 'no cut at engine shutdown');
          if (!wash.mesh.visible) assert.ok(last < 0.003, 'thins below the visible column threshold');
          if (i === fps * 6) assert.ok(Math.max(...flow.high) < tall, 'the sheet comes down');
        } else if (i === fps * 3) assert.ok(!wash.mesh.visible, 'no suspended dust in vacuum');
      }
      assert.ok(off(), kind + ' still drawing at ' + fps + ' fps');
    }
  }
  const moon = new WashFlow('regolith');
  moon.update(1 / 60, 1, 2, 6);
  assert.ok(moon.high[16] > moon.high[0] && moon.high[16] > moon.high[37], 'ballistic arc');
  const rest = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  for (const move of [setDown, pickUp]) {
    prepare('soil');
    let seen = false;
    for (let i = 0; i < 36 * 30; i++) {
      const pose = move(i / 30, { rest });
      wash.update(1 / 30, pose.over ? null : { lift: pose.thrust * 0.2, height: pose.height + 2 }, ctx);
      seen ||= wash.mesh.visible;
    }
    assert.ok(seen && off(), 'the hoist raises dust and leaves a clear pad');
  }
}

console.log(`PASS: vegetation disturbance (${SCAR_CAP} scars/planet, ${TOTAL_PERSISTED_SCARS_CAP} global persisted, CPU slope patch; struck trees: time scale, none missed at 12-60 fps, clear of hull and ground, kept and restored, ${STRIKE_ROWS} rows)`);
