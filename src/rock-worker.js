import { createRockProducer, createWallProducer, rockPlanet, scanOf } from './rock-stream.js';
import { RockHorizon } from './rock-horizon.js';

const SLICE = 12;    // milliseconds of far stones between two looks at what else is asked for
const AHEAD = 3;     // batches the scene may still have to take in

let planet, stones, walls, horizon = null, running = false, open = 0;
const turn = new MessageChannel();
const run = () => { if (horizon?.waiting && !running && open < AHEAD) { running = true; turn.port2.postMessage(0); } };
turn.port1.onmessage = () => {
  running = false;
  const far = horizon?.work(SLICE);
  if (!far) return;
  open++;
  self.postMessage({ far }, [far.keys, far.counts, far.kinds, far.lanes, far.tints, far.dropped].map((list) => list.buffer));
  run();
};

self.onmessage = ({ data }) => {
  if (data.terrain) {
    planet = rockPlanet(data);
    stones = createRockProducer(data, planet);
    walls = createWallProducer(data, planet);
    horizon = data.far ? new RockHorizon(planet, { ...data.far, roles: data.roles }, scanOf(planet)) : null;
  } else if (data.look) { horizon?.look(data.look); run();
  } else if (data.took) { open--; run();
  } else if (data.scans !== undefined) { planet.scans = data.scans; horizon?.repaint(); run();
  } else self.postMessage({ stones: stones(data.stones), walls: walls(data.walls) });
};
