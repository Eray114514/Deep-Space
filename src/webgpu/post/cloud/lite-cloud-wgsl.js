import { thermalBudget } from './thermal-budget.js';
// WGSL shaders for the WebGPU Lite Cloud pass:
//   1. shadow uniforms for thermalShadow (sun-aligned transmittance)
//   2. marchShader     (low-res 3-MRT shell march: radiance, aux depth-range, shaft loss)
//   3. resolveShader   (2x temporal Catmull-Rom upsampling & variance clamping)
//   4. compositeShader (full-res blend over lit scene + surface cloud shadow)
//   5. listener uniforms for the 1x1 density probe
import { HAZE_WGSL } from '../common/haze-in-air.js';
import { wgslStructFromLayout, fullscreenVsWGSL, depthHelpersWGSL } from '../common/depth-wgsl.js';
import { ringShadowUniformLayout, ringShadowWGSL } from '../common/ring-shadow-wgsl.js';
import { airSampleShare } from '../../../atmosphere-quadrature.js';
import { atmosphereTransportUniformLayout, makeAtmosphereTransportWGSL } from '../atmosphere/atmosphere-transport-wgsl.js';
import { cloudAirFrustumLookupWGSL } from '../atmosphere/atmosphere-lut.js';
import {
  cloudFieldUniformLayout,
  shadowLookupUniformLayout,
  weatherAtlasWGSL,
  cloudHelpersWGSL,
  shadowLookupWGSL,
  surfaceShadow,
  frontCoverageWGSL,
} from './cloud-field-wgsl.js';
import { makeThermalFieldWGSL, thermalLayout } from './thermal-field-wgsl.js';
import { farViewWGSL } from './far-deck-wgsl.js';
import { reliefLookupWGSL, reliefViewWGSL } from './cloud-relief-wgsl.js';
import { DROP_FALL_SPEED } from '../../../weather/wind.js';
import { hillSunWGSL } from './hill-shade.js';
import { iceLightWGSL, thermalIceWGSL, thermalIceMarchWGSL, thermalIceBackWGSL } from './thermal-ice-wgsl.js';
import {
  solarLookupWGSL, thermalFarWGSL, thermalResolveWGSL, thermalTraceWGSL, thermalMarchWGSL, thermalStoreWGSL, thermalShadeWGSL,
} from './thermal-trace-wgsl.js';

// ---------------------------------------------------------------- 1. Shadow map

export const cloudShadowUniformLayout = [
  ...cloudFieldUniformLayout,
  ['uCameraLocal', 'vec3f'],
  ['uSunDirection0', 'vec3f'],
  ['uShadowExtent', 'f32'],
  ['uShadowX', 'vec3f'],
  ['uExtinction', 'f32'],
  ['uShadowY', 'vec3f'],
  ['uShadowCenter', 'vec2f'],
];

// ---------------------------------------------------------------- 2. March (3-MRT)

const cloudMarchUniformLayout = [
  ...atmosphereTransportUniformLayout,
  ...ringShadowUniformLayout,
  ...cloudFieldUniformLayout,
  ...shadowLookupUniformLayout,
  ['uFrame', 'f32'],
  ['uExtinction', 'f32'],
  ['uScatterGain', 'f32'],
  ['uShaftStrength', 'f32'],
  ['uRainClimate', 'vec3f'],
  ['uSquall', 'f32'],
  ['uFlash', 'vec4f'], ['uStrikeR', 'f32'], ['uFilm', 'vec4f'],
  ['uPixelAngle', 'f32'],
  ['uCloudCast', 'f32'],
  ['uLightOrigin', 'vec4f'],
  ['uFlightGrid', 'f32'],
  ['uCloudTint', 'vec3f'],
  ['uSubpixel', 'vec2f'],
  ['uMarchTexel', 'vec2f'],
  ['uSceneJitterUv', 'vec2f'],
  ['uOcclusionDepth', 'f32'],
];

const cloudMarchTextures = {
  1: { uniform: 'tSceneDepth', kind: 'depth' },
  2: { uniform: 'tOpticalDepth', kind: '2d', sampler: true },
  4: { uniform: 'tSkyLight', kind: '2d', sampler: true },
  6: { uniform: 'uNoise', kind: '3d', sampler: true },
  9: { uniform: 'uSurfaceTex', kind: '2d' },
  10: { uniform: 'tShadow', kind: '2d', sampler: true },
  12: { uniform: 'uDetailNoise', kind: '3d', sampler: true },
  14: { uniform: 'tOcclusionDepth', kind: '2d' },
  17: { uniform: 'uCells', kind: '3d' },
  18: { uniform: 'uPrecipitation', kind: '2d' },
};

export const thermalMarchLayout = [
  ...cloudMarchUniformLayout, ...thermalLayout, ['uFillOrigins', 'mat3x3f'],
  ['uSolarFrame', 'mat3x3f'], ['uSolarOrigin', 'vec4f'], ['uAirFrustumMax', 'f32'], ['uAirClearTo', 'f32'],
];
export const thermalMarchTextures = {
  ...cloudMarchTextures,
  23: { uniform: 'tThermalBounds', kind: 'buffer' },
  25: { uniform: 'tSolarBeam', kind: '3d' },
  15: { uniform: 'tCloudLight', kind: '3d' },
  19: { uniform: 'tCloudField', kind: '3d' },
  20: { uniform: 'tThermalFar', kind: '3d' },
  21: { uniform: 'tThermalFill', kind: '3d' },
  22: { uniform: 'tForecast', kind: '2d' },
};

