// Where scrub grows on a living world with a solved landform. One rule in two
// tongues: the processor plants the shrubs about the eye by the first of them
// (cell-sampling.js) and the graphics card those beyond by the second
// (webgpu/world/distant-scrub-wgsl.js), and where the two meet the same shrub
// has to stand in the same place.
//
// Every place is judged by the ground right under it. Wet grassland has thickets
// with wide open ground between; dry hillsides are dappled all over, thickest
// in their gullies; deserts hold a few here and there. Above the last trees
// it lies in patches, and it follows the rivers, the edge of a wood and the first
// firm sand behind a beach. Nowhere is it strewn evenly: a shrub catches soil and
// shade for the next, so in poor country they stand by the handful, bare ground
// round each. A rainforest alone has it under the trees as well, as high as it
// gets, and is walled up with it where a river lets the light in.

// Metres to a cell of the lattice, places to its side, and the metres across of
// a district of scrub, of a thicket and of the handful of shrubs it is made of
export const SCRUB_CELL = 48, SCRUB_LANES = 8, SCRUB_WAVES = [210, 58, 19];
// No place is likelier to hold one than this
export const SCRUB_MOST = 0.62;
// What the rule was tuned at, of the settings for how much scrub there is
export const SCRUB_DENSITY = 1.75;
// How large one is, over the shrub as it was grown (tree-species.js): by its own
// throw of the dice, for many are small and a few are old, and by how deep in a
// thicket it stands (0 to 1), where they have grown into each other.
export const SCRUB_SIZE_WGSL = /* wgsl */`
fn scrubSize(r: f32, deep: f32) -> f32 { return (0.40 + 0.30 * r + 0.50 * r * r * r * r) * (0.86 + 0.64 * deep); }
`;
export const scrubSize = (r, deep) => (0.40 + 0.30 * r + 0.50 * r * r * r * r) * (0.86 + 0.64 * deep);
// The height of a root that is found on the processor goes to the card with that
// depth in it: whole steps of the one, and the other in between.
const FOOT = 32;
export const scrubFoot = (height, deep) => (Math.floor(height * FOOT) + Math.min(0.96, Math.max(0, deep))) / FOOT;
export const scrubDeep = (foot) => { const x = foot * FOOT; return x - Math.floor(x); };
export const SCRUB_DEEP_WGSL = /* wgsl */`
fn scrubDeep(foot: f32) -> f32 { return fract(foot * ${FOOT}.0); }
`;
// How far a shrub has gone from green to the grey olive of a hillside that sees no
// rain all summer: by the ground in the middle of its cell, for both halves of the
// scrub. High up and behind a beach it is of that sort too, wet country or no.
export const scrubDry = (moist, high, sea) => Math.max(1 - ramp(-0.42, 0.12, moist), 0.55 * ramp(0.46, 0.70, high), 0.5 * (1 - ramp(6, 16, sea)));
export const SCRUB_DRY_WGSL = /* wgsl */`
fn scrubDry(moist: f32, high: f32, sea: f32) -> f32 { return max(max(1.0 - ramp(-0.42, 0.12, moist), 0.55 * ramp(0.46, 0.70, high)), 0.5 * (1.0 - ramp(6.0, 16.0, sea))); }
`;
// ...and what that makes of the colour of its leaves
export const SCRUB_TONE_WGSL = /* wgsl */`
fn scrubTone(dry: f32, r: f32) -> vec3f {
  let own = fract(r * 7.31);
  return mix(mix(vec3f(0.94, 1.0, 0.92), vec3f(1.12, 1.02, 0.84), own), mix(vec3f(1.42, 0.98, 1.62), vec3f(1.98, 1.14, 1.50), own), dry);
}
`;
// Whose scrub this is: other worlds have theirs by the cell (cell-sampling.js).
export const growsScrub = (planet) => Boolean(planet?.landform) && (planet.type === 'lush' || planet.type === 'ocean');

const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

