// Unified planetary cloud field & shadow lookup WGSL module.
// Consumes all weather atlas channels (low: potential, convective, stratiform,
// humidity; high: highPotential, stationary terrain lift, rainband, LCL)
// and multi-scale 3D base + detail/wisp noise volumes.

import { COVERAGE_RAMP } from '../../../cloud/weather-atlas.js';
import { cloudShadeLayout, cloudShadeWGSL } from './cloud-shade-wgsl.js';

export const cloudFieldTextures = {
  1: { uniform: 'uNoise', kind: '3d', sampler: true },
  3: { uniform: 'uCloudTex', kind: '2d' },
  4: { uniform: 'uSurfaceTex', kind: '2d' },
  5: { uniform: 'uDetailNoise', kind: '3d', sampler: true },
  7: { uniform: 'uCells', kind: '3d' },
};

export const cloudFieldBindingsWGSL = /* wgsl */`
@group(0) @binding(1) var uNoise: texture_3d<f32>;
@group(0) @binding(2) var sNoise: sampler;
@group(0) @binding(3) var uCloudTex: texture_2d<f32>;
@group(0) @binding(4) var uSurfaceTex: texture_2d<f32>;
@group(0) @binding(5) var uDetailNoise: texture_3d<f32>;
@group(0) @binding(6) var sDetailNoise: sampler;
@group(0) @binding(7) var uCells: texture_3d<f32>;
`;

export const cloudFieldUniformLayout = [
  ['uCloudMat', 'mat3x3f'],
  ['uSynoptic', 'f32'],
  ['uClimate', 'vec3f'],
  ['uShellBase', 'f32'],
  ['uShellTop', 'f32'],
  ['uShellDepth', 'f32'],
  ['uSurfaceRange', 'f32'],
  ['uLiftBase', 'f32'],
  ['uLiftOn', 'f32'],
  ['uLiftMax', 'f32'],
  ['uLightLod', 'f32'],
  ['uEvolve', 'f32'],
  ['uWarp', 'f32'],
  ['uHasHiAtlas', 'f32'],
  ['uLowsA', 'mat4x4f'],
  ['uLowsB', 'mat4x4f'],
];

export const shadowLookupUniformLayout = [
  ['uShadowX', 'vec3f'],
  ['uShadowExtent', 'f32'],
  ['uShadowY', 'vec3f'],
  ['uShadowOn', 'f32'],
  ['uShadowCenter', 'vec2f'],
];

// Share of each noise channel in the mesoscale. The CPU copy of weatherSampleAt
// in lite-cloud-pass.js reads the same.
export const BREAKUP = { eddies: [0.95, 0.35], wide: [0.62, 0.12, 0.10], close: [0.30, 0.06, 0.06] };
// foldedAir() below: tiles of the two sets of eddies, metres, and how far they carry the air.
export const FOLDS = { stir: 2900000, eddies: 1870000, bend: 900000, carry: [700000, 260000], drawn: 60000 };

// packLows() for the uniforms uLowsA and uLowsB.
const calm = new Float32Array(32);
export function setLows(a, b, lows = calm) {
  a.fromArray(lows, 0);
  b.fromArray(lows, 16);
}

export const weatherAtlasWGSL = /* wgsl */`
const COVERAGE_RAMP: f32 = ${COVERAGE_RAMP};
fn synopticCoverage(encoded: f32, transitionWidth: f32) -> f32 {
  return smoothstep(-transitionWidth, transitionWidth, (encoded - 0.5) * 4.0);
}

fn weatherAtan2(y: f32, x: f32) -> f32 {
  let a = abs(vec2f(x, y));
  let ratio = min(a.x, a.y) / max(max(a.x, a.y), 1e-30);
  let reduce = ratio > 0.414213562373095;
  let t = select(ratio, (ratio - 1.0) / (ratio + 1.0), reduce);
  let z = t * t;
  var angle = t * (1.0 + z * (-1.0 / 3.0 + z * (1.0 / 5.0 + z * (-1.0 / 7.0 + z * (1.0 / 9.0
    + z * (-1.0 / 11.0 + z * (1.0 / 13.0 + z * (-1.0 / 15.0 + z * (1.0 / 17.0 + z * (-1.0 / 19.0))))))))));
  if (reduce) { angle += 0.7853981633974483; }
  if (a.y > a.x) { angle = 1.5707963267948966 - angle; }
  if (x < 0.0) { angle = 3.141592653589793 - angle; }
  return select(angle, -angle, y < 0.0);
}

fn weatherAtlasUV(direction: vec3f) -> vec2f {
  let d = normalize(direction);
  var u: f32 = 0.5;
  if (!(dot(d.xz, d.xz) < 1e-12)) { u = 0.5 + weatherAtan2(-d.z, -d.x) * 0.15915494309189535; }
  return vec2f(u, weatherAtan2(length(d.xz), d.y) * 0.3183098861837907);
}

fn weatherAtlasSampleUV(atlas: texture_2d<f32>, uv: vec2f) -> vec4f {
  let size = vec2i(textureDimensions(atlas, 0));
  let p = uv * vec2f(size) - 0.5;
  let cell = vec2i(floor(p));
  let f = fract(p);
  // Longitude is in [0,1]. After the half-texel shift only the
  // antimeridian footprint wraps, even for a one-texel fallback.
  let x0 = select(cell.x, size.x - 1, cell.x < 0);
  let x1 = select(x0 + 1, 0, x0 + 1 == size.x);
  let y0 = clamp(cell.y, 0, size.y - 1);
  let y1 = clamp(cell.y + 1, 0, size.y - 1);
  return mix(
    mix(textureLoad(atlas, vec2i(x0, y0), 0), textureLoad(atlas, vec2i(x1, y0), 0), f.x),
    mix(textureLoad(atlas, vec2i(x0, y1), 0), textureLoad(atlas, vec2i(x1, y1), 0), f.x),
    f.y
  );
}

fn weatherAtlasSample(atlas: texture_2d<f32>, direction: vec3f) -> vec4f {
  return weatherAtlasSampleUV(atlas, weatherAtlasUV(direction));
}
`;

export const cloudLiftWGSL = /* wgsl */`
// Stationary regional terrain elevation is stored in uSurfaceTex.g without spin.
fn liftAt(p: vec3f) -> f32 {
  if (U.uLiftOn <= 0.5) { return 0.0; }
  let surface = (weatherAtlasSample(uSurfaceTex, p).g * 2.0 - 1.0) * U.uSurfaceRange;
  return min(max(surface + 500.0 - U.uLiftBase, 0.0) * 0.85, U.uLiftMax);
}
`;

export const cloudHelpersWGSL = /* wgsl */`
fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }

fn glslSmoothstep(e0: f32, e1: f32, x: f32) -> f32 {
  let t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

// Cancellation-safe sphere intersection: h = (r-|d|)(r+|d|).
fn shellHits(origin: vec3f, direction: vec3f, radius: f32) -> vec2f {
  let b = dot(origin, direction);
  let ld = length(origin - b * direction);
  var h = (radius - ld) * (radius + ld);
  if (h < 0.0) { return vec2f(-1.0); }
  h = sqrt(h);
  return vec2f(-b - h, -b + h);
}

${cloudLiftWGSL}
`;

