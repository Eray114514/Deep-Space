import { TerrainHeightField } from './terrain-height-field.js';
import { sampleGrid } from './terrain-grid.js';

let field;
self.onmessage = ({ data }) => {
  if (data.snapshot) field = TerrainHeightField.fromSnapshot(data.snapshot);
  const values = sampleGrid(field, data);
  self.postMessage(values, [values.buffer]);
};
