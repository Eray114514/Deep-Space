// Line-for-line WGSL translation of:
// - src/cloud/weather-atlas.js (weatherAtlasGLSL)
// - src/cloud/lite-cloud-pass.js (cloudFieldGLSL, shadowLookupGLSL, frontCoverageGLSL)
//
// Preserves function names, constants, evaluation order, and comments.
// Uses `glslSmoothstep` where original GLSL passes edge0 > edge1 (undefined in
// WGSL when edge0 >= edge1).

export const cloudFieldUniformLayout = [
  ['uCloudMat', 'mat3x3f'],
  ['uSynoptic', 'f32'],
  ['uShellBase', 'f32'],
  ['uShellTop', 'f32'],
  ['uShellDepth', 'f32'],
  ['uSurfaceRange', 'f32'],
  ['uLiftBase', 'f32'],
  ['uLiftOn', 'f32'],
  ['uLiftMax', 'f32'],
  ['uSharp', 'f32'],
  ['uHaze', 'f32'],
  ['uBillow', 'f32'],
  ['uLightLod', 'f32'],
  ['uEvolve', 'f32'],
  ['uWarp', 'f32'],
];

export const shadowLookupUniformLayout = [
  ['uShadowX', 'vec3f'],
  ['uShadowExtent', 'f32'],
  ['uShadowY', 'vec3f'],
  ['uShadowOn', 'f32'],
  ['uShadowCenter', 'vec2f'],
];

export const weatherAtlasWGSL = /* wgsl */`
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

fn weatherAtlasSample(atlas: texture_2d<f32>, direction: vec3f) -> vec4f {
  let size = vec2i(textureDimensions(atlas, 0));
  let p = weatherAtlasUV(direction) * vec2f(size) - 0.5;
  let cell = vec2i(floor(p));
  let f = fract(p);
  let x0 = (cell.x % size.x + size.x) % size.x;
  let x1 = (x0 + 1) % size.x;
  let y0 = clamp(cell.y, 0, size.y - 1);
  let y1 = clamp(cell.y + 1, 0, size.y - 1);
  return mix(
    mix(textureLoad(atlas, vec2i(x0, y0), 0), textureLoad(atlas, vec2i(x1, y0), 0), f.x),
    mix(textureLoad(atlas, vec2i(x0, y1), 0), textureLoad(atlas, vec2i(x1, y1), 0), f.x),
    f.y
  );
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

fn liftAt(p: vec3f) -> f32 {
  if (U.uLiftOn <= 0.5) { return 0.0; }
  let surface = (weatherAtlasSample(uSurfaceTex, p).g * 2.0 - 1.0) * U.uSurfaceRange;
  return min(max(surface + 500.0 - U.uLiftBase, 0.0) * 0.85, U.uLiftMax);
}
`;