export function makeCloudMarchWGSL({ steps = 96, stage = 'combined', compute = false } = {}) {
  const budget = thermalBudget(steps);
  const { packed } = budget;
  const trace = stage === 'trace';
  const shade = stage === 'shade';
  const deck = stage === 'deck';
  const remote = deck || stage === 'far';
  const coordExpr = compute ? 'pix' : 'vec2i(in.pos.xy)';
  const posExpr = compute ? 'posXY' : 'in.pos.xy';
  const entryHead = compute
    ? (remote ? /* wgsl */`
@group(0) @binding(24) var rayNodes: texture_2d_array<f32>;
@group(0) @binding(31) var<storage, read> remoteList: array<u32>;
@group(0) @binding(32) var<storage, read> remoteIndirect: array<u32>;
@group(0) @binding(33) var<storage, read_write> remoteOutBuf: array<vec4f>;
${deck ? '@group(0) @binding(34) var deckLight: texture_storage_2d<rgba32float, write>;' : ''}
fn remotePixel(posXY: vec2f, vUv: vec2f, pix: vec2i) -> vec4f {` : trace ? /* wgsl */`
@group(0) @binding(24) var rayNodes: texture_storage_2d_array<rgba32float, write>;
@group(0) @binding(26) var<storage, read> activeList: array<u32>;
@group(0) @binding(27) var<storage, read_write> remoteList: array<u32>;
@group(0) @binding(28) var<storage, read> traceIndirect: array<u32>;
@group(0) @binding(29) var<storage, read_write> remoteIndirect: array<atomic<u32>>;
@group(0) @binding(30) var<storage, read_write> remoteOutBuf: array<vec4f>;
@group(0) @binding(31) var<storage, read> tTileBounds: array<vec2f>;
fn tracePixel(posXY: vec2f, vUv: vec2f, pix: vec2i) -> bool {
  var nodes: array<vec3f, 6>;` : /* wgsl */`
@group(0) @binding(24) var rayNodes: texture_2d_array<f32>;
@group(0) @binding(33) var<storage, read> activeList: array<u32>;
@group(0) @binding(34) var<storage, read> traceIndirect: array<u32>;
@group(0) @binding(35) var<storage, read> remoteOutBuf: array<vec4f>;
@group(0) @binding(36) var outRad: texture_storage_2d<rgba16float, write>;
@group(0) @binding(37) var outAux: texture_storage_2d<rgba32float, write>;
@group(0) @binding(38) var outShaft: texture_storage_2d<rgba16float, write>;
fn shadePixel(posXY: vec2f, vUv: vec2f, pix: vec2i) -> MarchOut {`)
    : (remote ? /* wgsl */`
@group(0) @binding(24) var rayNodes: texture_2d_array<f32>;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {` : trace ? /* wgsl */`
@group(0) @binding(24) var rayNodes: texture_storage_2d_array<rgba32float, write>;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  var nodes: array<vec3f, 6>;` : /* wgsl */`
${shade ? /* wgsl */`
@group(0) @binding(24) var rayNodes: texture_2d_array<f32>;` : ''}
@fragment fn fs(in: VsOut) -> MarchOut {`);
  const computeMain = !compute ? '' : trace ? /* wgsl */`
var<workgroup> wgRemCount: atomic<u32>;
var<workgroup> wgRemBase: u32;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) lid: u32) {
  if (lid == 0u) { atomicStore(&wgRemCount, 0u); }
  workgroupBarrier();
  let alive = gid.x < traceIndirect[3];
  var packedCoord = 0u;
  var needRemote = false;
  if (alive) {
    packedCoord = activeList[gid.x];
    let pix = vec2i(i32(packedCoord & 0xffffu), i32(packedCoord >> 16u));
    let posXY = vec2f(pix) + 0.5;
    needRemote = tracePixel(posXY, posXY * U.uMarchTexel, pix);
  }
  var remSlot = 0u;
  if (needRemote) { remSlot = atomicAdd(&wgRemCount, 1u); }
  workgroupBarrier();
  let wgTotal = atomicLoad(&wgRemCount);
  if (lid == 0u && wgTotal > 0u) {
    wgRemBase = atomicAdd(&remoteIndirect[3], wgTotal);
    atomicMax(&remoteIndirect[0], (wgRemBase + wgTotal + 63u) / 64u);
  }
  workgroupBarrier();
  if (needRemote) {
    remoteList[wgRemBase + remSlot] = packedCoord;
  }
}
` : remote ? /* wgsl */`
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= remoteIndirect[3]) { return; }
  let packedCoord = remoteList[gid.x];
  let pix = vec2i(i32(packedCoord & 0xffffu), i32(packedCoord >> 16u));
  let posXY = vec2f(pix) + 0.5;
  let dimsX = i32(round(1.0 / U.uMarchTexel.x));
  remoteOutBuf[pix.y * dimsX + pix.x] = remotePixel(posXY, posXY * U.uMarchTexel, pix);
}
` : /* wgsl */`
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= traceIndirect[3]) { return; }
  let packedCoord = activeList[gid.x];
  let pix = vec2i(i32(packedCoord & 0xffffu), i32(packedCoord >> 16u));
  let posXY = vec2f(pix) + 0.5;
  let res = shadePixel(posXY, posXY * U.uMarchTexel, pix);
  textureStore(outRad, pix, res.color);
  textureStore(outAux, pix, res.gAux);
  textureStore(outShaft, pix, res.gShaft);
}
`;
  const start = /* wgsl */`
${wgslStructFromLayout('CloudMarchUniforms', thermalMarchLayout)}

@group(0) @binding(0) var<uniform> U: CloudMarchUniforms;
@group(0) @binding(1) var tSceneDepth: texture_depth_2d;
@group(0) @binding(2) var tOpticalDepth: texture_2d<f32>;
@group(0) @binding(3) var sOpticalDepth: sampler;
@group(0) @binding(4) var tSkyLight: texture_2d<f32>;
@group(0) @binding(5) var sSkyLight: sampler;
@group(0) @binding(6) var uNoise: texture_3d<f32>;
@group(0) @binding(7) var sNoise: sampler;
@group(0) @binding(8) var uCloudTex: texture_2d<f32>;
@group(0) @binding(9) var uSurfaceTex: texture_2d<f32>;
@group(0) @binding(10) var tShadow: texture_2d<f32>;
@group(0) @binding(11) var sShadow: sampler;
@group(0) @binding(12) var uDetailNoise: texture_3d<f32>;
@group(0) @binding(13) var sDetailNoise: sampler;
@group(0) @binding(14) var tOcclusionDepth: texture_2d<f32>;
@group(0) @binding(15) var tCloudLight: texture_3d<f32>;
@group(0) @binding(19) var tCloudField: texture_3d<f32>;
@group(0) @binding(23) var<storage, read> tThermalBounds: array<vec4f>;
@group(0) @binding(20) var tThermalFar: texture_3d<f32>;
@group(0) @binding(21) var tThermalFill: texture_3d<f32>;
@group(0) @binding(22) var tForecast: texture_2d_array<f32>;
@group(0) @binding(17) var uCells: texture_3d<f32>;
@group(0) @binding(18) var uPrecipitation: texture_2d<f32>;

${compute ? '' : fullscreenVsWGSL}
${depthHelpersWGSL}
${makeAtmosphereTransportWGSL({ sampleShare: steps >= 96 ? null : airSampleShare(steps).toFixed(2) })}
${ringShadowWGSL}
${makeThermalFieldWGSL(budget.forecast < 2048)}
${shadowLookupWGSL}
var<private> gOverhead: f32;

struct MarchOut {
  ${compute ? 'color: vec4f,\n  gAux: vec4f,\n  gShaft: vec4f,' : '@location(0) color: vec4f,\n  @location(1) gAux: vec4f,\n  @location(2) gShaft: vec4f,'}
}

fn hgPhase(mu: f32, g: f32) -> f32 {
  let g2 = g * g;
  let r = inverseSqrt(1.0 + g2 - 2.0 * g * mu);
  return ((1.0 - g2) / (4.0 * PI)) * r * r * r;
}

${!trace ? solarLookupWGSL(budget.solar) : 'fn solarTail(q: vec3f, t: f32, cached: f32) -> f32 { return cached; }'}
${shade ? hillSunWGSL(31) : 'fn hillSun(p: vec3f) -> vec2f { return vec2f(1.0); }'}
${shade ? cloudAirFrustumLookupWGSL(32) : ''}
${thermalTraceWGSL(budget)}

fn sunAt(p: vec3f, sunDirection: vec3f) -> vec3f {
  let r = length(p);
  let altitude = clamp(r - U.uGroundR, 0.0, U.uTopAltitude);
  let depth = sunlightOpticalDepth(altitude, dot(p / r, sunDirection));
  let tau = (U.uBetaRayleigh * depth.r * U.uRayleighScaleHeight
    + U.uBetaMieExtinction * depth.g * U.uMieScaleHeight
    + U.uBetaOzone * depth.b * U.uOzoneHalfWidth) * U.uDensityScale;
  return exp(-min(tau, vec3f(50.0))) * depth.a * ringShadowTransmission(p, sunDirection);
}

fn behindSurface(uv: vec2f, rd: vec3f, forward: f32, r0: f32) -> bool {
  // Include the resolve's 3x3 neighbourhood, reconstruction, subpixel
  // sequence and the grazing filter. A single uncovered texel keeps the ray.
  let dims = vec2f(textureDimensions(tSceneDepth));
  let radius = 5.0 * U.uMarchTexel * dims + 2.0;
  let p = (uv + U.uSceneJitterUv) * dims;
  let lo = max(vec2i(0), vec2i(floor((p - radius) / 8.0)));
  let hi = min(vec2i(textureDimensions(tOcclusionDepth)) - 1, vec2i(floor((p + radius) / 8.0)));
  var minDepth = 1.0;
  for (var y = lo.y; y <= hi.y; y++) {
    for (var x = lo.x; x <= hi.x; x++) {
      let z = textureLoad(tOcclusionDepth, vec2i(x, y), 0).x;
      if (z <= 0.0) { return false; }
      minDepth = min(minDepth, z);
    }
  }
  if (minDepth > U.uOcclusionDepth) { return true; }
  // A low hill may be farther away than the vertical gap and still
  // completely hide the deck. Bound the entire filter cone, including
  // jitter. Normalising a perspective ray (z = -1) cannot increase its
  // differential. Each world/local rotation preserves that bound.
  let slope = vec2f(U.uInvProjection[0][0], U.uInvProjection[1][1]);
  let spread = 2.0 * length((radius + 2.0) / dims * slope) + 0.0001;
  if (forward <= spread) { return false; }
  let zFar = decodeLinearDepth(minDepth, U.uInvProjection, U.uCameraFar);
  let t = zFar / (forward - spread);
  let radial = dot(U.uCameraLocal / r0, rd) + spread;
  // sqrt(R^2 + 2Rt*radial + t^2) <= R + t*radial + t^2/(2R).
  // The starting point is inside the base sphere, so convexity covers
  // all shorter rays. Retain a margin for float32 and grazing surfaces.
  let gap = U.uShellBase - r0;
  return t * (radial + 0.5 * t / r0) < gap - max(4.0, 0.02 * gap);
}

// Where a ray ends for the clouds: at a mountainside that goes on all round the cell.
// Followed on behind it the ray met clouds that are not to be seen, and as nobody can
// tell afterwards how much of its light came from in front, their outlines showed on
// the slope. A cell with anything nearer, farther or the sky beside it is asked for all
// of its ray by the pixels there, and has to go on (frontCoverage).
fn cloudCut(uv: vec2f, rd: vec3f, forward: f32) -> f32 {
  let own = sampleDepthNearest(tSceneDepth, uv + U.uSceneJitterUv);
  if (isSkyDepth(own)) { return 1.0e12; }
  let reach = decodeLinearDepth(own, U.uInvProjection, U.uCameraFar);
  for (var i = 0; i < 9; i++) {
    if (i == 4) { continue; }
    let o = vec2f(f32(i % 3 - 1), f32(i / 3 - 1)) * 1.75 * U.uMarchTexel;
    let there = sampleDepthNearest(tSceneDepth, uv + o + U.uSceneJitterUv);
    if (isSkyDepth(there) || abs(decodeLinearDepth(there, U.uInvProjection, U.uCameraFar) - reach) > 0.3 * reach) { return 1.0e12; }
  }
  return unliftedDistance(U.uCameraLocal, rd, reach / max(forward, 0.0005), U.uGroundR);
}

// Elevation of the star relative to the depressed horizon of the
// sample. As the planet turns, high ice and turrets keep catching light
// after the lower deck has entered shadow.
fn grazingLight(radius: f32, solarCosine: f32) -> f32 {
  let horizonDip = sqrt(max(0.0, (radius - U.uGroundR) * (radius + U.uGroundR))) / radius;
  return smoothstep(0.0, 0.075, solarCosine + horizonDip)
    * (1.0 - smoothstep(0.06, 0.39, solarCosine));
}

// Light from all of the sky and the ground round a droplet, off the tables the
// sky itself is drawn with: a cloud in shade has the colour of the air it hangs
// in, at noon and at dusk. Droplets pass it on many times over, hence the gain.
fn skyLight(altitude: f32, up: vec3f) -> vec3f {
  var light = U.uSunColor0 * U.uSunEnergy0 * multipleRadiance(altitude, dot(up, normalize(U.uSunDirection0)));
  if (U.uSunEnergy1 > 0.001) {
    light += U.uSunColor1 * U.uSunEnergy1 * multipleRadiance(altitude, dot(up, normalize(U.uSunDirection1)));
  }
  return light * (2.4 * U.uRadianceScale);
}

// The same under a deck that rains. What comes down through a cloud has lost
// its colour on the way: drops send back every kind of light alike, so the air
// between them is the grey of the deck and not the blue of the open sky.
fn rainSkyLight(altitude: f32, up: vec3f) -> vec3f {
  let luma = vec3f(0.2126, 0.7152, 0.0722);
  let open = skyLight(altitude, up);
  let star = U.uSunColor0 / max(dot(U.uSunColor0, luma), 1e-4);
  return mix(dot(open, luma) * star, open, 0.14);
}

fn rayPhaseHash(pixel: vec2u) -> f32 {
  let h = (pixel.x + pixel.y * 65536u) * 747796405u + 2891336453u;
  let seed = ((h >> ((h >> 28u) + 4u)) ^ h) * 277803737u;
  return f32((seed >> 22u) ^ seed) * (1.0 / 4294967296.0);
}

// Trace the space *below* the cloud march. Sample the published wind
// and precipitation without the cloud-shape warp, as on the ground.
// Rain shares the shaft attachment so it can also veil distant terrain.
fn rainCurtain(rd: vec3f, limit: f32, cloudDepth: f32, opacity: f32) -> vec4f {
  let ro = U.uCameraLocal;
  let dt = limit / 22.0;
  let spread = clamp(0.24 * cloudDepth, 180.0, 1700.0);
  var mass = 0.0;
  var height = 0.0;
  for (var i = 0; i < 22; i++) {
    let t = (f32(i) + 0.5) * dt;
    let visible = 1.0 - opacity * smoothstep(cloudDepth - spread, cloudDepth + spread, t);
    if (visible < 0.01) { break; }
    let p = ro + rd * t;
    let r = length(p);
    let up = p / r;
    let q = U.uCloudMat * up;
    let uv = weatherAtlasUV(q);
    let wind = weatherAtlasSampleUV(uPrecipitation, vec2f(uv.x, 1.0 - uv.y));
    if (wind.a < 0.018) { continue; }
    let cover = smoothstep(0.55, 0.80, thermalWeather(q).bounds.w);
    let surface = (weatherAtlasSample(uSurfaceTex, up).g * 2.0 - 1.0) * U.uSurfaceRange;
    let kelvin = U.uRainClimate.x - up.y * up.y * U.uRainClimate.y - 0.0065 * surface;
    let rain = cover * smoothstep(271.0, 275.0, kelvin) * smoothstep(0.018, 0.42, wind.a);
    if (rain < 0.001) { continue; }
    let lift = min(max(surface + 500.0 - U.uLiftBase, 0.0) * 0.85, U.uLiftMax);
    let high = weatherAtlasSampleUV(uSurfaceTex, uv);
    let base = U.uShellBase + lift + high.a * (1600.0 / 11000.0) * U.uShellDepth;
    let fall = (base - r) / max(500.0, base - U.uGroundR - surface);
    if (fall < -0.22) { continue; }
    // Integrate the smooth vertical wind profile over the drop's flight.
    // At this scale use the organised rain band as a proxy for gusts. A
    // curtain curves towards vertical in the sheltered layer below it.
    let flow = wind.xyz - up * dot(wind.xyz, up);
    let speed = length(flow);
    let front = smoothstep(0.5, 0.82, high.b) * smoothstep(28.0, 38.0, speed)
      * smoothstep(0.16, 0.37, wind.a);
    let storm = max(max(front, smoothstep(39.0, 55.0, speed)),
      smoothstep(0.24, 0.56, wind.a) * smoothstep(0.44, 0.84, high.b));
    let surfaceRatio = mix(0.05, min(0.82, 0.32 + 7.0 / max(speed, 12.0)), storm);
    let f = sat(fall);
    let ratio = mix(1.0, surfaceRatio, f * f * (1.0 - 0.5 * f));
    let drag = 0.8 * inverseSqrt(1.0 + dot(flow, flow) / 324.0);
    let drift = flow * (max(base - r, 0.0) * ratio * drag / ${DROP_FALL_SPEED});
    let root = U.uCloudMat * (up * U.uShellBase - drift);
    let broad = textureSampleLevel(uNoise, sNoise, root / 54500.0, 0.0).rg;
    let streak = textureSampleLevel(uNoise, sNoise, cloudRotate1(root / 13400.0), 0.35).ba;
    let sheet = smoothstep(0.39, 0.69, dot(broad, vec2f(0.39, 0.24)) + dot(streak, vec2f(0.25, 0.12)));
    let threads = textureSampleLevel(uDetailNoise, sDetailNoise,
      cloudRotate2(root / 4100.0), 0.6 + 0.55 * t / 34000.0).rg;
    let filament = smoothstep(0.28, 0.72, dot(threads, vec2f(0.45, 0.55)));
    let reach = 0.21 + 1.06 * smoothstep(0.035, 0.39, wind.a) + 0.49 * (sheet - 0.5);
    let evaporate = 1.0 - smoothstep(reach - 0.32, reach + 0.24, fall);
    let drop = rain * (0.032 + (0.38 + 1.92 * filament) * sheet * sheet) * smoothstep(-0.22, 0.06, fall) * evaporate
      * smoothstep(60.0, 890.0, t) * (1.0 - smoothstep(19500.0, 34000.0, t)) * visible;
    mass += drop;
    height += drop * sat(1.0 - fall);
  }
  if (mass <= 0.0) { return vec4f(0.0); }
  let sun = normalize(U.uSunDirection0);
  let sun1 = normalize(U.uSunDirection1);
  let mid = ro + rd * (0.38 * limit);
  let up = normalize(mid);
  let warm = 0.036 + 0.096 * smoothstep(0.55, 0.98, dot(rd, sun));
  let light = U.uSunColor0 * U.uSunEnergy0 * U.uRadianceScale;
  var tint = 0.4 * rainSkyLight(max(length(mid) - U.uGroundR, 0.0), up) + light * warm * sunAt(mid, sun);
  if (U.uSunEnergy1 > 0.001) {
    tint += U.uSunColor1 * U.uSunEnergy1 * U.uRadianceScale * 0.12 * sunAt(mid, sun1);
  }
  let alpha = 1.0 - exp(-dt * (mass + 0.88 * height) * 0.00031);
  let lit = tint * (0.70 - 0.48 * height / mass) + vec3f(0.004, 0.008, 0.016) * nightShare(dot(up, sun));
  return vec4f(lit * alpha, alpha);
}

// Project a broken leader onto the view ray. All forks start exactly
// on the parent. Anchor the whole discharge to this storm, outside history.
fn leaderNoise(x: f32, seed: f32) -> vec2f {
  let a = sin(vec2f(37.19,91.51) * floor(x) + seed) * 753.83;
  let b = sin(vec2f(37.19,91.51) * (floor(x) + 1.0) + seed) * 753.83;
  return mix(fract(a),fract(b),fract(x)) - 0.5;
}
fn leaderPoint(s: f32, seed: f32) -> vec2f {
  return sin(s * 3.14159) * (leaderNoise(s * 5.0,seed) * 0.23
    + leaderNoise(s * 19.0,seed) * 0.072 + leaderNoise(s * 69.0,seed) * 0.03);
}
fn strikeLight(ro: vec3f, rd: vec3f, limit: f32) -> f32 {
  let point = U.uFlash.xyz - ro;
  let up = normalize(U.uFlash.xyz);
  let lengthM = max(50.0,length(U.uFlash.xyz) - U.uStrikeR);
  let t = dot(point,rd);
  if (t < -lengthM || t > limit + lengthM || length(point - rd * t) > 1.3 * lengthM) { return 0.0; }
  let x = normalize(cross(up,select(vec3f(0,1,0),vec3f(1,0,0),abs(up.y) > 0.9)));
  let y = cross(up,x);
  let seed = dot(round(up * 1600.0),vec3f(0.33,1.71,0.82));
  let plane = up - rd * dot(up,rd);
  let s = dot(point,plane) / max(0.01,dot(plane,plane)) / lengthM;
  if (s < -0.02 || s > 1.02) { return 0.0; }
  let across = normalize(cross(up,rd) + vec3f(1e-7));
  var energy = 0.0;
  let size = max(1.7,t * 0.00125);
  for (var k = 0; k < 4; k++) {
    let root = 0.16 * f32(k);
    let v = clamp((s - root) / 0.41,0.0,1.0);
    var bend = leaderPoint(s,seed);
    if (k > 0) {
      if (s <= root || s >= root + 0.41) { continue; }
      let spread = f32(k) * 2.0944 + seed;
      bend = leaderPoint(root,seed) + 0.66 * leaderPoint(v,seed + f32(k))
        + vec2f(cos(spread),sin(spread)) * 0.32 * v;
    }
    let tip = point + (x * bend.x + y * bend.y - up * s) * lengthM;
    let dist = dot(rd,tip);
    if (dist <= 0.0 || dist > limit) { continue; }
    // At a given projected height, only the transverse miss distance
    // controls brightness. Counting depth changes as misses dotted the arc.
    let vertical = max(-s,s-1.0) * lengthM;
    let projected = length(vec2f(dot(tip,across),max(vertical,0.0)));
    let delta = mix(length(tip-rd*dist),projected,smoothstep(0.01,0.12,dot(plane,plane))) / size;
    let glow = 3.4 * exp(-0.76 * delta * delta) + 0.27 * exp(-0.2 * delta);
    energy += glow * select(0.68 * (1.0 - v*v),1.0,k == 0);
  }
  return energy * exp(-max(0.0,t) / 28500.0) * U.uFlash.w;
}

// What the shadow of the clouds takes from the clear-air integration, which has
// all of the air in the sun. A beam between two clouds is as bright as open sky
// and shows only by the shaded air beside it. Trace along the view ray in the sun's shadow volume, including light
// sources outside the camera frustum. The shadow map stores full-column
// transmission, front/back depth and the first unit of optical depth.
fn shaftLight(rd: vec3f, sun: vec3f, limit: f32, cloudDepth: f32, opacity: f32) -> vec3f {
  let ro = U.uCameraLocal;
  let mu = dot(rd, sun);
  let phaseR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  let phaseM = hgPhase(mu, clamp(U.uMieAsymmetry, -0.95, 0.95));
  // Solar colour changes slowly across this short path. Keep a middle
  // sample for rays that enter or leave the planet's twilight shadow.
  let sun0 = sunAt(ro, sun);
  let sun1 = sunAt(ro + rd * (0.5 * limit), sun);
  let sun2 = sunAt(ro + rd * limit, sun);
  let texel = U.uShadowExtent / 512.0;
  let lateral = sqrt(max(0.0, 1.0 - mu * mu));
  let dt = limit / 28.0;
  // Filter to the projected interval instead of jittering a sparse
  // sequence in screen space. Keep the footprint inside the shadow wedge.
  let lod = clamp(log2(max(1.0, 0.66 * lateral * dt / texel)), 0.0, 2.8);
  let uv0 = (vec2f(dot(ro, U.uShadowX), dot(ro, U.uShadowY)) - U.uShadowCenter) / U.uShadowExtent * 0.5 + 0.5;
  let duv = vec2f(dot(rd, U.uShadowX), dot(rd, U.uShadowY)) * (0.5 / U.uShadowExtent);
  let width = max(120.0, min(0.32 * cloudDepth, 1800.0));
  var lost = vec3f(0.0);
  var through = vec3f(1.0);
  for (var i = 0; i < 28; i++) {
    let t = (f32(i) + 0.5) * dt;
    let visible = 1.0 - opacity * smoothstep(cloudDepth - width, cloudDepth + width, t);
    if (visible < 0.005) { break; }
    let p = ro + rd * t;
    let altitude = max(length(p) - U.uGroundR, 0.0);
    let uv = uv0 + duv * t;
    let map = textureSampleLevel(tShadow, sShadow, uv, lod);
    let edge = smoothstep(vec2f(0.0), vec2f(0.07), min(uv, 1.0 - uv));
    let tau = -log(max(map.r, 0.002));
    var shadow = 1.0 - map.r;
    if (length(p) > U.uShellBase && shadow > 0.001) {
      let along = dot(p, sun);
      let origin = p - sun * along;
      let top = shellHits(origin, sun, U.uShellTop);
      let base = shellHits(origin, sun, U.uShellBase);
      let span = max(1.0, top.y - select(top.x, base.y, base.y > base.x));
      let depth = (top.y - along) / span;
      let taken = sat((depth - map.g) / max(map.b - map.g, 0.025));
      let blocked = smoothstep(-180.0, 320.0, (depth - map.a) * span);
      shadow = 1.0 - exp(-tau * max(taken, 0.65 * blocked));
    }
    let density = U.uDensityScale * levelAir(dot(p, rd) / length(p));
    let rayleigh = exp(-altitude / U.uRayleighScaleHeight) * density;
    let mie = exp(-altitude / U.uMieScaleHeight) * density;
    let ext = U.uBetaRayleigh * rayleigh + U.uBetaMieExtinction * mie
      + U.uBetaOzone * ozoneDensity(altitude) * density;
    let transmission = exp(-ext * dt);
    let source = U.uBetaRayleigh * rayleigh * phaseR + U.uBetaMieScatter * mie * phaseM;
    let u = (2.0 * t) / limit;
    let solar = mix(mix(sun0, sun1, min(1.0, u)), sun2, max(0.0, u - 1.0));
    // (never quite all: some light always comes into the shade from round it)
    let shaded = 0.97 * shadow * edge.x * edge.y * visible;
    lost += through * solar * source * (shaded * integratedLength(ext, dt, transmission));
    through *= transmission;
  }
  // of the air as the picture shows it, thinned as the air pass thins it
  return lost * veilSeen(ro, through);
}

${!trace && !remote ? thermalIceWGSL : ''}
${remote ? reliefLookupWGSL(26) + farViewWGSL + iceLightWGSL + reliefViewWGSL : ''}
${entryHead}
  var out = MarchOut(
    vec4f(0.0, 0.0, 0.0, 1.0),
    vec4f(6e4, 6e4, 0.0, 1.0),
    vec4f(0.0)
  );
  ${compute ? '' : 'let vUv = in.vUv;'}
  let sub = vec2f(U.uSubpixel.x, -U.uSubpixel.y);
  let rayUv = vUv + sub * U.uMarchTexel;
  ${!trace && !remote && !compute ? /* wgsl */`
  if ((U.uInspect == 4 || U.uInspect == 5) && U.uIsolated > 0.0) {
    let up = U.uStudyAxis;
    let x = normalize(safeZonal(up));
    let y = cross(up, x);
    let uv = vec2f((rayUv.x - 0.5) * 11200.0, (0.5 - rayUv.y) * 6300.0);
    let q = up * (U.uShellBase + select(2600.0, 1640.0, U.uInspect == 5)) + x * uv.x
      + select(up, y, U.uInspect == 5) * uv.y;
    let field = thermalShape(q, thermalWeather(q), 2.0);
    let mass = vapourInColumn(q, encodeParcel(field), 2.0, thermalWeather(q));
    let gray = 0.001 + 1.1 * mass;
    out.color = vec4f(vec3f(gray), 0.0);
    out.gAux = vec4f(0.01, 0.1, 0.05, 0.05);
    return out;
  }` : ''}
  let view = U.uInvProjection * vec4f(uvToNdc(rayUv), 1.0, 1.0);
  let directionView = normalize(view.xyz / max(abs(view.w), 1e-6));
  let directionWorld = normalize((U.uCameraWorld * vec4f(directionView, 0.0)).xyz);
  let rd = normalize((U.uWorldToLocal * vec4f(directionWorld, 0.0)).xyz);
  let ro = U.uCameraLocal;
  let r0 = length(ro);
  let groundHit = shellHits(ro, rd, U.uGroundR - 3000.0);
  let ground = groundHit.x > 0.0;
  let sunDirection = normalize(U.uSunDirection0);
  let irradiance = U.uSunColor0 * U.uSunEnergy0 * U.uRadianceScale;
  let mu = dot(rd, sunDirection);
  let sunDirection1 = normalize(U.uSunDirection1);
  let irradiance1 = U.uSunColor1 * U.uSunEnergy1 * U.uRadianceScale;
  let mu1 = dot(rd, sunDirection1);

  let marchDims = vec2f(1.0) / U.uMarchTexel;
  let fragCoord = vec2f(${posExpr}.x, marchDims.y - ${posExpr}.y);
  let pixel = vec2u(fragCoord);
  let phase = rayPhaseHash(pixel);
  let rayPhase = fract(phase + U.uFrame * 0.40450850);
  // Stratify the four near-field rays in a 2x2 block. Rotate the
  // strata per block to keep narrow sunlit rims free of diagonal bands.
  let rotation = rayPhaseHash(pixel / 2u);
  let quadrant = (pixel.x & 1u) * 2u + ((pixel.x ^ pixel.y) & 1u);
  let stratified = (f32(quadrant) + phase) * 0.25 + rotation;
  let interleave = fract(stratified - phase + 0.5) - 0.5;
  let outer = shellHits(ro, rd, U.uShellTop);
  let inner = shellHits(ro, rd, U.uShellBase);
  let eclipsing = U.uLocalOccluderCount > 0 || U.uEclipseEnabled >= 0.5;

  // Preserve shafts in front of opaque surfaces even when the cloud
  // march behind them can be skipped.
  ${remote ? `let hidden = textureLoad(rayNodes, ${coordExpr}, 0, 0).w < 0.0;` : shade ? /* wgsl */`
  let ray = textureLoad(rayNodes, ${coordExpr}, 0, 0);
  let hidden = ray.w < 0.0;` : /* wgsl */`
  let hidden = U.uOcclusionDepth > 0.0 && behindSurface(rayUv, rd, -directionView.z, r0);`}
  if (hidden) { out.gAux.w = -1.0; }
  ${!remote ? 'let cut = cloudCut(rayUv, rd, -directionView.z);' : ''}

  gOverhead = smoothstep(20000.0, 110000.0, r0 - U.uShellTop);
  // Keep the transient radiance out of the cloud history. Integrate
  // it with the same weights and extinction, stopping at scene geometry.
  var flashLight = vec3f(0.0);
  var flashLimit = 0.0;
  if (U.uFlash.w > 0.0) {
    let scene = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv);
    flashLimit = select(decodeLinearDepth(scene, U.uInvProjection, U.uCameraFar)
      / max(-directionView.z, 0.0005), 110000.0, isSkyDepth(scene));
  }

  // ---- Cumulus shell
  var T: f32 = 1.0;
  var weight: f32 = 0.0;
  var weighted: f32 = 0.0;
  var parallax: f32 = 0.0;
  var tFront: f32 = -1.0;
  var tBack: f32 = 0.0;
  var L = vec3f(0.0);
  var far = 0.0;
  var t0: f32 = -1.0;
  var t1: f32 = -1.0;
  if (r0 > U.uShellTop) {
    if (outer.y > 0.0) { t0 = max(outer.x, 0.0); t1 = select(outer.y, inner.x, inner.x > 0.0); }
  } else if (r0 > U.uShellBase) {
    t0 = 0.0; t1 = select(outer.y, inner.x, inner.x > 0.0);
  } else if (!ground) {
    t0 = inner.y; t1 = outer.y;
  }
  var t0Shell: f32 = t0;
  var t1Shell: f32 = t1;
  if (!hidden && t1 > t0) {`;
  const integrate = /* wgsl */`
    t1 = min(t1, t0 + 900000.0);
    if (cut > t0) { t1 = min(t1, cut); }
    t0Shell = t0;
    t1Shell = t1;
    // A grazing ray can pass below the cloud base and re-enter the
    // deck beyond the horizon. Keep that second interval visible on
    // both sides of the crossing, without marching the empty gap.
    var farBank = false;
    if (inner.x > 0.0 && !ground && inner.y < t0 + 900000.0) {
      farBank = isSkyDepth(sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv));
    }
    let farEnd = min(outer.y, t0 + 900000.0);
    ${trace && compute ? /* wgsl */`let marchW = u32(round(1.0 / U.uMarchTexel.x));
    let tilesX = (marchW + 7u) / 8u;
    let tileCoord = vec2u(pix) / 8u;
    let tb = tTileBounds[tileCoord.y * tilesX + tileCoord.x];
    let clearSpanEnd = t1;
    if (tb.x >= tb.y) {
      t0 = clearSpanEnd;
      farBank = false;
    } else {
      t0 = max(t0, tb.x);
      if (t0 > t1 && farBank) {
        t0 = max(inner.y, tb.x);
        t1 = farEnd;
        farBank = false;
      } else if (!farBank) {
        t1 = min(t1, tb.y);
      }
    }` : ''}
    let span = max(0.0, t1 - t0) + select(0.0, farEnd - inner.y, farBank);

${thermalMarchWGSL(trace, budget.stride)}`;
  if (trace) return start + integrate + thermalStoreWGSL(packed, compute) + computeMain;
  // Only from outside the shell can the distant deck contribute. Store its
  // light in the unused last raster layer, its depth in the remote result
  // slot that this same pixel will replace in the following dispatch.
  if (deck) return start + /* wgsl */`
    if (farShare(t0, r0) > 0.0 && remoteDeck(rd, t0) > 0.0) {
      lookAloft(rd);
      let view = farView(rd, t0, t1);
      textureStore(deckLight, pix, vec4f(view.light, view.opacity));
      return vec4f(view.range, 0.0, 0.0, 0.0);
    }
  }
  return vec4f(0.0);
}
` + computeMain;
  if (remote) return start + thermalFarWGSL(packed, compute) + computeMain;
  return start + (shade ? thermalShadeWGSL(packed, compute) : integrate) + /* wgsl */`
  }
  // Use the actual contributing cloud depth so a beam ends at the
  // near wall and remains visible through translucent wisps.
  let shaftFade = 1.0 - smoothstep(0.32, 0.76, (r0 - U.uShellBase - U.uLiftMax) / U.uShellDepth);
  if (U.uShadowOn > 0.5 && shaftFade > 0.0 && dot(ro / r0, sunDirection) > -0.16) {
    let sceneDepth = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv);
    var limit = min(24000.0, U.uShadowExtent * 0.85);
    if (!isSkyDepth(sceneDepth)) {
      limit = min(limit, decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005));
    } else if (ground) { limit = min(limit, groundHit.x); }
    let cloudDepth = weighted / max(weight, 0.0001);
    limit = min(limit, mix(limit, 1.4 * cloudDepth, smoothstep(0.89, 1.0, weight)));
    if (limit > 50.0) {
      let ecl = select(1.0, eclipseVisibility(ro, sunDirection), eclipsing);
      out.gShaft = vec4f(shaftLight(rd, sunDirection, limit, cloudDepth, weight)
        * irradiance * (ecl * U.uShaftStrength * shaftFade), 0.0);
    }
  }
  if ((U.uRainClimate.z > 0.5 || U.uFilm.y > 0.01) && shaftFade > 0.0) {
    let surface = sampleDepthNearest(tSceneDepth, rayUv + U.uSceneJitterUv);
    var limit = 34000.0;
    if (!isSkyDepth(surface)) {
      limit = min(limit, decodeLinearDepth(surface, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005));
    } else if (ground) { limit = min(limit, groundHit.x); }
    let depth = weighted / max(weight, 0.0001);
    limit = min(limit, mix(limit, 1.4 * depth, smoothstep(0.89, 1.0, weight)));
    if (limit > 150.0 && U.uRainClimate.z > 0.5) {
      let rain = rainCurtain(rd, limit, depth, weight) * shaftFade;
      out.gShaft = vec4f(out.gShaft.rgb * (1.0 - rain.a) - rain.rgb, rain.a);
    }
    if (U.uFilm.y > 0.01) {
      // Short range spray, including rays too short for the atlas integral.
      let mass = U.uFilm.y * U.uFilm.y * min(limit, 1650.0) * mix(0.00115, 0.0048, U.uSquall);
      let fog = 1.0 - exp(-mass);
      let tint = vec3f(0.003,0.005,0.008) * nightShare(dot(ro / r0, sunDirection))
        + rainSkyLight(max(r0 - U.uGroundR, 0.0), ro / r0) * mix(0.7, 0.22, U.uSquall);
      out.gShaft = mix(out.gShaft, vec4f(-tint,1.0),fog);
    }
  }
  if (U.uInspect > 0) { out.gShaft = vec4f(0.0); }
  if (U.uInspect == 8) {
    // False colour distance bands in the local volume, surrounding
    // towers and the weather beyond. Uncovered sky remains black.
    let metres = weighted / max(weight, 0.00001);
    let transitions = smoothstep(vec3f(1200.0, 4200.0, 15000.0), vec3f(4200.0, 15000.0, 68000.0), vec3f(metres));
    let bands = vec3f(1.0 - transitions.x, transitions.x - transitions.z, transitions.y);
    out.color = vec4f(bands * weight, 0.0);
    out.gAux = vec4f(0.01, 0.1, 0.05, 0.05);
    return out;
  }
  if (U.uInspect == 1 || U.uInspect == 6) {
    // Normalize optical depth to the integration cutoff for inspection.
    let opacity = select(1.0 - T, log(max(0.004, T)) / log(0.004), U.uInspect == 6);
    out.color = vec4f(vec3f(opacity), 0.0);
    out.gAux = vec4f(0.01, 0.1, 0.05, 0.05);
    return out;
  }
  ${thermalIceMarchWGSL + thermalIceBackWGSL}
  if (flashLimit > 0.0 && U.uStrikeR > 0.0) {
    let strike = strikeLight(ro,rd,flashLimit);
    let visibility = 1.0 - weight * smoothstep(tFront,tFront + 850.0,length(U.uFlash.xyz - ro));
    out.gShaft = vec4f(out.gShaft.rgb - vec3f(0.79,0.87,1.0) * strike
      * visibility * (1.0 - 0.72 * out.gShaft.a),out.gShaft.a);
  }
  if (weight < 1e-4 && cirrusA < 0.0001) {
    ${shade && compute ? 'if (!hidden && ray.x < 0.0) { out.gAux.x = max(1.0, -ray.x) * 0.001; }' : ''}
    return out;
  }

  // Merge the cirrus sheet in ray order.
  var cirrusWeight: f32 = 0.0;
  if (cirrusA >= 0.0001) {
    cirrusWeight = cirrusA * select(T, 1.0, cirrusFront);
    if (cirrusFront) {
      // The ice occludes both the radiance and the depth contribution
      // of the deck behind it. Reproject with the same visible weights.
      L = cirrusL * cirrusA + L * (1.0 - cirrusA);
      weight *= 1.0 - cirrusA;
      weighted *= 1.0 - cirrusA;
      parallax *= 1.0 - cirrusA;
    } else { L += T * cirrusL * cirrusA; }
    T *= 1.0 - cirrusA;
    tFront = select(min(tFront, cirrusT), cirrusT, tFront < 0.0);
    tBack = max(tBack, cirrusT);
  }

  var airRadiance: vec3f;
  var airTransmittance: vec3f;
  let representative = (weighted + cirrusWeight * cirrusT) / max(weight + cirrusWeight, 1e-5);
  // From where the ray enters the air: a camera in space would spend the cells
  // on vacuum.
  let entry = max(sphereHits(ro, U.uTopR, rd).x, 0.0);
  ${shade ? `if (U.uAirFrustumMax > 0.0 && entry <= 0.0 && representative <= U.uAirFrustumMax) {
    sampleCloudAirFrustum(rayUv + U.uSceneJitterUv, representative, rd, &airRadiance, &airTransmittance);
  } else {
    airIntegrateSteps(ro, rd, entry, representative, airPathCells(rd, entry, representative, false, U.uAirClearTo),
      &airRadiance, &airTransmittance);
  }` : `airIntegrateSteps(ro, rd, entry, representative, airPathCells(rd, entry, representative, false, U.uAirClearTo),
    &airRadiance, &airTransmittance);`}
  airRadiance *= veilSeen(ro, airTransmittance);
  out.color = vec4f(airRadiance * (1.0 - T) + airTransmittance * L, T);
  if (flashLimit > 0.0) {
    let clear = (1.0 - out.gShaft.a) * select(1.0, 1.0 - cirrusA, cirrusFront);
    out.gShaft = vec4f(out.gShaft.rgb - clear * airTransmittance * flashLight, out.gShaft.a);
  }
  // Air transport uses mean distance. Motion follows inverse distance:
  // a far cirrus layer must not pin a nearby wisp to the background.
  let motionDepth = (weight + cirrusWeight) / max(parallax + cirrusWeight / max(100.0, cirrusT), 1e-10);
  out.gAux = vec4f(tFront, max(tBack, tFront + 1.0), representative, motionDepth) * 0.001;
  if (cut > t0 && cut < 1.0e11) { out.gAux.y = -out.gAux.y; }
  return out;
}
${computeMain}
`;
}

