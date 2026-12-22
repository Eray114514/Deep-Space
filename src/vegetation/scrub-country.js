// Where scrub grows on a living world with a solved landform. One rule in two
// tongues: the processor plants the shrubs about the eye by the first of them
// (cell-sampling.js) and the graphics card those beyond by the second
// (webgpu/world/distant-scrub-wgsl.js), and where the two meet the same shrub
// has to stand in the same place.
//
// Every place is judged by the ground right under it. Wet grassland has thickets
// with wide open ground between; dry hillsides are dappled all over, thickest
// in their gullies; deserts hold a shrub here and there. Above the last trees
// it lies in patches, and it follows the rivers, the edge of a wood and the first
// firm sand behind a beach.

// Metres to a cell of the lattice, places to its side, and the metres across of
// a district of scrub, of a thicket and of the handful of shrubs it is made of
export const SCRUB_CELL = 48, SCRUB_LANES = 8, SCRUB_WAVES = [210, 58, 19];
// No place is likelier to hold one than this
export const SCRUB_MOST = 0.62;
// What the rule was tuned at, of the settings for how much scrub there is
export const SCRUB_DENSITY = 1.75;
// The smallest and the largest, over the shrub as it was grown (tree-species.js)
export const SCRUB_SIZE = [0.45, 1.15];
// Whose scrub this is: other worlds have theirs by the cell (cell-sampling.js).
export const growsScrub = (planet) => Boolean(planet?.landform) && (planet.type === 'lush' || planet.type === 'ocean');

const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

/**
 * @param ground  the sample of the landform there (h, river, rock, crease)
 * @param steep   how far its cell lies off the level, 0 flat to 1 upright
 * @returns the chance that a place holds a shrub
 */
export function scrubChance(p, dir, ground, moist, cover, steep) {
  const sea = ground.h - p.seaLevel, high = ground.h / p.snowLineAt(Math.abs(dir.y));
  const holds = (1 - ramp(0.17, 0.34, steep)) * (1 - ramp(0.45, 0.85, ground.rock)) * ramp(0.9, 2.4, ground.river) * (1 - ramp(0.80, 0.94, high));
  if (holds <= 0 || sea < 1) return 0;
  const [a, b, c] = SCRUB_WAVES.map((metres) => p.R / metres);
  const few = p.nC.noise(dir.x * c + 23.1, dir.y * c - 7.7, dir.z * c + 41.9);
  const lie = 0.62 * p.nC.noise(dir.x * a + 41, dir.y * a - 13, dir.z * a + 7) + 0.52 * p.nD.noise(dir.y * b - 19, dir.z * b + 5.5, dir.x * b + 31) + 0.24 * few;
  const wet = ramp(-0.10, 0.42, moist), desert = 1 - ramp(-0.74, -0.42, moist);
  const dry = (0.13 + 0.36 * ramp(-0.22, 0.42, lie)) * (1 + 0.55 * ramp(0.1, 1.0, -ground.crease));
  let chance = mix(mix(dry, 0.022 + 0.42 * ramp(0.16, 0.50, lie), wet), 0.035 + 0.055 * ramp(0, 0.4, lie), desert);
  chance = mix(chance, 0.05 + 0.34 * ramp(-0.02, 0.38, lie), ramp(0.48, 0.68, high));
  // under trees there is little of it, and at their edge most
  const wood = ramp(0.22, 0.62, cover);
  chance = mix(chance, 0.045 + 0.17 * ramp(-0.10, 0.40, lie), wood) + 0.26 * ramp(0.04, 0.24, cover) * (1 - ramp(0.38, 0.66, cover)) * ramp(-0.30, 0.25, lie);
  const bank = (1 - ramp(16, 52, ground.river)) * (1 - 0.7 * wood);
  chance = Math.max(chance, bank * (0.10 + 0.46 * ramp(-0.16, 0.34, lie)));
  // behind a beach: none that the sea still reaches, then a belt of its own
  const dune = 1 - ramp(7, 15, sea);
  chance = Math.max(chance, dune * (0.07 + 0.44 * ramp(-0.14, 0.32, lie))) * ramp(1.8, 3.4, sea + 1.5 * few);
  return Math.min(SCRUB_MOST, chance) * holds;
}

export const SCRUB_WGSL = /* wgsl */`
// ground: the height over the sea, the metres from a river, how rocky and how hollow it is
fn scrubChance(d: vec3f, ground: vec4f, moist: f32, cover: f32, steep: f32, high: f32) -> f32 {
  let sea = ground.x;
  let holds = (1.0 - ramp(0.17, 0.34, steep)) * (1.0 - ramp(0.45, 0.85, ground.z)) * ramp(0.9, 2.4, ground.y) * (1.0 - ramp(0.80, 0.94, high));
  if (holds <= 0.0 || sea < 1.0) { return 0.0; }
  let a = world.R / ${SCRUB_WAVES[0]}.0; let b = world.R / ${SCRUB_WAVES[1]}.0; let c = world.R / ${SCRUB_WAVES[2]}.0;
  let few = noise(1u, d * c + vec3f(23.1, -7.7, 41.9));
  let lie = 0.62 * noise(1u, d * a + vec3f(41.0, -13.0, 7.0)) + 0.52 * noise(2u, d.yzx * b + vec3f(-19.0, 5.5, 31.0)) + 0.24 * few;
  let wet = ramp(-0.10, 0.42, moist); let desert = 1.0 - ramp(-0.74, -0.42, moist);
  let dry = (0.13 + 0.36 * ramp(-0.22, 0.42, lie)) * (1.0 + 0.55 * ramp(0.1, 1.0, -ground.w));
  var chance = mix(mix(dry, 0.022 + 0.42 * ramp(0.16, 0.50, lie), wet), 0.035 + 0.055 * ramp(0.0, 0.4, lie), desert);
  chance = mix(chance, 0.05 + 0.34 * ramp(-0.02, 0.38, lie), ramp(0.48, 0.68, high));
  let wood = ramp(0.22, 0.62, cover);
  chance = mix(chance, 0.045 + 0.17 * ramp(-0.10, 0.40, lie), wood) + 0.26 * ramp(0.04, 0.24, cover) * (1.0 - ramp(0.38, 0.66, cover)) * ramp(-0.30, 0.25, lie);
  let bank = (1.0 - ramp(16.0, 52.0, ground.y)) * (1.0 - 0.7 * wood);
  chance = max(chance, bank * (0.10 + 0.46 * ramp(-0.16, 0.34, lie)));
  let dune = 1.0 - ramp(7.0, 15.0, sea);
  chance = max(chance, dune * (0.07 + 0.44 * ramp(-0.14, 0.32, lie))) * ramp(1.8, 3.4, sea + 1.5 * few);
  return min(${SCRUB_MOST}, chance) * holds;
}
`;
