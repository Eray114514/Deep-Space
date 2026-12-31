import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  resolveRingSpec, sampleRingProfileCPU, RING_PROFILE_GLSL, RING_SHADOW_GLSL,
  ringShadowUniforms, bindRingShadow, createRingMaterial, buildPlanetaryRing,
} from '../src/rings.js';
import { DETAIL, FAR_RATIO, HullSet } from '../src/ring-chip-hull.js';
import { REACH, RingRocks, SIZES, place as standing } from '../src/ring-rocks.js';
import { Planet } from '../src/planet.js';
import { GasGiant } from '../src/gas-giant-webgl.js';
import { giantRingCover, giantRingLight } from '../src/giant-light.js';
import { GalaxyCatalog } from '../src/galaxy-layout.js';
import { generateSystemSpec } from '../src/astronomy.js';

// 1. Profile math & Cassini/Encke divisions
const saturnSpec = resolveRingSpec({
  seed: 'saturn-test',
  type: 'gasGiant',
  radius: 5.8e7,
  ringSystem: {
    present: true,
    innerRadiusRatio: 1.38,
    outerRadiusRatio: 2.42,
    opticalDepth: 0.78,
    iceFraction: 0.86,
    gaps: [0.44, 0.76],
    source: 'tidal-disruption',
  },
});
assert.equal(saturnSpec.present, true);
assert.equal(saturnSpec.innerR, 5.8e7 * 1.38);
assert.equal(saturnSpec.outerR, 5.8e7 * 2.42);
const bRing = sampleRingProfileCPU(0.32, saturnSpec);
const cassini = sampleRingProfileCPU(0.44, saturnSpec);
const aRing = sampleRingProfileCPU(0.62, saturnSpec);
const encke = sampleRingProfileCPU(0.76, saturnSpec);
const fRing = sampleRingProfileCPU(0.968, saturnSpec);
assert.ok(bRing.density > 0.55, `B-ring should be optically dense (${bRing.density})`);
assert.ok(cassini.density < bRing.density * 0.16, `Cassini gap must cut density sharply (${cassini.density} vs ${bRing.density})`);
assert.ok(aRing.density > 0.35, `A-ring should carry clear density (${aRing.density})`);
assert.ok(encke.density < aRing.density * 0.22, `Encke gap must carve cleanly (${encke.density} vs ${aRing.density})`);
assert.ok(fRing.density > 0.3, `Outer F-ring shepherd thread must resolve (${fRing.density})`);
assert.equal(sampleRingProfileCPU(-0.1, saturnSpec).density, 0);
assert.equal(sampleRingProfileCPU(1.1, saturnSpec).density, 0);

// Place an observer so the ray to the star centre lands at a known band.
// Both hemispheres must see the same shadow, including at a grazing angle.
function coverAt(u, elevation = .31, angle = .001) {
  const y = -(.47 + u * 1.04) * elevation / Math.sqrt(1 - elevation ** 2);
  return giantRingCover(saturnSpec, y, .91, 0, elevation, angle);
}
assert.equal(coverAt(-.3), 0);
assert.equal(coverAt(1.2), 0);
assert.ok(coverAt(.32) > .9 && coverAt(.32) > coverAt(.1));
assert.ok(coverAt(.62) > .8 && coverAt(.76) < .5);
assert.ok(coverAt(.44) < .1 && coverAt(.44, .31, .03) > .4);
assert.ok(coverAt(.32, -.018, .005) > .5);
assert.ok(coverAt(.32, -.018, .005) < coverAt(.32, -.018, .001));
for (const elevation of [0, .00001, .018, .2, .75]) {
  for (let i = 0; i <= 100; i++) {
    const shadow = coverAt(i / 100, elevation, .005);
    assert.ok(shadow >= 0 && shadow <= 1);
    assert.ok(Math.abs(shadow - coverAt(i / 100, -elevation, .005)) < 1e-10);
  }
}

