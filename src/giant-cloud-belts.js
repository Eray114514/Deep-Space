import { giantLighting } from './giant-light.js';
import { GIANT_VORTICES, POLAR_SPIN } from './giant-weather.js';
import { atlasLayout, deckWGSL } from './webgpu/world/materials/giant-deck-wgsl.js';

// A shared pressure surface. The far disk shades it directly, the local
// integrator uses its pigment, height and opacity throughout a cloud column.
const indices = Array.from({ length: GIANT_VORTICES }, (_, i) => i);

export const weatherLayout = [
  ['uEye', 'vec3f'], ['uRadius', 'f32'], ['uSunA', 'vec3f'], ['uIce', 'f32'],
  ['uSunB', 'vec3f'], ['uSeed', 'f32'], ['uFluxA', 'vec3f'], ['uPhase', 'f32'],
  ['uFluxB', 'vec3f'], ['uAppear', 'f32'], ['uProfile', 'vec4f'], ['uDrift', 'vec4f'],
  ['uOcculter', 'vec4f'], ['uStarSize', 'vec2f'],
  ...indices.flatMap(i => [['uCenter' + i, 'vec4f'], ['uShape' + i, 'vec4f']]),
];
export const deckLayout = [...weatherLayout, ...atlasLayout, ['uLooks', `array<vec4f, ${GIANT_VORTICES}>`]];

// The writer packs alternate centre/shape vec4s. Expose that same span
// as one WGSL array so the driver compiles the long vortex branch once.
export function weatherMembersWGSL(layout) {
  return layout.map(([name, type]) => {
    if (name === 'uCenter0') return '  uCatalog: array<vec4f, ' + (2 * GIANT_VORTICES) + '>,';
    if (/^u(Center|Shape)\d+$/.test(name)) return '';
    return '  ' + name + ': ' + type + ',';
  }).filter(Boolean).join('\n');
}

