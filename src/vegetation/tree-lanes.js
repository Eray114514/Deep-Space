// Shared by the CPU queries and the canopy worker. No renderer imports.
import { mixBits } from './cell-grid.js';
import { RAIN_STEPS, groveBit, plantSeed, randomLane } from './cell-sampling.js';
import { KINDS, RAIN_KIND, SNAGS, SNAG_KIND, STOREYS, STOREY_CUTS, STOREY_FIRST } from './tree-country.js';
export { RAIN_KIND };

// Where on a tree's roll the first storey of a rainforest ends and the second,
// inside a wood and outside one.
const STOREY_ENDS = [0, 1].map((where) => [STOREYS[0].share[where], STOREYS[0].share[where] + STOREYS[1].share[where]].map(Math.fround));

// The share of trees at each stage of life: in open country, and in a closed
// wood. vegetation-placement-wgsl.js and surface-cells.js draw from the same.
export const STAGE_SHARE = { open: [0.66, 0.2, 0.14], wood: [0.60, 0.24, 0.16] };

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
// How closed the wood is about one tree: the cover of its cell, less for every place beside
// its own that lies outside the grove. A tree at the rim of a clearing has had the light on
// that side all its life, whatever stands behind it. Only its own cell is asked, so a rim
// that runs just past the edge of one is missed there. By how many of the 3, 5 or 8 places
// beside it are empty (a table: a graphics card does not divide as exactly as a processor):
const RIM = 1.7, rimOf = (all) => Array.from({ length: 9 }, (_, bare) => Math.fround(Math.max(0, 1 - RIM * Math.min(1, bare / all))));
const RIMS = [rimOf(3), rimOf(5), rimOf(8)];
export function crowdAt(words, base, lane, stride, cover) {
  if (!groveBit(words, base, lane)) return 0;
  const x = lane % stride, y = Math.floor(lane / stride); let bare = 0, all = 0;
  for (let j = Math.max(0, y - 1); j <= Math.min(stride - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(stride - 1, x + 1); i++) {
    if (i === x && j === y) continue;
    all++; if (!groveBit(words, base, j * stride + i)) bare++;
  }
  return Math.fround(cover * RIMS[all === 3 ? 0 : all === 5 ? 1 : 2][bare]);
}

// Which of its kind's individuals a tree is goes by this, 0 to 1. The last one of a
// kind has stood in the open all its life (ROSTER in tree-species.js): it is most of what
// stands there and at the rim of a wood, and none of what stands deep in one. No kind has
// more than four, so from three quarters up it is that one, however many there are.
// (the rest is as many of one as of another in a rainforest, whose kinds have the most;
// of the kinds of the woods with two, only the first)
// The two that fill the rims of a rainforest have five, the last two of them of the open.
const OPEN = [0.62, 0.2], OPEN_MOST = 0.92, CLOSED = [0.4999, 0.6666, 0.5999], LAST = [0.75, 0.75, 0.6], LAST_SHARE = [0.2499, 0.2499, 0.3999];
export const EMERGENT_KINDS = [STOREY_FIRST[0], STOREY_FIRST[2] - 1];
export const RIM_KINDS = ['fig', 'lobed'].map((name) => KINDS.indexOf(name));
export function individualRoll(kind, roll, crowd) {
  const jungle = kind >= EMERGENT_KINDS[0] && kind <= EMERGENT_KINDS[1];
  if (kind >= SNAG_KIND && !jungle) return roll;
  const sort = RIM_KINDS.includes(kind) ? 2 : +jungle;
  const t = Math.min(1, Math.max(0, Math.fround(Math.fround(OPEN[0] - crowd) / Math.fround(OPEN[0] - OPEN[1])))), open = Math.fround(OPEN_MOST * t);
  if (roll < open) return Math.fround(LAST[sort] + Math.fround(LAST_SHARE[sort] * Math.fround(roll / open)));
  const rest = Math.fround(Math.fround(roll - open) / Math.fround(1 - open));
  return Math.fround(CLOSED[sort] * rest);
}
const g = (x) => { const v = String(+x.toFixed(9)); return /[.e]/.test(v) ? v : v + '.0'; };
export const INDIVIDUAL_WGSL = /* wgsl */`
fn individualRoll(kind: u32, crowd: f32, seed: u32) -> f32 {
  let roll = randomLane(seed, 11u); let jungle = kind >= ${EMERGENT_KINDS[0]}u && kind <= ${EMERGENT_KINDS[1]}u;
  if (kind >= ${SNAG_KIND}u && !jungle) { return roll; }
  let rim = ${RIM_KINDS.map((k) => `kind == ${k}u`).join(' || ')};
  let open = ${g(OPEN_MOST)} * saturate((${g(OPEN[0])} - crowd) / ${g(OPEN[0] - OPEN[1])});
  if (roll < open) { return select(${g(LAST[0])}, ${g(LAST[2])}, rim) + select(${g(LAST_SHARE[0])}, ${g(LAST_SHARE[2])}, rim) * (roll / open); }
  return select(select(${g(CLOSED[0])}, ${g(CLOSED[1])}, jungle), ${g(CLOSED[2])}, rim) * ((roll - open) / (1.0 - open));
}`;
const RIMS_WGSL = /* wgsl */`
const RIMS = array<f32, 27>(${RIMS.flat().map(g).join(', ')});
fn groveAt(low: u32, high: u32, lane: u32) -> bool { return ((select(low >> (lane & 31u), high >> (lane & 31u), lane >= 32u)) & 1u) == 1u; }
fn crowdAt(low: u32, high: u32, lane: u32, stride: u32, cover: f32) -> f32 {
  if (!groveAt(low, high, lane)) { return 0.0; }
  let x = i32(lane % stride); let y = i32(lane / stride); let last = i32(stride) - 1; var bare = 0u; var all = 0u;
  for (var j = max(0, y - 1); j <= min(last, y + 1); j++) { for (var i = max(0, x - 1); i <= min(last, x + 1); i++) {
    if (i == x && j == y) { continue; }
    all++; if (!groveAt(low, high, u32(j) * stride + u32(i))) { bare++; }
  } }
  return cover * RIMS[select(select(18u, 9u, all == 5u), 0u, all == 3u) + bare];
}`;
// ...and how old
export const treeAge = (kind, cellSeed, lane, stride, seed) => (kind >= RAIN_KIND ? randomLane(seed,8) : familyRoll(cellSeed,lane,stride,randomLane(seed,8),true));

const vec2 = (values) => `vec2f(${values.map((v) => v.toFixed(4)).join(',')})`;
// The same for the graphics card. (wants mixBits and randomLane; `cell` the three
// numbers, `own` the seed of the cell)
export const TREE_LANES_WGSL = /* wgsl */`${INDIVIDUAL_WGSL}${RIMS_WGSL}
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
    sorts[lane]=kind | treeStage(treeAge(kind,cellSeed,lane,stride,seed),crowdAt(words,base,lane,stride,d[base+19]%2))<<6;   // (what more there is of it: packStand in stand-age.js)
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

// The roof over a tree's foot rides in the free lane of its third axis, 0 to 1. A tree
// drawn as a picture has the lie of the land with it, a meshed one that of its last lane:
// how far the ground climbs along its own x and z, nine bits each, over a roof of 63 steps.
export function footOf(lane) {
  if (lane < 2) return { roof: lane, climb: [0, 0] };
  const steps = Math.floor(lane) - 2;
  return { roof: (lane % 1) * 64 / 63, climb: [Math.floor(steps / 512), steps % 512].map((n) => (n / 510 - 0.5) * 5) };
}
export const FOOT_LANE_WGSL = /* wgsl */`
const FOOT_CLIMB = 2.5;
fn footLane(roof: f32, climb: vec2f) -> f32 {
  let steps = round(clamp(climb / (2.0 * FOOT_CLIMB) + 0.5, vec2f(0.0), vec2f(1.0)) * 510.0);
  return 2.0 + steps.x * 512.0 + steps.y + round(clamp(roof, 0.0, 1.0) * 63.0) / 64.0;
}
fn footRoof(lane: f32) -> f32 { return select(fract(lane) * (64.0 / 63.0), lane, lane < 2.0); }
fn footClimb(lane: f32) -> vec2f {
  if (lane < 2.0) { return vec2f(0.0); }
  let steps = floor(lane) - 2.0; let x = floor(steps / 512.0);
  return (vec2f(x, steps - 512.0 * x) / 510.0 - 0.5) * (2.0 * FOOT_CLIMB);
}
`;
