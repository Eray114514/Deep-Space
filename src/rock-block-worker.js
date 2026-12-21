import { generateBlock } from './rock-block.js';
import { bakeRockTile } from './rock-tile.js';

// One worker per landing. All the exposed blocks and missing scans of
// a province use one lithology. Only its first payload needs texture data.
let sentTile = false;
self.onmessage = ({ data: { asset, bedded } }) => {
  const { about, geometries } = generateBlock(asset, bedded);
  const transfers = [about.grid.top.buffer];
  const levels = geometries.map(g => {
    const indices = g.index.array;
    transfers.push(indices.buffer);
    const attributes = Object.entries(g.attributes).map(([name, { array, itemSize, normalized }]) => {
      transfers.push(array.buffer);
      return { name, array, itemSize, normalized };
    });
    return { indices, attributes };
  });
  const tile = sentTile ? null : bakeRockTile(bedded);
  if (tile) transfers.push(tile.tone.buffer, tile.normals.buffer, tile.rough.buffer, tile.roughMips[1].data.buffer);
  self.postMessage({ id: asset.id, about, levels, tile }, [...new Set(transfers)]);
  sentTile = true;
};