export const cloudWeatherWGSL = /* wgsl */`
${weatherAtlasWGSL}
${cloudHelpersWGSL}

struct Evolve { w: f32, offsetA: vec3f, offsetB: vec3f }

struct WeatherSample {
  cov: f32,
  lift: f32,
  strat: f32,
  conv: f32,
  lclShift: f32,
  highCov: f32,
  rainband: f32,
  humidity: f32,
  rich: f32, // how far past a closed sky the air is: the depth of the cloud
}

// Orthonormal non-axial rotations eliminate 3D cube-grid alignments across the globe.
fn cloudRotate1(v: vec3f) -> vec3f {
  return vec3f(
    0.80 * v.x - 0.48 * v.y + 0.36 * v.z,
    0.60 * v.x + 0.64 * v.y - 0.48 * v.z,
    0.60 * v.y + 0.80 * v.z
  );
}

fn cloudRotate2(v: vec3f) -> vec3f {
  return vec3f(
    0.60 * v.x + 0.48 * v.y - 0.64 * v.z,
    0.80 * v.y + 0.60 * v.z,
    0.80 * v.x - 0.36 * v.y + 0.48 * v.z
  );
}

fn evolvePhase(cycles: f32) -> Evolve {
  let offsetA = fract(vec3f(0.731, 0.317, 0.547) * floor(cycles));
  let offsetB = fract(vec3f(0.413, 0.871, 0.229) * floor(cycles + 0.5)) + 0.5;
  let w = 1.0 - abs(2.0 * fract(cycles) - 1.0);
  return Evolve(w * w * (3.0 - 2.0 * w), offsetA, offsetB);
}

fn evolveBlend(a: f32, b: f32, w: f32) -> f32 {
  return 0.5 + (a * w + b * (1.0 - w) - 0.5) / sqrt(w * w + (1.0 - w) * (1.0 - w));
}

// Smooth polar-safe zonal direction (vanishes smoothly toward poles for wind shear; never divides by zero).
fn safeZonal(up: vec3f) -> vec3f {
  return vec3f(-up.z, 0.0, up.x);
}

// Where the air at q lay before the lows wound it up. Texture read there runs
// along the bands of a low, as the banks and streets of real cloud do.
// unwindFlow() in weather-system.js is the original.
fn flowAt(q: vec3f) -> vec3f {
  var flow = q;
  for (var i = 0; i < 8; i++) {
    var low = U.uLowsA[i & 3];
    if (i > 3) { low = U.uLowsB[i & 3]; }
    let reach = length(low.xyz);
    if (reach <= 0.0) { continue; }
    let axis = low.xyz / reach;
    let along = dot(flow, axis) / length(flow);
    // Chord instead of arc: the acos of a number near one is noise.
    let r = sqrt(max(0.0, 2.0 - 2.0 * along)) / reach;
    if (r >= 3.6) { continue; }
    // Half way: small cloud keeps forming anew while it is being drawn out.
    let turn = -0.5 * low.w * log(3.72 / (r + 0.12)) * (1.0 - smoothstep(1.98, 3.6, r));
    flow = flow * cos(turn) + cross(axis, flow) * sin(turn) + axis * (dot(axis, flow) * (1.0 - cos(turn)));
  }
  return flow;
}

const BREAKUP_EDDIES = vec2f(${BREAKUP.eddies.join(', ')});
const BREAKUP_WIDE = vec3f(${BREAKUP.wide.join(', ')});
const BREAKUP_CLOSE = vec3f(${BREAKUP.close.join(', ')});

// Large eddies fold the smaller ones into bands and hooks. Without that every
// bank is a round lump, as far from the next one as that is from the one after.
// They are read coarse: their own detail would tear the air to hair.
struct Folds { at: vec3f, eddies: vec4f }
// Between two texels a sampler knows 256 places and no more. These lie tens of miles
// apart and tell how many hundred miles the air has come: whole banks of cloud would
// leap by a quarter of a mile whenever the weather moved on by one such step.
fn stirredAt(p: vec3f) -> vec4f {
  let size = vec3i(textureDimensions(uDetailNoise, 2));
  let at = fract(p) * vec3f(size) - 0.5;
  let f = fract(at);
  let a = (vec3i(floor(at)) + size) % size;
  let b = (a + 1) % size;
  let low = mix(
    mix(textureLoad(uDetailNoise, a, 2), textureLoad(uDetailNoise, vec3i(b.x, a.yz), 2), f.x),
    mix(textureLoad(uDetailNoise, vec3i(a.x, b.y, a.z), 2), textureLoad(uDetailNoise, vec3i(b.xy, a.z), 2), f.x), f.y);
  let high = mix(
    mix(textureLoad(uDetailNoise, vec3i(a.xy, b.z), 2), textureLoad(uDetailNoise, vec3i(b.x, a.y, b.z), 2), f.x),
    mix(textureLoad(uDetailNoise, vec3i(a.x, b.yz), 2), textureLoad(uDetailNoise, b, 2), f.x), f.y);
  return mix(low, high, f.z);
}
fn foldedAir(flow: vec3f) -> Folds {
  let place = cloudRotate1(flow);
  let stir = stirredAt(cloudRotate2(flow) / ${FOLDS.stir}.0 + 0.61).rgb - 0.496;
  let eddies = stirredAt((place + ${FOLDS.bend}.0 * stir) / ${FOLDS.eddies}.0 + 0.37) - 0.496;
  return Folds(place + ${FOLDS.carry[0]}.0 * stir + ${FOLDS.carry[1]}.0 * eddies.gbr, eddies);
}

fn weatherSampleAt(p: vec3f) -> WeatherSample {
  let q = U.uCloudMat * p;
  let qDir = normalize(q);
  // Subtle ~1-texel tangential domain warp on 256x128 weather atlas eliminates square grid edges in space.
  let atlasWarpRaw = textureSampleLevel(uDetailNoise, sDetailNoise, cloudRotate2(q) / 371000.0 + 0.17, 0.0).rgb - 0.5;
  let atlasWarpTan = atlasWarpRaw - qDir * dot(atlasWarpRaw, qDir);
  let qWarped = q + atlasWarpTan * (U.uShellBase * 0.014);
  let uv = weatherAtlasUV(qWarped);
  let low = weatherAtlasSampleUV(uCloudTex, uv);
  let flow = flowAt(q);
  let qRot2 = cloudRotate2(flow);
  let folds = foldedAir(flow);
  // The noise has five and more cells to a tile. Fewer would line up in rows
  // across a whole planet.
  let ev = evolvePhase(U.uEvolve);
  let wide = folds.at / 617000.0;
  let banks = mix(textureSampleLevel(uDetailNoise, sDetailNoise, wide + ev.offsetB, 0.0),
    textureSampleLevel(uDetailNoise, sDetailNoise, wide + ev.offsetA, 0.0), ev.w) - 0.496;
  let streets = textureSampleLevel(uDetailNoise, sDetailNoise, (qRot2 + ${FOLDS.drawn}.0 * banks.gbr) / 143000.0 + 0.27, 0.0).rgb - 0.496;
  let breakup = dot(folds.eddies.rg, BREAKUP_EDDIES)
    + dot(banks.rgb, BREAKUP_WIDE) / sqrt(ev.w * ev.w + (1.0 - ev.w) * (1.0 - ev.w)) + dot(streets, BREAKUP_CLOSE);
  let conv = select(0.35, low.g, U.uSynoptic > 0.5);
  let strat = low.b;
  var lclShift: f32 = 0.0;
  var highCov: f32 = 0.0;
  var rainband: f32 = 0.0;
  var hi = vec4f(0.0);
  if (U.uHasHiAtlas > 0.5) { hi = weatherAtlasSampleUV(uSurfaceTex, uv); }
  // Fray the potential, not the cover: a deep front stays closed, a dry high
  // stays clear, and what lies between breaks up into banks and streets. Sheets
  // under an inversion hold together, scattered cumulus does not.
  let hold = max(smoothstep(0.12, 0.62, hi.b), 0.55 * smoothstep(0.42, 0.85, strat));
  var c = low.r;
  var rich: f32 = 0.0;
  if (U.uSynoptic > 0.5) {
    let moist = c + breakup * mix(0.62, 0.26, hold);
    c = synopticCoverage(moist, COVERAGE_RAMP);
    rich = clamp((moist - 0.5) * 4.0 / COVERAGE_RAMP - 1.0, 0.0, 6.0);
  }
  if (U.uHasHiAtlas > 0.5) {
    highCov = select(hi.r, synopticCoverage(hi.r + 0.14 * breakup, COVERAGE_RAMP), U.uSynoptic > 0.5);
    rainband = select(0.0, smoothstep(0.10, 0.82, hi.b), U.uSynoptic > 0.5);
    // LCL range [350..4200 m] encoded in hi.a raises cloud base in dry air while staying >= uShellBase.
    lclShift = sat(hi.a) * 1600.0 * (U.uShellDepth / 11000.0);
  }
  // Deep convective towers feed high anvil cirrus outflow.
  highCov = sat(max(highCov, smoothstep(0.54, 0.90, conv) * 0.62 * c));
  let lift = liftAt(p);
  return WeatherSample(c, lift, strat, conv, lclShift, highCov, rainband, low.a, rich);
}

`;

