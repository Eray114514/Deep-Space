import { COVER_WAVES } from '../../terrain-detail-frame.js';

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
}`;