// ---------------------------------------------------------------- 3. Temporal Resolve

export const cloudResolveUniformLayout = [
  ['uInvProjection', 'mat4x4f'],
  ['uCameraWorld', 'mat4x4f'],
  ['uWorldToLocal', 'mat4x4f'],
  ['uPrevProjection', 'mat4x4f'],
  ['uPrevLocalToView', 'mat3x3f'],
  ['uDeckDelta', 'mat3x3f'],
  ['uCameraDelta', 'vec3f'],
  ['uHistoryWeight', 'f32'],
  ['uFlightGrid', 'f32'],
  ['uDeckCameraDelta', 'vec3f'],
  ['uCurrentWeight', 'f32'],
  ['uCameraLocal', 'vec3f'],
  ['uSettling', 'f32'],
  ['uCloudTexel', 'vec2f'],
  ['uHistTexel', 'vec2f'],
  ['uHistSize', 'vec2f'],
  ['uSubpixel', 'vec2f'],
  ['uSceneJitterUv', 'vec2f'],
  ['uDeckMoving', 'f32'],
  ['uCameraFar', 'f32'],
  ['uShellTop', 'f32'],
  ['uShellBase', 'f32'],
  ['uGroundR', 'f32'],
];

export const cloudResolveTextures = {
  1: { uniform: 'tCurrent', kind: '2d' },
  2: { uniform: 'tCurrentAux', kind: '2d' },
  3: { uniform: 'tHistory', kind: '2d', sampler: true },
  5: { uniform: 'tSceneDepth', kind: 'depth' },
};