export const cloudFieldWGSL = /* wgsl */`
${cloudWeatherWGSL}

fn mixWeather(a: WeatherSample, b: WeatherSample, t: f32) -> WeatherSample {
  return WeatherSample(
    mix(a.cov, b.cov, t),
    mix(a.lift, b.lift, t),
    mix(a.strat, b.strat, t),
    mix(a.conv, b.conv, t),
    mix(a.lclShift, b.lclShift, t),
    mix(a.highCov, b.highCov, t),
    mix(a.rainband, b.rainband, t),
    mix(a.humidity, b.humidity, t),
    mix(a.rich, b.rich, t)
  );
}

fn weatherAt(p: vec3f) -> vec3f {
  let w = weatherSampleAt(p);
  return vec3f(w.cov, w.lift + w.lclShift, w.strat);
}

var<private> gFarSmall: f32 = 0.0;
var<private> gFarWide: f32 = 0.0;
var<private> gFootprint: f32 = 0.0;
var<private> gStepFilter: f32 = 0.0;
var<private> gCellDetail: f32 = 0.0;
var<private> gColumnDetail: f32 = 1.0;
// Only elevated views need to integrate subpixel vapour into the parent
// cloud. A long ray along the horizon from the ground stays in the deck.
var<private> gOverhead: f32 = 0.0;
fn noiseLod(period: f32) -> f32 { return log2(max(max(gFootprint, gStepFilter) * 24.0 / period, 1.0)); }
var<private> gCrown: f32 = 0.0;
var<private> gHollow: f32 = 0.0;
var<private> gTurret: f32 = 0.0;
var<private> gStrat: f32 = 0.0;
var<private> gConv: f32 = 0.35;
var<private> gRainband: f32 = 0.0;
var<private> gLclShift: f32 = 0.0;

// These weights are continuous across forecast cells. Derive them once
// for the view sample and its sun probes, including the coarse shadow
// and indirect-light passes which use the same density function.
var<private> gMarine: f32;
var<private> gIce: f32;
var<private> gDry: f32;
var<private> gSheet: f32;
var<private> gStorm: f32;
var<private> gMiddle: f32;
var<private> gDeckBase: f32;
const MID_TOP = 0.83;

fn applyCloudWeather(w: WeatherSample) {
  let stable = smoothstep(0.35, 0.88, w.strat);
  let ascent = smoothstep(0.19, 0.54, w.conv);
  let front = smoothstep(0.32, 0.86, w.rainband) * smoothstep(0.56, 0.95, w.cov);
  gMarine = U.uClimate.x * (0.65 + 0.35 * stable) * (1.0 - ascent) * (1.0 - 0.84 * front);
  gIce = U.uClimate.y * (1.0 - 0.60 * ascent) * (1.0 - 0.44 * front);
  // A front can pass over a desert without enough moisture for a
  // continuous low deck. Keep the rare humid updraughts intact.
  let moistStorm = smoothstep(0.53, 0.82, w.humidity) * ascent;
  gDry = U.uClimate.z * (1.0 - 0.96 * moistStorm);
  gSheet = stable * front * (1.0 - ascent) * (1.0 - gDry);
  gStorm = smoothstep(0.40, 0.64, w.conv) * front * (1.0 - U.uClimate.y);
  // A moist, stable column can support a detached middle bank. Leave
  // dry slots open and let deep convection supply its own upper cloud.
  gMiddle = smoothstep(0.42, 0.85, w.highCov) * smoothstep(0.12, 0.60, w.cov)
    * stable * (1.0 - ascent) * (1.0 - gDry) * (1.0 - 0.72 * gIce);
  gStrat = w.strat;
  gConv = w.conv;
  gRainband = w.rainband;
  gLclShift = w.lclShift;
}

struct CloudFrame {
  qw: vec3f,
  qw2: vec3f,
  stream: vec3f,
  root: vec3f,
  up: vec3f,
}

fn cloudSpaceFrame(p: vec3f, hFrac: f32) -> CloudFrame {
  // Keep the roots of a deep updraught under its cap. Advect its
  // footprint with the deck, preserving some vertical turbulence.
  let column = smoothstep(0.22, 0.78, gConv) * (0.50 + 0.50 * gRainband);
  let pos = U.uCloudMat * p;
  let up = normalize(pos);
  let q = pos - up * ((hFrac - 0.22) * U.uShellDepth * 0.32 * column);
  let qRot = cloudRotate1(q);
  let qRot2 = cloudRotate2(q);
  let zonal = safeZonal(up);
  // Bend the broad fronts independently from the cellular erosion field.
  let bend = textureSampleLevel(uNoise, sNoise, qRot2 / 635000.0 + 0.13, 0.0);
  let rawWarp = (bend.bar - 0.5) * vec3f(6.7, 4.2, 2.8);
  let horizWarp = rawWarp - up * dot(rawWarp, up);
  // The head drifts downwind faster than the shoulders. Apply shear in
  // planet space so the fine and broad fields lean in the same direction.
  let shear = max(hFrac, 0.0) * U.uShellDepth * (0.16 + 0.38 * column * max(hFrac, 0.0));
  let qw = qRot + horizWarp * U.uWarp + cloudRotate1(zonal) * shear;
  let qw2 = qRot2 + horizWarp.yzx * (U.uWarp * 0.65) + cloudRotate2(zonal) * shear;
  // Stretch the large-scale field along latitude. Apply differential
  // advection before rotating into noise coordinates. The velocity goes
  // to zero at both poles and is continuous across the date line.
  let sweep = q.y * (1.32 - 0.81 * up.y * up.y) + 58000.0 * horizWarp.y;
  let stream = cloudRotate1(q + zonal * sweep + horizWarp * 18500.0);
  let root = cloudRotate1(up * U.uShellBase) + horizWarp * U.uWarp;
  return CloudFrame(qw, qw2, stream, root, up);
}

fn topBase(thick: f32) -> f32 {
  let deck = mix(0.20, 0.45, smoothstep(0.28, 0.72, thick)) + 0.045 * gRainband;
  // Marine caps follow a shallow inversion. Saturated frontal sheets
  // occupy a much deeper column, even with no convective towers.
  let cap = mix(deck, 0.18 + thick * 0.10, gMarine + gIce);
  return mix(cap, 0.40 + 0.14 * thick, gSheet) * (1.0 - 0.30 * gDry);
}
// The same low-frequency field feeds the sun and view marches. Project it
// onto the cloud base so a dry channel cuts through the whole bank.
fn bankStructure(root: vec3f) -> vec2f {
  let bank = textureSampleLevel(uNoise, sNoise, root / 94000.0 + 0.21, noiseLod(94000.0));
  let moisture = bank.r * 0.72 + bank.a * 0.28;
  // Integrate narrow gaps back into the parent shield at orbital scale.
  let channel = (1.0 - smoothstep(0.24, 0.50, moisture)) * (1.0 - smoothstep(320.0, 1150.0, gFootprint));
  let updraft = smoothstep(0.55, 0.76, moisture);
  return vec2f(channel, updraft);
}
fn towerTop(wide: f32, thick: f32, conv: f32, bank: vec2f) -> f32 {
  let cells = smoothstep(0.48, 0.78, wide) * smoothstep(0.26, 0.71, thick);
  let head = bank.y * (0.42 + 0.39 * conv) * (1.0 - 0.72 * gStrat);
  let towers = (cells * (0.17 + 0.58 * conv + gRainband * 0.17) + head) * (1.0 - 0.72 * bank.x);
  return towers * (1.0 + 0.65 * gStorm) * (1.0 - 0.94 * (gMarine + gIce))
    * (1.0 - 0.85 * gSheet) * (1.0 - 0.60 * gDry);
}

fn cloudCeiling(p: vec3f, lift: f32) -> f32 {
  let cf = cloudSpaceFrame(p, (length(p) - U.uShellBase - lift - gLclShift) / U.uShellDepth);
  let wide = textureSampleLevel(uNoise, sNoise, cf.qw2 / 78000.0 + 0.5, noiseLod(78000.0)).r;
  let thick = textureSampleLevel(uNoise, sNoise, cf.qw / 165000.0 + 0.37, noiseLod(165000.0)).b;
  let conv = smoothstep(0.22, 0.78, gConv);
  let tower = towerTop(wide, thick, conv, bankStructure(cf.root));
  let ceiling = max(topBase(thick) + tower, select(0.0, MID_TOP, gMiddle > 0.0));
  return U.uShellBase + lift + gLclShift + ceiling * U.uShellDepth;
}

// Ease resolved cellular relief back into the parent cloud field as
// the march intervals grow beyond the width of the individual lobes.
fn billowWeight(near: f32) -> f32 {
  return max(smoothstep(0.63, 0.84, near), 0.88 * gCellDetail);
}

// Fade before widely spaced samples on a grazing ray turn walls into
// bands. The local sun map uses the same range as the camera.
fn columnDetail(distance: f32) -> f32 {
  return 1.0 - smoothstep(11000.0, 24000.0, distance);
}

// A rising column bends with the deck. Its flanks separate at mid-height
// and spread again under the cap, leaving both open gullies and covered
// passages. Keep the roots in cloud space for the view and shadow rays.
fn columnGrowth(cf: CloudFrame, height: f32, relative: f32, roll: f32, strength: f32) -> vec2f {
  let axis = cf.up * 0.44 + safeZonal(cf.up) * (0.32 + 0.36 * gConv);
  let q = cf.root + cloudRotate1(axis * height);
  let cells = textureSampleLevel(uNoise, sNoise, q / 16800.0, noiseLod(16800.0));
  let supply = 0.68 * cells.r + 0.32 * cells.a;
  let stem = smoothstep(0.05, 0.42, relative);
  let cap = smoothstep(0.54, 0.89, relative);
  let breadth = 0.14 * (1.0 - stem) + 0.095 * cap * roll;
  let core = supply + breadth + (roll - 0.5) * (0.075 + 0.12 * cap);
  let rising = smoothstep(0.52, 0.76, core);
  let cleft = (1.0 - smoothstep(0.35, 0.54, core)) * mix(0.68, 1.0, stem);
  return vec2f(rising, cleft) * strength;
}

// Stretch the small eddies along latitude without a longitude seam.
// Compress the horizontal radius, then restore the vertical scale so
// a lifted ribbon stays thin. Wind shear vanishes smoothly at the poles.
fn tornRim(up: vec3f, height: f32, folds: vec4f, cell: vec4f, filterWidth: f32) -> vec2f {
  let axis = vec3f(0.40, 1.0, 0.40);
  let q = up * (axis * U.uShellBase + height);
  let shear = height * (0.32 + 0.38 * gConv) + 175.0 * (folds.r - 0.5);
  // Roll around the advected parent fold. A whole number of turns
  // per weather cycle keeps the displacement continuous at the wrap.
  let eddy = 6.2831853 * fract(8.0 * U.uEvolve) + 4.0 * folds.r;
  let drift = safeZonal(up) * (shear + 52.0 * sin(eddy)) + up * (24.0 * cos(eddy));
  let curl = (cell.rga - 0.5) * 0.21 + (folds.agr - 0.5) * 0.32;
  let uv = cloudRotate1(q + drift) / 560.0 + curl;
  let air = textureSampleLevel(uDetailNoise, sDetailNoise, uv, log2(max(1.0, filterWidth * (24.0 / 560.0))));
  let fibre = air.g * 0.54 + air.a * 0.46;
  return vec2f(fibre - 0.49, smoothstep(0.39, 0.76, air.b * 0.55 + fibre * 0.70));
}

fn lowerDensity(p: vec3f, cover: f32, lod: i32, near: f32, lift: f32) -> f32 {
  let baseR = U.uShellBase + lift + gLclShift;
  let hRaw = (length(p) - baseR) / U.uShellDepth;
  if (hRaw < -0.04 || hRaw > 1.0) { return 0.0; }
  let cov = cover;
  if (cov < 0.02) { return 0.0; }

  let cf = cloudSpaceFrame(p, hRaw);
  let wide = textureSampleLevel(uNoise, sNoise, cf.qw2 / 78000.0 + 0.5, noiseLod(78000.0)).r;
  let thick = textureSampleLevel(uNoise, sNoise, cf.qw / 165000.0 + 0.37, noiseLod(165000.0)).b;
  // The deck and tower bound all later relief. evolveBlend may overshoot
  // [0,1] by (sqrt(2)-1)/2, so the largest positive vertical jitter is
  // 0.048 * 1.208 - 0.018 < 0.041. Keep the full field near that boundary.
  let conv = smoothstep(0.22, 0.78, gConv);
  let deck = topBase(thick);
  let bank = bankStructure(cf.root);
  let tower = towerTop(wide, thick, conv, bank);
  if (hRaw > min(0.96, deck + tower) + 0.042) { return 0.0; }
  let base = textureSampleLevel(uNoise, sNoise, cf.qw / 25000.0, noiseLod(25000.0)).r;
  let band = textureSampleLevel(uNoise, sNoise, cf.stream / vec3f(195000.0, 125000.0, 82000.0) + 0.19, noiseLod(125000.0)).a;
  let meso = textureSampleLevel(uNoise, sNoise, cf.stream / 71000.0 + 0.61, noiseLod(71000.0)).a;

  let fine = select(0.0, 1.0 - gFarSmall, lod > 0);
  let orbital = smoothstep(240.0, 1500.0, gFootprint);
  // Keep the same cellular field in the outline, height and openings
  // while individual cloud groups are still visible from above.
  let mesoFar = max(orbital, (1.0 - near) * (0.88 - 0.57 * gCellDetail));
  let strat = smoothstep(0.26, 0.68, gStrat);

  let distant = smoothstep(125.0, 620.0, gFootprint);
  var small: f32 = 0.5;
  var shape: f32;
  var spread: f32 = 0.125;
  if (lod > 0) {
    // At orbital distances these two evolving samples only add shimmer.
    if (distant < 1.0) {
      let s = evolvePhase(U.uEvolve * 1.45 + 0.3);
      let cell = evolveBlend(
        textureSampleLevel(uNoise, sNoise, cf.qw2 / 7800.0 + 0.29 + s.offsetA, noiseLod(7800.0)).r,
        textureSampleLevel(uNoise, sNoise, cf.qw2 / 7800.0 + 0.29 + s.offsetB, noiseLod(7800.0)).r,
        s.w
      );
      small = mix(cell, 0.5, distant);
    }
    // Keep 25 km & 7.8 km cellular relief strong up to 150km orbit; blend to sheared meso-bands smoothly toward space.
    let nearField = mix(base * 0.42 + wide * 0.22 + small * 0.36, base * 0.44 + wide * 0.24 + small * 0.32, strat * 0.55);
    let midField = base * 0.42 + meso * 0.30 + wide * 0.18 + small * 0.10;
    let orbitField = band * 0.30 + base * 0.30 + meso * 0.26 + wide * 0.14;
    shape = mix(mix(midField, nearField, fine), orbitField, max(gFarWide * 0.50, mesoFar * 0.78));
    spread = mix(mix(0.130, 0.108, fine), 0.145, max(gFarWide, mesoFar));
  } else {
    let orbitField = band * 0.30 + base * 0.32 + meso * 0.24 + wide * 0.14;
    shape = mix(base * 0.44 + wide * 0.56, orbitField, mesoFar * 0.82);
  }

  // Unresolved cloudlets share the storm's envelope. Retain the
  // sheared bands but let them merge in the moist conveyor.
  let envelope = 0.30 * thick + 0.43 * band + 0.16 * wide + 0.11 * meso;
  // At shallow orbital angles fine isolated billows collapse to
  // dots. Let the underlying cluster carry the silhouette instead.
  let approach = smoothstep(0.0, 0.18, gOverhead) * (1.0 - smoothstep(325.0, 880.0, gFootprint));
  let grouping = approach * (1.0 - 0.29 * gCellDetail);
  let group = 0.32 * base + 0.29 * wide + 0.21 * meso + 0.18 * thick;
  shape = mix(shape, group, 0.86 * grouping);
  // Keep the cap and base of the same column together. Otherwise the
  // high-frequency vertical jitter still cuts holes through a thin bank
  // long after the corresponding horizontal lobe has faded away.
  small = mix(small, 0.6 * base + 0.4 * meso, 0.63 * grouping);
  shape = mix(shape, envelope, 0.72 * distant);
  let rank = 1.0 / (1.0 + exp(-1.702 * (shape - 0.505) / spread));
  let baseVal = sat((shape - 0.18) / 0.64);

  // Organic base undulation breaks flat horizontal shelves across all cloud types.
  let baseJitter = (1.0 - small) * 0.048 * (1.0 - strat * 0.25) - 0.018;
  let h = hRaw - baseJitter * (1.0 - 0.76 * (gMarine + gIce) - 0.18 * gSheet);
  if (h <= 0.0 || h >= 1.0) { return 0.0; }

  var top = deck * mix(0.46, 1.0, baseVal * baseVal) * (1.0 - 0.52 * bank.x);
  top += tower * smoothstep(0.22, 0.72, baseVal);
  // A long ray interval does not imply a wide projected footprint.
  // Keep the cross-ray structure of a resolved billow, with a gentler
  // longitudinal prefilter to bound shimmer when the ray skips a lobe.
  let resolved = billowWeight(near) * (1.0 - smoothstep(115.0, 430.0, gFootprint));
  let skinFilter = max(gFootprint, mix(1.0, 0.38, resolved) * gStepFilter);
  let bump = textureSampleLevel(uNoise, sNoise, cf.qw / 7200.0, log2(max(1.0, skinFilter / 300.0))).g;
  // Strong dome & canyon relief across 8km/30km/150km/space so storm fronts show towering turrets and troughs.
  let nearRelief = 0.24 * (1.0 - small) + 0.12 * (1.0 - bump);
  let farRelief = 0.36 * (1.0 - meso) + 0.28 * (1.0 - base) + 0.16 * (1.0 - band);
  top *= 1.0 - mix(nearRelief, farRelief, max(1.0 - fine, mesoFar));
  top *= mix(1.0, 0.62 * mix(0.82, 1.18, meso), strat);
  // Neighbouring cells share a blanket but don't all reach its ceiling.
  // Let groups of turrets grow into the unused headroom. The sun and
  // camera rays use the same field and the same conservative upper bound.
  let blanket = smoothstep(0.46, 0.82, cov) * (1.0 - 0.54 * strat)
    * (1.0 - smoothstep(420.0, 2100.0, max(gFootprint, gStepFilter)));
  let cluster = smoothstep(0.28, 0.79, 0.66 * base + 0.34 * meso);
  let roll = smoothstep(0.28, 0.78, 0.58 * small + 0.42 * bump);
  // Preserve the slope between a thin shoulder and a deep column.
  // Lift the cellular peaks, leaving broad saddles between them.
  let dome = smoothstep(0.26, 0.94, cluster * (0.25 + 0.75 * roll));
  let depth = smoothstep(0.12, 0.37, top);
  // Give the shoulders of neighbouring cells a common shelf, with
  // broad depressions between clusters even when fine relief fades.
  let saddle = (1.0 - cluster) * (1.0 - 0.52 * roll);
  top *= 1.0 - 0.24 * blanket * saddle;
  // Lift the centres of broken banks above the surrounding shelf.
  let mass = smoothstep(0.38, 0.68, group) * (1.0 - 0.65 * gMarine);
  top += max(0.0, deck + tower - top) * approach * mass * (0.22 + 0.21 * roll);
  top += max(0.0, deck + tower - top) * blanket * dome * depth * 0.91;
  // Strong updrafts support a deep column below the head. Leave
  // adjacent subsiding cells low even under an unbroken cloud shield.
  let plume = smoothstep(0.08, 0.52, tower) * smoothstep(0.25, 0.70, baseVal);
  top = mix(top, deck + tower, plume * blanket * (0.22 + 0.46 * roll));
  let billow = smoothstep(0.18, 0.81, bump);
  let relief = blanket * resolved * (1.0 - smoothstep(125.0, 330.0, skinFilter));
  let crest = (billow - 0.48) * relief;
  let trough = (1.0 - smoothstep(0.15, 0.68, small)) * relief;
  top += clamp((crest * 0.40 - trough * 0.15) * min(top, 0.27), -0.067, max(0.0, deck + tower - top));
  // Keep the large openings in the local sun map, then merge them
  // into the parent bank for coarse rays and the orbital view.
  let growth = smoothstep(0.40, 0.79, cov) * (1.0 - 0.68 * strat) * (1.0 - 0.92 * gRainband)
    * (1.0 - smoothstep(210.0, 540.0, gFootprint)) * (1.0 - smoothstep(320.0, 1050.0, gStepFilter))
    * gColumnDetail;
  var cleft = 0.0;
  if (growth > 0.0) {
    let columns = columnGrowth(cf, length(p) - U.uShellBase, h / max(top, 0.07), roll, growth);
    top += max(0.0, deck + tower - top) * columns.x * (0.30 + 0.26 * roll);
    cleft = columns.y;
  }
  gHollow = sat((blanket - 0.70 * relief * billow) * (1.0 - dome) * (0.56 + 0.88 * saddle) + 0.50 * trough);
  // Round off the strongest columns under the inversion. Broad shoulders
  // reach different heights even when the unsaturated tops exceed the shell.
  let excess = max(0.0, top - 0.52);
  let headroom = 0.20 + 0.14 * cluster + 0.10 * roll;
  top = max(0.070, min(top, 0.52) + headroom * excess * inverseSqrt(headroom * headroom + excess * excess));
  // Project the cap onto the base so gaps between shallow cells do not
  // fill in at another height. A polar sheet stretches into wind rows.
  // Follow the advected latitude without a longitude seam. A broad
  // crosswind bends several streets together. Keep the low rolls at
  // a fixed scale as the camera descends and as local weather changes.
  let inversion = gMarine + gIce;
  // Above this conservative ceiling neither the inversion crown nor
  // the frontal shelf can reach the ray. No need to evaluate the full
  // cellular field of every empty sample on a long upward flight ray.
  if (h >= max(top, deck) + 0.051) { return 0.0; }
  let stableDeck = max(inversion, strat * (1.0 - conv) * 0.27 * (1.0 - gDry)) * (1.0 - gSheet);
  var pattern = 0.5;
  var frontalBreak = 0.0;
  if (stableDeck > 0.0 || gSheet > 0.0) {
    let root = cf.up * U.uShellBase;
    let climate = textureSampleLevel(uNoise, sNoise, cf.root / 198000.0 + 0.38, noiseLod(198000.0)).rgb;
    let eddy = textureSampleLevel(uNoise, sNoise, cf.root / 37400.0, noiseLod(37400.0)).rba - 0.5;
    let flow = root + vec3f(0.0, 0.12 * root.z + (climate.b - 0.5) * 11500.0 + eddy.y * 2250.0, 0.0);
    let stripe = textureSampleLevel(uNoise, sNoise,
      cloudRotate2(flow / vec3f(112000.0, 10700.0, 112000.0)), noiseLod(10700.0)).ra;
    let rows = smoothstep(0.39, 0.63, 0.68 * stripe.r + 0.32 * stripe.g);
    // Dry centres leave a network of shared walls. In humid regions,
    // neighbouring filled cores meet at narrow subsiding seams.
    let grid = textureSampleLevel(uCells, sNoise, (cf.root + 5700.0 * eddy) / 42500.0 + 0.26, noiseLod(42500.0));
    let closed = smoothstep(0.39, 0.57, climate.r + 0.28 * (cov - 0.70));
    let walls = 1.0 - smoothstep(0.11, 0.48, grid.r);
    let cores = smoothstep(0.14, 0.63, grid.r + (grid.g - 0.5) * 0.70);
    let cells = mix(walls, cores, closed);
    let streets = smoothstep(0.48, 0.61, climate.b + 0.16 * gIce);
    pattern = sat(mix(cells, rows, streets) + 0.52 * (grid.a - 0.5) + 0.22 * (grid.b - 0.5) + 0.30 * eddy.x);
    // A broad sheared rain shield with patchy dry intrusions at its edges.
    if (gSheet > 0.0) {
      let belt = textureSampleLevel(uNoise, sNoise,
        cloudRotate1(flow / vec3f(312000.0, 69000.0, 312000.0)), noiseLod(69000.0)).ba;
      frontalBreak = gSheet * (1.0 - smoothstep(0.28, 0.55, 0.40 * belt.x + 0.36 * belt.y + 0.24 * band));
    }
    top *= 1.0 - stableDeck * 0.29 * (1.0 - pattern);
  }
  var cell = 0.5;
  if (inversion > 0.0) {
    let polar = cf.root * 0.32 + cloudRotate1(vec3f(0.0, cf.up.y * U.uShellBase, 0.0)) * 0.68;
    // Keep coordinates fixed in the advected frame. Scaling a planet-
    // sized position by local weather would slide cells across a front.
    let aligned = mix(cf.root, polar, U.uClimate.y);
    let scale = mix(9900.0, 7000.0, U.uClimate.y);
    let field = textureSampleLevel(uNoise, sNoise, aligned / scale, noiseLod(scale)).ra;
    let seam = field.x * 0.74 + field.y * 0.26;
    cell = smoothstep(0.31, 0.74, seam + gMarine * (0.13 * (base - 0.5) + 0.15 * (small - 0.5)));
    cell = mix(cell, pattern, 0.49);
    let crown = 0.18 + 0.42 * cell + 0.18 * cluster + 0.22 * roll;
    top = mix(top, deck * crown, inversion);
  }
  top = mix(top, deck * (0.58 + 0.20 * meso + 0.12 * roll), gSheet * 0.80);
  // The head of an updraft spreads beyond its narrower neck. Anchor
  // the rolling lobes in the moving column, including their underside.
  // Leave the inversion and the broad frontal sheet intact.
  let relative = h / top;
  let convection = (1.0 - 0.88 * inversion) * (1.0 - gSheet) * (1.0 - 0.74 * strat)
    * smoothstep(0.08, 0.26, top) * smoothstep(0.28, 0.65, cov);
  let turret = sat(convection) * gColumnDetail * (1.0 - smoothstep(82.0, 245.0, skinFilter))
    * smoothstep(0.26, 0.62, relative);
  var flank = 0.0;
  if (turret > 0.0 && relative < 1.28) {
    let rise = length(p) - U.uShellBase;
    let axis = cf.up * 0.52 + safeZonal(cf.up) * (0.19 + 0.15 * conv);
    let centre = cf.root + cloudRotate1(axis * rise);
    let turn = vec3f(roll, bump, cluster) - 0.5;
    let head = textureSampleLevel(uDetailNoise, sDetailNoise,
      centre / 2480.0 + 0.32 * turn, log2(max(1.0, skinFilter / 103.0)));
    let bud = smoothstep(0.31, 0.72, 0.68 * head.g + 0.32 * head.a);
    let neck = 1.0 - smoothstep(0.42, 0.70, relative);
    let curl = (bud - 0.45) * turret;
    let liftHead = curl * 0.23 + turret * (0.045 * roll - 0.028);
    top += clamp(min(top, 0.30) * liftHead, -0.035, max(0.0, min(0.96, deck + tower) - top));
    flank = turret * (0.085 * bud - 0.18 * neck) + curl * 0.28;
    gHollow = sat(gHollow - 0.62 * curl + 0.22 * neck * turret);
  }
  gTurret = turret;
  gCrown = top;

  let stepSoft = smoothstep(180.0, 820.0, gStepFilter);
  // Don't let the base and top ramps extinguish thin layers when a
  // projected ray step is wider than their thickness.
  let baseRamp = min(mix(0.09, 0.24, stepSoft) * mix(1.0, 0.60, strat), top * 0.80);
  let profile = smoothstep(0.0, baseRamp, h) * glslSmoothstep(top, top * mix(mix(0.34, 0.66, fine), 0.70, turret), h);
  if (profile <= 0.001) { return 0.0; }

  // Anvil flare near tropopause tops of deep convective towers.
  let anvilMask = smoothstep(top * 0.66, top * 0.88, h) * (1.0 - smoothstep(top * 0.90, top, h));
  let anvilBoost = anvilMask * smoothstep(0.48, 0.88, conv) * smoothstep(0.45, 0.75, top) * 0.22;

  var nearOpening = min(0.172 + cov * (0.310 + cov * (2.571 - 1.604 * cov)), 1.25);
  // Let partially-cloudy stratus/stratocumulus keep genuine blue sky breaks overhead instead of turning solid grey at low elevation angles.
  nearOpening *= mix(1.0, 0.76, strat * (1.0 - smoothstep(0.60, 0.92, cov)));
  // Increase column occupancy in the moist part of a front while keeping gaps along its margins.
  let front = smoothstep(0.38, 0.72, band * 0.57 + thick * 0.43);
  let cohesion = gRainband * smoothstep(0.32, 0.81, cov);
  let farOpening = min(0.07 + cov * (0.73 + 0.31 * front)
    + 0.19 * cohesion + distant * (0.12 * cohesion - 0.068), 1.10);
  let opening = mix(nearOpening, farOpening, max((1.0 - fine) * 0.7, mesoFar));
  // Sub-cloud dry slots stay vertically coherent, so a clear interval
  // at cloud base doesn't just reveal another identical deck overhead.
  let hold = gRainband * smoothstep(0.72, 1.0, cov);
  let broken = smoothstep(0.28, 0.75, cov) * (1.0 - 0.76 * hold)
    * (1.0 - smoothstep(18.0, 170.0 + 92.0 * gCellDetail, gFootprint));
  var occupancy = opening;
  if (broken > 0.0) {
    let dry = textureSampleLevel(uNoise, sNoise, cf.root / 9200.0, noiseLod(9200.0)).ra;
    let gap = 1.0 - smoothstep(0.31, 0.56, dry.r * 0.54 + dry.g * 0.46);
    let channel = mix(gap, smoothstep(0.30, 0.67, 1.0 - group), 0.74 * grouping);
    occupancy = mix(opening, min(opening, 0.99) * (1.0 - 0.83 * channel), broken);
  }
  occupancy *= 1.0 - 0.64 * bank.x * (1.0 - 0.70 * hold);
  // Separate fair-weather tufts, stitch together wet frontal banks and
  // leave narrow clear channels between the tops of stratocumulus.
  let fair = (1.0 - strat) * (1.0 - conv) * (1.0 - smoothstep(0.42, 0.75, cov));
  occupancy *= 1.0 - mix(0.28 * fair, 0.74, gDry) * (1.0 - cluster * 0.65);
  occupancy *= 1.0 - 0.46 * gDry * (1.0 - smoothstep(0.42, 0.76, meso));
  let gaps = smoothstep(0.22, 0.72, cell);
  let pores = mix(0.17 + 0.96 * gaps, 1.0, smoothstep(280.0, 980.0, max(gFootprint, gStepFilter)));
  occupancy = mix(occupancy, min(1.12, opening * pores * (1.0 - 0.38 * bank.x)), inversion);
  occupancy = mix(occupancy, max(occupancy, 1.08 * cov), gSheet * 0.90);
  // Keep the solid core of a saturated front. Rows open up along its
  // drier flanks, with the strongest subsidence under marine inversions.
  let organized = min(1.17, (0.16 + 1.12 * pattern) * (0.22 + 0.88 * opening));
  let shelter = smoothstep(0.58, 0.92, cov) * (1.0 - inversion);
  let ridges = max(occupancy, organized);
  occupancy = mix(occupancy, mix(organized, ridges, shelter), stableDeck * 0.68);
  occupancy *= 1.0 - 0.83 * frontalBreak * (1.0 - 0.86 * hold);
  // Condensation also collects along the upwind side of wet banks.
  occupancy += 0.064 * stableDeck * shelter * pattern;
  let thinBank = smoothstep(0.14, 0.55, cov) * (1.0 - smoothstep(0.62, 0.94, cov));
  // A sparse field should break along the boundary of its parent
  // updraft, rather than into many translucent flecks at every height.
  let family = smoothstep(0.31, 0.70, 0.48 * wide + 0.34 * meso + 0.18 * thick);
  occupancy *= 1.0 + grouping * thinBank * (0.32 * mass + 0.64 * family - 0.54);
  let cut = 1.0 - occupancy;

  let rawExcess = (rank * profile - max(cut, cut * profile)) / max(occupancy, 1e-4) + anvilBoost * (1.0 + 1.9 * gStorm)
    - 1.40 * cleft * (1.0 - inversion) * (1.0 - gSheet)
    + flank * profile * smoothstep(0.16, 0.68, occupancy);
  if (rawExcess <= -0.36) { return 0.0; }

  // Multi-scale cotton turbulence & curling 3D wisp filaments from uDetailNoise.
  let filterMax = max(gFootprint, gStepFilter);
  let detailVis = (1.0 - smoothstep(680.0, 2500.0, filterMax)) * select(0.38, 1.0, lod > 0);
  let wispVis = (1.0 - smoothstep(260.0, 1200.0, filterMax)) * select(0.0, 1.0, lod > 0);

  let swirl = vec3f(shape * 0.16, -h * 0.10, wide * 0.16);
  let det = textureSampleLevel(uDetailNoise, sDetailNoise, cf.qw / 3200.0 + swirl, log2(max(1.0, skinFilter * (24.0 / 3200.0))));
  var cotton = det.r * 0.58 + det.g * 0.42;
  var wisp = det.b;
  var filling = 1.0;
  var erosion = 0.0;
  var ribbons = 0.0;
  if (lod > 1 && near > 0.02) {
    let close = smoothstep(0.73, 0.90, near);
    let cellFilter = mix(filterMax, skinFilter, close);
    let detFine = textureSampleLevel(uDetailNoise, sDetailNoise, cf.qw2 / 1050.0 + vec3f(det.g * 0.18),
      log2(max(1.0, cellFilter * (24.0 / 1050.0))));
    cotton = mix(cotton, detFine.r * 0.25 + detFine.g * 0.75, 0.55 * near);
    wisp = max(wisp, detFine.b * 0.82 * near);
    // Inside the bank, entrained air leaves thinner pockets between
    // dense folds. Use the same advected volumes for the view and sun
    // rays, fading back to the bulk extinction beyond the first few km.
    let fold = smoothstep(0.31, 0.69, det.r * 0.38 + detFine.r * 0.34 + detFine.a * 0.28);
    filling = mix(1.0, 0.14 + 0.94 * fold, smoothstep(0.94, 0.99, near));
    // Break the density threshold itself, including the low-profile
    // shoulders where multiplying detail by profile smooths it away.
    let rim = close * (1.0 - smoothstep(110.0, 270.0, skinFilter))
      * smoothstep(0.001, 0.13, profile) * smoothstep(-0.19, 0.12, rawExcess)
      * (1.0 - smoothstep(0.36, 0.80, rawExcess));
    if (rim > 0.0) {
      erosion = rim * ((det.g - 0.50) * 0.44 + (detFine.g - 0.50) * 1.04 - 0.082);
      let fibreWeight = rim * (1.0 - smoothstep(48.0, 162.0, skinFilter));
      if (fibreWeight > 0.0) {
        let air = tornRim(cf.up, length(p) - U.uShellBase, det, detFine, skinFilter);
        erosion += fibreWeight * air.x * 0.88;
        ribbons = fibreWeight * air.y;
      }
    }
  }

  // Deep folding tears smooth blobs into billowing cauliflower & dappled bases (even stratus gets cellular roll waves);
  // across 60km..150km..space, meso+base+band ridges carve clear ocean rifts & sculpted lanes into storm shields.
  let nearFold = mix(0.70, 0.94, 1.0 - strat) * detailVis * (1.0 - 0.70 * distant) * (1.0 - 0.88 * grouping);
  let farLane = 0.55 - (meso * 0.45 + base * 0.35 + band * 0.20);
  let orbitCarve = farLane * mix(0.56, 0.86, mesoFar) * (1.0 - 0.64 * cohesion) * (1.0 - 0.55 * distant);
  // Secondary curls cling to the parent lobe. Keep the small positive
  // bulges and the indentations in phase with the lighting field.
  let folds = turret * (1.0 - smoothstep(38.0, 108.0, skinFilter));
  let lobes = (det.g - 0.48) * folds;
  var microFold = 0.0;
  if (folds > 0.0) {
    // Smaller lobes roll around their parent instead of mixing a
    // uniform veil of fine noise through the whole cloud.
    let eddy = (det.agr - 0.5) * 0.34;
    let detail = textureSampleLevel(uDetailNoise, sDetailNoise,
      cf.qw2 / 760.0 + eddy, log2(max(1.0, skinFilter / 38.0)));
    microFold = (detail.g * 0.78 + detail.a * 0.22 - 0.52) * folds;
  }
  let bodyExcess = rawExcess - (cotton - 0.48) * nearFold * profile * (1.0 - 0.82 * folds)
    - orbitCarve * profile + erosion + (lobes * 0.68 + microFold * 0.92) * profile;

  // 1) Faint outer vapour veil
  let veil = 0.042 * smoothstep(-0.28, 0.02, bodyExcess) * profile;
  // 2) Curling wisp filaments trailing off cloud edges into clear blue sky
  let wispLevel = sat(-bodyExcess / 0.34);
  let fringe = 0.80 * smoothstep(wispLevel, wispLevel + 0.36, wisp) * wispVis * profile;
  // 3) Soft backlit rim -> modulated billowing interior -> dense dark-bellied core
  let edgeWidth = mix(0.32, 0.56, max(mesoFar, stepSoft * 0.72));
  let waveMod = mix(1.0, 0.64 + 0.72 * meso, strat * near);
  let coreMod = mix(0.66, 1.40, cotton) * waveMod * mix(1.0, 0.46 + 0.96 * (band * 0.42 + meso * 0.58), mesoFar);
  let body = smoothstep(0.0, edgeWidth, bodyExcess)
    * mix(0.50, mix(1.88, 1.25, strat), smoothstep(0.04, 0.65, bodyExcess)) * coreMod;

  let outer = relief * smoothstep(0.38, 0.95, h / top);
  let lobe = smoothstep(0.21, 0.73, det.g);
  gHollow = sat(mix(gHollow, 1.0 - lobe, outer * 0.48) - lobes * 0.70 - microFold * 1.16);
  // A column through many fine wisps used to accumulate a bright speck
  // even where none of the larger billows reached the line of sight.
  let attached = smoothstep(-0.095, 0.18, bodyExcess);
  let upper = smoothstep(0.24, 0.58, h);
  let vapour = mix(1.0, 0.035 + attached * 0.68, max(max(max(gOverhead, grouping), broken), upper));
  // Let wisps survive in the eroded pockets without stacking more
  // extinction on the sunlit core or filling a clear lane.
  let tendrils = 0.16 * ribbons * smoothstep(-0.25, 0.06, bodyExcess);
  let edge = max(fringe * vapour * (1.0 - 0.65 * outer), tendrils);
  let d = veil * vapour + max(edge, body) * (1.0 + outer * (lobe * 1.75 - 0.98));
  // Softly feather outer storm shield edges instead of hard cookie-cutter bays.
  let borderTaper = smoothstep(0.02, 0.18, cov) * mix(1.0, smoothstep(0.06, 0.38, cov), mesoFar * 0.65);
  let orbitalSoft = mix(1.0, 0.32 + 0.78 * sat(bodyExcess * 1.15), mesoFar);
  let condensate = 1.0 + 0.36 * gMarine + 0.44 * gSheet - 0.35 * gIce - 0.48 * gDry;
  return d * filling * borderTaper * orbitalSoft * mix(1.0, 1.08, strat) * condensate;
}

// A second volume in the same march gives the banks independent parallax,
// self-shadowing and a continuous crossing, including rays between decks.
fn cloudDensity(p: vec3f, cover: f32, lod: i32, near: f32, lift: f32) -> f32 {
  gDeckBase = 0.0;
  let low = lowerDensity(p, cover, lod, near, lift);
  let h = (length(p) - U.uShellBase - lift - gLclShift) / U.uShellDepth;
  if (gMiddle <= 0.0 || h <= 0.47 || h >= MID_TOP) { return low; }

  // Tilt the mid-level flow across the low rolls, below the ice streamers.
  // Project the patch onto a fixed radius so it holds together vertically.
  let up = normalize(U.uCloudMat * p);
  let root = up * U.uShellBase;
  let warp = textureSampleLevel(uNoise, sNoise, cloudRotate2(root) / 118000.0, noiseLod(118000.0)).rgb - 0.5;
  let flow = root + vec3f(0.0, 0.34 * root.x, 0.0) + warp * 9200.0;
  let belt = textureSampleLevel(uNoise, sNoise,
    cloudRotate1(flow / vec3f(142000.0, 44000.0, 142000.0)), noiseLod(44000.0)).ba;
  let sheet = smoothstep(0.46, 0.67, 0.64 * belt.x + 0.36 * belt.y + 0.09 * gSheet);
  if (sheet <= 0.0) { return low; }

  let centre = 0.65 + 0.10 * warp.x + 0.05 * (belt.y - 0.5);
  let width = 0.072 + 0.022 * gSheet;
  let height = (h - centre) / width;
  if (abs(height) >= 1.0) { return low; }
  let ripple = textureSampleLevel(uNoise, sNoise,
    cloudRotate2(flow / vec3f(24000.0, 9500.0, 24000.0)), noiseLod(9500.0)).rg;
  let clumps = textureSampleLevel(uDetailNoise, sDetailNoise,
    cloudRotate1(flow + up * (h - centre) * U.uShellDepth) / 5100.0 + ripple.x * 0.15, noiseLod(5100.0)).g;
  // As individual mid-level tufts shrink, retain the shared ridge
  // instead of thresholding a field of disconnected white specks.
  let bank = smoothstep(65.0, 245.0, gFootprint);
  let tuft = mix(0.40 * ripple.r + 0.24 * ripple.g + 0.36 * clumps,
    0.51 * ripple.r + 0.25 * belt.x + 0.24 * warp.z + 0.10, bank);
  let fill = smoothstep(0.44, 0.64, tuft + 0.065 * gSheet + 0.085 * (sheet - 0.65));
  let depth = 0.36 + 0.64 * fill;
  let profile = 1.0 - smoothstep(0.09, depth, abs(height));
  let mid = gMiddle * sheet * profile * (0.39 * fill + 0.021 * gSheet) * (1.0 - 0.51 * bank);
  if (mid > low) {
    gDeckBase = centre - width;
    gCrown = centre + width;
    gTurret = 0.0;
    gHollow = 1.0 - fill * 0.78;
  }
  return max(low, mid);
}
`;

