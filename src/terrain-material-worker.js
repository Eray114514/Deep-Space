import { TerrainHeightField } from './terrain-height-field.js';
import { MaterialBaker } from './terrain-material-pages.js';

let baker;
self.onmessage = ({ data }) => {
  if (data.snapshot) baker = new MaterialBaker(TerrainHeightField.fromSnapshot(data.snapshot));
  const result = baker.bake(data.page);
  self.postMessage(result, [result.buffer]);
};
