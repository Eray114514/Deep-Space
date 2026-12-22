import { createRockProducer, createWallProducer, rockPlanet } from './rock-stream.js';

let stones, walls;
self.onmessage = ({ data }) => {
  if (data.terrain) {
    const planet = rockPlanet(data);
    stones = createRockProducer(data, planet);
    walls = createWallProducer(data, planet);
  } else self.postMessage({ stones: stones(data.stones), walls: walls(data.walls) });
};