// Occlusion of just one of two equal suns should not darken the other.
const sun = new THREE.Vector3(Math.sqrt(1 - .31 ** 2), .31, 0);
const place = new THREE.Vector3(1.38 + .32 * 1.04, 0, 0);
const down = place.dot(sun);
place.addScaledVector(sun, Math.sqrt(1 + down * down - place.lengthSq()) - down).multiplyScalar(100);
const one = { localDirection: sun, radius: 1, distance: 1000, irradianceFraction: .5 };
const two = { ...one, localDirection: new THREE.Vector3(sun.x, -sun.y, 0) };
const sky = {
  R: 100, stellarLightField: { sources: [one, two] },
  ringSpec: saturnSpec, ringNormalLocal: new THREE.Vector3(0, 1, 0),
  terrainMaterial: { uniforms: { uRingShadowEnabled: { value: 1 } } },
};
const light = giantRingLight(sky, place);
assert.ok(light > .65 && light < .72);
assert.equal(giantRingLight(sky, place.clone().multiplyScalar(1.1)), 1);
sky.terrainMaterial.uniforms.uRingShadowEnabled.value = 0;
assert.equal(giantRingLight(sky, place), 1);

// Ice vs silicate composition color differentiation
const rockySpec = resolveRingSpec({
  seed: 'rocky-ring',
  type: 'desert',
  radius: 6e6,
  ringSystem: {
    present: true, innerRadiusRatio: 1.5, outerRadiusRatio: 2.2,
    opticalDepth: 0.65, iceFraction: 0.10, gaps: [0.42, 0.74],
  },
});
const iceCol = sampleRingProfileCPU(0.32, saturnSpec).color;
const rockCol = sampleRingProfileCPU(0.32, rockySpec).color;
assert.ok(iceCol[1] > rockCol[1] * 1.3, 'Icy rings must read distinctly brighter than silicate dust rings');
assert.ok(iceCol[2] / iceCol[0] > .7 && iceCol[2] / iceCol[0] < 1.12, 'Ice is never a strong blue');

// 2. Shared ring functions
assert.ok(RING_PROFILE_GLSL.includes('ringOpticalDensityAt'));
assert.ok(RING_SHADOW_GLSL.includes('ringShadowTransmission'));
const ringMat = createRingMaterial(saturnSpec, { planetRadius: 5.8e7 });
ringMat.dispose();

