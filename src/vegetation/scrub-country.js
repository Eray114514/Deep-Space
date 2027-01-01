import { REED_WGSL, reedChance } from './reed-bed.js';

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
// gets, and is walled up with it where a river lets the light in. Its clearings
// are closing again: saplings and great-leaved herbs stand about them in islands.

// Metres to a cell of the lattice, places to its side, and the metres across of
// a district of scrub, of a thicket and of the handful of shrubs it is made of
export const SCRUB_CELL = 48, SCRUB_LANES = 8, SCRUB_WAVES = [210, 58, 19];
// No place is likelier to hold one than this, nor in a rainforest beside a river
export const SCRUB_MOST = 0.62, SCRUB_WALL = 0.92;
// What the rule was tuned at, of the settings for how much scrub there is
export const SCRUB_DENSITY = 1.75;
// The kinds there are of it, as they are named in tree-species.js: hazel in mild wet
// country, and the undergrowth of procgen/shrubs.js. (Eight are all there is room for.)
export const SCRUB_KINDS = ['bush', 'maquis', 'thorn', 'heath', 'dune', 'sapling', 'broadleaf', 'reed'];
// How wide each was grown, over the hazel (of reeds, three clumps: reed-bed.js)
export const SCRUB_SPAN = [1, 0.66, 0.63, 0.74, 0.94, 0.86, 1.26, 1.70];
// How large one is, over the shrub as it was grown: by its own throw of the dice, for
// many are small and a few are old (the least, what comes evenly, what the old have
// more), and by how deep in a thicket it stands (0 to 1), where they have grown into
// each other.
const SIZES = [[0.40, 0.30, 0.50, 0.64], [0.56, 0.30, 0.22, 0.30], [0.70, 0.24, 0.18, 0.16], [0.54, 0.30, 0.16, 0.30], [0.46, 0.28, 0.20, 0.36], [0.70, 0.30, 0.18, 0.16], [0.74, 0.34, 0.24, 0.16], [0.82, 0.16, 0.06, 0.20]];
export const SCRUB_SIZE_WGSL = /* wgsl */`
const SCRUB_SIZES = array<vec4f, ${SIZES.length}>(${SIZES.map((v) => `vec4f(${v.map((x) => x.toFixed(2)).join(', ')})`).join(', ')});
const SCRUB_SPAN = array<f32, ${SCRUB_SPAN.length}>(${SCRUB_SPAN.map((x) => x.toFixed(2)).join(', ')});
fn scrubSize(kind: u32, r: f32, deep: f32) -> f32 { let v = SCRUB_SIZES[min(kind, ${SIZES.length - 1}u)]; return (v.x + v.y * r + v.z * r * r * r * r) * (1.0 + v.w * (deep - 0.22)); }
// The angle that one is turned by, of its throw: any at all, but behind a beach they
// have grown before the wind, which goes one way there and lays the grass over too,
// and reeds have every leaf blown to the one side.
fn scrubTurn(kind: u32, r: f32, up: vec3f, tangent: vec3f, bitangent: vec3f) -> f32 {
  if (kind != ${SCRUB_KINDS.indexOf('dune')}u && kind != ${SCRUB_KINDS.indexOf('reed')}u) { return r * 6.28318530718; }
  let lee = cross(up, vec3f(0.31, 0.91, 0.27)); return atan2(dot(lee, bitangent), dot(lee, tangent)) + 0.9 * (r - 0.5);
}
`;
export const scrubSize = (kind, r, deep) => { const [a, b, c, d] = SIZES[kind]; return (a + b * r + c * r * r * r * r) * (1 + d * (deep - 0.22)); };
// The height of a root that is found on the processor goes to the card with its kind
// and that depth in it: whole steps of the one, and the others in between.
const FOOT = 32, SORTS = 8;
export const scrubFoot = (height, deep, kind = 0) => (Math.floor(height * FOOT) + (kind + Math.min(0.96, Math.max(0.03, deep))) / SORTS) / FOOT;
const between = (foot) => { const x = foot * FOOT; return (x - Math.floor(x)) * SORTS; };
export const scrubDeep = (foot) => between(foot) % 1;
export const scrubKindOf = (foot) => Math.floor(between(foot));
export const SCRUB_DEEP_WGSL = /* wgsl */`
fn scrubDeep(foot: f32) -> f32 { return fract(fract(foot * ${FOOT}.0) * ${SORTS}.0); }
fn scrubKindOf(foot: f32) -> u32 { return u32(fract(foot * ${FOOT}.0) * ${SORTS}.0); }
`;
// How far a hazel has gone from green to the grey olive of a hillside that sees no
// rain all summer: by the ground in the middle of its cell, for both halves of the
// scrub. High up and behind a beach it is of that sort too, wet country or no.
export const scrubDry = (moist, high, sea) => Math.max(1 - ramp(-0.42, 0.12, moist), 0.55 * ramp(0.46, 0.70, high), 0.5 * (1 - ramp(6, 16, sea)));
export const SCRUB_DRY_WGSL = /* wgsl */`
fn scrubDry(moist: f32, high: f32, sea: f32) -> f32 { return max(max(1.0 - ramp(-0.42, 0.12, moist), 0.55 * ramp(0.46, 0.70, high)), 0.5 * (1.0 - ramp(6.0, 16.0, sea))); }
`;
// ...and what that makes of the colour of a hazel's leaves, over what the
// woods of the place are toned by. The other kinds (`dry` below nothing) have the
// grey and the olive of dry country of their own: all of that hue made rust of them.
// And reeds (further below it) are green to straw whatever the woods about them are.
export const SCRUB_TONE_WGSL = /* wgsl */`
fn scrubTone(stand: vec3f, dry: f32, r: f32) -> vec3f {
  if (dry < -1.5) { return mix(vec3f(0.90, 1.0, 0.92), vec3f(1.34, 1.10, 0.80), r * r); }
  if (dry < 0.0) { return mix(vec3f(dot(stand, vec3f(0.30, 0.59, 0.11))), stand, 0.4); }
  let own = fract(r * 7.31);
  return stand * mix(mix(vec3f(0.94, 1.0, 0.92), vec3f(1.12, 1.02, 0.84), own), mix(vec3f(1.42, 0.98, 1.62), vec3f(1.98, 1.14, 1.50), own), dry);
}
`;
// Whose scrub this is: other worlds have theirs by the cell (cell-sampling.js).
export const growsScrub = (planet) => Boolean(planet?.landform) && (planet.type === 'lush' || planet.type === 'ocean');

