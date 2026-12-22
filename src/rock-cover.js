// The colours of what a place lays on the stones that lie there: snow, moss,
// blown dust and the soil they are bedded in. How much of each lies on a stone
// is placement's to say (rock-placement.js); webgpu/world/materials/rock-wgsl.js
// lays it on.
import * as THREE from 'three';
import { terrainScans } from './terrain-scan-layers.js';
import { NEAR_SCANS } from './terrain-scan-manifest.js';

const layer = (id) => NEAR_SCANS.findIndex((scan) => scan.id === id);
export const GRAIN_LAYER = layer('rock_face_03');
export const SOIL_LAYER = layer('forest_ground_04');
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
  uGrainMean: { get value() { return terrainScans.nearMean.value[GRAIN_LAYER]; } },
  uSoilMean: { get value() { return terrainScans.nearMean.value[SOIL_LAYER]; } },
  uSnowMean: { get value() { return terrainScans.nearMean.value[SNOW_LAYER]; } },
  uMossMean: { get value() { return terrainScans.nearMean.value[MOSS_LAYER]; } },
};

const luma = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const _mean = new THREE.Color();
const earthlike = (planet) => planet.type === 'lush' || planet.type === 'ocean';

export function setRockCountry(planet) {
  const { pal, floraPal } = planet;
  rockCountry.uSnow.value.copy(pal?.snow ?? _mean.setRGB(0.74, 0.79, 0.85));
  // moss is the plants' own green, dark and more than a little brown
  if (floraPal?.canopy) rockCountry.uMoss.value.copy(floraPal.canopy).lerp(_mean.setRGB(0.064, 0.068, 0.022), earthlike(planet) ? 0.85 : 0.2);
}

/**
 * The colour of the ground a cell of stones lies on, as the terrain draws it
 * up close: on a living world the scan's own colour at the palette's
 * brightness (terrain-wgsl.js `truth`), elsewhere the palette.
 */
export function groundColour(planet, up, height, biome, out) {
  planet.colorAt(up, height, 0, 60, out);
  const scan = earthlike(planet) && terrainScans.nearReady.value ? terrainScans.nearMean.value[GROUND[biome] ?? SOIL_LAYER] : null;
  if (scan) {
    _mean.setRGB(scan.x, scan.y, scan.z);
    const level = Math.min(1.5, Math.max(0.6, luma(out) / Math.max(0.02, luma(_mean))));
    out.copy(_mean).multiplyScalar(level);
  }
  return out;
}

/** The colour of the bedrock there, as the terrain draws it on a hillside too steep for soil. */
export const bedrockColour = (planet, up, height, out) => (planet.colorAt(up, height, 0.6, 60, out), out);
