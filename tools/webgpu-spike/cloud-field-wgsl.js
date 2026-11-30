// WGSL translation of src/cloud/weather-atlas.js (weatherAtlasGLSL) and
// src/cloud/lite-cloud-pass.js (cloudFieldGLSL), function for function and
// line for line, for the WebGPU migration spike's parity test. Nothing is
// reinterpreted: names, constants and evaluation order follow the GLSL.
//
// Bindings replace GLSL uniforms; GLSL `out` parameters become a struct.

export const cloudFieldWGSL = /* wgsl */`
struct CloudUniforms {
  cloudMat: mat3x3<f32>,
  synoptic: f32, shellBase: f32, shellTop: f32, shellDepth: f32,
  surfaceRange: f32, liftBase: f32, liftOn: f32, liftMax: f32,
  sharp: f32, haze: f32, billow: f32, lightLod: f32,
  evolve: f32, warp: f32, pad0: f32, pad1: f32,
}
@group(0) @binding(0) var<uniform> U: CloudUniforms;
@group(0) @binding(1) var uNoise: texture_3d<f32>;
@group(0) @binding(2) var uNoiseSampler: sampler;
@group(0) @binding(3) var uCloudTex: texture_2d<f32>;
@group(0) @binding(4) var uSurfaceTex: texture_2d<f32>;

// GLSL textureLod(uNoise, c, lod)
fn noiseAt(c: vec3f, lod: f32) -> vec4f { return textureSampleLevel(uNoise, uNoiseSampler, c, lod); }

// ---- weatherAtlasGLSL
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
  var u = 0.5;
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
  return mix(mix(textureLoad(atlas, vec2i(x0, y0), 0), textureLoad(atlas, vec2i(x1, y0), 0), f.x),
    mix(textureLoad(atlas, vec2i(x0, y1), 0), textureLoad(atlas, vec2i(x1, y1), 0), f.x), f.y);
}

// ---- cloudFieldGLSL
fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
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
fn remap(v: f32, a: f32, b: f32, c: f32, d: f32) -> f32 { return c + (v - a) / (b - a) * (d - c); }

fn shellHits(origin: vec3f, direction: vec3f, radius: f32) -> vec2f {
  let b = dot(origin, direction);
  let ld = length(origin - b * direction);
  var h = (radius - ld) * (radius + ld);
  if (h < 0.0) { return vec2f(-1.0); }
  h = sqrt(h);
  return vec2f(-b - h, -b + h);
}

fn liftAt(p: vec3f) -> f32 {
  if (U.liftOn <= 0.5) { return 0.0; }
  let surface = (weatherAtlasSample(uSurfaceTex, p).g * 2.0 - 1.0) * U.surfaceRange;
  return min(max(surface + 500.0 - U.liftBase, 0.0) * 0.85, U.liftMax);
}

fn weatherAt(p: vec3f) -> vec2f {
  let q = U.cloudMat * p;
  var c = weatherAtlasSample(uCloudTex, q).r;
  if (U.synoptic > 0.5) { c = synopticCoverage(c, 0.42); }
  let ev = evolvePhase(U.evolve);
  let breakup = evolveBlend(noiseAt(q / 93000.0 + ev.offsetA, 0.0).b,
    noiseAt(q / 93000.0 + ev.offsetB, 0.0).b, ev.w);
  c = sat(c * 1.15 + (breakup - 0.5) * 0.8 * (1.0 - 0.6 * c) - 0.07);
  let regime = noiseAt(q.yzx / 310000.0 + 0.61, 0.0).b;
  return vec2f(c * mix(0.42, 0.95, smoothstep(0.34, 0.66, regime)), liftAt(p));
}

var<private> gFarSmall: f32 = 0.0;
var<private> gFarWide: f32 = 0.0;
var<private> gFootprint: f32 = 0.0;
var<private> gStepFilter: f32 = 0.0;
var<private> gSheet: f32 = 0.0;
fn noiseLod(period: f32) -> f32 { return log2(max(max(gFootprint, gStepFilter) * 32.0 / period, 1.0)); }
var<private> gCrown: f32 = 0.0;

fn cloudSpace(p: vec3f) -> vec3f {
  let q = U.cloudMat * p;
  let warp = noiseAt(q / 240000.0 + 0.13, 0.0).rgb - 0.5;
  let up = q / length(q);
  return q + (warp - up * dot(warp, up)) * U.warp;
}
fn topBase(thick: f32) -> f32 { return mix(0.21, 0.46, smoothstep(0.3, 0.72, thick)); }
fn towerTop(wide: f32, thick: f32) -> f32 { return 0.52 * smoothstep(0.55, 0.8, wide) * smoothstep(0.4, 0.74, thick); }
fn cloudCeiling(p: vec3f, lift: f32) -> f32 {
  let q = cloudSpace(p);
  let wide = noiseAt(q.yzx / 63000.0 + 0.5, noiseLod(63000.0)).r;
  let thick = noiseAt(q.zxy / 149000.0 + 0.37, noiseLod(149000.0)).b;
  return U.shellBase + lift + (topBase(thick) + towerTop(wide, thick)) * U.shellDepth;
}
fn cloudDensity(p: vec3f, cover: f32, lod: i32, near: f32, lift: f32) -> f32 {
  let h = (length(p) - U.shellBase - lift) / U.shellDepth;
  if (h < 0.0 || h > 1.0) { return 0.0; }
  let cov = cover * 0.86;
  if (cov < 0.02) { return 0.0; }
  let q = cloudSpace(p);
  var base = noiseAt(q / 27000.0, noiseLod(27000.0)).r;
  let wide = noiseAt(q.yzx / 63000.0 + 0.5, noiseLod(63000.0)).r;
  let thick = noiseAt(q.zxy / 149000.0 + 0.37, noiseLod(149000.0)).b;
  var fine = 0.0;
  if (lod > 0) { fine = 1.0 - gFarSmall; }
  var small = 0.5;
  if (lod > 0) {
    let s = evolvePhase(U.evolve * 1.5 + 0.3);
    small = evolveBlend(noiseAt(q.zxy / 8300.0 + 0.29 + s.offsetA, noiseLod(8300.0)).r,
      noiseAt(q.zxy / 8300.0 + 0.29 + s.offsetB, noiseLod(8300.0)).r, s.w);
    let nearField = base * 0.46 + wide * 0.2 + small * 0.34;
    let midField = base * 0.7 + wide * 0.3;
    base = mix(mix(midField, nearField, fine), base * 0.35 + wide * 0.65, gFarWide);
  } else { base = base * 0.35 + wide * 0.65; }
  base = mix(base, 0.6, smoothstep(1700.0, 4800.0, gSheet));
  base = sat((base - 0.22) / 0.6);
  var top = topBase(thick) * mix(0.5, 1.0, base * base);
  top += towerTop(wide, thick) * smoothstep(0.35, 0.7, base);
  if (fine > 0.0) { top *= 1.0 - fine * (0.22 * (1.0 - small) + 0.12 * (1.0 - noiseAt(q / 7300.0, noiseLod(7300.0)).g)); }
  gCrown = top;
  let stepSoft = smoothstep(130.0, 620.0, gStepFilter);
  let baseRamp = mix(0.05, 0.16, stepSoft);
  let profile = smoothstep(0.0, baseRamp, h) * smoothstep(top, top * mix(0.45, 0.74, fine), h);
  var d = sat(remap(base * profile, 1.0 - cov, 1.0, 0.0, 1.0));
  if (d <= 0.0) { return 0.0; }
  if (fine > 0.0) {
    var e = (1.0 - noiseAt(q / 7300.0, noiseLod(7300.0)).g) * 0.34 * (1.0 - d);
    if (lod > 1) {
      e += (1.0 - noiseAt(q.zxy / 1900.0 + 0.13, noiseLod(1900.0)).g) * 0.26 * near * (1.0 - d);
      e += (1.0 - noiseAt(q.yzx / 640.0 + 0.71, noiseLod(640.0)).g) * U.billow * near * near * (1.0 - d);
    }
    e = min(e * fine, 0.9);
    d = sat((d - e) / (1.0 - e));
  }
  let sharpFootprint = mix(U.sharp, 2.2, smoothstep(250.0, 2400.0, gFootprint));
  let sharpStep = mix(U.sharp, 1.38, stepSoft);
  let sharp = min(sharpFootprint, sharpStep);
  let haze = U.haze * (sharp - 1.0) / max(U.sharp - 1.0, 1e-3);
  return pow(sat((d - haze) * sharp), 1.15) * cov * 1.3;
}
`;