export const surfaceLightingLayout = [
  ...shadowLookupUniformLayout,
  ['uShellBase', 'f32'],
  ['uLiftOn', 'f32'],
  ['uLiftBase', 'f32'],
  ['uLiftMax', 'f32'],
  ['uSurfaceRange', 'f32'],
  ['uFullPixelAngle', 'f32'],
];
export const chartedLightingLayout = [...surfaceLightingLayout.slice(shadowLookupUniformLayout.length), ['uShadowOn', 'f32'], ...cloudShadeLayout];

const mapShadowWGSL = /* wgsl */`
fn cloudSurfaceShadowAt(p: vec3f, up: vec3f, rd: vec3f, distance: f32, pixelAngle: f32, border: f32) -> f32 {
  let uv = (vec2f(dot(p, U.uShadowX), dot(p, U.uShadowY)) - U.uShadowCenter) / U.uShadowExtent * 0.5 + 0.5;
  let edge = smoothstep(vec2f(0.0), vec2f(border), uv) * smoothstep(vec2f(0.0), vec2f(border), 1.0 - uv);
  let shadowTexel = U.uShadowExtent / 512.0;
  let crossWidth = distance * pixelAngle;
  let ndotv = max(abs(dot(rd, up)), 0.06);
  if (edge.x * edge.y == 0.0) { return 1.0; }
  let tangent = rd - up * dot(rd, up);
  let tLen = length(tangent);
  let majorDir = select(U.uShadowX, tangent / tLen, tLen > 1e-5);
  let majorSpanUv = vec2f(dot(majorDir, U.uShadowX), dot(majorDir, U.uShadowY)) * ((crossWidth / ndotv) / (2.0 * U.uShadowExtent));
  let minorTexels = crossWidth / shadowTexel;
  let majorTexels = length(majorSpanUv) * 1024.0;
  let lod = log2(max(max(minorTexels, majorTexels * 0.35), 1.0)) + 0.35;
  let s = 0.25 * (
    textureSampleLevel(tShadow, sShadow, uv - majorSpanUv * 0.375, lod).r
    + textureSampleLevel(tShadow, sShadow, uv - majorSpanUv * 0.125, lod).r
    + textureSampleLevel(tShadow, sShadow, uv + majorSpanUv * 0.125, lod).r
    + textureSampleLevel(tShadow, sShadow, uv + majorSpanUv * 0.375, lod).r
  );
  return mix(1.0, s, edge.x * edge.y);
}
`;

