// Stone on the ground (src/rock-field.js, src/cliff-field.js): the scan's own
// maps, the grain of the bedrock under them once those run out of texels, and
// what the weather has laid on top: snow, moss, blown sand and dust, and the
// soil the stone is bedded in.
//
// A scan ends at its own outline and knows nothing of where it was put. What
// ties it to the place comes with each instance, in the four lanes an affine
// matrix leaves free (src/rock-cover.js packs them): how much of it is still
// missing, the colour of the ground there, what lies on it, and the plane of
// that ground through it. The covers use the scans the ground itself is drawn
// with, so moss on a boulder is the moss beside it.
import * as THREE from 'three/webgpu';
import { worldMaterialPort } from '../../registry.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { TANGENT_FRAME_WGSL } from '../standard-wgsl.js';
import { lightIsolation } from '../../../vegetation/woodland-view.js';
import { rockCountry, GRAIN_LAYER, SOIL_LAYER, SNOW_LAYER, MOSS_LAYER } from '../../../rock-cover.js';
import { FAR_TINT_WGSL } from '../../../rock-lanes.js';
import { FURTHEST, HAND, LOST } from '../../../rock-reach.js';

const LAYOUT = [
  ['diffuse', 'vec3f'], ['roughness', 'f32'],
  ['uMean', 'vec3f'], ['uHeight', 'f32'],
  ['uSnow', 'vec3f'], ['uReady', 'f32'],
  ['uMoss', 'vec3f'], ['uGrain', 'f32'],
  ['uGrainMean', 'vec3f'], ['uFlat', 'f32'],
  ['uSoilMean', 'vec3f'], ['uCliff', 'f32'],
  ['uSnowMean', 'vec3f'], ['uMossMean', 'vec3f'],
  ['normalScale', 'vec2f'], ['uvScale', 'vec2f'],
  ['uSpan', 'vec2f'], ['uHandBlocks', 'f32'], ['uLost', 'f32'],
  ['uHand', 'vec4f'], ['uNow', 'f32'], ['uDust', 'f32'],
];
const TEXTURES = [
  { binding: 1, uniform: 'map', sampler: { binding: 2 } },
  { binding: 3, uniform: 'normalMap', sampler: { binding: 4 } },
  { binding: 5, uniform: 'roughnessMap', sampler: { binding: 6 } },
  { binding: 7, uniform: 'uNearColor', kind: 'array', sampler: { binding: 8 } },
  { binding: 9, uniform: 'uNearDetail', kind: 'array', sampler: { binding: 10 } },
];

