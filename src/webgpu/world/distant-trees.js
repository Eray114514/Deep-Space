// The woods out to where the last tree is two pixels tall, some 960 metres of them
// to a page: distant-trees-wgsl.js says why they are the processor's own trees.
import { DistantPlants } from './distant-plants.js';
import { DISTANT, HOLD, KINDS, PARTS, SHOW_PASS, SOW_PASSES, TILE } from './distant-trees-wgsl.js';
import { growsOf } from '../../vegetation/tree-country.js';

const CELL = 96, TAU = 2 * Math.PI;
const TREES = {
  name: 'distant trees', passes: SOW_PASSES, show: SHOW_PASS, kinds: KINDS, parts: PARTS,
  cell: CELL, tile: TILE, hold: HOLD, ...DISTANT, near: 2, share: 0.24, lead: 700, whole: 384, thin: 1008, crowns: 45, rush: [160, 40],
  tell(planet, page, F, o) {
    const { trees } = planet.flora;
    const t0 = planet.palU ? planet.palU.t0 : planet.hasLiquid ? planet.seaLevel : -planet.contAmp * 0.85;
    F[o] = t0; F[o + 1] = planet.hAmp * 1.15 - t0; F[o + 2] = planet.landTCurve; F[o + 3] = planet.seaLevel;
    new Uint32Array(F.buffer, F.byteOffset, F.length)[o + 4] = growsOf(trees.kinds); F[o + 5] = CELL;
    [[0.075, 0.11, -0.063], [0, -0.094, 0.12], [0.21, 0.33, 0.24]].forEach(([x, y, z], k) => {
      const q = o + 8 + 4 * k, turn = (x * page.ux + y * page.uy + z * page.uz) * planet.R; F[q] = x; F[q + 1] = y; F[q + 2] = z; F[q + 3] = turn - TAU * Math.floor(turn / TAU);
    });
  },
};

// Keep the full circle around the camera, including the margin for approaching
// pages. At the shortest tree reach the last crowns are already subpixel at
// ten kilometres. The normal distance fade hands them back to terrain colour.
const SHORT_REACH = { ...TREES, end: 10500, whole: 192, thin: 640 };
export class DistantTrees extends DistantPlants {
  constructor(planet, options) {
    super(planet, options?.scale <= 0.5 ? SHORT_REACH : TREES, options);
  }
}
