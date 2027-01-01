// How old a stand of trees is. Where a fire or a storm has been the wood is young, low
// and close; where nothing has happened for long it stands high and its crowns are wide.
// From the air that is what makes a forest of a carpet.
//
// One rule in two tongues, asked in the middle of each cell of trees: the processor
// keeps the answer in the cell (cell-sampling.js), the graphics card works it out for
// those far off (distant-trees-wgsl.js), and treeForm makes of it how large a tree is.

// Over so many metres, by so much; then the most and the least of a tree's breadth and
// height that it is.
const STANDING = [[330, 1.15], [1300, 0.95]];
export const WIDER = [0.26, 0.17], TALLER = [0.30, 0.30], STATURE_STEPS = 127;
const f = (x) => x.toFixed(3);
// By the last trees of a mountain it is not age that tells: from STATURE_STEPS up the steps say
// how stunted a stand is (tree-line.js). What is left there of the breadth of a tree and of its height:
export const STUNTED = [0.46, 0.17];
const STUNT = 127, LEAST = 0.02;
/** What the stand about `at` (a unit vector, the middle of its cell) is like, -1 young to 1 old, in the steps that a cell keeps it by. `stunted`: 0 to 1 */
export function stature(p, at, stunted = 0) {
  if (stunted > LEAST) return STATURE_STEPS + 1 + Math.floor(STUNT * stunted + 0.5);
  let sum = 0; STANDING.forEach(([metres, power], k) => { const u = p.R / metres; sum += power * p.nC.noise(at.x * u + 71.3 - 40 * k, at.y * u - 23.9, at.z * u + 9.7 + 55 * k); });
  return Math.floor((0.5 + 0.5 * Math.min(1, Math.max(-1, sum))) * STATURE_STEPS + 0.5);
}
// A cell of trees keeps it with the share of it that crowns cover
export const packStand = (cover, steps) => cover + 2 * steps;
export const coverIn = (kept) => kept - 2 * Math.floor(kept / 2);
export const statureIn = (kept) => 2 * Math.floor(kept / 2) / STATURE_STEPS - 1;
/** Of what statureIn says: how stunted, 0 to 1, or 0 */
export const stuntedIn = (stand) => Math.max(0, 0.5 * (stand - 1) * STATURE_STEPS - 1) / STUNT;
// (wants `noise` and `world` of the ground's passes)
export const STATURE_WGSL = /* wgsl */`
fn stature(at: vec3f, stunted: f32) -> u32 {
  if (stunted > ${LEAST}) { return ${STATURE_STEPS + 1}u + u32(floor(${STUNT}.0 * stunted + 0.5)); }
  let sum = ${STANDING.map(([metres, power], k) => `${f(power)} * noise(1u, at * (world.R / ${f(metres)}) + vec3f(${f(71.3 - 40 * k)}, -23.900, ${f(9.7 + 55 * k)}))`).join(' + ')};
  return u32(floor((0.5 + 0.5 * clamp(sum, -1.0, 1.0)) * ${STATURE_STEPS}.0 + 0.5));
}`;
