// The explorer's suit: every piece of it in one material. Which stuff a vertex
// is of, how far it stands out or lies back, and how much sky it has come with
// the mesh; the cloth, the chips and the scratches are laid in the bind pose,
// so they keep to the suit as it bends.
import * as THREE from 'three/webgpu';
import { worldMaterialPort } from '../../registry.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { PMREM_LAYOUT, PMREM_WGSL, pmremUniforms } from './three-extra-chunks-wgsl.js';
import { WOOD_CHART_LAYOUT, WOOD_LIGHT_WGSL, WOOD_SUN_WGSL, woodChartBindings, woodChartTextures, woodChartWGSL, woodCharts } from '../../../vegetation/understorey-light.js';
import { KIND, PRINT, STUFF } from '../../../surface/explorer/suit-finish.js';
import { DEVICE, deviceRest } from '../../../surface/explorer/rig.js';
import { shipAmbient } from '../../../halcyon/ship/surfaces.js';

const LAYOUT = [
  ['fog', 'f32'],
  ['useEnvMap', 'f32'],
  ...PMREM_LAYOUT,
  ...WOOD_CHART_LAYOUT,
  ['uWoodUp', 'vec3f'],
  ['fill', 'vec3f'],
  ['rim', 'vec3f'],
  ['sky', 'vec3f'],
  ['gnd', 'vec3f'],
  ['sun', 'f32'],
  ['cloud', 'f32'],    // how much of the sun is behind one
  ['land', 'vec3f'],   // the colour of the ground about, or nothing where it is not known
  ['share', 'vec3f'],  // and that against the mean of the planet, by which the light from below is given
  ['wet', 'vec4f'],    // how far up it has stood in water, how dark that has left it and how it shines, and how wet the hands are
  ['bent', 'vec4f'],   // the knees, left and right, and the hips: 0 straight, 1 as in sitting
  ['heat', 'vec4f'],   // of the jets, 0 to 1: under the pack on the left and the right, then down the calves
  ['lit', 'f32'],      // the projector on the forearm, from at rest to throwing its picture
  ['tint', 'vec3f'],
  ['beam', 'vec4f'],   // the middle of that picture in the world, and how much light comes off it
  ['room', 'f32'],     // 1 under a roof that people built, where the environment is that of the room
  ['flightDeck', 'f32'], ['uShipSunDirWorld', 'vec3f'], ['uShipSunColor', 'vec3f'],
  ['uShipFwdWorld', 'vec3f'], ['uShipUpWorld', 'vec3f'], ['uShipWinSky', 'vec3f'], ['uBerthLight', 'vec3f'],
];
const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;
const f = (x) => (Number.isInteger(x) ? x + '.0' : String(x));
const v3 = (a) => `vec3f(${a.map((x) => f(+x.toFixed(5))).join(', ')})`;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a); return a.map((x) => x / l); };

const table = () => /* wgsl */`
const STUFF = array<vec4f, ${STUFF.length * 2}>(
${STUFF.map(([, r, g, b, rough, metal, weave, grain, paint]) => `  vec4f(${[r, g, b, rough].map(f)}), vec4f(${[metal, weave, grain, paint].map(f)}),`).join('\n')}
);`;

// Each print is tried on its own stuff only. The page is read once, after.
const print = () => /* wgsl */`
fn findPrint(p: vec3f, n: vec3f, kind: u32) -> array<vec4f, 2> {
  var at = vec4f(0.0);
  var paint = vec4f(0.0);
${PRINT.map(({ at, axes, size, on, box, paint = [0, 0, 0] }) => {
  const u = unit(axes[0]), v = unit(axes[1]), n = cross(u, v);
  return `  if (kind == ${KIND[on]}u) {
    let d = p - ${v3(at)};
    let q = vec2f(dot(d, ${v3(u)}) / ${f(size[0])}, -dot(d, ${v3(v)}) / ${f(size[1])}) + 0.5;
    if (all(q > vec2f(0.0)) && all(q < vec2f(1.0)) && dot(n, ${v3(n)}) > 0.3 && abs(dot(d, ${v3(n)})) < 0.07) {
      at = vec4f((vec2f(${f(box[0])}, ${f(box[1])}) + q * vec2f(${f(box[2])}, ${f(box[3])})) / 1024.0, ${f(+(box[2] / 1024 / size[0]).toFixed(4))}, 1.0);
      paint = vec4f(${v3(paint)}, 1.0);
    }
  }`; }).join('\n')}
  return array<vec4f, 2>(at, paint);
}`;

// The projector's glass is looked into: from a point on it, along the ray of the
// eye, both in the tube's own axes and millimetres from the middle of the front of it.
const REST = deviceRest().elements;
const glass = () => /* wgsl */`
const DEVICE_AXES = mat3x3f(${[0, 1, 2].map((k) => v3(REST.slice(k * 4, k * 4 + 3))).join(', ')});
const DEVICE_AT = ${v3(REST.slice(12, 15))};
const TUBE_AXES = mat3x3f(vec3f(1.0, 0.0, 0.0), ${v3([0, DEVICE.aim.z, -DEVICE.aim.y])}, ${v3(DEVICE.aim.toArray())});
struct Inside { color: vec3f, glow: vec3f }
fn intoLens(at: vec3f, eye: vec3f, px: f32) -> Inside {
  let dome = normalize(vec3f(at.xy, 31.2));
  let ray = refract(eye, dome, 0.66);
  var out = Inside(vec3f(0.004), vec3f(0.0));
  // steps of the tube, each narrower than the last: how deep, how wide
  const STEPS = array<vec2f, 5>(vec2f(2.4, 9.3), vec2f(4.6, 8.0), vec2f(6.8, 6.7), vec2f(9.0, 5.4), vec2f(11.0, 4.3));
  let soft = px * 0.7;
  var open = 1.0;
  for (var i = 0; i < 5; i++) {
    let s = STEPS[i];
    let q = at.xy + ray.xy * (s.x / max(-ray.z, 0.2));
    let r = length(q);
    let on = smoothstep(s.y - soft, s.y + soft, r) * open;
    let lip = 1.0 - smoothstep(0.12, 0.34 + soft, r - s.y);
    // the light falls in from the front, less on each
    let deep = 1.0 - f32(i) * 0.17;
    out.color += on * (vec3f(0.010) + vec3f(0.085, 0.088, 0.094) * lip) * deep * deep;
    out.glow += on * U.tint * (0.045 + 0.34 * lip) * (0.18 + 0.21 * f32(i));
    open -= on;
  }
  // the inner glass, and the source behind it
  let q = at.xy + ray.xy * (12.4 / max(-ray.z, 0.2));
  let r = length(q);
  let core = 1.0 - smoothstep(0.9, 2.1 + soft, r);
  out.color += open * mix(vec3f(0.010, 0.008, 0.020), vec3f(0.055, 0.040, 0.085), smoothstep(1.0, 4.2, r));
  out.glow += open * (mix(U.tint, vec3f(1.0), 0.65 * core) * (5.0 * core + 0.9 * exp(-r * 0.62)));
  return out;
}
fn intoWindow(at: vec2f, px: f32) -> vec3f {
  // two eyes that watch the hand, and what lights it for them
  let r = min(length(at - vec2f(-5.6, 0.0)), length(at - vec2f(5.6, 0.0)));
  let soft = px * 0.7;
  var c = vec3f(0.0035, 0.0035, 0.0045);
  c = mix(c, vec3f(0.050, 0.052, 0.055), smoothstep(2.75 + soft, 2.75 - soft, r) * smoothstep(2.15 - soft, 2.15 + soft, r));
  c = mix(c, vec3f(0.020, 0.012, 0.034), smoothstep(1.35 + soft, 1.35 - soft, r));
  let d = max(abs(at.x) - 0.9, abs(at.y) - 0.9);
  return mix(c, vec3f(0.032, 0.012, 0.014), smoothstep(soft, -soft, d));
}`;

