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
/** What the stand about `at` (a unit vector, the middle of its cell) is like, -1 young to 1 old, in the steps that a cell keeps it by. */
export function stature(p, at) {
  let sum = 0; STANDING.forEach(([metres, power], k) => { const u = p.R / metres; sum += power * p.nC.noise(at.x * u + 71.3 - 40 * k, at.y * u - 23.9, at.z * u + 9.7 + 55 * k); });
  return Math.floor((0.5 + 0.5 * Math.min(1, Math.max(-1, sum))) * STATURE_STEPS + 0.5);
}
// A cell of trees keeps it with the share of it that crowns cover
export const packStand = (cover, steps) => cover + 2 * steps;
export const coverIn = (kept) => kept - 2 * Math.floor(kept / 2);
export const statureIn = (kept) => 2 * Math.floor(kept / 2) / STATURE_STEPS - 1;
// (wants `noise` and `world` of the ground's passes)
export const STATURE_WGSL = /* wgsl */`
fn stature(at: vec3f) -> u32 {
  let sum = ${STANDING.map(([metres, power], k) => `${f(power)} * noise(1u, at * (world.R / ${f(metres)}) + vec3f(${f(71.3 - 40 * k)}, -23.900, ${f(9.7 + 55 * k)}))`).join(' + ')};
  return u32(floor((0.5 + 0.5 * clamp(sum, -1.0, 1.0)) * ${STATURE_STEPS}.0 + 0.5));
}`;
