// The woods out to where the last tree is two pixels tall, some 960 metres of them
// to a page: distant-trees-wgsl.js says why they are the processor's own trees.
import { DistantPlants } from './distant-plants.js';
import { DISTANT, HOLD, KINDS, PARTS, SHOW_PASS, SOW_PASSES, TILE } from './distant-trees-wgsl.js';
import { RAIN_KIND } from '../../vegetation/tree-lanes.js';

const CELL = 96, TAU = 2 * Math.PI;
const TREES = {
  name: 'distant trees', passes: SOW_PASSES, show: SHOW_PASS, kinds: KINDS, parts: PARTS,
  cell: CELL, tile: TILE, hold: HOLD, ...DISTANT, near: 2, share: 0.24, lead: 700, whole: 384, thin: 1008, crowns: 45, rush: [160, 40],
  tell(planet, page, F, o) {
    const { pal } = planet, { trees } = planet.flora, s = planet.intSeed & 511;
    const t0 = planet.palU ? planet.palU.t0 : planet.hasLiquid ? planet.seaLevel : -planet.contAmp * 0.85;
    F[o] = t0; F[o + 1] = planet.hAmp * 1.15 - t0; F[o + 2] = planet.landTCurve; F[o + 3] = planet.seaLevel;
    F[o + 4] = pal.slopeLo * 0.85; F[o + 5] = pal.slopeHi * 0.95; F[o + 6] = trees.rain ? 1 : 0; F[o + 7] = CELL;
    [[0.075, 0.11, -0.063, 0], [0, -0.094, 0.12, 0], [0.093, 0.051, -0.037, s], [0.029, -0.067, 0.11, -s], [0.21, 0.33, 0.24, 0]].forEach(([x, y, z, w], k) => {
      const q = o + 8 + 4 * k, turn = (x * page.ux + y * page.uy + z * page.uz) * planet.R + w; F[q] = x; F[q + 1] = y; F[q + 2] = z; F[q + 3] = turn - TAU * Math.floor(turn / TAU);
    });
    for (let k = 0; k < RAIN_KIND; k++) { const kind = trees.kinds[k], q = o + 28 + 4 * k; F[q] = kind?.share[0] ?? 0; F[q + 1] = kind?.share[1] ?? 0; F[q + 2] = kind?.share[2] ?? 0; F[q + 3] = kind ? 1 : 0; }
  },
};

export class DistantTrees extends DistantPlants {
  constructor(planet, options) { super(planet, TREES, options); }
}
