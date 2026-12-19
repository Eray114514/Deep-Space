import { Vector3 } from '../../vendor/three.core.js';
import { CELL_FLOATS, TREE_LANES, groveBit, plantSeed, randomLane } from './cell-sampling.js';
import { GROVE_GROWTH, GROVE_SPREAD, RAIN_KIND, RAIN_TREES, entryFor, familyRoll, treeKind, treeStage } from './tree-lanes.js';
import { excludedRoot } from './plant-footprints.js';

// Project the published planting lanes into a fixed tangent grid. Work in
// metres about the field origin. The fourth term of each axis is in texels.
export function aggregateCanopy({ cells, entries, density, u, v, size, pitch, boxes, count }) {
  const d = cells;
  const words = new Uint32Array(d.buffer, d.byteOffset, d.length);
  const trees = { entries };
  const root = new Vector3();
  const sums = new Float32Array(size * size * 4);
  const pixels = new Uint8Array(sums.length);
  let planted = 0;
  function add(i, weight, h, tone, rain) {
    sums[i] += weight;
    sums[i+1] += weight * h;
    sums[i+2] += weight * tone;
    sums[i+3] += weight * rain;
  }
  for (let b = 0; b < d.length; b += CELL_FLOATS) {
    const id = words[b+3];
    for (let lane = 0; lane < TREE_LANES ** 2; lane++) {
      const seed = plantSeed(id,lane,1), grove = groveBit(words,b,lane);
      if (randomLane(seed,0) >= Math.fround(d[b+(grove ? 15 : 20)] * density)) continue;
      const s = Math.fround((lane % TREE_LANES + randomLane(seed,1)) / TREE_LANES);
      const t = Math.fround((Math.floor(lane / TREE_LANES) + randomLane(seed,2)) / TREE_LANES);
      for (let k = b; k < b+3; k++) {
        root.setComponent(k-b,d[k] + d[k+4]*s + d[k+8]*t + d[k+12]*s*t);
      }
      const crowd = grove ? d[b+19] : 0;
      const kind = treeKind(d,b,id,lane,TREE_LANES,grove,randomLane(seed,4));
      const rain = kind >= RAIN_KIND, variation = randomLane(seed,3);
      const [lo,hi] = RAIN_TREES.scale;
      const scale = (rain ? lo+(hi-lo)*variation : 0.74+0.46*variation) * (1+GROVE_GROWTH*crowd);
      if (count && excludedRoot(boxes,count,root,scale)) continue;
      const stage = treeStage(rain ? randomLane(seed,8) : familyRoll(id,lane,TREE_LANES,randomLane(seed,8),true),crowd);
      const e = entries[entryFor(trees,kind,stage,randomLane(seed,11))];
      const height = e.height * scale * (0.92+0.2*randomLane(seed,5));
      // The billboard bounds include the tips of the longest branches.
      // Count the occupied ellipse inside them, not the whole square.
      const radius = e.width * scale * (1+GROVE_SPREAD*crowd) * 0.38;
      const area = Math.PI * radius * radius / (pitch*pitch);
      const x = root.x*u[0] + root.y*u[1] + root.z*u[2] + u[3] - 0.5;
      const y = root.x*v[0] + root.y*v[1] + root.z*v[2] + v[3] - 0.5;
      const ix = Math.floor(x), iy = Math.floor(y);
      if (ix < 0 || iy < 0 || ix+1 >= size || iy+1 >= size) continue;
      const i = 4*(iy*size+ix), a = x-ix, c = y-iy;
      add(i,area*(1-a)*(1-c),height,e.tone,rain);
      add(i+4,area*a*(1-c),height,e.tone,rain);
      add(i+4*size,area*(1-a)*c,height,e.tone,rain);
      add(i+4*size+4,area*a*c,height,e.tone,rain);
      planted++;
    }
  }
  // Premultiply the moments so bilinear filtering doesn't create short,
  // black trees along clearings. Overlapping crowns share the same ground.
  for (let i = 0; i < sums.length; i += 4) {
    if (!sums[i]) continue;
    const cover = 255 * (1 - Math.exp(-sums[i]));
    const weight = cover / sums[i];
    pixels[i] = Math.round(cover);
    pixels[i+1] = Math.round(Math.min(cover,weight*sums[i+1]/64));
    pixels[i+2] = Math.round(weight*sums[i+2]);
    pixels[i+3] = Math.round(weight*sums[i+3]);
  }
  return { pixels, planted };
}
