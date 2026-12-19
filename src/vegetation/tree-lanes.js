// Shared by the CPU queries and the canopy worker. No renderer imports.
import { mixBits } from './cell-grid.js';
import { RAIN_STEPS } from './cell-sampling.js';

// RAIN_KIND up: the emergent that stands a storey over everything else, the
// broadleaf that makes the canopy, and the palm of the gaps, the edges and the
// shade. `share` is of the rainforest's trees inside a wood and outside one;
// `sort` are the same as thresholds on a tree's roll, which the tree field
// (vegetation-placement-wgsl.js) and surface-cells.js both sort by.
export const RAIN_KIND = 4;
export const RAIN_SHARE = { kapok: [0.055, 0], fig: [0.785, 0.4], palm: [0.16, 0.6] };
export const RAIN_TREES = {
  names: Object.keys(RAIN_SHARE),
  sort: [0, 1].map((where) => {
    const [first, second] = Object.values(RAIN_SHARE).map((share) => share[where]);
    return [first, first + second];
  }),
  // A rainforest tree varies less in size than a temperate one: the canopy is
  // one storey and the emergents another, not every height between.
  scale: [0.86, 1.14],
  // How far up each the canopy round it stands, as a share of its own height:
  // an emergent's crown is clear of it in the sun, a palm is wholly under it.
  storey: { kapok: 0.6, palm: 2.2 },
};

// The share of trees at each stage of life: in open country, and in a closed
// wood. vegetation-placement-wgsl.js and surface-cells.js draw from the same.
export const STAGE_SHARE = { open: [0.66, 0.2, 0.14], wood: [0.74, 0.16, 0.10] };

// A tree that grew up among others is drawn up toward the light: a little
// larger all round, never stretched sideways.
export const GROVE_GROWTH=0.24;
// Its crown reaches for the gaps beside it and closes them: the tree field's
// shader spreads the crown, not the trunk, by this much in a closed wood, so
// that crowns a tree's width apart meet overhead.
export const GROVE_SPREAD=0.28;
// In small families the oldest stem retains its own roll. The neighbours
// share one recruitment season. Mirror both rolls in the placement shader.
export function familyRoll(id, lane, stride, own, age) {
  const x = lane%stride, y = Math.floor(lane/stride);
  const group = (x>>1) + (y>>1)*4;
  const k = mixBits((id ^ Math.imul(group+1, 0x7f4a7c15))>>>0);
  if ((k&7) > 2 || (x%2===0 && y%2===0 && age)) return own;
  if (!age) return (k>>>8)/16777216;
  return (k&8) ? .65+.35*own : .62*own;
}
function rainClump(seed,lane,stride) {
  const clump=(lane%stride>>1)+(Math.floor(lane/stride)>>1)*4;
  return (mixBits((seed^Math.imul(clump+1,0x27d4eb2f)^0x51ed270b)>>>0)>>>8)/16777216;
}

// How old a tree is, 0 tall, 1 half grown, 2 young, from its own roll: a
// closed wood has more young trees coming up under it than open country.
// The same arithmetic runs in vegetation-placement-wgsl.js.
export function treeStage(roll,crowd) {
  const tall=STAGE_SHARE.open[0]+(STAGE_SHARE.wood[0]-STAGE_SHARE.open[0])*crowd;
  const mid=tall+STAGE_SHARE.open[1]+(STAGE_SHARE.wood[1]-STAGE_SHARE.open[1])*crowd;
  return Number(roll>=tall)+Number(roll>=mid);
}

export function treeKind(d, base, cellSeed, lane, stride, grove, roll) {
  const steps = Math.floor(d[base+21] / 2);
  if (steps > 0 && rainClump(cellSeed,lane,stride) * RAIN_STEPS < steps) {
    const [first, second] = RAIN_TREES.sort[grove ? 0 : 1];
    return RAIN_KIND + Number(roll >= Math.fround(first)) + Number(roll >= Math.fround(second));
  }
  roll = familyRoll(cellSeed,lane,stride,roll,false);
  return Number(roll >= d[base+21] - 2*steps) + Number(roll >= d[base+22]) + Number(roll >= d[base+23]);
}

// Which entry stands for a tree of species `kind` at `stage` (0 tall, 1 mid,
// 2 young), `roll` in 0..1 choosing among its individuals: its index in
// trees.entries, which treeEntries must have filled.
export function entryFor(trees, kind, stage, roll) {
  const entries = trees?.entries || [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.kind !== kind || !(e.stages >> stage & 1)) continue;
    return i + Math.min(e.variants - 1, Math.floor(roll * e.variants));
  }
  return 0;
}