export const cloudResolveWGSL = /* wgsl */`
${wgslStructFromLayout('CloudResolveUniforms', cloudResolveUniformLayout)}

@group(0) @binding(0) var<uniform> U: CloudResolveUniforms;
@group(0) @binding(1) var tCurrent: texture_2d<f32>;
@group(0) @binding(2) var tCurrentAux: texture_2d<f32>;
@group(0) @binding(3) var tHistory: texture_2d<f32>;
@group(0) @binding(4) var sHistory: sampler;
@group(0) @binding(5) var tSceneDepth: texture_depth_2d;

struct ResolveVsOut {
  @builtin(position) pos: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vUvGl: vec2f,
}

@vertex fn vs(@builtin(vertex_index) i: u32) -> ResolveVsOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var out: ResolveVsOut;
  out.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  out.vUv = vec2f(p.x, 1.0 - p.y);
  out.vUvGl = p;
  return out;
}
${depthHelpersWGSL}
${frontCoverageWGSL}

var<private> surfaceDistance: f32 = -1.0;
var<private> cloudAbove: f32 = 0.0;
var<private> occluded: f32 = 0.0;
var<private> maxCell: vec2i = vec2i(0, 0);

fn sampleHistoryCatmullRom(uv: vec2f, deck: f32, distant: f32) -> vec4f {
  let pos = uv * U.uHistSize;
  let center = floor(pos - 0.5) + 0.5;
  let f = pos - center;
  let f2 = f * f;
  let f3 = f2 * f;
  let w0 = f2 - 0.5 * (f3 + f);
  let w1 = 1.5 * f3 - 2.5 * f2 + 1.0;
  let w3 = 0.5 * (f3 - f2);
  let w2 = 1.0 - w0 - w1 - w3;
  let w12 = w1 + w2;
  let tc0 = (center - 1.0) * U.uHistTexel;
  let tc3 = (center + 2.0) * U.uHistTexel;
  let tc12 = (center + w2 / max(w12, vec2f(1e-5))) * U.uHistTexel;
  let s0 = w12.x * w0.y;
  let s1 = w0.x * w12.y;
  let s2 = w12.x * w12.y;
  let s3 = w3.x * w12.y;
  let s4 = w12.x * w3.y;
  let t0 = textureSampleLevel(tHistory, sHistory, clamp(vec2f(tc12.x, tc0.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t1 = textureSampleLevel(tHistory, sHistory, clamp(vec2f(tc0.x, tc12.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t2 = textureSampleLevel(tHistory, sHistory, clamp(vec2f(tc12.x, tc12.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t3 = textureSampleLevel(tHistory, sHistory, clamp(vec2f(tc3.x, tc12.y), vec2f(0.0), vec2f(1.0)), 0.0);
  let t4 = textureSampleLevel(tHistory, sHistory, clamp(vec2f(tc12.x, tc3.y), vec2f(0.0), vec2f(1.0)), 0.0);
  var result = (t0 * s0 + t1 * s1 + t2 * s2 + t3 * s3 + t4 * s4) / max(s0 + s1 + s2 + s3 + s4, 1e-5);
  let tapMin = min(min(min(t0, t1), min(t2, t3)), t4);
  if (tapMin.a < 0.0) { return vec4f(-1.0); }
  let tapMax = max(max(max(t0, t1), max(t2, t3)), t4);
  result = clamp(result, tapMin, tapMax);
  // A stationary reprojection otherwise accumulates the same narrow
  // steps for many frames. Reuse the four bracketing taps, weighting by
  // distance to keep the centroid on the projected UV. Keep transmission
  // paired with premultiplied light across a distant, translucent edge.
  let across = mix(t1, t3, (f.x + 1.0) / 3.0);
  let along = mix(t0, t4, (f.y + 1.0) / 3.0);
  let opaque = 1.0 - smoothstep(0.0, 0.04, tapMax.a);
  result = mix(result, (across + along) * 0.5, max(0.055 * deck * opaque, 0.30 * distant));
  return vec4f(max(result.rgb, vec3f(0.0)), clamp(result.a, 0.0, 1.0));
}

fn texelCoord(cellIn: vec2i) -> vec2i {
  let cell = clamp(cellIn, vec2i(0), maxCell);
  return vec2i(cell.x, maxCell.y - cell.y);
}

// Nine bilinear taps centred on the ray. Reconstruct the full footprint
// while in motion, when a single jittered ray cannot describe a thin rim.
struct MovingCloud {
  color: vec4f,
  deviation: vec4f,
}

fn movingFootprint(uv: vec2f, detail: f32) -> MovingCloud {
  let o = U.uCloudTexel * 1.06;
  let x = vec2f(o.x, 0.0);
  let y = vec2f(0.0, o.y);
  let centre = textureSampleLevel(tCurrent, sHistory, uv, 0.0);
  let left = textureSampleLevel(tCurrent, sHistory, uv - x, 0.0);
  let right = textureSampleLevel(tCurrent, sHistory, uv + x, 0.0);
  let up = textureSampleLevel(tCurrent, sHistory, uv - y, 0.0);
  let down = textureSampleLevel(tCurrent, sHistory, uv + y, 0.0);
  let axes = left + right + up + down;
  let nw = textureSampleLevel(tCurrent, sHistory, uv - x - y, 0.0);
  let ne = textureSampleLevel(tCurrent, sHistory, uv + x - y, 0.0);
  let sw = textureSampleLevel(tCurrent, sHistory, uv - x + y, 0.0);
  let se = textureSampleLevel(tCurrent, sHistory, uv + x + y, 0.0);
  let corners = nw + ne + sw + se;
  // A compact reconstruction kernel keeps the centre of a moving
  // silhouette sharp without sampling the corners at full strength.
  let weight = 5.0 + 10.0 * detail;
  let filtered = (weight * centre + 2.0 * axes + corners) / (weight + 12.0);
  // Restore contrast at billow scale only. Leave single-ray grain out
  // of the detail band and keep premultiplied light and opacity paired.
  let d = 3.2 * U.uCloudTexel;
  let e = vec2f(d.x, -d.y);
  let surround = (textureSampleLevel(tCurrent, sHistory, uv + d, 0.0)
    + textureSampleLevel(tCurrent, sHistory, uv - d, 0.0)
    + textureSampleLevel(tCurrent, sHistory, uv + e, 0.0)
    + textureSampleLevel(tCurrent, sHistory, uv - e, 0.0)) * 0.25;
  let boost = clamp((filtered - surround) * 0.18, vec4f(-0.045), vec4f(0.045));
  let enhanced = filtered + boost;
  // Sample the bounds on the same continuous grid as the colour.
  // An isolated bright tap has little influence on the mean deviation.
  let dev = (abs(centre - filtered)
    + abs(left - filtered) + abs(right - filtered) + abs(up - filtered) + abs(down - filtered)
    + abs(nw - filtered) + abs(ne - filtered) + abs(sw - filtered) + abs(se - filtered)) / 9.0;
  // Bound an isolated ray by the four immediate neighbours. A genuine
  // edge has support along at least one axis, even at a narrow crest.
  let low = min(min(left, right), min(up, down));
  let high = max(max(left, right), max(up, down));
  let limited = clamp(enhanced, min(centre, filtered), max(centre, filtered));
  let color = clamp(limited, low - dev * 0.32, high + dev * 0.32);
  return MovingCloud(color, dev);
}

fn maskedTexel(cellIn: vec2i) -> vec4f {
  let tc = texelCoord(cellIn);
  let cloud = textureLoad(tCurrent, tc, 0);
  if (surfaceDistance < 0.0) { return cloud; }
  let aux = textureLoad(tCurrentAux, tc, 0).xyz;
  let inFront = select(cloudAbove, frontCoverage(aux * 1000.0, surfaceDistance, cloud.a), aux.z > 0.0);
  if (aux.z > 0.0 && inFront < 0.98) { occluded = 1.0; }
  return vec4f(cloud.rgb * inFront, 1.0 - (1.0 - cloud.a) * inFront);
}

// How far off the surface is that a cell's cloud ends at; below zero, the cell
// holds all of the cloud along its ray (as it does behind what stands under the base).
fn cloudEnd(uv: vec2f) -> f32 {
  let depth = sampleDepthNearest(tSceneDepth, uv + U.uSceneJitterUv);
  if (isSkyDepth(depth)) { return -1.0; }
  let view = U.uInvProjection * vec4f(uvToNdc(uv), 1.0, 1.0);
  let ahead = normalize(view.xyz / max(abs(view.w), 1e-6));
  let reach = decodeLinearDepth(depth, U.uInvProjection, U.uCameraFar) / max(-ahead.z, 0.0005);
  if (length(U.uCameraLocal) < U.uShellBase) {
    let rd = normalize((U.uWorldToLocal * vec4f((U.uCameraWorld * vec4f(ahead, 0.0)).xyz, 0.0)).xyz);
    let there = unliftedDistance(U.uCameraLocal, rd, reach, U.uGroundR);
    let footprint = 2.0 * abs(U.uInvProjection[1][1]) * U.uHistTexel.y * there;
    if (U.uShellBase - length(U.uCameraLocal + rd * there) >= max(4.0, 8.0 * footprint)) { return -1.0; }
  }
  return reach;
}

// Is a cell next to one that holds another stretch of cloud? What was there a frame
// ago is read from both, and from grass that hid the clouds it brings clear sky.
fn besideAnother(uv: vec2f) -> f32 {
  let own = cloudEnd(uv);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) { continue; }
      let other = cloudEnd(uv + vec2f(f32(x), f32(y)) * U.uHistTexel);
      if ((own < 0.0) != (other < 0.0) || (own >= 0.0 && abs(other - own) > 0.4 * own)) { return 1.0; }
    }
  }
  return 0.0;
}

@fragment fn fs(in: ResolveVsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  occluded = 0.0;
  // The reciprocal of the rounded texel size can truncate the last row
  // or column, shifting both the coverage mask and the history lookup.
  let size = vec2f(textureDimensions(tCurrent));
  maxCell = vec2i(size) - vec2i(1);
  let st = in.vUvGl * size - 0.5 - U.uSubpixel;
  // At exactly half a cell the two rays are equidistant. Bias the
  // tie towards the cell containing this display pixel. Otherwise a
  // jitter phase can import a third-row foreground into newly clear sky.
  let bias = U.uSubpixel * 0.002;
  let cellF = clamp(floor(st + 0.5 + bias), vec2f(0.0), size - 1.0);
  let cell = vec2i(cellF);
  // Never reuse a hidden cloud as clear sky after disocclusion. Negative
  // transmission tags only fully covered cells outside all display taps.
  if (textureLoad(tCurrentAux, texelCoord(cell), 0).w < 0.0) {
    return vec4f(0.0, 0.0, 0.0, -256.0);
  }
  let off = st - cellF;
  let view = U.uInvProjection * vec4f(uvToNdc(vUv), 1.0, 1.0);
  let directionView = normalize(view.xyz / max(abs(view.w), 1e-6));
  let directionWorld = normalize((U.uCameraWorld * vec4f(directionView, 0.0)).xyz);
  let rd = normalize((U.uWorldToLocal * vec4f(directionWorld, 0.0)).xyz);
  let r0 = length(U.uCameraLocal);
  let sceneDepth = sampleDepthNearest(tSceneDepth, vUv + U.uSceneJitterUv);
  if (!isSkyDepth(sceneDepth)) {
    surfaceDistance = unliftedDistance(U.uCameraLocal, rd,
      decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005), U.uGroundR);
    // A cell of the march stands for the pixels next to it as well. From space
    // the round of the planet takes a pixel's neighbour kilometres nearer or
    // farther, more than cloud stands over the ground.
    surfaceDistance *= 1.0 + 0.005 * smoothstep(3e5, 1e6, surfaceDistance);
  } else {
    surfaceDistance = -1.0;
  }
  if (surfaceDistance >= 0.0 && r0 < U.uShellBase) {
    // Both endpoints inside the inner sphere imply an entirely clear ray.
    // Preserve sky history behind low foreground objects, but not where
    // a slope crosses the base. The jittered composite can otherwise
    // interpolate an unmasked cloud from just below the crossing.
    let below = U.uShellBase - length(U.uCameraLocal + rd * surfaceDistance);
    if (below >= 0.0) {
      let footprint = 2.0 * abs(U.uInvProjection[1][1]) * U.uHistTexel.y * surfaceDistance;
      if (below < max(4.0, 8.0 * footprint)) { return vec4f(0.0, 0.0, 0.0, 1.0); }
      surfaceDistance = -1.0;
    }
  }
  cloudAbove = select(0.0, 1.0, r0 > U.uShellTop);
  let nearest = maskedTexel(cell);
  let corner = floor(st);
  let f = st - corner;
  let c0 = vec2i(corner);
  let spatial = mix(
    mix(maskedTexel(c0), maskedTexel(c0 + vec2i(1, 0)), f.x),
    mix(maskedTexel(c0 + vec2i(0, 1)), maskedTexel(c0 + vec2i(1, 1)), f.x),
    f.y
  );
  if (U.uHistoryWeight <= 0.0) { return spatial; }

  var km = textureLoad(tCurrentAux, texelCoord(cell), 0).z;
  let altitude = r0 - U.uShellTop;
  let flying = smoothstep(0.1, 2.0, length(U.uDeckCameraDelta));
  if (flying > 0.0 && occluded == 0.0) {
    // Parallax scales with inverse depth. Give transparent holes no
    // vote when estimating the motion of the cloud covering a pixel.
    var coverage = 0.0;
    var parallax = 0.0;
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let tc = texelCoord(cell + vec2i(x, y));
        let z = textureLoad(tCurrentAux, tc, 0).w;
        // The tent weight vanishes at the boundary where a tap
        // leaves the 3x3 window, keeping the projected depth continuous.
        let delta = vec2f(f32(x), f32(y)) - off;
        let w = select(0.0, 1.0 - textureLoad(tCurrent, tc, 0).a, z > 0.0)
          * max(0.0, 1.0 - abs(delta.x) / 1.5) * max(0.0, 1.0 - abs(delta.y) / 1.5);
        coverage += w;
        parallax += w / max(z, 0.10);
      }
    }
    if (coverage > 0.001) { km = mix(km, coverage / parallax, select(flying, 1.0, km <= 0.0)); }
  }
  if (km <= 0.0) {
    var best: f32 = 1e9;
    let kL = textureLoad(tCurrentAux, texelCoord(cell + vec2i(-1, 0)), 0).z;
    let kR = textureLoad(tCurrentAux, texelCoord(cell + vec2i(1, 0)), 0).z;
    let kD = textureLoad(tCurrentAux, texelCoord(cell + vec2i(0, -1)), 0).z;
    let kU = textureLoad(tCurrentAux, texelCoord(cell + vec2i(0, 1)), 0).z;
    if (kL > 0.0) { best = min(best, kL); }
    if (kR > 0.0) { best = min(best, kR); }
    if (kD > 0.0) { best = min(best, kD); }
    if (kU > 0.0) { best = min(best, kU); }
    if (best < 1e8) { km = best; }
  }
  var distance = select(150000.0, km * 1000.0, km > 0.0);
  var onDeck = km > 0.0;
  if (!onDeck) {
    let mid = 0.5 * (U.uShellBase + U.uShellTop);
    let b = dot(U.uCameraLocal, rd);
    var h = b * b - (r0 - mid) * (r0 + mid);
    if (h > 0.0) {
      h = sqrt(h);
      let t = select(-b + h, -b - h, r0 > mid);
      if (t > 0.0) { distance = t; onDeck = true; }
    }
  }
  let previousView = select(
    U.uPrevLocalToView * (U.uCameraDelta + rd * distance),
    U.uPrevLocalToView * (U.uDeckCameraDelta + U.uDeckDelta * (rd * distance)),
    onDeck
  );
  let clip = U.uPrevProjection * vec4f(previousView, 1.0);
  let uv = ndcToUv(clip.xy / max(clip.w, 1e-6));
  if (!(clip.w > 0.0 && uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0)) { return spatial; }
  // At the focus of expansion, forward flight has no screen velocity.
  // Refresh nearby mist there as well, or a stale bright dot survives.
  let travel = length(U.uDeckCameraDelta) / max(distance, 100.0);
  let motion = max(length((uv - vUv) * size), 4.0 * smoothstep(0.008, 0.065, travel));
  var m1 = vec4f(0.0);
  var m2 = vec4f(0.0);
  // Track rotation as well as translation. A steady camera retains
  // the original subpixel accumulation and its sharper detail.
  let high = smoothstep(6000.0, 30000.0, altitude);
  let tracking = max(flying * (1.0 - high), smoothstep(0.06, 0.8, motion) * (1.0 - high));
  // During a fast descent the reprojection can remain just under one
  // texel per frame. Waiting for the next exact quadrant then trails
  // each isolated rim along the direction of travel.
  let sweep = high * smoothstep(0.04, 0.56, motion) * (1.0 - occluded);
  var lo = nearest;
  var hi = nearest;
  var bundle = vec4f(0.0);
  var bundleWeight = 0.0;
  for (var y: i32 = -1; y <= 1; y++) {
    for (var x: i32 = -1; x <= 1; x++) {
      let n = maskedTexel(cell + vec2i(x, y));
      lo = min(lo, n);
      hi = max(hi, n);
      m1 += n;
      m2 += n * n;
      let v = max(vec2f(0.0), 1.5 - abs(vec2f(f32(x), f32(y)) - off));
      let w = v.x * v.y * v.x * v.y;
      bundle += w * n;
      bundleWeight += w;
    }
  }
  m1 /= 9.0;
  let sigma = sqrt(max(m2 / 9.0 - m1 * m1, vec4f(0.0)));
  if (max(hi.r, max(hi.g, hi.b)) < 1e-4 && lo.a > 0.999) {
    return spatial;
  }
  let seam = besideAnother(vUv);
${thermalResolveWGSL}
}
`;

