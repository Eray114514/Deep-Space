import { growOrder, packTree } from './tree-species.js';
import { bakeImpostors, IMPOSTORS } from './tree-atlas.js';

self.onmessage = ({ data: order }) => {
  const { tree, buffers } = packTree(growOrder(order));
  if (tree.impostor && tree.impostor.index < IMPOSTORS && order.firstMip != null) {
    const baked = bakeImpostors(tree, order.atlasSeed, order.firstMip);
    tree.impostor.baked = baked;
    for (const pixels of baked.levels) buffers.push(pixels.buffer);
  }
  self.postMessage(tree, buffers);
};