// Toward the poles the snow lies from one winter to the next, deeper than scrub is high
const buried = (cap, lat, high) => ramp(cap - 0.05, cap + 0.02, lat + 0.10 * high);
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

/**
 * @param ground  the sample of the landform there (h, river, rel, rock, crease)
 * @param steep   how far its cell lies off the level, 0 flat to 1 upright
 * @returns the chance that a place holds a shrub; how deep in a thicket it lies and how much of a rainforest it
 *   is (below zero: a bed of reeds) are left in scrubChance.deep and scrubChance.jungle
 */
export function scrubChance(p, dir, ground, moist, cover, steep) {
  const sea = ground.h - p.seaLevel, line = p.snowLineAt(p.beltAt(dir)), high = ground.h / line;
  // (the snow begins so far under its line as its hem is broad, and there is no green in it)
  // (where it is wet and warm soil lies on rock that would be bare elsewhere: countryAt in cell-sampling.js)
  const sod = ramp(-0.2, 0.2, moist) * (1 - ramp(0.42, 0.90, high - 0.25 * moist));
  const holds = (1 - ramp(0.17, 0.34, steep)) * (1 - ramp(0.45 + 0.30 * sod, 0.85 + 0.40 * sod, ground.rock)) * ramp(0.3, 1.4, ground.river) * ramp(0.35, 1.0, ground.rel) * (1 - ramp(-0.75, -0.2, (ground.h - line) / (0.1 * p.hAmp))) * (1 - buried(p.pal?.capLat || 9, p.beltAt(dir), high));
  scrubChance.deep = 0;
  // the edge of slow water is the reeds', and nothing else grows among them
  const reeds = sea > 0.1 ? reedChance(p, dir, ground, moist, high) : 0;
  if (reeds > 0) { scrubChance.deep = reedChance.heart; scrubChance.jungle = -1; return reeds; }
  if (holds <= 0 || sea < 1) return 0;
  const [a, b, c] = SCRUB_WAVES.map((metres) => p.R / metres);
  const few = p.nC.noise(dir.x * c + 23.1, dir.y * c - 7.7, dir.z * c + 41.9);
  const thicket = p.nD.noise(dir.y * b - 19, dir.z * b + 5.5, dir.x * b + 31);
  const lie = 0.62 * p.nC.noise(dir.x * a + 41, dir.y * a - 13, dir.z * a + 7) + 0.52 * thicket + 0.24 * few;
  const knot = ramp(0.03, 0.36, few + 0.34 * thicket);
  const wet = ramp(-0.10, 0.42, moist), desert = 1 - ramp(-0.74, -0.42, moist);
  const hollow = ramp(0.1, 1.0, -ground.crease), rich = ramp(-0.14, 0.32, lie + 0.34 * hollow);
  const dry = (0.012 + 0.84 * knot) * (0.08 + 0.92 * rich) + 0.24 * hollow * ramp(-0.35, 0.15, lie);
  let chance = mix(mix(dry, 0.007 + 0.46 * ramp(0.16, 0.50, lie), wet), 0.005 + (0.02 + 0.50 * knot) * (0.05 + 0.95 * ramp(0.0, 0.42, lie + 0.4 * hollow)), desert);
  // (up there each patch keeps to a hollow and to soil: strewn over the rock they are so many black dots)
  chance = mix(chance, (0.003 + 0.72 * knot * ramp(-0.08, 0.34, lie + 0.42 * hollow - 0.10)) * (1 - 0.92 * ramp(0.12, 0.42, ground.rock)), ramp(0.42, 0.62, high));
  // under trees there is little of it, and at their edge most
  const wood = ramp(0.22, 0.62, cover);
  const hem = ramp(0.04, 0.24, cover) * (1 - ramp(0.42, 0.72, cover));
  chance = mix(chance, 0.045 + 0.17 * ramp(-0.10, 0.40, lie), wood) + hem * (0.09 + 0.26 * ramp(-0.30, 0.25, lie));
  const bank = (1 - ramp(16, 52, ground.river)) * (1 - 0.7 * wood);
  chance = Math.max(chance, bank * (0.05 + 0.60 * ramp(-0.20, 0.34, lie) * (0.3 + 0.7 * knot)));
  // right beside the water they stand closest, and lean over it
  const brim = (1 - ramp(3.5, 12, ground.river)) * (1 - 0.6 * wood) * (1 - 0.6 * desert);
  chance = Math.max(chance, brim * (0.14 + 0.56 * ramp(-0.42, 0.12, lie) * (0.4 + 0.6 * knot)));
  // behind a beach: none that the sea still reaches, then a belt of its own
  const dune = 1 - ramp(7, 15, sea);
  chance = Math.max(chance, dune * (0.03 + 0.62 * ramp(-0.18, 0.32, lie) * (0.25 + 0.75 * knot))) * ramp(1.8, 3.4, sea + 1.5 * few);
  const rain = p.rainforestAt(dir, ground.h, moist), roof = ramp(0.08, 0.40, cover), glade = rain * (1 - roof), isle = ramp(-0.06, 0.36, lie) * (0.30 + 0.70 * knot);
  const jungle = rain * roof + 0.42 * glade * isle, wall = rain * roof * (1 - ramp(12, 44, ground.river));
  chance = Math.max(chance, rain * roof * (0.22 + 0.32 * ramp(-0.30, 0.30, lie)) + 0.56 * wall + rain * hem * (0.16 + 0.22 * knot), glade * (0.05 + 0.52 * isle));
  scrubChance.deep = Math.max(ramp(0.10, 0.56, chance), jungle) * holds; scrubChance.jungle = jungle;
  return Math.min(mix(SCRUB_MOST, SCRUB_WALL, wall), chance) * holds;
}
scrubChance.deep = scrubChance.jungle = 0;

