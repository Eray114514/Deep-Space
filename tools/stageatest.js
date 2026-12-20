import assert from 'node:assert/strict';
import * as THREE from 'three';
import { generateSystemSpec } from '../src/astronomy.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { Planet } from '../src/planet.js';
import { TerrainHeightField } from '../src/terrain-height-field.js';
import { drainageDirection, drainageStation } from '../src/coastal-drainage.js';
import { skirtDropForMorph } from '../src/quadtree.js';
import {
  applySystemBodyTuning,
  getGalaxyConfig,
  resolveBodyTuning,
} from '../src/world-config.js';

function fibonacciDirections(count) {
  const result = [];
  for (let i = 0; i < count; i++) {
    const y = 1 - 2 * (i + 0.5) / count;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const a = i * 2.399963229728653;
    result.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
  }
  return result;
}

function stats(values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const sd = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
  return { mean, sd, min: Math.min(...values), max: Math.max(...values) };
}

const galaxy = getGalaxyConfig();
const catalog = new GalaxyCatalog(galaxy.seed);
const homeSystem = applySystemBodyTuning(
  generateSystemSpec(galaxy.seed, catalog.getSystem(HOME_SYSTEM_ID)),
  (bodyId) => resolveBodyTuning({
    galaxyId: galaxy.id,
    seed: galaxy.seed,
    systemId: HOME_SYSTEM_ID,
    bodyId,
  }),
);
const homeBody = homeSystem.bodies.find((body) => body.bodyId === 'planet-0');
const homeTuning = resolveBodyTuning({
  galaxyId: galaxy.id,
  seed: galaxy.seed,
  systemId: homeSystem.systemId,
  bodyId: homeBody.bodyId,
});
const home = new Planet({
  seed: homeBody.seed,
  name: homeBody.name,
  posUniv: new THREE.Vector3(),
  type: homeBody.type,
  radius: homeBody.radius,
  atmosphere: homeBody.atmosphere,
  clouds: homeBody.clouds,
  formation: homeBody.formation,
  ringSystem: homeBody.ringSystem,
  tuning: homeTuning,
});

