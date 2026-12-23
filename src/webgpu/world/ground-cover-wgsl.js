import { COVER_WAVES } from '../../terrain-detail-frame.js';
import { SWARDS } from '../../vegetation/procgen/meadow.js';
import { PLUME_SWARD_WGSL } from './plume-sward-wgsl.js';

// The same low-frequency pattern at the soil sample and at each nearby
// patch root. Small values favour runners, large ones expose roots and straw.
export const GROUND_COVER_WGSL = /* wgsl */`
fn coverAngles(p: vec3f, phase: vec4f) -> vec4f {
  return phase + vec4f(${COVER_WAVES.map(v => 'dot(p, vec3f(' + v.join(', ') + '))').join(',\n    ')});
}

// Interpolate the eight corners of a periodic 3D lattice. Groups of plants
// pick independent corners rather than following parallel waves.
fn meadowHash(key: vec4u) -> vec4f {
  var h = (key ^ (key >> vec4u(16))) * 0x7feb352du;
  h = (h ^ (h >> vec4u(15))) * 0x846ca68bu;
  return vec4f(h >> vec4u(8)) / 16777216.0 - 0.5;
}
fn meadowNoise(p: vec3f, size: vec3u) -> f32 {
  let x = fract(p) * vec3f(size);
  let a = vec3u(x) & (size - 1u);
  let b = (a + 1u) & (size - 1u);
  let f = fract(x);
  let w = f * f * (3.0 - 2.0 * f);
  let xy = vec4u(a.x, b.x, a.x, b.x) + 256u * vec4u(a.yy, b.yy);
  let z = mix(meadowHash(xy + 65536u * a.z), meadowHash(xy + 65536u * b.z), w.z);
  let y = mix(z.xy, z.zw, w.y);
  return mix(y.x, y.y, w.x);
}
fn meadowCoords(p: vec3f, phase: vec4f, turns: f32) -> vec4f {
  let cycles = (vec4u(u32(turns)) >> vec4u(0, 6, 12, 18)) & vec4u(63);
  return (coverAngles(p, phase) * 0.15915494309 + vec4f(cycles)) / 64.0;
}
// Patches of a few metres, of one or two, and of a stride. (Sines of these
// projections did it once, and laid the bare places of dry country in rows.)
fn groundWear(p: vec3f, phase: vec4f, turns: f32) -> f32 {
  let q = meadowCoords(p, phase, turns);
  return 0.5 + 0.68 * meadowNoise(q.xyz, vec3u(32, 32, 16)) + 0.66 * meadowNoise(q.yzx, vec3u(64, 64, 64))
    + 0.36 * meadowNoise(q.zwy, vec3u(128, 128, 128));
}
// Broad fronts move through the planted field and the terrain canopy at
// the same speed. Integer harmonics keep both independent origins seamless.
fn meadowWave(q: vec4f, time: f32) -> f32 {
  let a = q * 6.28318530718;
  let curl = sin(a.w + a.x - time * 0.34);
  return 0.64 * sin(5.0 * a.x + a.y + 1.4 * curl - time * 0.78)
       + 0.36 * sin(7.0 * a.x - 2.0 * a.z + curl - time * 1.21);
}
// RGB is the local reflectance multiplier. W is the resting lean.
fn meadowStand(q: vec4f, footprint: f32) -> vec4f {
  let bank = meadowNoise(q.xyz, vec3u(8, 4, 4));
  var tuft = 0.0;
  var fine = 0.0;
  if (footprint < 7.0) {
    tuft = meadowNoise(q.ywz + bank * vec3f(0.055, 0.09, -0.07), vec3u(16, 8, 16))
      * (1.0 - smoothstep(1.6, 7.0, footprint));
    if (footprint < 1.8) {
      fine = meadowNoise(q.zxw + tuft * 0.036, vec3u(64, 128, 32))
        * (1.0 - smoothstep(0.25, 1.8, footprint));
    }
  }
  let pale = smoothstep(-0.15, 0.54, bank + 0.58 * tuft + 0.37 * fine);
  let growth = tuft * 0.62 + fine * 0.78;
  let tint = mix(vec3f(0.82, 0.94, 0.97), vec3f(1.48, 1.19, 0.75), pale) * (1.0 + growth);
  return vec4f(tint, 0.32 * tuft + 0.24 * fine - 0.16 * bank);
}

// ---- which sort of grass holds a place ----
// Grasses do not grow mixed plant by plant: a sort holds a stand of some paces
// or some tens of them, with a border. The planted field and the ground beyond
// it both ask here, so the stands are the same from the air as underfoot.
const SORTS = ${SWARDS.length}u;
const SWARD_TONE = array<vec3f, SORTS>(${SWARDS.map((sort) => `vec3f(${sort.tone.join(', ')})`).join(', ')});
const SWARD_RISE = array<f32, SORTS>(${SWARDS.map((sort) => sort.rise.toFixed(3)).join(', ')});
// How much of a country each has (c: how dry, how wet and how high it lies).
fn swardShares(c: vec3f) -> array<f32, SORTS> {
  let heather = 0.50 * c.z * c.z; let moor = 0.42 * c.z; var left = 1.0 - heather - moor;
  let sedge = left * 0.70 * c.y; left -= sedge;
  let bunch = left * 0.74 * c.x * (1.0 - c.y); left -= bunch;
  let fescue = left * (0.26 + 0.30 * c.x);
  return array<f32, SORTS>(left - fescue, fescue, bunch, sedge, moor, heather);
}
fn swardMean(c: vec3f) -> vec4f {
  let shares = swardShares(c); var sum = vec4f(0.0);
  for (var k = 0u; k < SORTS; k++) { sum += shares[k] * vec4f(SWARD_TONE[k], SWARD_RISE[k]); }
  return sum;
}
// The lattice noise above with its slope, by the turns of the three waves it was given.
fn meadowSlope(p: vec3f, size: vec3u) -> vec4f {
  let x = fract(p) * vec3f(size); let a = vec3u(x) & (size - 1u); let b = (a + 1u) & (size - 1u);
  let f = fract(x); let w = f * f * (3.0 - 2.0 * f); let dw = 6.0 * f * (1.0 - f) * vec3f(size);
  let xy = vec4u(a.x, b.x, a.x, b.x) + 256u * vec4u(a.yy, b.yy);
  let lo = meadowHash(xy + 65536u * a.z); let hi = meadowHash(xy + 65536u * b.z);
  let z = mix(lo, hi, w.z); let y = mix(z.xy, z.zw, w.y); let up = mix(hi.xy - lo.xy, hi.zw - lo.zw, w.y);
  return vec4f(vec3f(y.y - y.x, mix(z.z - z.x, z.w - z.y, w.x), mix(up.x, up.y, w.x)) * dw, mix(y.x, y.y, w.x));
}
// (turns of the slow waves to the metre)
const COVER_TURN = array<vec3f, 4>(${COVER_WAVES.map((v) => `vec3f(${v.map((x) => (x / (128 * Math.PI)).toFixed(9)).join(', ')})`).join(', ')});
fn coverSlope(g: vec3f, a: vec3f, b: vec3f, c: vec3f) -> vec3f { return g.x * a + g.y * b + g.z * c; }

struct Stand {
  sort: u32, other: u32,   // whose place it is, and whose is next to it
  edge: f32,               // metres to where that one begins
  way: vec3f,              // and the way in from there, a unit long
}
// Three fields, and one that frays the borders. Each has two sorts at its two
// ends; the sort that stands out most, weighed by how much of the country is
// its own, has the place.
fn standAt(q: vec4f, c: vec3f) -> Stand {
  let one = meadowSlope(q.xyz, vec3u(8, 4, 4)); let two = meadowSlope(q.yzw + 0.37, vec3u(4, 4, 2)); let three = meadowSlope(q.xzw + 0.71, vec3u(8, 4, 2)); let fray = meadowSlope(q.xyz + 0.13, vec3u(32, 16, 16));
  let ways = array<vec4f, 4>(vec4f(coverSlope(one.xyz, COVER_TURN[0], COVER_TURN[1], COVER_TURN[2]), one.w), vec4f(coverSlope(two.xyz, COVER_TURN[1], COVER_TURN[2], COVER_TURN[3]), two.w),
    vec4f(coverSlope(three.xyz, COVER_TURN[0], COVER_TURN[2], COVER_TURN[3]), three.w), vec4f(coverSlope(fray.xyz, COVER_TURN[0], COVER_TURN[1], COVER_TURN[2]), fray.w));
  let shares = swardShares(c);
  var out = Stand(0u, 0u, 1e3, vec3f(0.0)); var best = vec4f(vec3f(0.0), -1e9); var next = best;
  for (var k = 0u; k < SORTS; k++) {
    let side = select(1.0, -1.0, (k & 1u) == 1u);
    var score = side * (6.9 * ways[k >> 1u] + 1.9 * ways[3]); score.w += log(shares[k] + 1e-5);
    if (score.w > best.w) { next = best; out.other = out.sort; best = score; out.sort = k; } else if (score.w > next.w) { next = score; out.other = k; }
  }
  let slope = best.xyz - next.xyz; let steep = max(length(slope), 1e-4);
  out.edge = (best.w - next.w) / steep; out.way = slope / steep;
  return out;
}${PLUME_SWARD_WGSL}`;