// ---------------------------------------------------------------- 4. Composite

export const cloudCompositeUniformLayout = [
  ['uInvProjection', 'mat4x4f'],
  ['uCameraWorld', 'mat4x4f'],
  ['uWorldToLocal', 'mat4x4f'],
  ['uCameraLocal', 'vec3f'],
  ['uCameraFar', 'f32'],
  ['uSunDirection0', 'vec3f'],
  ['uSunEnergy0', 'f32'],
  ['uSunDirection1', 'vec3f'],
  ['uSunEnergy1', 'f32'],
  ['uFlightGrid', 'f32'],
  ['uFullPixelAngle', 'f32'],
  ['uShellBase', 'f32'],
  ['uShellTop', 'f32'],
  ['uSurfaceRange', 'f32'],
  ['uLiftBase', 'f32'],
  ['uLiftOn', 'f32'],
  ['uLiftMax', 'f32'],
  ['uHistTexel', 'vec2f'],
  ['uSubpixel', 'vec2f'],
  ['uCloudTexel', 'vec2f'],
  ['uSceneJitterUv', 'vec2f'],
  ['uGroundR', 'f32'],
  ['uPlume', 'f32'],
  ...shadowLookupUniformLayout,
];

export const cloudCompositeTextures = {
  1: { uniform: 'tBase', kind: '2d', sampler: true },
  3: { uniform: 'tSceneDepth', kind: 'depth' },
  4: { uniform: 'tCloud', kind: '2d', sampler: true },
  6: { uniform: 'tShaft', kind: '2d' },
  8: { uniform: 'tShadow', kind: '2d', sampler: true },
  10: { uniform: 'uSurfaceTex', kind: '2d' },
  11: { uniform: 'tPlume', kind: '2d' },
  12: { kind: 'sampler', sampler: {} },
  13: { uniform: 'tPlumeDepth', kind: '2d' },
};