/**
 * @param ground  the sample of the landform there (h, river, rel, rock, crease)
 * @param steep   how far its cell lies off the level, 0 flat to 1 upright
 * @returns the chance that a place holds a shrub; how deep in a thicket it lies is left in scrubChance.deep
 */
export function scrubChance(p, dir, ground, moist, cover, steep) {
  const sea = ground.h - p.seaLevel, high = ground.h / p.snowLineAt(Math.abs(dir.y));
  const holds = (1 - ramp(0.17, 0.34, steep)) * (1 - ramp(0.45, 0.85, ground.rock)) * ramp(0.3, 1.4, ground.river) * ramp(0.35, 1.0, ground.rel) * (1 - ramp(0.80, 0.94, high));
  scrubChance.deep = 0;
  if (holds <= 0 || sea < 1) return 0;
  const [a, b, c] = SCRUB_WAVES.map((metres) => p.R / metres);
  const few = p.nC.noise(dir.x * c + 23.1, dir.y * c - 7.7, dir.z * c + 41.9);
  const thicket = p.nD.noise(dir.y * b - 19, dir.z * b + 5.5, dir.x * b + 31);
  const lie = 0.62 * p.nC.noise(dir.x * a + 41, dir.y * a - 13, dir.z * a + 7) + 0.52 * thicket + 0.24 * few;
  const knot = ramp(0.03, 0.36, few + 0.34 * thicket);
  const wet = ramp(-0.10, 0.42, moist), desert = 1 - ramp(-0.74, -0.42, moist);
  const hollow = ramp(0.1, 1.0, -ground.crease), rich = ramp(-0.14, 0.32, lie + 0.34 * hollow);
  const dry = (0.012 + 0.84 * knot) * (0.08 + 0.92 * rich) + 0.24 * hollow * ramp(-0.35, 0.15, lie);
  let chance = mix(mix(dry, 0.016 + 0.46 * ramp(0.16, 0.50, lie), wet), 0.005 + (0.02 + 0.50 * knot) * (0.05 + 0.95 * ramp(0.0, 0.42, lie + 0.4 * hollow)), desert);
  chance = mix(chance, 0.02 + 0.62 * knot * ramp(-0.16, 0.36, lie), ramp(0.48, 0.68, high));
  // under trees there is little of it, and at their edge most
  const wood = ramp(0.22, 0.62, cover);
  chance = mix(chance, 0.045 + 0.17 * ramp(-0.10, 0.40, lie), wood) + 0.26 * ramp(0.04, 0.24, cover) * (1 - ramp(0.38, 0.66, cover)) * ramp(-0.30, 0.25, lie);
  const bank = (1 - ramp(16, 52, ground.river)) * (1 - 0.7 * wood);
  chance = Math.max(chance, bank * (0.05 + 0.60 * ramp(-0.20, 0.34, lie) * (0.3 + 0.7 * knot)));
  // behind a beach: none that the sea still reaches, then a belt of its own
  const dune = 1 - ramp(7, 15, sea);
  chance = Math.max(chance, dune * (0.03 + 0.62 * ramp(-0.18, 0.32, lie) * (0.25 + 0.75 * knot))) * ramp(1.8, 3.4, sea + 1.5 * few);
  const jungle = cover > 0.08 ? p.rainforestAt(dir, ground.h, moist) * ramp(0.08, 0.40, cover) : 0;
  chance = Math.max(chance, jungle * (0.20 + 0.30 * ramp(-0.30, 0.30, lie) + 0.30 * (1 - ramp(8, 34, ground.river))));
  scrubChance.deep = Math.max(ramp(0.10, 0.56, chance), jungle) * holds;
  return Math.min(SCRUB_MOST, chance) * holds;
}
scrubChance.deep = 0;

