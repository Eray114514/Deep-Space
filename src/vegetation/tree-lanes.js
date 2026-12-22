// Shared by the CPU queries and the canopy worker. No renderer imports.
import { mixBits } from './cell-grid.js';
import { RAIN_STEPS, groveBit, plantSeed, randomLane } from './cell-sampling.js';
import { RAIN_KIND, SNAGS, SNAG_KIND, STOREYS, STOREY_CUTS, STOREY_FIRST } from './tree-country.js';
export { RAIN_KIND };

// Where on a tree's roll the first storey of a rainforest ends and the second,
// inside a wood and outside one.
const STOREY_ENDS = [0, 1].map((where) => [STOREYS[0].share[where], STOREYS[0].share[where] + STOREYS[1].share[where]].map(Math.fround));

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

// Which kind a tree is (its number in tree-country.js), by what its cell says of
// its trees (treeCountry, at d[base+21]).
export function treeKind(d, base, cellSeed, lane, stride, grove, seed) {
  const more = d[base+23], steps = more & 63;
  if (more & 64 && randomLane(seed,14) < Math.fround(SNAGS)) return SNAG_KIND;
  const roll = randomLane(seed,4);
  if (steps > 0 && rainClump(cellSeed,lane,stride) * RAIN_STEPS < steps) {
    const [first, second] = STOREY_ENDS[grove ? 0 : 1], storey = Number(roll >= first) + Number(roll >= second);
    const from = [0, first, second][storey], own = Math.fround(Math.fround(roll - from) / Math.fround([first, second, 1][storey] - from));
    let kind = STOREY_FIRST[storey];
    for (const [bit, parts] of STOREY_CUTS[storey]) kind += Number(Math.fround(own * parts) >= (more >>> bit & parts));
    return kind;
  }
  const sort = Math.fround(255 * familyRoll(cellSeed,lane,stride,roll,false)), ends = d[base+21];
  const nth = Number(sort >= (ends & 255)) + Number(sort >= (ends >>> 8 & 255)) + Number(sort >= (ends >>> 16));
  return d[base+22] >>> 6*nth & 63;
}
// Which of its kind's individuals a tree is goes by this, 0 to 1. The last one of a
// kind of the woods has stood in the open all its life (ROSTER in tree-species.js): it is
// most of what stands there, and none of what stands in a closed wood.
export function individualRoll(kind, roll, crowd) {
  if (kind >= SNAG_KIND) return roll;
  const rest = Math.fround(1 - roll);
  return crowd > 0 ? Math.fround(roll * Math.fround(1 - Math.fround(0.5 * crowd))) : Math.fround(1 - Math.fround(rest * rest));
}
export const INDIVIDUAL_WGSL = /* wgsl */`
fn individualRoll(kind: u32, crowd: f32, seed: u32) -> f32 {
  let roll = randomLane(seed, 11u); if (kind >= ${SNAG_KIND}u) { return roll; }
  return select(1.0 - (1.0 - roll) * (1.0 - roll), roll * (1.0 - 0.5 * crowd), crowd > 0.0);
}`;
// ...and how old
export const treeAge = (kind, cellSeed, lane, stride, seed) => (kind >= RAIN_KIND ? randomLane(seed,8) : familyRoll(cellSeed,lane,stride,randomLane(seed,8),true));

