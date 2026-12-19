import { synthesizeSound } from './sfx.js';

// Only PCM crosses the worker boundary. The AudioContext and live voices
// stay on the main thread. The owner requests the next sound after caching.
self.onmessage = ({ data: [name, variant] }) => {
  const pcm = synthesizeSound(name, variant);
  self.postMessage(pcm, pcm ? [...new Set(pcm.ch.map(c => c.buffer))] : []);
};
