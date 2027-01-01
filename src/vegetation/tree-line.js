// Where a mountain's last trees stand, and how a wood gives out on its way up to them.
//
// In dry country bare ground lies between the wood and the snow. Where it is damp the
// trees climb into the snow and some way beyond its line: spruce and larch with the
// winter on their boughs, further and further apart, in clumps with lanes of open snow
// between them, then low and crooked, then none. Towards the poles that line comes down
// to the sea: past the edge of the snow cap there is a belt of such woods, and then none.
//
// One rule in two tongues, as woodlandCover has it (terrain-height-field.js) and coverOf
// (webgpu/world/ground-pages-wgsl.js). No renderer imports.
import { smoothstep } from '../noise.js';

// How high they climb in dry country, over the height of the snow line; from how damp to how damp
// they climb further, and by how many metres past that line. Then what the pole takes from
// it, in metres, and between which two latitudes past the edge of the cap (sines).
const DRY = 0.70, DAMP = [0.02, 0.34], PAST = 280, POLE = [0.08, 0.17], TAKES = 1500;
// Over so many of the last bands of height (treeBand) they thin out, and over so many they are stunted
const THIN = [-3.0, 0.1], LOW = [-1.5, 0.35];
// A place belongs to a clump where the fields of the wood stand higher than this: at the
// foot of that belt nearly everywhere, by the last trees on one place in seven
const GLADES = [-0.32, 0.24], SOFT = 0.09;

const mix = (a, b, t) => a + (b - a) * t;

/** What the heights below are told in, metres: 300, and less on a world whose own snow line is low, that the last woods do not take in all of its land */
export const treeBand = (line) => Math.min(300, Math.max(100, line / 12));

/** Metres over the sea of the last trees. `line` that of the snow there (snowLineAt), `cap` the latitude of the polar cap, `lat` the sine of it here. */
export const lastTrees = (line, cap, lat, moist) => { const damp = smoothstep(DAMP[0], DAMP[1], moist); return line * mix(DRY, 1, damp) + PAST * damp - TAKES * smoothstep(cap + POLE[0], cap + POLE[1], lat); };
/** How much of a closed wood is left there. `over` the height over the last trees by treeBand; `lie` the fields of the wood, `seen` how far they are told apart */
export function gladesAt(over, lie, seen) {
  const edge = mix(GLADES[0], GLADES[1], smoothstep(THIN[0], THIN[1], over));
  return mix(1, mix(1 / (1 + Math.exp(edge / 0.11)), smoothstep(edge - SOFT, edge + SOFT, lie), seen), smoothstep(THIN[0], THIN[0] + 0.8, over));
}
/** Which gullies the slides keep clear: by how deep a hollow it is (`crease` below 0) and how steep */
export const slidesAt = (over, crease, pitch) => smoothstep(-2.6, -1.2, over) * smoothstep(0.22, 0.60, -crease) * smoothstep(0.36, 0.52, pitch);
/** How stunted a tree is there, 0 to 1 */
export const stuntedAt = (over) => smoothstep(LOW[0], LOW[1], over);

/** Whole districts have their woods higher up or lower down: by how many times treeBand */
export const districtAt = (p, d) => { const a = p.R / 24000, b = p.R / 7200, c = p.R / 2100;
  return 0.45 * p.nC.noise(d.z * a + 13, d.x * a - 7, d.y * a + 29) + 0.45 * p.nD.noise(d.y * b - 5, d.z * b + 34.4, d.x * b) + 0.2 * p.nC.noise(d.x * c + 9, d.y * c, d.z * c - 23); };
/** The height of a place over the last trees there, by treeBand */
export const overTrees = (p, d, h, moist) => (h - p.lastTreesAt(d, moist)) / treeBand(p.pal.snowLine) - districtAt(p, d);

const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
export const TREE_LINE_WGSL = /* wgsl */`
fn treeBand(line: f32) -> f32 { return clamp(line / 12.0, 100.0, 300.0); }
fn lastTrees(line: f32, cap: f32, lat: f32, moist: f32) -> f32 {
  let damp = smoothstep(${f(DAMP[0])}, ${f(DAMP[1])}, moist);
  return line * mix(${f(DRY)}, 1.0, damp) + ${f(PAST)} * damp - ${f(TAKES)} * smoothstep(cap + ${f(POLE[0])}, cap + ${f(POLE[1])}, lat);
}
fn gladesAt(over: f32, lie: f32, seen: f32) -> f32 {
  let edge = mix(${f(GLADES[0])}, ${f(GLADES[1])}, smoothstep(${f(THIN[0])}, ${f(THIN[1])}, over));
  return mix(1.0, mix(1.0 / (1.0 + exp(edge / 0.11)), smoothstep(edge - ${f(SOFT)}, edge + ${f(SOFT)}, lie), seen), smoothstep(${f(THIN[0])}, ${f(+(THIN[0] + 0.8).toFixed(3))}, over));
}
fn slidesAt(over: f32, crease: f32, pitch: f32) -> f32 { return smoothstep(-2.6, -1.2, over) * smoothstep(0.22, 0.60, -crease) * smoothstep(0.36, 0.52, pitch); }
// (wants \`noise\` and \`world\` of the ground's passes)
fn districtAt(d: vec3f) -> f32 {
  return 0.45 * noise(1u, d.zxy * (world.R / 24000.0) + vec3f(13.0, -7.0, 29.0)) + 0.45 * noise(2u, d.yzx * (world.R / 7200.0) + vec3f(-5.0, 34.4, 0.0)) + 0.2 * noise(1u, d * (world.R / 2100.0) + vec3f(9.0, 0.0, -23.0));
}
fn stuntedAt(over: f32) -> f32 { return smoothstep(${f(LOW[0])}, ${f(LOW[1])}, over); }
`;
