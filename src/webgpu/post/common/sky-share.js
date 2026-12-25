// A lit pixel is the sum of what the sun sent it and what the sky did, and the
// passes that come after see only the sum. Hollows, though, are dark because
// they see little of the sky: the sun that falls into one is as strong as ever.
// The surface buffer has each pixel's normal and albedo, and the light buffer
// the sky they stood under, which give the sky's part back.
//
// The pass that includes this declares tSurface, tSurfaceDepth and lights
// (surface-light.js).
import { LIGHT_STRUCTS_WGSL } from '../../world/light-layout.js';
import { ROOFED, surfaceCodec } from '../../world/lighting-surface.js';

export const SKY_SHARE_WGSL = surfaceCodec + LIGHT_STRUCTS_WGSL + /* wgsl */`
fn skyIrradiance(n: vec3f) -> vec3f {
  var e = lights.ambientLightColor;
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    let sky = lights.hemisphereLights[i];
    let up = dot(n, sky.direction);
    e += max(vec3f(0.0), mix(sky.groundColor, sky.skyColor, 0.5 * up + 0.5)
      + sky.horizon * (1.0 - up * up) + sky.solar * dot(n, sky.azimuth));
  }
  return e;
}
struct SkyPart {
  light: vec3f,    // of the pixel's radiance, what came from the sky
  albedo: vec3f,
  normal: vec3f,   // in view space
  known: f32,      // how much of the pixel has a surface on record
  polish: vec2f,   // roughness and metalness
  roofed: bool,    // of a room, with lamps of its own
}
fn skyPart(light: vec3f, xy: vec2i, depth: f32) -> SkyPart {
  let texel = textureLoad(tSurface, xy, 0).xy;
  let recorded = textureLoad(tSurfaceDepth, xy, 0).x;
  let material = unpack4x8unorm(texel.x);
  var colour = unpack4x8unorm(texel.y);
  // (a mirror of water keeps its own colour in half of that: packWater in terrain-wgsl.js)
  if (abs(material.w * 255.0 - 1.0) < 0.5) { colour = vec4f(vec3f(vec3u(texel.y, texel.y >> 4u, texel.y >> 8u) & vec3u(15u)) / 15.0, colour.a); }
  var part: SkyPart;
  // (what was drawn over a surface since has none on record)
  part.known = select(0.0, colour.a, recorded > 0.0 && recorded >= depth * 0.99999);
  part.normal = octDecode(material.xy);
  part.polish = material.zw;
  part.albedo = colour.rgb * colour.rgb * (1.0 - material.w);
  part.roofed = (texel.y >> 24u) == ${ROOFED}u;
  if (part.roofed) { part.albedo = vec3f(0.0); }
  part.light = min(light, skyIrradiance(part.normal) * part.albedo * 0.3183098862);
  return part;
}
// The most that the suns can have given to a surface, through a leaf or as a
// glint too. What is over it mirrors the sky or shines of itself, and goes on
// doing so when something comes before the sun.
fn mostOfSun(part: SkyPart, toEye: vec3f) -> vec3f {
  if (part.roofed) { return vec3f(0.0); }
  let sharp = 2.0 / max(pow(part.polish.x, 4.0), 1e-4);
  let bright = mix(0.04, 1.0, part.polish.y) * 0.125 * (sharp + 2.0);
  // Leaves let light through and are lit round the edge. Water, paint and metal
  // are not, and much of what they show is the sky. (Paint wears as rough as a leaf
  // in patches: what was made is marked, lighting-surface.js.)
  let green = (part.albedo.g - max(part.albedo.r, part.albedo.b)) / max(part.albedo.g, 1e-4);
  let made = part.polish.y * 255.0 > 1.5;
  let leaf = select(max(smoothstep(0.45, 0.65, part.polish.x), smoothstep(0.22, 0.35, green)), 0.0, made);
  // (water is marked as such, lighting-surface.js: its glitter has met the clouds)
  let water = abs(part.polish.y * 255.0 - 1.0) < 0.5;
  var most = vec3f(0.0);
  for (var i = 0u; i < min(lights.numDirectionalLights, 2u); i++) {
    let sun = lights.directionalLights[i];
    let glint = pow(saturate(dot(part.normal, normalize(sun.direction + toEye))), sharp);
    let facing = dot(part.normal, sun.direction);
    most += sun.color * select(part.albedo * mix(0.32 * saturate(facing), 1.0 + 0.5 * facing, leaf) + 0.004 + bright * glint,
      part.albedo * 0.32 * saturate(facing), water);
  }
  return most;
}
`;
