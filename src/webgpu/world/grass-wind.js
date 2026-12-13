// Same gust field for individual scatter vertices and GPU meadow patches.
// The wind direction, strength, foot pressure and flex still apply per blade.
export const GUST_WGSL = /* wgsl */`
fn gustAt(ph: f32, time: f32, phase: vec4f, flutter: f32, gust: f32) -> vec2f {
  let envelope = 1.0 + gust * (0.52 + 0.48 * sin(time * 0.23 + ph * 0.11 + phase.w));
  let along = (0.56 * sin(time * 0.82 + ph + phase.x)
    + 0.29 * sin(time * 1.9 + ph * 1.67 + phase.y)
    + 0.08 * sin(time * 7.6 + ph * 2.31 + flutter)) * envelope;
  return vec2f(along, 0.13 * sin(time * 3.4 + ph * 0.73 + phase.z) * envelope);
}
`;
