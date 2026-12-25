// Mist on the ground and light in it: the air of the first kilometres, cut into
// cells along the view that thin out with distance (ground-mist-pass.js).
//
// What lies there is of three kinds. On a still, damp night cold air runs down
// into the hollows and mist gathers in it, to be gone when the sun has climbed a
// hand above the horizon. Under trees and over wet ground the air is a little
// thicker than elsewhere at any hour, which is what a shaft of light shows. A bank
// of fog is a matter of the weather. And over the still water of a swamp there lies a
// veil no higher than a man or two, most of the morning and again toward evening.
import { LIGHT_STRUCTS_WGSL } from '../../world/light-layout.js';
import { wgslStructFromLayout, fullscreenVsWGSL, depthHelpersWGSL } from '../common/depth-wgsl.js';

export const MIST_GRID = Object.freeze({ width: 192, height: 108, depth: 64, near: 1.2, far: 12000 });
// Cells of the grain (a cube of 32) to a metre: banks, billows, wisps. Whole
// multiples of the first, so that one anchor serves them all.
export const GRAIN = Object.freeze({ size: 32, cell: 640, billows: 8, wisps: 48, shreds: 176 });

export const mistLayout = [
  ['uView', 'vec4f'],          // ndc to view space at a distance of one: scale, offset
  ['uBeforeView', 'vec4f'],    // the same of the frame before, the other way about
  ['uCameraWorld', 'mat4x4f'],
  ['uBefore', 'mat4x4f'],      // this view to the last one
  ['uLandU', 'array<vec4f, 3>'], ['uLandV', 'array<vec4f, 3>'], ['uLandH', 'array<vec4f, 3>'],
  ['uLandLayer', 'vec3f'], ['uLandCurve', 'f32'],
  ['uLandWidth', 'vec3f'], ['uKeep', 'f32'],
  ['uGrainFrom', 'vec3f'], ['uPool', 'f32'],
  ['uGrainX', 'vec3f'], ['uHaze', 'f32'],
  ['uGrainY', 'vec3f'], ['uBank', 'f32'],
  ['uGrainZ', 'vec3f'], ['uTurn', 'f32'],
  ['uShift', 'vec3f'], ['uSunHeight', 'f32'],
  ['uMere', 'f32'],
];

const common = /* wgsl */`
const GRID = vec3f(${MIST_GRID.width}.0, ${MIST_GRID.height}.0, ${MIST_GRID.depth}.0);
const NEAR = ${MIST_GRID.near};
const REACH = ${Math.log(MIST_GRID.far / MIST_GRID.near).toFixed(8)};
const SCALE = 256.0;   // of what is kept for a metre, for the sake of half floats
// Cells in: how far off they begin, in metres along the axis of the view, and back.
fn cellDepth(s: f32) -> f32 {
  return select(NEAR * exp(REACH * (s - 1.0) / (GRID.z - 1.0)), NEAR * s, s < 1.0);
}
fn depthCell(z: f32) -> f32 {
  return select(1.0 + (GRID.z - 1.0) * log(max(z, NEAR) / NEAR) / REACH, z / NEAR, z < NEAR);
}
fn speckle(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(floor(p), vec2f(0.06711056, 0.00583715)))); }
`;