export function weatherFunctions() {
  const code = /* glsl */`
vec4 weatherNoise(vec3 v) {
  vec3 t = fract(v);
  vec3 q = (floor(v) + t * t * (3.0 - 2.0 * t) + 0.5) / 32.0;
  return textureSampleLevel(uPattern, uPatternSampler, q, 0.0) - vec4(0.5);
}
vec3 jetTurn(vec3 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
}
// The central cyclone and the nearest member of its polar chain. The
// support of each low is contained in its own sector. There is no seam
// where the closest sector changes or at the antimeridian.
vec4 polarCell(vec3 d) {
  float r = length(d.xz);
  float pole = sign(d.y);
  if (r < 0.079) { return vec4(d.x, d.z, 0.078, pole); }
  float count = 6.0 + pole + step(0.0, sin(uProfile.y + pole));
  float sector = 6.283185307 / count;
  float phase = uProfile.y + 0.26 * uDrift.w;
  float angle = atan2(d.z, d.x);
  float center = floor((angle - phase) / sector + 0.5) * sector + phase;
  float eddy = sin(3.0 * center + uProfile.x) * cos(center - uProfile.y);
  float orbit = 0.166 + 0.014 * eddy;
  float width = orbit * min(0.45, 0.95 * sin(0.5 * sector)) * (0.90 + 0.10 * sin(center + uProfile.x));
  float speed = pole * (0.78 + 0.18 * eddy) * (1.0 - 0.88 * uProfile.w * max(pole, 0.0));
  return vec4(d.x - orbit * cos(center), d.z - orbit * sin(center), width, speed);
}
vec4 polarPressure(vec4 cell) {
  float r = length(cell.xy) / cell.z;
  float eye = 1.0 - smoothstep(0.11, 0.44, r);
  float wall = smoothstep(0.21, 0.56, r) * (1.0 - smoothstep(0.57, 0.91, r));
  float gust = cell.w * (1.0 - smoothstep(0.57, 1.0, r));
  return vec4(abs(gust) * vec3(3.2 * wall - 4.7 * eye, eye, wall), ${POLAR_SPIN} * gust);
}
// Fast high-altitude jets pull methane-ice clouds into interrupted
// ribbons. Work on the unit sphere to keep the lanes continuous at
// the antimeridian and follow them through both sides of the limb.
float iceStream(vec3 n, float blur) {
  vec4 storm = uCatalog[0];
  vec3 bend = n - storm.xyz;
  float range = length(bend) / storm.w;
  float roll = 1.0 - smoothstep(0.36, 1.66, range);
  vec3 wind = normalize(n + roll * (0.32 * bend + 0.53 * cross(storm.xyz, n)));
  vec3 air = vec3(dot(wind.xz, uDrift.xy), wind.y, dot(wind.xz, vec2(-uDrift.y, uDrift.x)));
  vec3 origin = vec3(uSeed, uProfile.y, uProfile.x);
  vec3 wave = weatherNoise(air * vec3(3.0, 9.0, 3.0) + origin).rgb;
  vec3 v = weatherNoise(air * vec3(23.0, 47.0, 23.0) + origin.yzx + wave * 2.8).rgb;
  vec3 p = weatherNoise(air * vec3(85.0, 167.0, 85.0) + v * 1.42 + origin.zxy).rgb;
  vec3 q = air + vec3(0.17, 0.052, 0.17) * wave.gbr + 0.014 * v + 0.0058 * p;
  vec3 lanes = weatherNoise(q * vec3(6.7, 53.0, 6.7) + origin.zxy).rgb;
  vec3 plume = weatherNoise(q * vec3(14.9, 154.0, 14.9) + lanes * 0.44 + origin.yzx).rgb;
  vec3 wisps = weatherNoise(q * vec3(57.0, 449.0, 57.0) + plume * 0.41 + lanes).rgb;
  float supply = smoothstep(0.14, 0.60, 0.97 * wave.r + 0.54 * lanes.b + 0.32 * lanes.g + 0.23 * v.x);
  vec3 tuft = weatherNoise(q * vec3(291.0, 620.0, 291.0) + p * 1.53 + v.yzx * 1.2 + lanes.bgr * 1.4).rgb;
  float turbulence = 0.31 * wisps.r + 0.26 * p.g + 0.24 * tuft.r;
  float core = smoothstep(0.10, 0.40, 0.45 * lanes.r + 0.86 * plume.b + 0.37 * plume.r + turbulence);
  float strands = smoothstep(0.05, 0.48, 0.48 * plume.b + wisps.g);
  return supply * (1.0 - 0.91 * roll) * (0.75 + 0.88 * p.x + 0.41 * tuft.b) * (1.0 - smoothstep(0.84, 0.98, abs(n.y)))
    * mix(core * (0.90 + 0.43 * wisps.g) + 0.41 * strands, 0.18, blur);
}
// The magnetic ovals live above the weather. Integrate both intersections
// with the luminous shell, including paths that start inside a curtain.
// In the orbital proxy only the near crossing is visible.
vec3 ovalIrradiance(vec3 p) {
  if (abs(p.y) < 0.87) { return vec3(0.0); }
  vec3 axis = sign(p.y) * vec3(cos(uProfile.y), 0.0, sin(uProfile.y));
  vec3 local = vec3(p.x, 0.0, p.z) - axis * (0.054 + 0.058 * uIce);
  float rho = length(local);
  if (rho < 0.10 || rho > 0.41) { return vec3(0.0); }
  vec3 phase = vec3(0.42 * cos(uPhase * 3.0), uSeed, 0.42 * sin(uPhase * 3.0));
  vec3 a = weatherNoise(local * (2.64 / rho) + phase).grb;
  float lane = (rho - 0.245 - 0.022 * uProfile.z - 0.083 * a.x) / 0.047;
  vec3 tint = mix(vec3(0.032, 0.086, 0.145), vec3(0.017, 0.094, 0.19), uIce);
  return tint * (0.75 + a.z) * exp(-lane * lane);
}
vec3 ovalPath(vec3 start, vec3 ray, float lo, float hi, float pixel) {
  float span = hi - lo;
  if (span <= 0.00001 || max(abs(start.y + ray.y * lo), abs(start.y + ray.y * hi)) < 0.90) { return vec3(0.0); }
  vec3 center = start + ray * (0.5 * (lo + hi));
  vec3 axis = sign(center.y) * vec3(cos(uProfile.y), 0.0, sin(uProfile.y));
  float sunlight = dot(uFluxA, vec3(0.33333)) * smoothstep(-0.15, 0.24, dot(center, uSunA))
    + dot(uFluxB, vec3(0.33333)) * smoothstep(-0.15, 0.24, dot(center, uSunB));
  float visible = 1.0 - smoothstep(0.05, 0.87, sunlight);
  if (visible < 0.0001) { return vec3(0.0); }
  // Keep the grid continuous when another interval enters the path.
  // A tangent through one side of the oval spans at most .157 R.
  // Align to the ray, not the chord length, to avoid regular bands.
  float stride = 0.00155;
  float begin = floor(lo / stride) * stride;
  vec3 emission = vec3(0.0);
  vec3 phase = vec3(0.42 * cos(uPhase * 3.0), uSeed, 0.42 * sin(uPhase * 3.0));
  for (int i = 0; i < 104; i++) {
    float travel = begin + float(i) * stride;
    if (travel > hi) { break; }
    float ds = min(travel + stride, hi) - max(travel, lo);
    vec3 p = start + ray * (max(travel, lo) + 0.5 * ds);
    float h = (length(p) - 1.013) * 83.3333;
    vec3 local = vec3(p.x, 0.0, p.z) - axis * (0.054 + 0.058 * uIce);
    float rho = length(local);
    if (rho < 0.151 || rho > 0.345) { continue; }
    vec3 n = local / rho;
    vec3 a = weatherNoise(n * 2.64 + phase).grb;
    vec3 b = weatherNoise(n * 9.18 + a * 0.67 + phase.zxy).rba;
    vec3 c = weatherNoise(n * 42.4 + b * 1.42 + phase).arb;
    float detail = 1.0 - smoothstep(0.00015, 0.00098, pixel);
    float delta = rho - 0.245 - 0.022 * uProfile.z - 0.083 * a.x - 0.023 * b.x - 0.006 * c.x;
    float baseH = 0.142 + 0.064 * c.z + 0.16 * b.y + 0.052 * a.y;
    float filterWidth = 0.60 * pixel + 0.49 * ds * (0.25 + 0.75 * abs(dot(n, ray)));
    float core = 0.0011 + 0.00067 * a.y;
    float sigma = sqrt(core * core + filterWidth * filterWidth);
    float mid = (delta - h * 0.0048) / sigma;
    float side = (delta - 0.007 - 0.013 * b.z - h * 0.0053) / sigma;
    float remote = (delta + 0.016 + 0.024 * b.x - h * 0.0038) / sigma;
    float line = (exp(-mid * mid) + 0.58 * exp(-side * side) + (0.25 + 0.47 * b.y) * exp(-remote * remote)) * core / sigma;
    float blurred = 0.013 + filterWidth;
    float arc = exp(-delta * delta / (blurred * blurred)) * 0.013 / blurred;
    float light = clamp(0.67 + 1.23 * a.z + b.y + 0.68 * c.y, 0.008, 1.62);
    float h2 = clamp((h - baseH) / (1.0 - baseH), 0.0, 1.0);
    float topH = 0.77 + 0.28 * b.x + 0.155 * c.z;
    float level = smoothstep(0.0, 0.068, h2) * (1.0 - smoothstep(0.08, topH, h2));
    vec3 base = mix(vec3(0.59, 0.09, 0.96), vec3(0.17, 0.44, 1.0), uIce);
    vec3 tint = mix(base, vec3(0.072, 0.70, 1.13), smoothstep(0.017, 0.29, h2));
    if (line > 0.0008 && detail > 0.0) {
      vec3 beam = weatherNoise(n * 205.0 + c * 1.5 + phase * 7.0).gra;
      float scatter = weatherNoise(n * 612.0 + c * 2.8 + phase * 12.0).y;
      light *= max(0.08, 1.0 + detail * (1.15 * beam.y + 0.55 * beam.z + 1.12 * scatter));
    }
    emission += tint * level * (line * light + arc * (0.02 + 0.036 * light)) * ds;
  }
  vec3 energy = emission * (visible * 54.0);
  return energy / (vec3(1.0) + energy * 0.35);
}
vec3 skyOval(vec3 start, vec3 ray, float pixel, float trans) {
  float nearT = -dot(start, ray);
  float r2 = dot(start, start) - nearT * nearT;
  float outer = sqrt(max(0.0, 1.025 * 1.025 - r2));
  float inner = sqrt(max(0.0, 1.013 * 1.013 - r2));
  vec3 light = ovalPath(start, ray, max(0.0, nearT - outer), nearT - inner, pixel);
  if (trans > 0.0001) {
    light += trans * ovalPath(start, ray, max(0.0, nearT + inner), nearT + outer, pixel);
  }
  return light;
}
vec3 deckOval(vec3 d, vec3 ray, float pixel) {
  // Back up to the entry point of the same column as the local volume.
  float cosine = min(0.0, dot(d, ray));
  vec3 start = d - ray * (sqrt(cosine * cosine + 0.052676) + cosine);
  return skyOval(start, ray, min(0.02, pixel), 0.0);
}
${giantLighting}
`;
  return deckWGSL + code
    .replace(/^(\w+) (\w+)\((.*)\) \{/gm, (_, type, name, args) =>
      'fn ' + name + '(' + args.replace(/(\w+) (\w+)/g, '$2: $1') + ') -> ' + type + ' {')
    .replace(/\b(float|vec[234]) (\w+) =/g, 'var $2 =')
    .replace(/int i = 0;/g, 'var i = 0;')
    .replace(/\bfloat\b/g, 'f32').replace(/\bvec([234])\b/g, 'vec$1f')
    .replace(/\bu[A-Z]\w*/g, name => name.startsWith('uPattern') ? name : 'U.' + name);
}