export const SCRUB_WGSL = /* wgsl */`
// rainforestAt in terrain-height-field.js; land: how high it is, 0 to 1 (landT)
fn rainforest(d: vec3f, land: f32, moist: f32) -> f32 {
  if (abs(d.y) > 0.38 || land >= 0.34) { return 0.0; }
  let lat = abs(d.y) + noise(2u, d * 3.1 + vec3f(40.0, -8.0, 17.0)) * 0.07;
  return (1.0 - smoothstep(0.2, 0.3, lat)) * smoothstep(0.2, 0.3, moist) * (1.0 - smoothstep(0.24, 0.34, land));
}
// ground: the height over the sea, the metres from a river, how rocky and how hollow it is;
// above: the metres over the water of that river, whose floods keep its bars bare
// (x: the chance; y: how deep in a thicket the place lies)
fn scrubChance(d: vec3f, ground: vec4f, above: f32, moist: f32, cover: f32, steep: f32, high: f32, land: f32) -> vec2f {
  let sea = ground.x;
  let holds = (1.0 - ramp(0.17, 0.34, steep)) * (1.0 - ramp(0.45, 0.85, ground.z)) * ramp(0.3, 1.4, ground.y) * ramp(0.35, 1.0, above) * (1.0 - ramp(0.80, 0.94, high));
  if (holds <= 0.0 || sea < 1.0) { return vec2f(0.0); }
  let a = world.R / ${SCRUB_WAVES[0]}.0; let b = world.R / ${SCRUB_WAVES[1]}.0; let c = world.R / ${SCRUB_WAVES[2]}.0;
  let few = noise(1u, d * c + vec3f(23.1, -7.7, 41.9));
  let thicket = noise(2u, d.yzx * b + vec3f(-19.0, 5.5, 31.0));
  let lie = 0.62 * noise(1u, d * a + vec3f(41.0, -13.0, 7.0)) + 0.52 * thicket + 0.24 * few;
  let knot = ramp(0.03, 0.36, few + 0.34 * thicket);
  let wet = ramp(-0.10, 0.42, moist); let desert = 1.0 - ramp(-0.74, -0.42, moist);
  let hollow = ramp(0.1, 1.0, -ground.w); let rich = ramp(-0.14, 0.32, lie + 0.34 * hollow);
  let dry = (0.012 + 0.84 * knot) * (0.08 + 0.92 * rich) + 0.24 * hollow * ramp(-0.35, 0.15, lie);
  var chance = mix(mix(dry, 0.016 + 0.46 * ramp(0.16, 0.50, lie), wet), 0.005 + (0.02 + 0.50 * knot) * (0.05 + 0.95 * ramp(0.0, 0.42, lie + 0.4 * hollow)), desert);
  chance = mix(chance, 0.02 + 0.62 * knot * ramp(-0.16, 0.36, lie), ramp(0.48, 0.68, high));
  let wood = ramp(0.22, 0.62, cover);
  chance = mix(chance, 0.045 + 0.17 * ramp(-0.10, 0.40, lie), wood) + 0.26 * ramp(0.04, 0.24, cover) * (1.0 - ramp(0.38, 0.66, cover)) * ramp(-0.30, 0.25, lie);
  let bank = (1.0 - ramp(16.0, 52.0, ground.y)) * (1.0 - 0.7 * wood);
  chance = max(chance, bank * (0.05 + 0.60 * ramp(-0.20, 0.34, lie) * (0.3 + 0.7 * knot)));
  let dune = 1.0 - ramp(7.0, 15.0, sea);
  chance = max(chance, dune * (0.03 + 0.62 * ramp(-0.18, 0.32, lie) * (0.25 + 0.75 * knot))) * ramp(1.8, 3.4, sea + 1.5 * few);
  var jungle = 0.0; if (cover > 0.08) { jungle = rainforest(d, land, moist) * ramp(0.08, 0.40, cover); }
  chance = max(chance, jungle * (0.20 + 0.30 * ramp(-0.30, 0.30, lie) + 0.30 * (1.0 - ramp(8.0, 34.0, ground.y))));
  return vec2f(min(${SCRUB_MOST}, chance), max(ramp(0.10, 0.56, chance), jungle)) * holds;
}
`;
