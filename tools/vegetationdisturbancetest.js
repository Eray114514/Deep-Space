// Landing scars and downwash records (pure Node): per-planet & global
// persistence, non-replay on reload, CPU TerrainHeightField patch baking,
// oriented hull/ramp clearance, uphill/downhill slope resting angles, tree
// archetypes, gravity pendulum + bounce curve, and origin-relative copies.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  DISTURBANCE_CAP,
  DISTURBANCE_GLSL,
  SCAR_CAP,
  SETTLED_AGE,
  TOTAL_PERSISTED_SCARS_CAP,
  VegetationDisturbance,
  bakeScarTerrainPatch,
  disturbanceUniforms,
  pendulumCurve,
  sampleScarPatch,
  scarSpan,
  scarRagged,
  shipFootprint,
} from '../src/vegetation/disturbance.js';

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
assert.equal(uDistData.value[DISTURBANCE_CAP - 1].y, 0.8, 'a refreshed downwash holds its strength');
for (let i = 0; i < 120; i++) field.update(0.016);
copy('a');
assert.ok(uDistPos.value[DISTURBANCE_CAP - 1].x > 1e8, 'the downwash fades once the ship is gone');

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

// Trees falling uphill (+X), flat (+Z/-Z), and downhill (-X) conform to slope angle.
const upVec = new THREE.Vector3(0, 1, 0);
const makeRoot = (planet, x, z) => {
  const dir = new THREE.Vector3(x, planet.R, z).normalize();
  return dir.multiplyScalar(planet.surfaceRadius(dir));
};
const uphillPose = slopeField.evaluateTree(makeRoot(slopedPlanet, 15, 0), upVec, 20, 0.30, 0.5);
const downhillPose = slopeField.evaluateTree(makeRoot(slopedPlanet, -15, 0), upVec, 20, 0.30, 0.5);
assert.equal(uphillPose.fallen, true);
assert.equal(downhillPose.fallen, true);
assert.ok(uphillPose.restAngle < 1.25, `uphill tree stops near ~65 deg (${uphillPose.restAngle} rad)`);
assert.ok(downhillPose.restAngle > 1.85, `downhill tree tips past horizontal near ~115 deg (${downhillPose.restAngle} rad)`);

const flatField = new VegetationDisturbance();
flatField.setPlanet('flat', flatPlanet);
const flatCenter = new THREE.Vector3(0, flatPlanet.R, 0);
flatField.addScar(flatCenter, 30, { fwd: new THREE.Vector3(0, 0, -1), planet: flatPlanet, instant: true });
const flatPose = flatField.evaluateTree(makeRoot(flatPlanet, 15, 0), upVec, 20, 0.30, 0.5);
assert.ok(flatPose.restAngle > 1.45 && flatPose.restAngle < 1.65,
  `flat-ground tree rests near horizontal (${flatPose.restAngle} rad)`);

// 4. Oriented ship hull + wing + lowered ramp clearance (zero clipping, no scale-to-zero).
for (const [label, sx, sz] of [
  ['nose', 0, -18],
  ['cockpit', 1.5, -10],
  ['mid-hull', 0, 0],
  ['stbd-wing', 10.5, 10],
  ['port-wing', -10.5, 10],
  ['ramp-deck', 0, 18.5],
  ['ramp-exit', 1.5, 22.5],
]) {
  const fp0 = shipFootprint(sx, sz, 0.3);
  assert.ok(fp0.dist < 0, `${label} (${sx},${sz}) lies inside oriented ship footprint`);
  const pose = flatField.evaluateTree(makeRoot(flatPlanet, sx, sz), upVec, 20, 0.32, 0.3);
  assert.equal(pose.fallen, true, `${label} tree must be felled`);
  const fpAfter = shipFootprint(pose.finalSx, pose.finalSz, 0.3);
  assert.ok(fpAfter.dist >= 1.9, `${label} trunk base clears hull/ramp footprint (dist=${fpAfter.dist.toFixed(2)} m)`);
}

// 5. Archetypes (sapling / medium uproot / standing veteran) & organic non-circular rim.
const sapling = flatField.evaluateTree(makeRoot(flatPlanet, 14, 0), upVec, 9.5, 0.12, 0.4);
const medium = flatField.evaluateTree(makeRoot(flatPlanet, 14, 0), upVec, 20, 0.30, 0.4);
const veteran = flatField.evaluateTree(makeRoot(flatPlanet, 17, 0), upVec, 28, 0.58, 0.4);
assert.equal(sapling.archetype, 'sapling', 'thin/short tree uses sapling whip-bend');
assert.equal(medium.archetype, 'uproot', 'medium tree uproots');
assert.equal(veteran.archetype, 'veteran', 'thick veteran outside core resists blowdown');
assert.equal(veteran.fallen, false, 'thick veteran outside hull stays standing');

const rimSamples = [0, 1, 2, 3, 4, 5].map((k) => scarRagged(Math.cos(k), Math.sin(k), 0.37, 0.5));
assert.ok(Math.max(...rimSamples) - Math.min(...rimSamples) > 0.35, 'clearing rim is organic, not a circle');

// 6. Gravity pendulum acceleration + two damped ground rebounds + settle.
const pEarly = pendulumCurve(0.4, 0.5);
const pLate = pendulumCurve(0.8, 0.5);
const pImpact = pendulumCurve(1.0, 0.5);
const pBounce1 = pendulumCurve(1.14, 0.5);
const pBounce2 = pendulumCurve(1.37, 0.5);
const pSettled = pendulumCurve(1.6, 0.5);
assert.ok(pEarly.fall < 0.15, `pendulum starts slow (fall@0.4=${pEarly.fall})`);
assert.ok(pLate.fall - pEarly.fall > 0.45, 'pendulum accelerates into impact');
assert.equal(pImpact.fall, 1, 'reaches ground at u=1');
assert.ok(pBounce1.bounce > 0.05 && pBounce1.fall < 0.95, 'first ground rebound lifts tree slightly');
assert.ok(pBounce2.bounce > 0.01 && pBounce2.bounce < pBounce1.bounce, 'second rebound is smaller than first');
assert.equal(pSettled.fall, 1, 'settles flat after rebounds');
assert.equal(pSettled.bounce, 0);

// 7. Shared WebGL fallback GLSL sanity.
assert.match(DISTURBANCE_GLSL, /float plantPadCrush\(vec3 base, vec3 upW, float r, float innerFrac, float outerFrac\)/,
  'shared disturbance GLSL exposes hull-pad clear helper');
assert.match(DISTURBANCE_GLSL, /vec3 distShipFootprint\(/, 'GLSL exposes oriented ship footprint');
assert.match(DISTURBANCE_GLSL, /vec4 distSampleTerrain\(/, 'GLSL exposes CPU terrain patch sampler');

console.log(`PASS: vegetation disturbance (${SCAR_CAP} scars/planet, ${TOTAL_PERSISTED_SCARS_CAP} global persisted, non-replay reload, CPU slope patch, oriented hull/ramp clearance, archetypes, pendulum+bounce).`);
