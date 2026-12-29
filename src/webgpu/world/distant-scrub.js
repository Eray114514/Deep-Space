// The scrub of open country out to where a shrub is a pixel tall, some 480 metres
// of it to a page.
import { DistantPlants } from './distant-plants.js';
import { HOLD, KINDS, PARTS, SCRUB, SHOW_PASS, SOW_PASSES, TILE } from './distant-scrub-wgsl.js';
import { SCRUB_CELL, SCRUB_DENSITY } from '../../vegetation/scrub-country.js';

const RECIPE = {
  name: 'distant scrub', flow: true, passes: SOW_PASSES, show: SHOW_PASS, kinds: KINDS, parts: PARTS,
  cell: SCRUB_CELL, tile: TILE, hold: HOLD, ...SCRUB, near: 2, share: 0.3, lead: 350, whole: 72, thin: 160, crowns: 8, rush: [40, 12],
  tell(planet, page, F, o) {
    const t0 = planet.palU ? planet.palU.t0 : planet.hasLiquid ? planet.seaLevel : -planet.contAmp * 0.85;
    F[o] = planet.seaLevel; F[o + 1] = t0; F[o + 2] = planet.hAmp * 1.15 - t0; F[o + 3] = planet.landTCurve;
  },
};

export class DistantScrub extends DistantPlants {
  constructor(planet, { density = SCRUB_DENSITY, scale = 1 } = {}) { super(planet, RECIPE, { density: density / SCRUB_DENSITY, scale }); }
}
