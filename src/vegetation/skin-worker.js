import { workSkin } from './skin.js';

self.onmessage = ({ data: { asked, job } }) => {
  const done = workSkin(job);
  self.postMessage({ asked, done }, Object.values(done).filter(ArrayBuffer.isView).map(({ buffer }) => buffer));
};
