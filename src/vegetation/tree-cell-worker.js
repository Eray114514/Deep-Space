import { createTreeProducer } from './tree-producer.js';

let sample;
self.onmessage = ({ data }) => {
  if (data.snapshot) sample = createTreeProducer(data);
  else self.postMessage(sample(data));
};