export const cloudFieldWGSL = /* wgsl */`
${weatherAtlasWGSL}
${cloudHelpersWGSL}

struct Evolve { w: f32, offsetA: vec3f, offsetB: vec3f }

fn evolvePhase(cycles: f32) -> Evolve {
  let offsetA = fract(vec3f(0.731, 0.317, 0.547) * floor(cycles));
  let offsetB = fract(vec3f(0.413, 0.871, 0.229) * floor(cycles + 0.5)) + 0.5;
  let w = 1.0 - abs(2.0 * fract(cycles) - 1.0);
  return Evolve(w * w * (3.0 - 2.0 * w), offsetA, offsetB);
}

fn evolveBlend(a: f32, b: f32, w: f32) -> f32 {
  return 0.5 + (a * w + b * (1.0 - w) - 0.5) / sqrt(w * w + (1.0 - w) * (1.0 - w));
}

fn remap(v: f32, a: f32, b: f32, c: f32, d: f32) -> f32 {
  return c + (v - a) / (b - a) * (d - c);
}

fn weatherAt(p: vec3f) -> vec3f {
  let q = U.uCloudMat * p;
  let atlas = weatherAtlasSample(uCloudTex, q);
  var c = atlas.r;
  if (U.uSynoptic > 0.5) { c = synopticCoverage(c, 0.42); }
  let ev = evolvePhase(U.uEvolve);
  let breakup = evolveBlend(
    textureSampleLevel(uNoise, sNoise, q / 93000.0 + ev.offsetA, 0.0).b,
    textureSampleLevel(uNoise, sNoise, q / 93000.0 + ev.offsetB, 0.0).b,
    ev.w
  );
  c = sat(c * 1.15 + (breakup - 0.5) * 0.8 * (1.0 - 0.6 * c) - 0.07);
  let regime = textureSampleLevel(uNoise, sNoise, q.yzx / 310000.0 + 0.61, 0.0).b;
  return vec3f(sat(c * mix(0.75, 1.25, smoothstep(0.34, 0.66, regime))), liftAt(p), atlas.b);
}

var<private> gFarSmall: f32 = 0.0;
var<private> gFarWide: f32 = 0.0;
var<private> gFootprint: f32 = 0.0;
var<private> gStepFilter: f32 = 0.0;
var<private> gSheet: f32 = 0.0;
fn noiseLod(period: f32) -> f32 { return log2(max(max(gFootprint, gStepFilter) * 32.0 / period, 1.0)); }
var<private> gCrown: f32 = 0.0;
var<private> gStrat: f32 = 0.0;

fn cloudSpace(p: vec3f) -> vec3f {
  let q = U.uCloudMat * p;
  let warp = textureSampleLevel(uNoise, sNoise, q / 240000.0 + 0.13, 0.0).rgb - 0.5;
  let up = q / length(q);
  return q + (warp - up * dot(warp, up)) * U.uWarp;
}

fn topBase(thick: f32) -> f32 { return mix(0.21, 0.46, smoothstep(0.3, 0.72, thick)); }
fn towerTop(wide: f32, thick: f32) -> f32 { return 0.52 * smoothstep(0.55, 0.8, wide) * smoothstep(0.4, 0.74, thick); }

fn cloudCeiling(p: vec3f, lift: f32) -> f32 {
  let q = cloudSpace(p);
  let wide = textureSampleLevel(uNoise, sNoise, q.yzx / 63000.0 + 0.5, noiseLod(63000.0)).r;
  let thick = textureSampleLevel(uNoise, sNoise, q.zxy / 149000.0 + 0.37, noiseLod(149000.0)).b;
  return U.uShellBase + lift + (topBase(thick) + towerTop(wide, thick)) * U.uShellDepth;
}

fn cloudDensity(p: vec3f, cover: f32, lod: i32, near: f32, lift: f32) -> f32 {
  let h = (length(p) - U.uShellBase - lift) / U.uShellDepth;
  if (h < 0.0 || h > 1.0) { return 0.0; }
  let cov = cover;
  if (cov < 0.02) { return 0.0; }
  let q = cloudSpace(p);
  var base = textureSampleLevel(uNoise, sNoise, q / 27000.0, noiseLod(27000.0)).r;
  let wide = textureSampleLevel(uNoise, sNoise, q.yzx / 63000.0 + 0.5, noiseLod(63000.0)).r;
  let thick = textureSampleLevel(uNoise, sNoise, q.zxy / 149000.0 + 0.37, noiseLod(149000.0)).b;
  let fine = select(0.0, 1.0 - gFarSmall, lod > 0);
  var small: f32 = 0.5;
  var spread: f32 = 0.108;
  if (lod > 0) {
    let s = evolvePhase(U.uEvolve * 1.5 + 0.3);
    small = evolveBlend(
      textureSampleLevel(uNoise, sNoise, q.zxy / 8300.0 + 0.29 + s.offsetA, noiseLod(8300.0)).r,
      textureSampleLevel(uNoise, sNoise, q.zxy / 8300.0 + 0.29 + s.offsetB, noiseLod(8300.0)).r,
      s.w
    );
    let nearField = base * 0.46 + wide * 0.2 + small * 0.34;
    let midField = base * 0.7 + wide * 0.3;
    base = mix(mix(midField, nearField, fine), base * 0.35 + wide * 0.65, gFarWide);
    spread = mix(mix(0.110, 0.088, fine), 0.108, gFarWide);
  } else {
    base = base * 0.35 + wide * 0.65;
  }
  // Coverage is an area: threshold the field's rank (see cloudFieldGLSL).
  let rank = 1.0 / (1.0 + exp(-1.702 * (base - 0.505) / spread));
  let sheetBlend = smoothstep(1700.0, 4800.0, gSheet);
  base = mix(base, 0.6, sheetBlend);
  base = sat((base - 0.22) / 0.6);
  var top = topBase(thick) * mix(0.5, 1.0, base * base);
  top += towerTop(wide, thick) * smoothstep(0.35, 0.7, base);
  if (fine > 0.0) {
    top *= 1.0 - fine * (0.22 * (1.0 - small) + 0.12 * (1.0 - textureSampleLevel(uNoise, sNoise, q / 7300.0, noiseLod(7300.0)).g));
  }
  let strat = smoothstep(0.3, 0.6, gStrat);
  top *= mix(1.0, 0.4, strat);
  gCrown = top;
  let stepSoft = smoothstep(130.0, 620.0, gStepFilter);
  let baseRamp = mix(0.05, 0.16, stepSoft) * mix(1.0, 0.4, strat);
  // Original GLSL passes edge0=top > edge1=top*mix(0.45,0.74,fine); use glslSmoothstep.
  let profile = smoothstep(0.0, baseRamp, h) * glslSmoothstep(top, top * mix(0.45, 0.74, fine), h);
  let opening = mix(cov, min(0.172 + cov * (0.310 + cov * (2.571 - 1.604 * cov)), 1.25), fine);
  let cut = 1.0 - opening;
  var d = sat((rank * profile - max(cut, cut * profile)) / opening);
  d = mix(d, 0.5 * cov * profile, sheetBlend);
  if (d <= 0.0) { return 0.0; }
  if (fine > 0.0) {
    var e = (1.0 - textureSampleLevel(uNoise, sNoise, q / 7300.0, noiseLod(7300.0)).g) * 0.34 * (1.0 - d);
    if (lod > 1) {
      e += (1.0 - textureSampleLevel(uNoise, sNoise, q.zxy / 1900.0 + 0.13, noiseLod(1900.0)).g) * 0.26 * near * (1.0 - d);
      e += (1.0 - textureSampleLevel(uNoise, sNoise, q.yzx / 640.0 + 0.71, noiseLod(640.0)).g) * U.uBillow * near * near * (1.0 - d);
    }
    e = min(e * fine, 0.9);
    d = sat((d - e) / (1.0 - e));
  }
  let sharpFootprint = mix(U.uSharp, 2.2, smoothstep(250.0, 2400.0, gFootprint));
  let sharpStep = mix(U.uSharp, 1.38, stepSoft);
  let sharp = min(sharpFootprint, sharpStep);
  let haze = U.uHaze * (sharp - 1.0) / max(U.uSharp - 1.0, 1e-3);
  return pow(sat((d - haze) * sharp), 1.15) * cov * 1.3 * mix(1.0, 1.4, strat);
}
`;

