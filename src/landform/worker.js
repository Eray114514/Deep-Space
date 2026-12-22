import { buildLandform } from './build.js';

self.onmessage = ({ data: { id, spec } }) => {
  const map = buildLandform(spec);
  self.postMessage({ id, map }, [map.bed, map.steep, map.width, map.flow, map.moist].map((a) => a.buffer));
};