// 3. Planet & GasGiant integration, stellar sync, debris activation, and disposal
const giant = new GasGiant({
  seed: 'ring-giant-1',
  name: 'Test Saturn',
  catalogName: 'TS-1',
  posUniv: new THREE.Vector3(),
  type: 'gasGiant',
  radius: 2.2e7,
  ringSystem: {
    present: true, innerRadiusRatio: 1.4, outerRadiusRatio: 2.5,
    opticalDepth: 0.82, iceFraction: 0.78, gaps: [0.45, 0.78],
  },
});
assert.ok(giant.ring && giant.ringMesh && giant.ringSpec?.present);
const shadowU = ringShadowUniforms();
bindRingShadow(shadowU, giant);
assert.equal(shadowU.uRingShadowEnabled.value, 1);
assert.equal(shadowU.uRingParams.value.x, giant.ringSpec.innerR);
// Debris field stays hidden far away and activates inside ring band
giant.ring.update(new THREE.Vector3(0, 2.2e7 * 5, 0), 0.016);
assert.equal(giant.ring.debris.mesh.visible, false, 'Debris stays culled in distant orbit');
const frontArc = giant.ringMesh.children[0];
assert.equal(frontArc.geometry, giant.ringMesh.geometry);
assert.equal(frontArc.visible, false, 'Every particle is behind the atmosphere when seen from the pole');
assert.equal(giant.ring.material.uniforms.uArc.value, 0);
for (const name of Object.keys(frontArc.material.uniforms)) {
  if (name !== 'uArc') assert.equal(frontArc.material.uniforms[name], giant.ring.material.uniforms[name], name);
}
let retiredArc = 0;
frontArc.material.addEventListener('dispose', () => retiredArc++);
const midRingR = (giant.ringSpec.innerR + giant.ringSpec.outerR) * 0.42;
giant.ring.update(new THREE.Vector3(midRingR, 25, 0), 0.016);
assert.equal(giant.ring.debris.mesh.visible, true, 'Debris activates when flying inside a ring band');
assert.ok(frontArc.visible && frontArc.renderOrder > 1 && giant.ringMesh.renderOrder < 1);
assert.equal(giant.ring.material.uniforms.uArc.value, -1);
assert.equal(frontArc.material.uniforms.uArc.value, 1);
// A tilted belt must not depend on world up, and nothing is made before it is needed.
const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.73);
const ringBody = { seed: 'tilted', radius: 2.2e7, ringSystem: giant.ringSystem };
const ring = buildPlanetaryRing(ringBody, { axisQuat: tilt });
const twin = buildPlanetaryRing(ringBody);
const local = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(tilt);
const field = ring.debris;
ring.update(local(midRingR, 1e6, 0));
assert.equal(field.mesh.children.length, 0, 'No debris allocation from orbit');
// At full refresh the browser may never grant idle time. Drive only the
// timeout path and check that each grant builds at most one hidden mesh.
const idle = globalThis.requestIdleCallback, cancel = globalThis.cancelIdleCallback;
const queued = [];
try {
  globalThis.requestIdleCallback = (fn, { timeout }) => {
    assert.ok(timeout > 0 && timeout < 200);
    return queued.push(fn);
  };
  globalThis.cancelIdleCallback = () => {};
  ring.update(local(midRingR, 100000, 0));
  assert.equal(field.dust.visible, false, 'The box of haze is not drawn beyond its own reach');
  ring.update(local(midRingR, 60000, 0));
  assert.ok(!field.dust.visible && field.uniforms.uRim.value.w === 0 && field.far.visible, 'The sheet goes on to the eye until the haze can be drawn');
  assert.equal(field.stageApproach(() => false, assert.fail), true);
  assert.equal(field.stageApproach(() => true, assert.fail), false);
  ring.update(local(midRingR, 60000, 0));
  assert.ok(field.dust.visible && field.uniforms.uRim.value.w === 1);
  assert.equal(field.nextHull()[0], 0);
  // (each grant does a few milliseconds of the work, whatever the shape)
  let longest = 0;
  while (!field.made) {
    assert.equal(queued.length, 1);
    const from = performance.now();
    queued.shift()({ didTimeout: true });
    longest = Math.max(longest, performance.now() - from);
  }
  assert.ok(longest < 60, `A grant took ${longest.toFixed(1)} ms`);
  assert.ok(!field.nextHull() && field.parts.flat().every(part => !part.visible));
  assert.ok(field.wreck.parts.length > 2 && field.wreck.parts.every(part => !part.visible), 'What flies from a struck rock is ready before the first is struck');
  assert.equal(queued.length, 0);
  assert.equal(field.stageApproach(() => true, () => assert.fail('Neutral scans')), false);
  const scans = field.scans;
  field.scans = { rockColor: { value: {} }, rockNormal: { value: {} } };
  const staged = [];
  assert.ok(field.stageApproach(() => true, part => { staged.push(part); return false; }));
  assert.deepEqual(staged, [field.parts[0][0]]);
  assert.equal(field.stageApproach(() => true, () => true), false);
  field.scans = scans;
} finally {
  if (idle) globalThis.requestIdleCallback = idle; else delete globalThis.requestIdleCallback;
  if (cancel) globalThis.cancelIdleCallback = cancel; else delete globalThis.cancelIdleCallback;
}

