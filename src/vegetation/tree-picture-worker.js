import { bakeCanopy } from './canopy-tile.js';
import { bakePictures } from './tree-picture.js';

self.onmessage = ({ data: { job, order } }) => {
  if (job === 'pictures') {
    const levels = bakePictures(order);
    self.postMessage(levels, levels.flat().map((level) => level.buffer));
  } else {
    const texels = bakeCanopy(order);
    self.postMessage(texels, [texels.buffer]);
  }
};