const DETAIL = /* wgsl */`
fn hash3(p: vec3f) -> f32 {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn hash2(p: vec2f) -> vec2f {
  var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
fn grainAt(p: vec3f) -> f32 {
  let i = floor(p);
  let w = p - i;
  let s = w * w * (3.0 - 2.0 * w);
  return mix(
    mix(mix(hash3(i), hash3(i + vec3f(1.0, 0.0, 0.0)), s.x), mix(hash3(i + vec3f(0.0, 1.0, 0.0)), hash3(i + vec3f(1.0, 1.0, 0.0)), s.x), s.y),
    mix(mix(hash3(i + vec3f(0.0, 0.0, 1.0)), hash3(i + vec3f(1.0, 0.0, 1.0)), s.x), mix(hash3(i + vec3f(0.0, 1.0, 1.0)), hash3(i + vec3f(1.0, 1.0, 1.0)), s.x), s.y), s.z);
}
// Hairlines from being knocked and wiped: single strokes, a little bent, each
// its own way. px is the size of a pixel on the suit.
fn hairlines(p: vec2f, px: f32) -> f32 {
  var s = 0.0;
  for (var i = 0; i < 4; i++) {
    let k = f32(i);
    let size = 0.021 + 0.013 * k;
    let q = p / size + vec2f(k * 7.31, k * 3.17);
    let cell = floor(q);
    let g = q - cell - 0.5;
    let r = hash2(cell + k * 31.0);
    let t = hash2(cell + 71.0 + k * 17.0);
    let a = r.x * 6.2832;
    let x = g.x * cos(a) + g.y * sin(a);
    let y = g.y * cos(a) - g.x * sin(a) - (t.x - 0.5) * 0.3 + (t.y - 0.5) * 1.4 * x * x;
    let soft = px / size;
    let wide = (0.00006 + 0.00012 * t.y * t.y) / size;
    let line = 1.0 - smoothstep(wide, wide + soft, abs(y));
    let reach = 0.10 + 0.28 * t.x;
    s += line * (1.0 - smoothstep(reach * 0.4, reach, abs(x))) * step(0.42, r.y) * (0.35 + 0.65 * r.y) * min(1.0, 2.0 * wide / soft + 0.12);
  }
  return min(s, 1.0);
}`;

// The gloves are sewn in finer work than any vertex tells: theirs is in two
// pictures that go round them (src/surface/explorer/glove.js).
const GLOVE_TEXTURES = 10;
const GLOVE = /* wgsl */`
  let worked = textureSample(gloveColour, gloveSampler, in.vSeam);
  let leans = textureSample(gloveLean, gloveSampler, in.vSeam);
  let sort = leans.w * 2.0 - 1.0;
  albedo = worked.rgb * worked.rgb;
  rough = leans.z;
  metal = saturate(sort);
  // the grain of the hide and the weave of the cloth, where the eye is too near for the pictures
  let make = vec4f(0.0, saturate(-sort * 1.1 - 0.05), 0.22 * (1.0 - saturate(abs(sort) * 1.5)), 0.0);
  var w = pow(abs(rest), vec3f(6.0));
  w /= w.x + w.y + w.z;
  let tx = textureSample(textiles, textileSampler, p.zy * 8.0) * 2.0 - 1.0;
  let ty = textureSample(textiles, textileSampler, p.xz * 8.0) * 2.0 - 1.0;
  let tz = textureSample(textiles, textileSampler, p.xy * 8.0) * 2.0 - 1.0;
  let wx = tx.xy * make.y * 0.95 + tx.zw * make.z;
  let wy = ty.xy * make.y * 0.95 + ty.zw * make.z;
  let wz = tz.xy * make.y * 0.95 + tz.zw * make.z;
  slope -= (vec3f(0.0, wx.y, wx.x) * w.x + vec3f(wy.x, 0.0, wy.y) * w.y + vec3f(wz.x, wz.y, 0.0) * w.z) * near;
  let broad = grainAt(p * 7.0 + 3.0);
  let patch0 = grainAt(p * 31.0);
  let fine = grainAt(p * 140.0);
  // each thread is round: lit along its top and dark where it goes under
  let thread = dot(vec3f(dot(tx.xy, tx.xy), dot(ty.xy, ty.xy), dot(tz.xy, tz.xy)), w);
  albedo *= 1.0 + (0.10 - 1.5 * saturate(thread * 2.2)) * make.y * near * 0.8;
  rough += 0.10 * (patch0 - 0.5);`;

const codeFor = (glove) => THREE_LIGHTING_WGSL + /* wgsl */`
${struct('SuitUniforms', LAYOUT)}
@group(2) @binding(0) var<uniform> U: SuitUniforms;
@group(2) @binding(1) var textiles: texture_2d<f32>;
@group(2) @binding(2) var textileSampler: sampler;
@group(2) @binding(3) var page: texture_2d<f32>;
@group(2) @binding(4) var pageSampler: sampler;
@group(2) @binding(5) var envMap: texture_cube<f32>;
@group(2) @binding(6) var envMapSampler: sampler;

${glove ? `@group(2) @binding(${GLOVE_TEXTURES}) var gloveColour: texture_2d<f32>;
@group(2) @binding(${GLOVE_TEXTURES + 1}) var gloveLean: texture_2d<f32>;
@group(2) @binding(${GLOVE_TEXTURES + 2}) var gloveSampler: sampler;
` : ''}
${PMREM_WGSL}
${woodChartBindings(2, 7) + WOOD_LIGHT_WGSL + WOOD_SUN_WGSL + woodChartWGSL('U')}
${table()}
${print()}
${glass()}
${DETAIL}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vBind: vec3f,
  @location(5) vRest: vec3f,
  @location(6) vSeam: vec2f,
  @location(7) vState: vec4f,
  @location(8) vRoof: f32,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) kind: vec4f,
${glove ? '' : '  @location(4) fold: vec4f,\n'}) -> VOut {
  var out: VOut;
  out.vBind = position;
  out.vRest = normal;
  out.vSeam = uv;
  out.vState = kind;
  var objectNormal = vec3f(normal);
  var transformed = vec3f(position);
${glove ? '' : /* wgsl */`  // the trousers are kept as they hang and as they lie on a bent leg: the way the normal turns, and how far they move
  let joints = select(U.bent.xz, U.bent.yw, position.x > 0.0);
  let creased = mix(joints.y, joints.x, smoothstep(0.84, 0.70, position.y));
  objectNormal = normalize(objectNormal + fold.xyz * (2.0 * creased));
  transformed += normal * (fold.w * 0.020 * creased);
