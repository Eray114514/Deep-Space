import { excludedRoot } from './vegetation/plant-footprints.js';
// Only scalar placement metadata crosses the worker boundary. Materials,
// scans, collision grids and the live scene stay on the render thread.
import { TerrainHeightField } from './terrain-height-field.js';
import { buildRockCell } from './rock-placement.js';
import { buildWallCell, WALL_TIERS } from './cliff-placement.js';
import { applyPaint, paintCell, paintSnapshot } from './rock-paint.js';

/** `scans`: the mean colour of the scan on each kind of ground (rock-cover.js groundScans). */
export function rockSnapshot(planet, roles, tiers, walls = [], scans = null) {
  const { snow, snowLine, capLat, slopeLo, slopeHi, forest } = planet.pal;
  return {
    terrain: planet.createTerrainSnapshot(),
    biome: {
      type: planet.type, landTCurve: planet.landTCurve,
      palU: planet.palU && { t0: planet.palU.t0 },
      pal: { snow: !!snow, snowLine, capLat, slopeLo, slopeHi, forest: !!forest },
    },
    roles: Object.fromEntries(Object.entries(roles).map(([role, assets]) => [role,
      assets.map(({ id, role: own, flat, wood, longest, footprint, reach, sight, mean, about }) =>
        ({ id, role: own, flat, wood, longest, footprint, reach, sight, mean: mean && { r: mean.r, g: mean.g, b: mean.b }, about: { size: about.size } }))])),
    tiers: tiers.map(({ cell, lanes, salt, litter, blocks, least, most }) =>
      ({ cell, lanes, salt, litter, blocks, least, most })),
    paint: paintSnapshot(planet, scans),
    walls: walls.map(({ longest, beds, about }) => ({ longest, beds, about: { size: about.size } })),
  };
}

export function rockPlanet({ terrain, biome, paint }) {
  const field = Object.assign(TerrainHeightField.fromSnapshot(terrain), biome, { pal: { ...biome.pal } });
  return paint ? applyPaint(field, paint) : field;
}

/** The mean colour of the scan that covers a kind of ground. */
export const scanOf = (field) => (biome) => field.scans && (field.scans[biome] ?? field.scans.other);

export function createWallProducer({ walls }, planet) {
  return (jobs) => jobs.map((cells, i) => cells.map((cell) =>
    ({ key: cell.key, pieces: Float64Array.from(buildWallCell(planet, walls, WALL_TIERS[i], cell)) })));
}

export function createRockProducer(snapshot, planet = rockPlanet(snapshot)) {
  const { roles, tiers } = snapshot;
  return (jobs) => jobs.map((cells, i) => cells.map(cell => {
    let origin, biome;
    const rocks = buildRockCell(planet, roles, tiers[i], cell, (up, height) => {
      origin = up.clone().multiplyScalar(planet.R + height).toArray();
      if (cell.exclusion) {
        const { boxes, origin: centre } = cell.exclusion;
        const offset = up.clone().fromArray(centre), local = up.clone();
        return (root, pad) => excludedRoot(boxes, boxes.length / 12, local.copy(root).sub(offset), pad);
      }
    }, (kind) => { biome = kind; });
    if (snapshot.paint && rocks.length) paintCell(planet, rocks, scanOf(planet));
    return {
      key: cell.key, origin: rocks.length || cell.exclusion ? origin : null, biome,
      middle: rocks.middle && { up: rocks.middle.up.toArray(), height: rocks.middle.height },
      rocks: rocks.map(({ asset, root, quaternion, up, scale, tall, ground, turn, footprint, reach, sight, shade, cover, bed, soil, tint }) =>
        ({ id: asset.id, root: root.toArray(), quaternion: quaternion.toArray(), up: up.toArray(),
          scale, tall, ground, turn, footprint, reach, sight, shade, cover, bed, soil, tint: tint?.toArray() })),
    };
  }));
}