// The parity kernel, written once in GLSL (harnessGLSL) and translated here.
export const harnessWGSL = /* wgsl */`
struct Harness { size: vec2f, pad: vec2f }
@group(0) @binding(5) var<uniform> H: Harness;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // gl_FragCoord has its origin at the bottom left.
  let uv = vec2f(pos.x, H.size.y - pos.y) / H.size;
  let lon = (uv.x - 0.5) * 0.7 + 0.3;
  let lat = (uv.y - 0.5) * 0.35 + 0.2;
  let dir = vec3f(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
  gFootprint = 0.0; gStepFilter = 0.0;
  gSheet = uv.x * 6000.0; gFarSmall = uv.y * 0.6; gFarWide = uv.y * uv.y * 0.5;
  let p0 = dir * U.shellBase;
  let w = weatherAt(p0);
  var sum = 0.0;
  for (var i = 0; i < 24; i++) {
    let h = (f32(i) + 0.5) / 24.0;
    let p = dir * (U.shellBase + w.y + h * U.shellDepth);
    sum += cloudDensity(p, w.x, i - (i / 3) * 3, 0.8, w.y);
  }
  let hit = shellHits(p0 * 0.999, dir, U.shellTop);
  return vec4f(sum / 24.0 + hit.y * 1e-9, w.x, gCrown, (cloudCeiling(p0, w.y) - U.shellBase) / U.shellDepth);
}
`;

export const harnessGLSL = /* glsl */`
uniform vec2 uSize;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float lon = (uv.x - 0.5) * 0.7 + 0.3;
  float lat = (uv.y - 0.5) * 0.35 + 0.2;
  vec3 dir = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
  gFootprint = 0.0; gStepFilter = 0.0;
  gSheet = uv.x * 6000.0; gFarSmall = uv.y * 0.6; gFarWide = uv.y * uv.y * 0.5;
  vec3 p0 = dir * uShellBase;
  vec2 w = weatherAt(p0);
  float sum = 0.0;
  for (int i = 0; i < 24; i++) {
    float h = (float(i) + 0.5) / 24.0;
    vec3 p = dir * (uShellBase + w.y + h * uShellDepth);
    sum += cloudDensity(p, w.x, i - (i / 3) * 3, 0.8, w.y);
  }
  vec2 hit = shellHits(p0 * 0.999, dir, uShellTop);
  outColor = vec4(sum / 24.0 + hit.y * 1e-9, w.x, gCrown, (cloudCeiling(p0, w.y) - uShellBase) / uShellDepth);
}
`;