const chartShadowWGSL = /* wgsl */`
${cloudShadeWGSL}
fn cloudSurfaceShadowAt(p: vec3f, up: vec3f, rd: vec3f, distance: f32, star: vec3f) -> f32 {
  let across = distance * U.uFullPixelAngle;
  let slope = dot(rd, up);
  let tangent = rd - up * slope;
  return cloudShade(tShade, sShade, p, star, across, tangent * (across / max(abs(slope), 0.06) / max(length(tangent), 1e-5)));
}
`;

// charted: the shadows come from the charts (tShade) instead of the one map (tShadow).
export const surfaceShadow = (charted) => /* wgsl */`
${charted ? chartShadowWGSL : mapShadowWGSL}
// Share of the light on the ground that the clouds let through. Every star
// throws its own shadow of them; the sky between them goes on shining.
fn cloudSurfaceLight(p: vec3f, rd: vec3f, distance: f32, border: f32) -> f32 {
  let r = length(p);
  let up = p / r;
  // Terrain lift is nonnegative. Only its transition band needs the
  // four atlas taps and longitude/latitude conversion.
  if (r >= U.uShellBase + U.uLiftMax + 2600.0) { return 1.0; }
  var under = 1.0;
  if (r > U.uShellBase) {
    let localBase = U.uShellBase + liftAt(p);
    under = 1.0 - smoothstep(localBase, localBase + 2600.0, r);
  }
  let main = normalize(U.uSunDirection0);
  let companion = normalize(U.uSunDirection1);
  let energy = vec2f(U.uSunEnergy0, U.uSunEnergy1);
  let high = max(vec2f(dot(up, main), dot(up, companion)), vec2f(0.0));
  let beam = energy * high * exp(-0.1 / (high + 0.06));
  if (under * max(beam.x, beam.y) <= 0.0) { return 1.0; }
  var through = vec2f(1.0);
  ${charted ? `if (beam.x > 0.0) { through.x = cloudSurfaceShadowAt(p, up, rd, distance, main); }
  if (beam.y > 0.0) { through.y = cloudSurfaceShadowAt(p, up, rd, distance, companion); }` : `if (beam.x > 0.0) { through.x = cloudSurfaceShadowAt(p, up, rd, distance, U.uFullPixelAngle, border); }
  if (beam.y > 0.0) {
    // The map holds the clouds as the first star sees them. Read it where the
    // light of the second one passes the deck.
    let rise = max(0.0, U.uShellBase + 1200.0 - r) / max(high.y, 0.08);
    through.y = cloudSurfaceShadowAt(p + companion * rise, up, rd, distance, U.uFullPixelAngle, border);
  }`}
  let sky = (energy.x + energy.y) * (0.08 + 0.12 * max(high.x, high.y));
  return mix(1.0, (sky + dot(beam, through)) / (sky + beam.x + beam.y), under);
}
`;

