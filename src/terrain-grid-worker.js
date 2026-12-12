import { TerrainHeightField } from './terrain-height-field.js';
import { sampleGrid } from './terrain-grid.js';

let field;
self.onmessage = ({ data }) => {
  if (data.snapshot) field = TerrainHeightField.fromSnapshot(data.snapshot);
  const values = sampleGrid(field, data);
  const transfer = [values.heights.buffer];
  if (values.lowland) transfer.push(values.lowland.buffer);
  if (values.extra) transfer.push(values.extra.buffer);
  self.postMessage(values, transfer);
};
