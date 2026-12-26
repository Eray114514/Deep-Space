import assert from 'node:assert/strict';
import * as THREE from 'three';
import { aerosolLoad, atmosphereRenderProfile, createAtmosphereOpticalDepthLut }
  from '../src/atmosphere-pass-webgl.js';
import { AtmospherePassWebGPU } from '../src/webgpu/post/atmosphere/atmosphere-pass.js';
import { levelAir } from '../src/atmosphere-physics.js';
import { ATMOSPHERE_VIEW_STEPS, atmosphereSampleBoundary } from '../src/atmosphere-quadrature.js';
import { referenceColumn, columnFixtures } from './atmosphere-reference.js';

const humid = { surfaceAerosol: 2.8 };
const wetSurface = aerosolLoad(humid, 0);
assert.ok(wetSurface > 1 && aerosolLoad({ surfaceAerosol: 0 }, 0) < 1);
assert.equal(aerosolLoad(humid, -100), wetSurface);
assert.ok(Math.abs(aerosolLoad(humid, 15250) - (1 + wetSurface) / 2) < 1e-12);
assert.equal(aerosolLoad(humid, 24000), 1);
assert.equal(aerosolLoad(humid, 120000), 1);
assert.equal(aerosolLoad({}, 0), 1);

const profiles = [
  { R: 6000000, type: 'lush', weatherProfile: { temperatureK: 286 } },
  { R: 900000, type: 'ice', weatherProfile: { temperatureK: 190 } },
  { R: 7000000, type: 'desert', weatherProfile: { temperatureK: 410 } },
].map((planet) => atmosphereRenderProfile(planet).profile);
let maxViewError = 0;
let maxLutError = 0;
for (const profile of profiles) {
  for (const ray of columnFixtures(profile)) {
    const expected = referenceColumn(profile, ray.radius, ray.mu, ray.distance);
    const actual = [0, 0, 0];
    let previous = 0;
    for (let i = 1; i <= ATMOSPHERE_VIEW_STEPS; i++) {
      const next = atmosphereSampleBoundary(0, ray.distance, -ray.radius * ray.mu, i / ATMOSPHERE_VIEW_STEPS);
      const t = (previous + next) / 2;
      const r = Math.sqrt(ray.radius ** 2 + t ** 2 + 2 * ray.radius * ray.mu * t);
      const h = Math.max(0, r - profile.groundRadiusMeters);
      const path = (next - previous) * levelAir(profile.levelPath, (ray.radius * ray.mu + t) / r);
      const density = [Math.exp(-h / profile.rayleighScaleHeightMeters),
        Math.exp(-h / profile.mieScaleHeightMeters),
        Math.max(0, 1 - Math.abs(h - profile.ozoneCenterMeters) / profile.ozoneHalfWidthMeters)];
      density.forEach((d, c) => { actual[c] += d * path; });
      previous = next;
    }
    actual.forEach((value, c) => {
      const error = Math.abs(value - expected[c]) / Math.max(expected[c], 100);
      maxViewError = Math.max(maxViewError, error);
      assert.ok(error < 0.02, `${ray.name} channel ${c}: column error ${error}`);
    });
  }
  const lut = createAtmosphereOpticalDepthLut(profile);
  const scales = [profile.rayleighScaleHeightMeters, profile.mieScaleHeightMeters, profile.ozoneHalfWidthMeters];
  // Off-grid points exercise interpolation, especially the near-ground aerosol layer.
  for (const altitude of [0, 120, 800, 2400, 12000, 22000]) {
    for (const mu of [1, 0.53, 0.05, 0, -0.005]) {
      const radius = profile.groundRadiusMeters + altitude;
      const horizon = -Math.sqrt(1 - (profile.groundRadiusMeters / radius) ** 2);
      if (mu < horizon) continue;
      const distance = -radius * mu + Math.sqrt((radius * mu) ** 2 + profile.topRadiusMeters ** 2 - radius ** 2);
      const expected = referenceColumn(profile, radius, mu, distance);
      const x = (Math.sign(mu) * Math.sqrt(Math.abs(mu)) + 1) * 0.5 * (lut.width - 1);
      const y = Math.sqrt(altitude / profile.topAltitudeMeters) * (lut.height - 1);
      for (let c = 0; c < 3; c++) {
        let value = 0;
        for (let dy = 0; dy <= 1; dy++) for (let dx = 0; dx <= 1; dx++) {
          const ix = Math.min(lut.width - 1, Math.floor(x) + dx);
          const iy = Math.min(lut.height - 1, Math.floor(y) + dy);
          value += lut.data[(iy * lut.width + ix) * 4 + c]
            * (dx ? x % 1 : 1 - x % 1) * (dy ? y % 1 : 1 - y % 1) * scales[c];
        }
        const error = Math.abs(value - expected[c]) / Math.max(expected[c], 100);
        maxLutError = Math.max(maxLutError, error);
        assert.ok(error < 0.04, `LUT R=${profile.groundRadiusMeters} h=${altitude} mu=${mu} channel ${c}: ${error}`);
      }
    }
  }
}