`}  /* world_deform_vertex */
  var transformedNormal = object.normalMatrix * objectNormal;
  out.vNormal = normalize(transformedNormal);
  let mvPosition = object.modelViewMatrix * vec4f(transformed, 1.0);
  out.position = frame.projectionMatrix * mvPosition;
  out.vViewPosition = -mvPosition.xyz;
  let worldPosition = object.modelMatrix * vec4f(transformed, 1.0);
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  out.vRoof = woodRoofAt(worldPosition.xyz - frame.cameraPosition, U.uWoodStand.w);
  out.vFogDepth = -mvPosition.z;
  return out;
}

// What stands about the wearer, for the mirror before the face: the wood by its
// charts and the ground by the light it gives back. The environment map knows
// neither, only a sky. sun, ray, up in the world; spread: of the ray, to a pixel.
const SIGHT = array<f32, 10>(3.0, 5.5, 9.0, 14.0, 22.0, 35.0, 56.0, 90.0, 150.0, 260.0);
fn skyToward(ray: vec3f, rough: f32) -> vec3f {
  let h = saturate(0.5 + 1.5 * dot(ray, U.uWoodUp));
  return samplePMREM(envMap, envMapSampler, U.envMapRotation * ray, rough).rgb * U.envMapIntensity
    + lights.hemisphereLights[0].skyColor * RECIPROCAL_PI * h;
}
fn placeOnChart(place: vec3f) -> vec2f {
  let size = 1.0 / max(length(U.uWoodStandU.xyz), 1e-7);
  return vec2f(dot(U.uWoodStandU, vec4f(place, 1.0)), dot(U.uWoodStandV, vec4f(place, 1.0))) * size;
}
// Whether the ground about is in the sun, or a mountain stands before it. In the
// shade it gives back the sky alone, and is as cold as the sky is.
var<private> gSunny: f32 = 1.0;
fn groundLight(hemi: HemisphereLight) -> vec3f {
  let known = step(1e-3, dot(U.land, vec3f(1.0)));
  let sunlit = hemi.groundColor * U.share;
  // (the sky of the hemisphere is whitened for the looks of things; that of the land is not)
  let cold = hemi.skyColor * vec3f(0.70, 0.96, 1.36) * mix(vec3f(0.14), U.land, known);
  return mix(cold + sunlit * 0.06, sunlit, gSunny);
}
fn landAbout(ray: vec3f, eye: vec3f, sun: vec3f, sunColor: vec3f, spread: f32, rough: f32) -> vec3f {
  let up = U.uWoodUp;
  let rise = dot(ray, up);
  let level = max(length(ray - up * rise), 0.02);
  let along = (ray - up * rise) / level;
  let slope = rise / level;
  let hemi = lights.hemisphereLights[0];
  let skyline = skyToward(normalize(along + up * 0.06), 0.2);
  // what the ground gives back of the sun, and of the sky when there is none
  let bounce = hemi.groundColor * U.share * (1.0 - 0.60 * U.cloud) * mix(0.15, 1.0, gSunny);
  let weights = vec3f(0.2126, 0.7152, 0.0722);
  var earth = RECIPROCAL_PI * (bounce + hemi.skyColor * mix(vec3f(0.14), 0.21 * hemi.groundColor / max(max(hemi.groundColor.r, max(hemi.groundColor.g, hemi.groundColor.b)), 1e-5), 0.8) * min(dot(U.share, weights), 4.0));
  let known = dot(U.land, weights);
  if (known > 1e-3) { earth = mix(earth, U.land * dot(earth, weights) / known, 0.85); }
  let facing = saturate(0.5 - 0.5 * dot(along, sun));
  let high = saturate(dot(sun, up) * 4.0 + 0.2);
  let lit = RECIPROCAL_PI * (hemi.skyColor * 0.9 + bounce * 0.7 + sunColor * (1.0 - 0.92 * U.cloud) * high * (0.16 + 0.75 * facing * facing));
  let leaves = vec3f(0.112, 0.140, 0.066) * lit;
  let bark = vec3f(0.120, 0.106, 0.088) * lit;
  let course = placeOnChart(along) - placeOnChart(vec3f(0.0));
  var seen = vec3f(0.0);
  var through = 1.0;
  var beyond = 0.0;
  for (var i = 0; i < 10; i++) {
    let d = SIGHT[i];
    let h = 1.62 + slope * d;
    if (h < 0.0) { break; }
    if (h > 27.0 && d < 50.0) { continue; }
    let place = eye + along * d;
    let roof = woodRoofAt(place, U.uWoodStand.w);
    if (d > 50.0) { beyond = max(beyond, roof); }
    if (roof < 0.02) { continue; }
    let m = placeOnChart(place);
    let clear = 1.0 - smoothstep(0.25, 1.0, spread * d);
    let haze = 1.0 - exp(-d / 700.0);
    // one stem to every five metres round
    let stems = round(1.2566 * d);
    let turn = (atan2(course.y, course.x) / 6.28319 + 0.5) * stems;
    let own = hash2(vec2f(floor(turn), f32(i) * 7.0 + 11.0));
    let beside = abs(fract(turn) - 0.25 - 0.5 * own.x) * 6.28319 * d / stems;
    let girth = mix(0.12, 0.34, own.x * own.x);
    let stem = (1.0 - smoothstep(girth, girth + max(0.03, spread * d), beside)) * step(own.y, roof) * step(h, 14.0) * min(1.0, girth / max(spread * d, 0.01));
    seen += through * stem * mix(bark * (0.6 + 0.8 * own.x), skyline, haze);
    through *= 1.0 - stem;
    let sprays = mix(0.5, grainAt(vec3f(m * 1.7, h * 1.4)), clear);
    let ragged = 0.6 * grainAt(vec3f(m * 0.5, h * 0.42)) + 0.4 * sprays;
    let fleck = mix(0.5, grainAt((along + up * slope) * 21.0 + f32(i) * 3.0), 1.0 - smoothstep(0.012, 0.05, spread));
    let top = (8.0 + 17.0 * grainAt(vec3f(m * 0.16, 5.0))) * (0.55 + 0.45 * roof);
    let leafy = smoothstep(1.5, 5.0, h + 2.5 * (ragged - 0.5)) * (1.0 - smoothstep(top * 0.70, top, h + 7.0 * (ragged - 0.5)));
    let thick = leafy * smoothstep(0.42, 0.62, ragged * 0.90 + roof * 0.17) * max(min(1.0, roof * 1.6), 1.0 - exp(-roof * d * 0.05));
    seen += through * thick * mix(leaves * (0.10 + 1.0 * smoothstep(0.32, 0.66, ragged) + 1.5 * smoothstep(0.38, 0.72, fleck)), skyline, haze);
    through *= 1.0 - thick;
  }
  if (slope >= 0.0) {
    // the last of the land stands a little over the level
    let ridge = 0.010 + 0.050 * grainAt(along * 3.1 + 7.0) + 0.012 * grainAt(along * 17.0);
    let soft = max(spread, 0.004);
    let hill = 1.0 - smoothstep(ridge - soft, ridge + soft, slope);
    var far = mix(skyToward(ray, rough), mix(earth, skyline, 0.55), hill);
    // and the wood that stands on it
    let crowns = (0.055 + 0.085 * grainAt(along * 8.0 + 3.0) + 0.050 * grainAt(along * 29.0)) * smoothstep(0.02, 0.22, beyond);
    far = mix(far, mix(leaves * (0.7 + 1.3 * grainAt(along * 23.0 + up * slope * 60.0)), skyline, 0.18), 1.0 - smoothstep(crowns - soft, crowns + soft, slope));
    return seen + through * far;
  }
  let d = min(1.62 / -slope, 5000.0);
  let place = eye + along * d;
  let roof = woodRoofAt(place, U.uWoodStand.w);
  let m = placeOnChart(place);
  let patches = 0.55 * smoothstep(0.30, 0.68, grainAt(vec3f(m * 0.17, 9.0))) + 0.25 * grainAt(vec3f(m * 0.55, 4.0)) + 0.20 * mix(0.5, grainAt(vec3f(m * 1.9, 2.0)), 1.0 - smoothstep(0.35, 1.2, spread * d));
  var ground = earth * (0.35 + 1.90 * patches) * mix(1.0, 0.70, roof);
  if (lights.numPointLights > 0u) { ground += lights.pointLights[0].color * 0.018 / (2.6 + d * d); }
  // and the wearer stands in the light of the nearest of it
  ground *= mix(0.30, 1.0, smoothstep(0.4, 2.4, d));
  return seen + through * mix(ground, skyline, 0.55 * (1.0 - exp(-d / 900.0)));
}

fn characterFill(N: vec3f, albedo: vec3f, ao: f32) -> vec3f {
  let a = saturate(dot(N, vec3f(0.332, 0.730, 0.597)));
  let b = saturate(dot(N, vec3f(-0.684, 0.456, 0.570)));
  return albedo * (U.fill * a + U.rim * b + mix(U.gnd, U.sky, 0.5 + 0.5 * N.y)) * RECIPROCAL_PI * mix(1.0, ao, 0.8);
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let kind = u32(in.vState.x * 255.0 + 0.5);
  let stuff = STUFF[kind * 2u];
  let crest = in.vState.y;
  let ao = ${glove ? 'textureSample(gloveColour, gloveSampler, in.vSeam).a' : 'in.vState.w'};
  let p = in.vBind;
  let rest = normalize(in.vRest);
  let px = max(length(fwidth(p)), 1e-6);
  let near = 1.0 - smoothstep(0.0007, 0.0018, px);
  // gloves lie at the origin of their own space and take no mud from the ground
  let onFoot = ${glove ? '0.0' : '1.0'};

  var albedo = stuff.rgb;
  var rough = stuff.a;
  var metal = 0.0;
  var glow = vec3f(0.0);
  var slope = vec3f(0.0);     // of the surface, in the bind pose
  var height = 0.0;           // metres, for what has an edge
  var coat = vec3f(0.0);      // what a coat of its own gives back, where there is one
  let onDevice = (p - DEVICE_AT) * DEVICE_AXES * 1000.0;

  let sx = dpdx(in.vViewPosition);
  let sy = dpdy(in.vViewPosition);
  let bx = dpdx(p);
  let by = dpdy(p);
${glove ? GLOVE : /* wgsl */`
  let make = STUFF[kind * 2u + 1u];
  metal = make.x;
  // Cloth and grain -----------------------------------------------------------
  var w = pow(abs(rest), vec3f(6.0));
  w /= w.x + w.y + w.z;
  let repeat = select(4.6, 8.0, kind == ${KIND.webbing}u);
  let tx = textureSample(textiles, textileSampler, p.zy * repeat) * 2.0 - 1.0;
  let ty = textureSample(textiles, textileSampler, p.xz * repeat) * 2.0 - 1.0;
  let tz = textureSample(textiles, textileSampler, p.xy * repeat) * 2.0 - 1.0;
  let wx = tx.xy * make.y + tx.zw * make.z;
  let wy = ty.xy * make.y + ty.zw * make.z;
  let wz = tz.xy * make.y + tz.zw * make.z;
  slope -= vec3f(0.0, wx.y, wx.x) * w.x + vec3f(wy.x, 0.0, wy.y) * w.y + vec3f(wz.x, wz.y, 0.0) * w.z;
  let thread = dot(vec3f(dot(tx.xy, tx.xy), dot(ty.xy, ty.xy), dot(tz.xy, tz.xy)), w);

  let broad = grainAt(p * 7.0 + 3.0);
  let patch0 = grainAt(p * 31.0);
  let fine = grainAt(p * 140.0);
  let speck = grainAt(p * 520.0);
  let low = saturate(in.vState.z * (0.6 + 0.8 * patch0));

  if (make.y > 0.0) {
    let cloth = f32(kind == ${KIND.canvas}u);
    albedo *= mix(0.86, 1.12, broad) * mix(0.95, 1.05, fine);
    albedo *= 1.06 - 0.95 * saturate(thread * 2.6) * min(make.y, 1.0);
    // sun and rubbing take the colour from the tops of the folds
    albedo = mix(albedo, albedo * vec3f(1.34, 1.31, 1.25), crest * cloth * (0.4 + 0.6 * patch0));
    albedo *= 1.0 - 0.34 * low;
    // pieces sewn on over the first cloth, where a body kneels and leans
    let d = in.vSeam.x;
    let sort = floor(in.vSeam.y / 100.0 + 0.0001);
    let edged = f32(sort == 2.0);
    let on = max(edged * smoothstep(0.0003, -0.0003 - px, d), f32(sort == 1.0)) * cloth;
    albedo = mix(albedo, albedo * vec3f(0.50, 0.54, 0.58), on);
    height += 0.0007 * edged * smoothstep(0.0005, -0.0005, d) * cloth;
    let s = abs(d);
    let felled = (1.0 - smoothstep(0.0060, 0.0072, d)) * step(0.0, d) * (1.0 - edged) * cloth;
    height += 0.0005 * felled - 0.0008 * (1.0 - smoothstep(0.0, 0.0014, s)) * cloth;
    albedo *= 1.0 - 0.50 * (1.0 - smoothstep(0.0002, 0.0014 + px * 0.5, s)) * cloth;
    // two rows of stitches, on the piece itself or down the folded side
    let side = select(d, -d, edged > 0.5);
    let row = min(abs(side - 0.0022), abs(side - 0.0052));
    let along = fract(in.vSeam.y / 0.0032);
    let stitch = (1.0 - smoothstep(0.00022, 0.00045 + px * 0.6, row)) * smoothstep(0.0, 0.16, along) * smoothstep(0.88, 0.70, along) * cloth * near;
    height += 0.0004 * stitch;
    albedo = mix(albedo, albedo * 1.35 + 0.04, stitch * 0.8);
    let pulled = (1.0 - smoothstep(0.0003, 0.0011, row)) * cloth * (1.0 - stitch);
    height -= 0.0004 * pulled;
    albedo *= 1.0 - 0.20 * pulled;
    rough = mix(rough, 0.97, low * 0.5);
  } else if (make.w > 0.0) {
    // Paint: orange peel, wipe marks, hairlines, and edges worn to the primer
    // and through it.
    var q = select(p.xy, p.zy, w.x > max(w.y, w.z));
    q = select(q, p.xz, w.y > max(w.x, w.z));
    let hair = hairlines(q, px) * (0.55 + 0.9 * broad);
    albedo *= mix(0.93, 1.05, broad) * mix(0.97, 1.03, patch0);
    // An edge is knocked here and there along it, by a stone or a door: how many
    // millimetres in the paint has gone, less how far this is from the edge
    // (tools/blender/explorer/knocks.py), and so ragged at its rim.
    var off_ = -4.0;
    if (crest > 0.02) {
      let crumb = grainAt(p * 270.0) - 0.5;
      let knock = smoothstep(0.42, 0.66, grainAt(p * 19.0 + 9.0));
      let lump = saturate(grainAt(p * 105.0 + 4.0) * 2.6 - 1.0);
      let gone = knock * (0.60 + 1.7 * lump * lump) - (1.0 - crest) * 12.0 + crumb * 1.0 + (speck - 0.5) * 0.9 - 0.10;
      // and what flew off flat, small, about a place that takes the blows
      let fleck = (speck * 0.50 + (grainAt(p * 830.0) - 0.5) * 0.45 + crumb * 0.30 + broad * 0.45 + patch0 * 0.35 + crest * 0.60 - 1.47) * 6.0;
      off_ = max(gone, min(fleck, 0.5));
    }
    let blur = 0.10 + px * 350.0;
    // (they are a millimetre across: of a larger pixel they fill only a part)
    let part = make.w * min(1.0, 0.0011 / px);
    let chip = smoothstep(-blur, blur, off_) * part;
    let bare = smoothstep(0.62 - blur, 0.62 + blur, off_) * part;
    let rub = saturate(1.0 + off_ * 0.30) * min(1.0, 0.0022 / px);
    let pale = f32(dot(stuff.rgb, vec3f(0.333)) > 0.2);
    // the rubbed zone round a chip is polished before it goes
    rough = mix(rough, rough * 0.80, rub);
    albedo = mix(albedo, albedo * mix(1.45, 1.03, pale), rub * 0.5);
    // the paint is feathered pale where it breaks, then primer, then the metal
    albedo = mix(albedo, albedo * mix(1.9, 1.12, pale) + 0.05, smoothstep(-0.45 - blur, -0.20 + blur, off_) * part);
    albedo = mix(albedo, mix(vec3f(0.150, 0.152, 0.146), vec3f(0.235, 0.232, 0.220), pale), chip);
    albedo = mix(albedo, vec3f(0.44, 0.43, 0.41), bare);
    metal = mix(metal, 1.0, bare);
    rough = mix(rough, 0.46, chip);
    height -= 0.00012 * chip + 0.00006 * bare;
    let mark = saturate(hair * (0.8 + 1.5 * crest)) * (1.0 - chip) * make.w;
    albedo = mix(albedo, mix(albedo * 2.2 + 0.02, albedo * 0.80, pale), mark * 0.55);
    rough += 0.20 * mark + 0.16 * (broad - 0.5) + 0.07 * (fine - 0.5);
    height += 0.0000045 * grainAt(p * 760.0) * near;
  } else if (kind == ${KIND.titanium}u) {
    let turned = grainAt(p * vec3f(90.0, 700.0, 90.0));
    albedo *= mix(0.72, 1.08, broad) * mix(0.90, 1.04, turned);
    albedo = mix(albedo, vec3f(0.60, 0.59, 0.56), crest * (0.10 + 0.25 * patch0));
    rough += 0.16 * (turned - 0.5) + 0.18 * (patch0 - 0.5);
  } else if (kind == ${KIND.nozzle}u) {
    // straw, plum and blue, one after another from the mouth to the throat, as heat leaves metal
    let into = 1.0 - ao;
    let tide = into * 2.6 + 0.35 * (patch0 - 0.5);
    let blued = mix(vec3f(0.42, 0.33, 0.20), vec3f(0.22, 0.13, 0.17), smoothstep(0.35, 0.85, tide));
    albedo = mix(albedo, mix(blued, vec3f(0.10, 0.13, 0.20), smoothstep(0.85, 1.5, tide)), smoothstep(0.05, 0.35, tide) * 0.75) * mix(0.75, 1.1, fine);
    rough += 0.16 * (patch0 - 0.5) + 0.10 * into;
    let sides = select(U.heat.zw, U.heat.xy, p.y > 0.8);
    let hot = saturate(select(sides.x, sides.y, p.x > 0.0) * (0.45 + 0.9 * into));
    glow = mix(vec3f(1.0, 0.10, 0.008), vec3f(1.0, 0.52, 0.20), hot) * hot * hot * hot * 5.0;
  } else if (kind == ${KIND.machined}u || kind == ${KIND.anodised}u) {
    // milled, and drawn lengthwise with a fine paper; or blasted and dyed, and
    // through to the metal at the corners that rub
    let q = onDevice * vec3f(0.05, 1.7, 1.7);
    let drawn = mix(0.5, 0.6 * grainAt(q) + 0.4 * grainAt(q * 2.7 + 11.0), near);
    let handled = smoothstep(0.30, 0.75, 0.6 * broad + 0.4 * patch0);
    if (kind == ${KIND.machined}u) {
      albedo *= mix(0.86, 1.06, drawn) * mix(0.90, 1.0, handled);
      albedo = mix(albedo, vec3f(0.62, 0.61, 0.59), crest * (0.35 + 0.45 * patch0));
      rough += 0.16 * (drawn - 0.5) + 0.12 * (0.5 - handled) - 0.05 * crest;
      height += 0.0000016 * drawn * near;
    } else {
      let bead = mix(0.5, speck, near);
      let bare = smoothstep(0.95, 1.10, crest + 0.55 * (fine - 0.5) + 0.40 * (speck - 0.5));
      albedo = mix(albedo * mix(0.90, 1.10, bead), vec3f(0.42, 0.42, 0.41), bare);
      metal = bare;
      coat = vec3f(0.062, 0.065, 0.070);
      rough += 0.10 * (bead - 0.5) - 0.10 * handled - 0.08 * crest;
      height += 0.0000050 * bead * near;
    }
  } else if (kind == ${KIND.rubber}u || kind == ${KIND.leather}u) {
    albedo *= mix(0.80, 1.22, broad);
    albedo = mix(albedo, albedo * 2.3 + 0.006, crest * (0.25 + 0.75 * patch0) * 0.75);
    rough += 0.20 * (patch0 - 0.5) - 0.12 * crest;
  }

  // Glass ---------------------------------------------------------------------
  // The way of the eye's ray in the bind pose: the piece is stiff, so what turns
  // the one triangle into the other turns the ray.
  var looked = p;
  if (kind == ${KIND.lens}u || kind == ${KIND.pane}u) {
    let sn = cross(sx, sy);
    let toEye = normalize(in.vViewPosition);
    // (vViewPosition runs from the place to the eye: both its slopes are turned about)
    let ray = normalize((bx * dot(cross(sy, sn), toEye) + by * dot(cross(sn, sx), toEye) - cross(bx, by) * dot(sn, toEye)) / max(dot(sn, sn), 1e-30));
    let eye = ray * DEVICE_AXES;
    let mm = px * 1000.0;
    if (kind == ${KIND.pane}u) {
      looked = p + ray * (0.0009 / max(-eye.z, 0.25));
    } else if (kind == ${KIND.lens}u) {
      if (onDevice.y > -14.0) {
        let at = (onDevice - ${v3(DEVICE.lens.toArray().map((x) => x * 1000))}) * TUBE_AXES;
        let inside = intoLens(at, eye * TUBE_AXES, mm);
        albedo = inside.color;
        glow = inside.glow * U.lit;
        coat = mix(vec3f(0.030, 0.052, 0.040), vec3f(0.075, 0.028, 0.090), smoothstep(2.0, 9.0, length(at.xy)));
      } else {
        albedo = intoWindow(onDevice.xy + eye.xy * (1.4 / max(-eye.z, 0.3)) - vec2f(26.0, -22.5), mm);
        coat = vec3f(0.036, 0.030, 0.050);
      }
    }
  }

  // Print ---------------------------------------------------------------------
  let found = findPrint(looked, rest, kind);
  let foot = clamp(log2(max(px * 0.6 * found[0].z * 1024.0, 1e-4)), 0.0, 6.0);
  let ink = textureSampleLevel(page, pageSampler, found[0].xy, foot).rgb * found[0].w;
  if (kind == ${KIND.screen}u) {
    glow = mix(vec3f(0.10, 0.62, 0.66), vec3f(0.62, 0.95, 0.92), ink.g) * ink.g * 0.85 + vec3f(0.004, 0.012, 0.014);
  } else if (kind == ${KIND.pane}u) {
    glow = mix(U.tint * 0.45, mix(U.tint, vec3f(1.0), 0.38), ink.g) * ink.g * 0.95 * U.lit + U.tint * (0.010 * U.lit + 0.10 * ink.b * (1.0 - U.lit));
  } else {
    let worn = smoothstep(0.20, 0.36, fine * 0.55 + patch0 * 0.35 + broad * 0.25);
    albedo = mix(albedo, found[1].rgb, ink.r * worn * 0.92);
  }
  if (kind == ${KIND.lamp}u) { glow = vec3f(0.80, 0.92, 1.0) * 0.9; }
  if (kind == ${KIND.signal}u) { glow = mix(U.tint, vec3f(1.0), 0.35) * 1.3 * U.lit; }
  if (kind == ${KIND.rubber}u) { glow = U.tint * 0.55 * ink.r * U.lit; }

  // Dirt lies in the corners, and climbs from the ground ------------------------
  let climb = smoothstep(0.62, 0.02, p.y + 0.22 * (patch0 - 0.5) + 0.16 * (broad - 0.5)) * onFoot;
  let up = 0.5 + 0.5 * rest.y;
  let sole = smoothstep(0.24, 0.05, p.y + 0.10 * (patch0 - 0.5)) * onFoot;
  var dust = low * 0.46 + climb * (0.06 + 0.50 * patch0 * fine + 0.24 * up * up) + sole * (0.06 + 0.16 * fine) + 0.04 * up * patch0;
  dust *= f32(kind != ${KIND.visor}u && kind != ${KIND.lamp}u && kind != ${KIND.screen}u && kind != ${KIND.lens}u && kind != ${KIND.pane}u && kind != ${KIND.signal}u) * (1.0 - 0.6 * crest);
  dust = saturate(dust);
  albedo = mix(albedo, vec3f(0.150, 0.122, 0.092), dust * 0.62);
  rough = mix(rough, 0.92, dust * 0.75);
  metal *= 1.0 - dust * 0.8;`}

  // Bend the normal by both: a slope is read across the pixel ---------------------
  let baseNormal = normalize(in.vNormal);
  let rise = vec2f(dot(slope, bx) + dpdx(height), dot(slope, by) + dpdy(height));
  let r1 = cross(sy, baseNormal);
  let r2 = cross(baseNormal, sx);
  let det = dot(sx, r1);
${glove ? /* wgsl */`  // the way the picture leans is told along the slopes of its own u and v
  let du = dpdx(in.vSeam);
  let dv = dpdy(in.vSeam);
  let acrossU = (cross(sy, baseNormal) * du.x + cross(baseNormal, sx) * dv.x) * sign(det);
  let acrossV = (cross(sy, baseNormal) * du.y + cross(baseNormal, sx) * dv.y) * sign(det);
  let even = inverseSqrt(max(max(dot(acrossU, acrossU), dot(acrossV, acrossV)), 1e-20));
  let leant = leans.xy * 2.0 - 1.0;
  let sewn = normalize((acrossU * leant.x + acrossV * leant.y) * even + baseNormal * sqrt(max(0.02, 1.0 - dot(leant, leant))));` : '  let sewn = baseNormal;'}
  var normal = normalize(abs(det) * sewn + sign(det) * (rise.x * r1 + rise.y * r2));
  normal = select(baseNormal, normal, abs(det) > 1e-14);

  let geometryPosition = -in.vViewPosition;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let edge = 1.0 - saturate(dot(baseNormal, geometryViewDir));
  if (kind == ${KIND.visor}u) {
    // A dark coat, bronze low down and going to petrol towards the brow, with
    // the thin film's turn of colour at the rim of it. Nothing shows through.
    let high = smoothstep(1.609, 1.739, p.y);
    let film = smoothstep(0.30, 0.95, edge);
    let coat = mix(vec3f(0.300, 0.215, 0.135), vec3f(0.120, 0.165, 0.180), high);
    let turn = 0.5 + 0.5 * cos(vec3f(0.0, 2.1, 4.2) + edge * 9.0 + p.y * 14.0);
    albedo = mix(coat, vec3f(0.20, 0.40, 0.46), film * 0.55) * (0.93 + 0.14 * turn);
    let smear = smoothstep(0.35, 0.9, broad * 0.6 + patch0 * 0.5);
    rough = 0.050 + 0.055 * smear + 0.20 * hairlines(p.xy, px);
    metal = 1.0;
  }

  // Cloth drinks the water and is dark for long; what is hard sheds it, in beads and runs
  if (U.wet.y + U.wet.z > 0.0) {
    let to = U.wet.x + 0.09 * (broad - 0.5) + 0.05 * (patch0 - 0.5);
    let soaked = mix(U.wet.w, 1.0 - smoothstep(to - 0.05, to + 0.04, p.y), onFoot); let drinks = saturate(make.y);
    let runs = smoothstep(0.42, 0.66, grainAt(vec3f(p.x * 95.0, p.y * 11.0, p.z * 95.0)) * 0.6 + 0.4 * fine) * (1.0 - drinks);
    albedo *= 1.0 - soaked * U.wet.y * mix(0.10, 0.46, drinks);
    let shine = soaked * U.wet.z; rough = mix(rough, min(rough, mix(mix(0.26, 0.10, runs), 0.40, drinks)), shine * mix(0.55 + 0.45 * runs, 0.85, drinks));
  }

  let metalnessFactor = saturate(metal);
  // Out of doors the eye is opened for leaves and wet earth, which give back a
  // twentieth of the light: paint measured in a studio would burn out beside them.
  // On snow and pale rock it is closed again, and the paint is seen for what it is.
  var outside = 1.0;
  if (U.room < 0.5 && lights.numHemisphereLights > 0u) {
    let day = smoothstep(0.01, 0.12, dot(lights.hemisphereLights[0].skyColor, vec3f(0.333)));
    let pale = smoothstep(0.12, 0.60, dot(U.land, vec3f(0.333)));
    outside = mix(mix(1.0, mix(0.40, 0.60, pale), day), mix(1.0, mix(0.72, 0.81, pale), day), metalnessFactor);
  }
  let diffuseColor = vec4f(albedo * outside, 1.0);
  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(dpdx(baseNormal)), abs(dpdy(baseNormal)));
  material.roughness = min(clamp(rough, 0.045, 1.0) + min(max(max(dxy.x, dxy.y), dxy.z), 0.35), 1.0);
  material.specularColor = select(vec3f(0.04 * mix(0.65, 1.0, U.room)${glove ? ' * (1.0 - 0.5 * make.y)' : ''}), coat, coat.r > 0.0);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;

  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let geometryNormal = normal;
  let geometryClearcoatNormal = vec3f(0.0);
  let woodUp = (frame.viewMatrix * vec4f(U.uWoodUp, 0.0)).xyz;
  let wood = woodLight(in.vRoof, leafGlowToward(dot(normal, woodUp), dot(woodUp, lights.directionalLights[0].direction), dot(normal, lights.directionalLights[0].direction)));
  material.dfg = dfgSample(vec2f(material.roughness, saturate(dot(geometryNormal, geometryViewDir))));
  var directLight: IncidentLight;
  var lit = vec3f(0.0);
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    // The lamp on the brow shines past the one who wears it. Seen from beside
    // them it would only rake the cloth: what lights the legs is the lit ground.
    let below = length(pointLight.position - geometryPosition);
    let aside = smoothstep(0.35, 0.90, length(pointLight.position));
    // (that lamp is never further from a boot than this, and has no cone: a
    // headlight or a flood is a light like any other)
    let cone = vec3f(pointLight.coneX, pointLight.coneY, pointLight.coneZ);
    let worn = (1.0 - U.room) * (1.0 - smoothstep(2.2, 3.0, below)) * (1.0 - step(0.25, dot(cone, cone)));
    directLight.color *= mix(1.0, 0.45 * smoothstep(0.40, 1.15, below) * mix(1.0, 0.06, aside), worn);
    lit += pointLight.color * (0.055 * aside * worn * smoothstep(0.1, 1.6, below) * (0.60 - 0.40 * dot(geometryNormal, woodUp)));
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    directLight = getDirectionalLightInfo(lights.directionalLights[i]);
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      directLight.color *= select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position)),
        directLight.visible && object.receiveShadow > 0.5) * woodSun(in.vRoof, flecksRun(length(in.vViewPosition)));
    }
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  // a screen is as bright as the light about it asks for
  var asked = 1.0;
  if (U.room < 0.5 && lights.numHemisphereLights > 0u) { asked = clamp(dot(lights.hemisphereLights[0].skyColor, vec3f(0.14)), 0.015, 0.7); }
  // and so is the picture the projector throws, which shines on the one who wears it
  var thrown = vec3f(0.0);
  if (U.beam.w > 0.0) {
    let to = (frame.viewMatrix * vec4f(U.beam.xyz, 1.0)).xyz - geometryPosition;
    let far = length(to);
    lit += U.tint * (U.beam.w * asked * 0.050 * saturate(0.35 + 0.65 * dot(geometryNormal, to / max(far, 1e-4))) / (far * far + 0.03));
    if (kind == ${KIND.visor}u) {
      let back = reflect(-geometryViewDir, geometryNormal);
      let past = length(to - back * dot(to, back));
      thrown = U.tint * (U.beam.w * asked * 0.26 * smoothstep(0.0, 0.1, dot(to, back)) * exp(-past * past * 75.0));
    }
  }
  if (U.room < 0.5 && lights.numDirectionalShadows > 0u) { gSunny = sunOnRoof(in.vDirectionalShadowCoord0); }
  var iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    var hemi = lights.hemisphereLights[i];
    hemi.groundColor = groundLight(hemi);
    irradiance += getHemisphereLightIrradiance(hemi, geometryNormal);
  }
  var radiance = vec3f(0.0);
  if (U.useEnvMap > 0.5) {
    // Out of doors the hemisphere already is the light of this sky.
    iblIrradiance += getIBLIrradiance(geometryNormal) * U.room;
    radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  }
  irradiance *= wood.sky;
  // The hemisphere has a side toward the sun already; in a wood, whose edge is
  // lighter, there is a little more of one: without it a figure in the shade has
  // no shape. And the ground at one's feet gives back more of the sun than the
  // mean of the land does, which is most of what lights a dark side by day.
  if (U.room < 0.5 && lights.numDirectionalLights > 0u && lights.numHemisphereLights > 0u) {
    let toSun = lights.directionalLights[0].direction;
    let side = dot(geometryNormal, normalize(toSun * 0.8 + woodUp * 0.5));
    irradiance *= mix(mix(0.90, 0.60, saturate(in.vRoof * 1.5)), 1.15, smoothstep(-0.9, 1.0, side));
    let below = 0.5 - 0.5 * dot(geometryNormal, woodUp);
    let much = max(dot(U.share, vec3f(0.2126, 0.7152, 0.0722)), 1e-3);
    irradiance += lights.hemisphereLights[0].groundColor * (U.share / sqrt(much)) * (gSunny * 1.5 * below * (0.4 + 0.6 * below) * wood.sky);
  }
  irradiance += lit;
  iblIrradiance *= wood.sky;
  radiance *= wood.sky;
  // The sky on record is clear and without the land's haze: bare metal and dark
  // paint would take the whole of its blue.
  if (U.room < 0.5) { radiance = mix(radiance, vec3f(dot(radiance, vec3f(0.2126, 0.7152, 0.0722))) * vec3f(1.03, 1.0, 0.96), 0.72); }
  let ray = transformDirectionByInverseViewMatrix(reflect(-geometryViewDir, geometryNormal), frame.viewMatrix);
  if (U.flightDeck > 0.0) {
    // The flight deck has its own light layer. Use the same transmitted sun
    // and sky as the consoles, shaded below the instrument coaming.
    let open = U.flightDeck * mix(0.35, smoothstep(0.91, 1.48, p.y), onFoot);
    let through = open * (1.0 - U.uBerthLight.x);
    let sun = U.uShipSunDirWorld;
    let aperture = smoothstep(-0.18, 0.22, max(0.95 * dot(sun, U.uShipFwdWorld), dot(sun, U.uShipUpWorld)));
    let key = IncidentLight(U.uShipSunColor * (0.92 * through * aperture), (frame.viewMatrix * vec4f(sun, 0.0)).xyz, true);
    RE_Direct(key, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
    let n = transformDirectionByInverseViewMatrix(geometryNormal, frame.viewMatrix);
    let console = saturate(dot(n, U.uShipFwdWorld - U.uShipUpWorld * 0.38));
    irradiance += U.uShipWinSky * (3.4 * through) + vec3f(0.16, 0.30, 0.38) * (open * console);
    // A broad reflection of the windshield breaks up the dark visor.
    let pane = smoothstep(0.22, 0.6, dot(ray, U.uShipFwdWorld)) * smoothstep(-0.23, 0.06, dot(ray, U.uShipUpWorld));
    radiance += U.uShipWinSky * (through * pane);
  }
  let bend = fwidth(ray);
  let mirrors = kind == ${KIND.visor}u && U.room < 0.5 && U.useEnvMap > 0.5 && lights.numHemisphereLights > 0u && lights.numDirectionalLights > 0u;
  if (mirrors) {
    let key = lights.directionalLights[0];
    radiance = landAbout(ray, (vec4f(geometryPosition, 0.0) * frame.viewMatrix).xyz, transformDirectionByInverseViewMatrix(key.direction, frame.viewMatrix),
      key.color, max(bend.x, max(bend.y, bend.z)), material.roughness);
  }
  if (in.vRoof > 0.01 && lights.numDirectionalLights > 0u) {
    irradiance += lights.directionalLights[0].color * sunOnRoof(in.vDirectionalShadowCoord0) * wood.leaves;
  }
  let shone = reflectedLight.indirectSpecular;
  RE_Indirect(irradiance, iblIrradiance, radiance, geometryPosition, geometryNormal, geometryViewDir, geometryNormal, material, 1.0, &reflectedLight);
  // The sky is in the picture already, and not laid over it again: in a wood it
  // would make dark paint blue.
  let both = radiance + getIndirectLightRadiance(geometryViewDir, geometryNormal, material.roughness);
  if (U.room < 0.5 && U.useEnvMap > 0.5) {
    reflectedLight.indirectSpecular = shone + (reflectedLight.indirectSpecular - shone) * radiance / max(both, vec3f(1e-6));
  }
  // A cloud takes the sun off whatever is on record, to a floor that is brighter
  // than a wood in a mirror. But for the sun's own glint the visor is not lit by it.
  // @lighting exportMade(mirrors && dot(reflectedLight.directSpecular, vec3f(1.0)) < 0.02);
  glow = glow * asked + thrown;
  // and the lamps burn when the light at the brow does
  if (kind == ${KIND.lamp}u && lights.numPointLights > 0u) {
    glow += min(lights.pointLights[0].color, vec3f(1.0)) * 0.6 * step(length(lights.pointLights[0].position - geometryPosition), 0.6);
  }
  let mirrored = max(reflectedLight.indirectSpecular, vec3f(1e-5));

  reflectedLight.directDiffuse *= U.sun;
  reflectedLight.directSpecular *= U.sun;
  // the nap of the cloth takes light from beside it
  if (make.y > 0.0) {
    let pile = pow(edge, 3.0);
    reflectedLight.indirectDiffuse += ((iblIrradiance + irradiance) * 0.045 + U.sky * 0.10) * sqrt(diffuseColor.rgb) * pile * ao;
  }
  // light that comes off the cloth beside a fold is of its own colour
  let open = mix(vec3f(ao), pow(vec3f(ao), vec3f(1.0) - 0.45 * sqrt(diffuseColor.rgb)), 0.8);
  reflectedLight.indirectDiffuse *= open;
  reflectedLight.indirectSpecular *= mix(saturate(pow(saturate(dot(normal, geometryViewDir)) + ao, exp2(-16.0 * material.roughness - 1.0)) - 1.0 + ao), ao, 0.4);
  reflectedLight.directDiffuse *= mix(1.0, saturate(ao * 1.8), 0.6);
  reflectedLight.directSpecular *= saturate(ao * 1.6);
  // @lighting lightingEnvironment = packRadiance(unpackRadiance(lightingEnvironment) * min(reflectedLight.indirectSpecular / mirrored, vec3f(1.5)));
  reflectedLight.indirectDiffuse += characterFill(normal, diffuseColor.rgb * (1.0 - metalnessFactor), ao) * wood.sky;

  var color = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular + glow;
  if (U.fog > 0.5) {
    color = applyFog(color, in.vFogDepth);
  }
  return vec4f(color, 1.0);
}
`;

