// Only scalar placement metadata crosses the worker boundary. Materials,
// scans, collision grids and the live scene stay on the render thread.
import { TerrainHeightField } from './terrain-height-field.js';
import { buildRockCell } from './rock-placement.js';

export function rockSnapshot(planet, roles, tiers) {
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
  };
}

export function createRockProducer({ terrain, biome, roles, tiers }) {
  const planet = Object.assign(TerrainHeightField.fromSnapshot(terrain), biome);
  return (jobs) => jobs.map((cells, i) => cells.map(cell => {
    let origin;
    const rocks = buildRockCell(planet, roles, tiers[i], cell, (up, height) => {
      origin = up.clone().multiplyScalar(planet.R + height).toArray();
    });
    return {
      key: cell.key, origin: rocks.length ? origin : null,
      rocks: rocks.map(({ asset, root, quaternion, up, scale, tall, ground, turn, footprint, reach, shade }) =>
        ({ id: asset.id, root: root.toArray(), quaternion: quaternion.toArray(), up: up.toArray(),
          scale, tall, ground, turn, footprint, reach, shade })),
    };
  }));
}
