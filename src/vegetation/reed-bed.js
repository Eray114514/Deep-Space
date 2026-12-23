import * as THREE from '../../vendor/three.core.js';
import { FLOOD, floodLine } from '../landform/channel.js';

// Where common reed stands (`reed` in ./procgen/shrubs.js) on a living world with a
// solved landform: in slow shallow water and the mud beside it, never by itself but
// in beds, a wall of canes for some tens of metres and then open bank again. It keeps
// out of fast water and off brooks, which it would hide from bank to bank, off beaches
// of stones, off rock, and out of high country and deserts. One rule in two tongues, as in ./scrub-country.js, which asks for it.
export const REED_BED = {
  river: [-2.9, 5.8],      // metres from the water's edge: out in the shallows, and back on the bank
  level: [-0.62, 0.95],    // metres of ground over the water
  pools: -0.24,            // the least of it in a swamp, which is shallow for hundreds of metres: along the edges of its pools and not all over them
  fall: [0.011, 0.028],    // of the river, over its length: from which it is too fast for some, and for all
  room: [5, -2.6, -1.0],   // so many metres across the stream, on one side, there is still water as far from its edge as this
  waves: [430, 62],        // metres across of the stretches that have any, and of a bed
  most: 0.92,              // no place is likelier to hold one than this
};
const { river: [OUT, BACK], level: [DEEP, DRY], pools: POOLS, fall: [SLOW, FAST], room: [ACROSS, WIDE, NARROW], waves: WAVES, most: MOST } = REED_BED;
// A place of the scrub's lattice is six metres from the next. What stands at one is
// three clumps, one of each individual, so many metres from it (their sizes run
// into each other), and beyond the meshes one picture as wide as the three.
export const REED_APART = 2.05, REED_WIDE = 2.25;

const side = new THREE.Vector3(), over = new THREE.Vector3();
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * @param ground  the sample of the landform there (river, rel, fall, rock)
 * @param moist   as landMoisture gives it
 * @param high    how high it lies, over the snow line there
 * @returns the chance that a place holds reeds; how deep in their bed it lies, which is
 *   how tall they are, is left in reedChance.heart
 */
export function reedChance(p, dir, ground, moist, high) {
  const { river, rel } = ground, boggy = ground.marsh || 0, deep = DEEP + (POOLS - DEEP) * boggy;
  if (!(river > OUT && river < BACK && rel > deep && rel < DRY)) return 0;
  // (a beach is stones as far as the floods reach; under the water they root in what it has let fall)
  const bar = (1 - ramp(-0.10, 0.16, rel - floodLine(river))) * (1 - ramp(0.15, 0.31, (rel + 0.018) / (Math.max(river, 0) + 0.15))) * ramp(-0.4, 0.3, river);
  const holds = ramp(OUT, OUT + 0.9, river) * (1 - ramp(BACK - 2.2, BACK, river)) * ramp(deep, deep + 0.25, rel) * (1 - ramp(DRY - 0.35, DRY, rel))
    * (1 - 0.94 * bar) * (1 - ramp(SLOW, FAST, ground.fall)) * (1 - ramp(0.25, 0.60, ground.rock)) * ramp(-0.42, -0.10, moist) * (1 - ramp(0.40, 0.58, high));
  if (holds < 0.02) return 0;
  const a = p.R / WAVES[0], b = p.R / WAVES[1];
  const bed = 0.50 * p.nC.noise(dir.x * a - 9.4, dir.y * a + 27.1, dir.z * a + 3.6) + 0.62 * p.nD.noise(dir.y * b + 14.2, dir.z * b - 31, dir.x * b + 8.8);
  if (bed <= -0.04) return 0;
  side.set(ground.fx, ground.fy, ground.fz).cross(dir).normalize().multiplyScalar(ACROSS / p.R);
  // (the sample is one that all share: read it again for whoever has it in hand)
  const far = Math.min(p.groundAt(over.copy(dir).add(side).normalize()).river, p.groundAt(over.copy(dir).sub(side).normalize()).river); p.groundAt(dir);
  const wide = Math.max(1 - ramp(WIDE, NARROW, far), boggy); if (wide <= 0) return 0;
  reedChance.heart = ramp(0.02, 0.32, bed) * holds;
  return MOST * wide * ramp(-0.04, 0.10, bed) * Math.min(1, 1.3 * holds);
}
reedChance.heart = 0;

const f = (x) => { const s = String(+x); return /[.e]/.test(s) ? s : s + '.0'; };
export const REED_WGSL = /* wgsl */`
// (x: the chance; y: how deep in the bed. streamBeside: the least there is to the water's
// edge so many metres to one side or the other, across the stream; from whoever has the ground.
// rock: how much of it that is, or below zero how much of a swamp)
fn reedChance(d: vec3f, river: f32, rel: f32, fall: f32, rock: f32, moist: f32, high: f32) -> vec2f {
  let boggy = saturate(-rock); let deep = mix(${f(DEEP)}, ${f(POOLS)}, boggy);
  if (!(river > ${f(OUT)} && river < ${f(BACK)} && rel > deep && rel < ${f(DRY)})) { return vec2f(0.0); }
  let flood = ${f(FLOOD[0])} + ${f(FLOOD[1])} * clamp(river, 0.0, ${f(FLOOD[2])});
  let bar = (1.0 - ramp(-0.10, 0.16, rel - flood)) * (1.0 - ramp(0.15, 0.31, (rel + 0.018) / (max(river, 0.0) + 0.15))) * ramp(-0.4, 0.3, river);
  let holds = ramp(${f(OUT)}, ${f(OUT + 0.9)}, river) * (1.0 - ramp(${f(BACK - 2.2)}, ${f(BACK)}, river)) * ramp(deep, deep + 0.25, rel) * (1.0 - ramp(${f(DRY - 0.35)}, ${f(DRY)}, rel))
    * (1.0 - 0.94 * bar) * (1.0 - ramp(${f(SLOW)}, ${f(FAST)}, fall)) * (1.0 - ramp(0.25, 0.60, rock)) * ramp(-0.42, -0.10, moist) * (1.0 - ramp(0.40, 0.58, high));
  if (holds < 0.02) { return vec2f(0.0); }
  let bed = 0.50 * noise(1u, d * (world.R / ${f(WAVES[0])}) + vec3f(-9.4, 27.1, 3.6)) + 0.62 * noise(2u, d.yzx * (world.R / ${f(WAVES[1])}) + vec3f(14.2, -31.0, 8.8));
  if (bed <= -0.04) { return vec2f(0.0); }
  let wide = max(1.0 - ramp(${f(WIDE)}, ${f(NARROW)}, streamBeside(d, ${f(ACROSS)})), boggy);
  return vec2f(${f(MOST)} * wide * ramp(-0.04, 0.10, bed) * min(1.0, 1.3 * holds), ramp(0.02, 0.32, bed) * holds);
}
`;
