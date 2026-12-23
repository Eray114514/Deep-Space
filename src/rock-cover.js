// The colours of what a place lays on the stones that lie there: snow, moss,
// blown dust and the soil they are bedded in. How much of each lies on a stone
// is placement's to say (rock-placement.js); webgpu/world/materials/rock-wgsl.js
// lays it on.
import * as THREE from 'three';
import { terrainScans } from './terrain-scan-layers.js';
import { NEAR_SCANS } from './terrain-scan-manifest.js';
import { bedColour, LIFELESS, soilColour } from './rock-paint.js';
import { LOST } from './rock-reach.js';
import { feet } from './ground-feet.js';

const layer = (id) => NEAR_SCANS.findIndex((scan) => scan.id === id);
export const GRAIN_LAYER = layer('rock_face_03');
const SOIL_LAYER = layer('forest_ground_04');
// What rain splashes up a stone and wind lets fall on it is fine: the scan of soil
// has the bark and the twigs of a wood in it, and they lay about on stones as pale threads.
export const SILT_LAYER = layer('wet_sand');
export const SNOW_LAYER = layer('snow_02');
export const MOSS_LAYER = layer('moss');
// the scan that covers each kind of ground, for the colour of the soil there
const GROUND = {
  grass: SOIL_LAYER, forest: layer('forest_leaves_03'), dryland: layer('withered_grass'), rock: layer('alpine_rock'),
  shore: layer('coast_sand_03'), snow: SNOW_LAYER,
};

// One set of values for every stone: they are all on the planet underfoot.
export const rockCountry = {
  uSnow: { value: new THREE.Color(0.74, 0.79, 0.85) },
  uMoss: { value: new THREE.Color(0.06, 0.085, 0.025) },
  uReady: terrainScans.nearReady,
  uNearColor: terrainScans.nearColor,
  uNearDetail: terrainScans.nearDetail,
  uFeet: feet,                   // how far up a stone near by the ground comes (ground-heaps.js)
  uGrainMean: { get value() { return terrainScans.nearMean.value[GRAIN_LAYER]; } },
  uSiltMean: { get value() { return terrainScans.nearMean.value[SILT_LAYER]; } },
  uSnowMean: { get value() { return terrainScans.nearMean.value[SNOW_LAYER]; } },
  uMossMean: { get value() { return terrainScans.nearMean.value[MOSS_LAYER]; } },
  // Within how many metres each of the walker's tiers has all of its stones: a
  // far one nearer than that is drawn there (rock-field.js handOver).
  uHand: { value: new THREE.Vector4() },
  uHandBlocks: { value: 0 },
  uLost: { value: LOST },
  uScatterCam: { value: new THREE.Vector3() },   // the eye, from the origin of the far ones (vegetation-visibility.js culls them by it)
  uNow: { value: 0 },            // seconds, for what comes in late
  uDust: { value: 0 },           // how much lighter a stone on open regolith is, once its grain is lost (rock-field.js)
  uLife: { value: 1 },           // nothing where no plant grows: no lichen on the stones there either
};

const _mean = new THREE.Color();
const earthlike = (planet) => planet.type === 'lush' || planet.type === 'ocean';

export function setRockCountry(planet) {
  const { pal, floraPal } = planet;
  rockCountry.uSnow.value.copy(pal?.snow ?? _mean.setRGB(0.74, 0.79, 0.85));
  rockCountry.uLife.value = LIFELESS.has(planet.type) ? 0 : 1;
  // moss is the plants' own green, dark and more than a little brown
  if (floraPal?.canopy) rockCountry.uMoss.value.copy(floraPal.canopy).lerp(_mean.setRGB(0.064, 0.068, 0.022), earthlike(planet) ? 0.85 : 0.2);
}

/** The mean colour of the scan that covers each kind of ground of this planet, or null while there is none. */
export function groundScans(planet) {
  if (!earthlike(planet) || !terrainScans.nearReady.value) return null;
  const mean = (index) => { const { x, y, z } = terrainScans.nearMean.value[index]; return [x, y, z]; };
  return { ...Object.fromEntries(Object.entries(GROUND).map(([biome, index]) => [biome, mean(index)])), other: mean(SOIL_LAYER) };
}

/** The colour of the soil at a place (rock-paint.js). */
export function groundColour(planet, up, height, biome, out) {
  const scan = earthlike(planet) && terrainScans.nearReady.value ? terrainScans.nearMean.value[GROUND[biome] ?? SOIL_LAYER] : null;
  return soilColour(planet, up, height, scan && [scan.x, scan.y, scan.z], out);
}

/** The colour of the bedrock there, as the terrain draws it on a hillside too steep for soil. */
export const bedrockColour = bedColour;
