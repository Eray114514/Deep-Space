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
