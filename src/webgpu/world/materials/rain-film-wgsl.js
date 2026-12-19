// A field of expanding capillary waves in surface metres. The neighbouring
// tiles have overlapping tails; attenuation at the footprint limit stops
// subpixel rings turning into white noise in a tracking shot.
export const rainFilmWGSL = /* wgsl */`
fn rainWave(p: vec2f, age: f32, flux: f32) -> vec2f {
  let q = p * 3.2;
  let baseCell = floor(q);
  var slope = vec2f(0.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let id = baseCell + vec2f(f32(x), f32(y));
      let h = fract(vec3f(id.xyx) * vec3f(0.1137,0.1319,0.1073));
      let k = h + dot(h, h.yzx + vec3f(23.59));
      let seed = fract((k.xxy + k.yzz) * k.zyx);
      let t = fract(age * (1.45 + seed.x * 0.81) + seed.z);
      let r = q - id - (seed.xy * 0.78 + 0.11);
      let d = length(r);
      let front = 0.73 * t - d;
      let envelope = smoothstep(-0.06,0.0,front) * (1.0 - smoothstep(0.0,0.24,front));
      slope += r / max(0.04,d) * sin(57.0 * front) * envelope * (1.0 - t) * (1.0 - t);
    }
  }
  return slope * (0.27 * flux);
}
`;
