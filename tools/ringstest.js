import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  resolveRingSpec, sampleRingProfileCPU, RING_PROFILE_GLSL, RING_SHADOW_GLSL,
  ringShadowUniforms, bindRingShadow, createRingMaterial, buildPlanetaryRing,
} from '../src/rings.js';
import { CLOSE_RATIO } from '../src/ring-chip-hull.js';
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
assert.ok(iceCol[2] > iceCol[0] * 0.95 && iceCol[2] > rockCol[2] + 0.25,
  'Icy rings must read distinctly brighter & cooler than silicate dust rings');
assert.ok(rockCol[0] > rockCol[2] * 1.25,
  'Silicate debris rings must carry warm ochre-brown chromaticity');

// 2. Shader chunks & logdepthbuf contract
assert.ok(RING_PROFILE_GLSL.includes('ringOpticalDensityAt'));
assert.ok(RING_SHADOW_GLSL.includes('ringShadowTransmission'));
const ringMat = createRingMaterial(saturnSpec, { planetRadius: 5.8e7 });
assert.ok(ringMat.vertexShader.includes('#include <logdepthbuf_vertex>'));
assert.ok(ringMat.fragmentShader.includes('#include <logdepthbuf_fragment>'));
assert.ok(ringMat.fragmentShader.includes('planetShadowOnRing'));
assert.ok(ringMat.fragmentShader.includes('ringHG'));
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
assert.equal(frontArc.material.uniforms.uStarAngularRadius, giant.ring.material.uniforms.uStarAngularRadius);
assert.equal(frontArc.material.uniforms.uOpacity, giant.ring.material.uniforms.uOpacity);
let retiredArc = 0;
frontArc.material.addEventListener('dispose', () => retiredArc++);
const midRingR = (giant.ringSpec.innerR + giant.ringSpec.outerR) * 0.42;
giant.ring.update(new THREE.Vector3(midRingR, 25, 0), 0.016);
assert.equal(giant.ring.debris.mesh.visible, true, 'Debris activates when flying inside a ring band');
assert.ok(frontArc.visible && frontArc.renderOrder > 1 && giant.ringMesh.renderOrder < 1);
assert.equal(giant.ring.material.uniforms.uArc.value, -1);
assert.equal(frontArc.material.uniforms.uArc.value, 1);
// A tilted belt must not depend on world up. Moving the eye changes the
// small camera remainder, never the seed data or the instance buffers.
const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.73);
const ringBody = { seed: 'tilted', radius: 2.2e7, ringSystem: giant.ringSystem };
const ring = buildPlanetaryRing(ringBody, { axisQuat: tilt });
const twin = buildPlanetaryRing(ringBody, { axisQuat: tilt });
const local = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(tilt);
const field = ring.debris;
ring.update(local(midRingR, 1e6, 0));
assert.equal(field.mesh.children.length, 0, 'No debris allocation from orbit');
ring.update(local(midRingR, 16000, 0));
assert.equal(field.scans, null, 'Outer belts should not require any scans');
assert.ok(field.layers.every(m => !m.material.fragmentShader.includes('texture2D(')));
assert.ok(field.layers.length > 0 && !field.layers.some(m => m.name === 'Ring gravel'));
// At full refresh the browser may never grant idle time. Drive only the
// timeout path and check that each grant builds at most one hidden mesh.
const idle = globalThis.requestIdleCallback;
const queued = [];
try {
  globalThis.requestIdleCallback = (fn, { timeout }) => {
    assert.ok(timeout > 0 && timeout < 200);
    return queued.push(fn);
  };
  ring.update(local(midRingR, 32000, 0));
  for (let i = 0; i < 8; i++) {
    assert.equal(queued.length, 1);
    const count = field.mesh.children.length;
    queued.shift()({ didTimeout: true });
    assert.equal(field.mesh.children.length, count + 1);
    assert.equal(field.mesh.children.at(-1).visible, false);
  }
  assert.equal(queued.length, 0);
  assert.equal(field.stageApproach(() => true, () => assert.fail('Neutral scans')), false);
  const scans = field.scans;
  field.scans = { rockColor: { value: {} }, rockNormal: { value: {} } };
  const staged = [];
  assert.ok(field.stageApproach(() => true, part => { staged.push(part); return false; }));
  assert.deepEqual(staged, [field.layers[2]]);
  staged.length = 0;
  field.stageApproach(() => true, part => { staged.push(part); return true; });
  assert.deepEqual(staged, field.layers.slice(2));
  field.scans = scans;
} finally {
  if (idle) globalThis.requestIdleCallback = idle;
  else delete globalThis.requestIdleCallback;
}
ring.update(local(midRingR, 0, -231));
twin.update(local(midRingR, 0, -231));
assert.ok(field.layers.reduce((n, m) => n + m.geometry.instanceCount, 0) > 100000);
assert.equal(field.dust.material.depthWrite, false);
// Close draws select a subset of the original cells. A negative coordinate
// and a period crossing exercise the same wrapping rule as the shader.
assert.equal(field.close.size, 4);
for (const [i, { mesh, cache }] of field.close) {
  const fine = mesh.geometry;
  const coarse = field.layers[i].geometry;
  assert.ok(fine.index.count >= coarse.index.count * 16);
  for (const [attr, parent] of [['position', 'parentA'], ['alternate', 'parentB']]) {
    const data = coarse.attributes[attr].array;
    assert.deepEqual(fine.attributes[parent].array.subarray(0, data.length), data);
  }
  for (const name of ['normal', 'normalB']) {
    const normals = fine.attributes[name];
    const v = new THREE.Vector3();
    for (let j = 0; j < normals.count; j++) {
      assert.ok(Math.abs(v.fromBufferAttribute(normals, j).length() - 1) < 1e-5);
    }
  }
  const extent = mesh.material.uniforms.uCell.value.z;
  const period = extent * 2;
  const eye = new THREE.Vector3(-period - 0.1, 0, period - 0.1);
  cache.update(eye, extent);
  const version = fine.attributes.cell.version;
  eye.x += cache.margin * 0.6;
  cache.update(eye, extent);
  assert.equal(fine.attributes.cell.version, version);
  const cells = coarse.attributes.cell.array;
  const present = new Set(cache.indices);
  for (let j = 0; j < cells.length; j += 4) {
    const x = cells[j] * period - eye.x, z = cells[j + 2] * period - eye.z;
    const d = Math.hypot(x - period * Math.round(x / period), cells[j + 1], z - period * Math.round(z / period));
    if (d < CLOSE_RATIO * cells[j + 3]) assert.ok(present.has(j), 'Missing close cell');
  }
  assert.equal(mesh.material.uniforms.rockNormal, field.scans.rockNormal);
  assert.equal(mesh.material.uniforms.rockColor, field.scans.rockColor);
  for (const map of ['rockColor', 'rockNormal']) {
    assert.match(mesh.material.fragmentShader, new RegExp('uniform sampler2D [^;]*' + map + '\\b'));
  }
}
let retired = 0;
for (const scan of Object.values(field.scans)) {
  scan.value.addEventListener('dispose', () => retired++);
}
let disposed = 0;
for (const part of field.mesh.children) {
  part.geometry.addEventListener('dispose', () => disposed++);
  part.material.addEventListener('dispose', () => disposed++);
}
const original = field.layers.map((m, i) => {
  const { geometry, material } = m;
  assert.ok(geometry.isInstancedBufferGeometry && geometry.index);
  assert.equal(geometry.attributes.cell.count, geometry.instanceCount);
  assert.equal(geometry.attributes.spin.count, geometry.instanceCount);
  assert.deepEqual(geometry.attributes.cell.array, twin.debris.layers[i].geometry.attributes.cell.array);
  assert.equal(material.uniforms.uStarDir0, ring.material.uniforms.uStarDir0);
  assert.equal(material.uniforms.uTime, ring.material.uniforms.uTime);
  return geometry;
});
const childCount = field.mesh.children.length;
ring.update(local(-midRingR, 23, 1759), 1);
assert.ok(field.camera.distanceTo(new THREE.Vector3(-midRingR, 23, 1759)) < 1e-5);
field.layers.forEach(({ geometry, material }, i) => {
  assert.equal(geometry, original[i]);
  assert.equal(geometry.attributes.cell.version, 0);
  assert.equal(geometry.attributes.spin.version, 0);
  const c = material.uniforms.uCell.value;
  const turns = c.x + midRingR / (2 * c.z);
  assert.ok(Math.abs(turns - Math.round(turns)) < 1e-6);
  assert.ok(Math.abs(c.y - (1759 % (2 * c.z)) / (2 * c.z)) < 1e-6);
});
ring.update(null);
assert.equal(field.mesh.visible, false);
ring.dispose();
twin.dispose();
assert.equal(disposed, 2 * childCount);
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
assert.ok(giant.ring.material.uniforms.uStarEnergy1.value > 0.1);
assert.deepEqual(frontArc.material.uniforms.uStarAngularRadius.value.toArray(), [.005, .001]);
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

console.log(`PASS: planetary ring shader, Cassini/Encke gaps, ice/silicate tints, planet/ring shadows, 3D debris field, disposal (40 systems: ${ringedGiants} ringed giants, ${ringedRocky} ringed rocky)`);
