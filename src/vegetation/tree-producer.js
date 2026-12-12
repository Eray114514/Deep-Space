import { TerrainHeightField } from '../terrain-height-field.js';
import { TREE_LANES, contactSamples, describe } from './cell-sampling.js';

export function createTreeProducer({ snapshot, size, trees }) {
  const planet = TerrainHeightField.fromSnapshot(snapshot);
  planet.flora = { trees };
  const field = { wood: true, size, heights: new Map() };
  return ({ cells, contactReach, density }) => {
    if (field.heights.size > 32768) field.heights.clear();
    return cells.map(cell => {
      const saved = describe(planet, cell, field);
      if (saved && cell.distance <= contactReach) {
        saved.contact = contactSamples(planet, saved, true, TREE_LANES, false, null, density);
      }
      return saved;
    });
  };
}