/**
 * Which of SCRUB_KINDS stands at a place that holds one. Each has its share of the
 * country there, and those that stand together are mostly of one.
 * @param roll  the shrub's own throw
 */
export function scrubKind(p, dir, ground, moist, jungle, roll) {
  if (jungle < 0) return 7;
  const sea = ground.h - p.seaLevel, high = ground.h / p.snowLineAt(p.beltAt(dir)), k = p.R / SCRUB_WAVES[2] * 0.6;
  const kin = p.nC.noise(dir.x * k - 61.7, dir.y * k + 17.3, dir.z * k + 5.9);
  const rain = ramp(0.24, 0.56, jungle), wet = ramp(-0.10, 0.20, moist + 0.30 * (1 - ramp(6, 40, ground.river)));
  const dune = (1 - rain) * (1 - ramp(6, 12, sea + 3 * kin)) * (1 - 0.5 * wet), up = (1 - rain - dune) * ramp(0.42, 0.56, high + 0.06 * kin), low = 1 - rain - dune - up;
  const arid = low * (1 - ramp(-0.56, -0.34, moist + 0.10 * kin)), green = (low - arid) * wet, grey = low - arid - green, leafy = rain * (0.32 + 0.34 * (1 - ramp(8, 40, ground.river)));
  let at = Math.min(0.9999, Math.max(0, 0.5 + 0.85 * kin + 0.55 * (roll - 0.5)));
  if ((at -= leafy) < 0) return 6;
  if ((at -= rain - leafy) < 0) return 5;
  if ((at -= 0.88 * dune) < 0) return 4;
  if ((at -= 0.94 * up) < 0) return 3;
  if ((at -= 0.92 * arid + 0.08 * grey) < 0) return 2;
  return at - (0.84 * grey + 0.08 * arid + 0.14 * green + 0.12 * dune) < 0 ? 1 : 0;
}

