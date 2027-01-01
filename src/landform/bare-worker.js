import { bakePage } from './bare-page.js';
import { Bare } from './bare.js';
import { news } from './giants.js';

const worlds = new Map();
self.onmessage = ({ data: { id, spec, page, above } }) => {
  let world = worlds.get(spec.seed);
  if (!world) {
    if (worlds.size > 7) worlds.delete(worlds.keys().next().value);
    worlds.set(spec.seed, world = new Bare(spec, 2));
  }
  const made = bakePage(world, page, above);
  self.postMessage({ id, ...made, mounts: news() }, [made.slope.buffer, made.tone.buffer, made.far.buffer]);
};
