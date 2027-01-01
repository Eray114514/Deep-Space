// The snow on a tree: how much of it a tree has where it stands, and which parts of
// its boughs that whitens. A mesh, its leaves, a picture and the voxels of one tree all
// ask here, so that nothing of it is whiter at one distance than at the next.

import { BELTS_WGSL } from '../../../climate-belts.js';

/** [height of the snow line, one over the breadth of its hem, latitude of the polar cap, 1 where there is snow] for uTreeSnow. */
export function treeSnowOf(planet) {
  const { snow, snowLine, capLat } = planet.pal ?? {};
  return planet.landform && snow && snowLine < 1e8 ? [snowLine, 1 / (planet.hAmp * 0.1), capLat || 9, 1] : [1e9, 0, 9, 0];
}

export const BOUGH_SNOW_WGSL = /* wgsl */`${BELTS_WGSL}
const SNOW_ALBEDO = vec3f(0.74, 0.79, 0.86);
// how much of it the tree rooted there has, 0 to 1 (planet frame)
fn boughSnow(root: vec3f, rand: f32) -> f32 {
  if (U.uTreeSnow.w <= 0.0) { return 0.0; }
  let far = length(root); let lat = beltAt(U.uTreeBelts, root / far);
  let line = U.uTreeSnow.x * (1.0 - 0.65 * smoothstep(0.45, 0.95, lat) - 0.33 * smoothstep(0.88, 0.99, lat));
  let p = root * 0.0031; let fold = sin(p + p.yzx * 0.64 + sin(p.zxy * 1.83)); let lee = dot(fold, vec3f(0.32, 0.42, 0.26));
  let lies = max(smoothstep(-0.20, 0.50, (far - U.uTreeOrigin.w - line) * U.uTreeSnow.y + 0.16 * lee), smoothstep(U.uTreeSnow.z, U.uTreeSnow.z + 0.05, lat + 0.012 * lee));
  return lies * saturate(0.80 + 0.22 * lee + 0.34 * (fract(rand * 17.31) - 0.5));
}
// What of a surface it covers: facing the sky by upK (half of it where it stands upright), so far out
// in the crown; lump from 0 to 1 tells one tuft from the next. above: whether the upper side of a
// bough is looked at (1) or its underside (0), which stays dark.
// (on the picture of a sprig it lies along the rib, and the tips stand out of it)
fn onSprig(at: vec2f, lot: f32) -> f32 {
  let q = fract(at); let side = abs(q.x - 0.5) + 0.035 * sin(q.y * 21.0 + 40.0 * lot);
  return 0.55 * lot + 0.45 * (1.0 - smoothstep(0.14, 0.40, side)) * (1.0 - 0.8 * smoothstep(0.62, 0.95, q.y));
}
// What is buried of a stem's foot, in metres: the snow stands against the bole and hides where its roots part.
fn footUnder(snow: f32, across: vec2f, high: f32) -> f32 {
  return snow * (0.22 + 0.9 * smoothstep(0.28, 0.9, length(across)) * (1.0 - smoothstep(0.1, 1.1, high)));
}
fn snowLies(much: f32, upK: f32, open: f32, lump: f32, leaf: f32, above: f32) -> f32 {
  let reach = select(upK + 0.10 * (lump - 0.5) - 0.22, 0.10 + 0.58 * upK + 0.16 * open + 0.34 * lump, leaf > 0.5);
  let edge = mix(1.12, 0.41, much);
  return smoothstep(edge, edge + 0.22, reach) * smoothstep(0.0, 0.12, much) * select(1.0, above, leaf > 0.5);
}
// (where a whole crown is one surface: how much of the upper sides is seen of it, by how high the eye is over it)
fn boughsSeen(toEye: vec3f, up: vec3f) -> f32 { return mix(0.36, 0.72, smoothstep(-0.7, 0.6, dot(toEye, up))); }
`;