export const RAINFOREST_WGSL = /* wgsl */`// rainforestAt in terrain-height-field.js; land: how high it is, 0 to 1 (landT)
fn rainforest(d: vec3f, land: f32, moist: f32) -> f32 {
  let belt = beltAt(world.zone, d); if (belt > 0.38 || land >= 0.34) { return 0.0; }
  let lat = belt + noise(2u, d * 3.1 + vec3f(40.0, -8.0, 17.0)) * 0.07;
  return (1.0 - smoothstep(0.2, 0.3, lat)) * smoothstep(0.2, 0.3, moist) * (1.0 - smoothstep(0.24, 0.34, land));
}
`;
export const SCRUB_WGSL = /* wgsl */`${REED_WGSL}${RAINFOREST_WGSL}// ground: the height over the sea, the metres from a river, how rocky and how hollow it is;
// above: the metres over the water of that river, whose floods keep its bars bare; fall: how fast it runs
struct Scrub { chance: f32, deep: f32, jungle: f32 }
fn scrubChance(d: vec3f, ground: vec4f, above: f32, fall: f32, moist: f32, cover: f32, steep: f32, high: f32, land: f32) -> Scrub {
  let sea = ground.x; let sod = ramp(-0.2, 0.2, moist) * (1.0 - ramp(0.42, 0.90, high - 0.25 * moist));
  let holds = (1.0 - ramp(0.17, 0.34, steep)) * (1.0 - ramp(0.45 + 0.30 * sod, 0.85 + 0.40 * sod, ground.z)) * ramp(0.3, 1.4, ground.y) * ramp(0.35, 1.0, above) * (1.0 - ramp(-0.75, -0.2, (sea + sow.land.x) * (1.0 - 1.0 / high) / world.cover.w)) * (1.0 - ramp(world.cover.y - 0.05, world.cover.y + 0.02, beltAt(world.zone, d) + 0.10 * high));
  if (sea > 0.1) { let reeds = reedChance(d, ground.y, above, fall, ground.z, moist, high); if (reeds.x > 0.0) { return Scrub(reeds.x, reeds.y, -1.0); } }
  if (holds <= 0.0 || sea < 1.0) { return Scrub(0.0, 0.0, 0.0); }
  let a = world.R / ${SCRUB_WAVES[0]}.0; let b = world.R / ${SCRUB_WAVES[1]}.0; let c = world.R / ${SCRUB_WAVES[2]}.0;
  let few = noise(1u, d * c + vec3f(23.1, -7.7, 41.9));
  let thicket = noise(2u, d.yzx * b + vec3f(-19.0, 5.5, 31.0));
  let lie = 0.62 * noise(1u, d * a + vec3f(41.0, -13.0, 7.0)) + 0.52 * thicket + 0.24 * few;
  let knot = ramp(0.03, 0.36, few + 0.34 * thicket);
  let wet = ramp(-0.10, 0.42, moist); let desert = 1.0 - ramp(-0.74, -0.42, moist);
  let hollow = ramp(0.1, 1.0, -ground.w); let rich = ramp(-0.14, 0.32, lie + 0.34 * hollow);
  let dry = (0.012 + 0.84 * knot) * (0.08 + 0.92 * rich) + 0.24 * hollow * ramp(-0.35, 0.15, lie);
  var chance = mix(mix(dry, 0.007 + 0.46 * ramp(0.16, 0.50, lie), wet), 0.005 + (0.02 + 0.50 * knot) * (0.05 + 0.95 * ramp(0.0, 0.42, lie + 0.4 * hollow)), desert);
  chance = mix(chance, (0.003 + 0.72 * knot * ramp(-0.08, 0.34, lie + 0.42 * hollow - 0.10)) * (1.0 - 0.92 * ramp(0.12, 0.42, ground.z)), ramp(0.42, 0.62, high));
  let wood = ramp(0.22, 0.62, cover);
  let hem = ramp(0.04, 0.24, cover) * (1.0 - ramp(0.42, 0.72, cover));
  chance = mix(chance, 0.045 + 0.17 * ramp(-0.10, 0.40, lie), wood) + hem * (0.09 + 0.26 * ramp(-0.30, 0.25, lie));
  let bank = (1.0 - ramp(16.0, 52.0, ground.y)) * (1.0 - 0.7 * wood);
  chance = max(chance, bank * (0.05 + 0.60 * ramp(-0.20, 0.34, lie) * (0.3 + 0.7 * knot)));
  let brim = (1.0 - ramp(3.5, 12.0, ground.y)) * (1.0 - 0.6 * wood) * (1.0 - 0.6 * desert);
  chance = max(chance, brim * (0.14 + 0.56 * ramp(-0.42, 0.12, lie) * (0.4 + 0.6 * knot)));
  let dune = 1.0 - ramp(7.0, 15.0, sea);
  chance = max(chance, dune * (0.03 + 0.62 * ramp(-0.18, 0.32, lie) * (0.25 + 0.75 * knot))) * ramp(1.8, 3.4, sea + 1.5 * few);
  let rain = rainforest(d, land, moist); let roof = ramp(0.08, 0.40, cover); let glade = rain * (1.0 - roof); let isle = ramp(-0.06, 0.36, lie) * (0.30 + 0.70 * knot);
  let jungle = rain * roof + 0.42 * glade * isle; let wall = rain * roof * (1.0 - ramp(12.0, 44.0, ground.y));
  chance = max(max(chance, rain * roof * (0.22 + 0.32 * ramp(-0.30, 0.30, lie)) + 0.56 * wall + rain * hem * (0.16 + 0.22 * knot)), glade * (0.05 + 0.52 * isle));
  return Scrub(min(mix(${SCRUB_MOST}, ${SCRUB_WALL}, wall), chance) * holds, max(ramp(0.10, 0.56, chance), jungle) * holds, jungle);
}
// (scrubKind above; ground as for scrubChance)
fn scrubKind(d: vec3f, ground: vec4f, moist: f32, high: f32, jungle: f32, roll: f32) -> u32 {
  if (jungle < 0.0) { return 7u; }
  let kin = noise(1u, d * (world.R / ${SCRUB_WAVES[2]}.0 * 0.6) + vec3f(-61.7, 17.3, 5.9));
  let rain = ramp(0.24, 0.56, jungle); let wet = ramp(-0.10, 0.20, moist + 0.30 * (1.0 - ramp(6.0, 40.0, ground.y)));
  let dune = (1.0 - rain) * (1.0 - ramp(6.0, 12.0, ground.x + 3.0 * kin)) * (1.0 - 0.5 * wet); let up = (1.0 - rain - dune) * ramp(0.42, 0.56, high + 0.06 * kin); let low = 1.0 - rain - dune - up;
  let arid = low * (1.0 - ramp(-0.56, -0.34, moist + 0.10 * kin)); let green = (low - arid) * wet; let grey = low - arid - green; let leafy = rain * (0.32 + 0.34 * (1.0 - ramp(8.0, 40.0, ground.y)));
  var at = clamp(0.5 + 0.85 * kin + 0.55 * (roll - 0.5), 0.0, 0.9999);
  at -= leafy; if (at < 0.0) { return 6u; }
  at -= rain - leafy; if (at < 0.0) { return 5u; }
  at -= 0.88 * dune; if (at < 0.0) { return 4u; }
  at -= 0.94 * up; if (at < 0.0) { return 3u; }
  at -= 0.92 * arid + 0.08 * grey; if (at < 0.0) { return 2u; }
  return select(0u, 1u, at < 0.84 * grey + 0.08 * arid + 0.14 * green + 0.12 * dune);
}
`;