const vec2 = (values) => `vec2f(${values.map((v) => v.toFixed(4)).join(',')})`;
// The same for the graphics card. (wants mixBits and randomLane; `cell` the three
// numbers, `own` the seed of the cell)
export const TREE_LANES_WGSL = /* wgsl */`${INDIVIDUAL_WGSL}
fn familyOf(lane: u32, stride: u32) -> u32 { return ((lane % stride) >> 1u) + ((lane / stride) >> 1u) * 4u; }
fn treeKind(cell: vec3u, own: u32, lane: u32, stride: u32, grove: bool, seed: u32) -> u32 {
  if ((cell.z & 64u) != 0u && randomLane(seed, 14u) < ${SNAGS.toFixed(4)}) { return ${SNAG_KIND}u; }
  let family = familyOf(lane, stride); let roll = randomLane(seed, 4u); let steps = cell.z & 63u;
  if (steps > 0u && f32(mixBits(own ^ ((family + 1u) * 0x27d4eb2fu) ^ 0x51ed270bu) >> 8u) / 16777216.0 * ${RAIN_STEPS}.0 < f32(steps)) {
    let ends = select(${vec2(STOREY_ENDS[1])}, ${vec2(STOREY_ENDS[0])}, grove);
${STOREYS.map((_, s) => { const from = ['0.0', 'ends.x', 'ends.y'][s], to = ['ends.x', 'ends.y', '1.0'][s];
    return `    ${s < 2 ? `if (roll < ${to}) ` : ''}{ let part = (roll - ${from}) / (${to} - ${from}); return ${STOREY_FIRST[s]}u${STOREY_CUTS[s].map(([bit, parts]) => ` + u32(part * ${parts}.0 >= f32((cell.z >> ${bit}u) & ${parts}u))`).join('')}; }`; }).join('\n')}
  }
  let kin = mixBits(own ^ ((family + 1u) * 0x7f4a7c15u)); let sort = 255.0 * select(roll, f32(kin >> 8u) / 16777216.0, (kin & 7u) <= 2u);
  let nth = u32(sort >= f32(cell.x & 255u)) + u32(sort >= f32((cell.x >> 8u) & 255u)) + u32(sort >= f32(cell.x >> 16u));
  return (cell.y >> (6u * nth)) & 63u;
}
fn treeStage(kind: u32, own: u32, lane: u32, stride: u32, crowd: f32, seed: u32) -> u32 {
  var age = randomLane(seed, 8u); let kin = mixBits(own ^ ((familyOf(lane, stride) + 1u) * 0x7f4a7c15u));
  if (kind < ${RAIN_KIND}u && (kin & 7u) <= 2u && (((lane % stride) | (lane / stride)) & 1u) != 0u) { age = select(0.62 * age, 0.65 + 0.35 * age, (kin & 8u) != 0u); }
  let tall = mix(${STAGE_SHARE.open[0]}, ${STAGE_SHARE.wood[0]}, crowd); let half = tall + mix(${STAGE_SHARE.open[1]}, ${STAGE_SHARE.wood[1]}, crowd);
  return u32(age >= tall) + u32(age >= half);
}
fn treePicked(pick: u32, stage: u32, crowd: f32, seed: u32) -> bool {
  if ((((pick >> 6u) >> stage) & 1u) == 0u) { return false; }
  let individuals = (pick >> 13u) & 15u;
  return individuals == 0u || min(u32(individualRoll(pick & 63u, crowd, seed) * f32(individuals)), individuals - 1u) == ((pick >> 9u) & 15u);
}`;

// Kind and age of the tree in each place of a cell, two bits of age above the kind.
export function treeSorts(d, base, cellSeed, stride) {
  const words=new Uint32Array(d.buffer,d.byteOffset,d.length), sorts=new Uint8Array(stride*stride);
  for (let lane=0;lane<sorts.length;lane++) {
    const seed=plantSeed(cellSeed,lane,1), grove=groveBit(words,base,lane);
    const kind=treeKind(d,base,cellSeed,lane,stride,grove,seed);
    sorts[lane]=kind | treeStage(treeAge(kind,cellSeed,lane,stride,seed),grove ? d[base+19] : 0)<<6;
  }
  return sorts;
}

// What a mesh of the tree field draws, in one number: which kind (the low six
// bits), of which ages (a bit for each of STAGES), and which of how many
// individuals. treePicked, above, asks it on the graphics card.
export const treePick = (kind, stages, variant = 0, variants = 0) => kind | stages<<6 | variant<<9 | variants<<13;
export const pickedKind = (pick) => pick & 63;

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
