import { createPlantProducer } from './plant-placement.js';

let produce;
self.onmessage = ({ data }) => {
  if (data.terrain) {
    produce = createPlantProducer(data);
    self.postMessage({ ready: true });
    return;
  }
  const cells = produce(data);
  const transfer = [];
  for (const { plants } of cells) {
    for (const value of Object.values(plants)) {
      if (ArrayBuffer.isView(value)) transfer.push(value.buffer);
    }
  }
  self.postMessage(cells, transfer);
};