const codes = [];
export const portExplorerSuit = worldMaterialPort(function (material) {
  const pmrem = () => (material.envMap?.isPMREMTexture ? material.envMap : null);
  const { light, print: page, glove } = material.userData;
  material.userData.wgslWorld = {
    code: codes[glove ? 1 : 0] ||= codeFor(!!glove),
    deformation: true,
    layout: LAYOUT,
    uniforms: {
      fog: { get value() { return material.fog ? 1 : 0; } },
      useEnvMap: { get value() { return pmrem() ? 1 : 0; } },
      flightDeck: { get value() { return light.flightDeck ?? 0; } },
      uShipSunDirWorld: shipAmbient.uShipSunDirWorld, uShipSunColor: shipAmbient.uShipSunColor,
      uShipFwdWorld: shipAmbient.uShipFwdWorld, uShipUpWorld: shipAmbient.uShipUpWorld,
      uShipWinSky: shipAmbient.uShipWinSky, uBerthLight: shipAmbient.uBerthLight,
      fill: light.fill, rim: light.rim, sky: light.sky, gnd: light.gnd, sun: light.sun, room: light.room, wet: light.wet, land: light.land, share: light.share, cloud: light.cloud,
      bent: light.bent, heat: light.heat, lit: light.lit, tint: light.tint, beam: light.beam,
      textiles: { get value() { return material.normalMap; } },
      page: { value: page },
      ...(glove ? { gloveColour: { value: glove.colour }, gloveLean: { value: glove.lean } } : {}),
      envMap: { get value() { return pmrem(); } },
      ...woodCharts.world,
      ...pmremUniforms(material, pmrem),
    },
    attributes: [
      ['position', 'vec3f'],
      ['normal', 'vec3f'],
      ['uv', 'vec2f'],
      ['kind', 'vec4f'],
      ...(glove ? [] : [['fold', 'vec4f']]),
    ],
    textures: [
      { binding: 1, uniform: 'textiles', kind: '2d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'page', kind: '2d', sampler: { binding: 4 } },
      { binding: 5, uniform: 'envMap', kind: 'cube', sampler: { binding: 6 } },
      ...woodChartTextures(7),
      ...(glove ? [{ binding: GLOVE_TEXTURES, uniform: 'gloveColour', kind: '2d', sampler: { binding: GLOVE_TEXTURES + 2 } },
        { binding: GLOVE_TEXTURES + 1, uniform: 'gloveLean', kind: '2d' }] : []),
    ],
    phase: 'opaque',
    state: { depthTest: true, depthWrite: true, cullMode: 'back', blend: 'none' },
  };
  return material;
}, { userData: ['light', 'print', 'glove'] });