export const shadowLookupWGSL = /* wgsl */`
fn cloudShadowAt(p: vec3f) -> f32 {
  let uv = (vec2f(dot(p, U.uShadowX), dot(p, U.uShadowY)) - U.uShadowCenter) / U.uShadowExtent * 0.5 + 0.5;
  let edge = smoothstep(vec2f(0.0), vec2f(0.06), uv) * smoothstep(vec2f(0.0), vec2f(0.06), 1.0 - uv);
  return mix(1.0, textureSampleLevel(tShadow, sShadow, uv, 0.0).r, edge.x * edge.y);
}

fn cloudSurfaceShadowAt(p: vec3f, up: vec3f, rd: vec3f, distance: f32, pixelAngle: f32) -> f32 {
  let uv = (vec2f(dot(p, U.uShadowX), dot(p, U.uShadowY)) - U.uShadowCenter) / U.uShadowExtent * 0.5 + 0.5;
  let edge = smoothstep(vec2f(0.0), vec2f(0.06), uv) * smoothstep(vec2f(0.0), vec2f(0.06), 1.0 - uv);
  let shadowTexel = U.uShadowExtent / 512.0;
  let crossWidth = distance * pixelAngle;
  let ndotv = max(abs(dot(rd, up)), 0.06);
  let tangent = rd - up * dot(rd, up);
  let tLen = length(tangent);
  let majorDir = select(U.uShadowX, tangent / tLen, tLen > 1e-5);
  let majorSpanUv = vec2f(dot(majorDir, U.uShadowX), dot(majorDir, U.uShadowY)) * ((crossWidth / ndotv) / (2.0 * U.uShadowExtent));
  let minorTexels = crossWidth / shadowTexel;
  let majorTexels = length(majorSpanUv) * 1024.0;
  let lod = log2(max(max(minorTexels, majorTexels * 0.5), 1.0));
  let stepUv = majorSpanUv * 0.25;
  let s = 0.5 * (
    textureSampleLevel(tShadow, sShadow, uv - stepUv, lod).r
    + textureSampleLevel(tShadow, sShadow, uv + stepUv, lod).r
  );
  return mix(1.0, s, edge.x * edge.y);
}

fn cloudCastTau(p: vec3f, sun: vec3f) -> f32 {
  let uv = (vec2f(dot(p, U.uShadowX), dot(p, U.uShadowY)) - U.uShadowCenter) / U.uShadowExtent * 0.5 + 0.5;
  let edge = smoothstep(vec2f(0.0), vec2f(0.06), uv) * smoothstep(vec2f(0.0), vec2f(0.06), 1.0 - uv);
  let map = textureSampleLevel(tShadow, sShadow, uv, 0.0).rgb;
  if (map.r > 0.985) { return 0.0; }
  let along = dot(p, sun);
  let origin = p - sun * along;
  let top = shellHits(origin, sun, U.uShellTop);
  let base = shellHits(origin, sun, U.uShellBase);
  let s0 = select(top.x, base.y, base.y > base.x);
  let s1 = top.y;
  let depth = sat((s1 - along) / max(s1 - s0, 1.0));
  let taken = sat((depth - map.g - 0.07) / max(map.b - map.g, 0.15));
  return -log(max(map.r, 0.004)) * taken * edge.x * edge.y;
}
`;

export const frontCoverageWGSL = /* wgsl */`
fn frontCoverage(aux: vec3f, distance: f32) -> f32 {
  if (distance <= aux.x) { return 0.0; }
  return 1.0 - exp(-2.2 * (distance - aux.x) / max(aux.z - aux.x, 600.0));
}
`;