export const shadowLookupWGSL = /* wgsl */`
fn cloudShadowAt(p: vec3f) -> f32 {
  let uv = (vec2f(dot(p, U.uShadowX), dot(p, U.uShadowY)) - U.uShadowCenter) / U.uShadowExtent * 0.5 + 0.5;
  let edge = smoothstep(vec2f(0.0), vec2f(0.06), uv) * smoothstep(vec2f(0.0), vec2f(0.06), 1.0 - uv);
  return mix(1.0, textureSampleLevel(tShadow, sShadow, uv, 0.0).r, edge.x * edge.y);
}

fn cloudCastTau(p: vec3f, sun: vec3f, daylight: f32) -> f32 {
  let uv = (vec2f(dot(p, U.uShadowX), dot(p, U.uShadowY)) - U.uShadowCenter) / U.uShadowExtent * 0.5 + 0.5;
  let edge = smoothstep(vec2f(0.0), vec2f(0.06), uv) * smoothstep(vec2f(0.0), vec2f(0.06), 1.0 - uv);
  let sunMu = dot(normalize(p), sun);
  // Soften shadow-map mip at grazing sun angles instead of shutting off cast shadows at the terminator.
  let grazingLod = 1.6 * (1.0 - smoothstep(0.02, 0.16, sunMu));
  let map = textureSampleLevel(tShadow, sShadow, uv, grazingLod);
  if (map.r > 0.985) { return 0.0; }
  let along = dot(p, sun);
  let origin = p - sun * along;
  let top = shellHits(origin, sun, U.uShellTop);
  let base = shellHits(origin, sun, U.uShellBase);
  let s0 = select(top.x, base.y, base.y > base.x);
  let s1 = top.y;
  let depth = sat((s1 - along) / max(s1 - s0, 1.0));
  let bias = mix(0.10, 0.07, smoothstep(0.0, 0.15, sunMu));
  let taken = sat((depth - map.g - bias) / max(map.b - map.g, 0.15));
  // Front/back interpolation spreads mass across air gaps. Use the
  // optical crossing for separated layers, leaving the nearby light
  // march in charge within the map's spatial uncertainty.
  let separation = (depth - map.a) * (s1 - s0);
  let penumbra = max(420.0, U.uShadowExtent / 128.0);
  let blocked = smoothstep(0.0, penumbra, separation);
  let column = -log(max(map.r, 0.004));
  return max(column * taken, daylight * blocked * min(column, 3.5)) * edge.x * edge.y;
}
`;

