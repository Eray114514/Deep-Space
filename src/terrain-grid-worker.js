import { TerrainHeightField } from './terrain-height-field.js';
import { compactSurface, prepareVertices } from './terrain-vertices.js';
import { sampleGrid } from './terrain-grid.js';

let field;
function tile(data, transfer) {
  const start = data.measure ? performance.now() : 0;
  if (data.snapshot) field = TerrainHeightField.fromSnapshot(data.snapshot);
  const values = data.samples ?? sampleGrid(field, data);
  transfer.push(values.heights.buffer);
  if (values.lowland) transfer.push(values.lowland.buffer);
  if (values.extra) transfer.push(values.extra.buffer);
  if (values.rim) transfer.push(values.rim.buffer);
  if (values.middles) transfer.push(values.middles.buffer);
  if (data.vertices) {
    const mesh = values.vertices = prepareVertices(field, data, values);
    compactSurface(mesh, data.vertices.node.centerPos);
    if (mesh.shadow) transfer.push(mesh.shadow.packed.buffer);
    if (mesh.groundBlocks) transfer.push(mesh.groundBlocks.buffer);
    if (mesh.diagonals) transfer.push(mesh.diagonals.buffer);
    transfer.push(mesh.packed.buffer, mesh.relativePositions.buffer, mesh.normals.buffer);
  }
  if (data.measure) values.computeMs = performance.now() - start;
  return values;
}

// A page whose frames are long opens few letters in each. Tiles that came in one
// go back in one, or in as many as keep the first of them from waiting long.
self.onmessage = ({ data }) => {
  const asked = Array.isArray(data) ? data : [data];
  let told = [], transfer = [], since = performance.now();
  for (let i = 0; i < asked.length; i++) {
    told.push(tile(asked[i], transfer));
    if (i + 1 < asked.length && performance.now() - since < 16) continue;
    self.postMessage(told.length > 1 ? told : told[0], transfer);
    told = []; transfer = []; since = performance.now();
  }
};