// The rocks are the same ones whichever way the ring lies, and from wherever they are looked for.
ring.update(local(midRingR, 40, -231));
twin.update(new THREE.Vector3(midRingR, 40, -231));
const drawn = f => f.parts.flat().reduce((n, m) => n + (m.visible ? m.geometry.instanceCount : 0), 0);
assert.ok(drawn(field) > 300, `Rocks with a shape about the eye: ${drawn(field)}`);
const rocks = field.rocks, again = new RingRocks(ring.spec), turnOf = a => (a / (2 * Math.PI) + 1) % 1;
const here = { r: Math.hypot(midRingR, 231), turn: turnOf(Math.atan2(-231, midRingR)) };
const close = rocks.near(here.r, 40, here.turn, 260).map(k => ({ ...k }));
assert.ok(close.length > 20);
for (const k of close) {
  const same = again.at(k.level, k.i, k.j + 3 * again.sizes[k.level].round);
  assert.deepEqual([same.r, same.y, same.turn, same.radius], [k.r, k.y, k.turn, k.radius]);
}
// Every rock inside the distance at which it needs a shape has been given one.
const shaped = new Set();
for (const part of field.parts.flat()) {
  const cells = part.geometry.attributes.cell.array;
  for (let n = 0; n < (part.visible ? part.geometry.instanceCount : 0); n++) shaped.add([cells[n * 4 + 2], cells[n * 4], cells[n * 4 + 1]].join());
}
for (const k of close) if (Math.hypot(k.x, k.y - 40, k.z) < FAR_RATIO * k.radius) assert.ok(shaped.has([k.level, k.i, k.j].join()));
// Fewer large ones than small ones, and none where the ring is swept clean.
const sizes = SIZES.map(() => 0);
for (let level = 0; level < SIZES.length; level++) for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) {
  const k = rocks.at(level, Math.floor(midRingR / SIZES[level].cell) + i, j);
  if (k) { sizes[level]++; assert.ok(k.radius <= SIZES[level].large && Math.abs(k.y) <= SIZES[level].deep); }
}
assert.ok(sizes.every(n => n > 100 && n < 1600), sizes.join());
const gapR = ring.spec.innerR + ring.spec.gaps[1] * (ring.spec.outerR - ring.spec.innerR) - 3e4;
let strays = 0;
for (let i = 0; i < 60; i++) for (let j = 0; j < 60; j++) if (rocks.at(1, Math.floor(gapR / SIZES[1].cell) + i, j)) strays++;
assert.ok(strays < 60, `A swept gap holds next to nothing (${strays} of 3600)`);

// A rock that was broken is gone from the lists and from the far picture at once.
const lost = close[0], count = drawn(field);
rocks.break(lost);
ring.update(local(midRingR, 40, -231));
assert.equal(rocks.near(here.r, 40, here.turn, 260).some(k => k.level === lost.level && k.i === lost.i && k.j === lost.j), false);
assert.equal(drawn(field), count - 1);
const { block, broken } = field.far.geometry.attributes, half = REACH / 8;
let gone = 0;
for (let n = 0; n < field.far.geometry.instanceCount; n++) {
  const word = block.array[n], mask = [broken.array[n * 2], broken.array[n * 2 + 1]];
  if (!mask[0] && !mask[1]) continue;
  // (as the shader finds the block)
  const at = field.uniforms.uCellAt.value.subarray((word >> 16) * 4), turns = at[2] >> 3, j = ((at[1] >> 3) + (word & 255) - half + turns) % turns;
  assert.deepEqual([word >> 16, (at[0] >> 3) + (word >> 8 & 255) - half, j], [lost.level, lost.i >> 3, lost.j >> 3]);
  const bit = (lost.i & 7) + (lost.j & 7) * 8;
  assert.equal(mask[bit >> 5] >>> (bit & 31) & 1, 1);
  gone++;
}
assert.equal(gone, 1);

// Nothing may spring up. A size enters the picture where its largest is a dot; a ball turns
// into a shape long before the shape could be told; a finer shape starts out as the coarser.
for (const s of SIZES) assert.ok(s.large / (s.cell * REACH) < .00109, 'a pixel and a half at the rim of its lattice, 1440 lines high');
assert.ok(DETAIL[0] === FAR_RATIO && FAR_RATIO >= 200);
const hull = new HullSet('test');
for (let n = 1; n < 4; n++) {
  const was = hull.step(n - 1), is = hull.step(n), old = was.attributes.position.array, from = is.attributes.parent.array;
  assert.ok(is.index.count === was.index.count * 4);
  for (let i = 0; i < old.length; i++) assert.ok(Math.abs(old[i] - from[i]) < 1e-6);
}
// (the lattices close on themselves once round the planet)
for (const s of rocks.sizes) assert.equal(s.round % 8, 0);
const seam = [rocks.crowd(midRingR, 1e-9), rocks.crowd(midRingR, 1 - 1e-9)];
assert.ok(Math.abs(seam[0] - seam[1]) < 1e-3, seam.join());
const spot = standing({ r: midRingR + 5, turn: 1e-7 }, midRingR, 2 * Math.PI * (1 - 1e-7));
assert.ok(Math.abs(spot.z - 4e-7 * Math.PI * midRingR) < .1 && Math.abs(spot.x - 5) < .1);