const shader = (vertexColors) => THREE_LIGHTING_WGSL + /* wgsl */`
struct RockUniforms {
  ${LAYOUT.map(([name, type]) => name + ': ' + type + ',').join('\n  ')}
}
@group(2) @binding(0) var<uniform> U: RockUniforms;
@group(2) @binding(1) var map: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;
@group(2) @binding(3) var normalMap: texture_2d<f32>;
@group(2) @binding(4) var normalMapSampler: sampler;
@group(2) @binding(5) var roughnessMap: texture_2d<f32>;
@group(2) @binding(6) var roughnessMapSampler: sampler;
@group(2) @binding(7) var uNearColor: texture_2d_array<f32>;
@group(2) @binding(8) var uNearColorSampler: sampler;
@group(2) @binding(9) var uNearDetail: texture_2d_array<f32>;
@group(2) @binding(10) var uNearDetailSampler: sampler;
${TANGENT_FRAME_WGSL}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vColor: vec4f,                        // a: metres above the ground
  @location(5) vUv: vec2f,
  @location(6) vMetres: vec3f,                       // in the stone's own frame
  @location(7) vFacet: vec3f,
  @location(8) @interpolate(flat) vAxisX: vec3f,     // that frame, seen from the eye
  @location(9) @interpolate(flat) vAxisY: vec3f,
  @location(10) @interpolate(flat) vAxisZ: vec3f,
  @location(11) @interpolate(flat) vSoil: vec4f,     // a: how tall the stone stands
  @location(12) @interpolate(flat) vCover: vec4f,    // snow, moss, dust, share missing
  @location(13) vBeside: vec4f,                      // the ground this side looks at, in the light's frame
}

// src/rock-lanes.js packs these: whole numbers a float32 holds exactly.
${FAR_TINT_WGSL}
fn soilOf(lane: f32) -> vec3f {
  let bits = u32(lane);
  let c = vec3f(f32(bits >> 16u), f32((bits >> 8u) & 255u), f32(bits & 255u)) / 255.0;
  return c * c;
}
fn coverOf(lane: f32) -> vec3f {
  let bits = u32(lane);
  return vec3f(f32(bits >> 12u), f32((bits >> 6u) & 63u), f32(bits & 63u)) / 63.0;
}
fn groundOf(lane: f32) -> vec3f {
  let bits = u32(max(lane - 1.0, 0.0));
  return vec3f(f32(bits >> 14u) / 1023.0, (f32((bits >> 7u) & 127u) - 63.0) * 0.02, (f32(bits & 127u) - 63.0) * 0.02);
}

// The ground far off is drawn too coarsely to hold a small thing on it. It is
// drawn a little nearer to the eye, as much smaller (as the shrubs are).
fn nearer(away: f32) -> f32 {
  return 1.0 - 0.02 * smoothstep(70.0, 220.0, away) * f32(U.uCliff < 0.5 && frame.isOrthographic < 0.5);
}

// Out of the picture, but at the place in it where it would have been: in the
// frame a stone comes in, its motion is measured from there (temporal-material.js).
fn absent(at: vec4f) -> vec4f {
  let clip = frame.projectionMatrix * (object.modelViewMatrix * at);
  return vec4f(clip.xy, -clip.w, clip.w);
}

// Where a point of the ring about a stone comes to lie on the ground, in the
// stone's own frame: the shadow of the ellipsoid that fills its box. For the
// stones that are too small on the screen for the shadow map (farForm in
// src/rock-distance.js). Its last number is nothing where there is none.
fn stoneShadow(reach: vec3f, middle: vec3f, turn: f32, axes: mat3x3f, ground: vec3f, tall: f32) -> vec4f {
  if (lights.numDirectionalLights == 0u) { return vec4f(0.0); }
  let view = object.modelViewMatrix;
  let sunward = lights.directionalLights[0].direction * mat3x3f(view[0].xyz, view[1].xyz, view[2].xyz) * axes;
  let climb = sunward.y - dot(ground.yz, sunward.xz);
  if (climb < 0.05) { return vec4f(0.0); }
  let through = normalize(sunward / reach);
  let a = normalize(cross(through, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(through.y) > 0.9)));
  let rim = (cos(turn) * a + sin(turn) * cross(through, a)) * reach + middle;
  let above = max(rim.y - ground.x * tall - dot(ground.yz, rim.xz), 0.0);
  var foot = rim - sunward * min(above / climb, 7.0 * tall);
  foot.y = ground.x * tall + dot(ground.yz, foot.xz) + 0.03 * tall;
  return vec4f(foot, 1.0);
}

fn stoneVertex(position: vec3f, normal: vec3f, m: mat4x4f, color: vec3f, own: vec3f, uv: vec2f) -> VOut {
  var out: VOut;
  let away = length((object.modelViewMatrix * vec4f(m[3].xyz, 1.0)).xyz);
  var tint = color;
  var missing = m[0].w;
  var gone = false;
  // A stone beyond the walker's own (src/rock-horizon.js). It goes when one of
  // those has come in at its place, and at the far edge as it falls under a pixel.
  if (m[0].w < 0.0) {
    let sight = -m[0].w;
    let kin = u32(color.z) & 7u;
    let hand = min(${HAND}.0 * sight, select(U.uHandBlocks, U.uHand[min(kin, 3u)], kin < 4u));
    var furthest = array<f32, ${FURTHEST.length}>(${FURTHEST.map((v) => (0.96 * v).toFixed(1)).join(', ')});
    let rim = U.uLost * min(sight, furthest[min(kin, ${FURTHEST.length - 1}u)] / ${LOST}.0);
    tint = farTint(color.x, color.z);
    // (on open regolith, as the walker's own do: rock-field.js)
    if (kin != 2u) { tint *= 1.0 + U.uDust * smoothstep(36.0, 235.0, away / sight); }
    missing = max(smoothstep(0.72 * rim, rim, away), 1.0 - smoothstep(0.0, 0.7, U.uNow - color.y));
    gone = away < hand || missing > 0.98;
    if (gone && uv.x > -50.0) { out.position = absent(vec4f((m * vec4f(position, 1.0)).xyz, 1.0)); return out; }
  }
  if (m[3].w == 0.0) { out.position = vec4f(0.0, 0.0, -1.0, 1.0); return out; }
  let im = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
  let size = vec3f(length(im[0]), length(im[1]), length(im[2]));
  let axes = mat3x3f(im[0] / size.x, im[1] / size.y, im[2] / size.z);
  if (uv.x < -50.0) {
    let tall = U.uHeight * size.y;
    let foot = stoneShadow(position * size, normal * size, uv.y, axes, groundOf(m[3].w), tall);
    if (foot.w == 0.0) { out.position = vec4f(0.0, 0.0, -1.0, 1.0); return out; }
    let place = vec4f(m[3].xyz + axes * foot.xyz, 1.0);
    if (gone) { out.position = absent(place); return out; }
    let seen = object.modelViewMatrix * place;
    out.position = frame.projectionMatrix * vec4f(seen.xyz * nearer(away), 1.0);
    out.vViewPosition = -seen.xyz;
    out.vFogDepth = -seen.z;
    out.vUv = vec2f(-100.0);
    out.vAxisY = normalize(object.normalMatrix * axes[1]);
    out.vNormal = out.vAxisY;
    out.vSoil = vec4f(soilOf(m[1].w), tall);
    out.vCover = vec4f(0.0, 0.0, 0.0, missing);
    return out;
  }
  let facet = normalize(normal / size);
  let objectNormal = axes * facet;
  let metres = position * size;
  let cover = coverOf(m[2].w);
  let ground = groundOf(m[3].w);
  // A stone lies on the ground below it, a face stands on the hillside behind it.
  let wall = U.uCliff > 0.5;
  let tall = U.uHeight * select(size.y, size.z, wall);
  let level = select(ground.x, ground.x * 2.0 - 1.0, wall) * tall + dot(ground.yz, select(metres.xz, metres.xy, wall));
  // (a chip of the woodland floor, laid there by a plain matrix, knows no ground)
  let above = select(9.0, (select(metres.y, metres.z, wall) - level) * inverseSqrt(1.0 + dot(ground.yz, ground.yz)), m[1].w > 0.5);
  // Snow has a thickness. It rounds the crown it lies on and hangs a little
  // over the edge; paint alone leaves the stone as sharp as in summer.
  let lies = cover.x * smoothstep(0.42, 0.86, facet.y) * min(0.16, tall * 0.11) * (1.0 - U.uCliff);
  // A patch of rubble, or of snow with rocks in it, ends where the scanner
  // stopped. Let it go under towards there, raggedly, no two alike.
  var under = 0.0;
  if (U.uSpan.x > 0.0) {
    let ragged = stoneNoise(vec3f(position.xz * 2.1, 9.0 * m[0].x / size.x + 5.0 * m[0].z / size.x)) - 0.5;
    under = smoothstep(mix(0.62, 0.3, U.uFlat), 1.0, length(position.xz / U.uSpan) + ragged * mix(0.3, 0.9, U.uFlat)) * tall * mix(0.45, 1.1, U.uFlat);
  }
  let transformed = (m * vec4f(position, 1.0)).xyz + axes[1] * (lies - under);
  out.vColor = vec4f(tint * own, above + lies - under);
  out.vUv = uv * U.uvScale;
  out.vMetres = metres;
  out.vFacet = facet;
  out.vAxisX = normalize(object.normalMatrix * axes[0]);
  out.vAxisY = normalize(object.normalMatrix * axes[1]);
  out.vAxisZ = normalize(object.normalMatrix * axes[2]);
  out.vSoil = vec4f(soilOf(m[1].w), tall);
  out.vCover = vec4f(cover, missing);
  let transformedNormal = object.normalMatrix * objectNormal;
  out.vNormal = normalize(transformedNormal);
  let mvPosition = object.modelViewMatrix * vec4f(transformed, 1.0);
  out.position = frame.projectionMatrix * vec4f(mvPosition.xyz * nearer(away), 1.0);
  out.vViewPosition = -mvPosition.xyz;
  let worldPosition = object.modelMatrix * vec4f(transformed, 1.0);
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    // A small stone is hardly wider than the shadow map can tell, and would lie
    // in its own shadow all over. It asks for the light that comes in above it.
    let sunward = transformDirectionByInverseViewMatrix(lights.directionalLights[0].direction, frame.viewMatrix)
      * ((1.0 - smoothstep(0.25, 0.7, tall)) * (1.6 * tall + 0.12) * f32(U.uCliff < 0.5));
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * (shadowWorldPosition + vec4f(sunward, 0.0));
    // (past the shadow of the stone itself, a hand above the soil)
    let crown = transformNormalByInverseViewMatrix(out.vAxisY, frame.viewMatrix);
    let outward = shadowWorldNormal - crown * dot(shadowWorldNormal, crown);
    out.vBeside = lights.directionalShadowMatrix[0] * (worldPosition + vec4f(outward * (0.5 + 1.7 * tall) - crown * (min(max(above, 0.0), tall) - 0.1), 0.0));
  }
  out.vFogDepth = -mvPosition.z;
  return out;
}

const STILL = mat4x4f(vec4f(1.0, 0.0, 0.0, 0.0), vec4f(0.0, 1.0, 0.0, 0.0), vec4f(0.0, 0.0, 1.0, 0.0), vec4f(0.0, 0.0, 0.0, 1.0));
${(() => {
    const tint = vertexColors ? ', @location(2) tint: vec3f' : '', first = 2 + Number(vertexColors);
    const inputs = `@location(0) p: vec3f, @location(1) n: vec3f${tint}, @location(${first}) uv: vec2f`;
    const matrix = [0, 1, 2, 3].map((i) => `@location(${first + 1 + i}) c${i}: vec4f`).join(', ');
    const own = vertexColors ? 'tint' : 'vec3f(1.0)';
    return `@vertex fn vs(${inputs}) -> VOut { return stoneVertex(p, n, STILL, vec3f(1.0), ${own}, uv); }