export const frontCoverageWGSL = /* wgsl */`
fn frontCoverage(aux: vec3f, distance: f32, clear: f32) -> f32 {
  // Below zero: the ray ended at the ground (cloudCut), and all it holds lies before that.
  if (aux.y < 0.0) { return clamp((distance - 0.6 * aux.x) / (-0.9 * aux.y - 0.6 * aux.x), 0.0, 1.0); }
  if (distance <= aux.x) { return 0.0; }
  // The steps of a ray far off are hundreds of metres long, and what they find is no
  // sharper than that. In fog, close by, all there is to see lies within a few tens:
  // judged by the long ones a ridge stood out of it in a dark line.
  let blur = clamp(0.2 * aux.x, 30.0, 600.0);
  // A small amount of cirrus can put the first hit kilometres ahead
  // of the main deck. A receiver behind the last hit sees the entire
  // column. Don't flag that sky pixel as a disocclusion every frame.
  let tail = smoothstep(aux.z, max(aux.y, aux.z + blur), distance);
  // (what a dense cloud shows thins out with depth, and its mean depth is that of a
  // third left; a thin one shows all of its depth alike)
  let through = exp(-mix(1.0, 2.2, smoothstep(0.02, 0.5, clear)) * (distance - aux.x) / max(aux.z - aux.x, blur));
  return 1.0 - through * (1.0 - tail);
}
`;
