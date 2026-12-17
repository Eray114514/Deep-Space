import { aggregateCanopy } from './canopy-sampling.js';

self.onmessage = ({ data }) => {
  const result = aggregateCanopy(data);
  self.postMessage(result,[result.pixels.buffer]);
};
