import { buildLandform } from './build.js';

self.onmessage = ({ data: { id, spec } }) => {
  const map = buildLandform(spec);
  const transfer = [map.bed, map.steep, map.width, map.flow, map.moist]
    .map(a => a.buffer).filter(buffer => buffer instanceof ArrayBuffer);
  self.postMessage({ id, map }, transfer);
};
