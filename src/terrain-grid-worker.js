import { TerrainHeightField } from './terrain-height-field.js';
import { prepareVertices } from './terrain-vertices.js';
import { sampleGrid } from './terrain-grid.js';

let field;
self.onmessage = ({ data }) => {
  const start = data.measure ? performance.now() : 0;
  if (data.snapshot) field = TerrainHeightField.fromSnapshot(data.snapshot);
  const values = data.samples ?? sampleGrid(field, data);
  const transfer = [values.heights.buffer];
  if (values.lowland) transfer.push(values.lowland.buffer);
  if (values.extra) transfer.push(values.extra.buffer);
  if (values.rim) transfer.push(values.rim.buffer);
  if (data.vertices) {
    const mesh = values.vertices = prepareVertices(field, data, values);
    if (mesh.shadow) transfer.push(mesh.shadow.packed.buffer);
    if (mesh.diagonals) transfer.push(mesh.diagonals.buffer);
    transfer.push(mesh.packed.buffer, mesh.relativePositions.buffer, mesh.normals.buffer);
  }
  if (data.measure) values.computeMs = performance.now() - start;
  self.postMessage(values, transfer);
};
