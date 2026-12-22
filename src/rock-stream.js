// Only scalar placement metadata crosses the worker boundary. Materials,
// scans, collision grids and the live scene stay on the render thread.
import { TerrainHeightField } from './terrain-height-field.js';
import { buildRockCell } from './rock-placement.js';
import { buildWallCell, WALL_TIERS } from './cliff-placement.js';

export function rockSnapshot(planet, roles, tiers, walls = []) {
  const { snow, snowLine, capLat, slopeLo, slopeHi } = planet.pal;
  return {
    terrain: planet.createTerrainSnapshot(),
    biome: {
      type: planet.type, landTCurve: planet.landTCurve,
      palU: planet.palU && { t0: planet.palU.t0 },
      pal: { snow: !!snow, snowLine, capLat, slopeLo, slopeHi },
    },
    roles: Object.fromEntries(Object.entries(roles).map(([role, assets]) => [role,
      assets.map(({ id, flat, wood, longest, footprint, reach, about }) =>
        ({ id, flat, wood, longest, footprint, reach, about: { size: about.size } }))])),
    tiers: tiers.map(({ cell, lanes, salt, litter, blocks, least, most }) =>
      ({ cell, lanes, salt, litter, blocks, least, most })),
    walls: walls.map(({ longest, beds, about }) => ({ longest, beds, about: { size: about.size } })),
  };
}

export const rockPlanet = ({ terrain, biome }) => Object.assign(TerrainHeightField.fromSnapshot(terrain), biome);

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
    }, (kind) => { biome = kind; });
    return {
      key: cell.key, origin: rocks.length ? origin : null, biome,
      rocks: rocks.map(({ asset, root, quaternion, up, scale, tall, ground, turn, footprint, reach, shade, cover, bed }) =>
        ({ id: asset.id, root: root.toArray(), quaternion: quaternion.toArray(), up: up.toArray(),
          scale, tall, ground, turn, footprint, reach, shade, cover, bed })),
    };
  }));
}