export const mistInjectWGSL = /* wgsl */`
${LIGHT_STRUCTS_WGSL}
${wgslStructFromLayout('Mist', mistLayout)}
@group(0) @binding(0) var<uniform> U: Mist;
@group(0) @binding(1) var<uniform> lights: Lights;
@group(0) @binding(2) var tSunShadow: texture_depth_2d_array;
@group(0) @binding(3) var sSunShadow: sampler_comparison;
@group(0) @binding(4) var tLand: texture_2d_array<f32>;
@group(0) @binding(5) var sClamp: sampler;
@group(0) @binding(6) var tGrain: texture_3d<f32>;
@group(0) @binding(7) var sRepeat: sampler;
@group(0) @binding(8) var tBefore: texture_3d<f32>;
@group(0) @binding(9) var into: texture_storage_3d<rgba16float, write>;
${common}

// Metres over it, how far it lies below the land around, and how much of it is on the maps.
struct Ground { above: f32, hollow: f32, known: f32 }
fn groundAt(p: vec3f) -> Ground {
  var ground = Ground(0.0, 0.0, 0.0);
  var left = vec2f(1.0);
  for (var i = 0; i < 3; i++) {
    if (U.uLandLayer[i] < 0.0) { continue; }
    let uv = vec2f(dot(U.uLandU[i], vec4f(p, 1.0)), dot(U.uLandV[i], vec4f(p, 1.0)));
    let rim = abs(uv * 2.0 - 1.0);
    // (the finest map is too narrow to tell a hollow by)
    let w = left * select(vec2f(1.0), vec2f(1.0, 0.0), i == 0) * (1.0 - smoothstep(0.8, 0.96, max(rim.x, rim.y)));
    if (w.x + w.y <= 0.0) { continue; }
    let layer = i32(U.uLandLayer[i]);
    let here = textureSampleLevel(tLand, sClamp, uv, layer, 0.0).zw;   // (the mean, xy leans to the crests)
    let off = (uv - 0.5) * U.uLandWidth[i];
    ground.above += w.x * (dot(U.uLandH[i], vec4f(p, 1.0)) + dot(off, off) * U.uLandCurve - here.x - here.y);
    let broad = textureSampleLevel(tLand, sClamp, uv, layer, select(2.0, 4.0, i == 1)).zw;
    ground.hollow += w.y * (broad.x + broad.y - here.x - here.y);
    left -= w;
    if (left.x + left.y < 0.01) { break; }
  }
  ground.known = 1.0 - left.x;
  return ground;
}

fn grainAt(p: vec3f, cells: f32, size: f32) -> f32 {
  let q = U.uGrainFrom + p.x * U.uGrainX + p.y * U.uGrainY + p.z * U.uGrainZ;
  return textureSampleLevel(tGrain, sRepeat, q * cells, log2(max(1.0, size * cells * ${(1 / GRAIN.cell).toFixed(8)}))).x;
}

// Of a beam from the sun, what reaches a spot in the air.
fn sunAt(p: vec3f) -> f32 {
  if (lights.cascadeCount == 0u) { return 1.0; }
  let at = (U.uCameraWorld * vec4f(p, 1.0)).xyz;
  let away = length(at);
  let last = lights.cascadeCount - 1u;
  if (away >= lights.cascadeParams[last].x) { return 1.0; }
  var layer = 0u;
  while (layer < last && away > lights.cascadeParams[layer].x) { layer++; }
  let q = (lights.cascadeMatrices[layer] * vec4f(at, 1.0)).xyz;
  if (any(q.xy < vec2f(0.0)) || any(q.xy > vec2f(1.0)) || q.z > 1.0) { return 1.0; }
  let bias = 0.5 * lights.cascadeParams[layer].y * lights.cascadeParams[layer].z;
  return textureSampleCompareLevel(tSunShadow, sSunShadow, vec2f(q.x, 1.0 - q.y), i32(layer), q.z - bias);
}

fn lobe(mu: f32, g: f32) -> f32 {
  return 0.0795774715 * (1.0 - g * g) / pow(max(1e-3, 1.0 + g * g - 2.0 * g * mu), 1.5);
}

// All that comes from the sky and the ground, over the whole round.
fn skyAround() -> vec3f {
  var e = 2.0 * lights.ambientLightColor;
  for (var i = 0u; i < lights.numHemisphereLights; i++) { e += lights.hemisphereLights[i].skyColor + lights.hemisphereLights[i].groundColor; }
  return e * 0.1591549431;
}

@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= vec3u(GRID))) { return; }
  let cell = vec3f(id);
  let shift = vec3f(U.uShift.xy, fract(speckle(cell.xy) + U.uTurn));
  let s = cell.z + shift.z;
  let z = cellDepth(s);
  let ndc = vec2f(cell.x + shift.x, GRID.y - cell.y - shift.y) / GRID.xy * 2.0 - 1.0;
  let ray = vec3f(ndc * U.uView.xy + U.uView.zw, -1.0);
  let p = ray * z;
  let size = z * 2.0 * U.uView.x / GRID.x;   // metres to a cell

  let ground = groundAt(p);
  let above = max(ground.above, 0.0);
  let deep = clamp(ground.hollow, 0.0, 110.0);
  // Cold air fills a hollow, and lies thin on the open.
  let tall = 2.2 + 0.3 * deep;
  var pool = 0.0;
  let billows = grainAt(p, ${GRAIN.billows}.0, size);
  if (U.uPool > 0.0 && above < 4.0 * tall) {
    let banks = grainAt(p, 1.0, size);
    let wisps = 0.6 * grainAt(p, ${GRAIN.wisps}.0, size) + 0.4 * grainAt(p, ${GRAIN.shreds}.0, size);
    let h = above / tall;
    // whole near the ground, torn on top
    let torn = smoothstep(0.18 + 0.2 * saturate(h), 0.62, 0.35 * banks + 0.35 * billows + 0.3 * wisps + 0.12 * (1.0 - h));
    pool = U.uPool * (0.12 + 0.88 * smoothstep(3.0, 45.0, deep)) * smoothstep(0.3, 0.62, banks + 0.006 * deep) * torn * exp(-pow(h, 1.6));
  }
  let haze = U.uHaze * exp(-above / 45.0) * (0.6 + 0.8 * billows);
  // (a bank of fog lies level: deep over a valley, thin on what stands out of it. Measured from
  // the ground under it, it went up every ridge as a pale rim against the sky.)
  let level = max(0.0, above - deep - 1.6 * clamp(ground.hollow, -300.0, 0.0));
  let bank = U.uBank * exp(-pow(level / 130.0, 2.0)) * (0.55 + 0.9 * billows);
  var mere = 0.0;
  if (U.uMere > 0.0 && above < 16.0) {
    let shreds = 0.55 * grainAt(p, ${GRAIN.wisps}.0, size) + 0.45 * grainAt(p, ${GRAIN.shreds}.0, size); let high = 1.5 + 5.0 * smoothstep(0.35, 0.70, billows);
    mere = U.uMere * exp(-pow(above / high, 1.6)) * (0.25 + 0.75 * smoothstep(0.36, 0.60, 0.5 * billows + 0.5 * shreds)) * exp(-dot(p, p) * 4e-7);
  }
  let thick = (pool + haze + bank + mere) * ground.known;
  var medium = vec4f(0.0);
  if (thick > 1e-7) {
    let mu = dot(normalize(ray), lights.directionalLights[0].direction);
    let slant = 1.0 / max(U.uSunHeight, 0.07);
    let over = pool * tall * 0.8 + haze * 45.0 + bank * 100.0 + mere * 3.0;   // of the air above this spot
    let once = (0.74 * lobe(mu, 0.76) + 0.26 * lobe(mu, -0.12)) * exp(-over * slant);
    let again = 0.0795774715 * 0.6 * exp(-0.3 * over * slant) * (1.0 - exp(-2.0 * over));
    // (deckLight: the clouds take the sun from as much of the land as they cover)
    let beam = lights.directionalLights[0].color * sunAt(p) * saturate(1.0 - lights.deckLight.a / 0.85) * f32(min(lights.numDirectionalLights, 1u));
    medium = SCALE * thick * vec4f(beam * (once + again) + skyAround() * exp(-0.2 * over), 1.0);
  }
  // Every frame looks at another spot of each cell; together they tell of all of it.
  if (U.uKeep > 0.0) {
    let middle = vec3f((vec2f(cell.x + 0.5, GRID.y - cell.y - 0.5) / GRID.xy * 2.0 - 1.0) * U.uView.xy + U.uView.zw, -1.0) * cellDepth(cell.z + 0.5);
    let was = (U.uBefore * vec4f(middle, 1.0)).xyz;
    let there = (was.xy / max(-was.z, 1e-3) - U.uBeforeView.zw) * U.uBeforeView.xy;
    let uvw = vec3f(there.x * 0.5 + 0.5, 0.5 - there.y * 0.5, depthCell(max(-was.z, 0.0)) / GRID.z);
    if (was.z < 0.0 && all(uvw > vec3f(0.0)) && all(uvw < vec3f(1.0))) {
      medium = mix(medium, textureSampleLevel(tBefore, sClamp, uvw, 0.0), U.uKeep);
    }
  }
  textureStore(into, id, medium);
}
`;

