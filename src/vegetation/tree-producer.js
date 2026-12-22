import { TerrainHeightField } from '../terrain-height-field.js';
import { TREE_LANES, contactSamples, describe } from './cell-sampling.js';
import { treeSorts } from './tree-lanes.js';

export function createTreeProducer({ snapshot, size, trees, shrub = false, stride = TREE_LANES }) {
  const planet = TerrainHeightField.fromSnapshot(snapshot);
  planet.flora = { trees };
  const field = { wood: !shrub, shrub, size, heights: new Map() };
  return ({ cells, contactReach, density }) => {
    if (field.heights.size > 32768) field.heights.clear();
    return cells.map(cell => {
      const saved = describe(planet, cell, field);
      if (saved && !shrub) saved.sorts = treeSorts(saved.data, 0, saved.seed, TREE_LANES);
      if (saved && cell.distance <= contactReach) {
        saved.contact = shrub
          ? contactSamples(planet, saved, false, stride, true, density)
          : contactSamples(planet, saved, true, TREE_LANES, false, null, density);
      }
      return saved;
    });
  };
}