@vertex fn vsInstanced(${inputs}, ${matrix}) -> VOut { return stoneVertex(p, n, mat4x4f(c0, c1, c2, c3), vec3f(1.0), ${own}, uv); }
@vertex fn vsInstancedColor(${inputs}, ${matrix}, @location(${first + 5}) color: vec3f) -> VOut {
  return stoneVertex(p, n, mat4x4f(c0, c1, c2, c3), color, ${own}, uv);
}`;
  })()}

fn hash31(p: vec3f) -> f32 {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn stoneNoise(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash31(i), hash31(i + vec3f(1, 0, 0)), u.x), mix(hash31(i + vec3f(0, 1, 0)), hash31(i + vec3f(1, 1, 0)), u.x), u.y),
    mix(mix(hash31(i + vec3f(0, 0, 1)), hash31(i + vec3f(1, 0, 1)), u.x), mix(hash31(i + vec3f(0, 1, 1)), hash31(i + vec3f(1, 1, 1)), u.x), u.y), u.z);
}

// One of the ground's scans laid on the stone from its two most open sides.
struct Lay {
  colour: vec3f,
  height: f32,
  lean: vec3f,       // of its normal, in the stone's frame
  rough: f32,
  open: f32,         // what its own hollows leave of the sky
}
fn layOf(layer: i32, metres: vec3f, across: vec3f, dx: vec3f, dy: vec3f, repeats: f32) -> Lay {
  var out: Lay;
  var w = across;
  // the least of three adds a third of the cost and nothing one can see
  if (w.x <= w.y && w.x <= w.z) { w.x = 0.0; } else if (w.y <= w.z) { w.y = 0.0; } else { w.z = 0.0; }
  w /= w.x + w.y + w.z;
  for (var k = 0; k < 3; k++) {
    let share = w[k];
    if (share < 0.01) { continue; }
    var uv = metres.xy; var ux = dx.xy; var uy = dy.xy;
    if (k == 0) { uv = metres.zy; ux = dx.zy; uy = dy.zy; }
    if (k == 1) { uv = metres.xz; ux = dx.xz; uy = dy.xz; }
    uv = uv * repeats + f32(k) * vec2f(0.37, 0.61);
    let c = textureSampleGrad(uNearColor, uNearColorSampler, uv, layer, ux * repeats, uy * repeats);
    let d = textureSampleGrad(uNearDetail, uNearDetailSampler, uv, layer, ux * repeats, uy * repeats);
    let tilt = d.rg * 2.0 - 1.0;
    let slope = tilt / sqrt(max(1.0 - dot(tilt, tilt), 0.06)) * vec2f(1.0, -1.0);
    var lean = vec3f(slope, 0.0);
    if (k == 0) { lean = vec3f(0.0, slope.y, slope.x); }
    if (k == 1) { lean = vec3f(slope.x, 0.0, slope.y); }
    out.colour += c.rgb * share;
    out.height += c.a * share;
    out.lean += lean * share;
    out.rough += d.b * share;
    out.open += d.a * share;
  }
  return out;
}

// Broken stone is rough far below a texel: every point of it holds faces that
// look back at the sun. It is lit nearly evenly right up to its edge, where a
// smooth ball of the same colour falls off, which is what reads as plastic.
fn roughStone(normal: vec3f, light: vec3f, view: vec3f, dotNL: f32) -> f32 {
  let dotNV = saturate(dot(normal, view));
  let s = dot(light, view) - dotNL * dotNV;
  let t = select(1.0, max(max(dotNL, dotNV), 1e-3), s > 0.0);
  return 0.79 + 0.41 * s / t;
}
fn stoneLight(light: IncidentLight, view: vec3f, normal: vec3f, material: PhysicalMaterial, gloss: f32,
    reflected: ptr<function, ReflectedLight>) {
  let dotNL = saturate(dot(normal, light.direction));
  let irradiance = dotNL * light.color;
  (*reflected).directSpecular += irradiance * gloss
    * BRDF_GGX(light.direction, view, normal, material) * multiScatteringCompensation(material);
  (*reflected).directDiffuse += irradiance * diffuseBRDF(light.direction, view, material)
    * roughStone(normal, light.direction, view, dotNL);
}

@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  if (in.vCover.w > 0.0) {
    // the stationary grain the trees use (farflora-wgsl.js treeDither)
    let grain = fract(52.9829189 * fract(dot(floor(fragCoordGL(in.position)), vec2f(0.06711056, 0.00583715))));
    if (grain < in.vCover.w) { discard; }
  }
  let viewDist = length(in.vViewPosition);
  let snow = in.vCover.x;
  let above = in.vColor.a;
  let tall = in.vSoil.a;
  // A scan was photographed under a white sky: what lay deep in it is darker
  // in its colour than the stone there is, and here it will be shaded again.
  let scan = textureSample(map, mapSampler, in.vUv).rgb;
  var albedo = U.diffuse * in.vColor.rgb * U.uMean * pow(max(scan / U.uMean, vec3f(0.01)), vec3f(0.78));
  var rough = U.roughness * textureSample(roughnessMap, roughnessMapSampler, in.vUv).g;
  let smoothNormal = normalize(in.vNormal);
  let frameOf = getTangentFrame(-in.vViewPosition, smoothNormal, in.vUv);
  var bump = textureSample(normalMap, normalMapSampler, in.vUv).xyz * 2.0 - 1.0;
  bump = vec3f(bump.xy * U.normalScale, bump.z);
  var normal = normalize(frameOf * bump);

  let dx = dpdx(in.vMetres);
  let dy = dpdy(in.vMetres);
  let facet = normalize(in.vFacet);
  let across = pow(abs(facet), vec3f(4.0));
  // The sides by which a rock face goes back into its hill were never scanned:
  // its picture is only drawn out over them, and reads as the grain of wood.
  // Where a texel is that much longer than wide, broken rock stands in for it.
  if (U.uCliff > 0.5) {
    let ux = dpdx(in.vUv);
    let uy = dpdy(in.vUv);
    let u = dx * uy.y - dy * ux.y;
    let v = dy * ux.x - dx * uy.x;
    let sum = dot(u, u) + dot(v, v);
    let apart = length(vec2f(dot(u, u) - dot(v, v), 2.0 * dot(u, v)));
    let drawn = smoothstep(3.4, 8.0, (sum + apart) / max(sum - apart, 1e-4 * sum));
    if (drawn > 0.01) {
      let g = layOf(${GRAIN_LAYER}, in.vMetres, across, dx, dy, 0.14);
      let ratio = dot(clamp(g.colour / max(U.uGrainMean, vec3f(0.02)), vec3f(0.3), vec3f(2.2)), vec3f(0.3333));
      albedo = mix(albedo, U.diffuse * in.vColor.rgb * U.uMean * mix(1.0, ratio, 0.7 * U.uReady), drawn);
      rough = mix(rough, 0.9, drawn);
      normal = normalize(mix(normal, smoothNormal + (in.vAxisX * g.lean.x + in.vAxisY * g.lean.y + in.vAxisZ * g.lean.z) * U.uReady, drawn));
    }
  }

  // ---- the grain of the stone. A scan's own texels are half a centimetre
  // across on a boulder and several on a crag; past them it goes soft.
  let grainK = U.uReady * U.uGrain * (1.0 - smoothstep(9.0, 34.0, viewDist));
  var stand = 0.5;
  var open = 1.0;
  if (grainK > 0.004) {
    let g = layOf(${GRAIN_LAYER}, in.vMetres, across, dx, dy, 0.83);
    let ratio = clamp(g.colour / max(U.uGrainMean, vec3f(0.02)), vec3f(0.3), vec3f(2.2));
    albedo *= mix(vec3f(1.0), mix(vec3f(dot(ratio, vec3f(0.3333))), ratio, 0.5), 0.62 * grainK);
    normal = normalize(normal + (in.vAxisX * g.lean.x + in.vAxisY * g.lean.y + in.vAxisZ * g.lean.z) * (0.62 * grainK));
    rough = mix(rough, clamp(rough + (g.rough - 0.72) * 0.7, 0.05, 1.0), grainK);
    stand = mix(0.5, g.height, grainK);
    // (the hollows of the scan itself are dark already: these are the finer ones)
    open = mix(1.0, min(1.0, 0.3 + 0.8 * g.open), grainK);
  }

  // ---- what lies on it
  var up = in.vAxisY;
  if (lights.numHemisphereLights > 0u) { up = lights.hemisphereLights[0].direction; }
  let flatness = dot(normalize(mix(smoothNormal, normal, 0.55)), up);
  let broad = stoneNoise(in.vMetres * 1.35 + in.vSoil.rgb * 37.0);
  let patchy = mix(broad, stoneNoise(in.vMetres * 5.3 + 11.7), 0.4 * (1.0 - smoothstep(20.0, 60.0, viewDist))) - 0.5;
  let hollow = 0.5 - stand;
  // the soil it is bedded in: a ragged tide mark, and what rain has splashed up
  // (a face has rock behind it, not soil: only its ledges hold any)
  let tide = clamp(tall * 0.16, min(0.05, tall * 0.25), 0.55);
  let bedded = (1.0 - smoothstep(0.0, tide, above - (patchy * 0.9 + hollow * 0.35) * tide)) * (1.0 - U.uFlat * 0.55) * (1.0 - U.uCliff);
  let dust = in.vCover.z;
  let shelf = smoothstep(1.02 - 0.42 * dust, 1.14 - 0.24 * dust, flatness + hollow * 0.46 + patchy * 0.34);
  let earth = saturate(max(bedded * 0.92, shelf * min(1.0, dust * 1.7)));
  let moss = in.vCover.y * (1.0 - snow);
  let green = moss * smoothstep(0.98 - 0.72 * moss, 1.26 - 0.66 * moss,
    flatness * 0.72 + 0.28 * (1.0 - smoothstep(0.0, tide * 3.0, above)) + hollow * 0.34 + patchy * 0.78 + 0.16);
  let line = mix(1.06, 0.58, sqrt(snow));
  let white = smoothstep(0.0, 0.12, snow) * saturate(max(
    smoothstep(line - 0.07, line + 0.09, flatness + patchy * 0.30 + hollow * 0.22),
    (1.0 - U.uCliff) * (1.0 - smoothstep(0.0, 0.05 + 0.34 * snow, above - patchy * 0.22))));
  var cover = max(white, max(green, earth));
  let coverK = U.uReady * (1.0 - smoothstep(16.0, 48.0, viewDist));
  // A darker damp ring stands above the soil, most of it on the shaded side.
  albedo *= 1.0 - 0.26 * (1.0 - smoothstep(tide * 0.6, tide * 2.6, above + patchy * tide)) * (1.0 - U.uFlat) * (1.0 - U.uCliff);
  if (cover > 0.004) {
    var layer = ${SOIL_LAYER};
    var mean = U.uSoilMean;
    if (white >= green && white >= earth) { layer = ${SNOW_LAYER}; mean = U.uSnowMean; }
    else if (green >= earth) { layer = ${MOSS_LAYER}; mean = U.uMossMean; }
    var ratio = vec3f(1.0);
    var lean = vec3f(0.0);
    var coverRough = 0.93;
    if (coverK > 0.004) {
      let c = layOf(layer, in.vMetres, across, dx, dy, 0.4167);
      ratio = mix(vec3f(1.0), clamp(c.colour / max(mean, vec3f(0.02)), vec3f(0.35), vec3f(2.2)), coverK);
      lean = c.lean * coverK;
      coverRough = mix(0.93, c.rough, coverK);
    }
    albedo = mix(albedo, in.vSoil.rgb * ratio * 0.86, earth);
    albedo = mix(albedo, U.uMoss * ratio, green);
    albedo = mix(albedo, U.uSnow * mix(vec3f(1.0), ratio, 0.6), white);
    rough = mix(rough, coverRough, cover);
    // Loose stuff fills the grain in and lies in curves of its own.
    let settled = normalize(mix(smoothNormal, up, 0.34 * white)
      + (in.vAxisX * lean.x + in.vAxisY * lean.y + in.vAxisZ * lean.z) * 0.55);
    normal = normalize(mix(normal, settled, cover * mix(0.72, 0.92, white)));
    open = mix(open, 1.0, cover * 0.7);
  }

  var material: PhysicalMaterial;
  material.diffuseColor = albedo;
  material.diffuseContribution = albedo;
  material.metalness = 0.0;
  let dxy = max(abs(dpdx(smoothNormal)), abs(dpdy(smoothNormal)));
  material.roughness = min(max(rough, 0.045) + max(max(dxy.x, dxy.y), dxy.z), 1.0);
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = vec3f(0.04);
  material.specularF90 = 1.0;
  let view = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  material.dfg = dfgSample(vec2f(material.roughness, saturate(dot(normal, view))));
  // The face of a fracture is in the shade of its own grain at a low angle.
  let gloss = open * open;

  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let geometryPosition = -in.vViewPosition;
  var light: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    light = getPointLightInfo(lights.pointLights[i], geometryPosition);
    stoneLight(light, view, normal, material, gloss, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    light = getDirectionalLightInfo(lights.directionalLights[i]);
    if (i < lights.numDirectionalShadows && object.receiveShadow > 0.5) {
      let map0 = lights.directionalLightShadows[0];
      light.color *= getShadow(map0.shadowMapSize, map0.shadowIntensity, map0.shadowBias, map0.shadowRadius,
        in.vDirectionalShadowCoord0, fragCoordGL(in.position));
    }
    stoneLight(light, view, normal, material, gloss, &reflectedLight);
  }
  // The light from below is as bright as the world has it, and the colour of
  // what lies there: this soil, or for a wall the rest of the wall.
  let nearby = select(in.vSoil.rgb, U.uMean * in.vColor.rgb, U.uCliff > 0.5);
  let bright = dot(nearby, vec3f(0.2126, 0.7152, 0.0722));
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    var sky = lights.hemisphereLights[i];
    if (bright > 0.0) { sky.groundColor = mix(sky.groundColor, nearby * (dot(sky.groundColor, vec3f(0.2126, 0.7152, 0.0722)) / bright), 0.7 * (1.0 - 0.8 * snow)); }
    irradiance += getHemisphereLightIrradiance(sky, normal);
  }
  irradiance *= open;
  // The sunlit ground throws its own colour on the sides that look down at it.
  // The sky alone would leave them blue, and nearly black beside bright grass.
  if (U.uCliff < 0.5 && lights.numDirectionalLights > 0u) {
    let sun = lights.directionalLights[0];
    let height_ = dot(sun.direction, up);
    if (height_ > 0.0) {
      var lit = 1.0;
      if (lights.numDirectionalShadows > 0u && object.receiveShadow > 0.5) {
        let map0 = lights.directionalLightShadows[0];
        lit = getShadow(map0.shadowMapSize, map0.shadowIntensity, map0.shadowBias, map0.shadowRadius, in.vBeside, fragCoordGL(in.position));
      }
      irradiance += (in.vSoil.rgb * 1.4 + 0.02) * sun.color * (height_ * lit * (0.5 - 0.5 * dot(normal, up)) * mix(open, 1.0, 0.5));
    }
  }
  RE_Indirect(irradiance, vec3f(0.0), vec3f(0.0), geometryPosition, normal, view, normal, material, 1.0, &reflectedLight);
  reflectedLight.indirectSpecular *= gloss;
  ${lightIsolation}
  var outgoing = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse
    + reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  // On a sliver of a triangle seen from its edge the pixel beside this one lies
  // beyond the eye, and nothing measured between the two is a number.
  let broken = (bitcast<u32>(outgoing.x + outgoing.y + outgoing.z) & 0x7f800000u) == 0x7f800000u;
  if (broken || in.vUv.x < -50.0) {   // (or it is the ground in the shadow of the stone)
    outgoing = getAmbientLightIrradiance(lights.ambientLightColor);
    for (var i = 0u; i < lights.numHemisphereLights; i++) { outgoing += getHemisphereLightIrradiance(lights.hemisphereLights[i], in.vAxisY); }
    outgoing *= BRDF_Lambert(select(U.uMean * in.vColor.rgb, in.vSoil.rgb, in.vUv.x < -50.0));
  }
  return vec4f(applyFog(outgoing, in.vFogDepth), 1.0);
}
`;

