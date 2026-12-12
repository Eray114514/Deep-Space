import { createRockProducer } from './rock-stream.js';

let produce;
self.onmessage = ({ data }) => {
  if (data.terrain) produce = createRockProducer(data);
  else self.postMessage(produce(data));
};