let disposed = 0, retired = 0;
for (const scan of Object.values(field.scans)) scan.value.addEventListener('dispose', () => retired++);
const parts = []; field.mesh.traverse(m => { if (m.isMesh) parts.push(m); });
const looks = new Set(parts.map(m => m.material));
for (const m of parts) m.geometry.addEventListener('dispose', () => disposed++);
for (const look of looks) look.addEventListener('dispose', () => disposed++);
ring.update(null);
assert.equal(field.mesh.visible, false);
ring.dispose();
twin.dispose();
assert.equal(disposed, parts.length + looks.size);
assert.equal(retired, 2);
assert.equal(field.mesh.children.length, 0);

// Binary star sync updates both star directions
giant.setStellarLights({
  sources: [
    { direction: [1, 0.2, 0], color: [1, 0.95, 0.85], irradianceFraction: 0.85, radius: 5, distance: 1000 },
    { direction: [-0.8, 0.4, 0.3], color: [0.7, 0.85, 1], irradianceFraction: 0.15, radius: 2, distance: 2000 },
  ],
  dominantIndex: 0,
});
assert.ok(giant.ring.material.uniforms.uFluxB.value.w > 0.1);
assert.deepEqual([frontArc.material.uniforms.uSunA.value.w, frontArc.material.uniforms.uSunB.value.w], [.005, .001]);
giant.dispose();
assert.equal(retiredArc, 1);
assert.equal(giant.ring, null);

// Unringed GasGiant respects astronomy.js ringSystem.present === false
const unringedGiant = new GasGiant({
  seed: 'ring-giant-none',
  name: 'Bare Jupiter',
  catalogName: 'BJ-1',
  posUniv: new THREE.Vector3(),
  type: 'gasGiant',
  radius: 2.2e7,
  ringSystem: { present: false, innerRadiusRatio: 0, outerRadiusRatio: 0, opticalDepth: 0, iceFraction: 0, gaps: [] },
});
assert.equal(unringedGiant.ring, null);
assert.equal(unringedGiant.ringMesh, undefined);
unringedGiant.dispose();

// Ringed terrestrial Planet builds shader ring + debris and syncs lighting
const ringedPlanet = new Planet({
  seed: 'ring-terrestrial-1',
  name: 'Ringed Terra',
  posUniv: new THREE.Vector3(),
  type: 'lush',
  radius: 6e5,
  deferRoots: true,
  ringSystem: {
    present: true, innerRadiusRatio: 1.52, outerRadiusRatio: 2.32,
    opticalDepth: 0.68, iceFraction: 0.62, gaps: [0.41, 0.73],
  },
});
assert.ok(ringedPlanet.ring && ringedPlanet.ringMesh && ringedPlanet.ringSpec?.present);
assert.ok(ringedPlanet.ringNormalLocal.length() > 0.99);
ringedPlanet.setSunDir(new THREE.Vector3(0.6, 0.5, 0.62).normalize());
ringedPlanet.dispose();
assert.equal(ringedPlanet.ring, null);

// Verify real Milky Way catalog systems produce ringed planets/giants cleanly
const catalog = new GalaxyCatalog('MILKY-038');
const systems = catalog.allSystems();
let ringedGiants = 0, ringedRocky = 0;
for (let i = 0; i < 40; i++) {
  const sys = generateSystemSpec('MILKY-038', systems[i]);
  for (const b of sys.bodies) {
    if (b.ringSystem?.present) {
      if (b.type === 'gasGiant' || b.type === 'iceGiant') ringedGiants++;
      else ringedRocky++;
    }
  }
}
assert.ok(ringedGiants > 0, 'Catalog must contain ringed gas/ice giants');
const standaloneRing = buildPlanetaryRing({ seed: 's', radius: 1e6, ringSystem: saturnSpec });
standaloneRing.dispose();

console.log(`PASS: planetary ring shader, Cassini/Encke gaps, ice/silicate tints, planet/ring shadows, the same rocks near and far, disposal (40 systems: ${ringedGiants} ringed giants, ${ringedRocky} ringed rocky)`);