const cache = new Map();
function codeOf(vertexColors) {
  if (!cache.has(vertexColors)) cache.set(vertexColors, shader(vertexColors));
  return cache.get(vertexColors);
}

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

/**
 * Draw a scanned or generated stone. `height` is the mesh's own, in metres;
 * `flat` marks litter lying on the ground, `wood` a stump or a log, `cliff` a
 * piece of a wall; `span` is half the width and depth of a scan that has the
 * ground round it in it, a patch of rubble or of snow.
 */
export const portRockMaterial = worldMaterialPort(function (material, { height = 1, span = null, mean = null, flat = false, wood = false, cliff = false } = {}) {
  const value = (get) => ({ get value() { return get(); } });
  const vertexColors = Boolean(material.vertexColors);
  material.userData.wgslWorld = {
    code: codeOf(vertexColors),
    version: Number(vertexColors),
    instanceVertex: 'vsInstanced',
    instanceColorVertex: 'vsInstancedColor',
    layout: LAYOUT,
    uniforms: {
      ...rockCountry,
      diffuse: value(() => material.color),
      roughness: value(() => material.roughness),
      normalScale: value(() => material.normalScale),
      uvScale: value(() => material.map.repeat),
      uHeight: { value: height },
      uSpan: { value: new THREE.Vector2(...(span ?? [0, 0])) },
      uMean: { value: new THREE.Vector3(...(mean ?? [0.15, 0.15, 0.15]).map((v) => Math.max(0.01, v))) },
      uGrain: { value: wood ? 0.35 : 1 },
      uFlat: { value: flat ? 1 : 0 },
      uCliff: { value: cliff ? 1 : 0 },
      map: value(() => material.map),
      normalMap: value(() => material.normalMap),
      roughnessMap: value(() => material.roughnessMap),
    },
    textures: TEXTURES,
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ...(vertexColors ? [['color', 'vec3f']] : []), ['uv', 'vec2f']],
    phase: 'opaque',
    state: { cullMode: CULL[material.side] ?? 'back', depthTest: true, depthWrite: true, blend: 'none' },
  };
  return material;
});