// Analytic control catches the original under-sampled vertical aerosol column.
const p = profiles[0];
const exactMie = p.mieScaleHeightMeters * (1 - Math.exp(-p.topAltitudeMeters / p.mieScaleHeightMeters));
const oldUniform = Array.from({ length: 20 }, (_, i) =>
  Math.exp(-(i + 0.5) * p.topAltitudeMeters / 20 / p.mieScaleHeightMeters)
    * p.topAltitudeMeters / 20).reduce((a, b) => a + b, 0);
assert.ok(Math.abs(oldUniform / exactMie - 1) > 0.4, 'bad control must fail the 2% column gate');

// Texture disposal ownership, including revisits and full-session teardown.
// The pass only builds objects on construction: a device that hands back
// placeholders is enough for its CPU-side table ownership.
globalThis.GPUBufferUsage ??= new Proxy({}, { get: () => 1 });
globalThis.GPUShaderStage ??= globalThis.GPUBufferUsage;
globalThis.GPUTextureUsage ??= globalThis.GPUBufferUsage;
const placeholder = () => ({ destroy() {}, getCompilationInfo: async () => ({ messages: [] }) });
const device = new Proxy({}, { get: () => placeholder });
const pass = new AtmospherePassWebGPU({ backend: { device } }, new THREE.PerspectiveCamera());
const bodies = Array.from({ length: 7 }, (_, i) => ({ R: 6000000 + i, atmoMesh: { visible: true },
  posUniv: new THREE.Vector3(), _invFrame: new THREE.Quaternion(), sunDirLocal: new THREE.Vector3(0, 1, 0),
  worldOffsetToLocal: (offset, out) => out.copy(offset) }));
// A cancelled navigation must not publish half a destination LUT. Reuse
// the fully prepared texture on arrival without changing the departure view.
const cancel = new AbortController();
const cancelled = pass.prewarmPlanetProfileAsync(bodies[0], { signal: cancel.signal });
cancel.abort();
assert.equal(await cancelled, false);
assert.equal(pass.profileCache.size, 0);
assert.equal(await pass.prewarmPlanetProfileAsync(bodies[0], { sliceRows: 4 }), true);
const prepared = pass.profileCache.values().next().value.texture;
assert.ok(!pass.activePlanet);
pass.setActivePlanet(bodies[0], new THREE.Vector3());
assert.equal(pass.lutTexture, prepared);
let disposals = 0;
for (const body of bodies) {
  pass.setActivePlanet(body, new THREE.Vector3());
  pass.lutTexture.addEventListener('dispose', () => disposals++);
  assert.ok(pass.profileCache.size <= 4);
}
assert.equal(disposals, 3, 'evicted LUTs are released');
const recent = pass.lutTexture;
pass.setActivePlanet(bodies[5], new THREE.Vector3());
pass.setActivePlanet(bodies[6], new THREE.Vector3());
assert.equal(pass.lutTexture, recent, 'recent body reuses its LUT');
const { densityScale } = pass.profileState;
pass.setActivePlanet({ ...bodies[6], atmoMesh: { visible: true }, atmoDensity: 0.5 }, new THREE.Vector3());
assert.equal(pass.lutTexture, recent, 'equal optical profiles share LUTs without retaining planet objects');
assert.ok(pass.profileState.densityScale < densityScale * 0.7, 'shared LUT must not share planet density scale');
pass.dispose();
assert.equal(disposals, 7, 'each allocated LUT is released exactly once');
console.log('PASS: atmosphere column quadrature, LUT interpolation and bounded LUT ownership',
  { maxViewError, maxLutError, oldMieError: oldUniform / exactMie - 1 });
