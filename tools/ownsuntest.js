// Worlds that are not underfoot are lit by their own stars through their own
// air, whatever the scene's lamps do. Real Planet and materials, no GPU.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { Planet, setVolumetricCloudsEnabled } from '../src/planet.js';
import { resolveAtmosphereModel } from '../src/atmosphere-chemistry.js';
import { brightestNeighbour } from '../src/atmosphere-radiometry.js';
import { cloudDeckLightUniforms } from '../src/cloud-deck-light.js';
import { prepareSurfaceAtmosphere } from '../src/surface-atmosphere.js';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
const { CLOUD_FIELD_LAYOUT, cloudFieldWGSL } = await import('../src/webgpu/world/materials/cloud-field-wgsl.js');
const { thermalForecastWGSL } = await import('../src/webgpu/post/cloud/thermal-field-wgsl.js');

const near = (actual, expected, message) => actual.forEach((value, i) =>
  assert.ok(Math.abs(value - expected[i]) <= 1e-6 * Math.max(1, Math.abs(expected[i])), `${message}: ${actual} / ${expected}`));
const sources = [
  { direction: [0, 1, 0], color: [1, 0.9, 0.8], distance: 1e12, radius: 2e10, irradianceFraction: 0.7 },
  { direction: [1, 0, 0], color: [0.6, 0.8, 1], distance: 2e12, radius: 3e10, irradianceFraction: 0.3 },
];
setVolumetricCloudsEnabled(false); // as the game does
// The home world has an air of its own, but gets its name only once built.
// Take a world whose air does depend on that name.
const air = (body) => {
  const { profile, densityScale } = resolveAtmosphereModel(body);
  return [...profile.rayleigh, ...profile.mie.scattering, ...profile.ozoneAbsorption, profile.topRadiusMeters, densityScale];
};
const seed = Array.from({ length: 60 }, (_, i) => `own-sun-${i}:0,0,0:0`).find((name) => {
  const bare = { seed: name, type: 'lush', R: 2.5e6 };
  return String(air(bare)) !== String(air({ ...bare, bodyId: 'planet-0' }));
});
const planet = new Planet({ seed, name: 'own sun', posUniv: new THREE.Vector3(), type: 'lush',
  radius: 2.5e6, tuning: { cloudCoverage: 0.6, weatherStyle: 'temperate-synoptic' } });
planet.setStellarLights({ sources, radianceScale: 4 });
const flux = sources.map((star) => star.color.map((c) => c * 4 * star.irradianceFraction));

const shell = planet.atmoMesh.material.uniforms;
const worn = () => ['uBetaRayleigh', 'uBetaMieScatter', 'uBetaOzone'].flatMap((name) => shell[name].value.toArray())
  .concat(shell.uTopR.value, shell.uDensityScale.value);
const built = worn();
planet.bodyId = 'planet-0';
assert.notEqual(String(air(planet)), String(built), 'the name changes nothing: the check below proves nothing');
planet.settleAir();
near(worn(), air(planet), 'air of a named body');

// Ground and sea: both stars, and nothing of the scene.
const camera = new THREE.PerspectiveCamera();
for (const material of [planet.terrainMaterial, planet.liquidMat]) {
  prepareSurfaceAtmosphere(material, planet); // the shader patch does this, but needs a page
  planet.setOwnSun(true);
  material.onBeforeRender(null, null, camera);
  const light = material.userData.surfaceMedium;
  assert.equal(light.uOwnSun.value, 1);
  near(light.uOwnStar0.value.toArray(), flux[0], 'first star');
  near(light.uOwnStar1.value.toArray(), flux[1], 'second star');
  assert.equal(light.air_uEnabled.value, 1, 'a body no pass draws keeps its air');
  planet.setOwnSun(false);
  material.onBeforeRender(null, null, camera);
  assert.equal(light.uOwnSun.value, 0, 'the ground underfoot follows the scene');
}

// A deck drifts round the body: its light has to arrive in its own frame.
const mesh = new THREE.Object3D(), deck = cloudDeckLightUniforms();
deck.uCSun = { value: new THREE.Vector3() };
mesh.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
planet.weatherHours = 7;
planet.lightDeck({ mesh, r: planet.R + 6000 }, deck, new THREE.Vector3(0, planet.R * 4, 0));
near(deck.uCSun.value.toArray(), [1, 0, 0], 'first star in the frame of a turned deck');
near(deck.uDeckStar1.value.toArray(), [0, -1, 0], 'second star in the frame of a turned deck');
near(deck.uDeckFlux1.value.toArray(), flux[1], 'second star on the deck');
assert.equal(deck.uDeckVeiled.value, 1);
// Its shader is born in the frame it first shows, and is lit right there.
const born = { ...cloudDeckLightUniforms(), uCSun: { value: new THREE.Vector3() } };
planet.cloudMesh.material.userData.light(born);
near(born.uDeckFlux0.value.toArray(), flux[0], 'a deck in its first frame');

// The lower deck grows the clouds of the volume pass from the same forecast:
// it has to offer all that code reads, and keep the same clock.
const offered = new Set(CLOUD_FIELD_LAYOUT.map(([name]) => name));
for (const [, name] of thermalForecastWGSL.matchAll(/\bU\.(\w+)/g)) assert.ok(offered.has(name), `the deck has no ${name} for the forecast`);
for (const [, name] of thermalForecastWGSL.matchAll(/\(([us][A-Z]\w+), /g)) assert.ok(cloudFieldWGSL.includes(`var ${name}: `), `the deck does not bind ${name}`);
const [, evolveHours] = readFileSync(new URL('../src/webgpu/post/cloud/lite-cloud-pass.js', import.meta.url), 'utf8').match(/EVOLVE_HOURS = (\d+)/);
near([deck.uEvolve.value], [7 / evolveHours], 'age of the clouds');

// The cloud pass hides the decks of the world it draws. They come back when it
// moves on, or the world has no clouds from its own moon.
const shown = (active) => {
  planet.liteCloudActive = active;
  planet.update(new THREE.Vector3(0, planet.R * 4, 0), 1 / 60, false);
  return [planet.cloudMesh.visible, planet.cloudMesh2.visible];
};
assert.deepEqual([shown(false), shown(true), shown(false)], [[true, true], [false, false], [true, true]], 'decks step aside and return');

// The brightest neighbour is the one that sends most light, not the biggest.
const sun = new THREE.Vector3(1, 0, 0), here = new THREE.Vector3();
const body = (x, y, R) => ({ type: 'gas', isGasGiant: true, skyColorLin: new THREE.Color(0.5, 0.5, 0.5), R, posUniv: new THREE.Vector3(x, y, 0) });
const shine = () => ({ body: null, flux: 0, lit: 0, direction: new THREE.Vector3(), color: new THREE.Color() });
const full = body(-1e8, 0, 1e7), fresh = body(1e8, 0, 3e7), half = body(0, 1e8, 1e7);
const best = brightestNeighbour(planet, [planet, fresh, half, full], here, sun, shine());
assert.equal(best.body, full);
near([best.lit, ...best.direction.toArray()], [1, -1, 0, 0], 'full phase, opposite the sun');
near([brightestNeighbour(planet, [half], here, sun, shine()).flux / best.flux], [1 / Math.PI], 'half phase');
assert.equal(brightestNeighbour(planet, [fresh], here, sun, shine()), null, 'a new moon sends nothing');
assert.equal(brightestNeighbour(planet, [full], here, sun, shine(), sun), null, 'nor does one below the horizon');
planet.dispose();
console.log('PASS: own stars on ground, sea and decks, forecast of the decks, returning decks, air of a named body, brightest neighbour');