export const cloudCompositeWGSL = /* wgsl */`
${wgslStructFromLayout('CloudCompositeUniforms', cloudCompositeUniformLayout)}

@group(0) @binding(0) var<uniform> U: CloudCompositeUniforms;
@group(0) @binding(1) var tBase: texture_2d<f32>;
@group(0) @binding(2) var sBase: sampler;
@group(0) @binding(3) var tSceneDepth: texture_depth_2d;
@group(0) @binding(4) var tCloud: texture_2d<f32>;
@group(0) @binding(5) var sCloud: sampler;
@group(0) @binding(6) var tShaft: texture_2d<f32>;
@group(0) @binding(8) var tShadow: texture_2d<f32>;
@group(0) @binding(9) var sShadow: sampler;
@group(0) @binding(10) var uSurfaceTex: texture_2d<f32>;
@group(0) @binding(11) var tPlume: texture_2d<f32>;
@group(0) @binding(12) var sPlume: sampler;
@group(0) @binding(13) var tPlumeDepth: texture_2d<f32>;

${fullscreenVsWGSL}
${depthHelpersWGSL}
${HAZE_WGSL}
${weatherAtlasWGSL}
${cloudHelpersWGSL}
${surfaceShadow(false)}

// Clouds come on a coarser grid. A cell with a hill or a tree in it holds the
// cloud before that only, one over low ground the open sky behind. Mixed into a
// pixel that shows something else, either draws a bright edge along the ridge and
// fills the gaps between leaves with white: only cells of its own kind will do.
fn cellSuits(cell: vec2f, sky: bool, away: f32) -> f32 {
  let uv = cell * U.uHistTexel;
  let depth = sampleDepthNearest(tSceneDepth, uv + U.uSceneJitterUv);
  if (isSkyDepth(depth)) { return select(0.0, 1.0, sky); }
  let r0 = length(U.uCameraLocal);
  let view = U.uInvProjection * vec4f(uvToNdc(uv), 1.0, 1.0);
  let ahead = normalize(view.xyz / max(abs(view.w), 1e-6));
  let reach = decodeLinearDepth(depth, U.uInvProjection, U.uCameraFar) / max(-ahead.z, 0.0005);
  var open = false;
  if (r0 < U.uShellBase) {
    let rd = normalize((U.uWorldToLocal * vec4f((U.uCameraWorld * vec4f(ahead, 0.0)).xyz, 0.0)).xyz);
    let there = unliftedDistance(U.uCameraLocal, rd, reach, U.uGroundR);
    open = U.uShellBase - length(U.uCameraLocal + rd * there)
      >= max(4.0, 16.0 * abs(U.uInvProjection[1][1]) * U.uHistTexel.y * there);
  }
  if (sky) { return select(0.0, 1.0, open); }
  return select(0.0, 1.0, !open && abs(reach - away) < 0.4 * away);
}

// Cloud for a pixel, and whether all the cells round it were of the pixel's kind.
struct Kin { cloud: vec4f, whole: bool }
fn cloudOfKind(uv: vec2f, sky: bool, away: f32) -> Kin {
  let st = uv / U.uHistTexel - 0.5;
  let corner = floor(st);
  let f = st - corner;
  let last = vec2i(textureDimensions(tCloud)) - 1;
  var sum = vec4f(0.0);
  var total = 0.0;
  var fits = 0;
  for (var i = 0; i < 4; i++) {
    let o = vec2f(f32(i & 1), f32(i >> 1u));
    let cell = corner + o;
    if (cellSuits(cell + 0.5, sky, away) < 0.5) { continue; }
    let c = textureLoad(tCloud, clamp(vec2i(cell), vec2i(0), last), 0);
    if (c.a < 0.0) { continue; }
    fits++;
    let w = mix(1.0 - f.x, f.x, o.x) * mix(1.0 - f.y, f.y, o.y);
    sum += w * c;
    total += w;
  }
  if (fits == 4) { return Kin(sum, true); }
  if (total > 0.02) { return Kin(sum / total, false); }
  for (var y = -2; y <= 3; y++) {
    for (var x = -2; x <= 3; x++) {
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) { continue; }
      let cell = corner + vec2f(f32(x), f32(y));
      if (cellSuits(cell + 0.5, sky, away) < 0.5) { continue; }
      let c = textureLoad(tCloud, clamp(vec2i(cell), vec2i(0), last), 0);
      if (c.a < 0.0) { continue; }
      let d = cell - st;
      let w = exp(-0.8 * dot(d, d)) + 1e-4;
      sum += w * c;
      total += w;
    }
  }
  // (a gap in thick grass may have none so near: farther out, then, and fewer of them)
  if (total == 0.0) {
    for (var y = -3; y <= 3; y++) {
      for (var x = -3; x <= 3; x++) {
        if (max(abs(x), abs(y)) < 2) { continue; }
        let cell = corner + 3.0 * vec2f(f32(x), f32(y));
        if (cellSuits(cell + 0.5, sky, away) < 0.5) { continue; }
        let c = textureLoad(tCloud, clamp(vec2i(cell), vec2i(0), last), 0);
        if (c.a < 0.0) { continue; }
        let w = 1.0 / (1.0 + dot(cell - st, cell - st));
        sum += w * c;
        total += w;
      }
    }
  }
  if (total > 0.0) { return Kin(sum / total, false); }
  let near = textureSampleLevel(tCloud, sCloud, uv, 0.0);
  return Kin(vec4f(near.rgb, max(near.a, 0.0)), false);
}

// What the shade of the clouds takes out of the air ahead grows with the way through
// it: to the sky it is many times all the light of a tree that stands before it. Taken
// from the cells round about without a look at them, it left every crown and ridge a
// black rim, and the sky behind a pale one. A pixel goes by the cells that see about as
// far as it does, and takes of any other only its own part of the way.
const SHAFT_REACH: f32 = 24000.0;
fn shaftReach(uv: vec2f, slant: f32) -> f32 {
  let depth = sampleDepthNearest(tSceneDepth, uv);
  if (isSkyDepth(depth)) { return SHAFT_REACH; }
  return clamp(decodeLinearDepth(depth, U.uInvProjection, U.uCameraFar) * slant, 1.0, SHAFT_REACH);
}
fn shaftAhead(cloudUv: vec2f, reach: f32, slant: f32) -> vec4f {
  let turn = vec2f(U.uSubpixel.x, -U.uSubpixel.y);
  let st = cloudUv / U.uCloudTexel - turn - 0.5;
  let corner = floor(st);
  let last = vec2i(textureDimensions(tShaft)) - 1;
  var sum = vec4f(0.0);
  var total = 0.0;
  for (var i = 0; i < 16; i++) {
    let cell = corner + vec2f(f32(i & 3), f32(i >> 2u)) - 1.0;
    let there = shaftReach((cell + 0.5 + turn) * U.uCloudTexel + U.uSceneJitterUv, slant);
    let alike = min(reach, there) / max(reach, there);
    let d = cell - st;
    let w = exp(-0.6 * dot(d, d)) * (0.01 + smoothstep(0.45, 0.85, alike));
    sum += w * min(1.0, reach / there) * textureLoad(tShaft, clamp(vec2i(cell), vec2i(0), last), 0);
    total += w;
  }
  return sum / total;
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let cloudUv = vUv - U.uSceneJitterUv;
  let base = textureSampleLevel(tBase, sBase, vUv, 0.0);
  let view = U.uInvProjection * vec4f(uvToNdc(vUv), 1.0, 1.0);
  let directionView = normalize(view.xyz / max(abs(view.w), 1e-6));
  let directionWorld = normalize((U.uCameraWorld * vec4f(directionView, 0.0)).xyz);
  let rd = normalize((U.uWorldToLocal * vec4f(directionWorld, 0.0)).xyz);
  let r0 = length(U.uCameraLocal);
  var deck: f32 = 0.0;
  if (r0 > U.uShellTop) { deck = shellHits(U.uCameraLocal, rd, U.uShellTop).x; }
  else if (r0 < U.uShellBase) { deck = shellHits(U.uCameraLocal, rd, U.uShellBase).y; }
  var coverage: f32 = 1.0;
  var shade: f32 = 1.0;
  var shaftMask: f32 = 1.0;
  let sceneDepth = sampleDepthNearest(tSceneDepth, vUv);
  if (!isSkyDepth(sceneDepth)) {
    let distance = unliftedDistance(U.uCameraLocal, rd,
      decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005), U.uGroundR);
    if (r0 < U.uShellBase) {
      coverage = select(smoothstep(deck, deck + 50.0, distance), 0.0, distance <= deck);
    }
    shaftMask = smoothstep(50.0, 600.0, distance);
    if (U.uShadowOn > 0.5) {
      let p = U.uCameraLocal + rd * distance;
      shade = cloudSurfaceLight(p, rd, distance, 0.06);
    }
  }
  var cloud = vec4f(0.0, 0.0, 0.0, 1.0);
  var whole = true;
  if (coverage > 0.0) {
    let kin = cloudOfKind(cloudUv, isSkyDepth(sceneDepth),
      decodeLinearDepth(sceneDepth, U.uInvProjection, U.uCameraFar) / max(-directionView.z, 0.0005));
    cloud = kin.cloud;
    whole = kin.whole;
  }
  let far = smoothstep(25000.0, 90000.0, deck);
  if (far > 0.0 && whole && coverage > 0.0) {
    let entryP = U.uCameraLocal + rd * deck;
    let grazing = 1.0 - smoothstep(0.08, 0.28, abs(dot(rd, entryP / max(length(entryP), 1.0))));
    if (grazing > 0.0) {
      let o = U.uHistTexel * 1.5;
      let blurred = (cloud * 2.0
        + textureSampleLevel(tCloud, sCloud, cloudUv + o, 0.0)
        + textureSampleLevel(tCloud, sCloud, cloudUv - o, 0.0)
        + textureSampleLevel(tCloud, sCloud, cloudUv + vec2f(o.x, -o.y), 0.0)
        + textureSampleLevel(tCloud, sCloud, cloudUv + vec2f(-o.x, o.y), 0.0)) / 6.0;
      cloud = mix(cloud, blurred, far * grazing * 0.12);
    }
  }
  // (smoke and steam under the clouds are before them)
  if (r0 < U.uShellBase && coverage > 0.0) {
    let haze = hazeAt(in.pos.xy, sceneDepth); if (haze.light.a > 0.0 && haze.ahead < deck) { coverage *= 1.0 - haze.light.a; }
  }
  // A sun stands as a disc behind thin cloud alone: what comes through a thick one is spread over all of it.
  let clear = mix(1.0, smoothstep(0.25, 0.85, cloud.a), smoothstep(5.0, 16.0, max(base.r, max(base.g, base.b))));
  let color = base.rgb * shade * mix(1.0, cloud.a * clear, coverage) + cloud.rgb * coverage;
  if (shaftMask <= 0.0) { return vec4f(max(color, vec3f(0.0)), base.a); }
  // Shafts use the current march grid, not the reprojected cloud grid.
  let slant = 1.0 / max(-directionView.z, 0.0005);
  let shaftAvg = shaftAhead(cloudUv, shaftReach(vUv, slant), slant);
  // Alpha of the air pass: how much of the air ahead the sun reaches past the hills.
  // Taken from air that lies in a hill's shadow already, a beam's loss turns it violet.
  let taken = shaftAvg.rgb * shaftMask;
  // Under a deck nearly all of the air is in shade, and nearly all of its light has to go:
  // what a tighter limit left of it stood round a low sun as a ball of fog.
  let shaftLoss = min(select(taken, taken * base.a, taken > vec3f(0.0)), color * 0.94);
  let through = 1.0 - shaftAvg.a * shaftMask;
  return vec4f(max(color * through - shaftLoss, vec3f(0.0)), base.a);
}
`;

// ---------------------------------------------------------------- 5. Listener probe (1x1)

export const cloudListenerUniformLayout = [
  ...cloudFieldUniformLayout,
  ['uCameraLocal', 'vec3f'],
];
