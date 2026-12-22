import { growOrder, packTree } from './tree-species.js';

self.onmessage = ({ data: order }) => {
  const { tree, buffers } = packTree(growOrder(order));
  self.postMessage(tree, buffers);
};
