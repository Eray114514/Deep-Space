import { giantLighting } from './giant-light.js';
import { GIANT_VORTICES, POLAR_SPIN } from './giant-weather.js';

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

// The writer packs alternate centre/shape vec4s. Expose that same span
// as one WGSL array so the driver compiles the long vortex branch once.
export function weatherMembersWGSL(layout) {
  return layout.map(([name, type]) => {
    if (name === 'uCenter0') return '  uCatalog: array<vec4f, ' + (2 * GIANT_VORTICES) + '>,';
    if (/^u(Center|Shape)\d+$/.test(name)) return '';
    return '  ' + name + ': ' + type + ',';
  }).filter(Boolean).join('\n');
}

export const weatherUniformsGLSL = 'precision highp sampler3D;\nuniform sampler3D uPattern;\n'
  + weatherLayout.map(([name, type]) =>
    'uniform ' + (type === 'f32' ? 'float' : type.slice(0, -1)) + ' ' + name + ';').join('\n');

export function weatherFunctions(gpu, { compact = false } = {}) {
  const members = gpu
    ? 'struct Circulation { offset: vec3f, state: vec4f, }\nstruct Deck { color: vec3f, height: f32, density: f32, }'
    : 'struct Circulation { vec3 offset; vec4 state; };\nstruct Deck { vec3 color; float height; float density; };';
  const sample = gpu ? 'textureSampleLevel(uPattern, uPatternSampler, q, 0.0)' : 'textureLod(uPattern, q, 0.0)';
  const code = /* glsl */`
vec4 weatherNoise(vec3 v) {
  vec3 t = fract(v);
  vec3 q = (floor(v) + t * t * (3.0 - 2.0 * t) + 0.5) / 32.0;
  return ${sample} - vec4(0.5);
}
vec3 jetTurn(vec3 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * p.x - s * p.z, p.y, s * p.x + c * p.z);
}
Circulation deflect(vec3 d, vec4 center, vec4 shape) {
  float side = dot(d, center.xyz);
  if (side < 0.75) { return Circulation(vec3(0.0), vec4(0.0)); }
  vec3 e = normalize(vec3(-center.z, 0.0, center.x));
  vec3 n = cross(e, center.xyz);
  float x = dot(d, e) / center.w;
  float y = dot(d, n) / (center.w * shape.x);
  float r = sqrt(x * x + y * y);
  if (r >= 2.25) { return Circulation(vec3(0.0), vec4(0.0)); }
  float weight = (1.0 - smoothstep(0.7, 1.8, r)) * shape.w;
  float eye = 1.0 - smoothstep(0.15, 0.66, r);
  float crest = smoothstep(0.27, 0.73, r);
  float delta = weight * (0.0045 * crest - 0.005 * eye);
  // Differential rotation winds the incoming band into the vortex. The
  // companion wave trails downwind and tapers out before the next lane.
  float bend = (1.0 - smoothstep(0.18, 2.25, r)) * shape.w;
  vec3 shear = weatherNoise(d * 27.0 + vec3(uSeed, uDrift.w, uDrift.z)).rgb;
  float arm = 0.22 * sin(shape.z + x * 2.2 + y * 3.2)
    + 0.25 * shear.x + 0.13 * sin(4.0 * y + 3.5 * x + 3.4 * shear.y);
  // A pair of satellite vortices rolls up on the flanks, at a scale
  // set by the parent. They perturb the pigment, not the tracked eye.
  float rx = x - 1.36 - 0.14 * sin(shape.z);
  float ry = (y + 0.44 * shape.y + 0.23 * cos(shape.z)) * shape.x;
  float sx = x + 1.12 + 0.17 * sin(shape.z);
  float sy = (y - 0.67 * shape.y + 0.16 * sin(shape.z)) * shape.x;
  float spin = 4.7 * shape.y * shape.w;
  float tail = spin * exp(-15.0 * (rx * rx + ry * ry));
  float head = -spin * exp(-24.0 * (sx * sx + sy * sy));
  float ripple = (1.0 - smoothstep(1.7, 2.25, r));
  float dx = rx * (cos(tail) - 1.0) - ry * sin(tail) + sx * (cos(head) - 1.0) - sy * sin(head);
  float dy = ry * (cos(tail) - 1.0) + rx * sin(tail) + sy * (cos(head) - 1.0) + sx * sin(head);
  x += dx * ripple;
  y += dy * ripple / shape.x;
  // The ice giants have an elongated dark opening with high cloud on
  // its windward edge. Less winding leaves the opening exposed.
  float turn = mix(3.84, 2.43, uIce) + 0.56 * sin(shape.z);
  float angle = shape.y * bend * (turn / (0.54 + length(vec2(x, y))) + arm);
  float u = cos(angle) * x - sin(angle) * y;
  float v = sin(angle) * x + cos(angle) * y;
  float spiral = mix(u + 0.47 * v, -shape.y * y + 0.32 * u, uIce) / max(0.14, r);
  float wake = bend * 0.21 * sin(x * 5.3 - shape.z + y * 1.8) * smoothstep(0.36, 1.6, r);
  vec3 offset = (e * (u - x + dx * ripple) + n * ((v - y + wake) * shape.x + dy * ripple)) * center.w;
  return Circulation(offset, vec4(delta, weight * eye, weight, weight * spiral));
}
// Follow a pair of oblique wave trains on the surface. The surface
// curl of the stream function is tangent everywhere, even at the poles.
vec3 jetVelocity(vec3 p, float scale, vec3 origin) {
  vec3 q = p * scale + origin;
  vec3 g = sin(q * 1.17 + q.yzx * 0.76 + origin.zxy);
  vec3 h = sin(q * 0.72 - q.zxy * 1.23 + origin.yzx);
  vec3 detail = sin(q.zxy * 2.197 - q.yzx * 0.961 + q.xyz * 1.571 + origin);
  vec3 gradient = sin(q) + 0.52 * (g * 1.17 + g.zxy * 0.76) + 0.45 * (h * 0.72 - h.yzx * 1.23)
    + 0.022 * (detail.yzx * 2.197 - detail.zxy * 0.961 + detail * 1.571);
  return cross(p, gradient);
}
vec4 advectJet(vec3 d, float scale, vec3 origin, float strength) {
  vec3 p = d;
  float dt = strength / scale;
  vec3 fog = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec3 v = jetVelocity(p, scale, origin);
    vec3 mid = normalize(p + v * (0.5 * dt));
    // Integrate high cloud carried along the same streamline. This
    // produces streaks inside the troughs, not just at colour contours.
    fog += weatherNoise(mid * 129.6 + origin.yzx).rgb;
    p = normalize(p + dt * jetVelocity(mid, scale, origin));
  }
  return vec4(p, dot(fog, vec3(0.15, 0.07, -0.117)));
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
  float angle = ${gpu ? 'atan2' : 'atan'}(d.z, d.x);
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
  vec4 storm = ${gpu ? 'uCatalog[0]' : 'uCenter0'};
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
Deck weatherDeck(vec3 d, float pixel) {
  vec3 warp = vec3(0.0);
  vec4 storm = vec4(0.0);
  ${gpu ? 'for (var index = 0u; index < ' + GIANT_VORTICES + `u; index++) {
    let cell = deflect(d, uCatalog[index * 2u], uCatalog[index * 2u + 1u]);
    warp += cell.offset;
    storm += cell.state;
  }` : compact ? `for (int i = 0; i < uStormCount; ++i) {
    Circulation cell = deflect(d, uCenters[i], uShapes[i]);
    warp += cell.offset;
    storm += cell.state;
  }` : indices.map(i => `Circulation v${i} = deflect(d, uCenter${i}, uShape${i});
  warp += v${i}.offset;
  storm += v${i}.state;`).join('\n  ')}
  float jet = d.y * uProfile.x + 1.18 * sin(9.0 * d.y + uProfile.y) + uProfile.y;
  float pressure = 0.6 * sin(jet) + 0.4 * cos(2.17 * jet + uProfile.y);
  float polar = smoothstep(0.82, 0.995, abs(d.y));
  float wave = sin((d.x * uDrift.x + d.z * uDrift.y) * 13.0 + d.y * 18.0 + uProfile.y);
  float top = pressure * 0.0017 - 0.002 * polar + 0.0007 * wave + storm.x;
  // Coherent curls smaller than the named systems. Distort across
  // streamlines first; sampling only after winding makes smooth paint.
  vec3 key = vec3(uSeed * 4.7, uProfile.y * 2.3, uSeed);
  vec3 air = d + 0.31 * warp;
  vec3 eddies = weatherNoise(air * 16.0 + key + uDrift.zwx * 0.25).rgb;
  vec3 roll = weatherNoise(air.zxy * 34.0 + 1.56 * eddies + key.yzx).rgb;
  vec3 curls = weatherNoise(air * 84.0 + roll * 1.25 + eddies * 2.7).rgb;
  vec3 breakUp = (0.028 * eddies.yzx + 0.012 * roll.zxy + 0.0042 * curls)
    * (0.29 + 0.61 * abs(sin(jet)) + 0.46 * polar + 0.67 * storm.z);
  float jetEdge = smoothstep(0.08, 0.92, abs(cos(jet)) + 0.64 * eddies.x);
  float activeJet = clamp(0.42 + 0.60 * jetEdge + 0.45 * polar + 0.27 * storm.z, 0.0, 1.0);
  vec3 stream = normalize(d + 0.28 * breakUp);
  float polarWall = 0.0;
  float depression = 0.0;
  float satellite = 0.0;
  if (abs(d.y) > 0.96) {
    vec4 cell = polarCell(d);
    vec4 pressureBand = polarPressure(cell);
    top += 0.001 * pressureBand.x;
    vec3 delta = vec3(cell.x, 0.0, cell.y) + 0.85 * breakUp + 0.0039 * curls;
    float r = length(delta.xz) / cell.z;
    float reach = 1.0 - smoothstep(0.52, 1.0, length(cell.xy) / cell.z);
    float asymmetry = 0.89 + 0.56 * eddies.y + 0.11 * roll.b;
    float turn = cell.w * (5.7 * asymmetry) * reach / (1.0 + 3.7 * r * r);
    // The eye rotates more slowly. Entrained white ribbons wrap
    // around its edge and taper into the central depression.
    float slow = 1.0 - smoothstep(0.0, 0.63, r);
    vec3 wound = jetTurn(delta, turn * (1.0 - 0.51 * slow));
    stream = normalize(stream + wound - delta);
    polarWall = pressureBand.z;
    depression = pressureBand.y;
    satellite = reach * abs(cell.w);
  }
  float tilt = (0.014 + 0.025 * eddies.y) * sin(jet + 0.39 * eddies.x);
  float circulation = smoothstep(-0.2, 0.53, 0.73 * eddies.x + 0.42 * eddies.y + 0.26 * pressure + 0.28 * polar);
  // Shear is concentrated at the boundary between two jets. Broad
  // quieter reaches separate the rolls so entire temperate zones
  // do not acquire the same crumpled texture as a cyclone wall.
  float temperate = (1.0 - polar) * (1.0 - clamp(storm.z + storm.y, 0.0, 1.0));
  float calm = temperate * (1.0 - 0.62 * jetEdge) * (1.0 - 0.79 * circulation);
  float shearPower = 1.0 - 0.42 * calm;
  float strain = shearPower * (0.37 + 0.69 * activeJet) * (1.0 - 0.63 * storm.z) * (1.0 - 0.52 * satellite);
  vec3 gust = normalize(jetTurn(stream, tilt) + 0.0038 * roll);
  vec3 gustVelocity = jetVelocity(gust, 201.0, key.zxy + 0.21 * uDrift.yzw);
  vec3 fineWind = normalize(gust + 0.0021 * shearPower * jetVelocity(gust + 0.0013 * gustVelocity, 201.0, key.zxy + 0.21 * uDrift.yzw));
  vec4 spiral = advectJet(fineWind, 71.8, key.yzx + 0.29 * uDrift.zxy,
    (0.241 + 0.189 * circulation) * strain);
  float shearCloud = shearPower * spiral.w * (0.52 + 0.32 * circulation) * (1.0 - 0.87 * min(1.0, storm.z));
  // Stretch the rolled fronts with latitude-dependent counterflow.
  // Advect cloud tracers through the roll before laying down fine wisps.
  float advected = spiral.y * uProfile.x + 1.18 * sin(9.0 * spiral.y + uProfile.y) + uProfile.y;
  vec3 flow = normalize(jetTurn(spiral.xyz, -tilt + 0.038 * sin(advected + 0.29 * eddies.x) * strain)
    + warp + 0.04 * breakUp);
  float polarDist = length(d.xz);
  // Only a subset of seeds produce a polygonal jet. The sixth harmonic
  // vanishes at the pole, so there is no longitude singularity.
  float a = d.x * (d.x * d.x - 3.0 * d.z * d.z);
  float six = 2.0 * a * a / max(0.000001, pow(polarDist, 6.0)) - 1.0;
  float polygon = uProfile.w * six * smoothstep(0.10, 0.22, polarDist) * max(0.0, sign(d.y));
  float cap = mix(length(flow.xz), polarDist + 0.008 * eddies.x, 0.86) + polygon * 0.017;
  float rollup = 1.0 - smoothstep(0.068, 0.56, cap);
  flow = jetTurn(flow, rollup * (2.1 + 0.38 * uDrift.w) + 0.74 * exp(-31.0 * cap * cap));
  // Counter-moving lanes use independent periodic coordinates. They never
  // accumulate shear across a time jump or wrap the meridian.
  vec3 left = vec3(dot(flow.xz, uDrift.xy), flow.y, dot(flow.xz, vec2(-uDrift.y, uDrift.x)));
  vec3 right = vec3(dot(flow.xz, vec2(uDrift.x, -uDrift.y)), flow.y, dot(flow.xz, uDrift.yx));
  float lane = smoothstep(-0.74, 0.74, cos(jet));
  vec3 stretch = mix(vec3(3.6, 14.7, 3.6), vec3(10.0), polar);
  vec3 shear = mix(weatherNoise(right * stretch + key).rgb,
    weatherNoise(left * stretch + key).rgb, lane);
  vec3 bent = flow + vec3(shear.z, shear.x, shear.y) * vec3(0.062, 0.034, 0.062);
  vec3 swirls = weatherNoise(bent * 26.0 + key.yzx + shear * 1.65).rgb;
  vec3 q = bent + swirls * 0.009;
  vec3 folds = weatherNoise(q * vec3(57.0, 101.0, 57.0) + key + 1.05 * swirls.yzx).rgb;
  float finer = 1.0 - smoothstep(0.0006, 0.004, pixel);
  float finest = 1.0 - smoothstep(0.00024, 0.0014, pixel);
  vec3 threads = weatherNoise(q.zxy * 257.0 + folds * 1.73).rgb * finer;
  float silk = weatherNoise(q * 732.0 + folds.zxy * 3.4 + threads * 1.8).r * finest;
  float lat = mix(q.y, air.y + 0.033 * eddies.y, 0.33) + 0.0030 * folds.r + 0.0011 * threads.b;
  float belt = lat * uProfile.x + 1.18 * sin(9.0 * lat + uProfile.y) + uProfile.y;
  float broad = 0.76 * sin(belt) + 0.32 * cos(belt * 2.17 + uProfile.y) + 0.83 * pressure;
  float wisps = 0.5 * sin(lat * 147.0 + uSeed + 2.1 * broad)
    + 0.25 * sin(lat * 419.0 + swirls.z * 1.8) * finer;
  float polarJet = sin(56.0 * cap + 1.9 * shear.b + swirls.y + 0.75 * eddies.x);
  float poleEye = 1.0 - smoothstep(0.018, 0.091, cap);
  float poleLane = (1.0 - smoothstep(0.02, 0.19, cap)) * cos(126.0 * cap + 0.8 * folds.y);
  float weather = mix(broad + wisps * 0.56, 0.49 * polarJet - 0.25 - 0.12 * poleEye + 0.12 * poleLane, polar);
  float eddy = 0.68 * shear.y + 0.44 * swirls.x + 0.24 * folds.y + 0.17 * threads.g + 0.09 * silk;
  float eye = clamp(storm.y, 0.0, 1.0);
  float collar = clamp(storm.z - storm.y, 0.0, 1.0);
  float turbulence = 0.47 * eddies.r + 0.36 * roll.z + 0.29 * curls.b;
  // Parallel streaks are contours of the advected tracer, so a dark
  // channel and the pale ammonia shelf above it share their curvature.
  vec3 tracer = weatherNoise(flow * vec3(8.9, 23.0, 8.9) + key.zxy + 0.14 * shear).rgb;
  vec3 drift = normalize(flow + 0.0071 * shear + 0.0024 * swirls);
  vec3 strands = weatherNoise(drift * vec3(23.0, 120.0, 23.0) + key.yzx + 0.55 * shear).rgb;
  vec3 streams = weatherNoise(drift.zxy * vec3(66.0, 66.0, 415.0) + key + 0.63 * strands).rgb;
  float sediment = 0.52 * strands.r + 0.41 * strands.b + 0.29 * streams.b + 0.12 * finer * silk;
  float level = 0.61 * tracer.x + 0.32 * tracer.y + 0.23 * shear.z
    + 0.075 * swirls.y + 0.028 * folds.b + 0.018 * threads.b + 0.13 * sediment + 0.066 * roll.y + 0.051 * curls.b + 0.27 * shearCloud;
  float boundary = 1.0 - smoothstep(0.0, 0.25, abs(level + 0.056 + 0.077 * strands.z));
  float filament = finer * (0.76 * folds.y + 0.42 * tracer.y + 0.56 * threads.z) + 0.62 * silk;
  float mixBand = smoothstep(-1.28, 1.16, weather + 0.86 * eddy + 0.51 * turbulence + 2.4 * level);
  float plumes = smoothstep(0.27, 0.69, eddy + wisps * 0.2 + collar * (0.29 + 0.27 * storm.w));
  // Detached, wind-stretched high cloud, with breaks along each jet.
  // Local roughness is not wound through the full angle of the large vortex.
  vec3 plait = weatherNoise((air + breakUp * 0.5) * vec3(85.0, 213.0, 85.0) + 1.57 * curls).rgb;
  vec3 fleck = weatherNoise(air * 455.0 + 1.15 * plait + 3.2 * curls + 2.0 * roll).rgb * finer;
  float windward = smoothstep(-0.2, 0.72, storm.w + 0.38 * roll.x);
  float source = 0.35 * swirls.z + wisps * 0.77 + 0.42 * eddy + collar * (0.41 * windward - 0.21);
  float wispy = smoothstep(0.18, 0.96, source + 0.37 * roll.x + 0.38 * plait.x + 0.32 * fleck.g);
  float cirrus = wispy * smoothstep(-0.2, 0.62, 0.43 * folds.g + 0.51 * turbulence
    + 0.61 * curls.r + 0.38 * fleck.b + 0.29 * collar + 0.14);
  float towers = smoothstep(0.31, 0.71, plait.b + 0.45 * fleck.g + 0.34 * curls.b + 0.14 * collar);
  vec3 umber = mix(vec3(0.153, 0.079, 0.036), vec3(0.28, 0.111, 0.057), uProfile.z);
  vec3 ochre = mix(umber, vec3(0.90, 0.811, 0.623), mixBand);
  vec3 haze = mix(vec3(0.057, 0.19, 0.35), vec3(0.092, 0.32, 0.48), mixBand);
  haze = mix(haze, vec3(0.086, 0.44, 0.49), uProfile.z * 0.46);
  vec3 cloud = mix(ochre, haze, uIce) * (1.0 - 0.36 * polar);
  vec3 heart = mix(vec3(0.56, 0.142, 0.061), vec3(0.011, 0.039, 0.115), uIce);
  float cold = smoothstep(0.0, 0.88, 0.42 * weather - shear.x + roll.y - 0.52 * eddy);
  cloud = mix(cloud, vec3(0.107, 0.170, 0.192), cold * 0.62 * (1.0 - uIce));
  cloud = mix(cloud, heart, clamp((eye * (0.86 + 0.28 * turbulence)
    + (0.19 + eddy * 0.26) * collar) * (1.0 - 0.67 * polar), 0.0, 1.0));
  float channel = (0.61 + 0.39 * activeJet) * (1.0 - 0.66 * eye);
  float abyss = smoothstep(-0.036, 0.41, -level - 0.096 * eddy - 0.13 * turbulence + 0.047 * shear.z - 0.061 * weather) * channel;
  vec3 deepTint = mix(mix(vec3(0.019, 0.033, 0.050), vec3(0.046, 0.084, 0.090), activeJet), vec3(0.014, 0.054, 0.13), uIce);
  cloud = mix(cloud, deepTint, 0.96 * abyss);
  float lip = smoothstep(-0.17, 0.15, level) * boundary
    * smoothstep(-0.39, 0.47, 0.86 * tracer.z + 0.36 * eddy + 0.61 * strands.r + 0.33 * folds.b);
  cloud = mix(cloud, vec3(1.0, 0.948, 0.82), lip * channel * (0.50 - 0.29 * uIce));
  float ammonia = smoothstep(0.145, 0.59, sediment + 0.14 * weather + 0.16 * swirls.r);
  cloud = mix(cloud, vec3(0.98, 0.98, 0.95), ammonia * (0.42 - 0.27 * uIce) * (1.0 - 0.49 * eye));
  float streamer = smoothstep(0.064, 0.49, shearCloud + 0.055 * filament + 0.056 * curls.b);
  cloud = mix(cloud, vec3(1.0, 0.98, 0.87), streamer * channel * 0.72);
  float anvils = smoothstep(0.14, 0.59, roll.g + 0.58 * plait.x + 0.53 * fleck.b + 0.12 * eddy);
  float high = mix(plumes * 0.32, cirrus * 0.68 + plumes * 0.09
    + 0.45 * anvils * windward * collar, uIce) * (1.0 - eye);
  high += towers * (0.16 + 0.46 * plumes + 0.17 * eye) * (1.0 - uIce * 0.62);
  high = min(1.0, high);
  cloud = mix(cloud, vec3(0.95, 0.93, 0.87), high);
  vec3 filaments = weatherNoise(q.yzx * 368.0 + threads.yzx * 1.26 + 2.8 * folds.zxy).rgb;
  float bright = smoothstep(0.08, 0.70, turbulence + 0.49 * shear.r + 0.13 * storm.w);
  float thread = finer * (0.14 * filaments.g + 0.09 * silk) * bright;
  cloud += vec3(0.22, 0.235, 0.25) * bright * (0.5 + curls.r) * (1.0 - uIce * 0.77);
  float light = max(0.23, 0.84 + (0.61 - 0.34 * uIce) * eddy + 0.18 * storm.w
    + 0.12 * collar + (0.41 - 0.2 * uIce) * turbulence + thread - poleEye * 0.15 + 0.12 * poleLane
    + (0.10 + 0.16 * storm.z) * (plait.g + fleck.r * 0.88));
  // Pale upper banks ride over the eye on one flank, with flecks
  // of bright, unsheared cloud punching through the incoming jet.
  float shelf = smoothstep(-0.15, 0.56, 0.64 * eddy + 0.44 * shearCloud + 0.81 * tracer.z + 0.24 * polarWall + 0.23 * depression);
  float collarWave = smoothstep(-0.23, 0.55, tracer.y + folds.z + shearCloud + 0.24 * swirls.r);
  vec3 iceTop = mix(vec3(0.76, 0.69, 0.51), vec3(0.53, 0.78, 0.91), uIce);
  vec3 jetFrost = mix(vec3(0.22, 0.32, 0.28), vec3(0.16, 0.38, 0.45), uIce);
  cloud = mix(cloud, jetFrost, polar * (0.32 + 0.24 * polarWall));
  cloud = mix(cloud, iceTop, (0.68 * shelf + 0.25 * collarWave) * satellite);
  float suspended = smoothstep(-0.2, 0.37, roll.x * 0.48 + 0.63 * shearCloud + 0.38 * plait.g + 0.18 * curls.r);
  cloud = mix(cloud, mix(jetFrost, iceTop, suspended), (0.25 + 0.49 * suspended) * depression);
  cloud += 0.43 * satellite * (0.57 + plait.y) * smoothstep(0.18, 0.48, plait.b + 0.47 * fleck.g) * iceTop;
  light += 0.41 * suspended * depression + 0.26 * satellite * (plait.g + fleck.b);
  light *= 1.0 + 0.07 * polarWall + 0.29 * collarWave * satellite + polar * (0.09 + 0.36 * shearCloud);
  float height = top + 0.0013 * eddy + 0.002 * high + 0.0007 * plait.r;
  float coverage = clamp(0.74 + 0.14 * pressure + 0.21 * min(1.0, storm.z) - 0.53 * eye, 0.0, 1.0);
  float density = 0.52 + coverage * 0.64 - 0.36 * eye + 0.42 * high;
  float filigree = 0.36 * plait.z + 0.45 * fleck.g + 0.28 * curls.b;
  light *= 1.0 + (0.32 * collar + 0.31 * eye) * filigree * (1.0 - 0.64 * uIce);
  light *= 1.0 + channel * (0.18 * filament - 0.08 * boundary + 0.11 * tracer.y
    + 0.36 * sediment + 0.081 * streams.x + 0.74 * shearCloud);
  // A high, wind-stretched cap can eclipse pigment downstream. Both
  // samples follow the same folded coordinates as the upper plumes.
  vec3 toward = ${compact ? 'vec3(0.0)' : 'uSunA - d * dot(uSunA, d)'};
  vec3 crest = weatherNoise((air + breakUp * 0.5 + toward * 0.0043) * vec3(85.0, 213.0, 85.0) + 1.57 * curls).rgb;
  float shadow = smoothstep(0.27, 0.66, crest.b + 0.24 * fleck.g + 0.27 * curls.b + 0.15 * collar);
  light *= 1.0 + finer * (0.51 * towers - 0.43 * shadow) * (1.0 - 0.28 * uIce);
  // A high sheet of ammonia ice mutes returns from deeper layers.
  cloud = mix(cloud, mix(ochre, haze, uIce), 0.22 * calm);
  light = mix(light, 0.92, 0.33 * calm);
  if (uIce > 0.5) {
    // Deeper clouds are blue through the absorbing column. The
    // windward collar, pole and white companion clouds rise above it.
    float latWave = d.y + 0.002 * folds.b + 0.014 * eddies.x + 0.017 * shear.x;
    float laneLight = sin(latWave * 88.0 + uProfile.y) + 0.55 * sin(latWave * 195.0 + 1.21 * shear.x);
    float beltLight = 0.49 + 0.24 * pressure + 0.089 * laneLight + 0.17 * shearCloud + 0.1 * eddy;
    vec3 clear = mix(vec3(0.018, 0.065, 0.216), vec3(0.068, 0.222, 0.525), beltLight);
    clear += vec3(0.022, 0.33, 0.14) * uProfile.z;
    float absorption = clamp(0.88 - 0.54 * polar - 0.69 * collar - 0.79 * eye, 0.0, 1.0);
    cloud = mix(cloud, clear, absorption);
    light = mix(light, 0.93, absorption);
    float outflow = smoothstep(0.12, 0.78, windward * collar + 0.32 * roll.x)
      * smoothstep(0.24, 0.68, plumes + 0.64 * anvils + 0.44 * plait.g);
    cloud = mix(cloud, vec3(0.78, 0.91, 1.0), 0.31 * outflow);
  }
  return Deck(cloud * light * 0.89, height, density);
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
  if (!gpu) return members + '\n' + code;
  return members + '\n' + code
    .replace(/^(\w+) (\w+)\((.*)\) \{/gm, (_, type, name, args) =>
      'fn ' + name + '(' + args.replace(/(\w+) (\w+)/g, '$2: $1') + ') -> ' + type + ' {')
    .replace(/\b(float|vec[234]|Circulation|Deck) (\w+) =/g, 'var $2 =')
    .replace(/int i = 0;/g, 'var i = 0;')
    .replace(/\bfloat\b/g, 'f32').replace(/\bvec([234])\b/g, 'vec$1f')
    .replace(/\bu[A-Z]\w*/g, name => name.startsWith('uPattern') ? name : 'U.' + name);
}
