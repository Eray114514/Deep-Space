// How water that is drawn with the land goes on record, for what stands on the screen
// to be mirrored in it (unpackMirror and givenToWater in post/reflection-wgsl.js).
export const MIRROR_RECORD_WGSL = /* wgsl */`
// The sky it mirrors, and how much of that is not hidden behind the land. Told in sixty-odd
// steps, which on dark still water show as the lines of a map: each pixel (at) rounds its own way.
fn packMirror(sky: vec3f, share: f32, at: vec2f) -> u32 {
  let k = clamp(ceil(4.0 * log2(max(max(sky.r, max(sky.g, sky.b)), 1e-4))) + 48.0, 0.0, 63.0);
  let g = fract(52.9829189 * fract(dot(floor(at), vec2f(0.06711056, 0.00583715)))); let q = min(vec3u(floor(clamp(sky * exp2((48.0 - k) * 0.25), vec3f(0.0), vec3f(1.0)) * 63.0 + fract(vec3f(g, g + 0.38, g + 0.71)))), vec3u(63u)); return q.r | (q.g << 6u) | (q.b << 12u) | (u32(k) << 18u) | (u32(round(sqrt(saturate(share)) * 255.0)) << 24u);
}
// Its own colour, and beside the sky all that it was given for a mirror (givenToWater).
fn packWater(own: vec3f, rest: vec3f, sky: vec3f) -> u32 {
  let a = vec3u(round(sqrt(clamp(own, vec3f(0.0), vec3f(1.0))) * 15.0)); let peak = max(max(sky.r, max(sky.g, sky.b)), 1e-4);
  return a.r | (a.g << 4u) | (a.b << 8u) | (u32(round(sqrt(saturate(rest.g / peak)) * 255.0)) << 12u)
    | (u32(round(saturate((rest.r / max(rest.g, 1e-5) - 0.4) / 1.2) * 15.0)) << 20u) | 0xff000000u;
}
`;