// From the eye outward: the light of all the cells up to the far side of each,
// and what of the light from behind comes through them.
export const mistGatherWGSL = /* wgsl */`
${wgslStructFromLayout('Mist', mistLayout)}
@group(0) @binding(0) var<uniform> U: Mist;
@group(0) @binding(1) var tMedium: texture_3d<f32>;
@group(0) @binding(2) var into: texture_storage_3d<rgba16float, write>;
${common}
@compute @workgroup_size(8, 8, 1) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(vec2f(id.xy) >= GRID.xy)) { return; }
  let ndc = vec2f(f32(id.x) + 0.5, GRID.y - f32(id.y) - 0.5) / GRID.xy * 2.0 - 1.0;
  let slant = length(vec3f(ndc * U.uView.xy + U.uView.zw, 1.0));
  var light = vec3f(0.0);
  var through = 1.0;
  var from0 = 0.0;
  for (var k = 0u; k < u32(GRID.z); k++) {
    let medium = textureLoad(tMedium, vec3u(id.xy, k), 0) / SCALE;
    let to = cellDepth(f32(k) + 1.0);
    let way = (to - from0) * slant;
    let left = exp(-medium.a * way);
    light += through * medium.rgb * select((1.0 - left) / max(medium.a, 1e-12), way, medium.a * way < 1e-3);
    through *= left;
    from0 = to;
    textureStore(into, vec3u(id.xy, k), vec4f(light, through));
  }
}
`;