try {
  assert.equal(home.R, 2500000, 'authored home radius must own the rendered scale');
  assert.equal(homeBody.radius, 2500000,
    'the tuned astronomy dossier must expose the 2,500 km radius to system preview consumers');
  assert.equal(resolveBodyTuning({
    galaxyId: galaxy.id,
    seed: galaxy.seed,
    systemId: homeSystem.systemId,
    bodyId: 'planet-0-moon-0',
  }).orbitRadiusMeters, 4320000);

  const directions = fibonacciDirections(6000);
  const basin = home.coastalDrainage;
  assert.equal(basin.channels.length, 2, 'charted inlet has two substantial upstream valleys');
  const workerField = TerrainHeightField.fromSnapshot(home.createTerrainSnapshot());
  for (const profile of basin.channels) {
    for (let metres = 0; metres <= 15000; metres += 125) {
      const centre = drainageStation(profile, metres);
      const dir = drainageDirection(basin, home.R, metres, centre);
      const h = home.height(dir, home.fullMaxFreq);
      assert.ok(h < home.seaLevel - 3, 'the tide must reach both arms without a land dam');
      for (const across of [0, 360, 1400]) {
        const bank = drainageDirection(basin, home.R, metres, centre + across);
        for (const cap of [240, home.fullMaxFreq]) {
          assert.equal(workerField.height(bank, cap), home.height(bank, cap),
            'streaming bathymetry, terrain and player collision must agree on the valley');
        }
      }
    }
  }
  const branches = basin.channels.map(profile => drainageStation(profile, 12000));
  for (const profile of basin.channels) {
    for (let x = 3000; x <= 15000; x += 1000) {
      for (const shift of [-750, -450, 450, 750]) {
        const y = drainageStation(profile, x) + shift;
        const at = dx => home.height(drainageDirection(basin, home.R, x + dx, y));
        assert.ok(Math.abs(at(-0.01) - at(0.01)) < 0.25, 'deposited banks must join continuously');
      }
    }
  }
  const divide = drainageDirection(basin, home.R, 12000, (branches[0] + branches[1]) * 0.5);
  assert.ok(home.height(divide) > home.seaLevel + 200, 'a dry ridge separates the upper reaches');
  const heights = directions.map((direction) => home.height(direction, home.fullMaxFreq));
  const relief = Math.max(...heights) - Math.min(...heights);
  assert.ok(relief / home.R < 0.025,
    `home relief/R ${(relief / home.R * 100).toFixed(2)}% must read as a planet`);
  const canonicalCell = (Math.PI / 2) * home.R
    / (home.canonicalGridCells * (2 ** home.canonicalMaxLevel));
  assert.ok(canonicalCell <= 6.1,
    `home finest canonical terrain spacing must be <=6.1 m, got ${canonicalCell.toFixed(2)} m`);
  const renderedCell = (Math.PI / 2) * home.R
    / (home.gridCellsAtLevel(home.maxLevel) * (2 ** home.maxLevel));
  assert.ok(renderedCell <= 9.1,
    `high-tier rendered terrain spacing must stay <=9.1 m, got ${renderedCell.toFixed(2)} m`);
  const orbitCell = (Math.PI / 2) * home.R
    / (home.gridCellsAtLevel(home.orbitLevelCap) * (2 ** home.orbitLevelCap));
  assert.ok(orbitCell <= 10000,
    `2K orbital terrain cells must stay below 10 km, got ${orbitCell.toFixed(0)} m`);

  // Scan maxFreq continuously. Any remaining conditional feature gates must
  // blend instead of admitting hundreds of metres in one step.
  const continuityDirs = directions.slice(0, 700);
  const lo = Math.log2(home.freqAtLevel(0));
  const hi = Math.log2(home.fullMaxFreq);
  let previous = continuityDirs.map((direction) => home.height(direction, 2 ** lo));
  let worstRms = 0;
  const continuitySteps = 1100;
  for (let step = 1; step <= continuitySteps; step++) {
    const maxFreq = 2 ** (lo + (hi - lo) * step / continuitySteps);
    const current = continuityDirs.map((direction) => home.height(direction, maxFreq));
    const rms = Math.sqrt(current.reduce((sum, value, index) =>
      sum + (value - previous[index]) ** 2, 0) / current.length);
    worstRms = Math.max(worstRms, rms);
    previous = current;
  }
  assert.ok(worstRms < 24, `continuous LOD sweep must stay below 24 m rms, got ${worstRms.toFixed(2)} m`);

  const masks = directions.map((direction) => {
    const reg = home.nD.fbm(direction.x + 53.1, direction.y - 17.7, direction.z + 29.3,
      home.regFreq, 2, 0.5, 2.1, home.fullMaxFreq);
    const belt = THREE.MathUtils.smoothstep(reg,
      -0.32 + home.beltBias, 0.34 + home.beltBias);
    const wf = home.warpFreq, wa = home.warpAmp;
    const ax = direction.x + home.nB.noise(direction.x * wf + 31.4, direction.y * wf, direction.z * wf) * wa;
    const ay = direction.y + home.nB.noise(direction.x * wf, direction.y * wf + 47.2, direction.z * wf) * wa;
    const az = direction.z + home.nB.noise(direction.x * wf, direction.y * wf, direction.z * wf + 71.7) * wa;
    const continent = home.nA.fbm(ax, ay, az, home.contFreq, 4, 0.52, 2.05, home.fullMaxFreq);
    const foothills = THREE.MathUtils.smoothstep(continent,
      home.mountMaskLo - 0.18, home.mountMaskHi);
    return foothills * (0.34 + 0.66 * belt);
  });
  const mountainFree = masks.filter((value) => value <= 0.002).length / masks.length;
  assert.ok(mountainFree < 0.4,
    `mountain-free surface ${(mountainFree * 100).toFixed(1)}% must not form isolated ranges`);

  // Composition now uses inverse metres. Sampling only kilometre-deep ocean
  // columns would (correctly) give opaque water, not a useful optical gate.
  const depths = [0.05, 0.25, 0.5, 1, 2, 5, 10, 20, 40, 80, 160];
  const depthScale = Math.max(60,
    (home.seaLevel + home.hAmp * 0.6) * home.waterStyle.clarity);
  const extinction = home.oceanClimate.absorption;
  const absorption = depths.map((depth) => {
    const depthHaze = THREE.MathUtils.smoothstep(depth, 0, depthScale * 0.4) * 0.9;
    const transmission = extinction.map((value) =>
      Math.exp(-value * 2 * depth) * (1 - depthHaze));
    return 1 - (0.2126 * transmission[0] + 0.7152 * transmission[1] + 0.0722 * transmission[2]);
  });
  const absorptionStats = stats(absorption);
  assert.ok(absorptionStats.sd >= 0.25,
    `effective water-column spread ${absorptionStats.sd.toFixed(4)} must remain visible`);
  const attenuation99 = extinction.map((value) => -Math.log(0.01) / (2 * value));
  assert.ok(attenuation99.every((depth) => depth > 5 && depth < 250),
    'composition absorption must extinguish the floor over metres, not kilometres');
  assert.ok(Math.max(...attenuation99) > Math.min(...attenuation99) * 2,
    'ocean composition must retain meaningful spectral separation');
  const channelTransmissionAt400m = extinction.map((value) => Math.exp(-2 * value * 400));
  assert.ok(channelTransmissionAt400m.every((value) => value < 0.001),
    'deep water must not reveal a seabed hundreds of metres below the surface');
  assert.equal(home.liquidMat.transmission, 0,
    'production water avoids the unstable screen-transmission pass');
  assert.equal(home.liquidMat.transparent, true,
    'controlled shallow alpha keeps the real shelf readable');
  assert.equal(home.liquidMat.depthWrite, true,
    'the optical water surface owns depth and cannot reveal back-shell seams');
  assert.ok(Math.abs(home.liquidMat.ior - 1.333) < 1e-6,
    'water refraction must retain the physical liquid IOR');
  assert.equal(home.liquidMat.forceSinglePass, true,
    'double-sided transparent water renders in one pass');
  assert.equal(home.liquidMat.polygonOffset, false,
    'water must not pull its dry shell through terrain');
  assert.ok(home.nearWaterPatch.cellSize <= 32,
    `near-water patch must resolve gravity waves at <=32 m, got ${home.nearWaterPatch.cellSize}`);
  const globalWaterCell = (Math.PI / 2) * home.R
    / (home.waterLod.planet.gridCellsAtLevel(home.waterLod.planet.maxLevel)
      * (2 ** home.waterLod.planet.maxLevel));
  assert.ok(globalWaterCell >= 80 && globalWaterCell <= 160,
    `global ocean must hand off to the 88 m near-patch edge without visible depth facets or redundant inner rings, got ${globalWaterCell.toFixed(1)} m cells`);

  assert.equal(skirtDropForMorph(0), 0.08);
  assert.ok(Math.abs(skirtDropForMorph(100) - 112.04) < 1e-9);
  assert.ok(skirtDropForMorph(32.5) < 50,
    'near-surface skirts track the real parent-child gap instead of kilometre-scale cell size');

  const oceanBody = homeSystem.bodies.find((body) => body.bodyId === 'planet-1');
  const oceanTuning = resolveBodyTuning({
    galaxyId: galaxy.id,
    seed: galaxy.seed,
    systemId: homeSystem.systemId,
    bodyId: oceanBody.bodyId,
  });
  const ocean = new Planet({
    seed: oceanBody.seed,
    name: oceanBody.name,
    posUniv: new THREE.Vector3(),
    type: oceanBody.type,
    radius: oceanBody.radius,
    atmosphere: oceanBody.atmosphere,
    clouds: oceanBody.clouds,
    formation: oceanBody.formation,
    ringSystem: oceanBody.ringSystem,
    tuning: oceanTuning,
  });
  try {
    assert.equal(ocean.type, 'ocean', 'home-system planet-1 is the curated ocean category');
    assert.equal(ocean.R, 2800000);
    const oceanGlobalWaterCell = (Math.PI / 2) * ocean.R
      / (ocean.waterLod.planet.gridCellsAtLevel(ocean.waterLod.planet.maxLevel)
        * (2 ** ocean.waterLod.planet.maxLevel));
    assert.ok(oceanGlobalWaterCell >= 80 && oceanGlobalWaterCell <= 160,
      `pelagic world global ocean must also hand off cleanly to the 88 m near-patch edge, got ${oceanGlobalWaterCell.toFixed(1)} m cells`);
    assert.ok(ocean.waterStyle.swell >= home.waterStyle.swell * 2,
      'curated pelagic world must carry a visibly rough storm sea-state');
    const oceanHeights = directions.map((direction) =>
      ocean.height(direction, ocean.fullMaxFreq));
    const oceanDepths = oceanHeights.filter((height) => height < ocean.seaLevel)
      .map((height) => ocean.seaLevel - height)
      .sort((a, b) => a - b);
    const oceanCoverage = oceanDepths.length / oceanHeights.length;
    const oceanMedianDepth = oceanDepths[Math.floor(oceanDepths.length * 0.5)];
    const oceanP90Depth = oceanDepths[Math.floor(oceanDepths.length * 0.9)];
    assert.ok(oceanCoverage >= 0.90 && oceanCoverage <= 0.95,
      `pelagic world must retain 5–10% island land, got ${(oceanCoverage * 100).toFixed(1)}% water`);
    assert.ok(oceanMedianDepth >= 350 && oceanMedianDepth <= 1200,
      `pelagic median depth must read as a broad shallow sea, got ${oceanMedianDepth.toFixed(0)} m`);
    assert.ok(oceanP90Depth < 2500,
      `pelagic shelves must dominate over abyssal terrain, p90=${oceanP90Depth.toFixed(0)} m`);
    assert.deepEqual(oceanBody.atmosphere.composition, ['N₂', 'O₂', 'H₂O']);
    assert.equal(oceanBody.clouds.regime, '广域风暴云系');
  } finally {
    ocean.dispose();
  }

  console.log('PASS: Stage A terrain scale, LOD continuity, mountain continuity, water-column and sea-state contracts');
  console.log(JSON.stringify({
    radius: home.R,
    canonicalCell,
    renderedCell,
    orbitCell,
    reliefRatio: relief / home.R,
    worstRms,
    mountainFree,
    absorption: absorptionStats,
    attenuation99,
    depthScale,
    globalWaterCell,
    nearWaterCell: home.nearWaterPatch.cellSize,
  }, null, 2));
} finally {
  home.dispose();
}