export const mistDrawLayout = [
  ['uInvProjection', 'mat4x4f'], ['uCameraFar', 'f32'], ['uTurn', 'f32'], ['uShow', 'f32'],
];
export const mistDrawTextures = {
  1: { uniform: 'tSceneDepth', kind: 'depth' },
  2: { uniform: 'tAir', kind: '3d' },
  3: { kind: 'sampler', sampler: {} },
};
export const mistDrawWGSL = /* wgsl */`
${wgslStructFromLayout('Draw', mistDrawLayout)}
@group(0) @binding(0) var<uniform> U: Draw;
@group(0) @binding(1) var tSceneDepth: texture_depth_2d;
@group(0) @binding(2) var tAir: texture_3d<f32>;
@group(0) @binding(3) var sAir: sampler;
${common}
${fullscreenVsWGSL}
${depthHelpersWGSL}
// Drawn over the picture: what is behind times alpha, plus the rest.
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let d = sampleDepthNearest(tSceneDepth, in.vUv);
  let z = select(decodeLinearDepth(d, U.uInvProjection, U.uCameraFar), 1e9, isSkyDepth(d));
  // A cell is a dozen pixels wide. Each looks a little to one side, so that no
  // grid shows, and the resolve makes one of them again.
  let a = fract(speckle(in.pos.xy) + U.uTurn);
  let b = fract(speckle(in.pos.xy + vec2f(47.0, 17.0)) + 0.7548777 * U.uTurn);
  let s = clamp(depthCell(z), 0.0, GRID.z);
  let uvw = vec3f(in.vUv + (vec2f(a, b) - 0.5) / GRID.xy, (s - 0.5) / GRID.z);
  let air = textureSampleLevel(tAir, sAir, uvw, 0.0);
  return mix(vec4f(0.0, 0.0, 0.0, 1.0), air, saturate(2.0 * s));
}
`;
