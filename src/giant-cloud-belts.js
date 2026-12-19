import { GIANT_VORTICES } from './giant-weather.js';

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
  vec3 air = d + 0.43 * warp;
  vec3 eddies = weatherNoise(air * 16.0 + key + uDrift.zwx * 0.25).rgb;
  vec3 roll = weatherNoise(air.zxy * 34.0 + 1.56 * eddies + key.yzx).rgb;
  vec3 curls = weatherNoise(air * 84.0 + roll * 1.25 + eddies * 2.7).rgb;
  vec3 breakUp = (0.028 * eddies.yzx + 0.012 * roll.zxy + 0.0042 * curls)
    * (0.29 + 0.61 * abs(sin(jet)) + 0.46 * polar + 0.67 * storm.z);
  vec3 flow = normalize(d + warp + breakUp);
  float polarDist = length(flow.xz);
  // Only a subset of seeds produce a polygonal jet. The sixth harmonic
  // vanishes at the pole, so there is no longitude singularity.
  float a = flow.x * (flow.x * flow.x - 3.0 * flow.z * flow.z);
  float six = 2.0 * a * a / max(0.000001, pow(polarDist, 6.0)) - 1.0;
  float polygon = uProfile.w * six * smoothstep(0.1, 0.33, polarDist);
  float cap = polarDist + polygon * 0.012;
  float rollup = 1.0 - smoothstep(0.0, 0.56, cap);
  flow = jetTurn(flow, rollup * (2.1 + 0.38 * uDrift.w) + 1.67 * exp(-65.0 * cap * cap));
  // Counter-moving lanes use independent periodic coordinates. They never
  // accumulate shear across a time jump or wrap the meridian.
  vec3 left = vec3(dot(flow.xz, uDrift.xy), flow.y, dot(flow.xz, vec2(-uDrift.y, uDrift.x)));
  vec3 right = vec3(dot(flow.xz, vec2(uDrift.x, -uDrift.y)), flow.y, dot(flow.xz, uDrift.yx));
  float lane = smoothstep(-0.74, 0.74, cos(jet));
  vec3 stretch = mix(vec3(4.5, 14.0, 4.5), vec3(10.0), polar);
  vec3 shear = mix(weatherNoise(right * stretch + key).rgb,
    weatherNoise(left * stretch + key).rgb, lane);
  vec3 bent = flow + vec3(shear.z, shear.x, shear.y) * vec3(0.062, 0.034, 0.062);
  vec3 swirls = weatherNoise(bent * 26.0 + key.yzx + shear * 1.65).rgb;
  vec3 q = bent + swirls * 0.014;
  vec3 folds = weatherNoise(q * vec3(57.0, 101.0, 57.0) + key + 1.05 * swirls.yzx).rgb;
  float finer = 1.0 - smoothstep(0.0006, 0.004, pixel);
  float finest = 1.0 - smoothstep(0.00024, 0.0014, pixel);
  vec3 threads = weatherNoise(q.zxy * 257.0 + folds * 1.73).rgb * finer;
  float silk = weatherNoise(q * 732.0 + folds.zxy * 3.4 + threads * 1.8).r * finest;
  float lat = q.y + 0.005 * folds.r + 0.0018 * threads.b;
  float belt = lat * uProfile.x + 1.18 * sin(9.0 * lat + uProfile.y) + uProfile.y;
  float broad = sin(belt) + 0.36 * cos(belt * 2.17 + uProfile.y);
  float wisps = 0.5 * sin(lat * 147.0 + uSeed + 2.1 * broad)
    + 0.25 * sin(lat * 419.0 + swirls.z * 1.8) * finer;
  float polarJet = sin(56.0 * cap + 1.9 * shear.b + swirls.y + 0.75 * eddies.x);
  float poleEye = 1.0 - smoothstep(0.018, 0.091, cap);
  float poleLane = (1.0 - smoothstep(0.02, 0.19, cap)) * cos(126.0 * cap + 0.8 * folds.y);
  float weather = mix(broad + wisps * 0.56, 0.49 * polarJet - 0.25 - 0.73 * poleEye + 0.38 * poleLane, polar);
  float eddy = 0.58 * shear.y + 0.52 * swirls.x + 0.34 * folds.y + 0.23 * threads.g + 0.12 * silk;
  float eye = clamp(storm.y, 0.0, 1.0);
  float collar = clamp(storm.z - storm.y, 0.0, 1.0);
  float turbulence = 0.50 * eddies.r + 0.6 * roll.z + 0.45 * curls.b;
  float mixBand = smoothstep(-1.58, 1.46, weather + 1.23 * eddy + 0.89 * turbulence);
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
  vec3 umber = mix(vec3(0.32, 0.196, 0.115), vec3(0.32, 0.158, 0.098), uProfile.z);
  vec3 ochre = mix(umber, vec3(0.87, 0.76, 0.58), mixBand);
  vec3 haze = mix(vec3(0.057, 0.19, 0.35), vec3(0.092, 0.32, 0.48), mixBand);
  haze = mix(haze, vec3(0.086, 0.44, 0.49), uProfile.z * 0.46);
  vec3 cloud = mix(ochre, haze, uIce) * (1.0 - 0.36 * polar);
  vec3 heart = mix(vec3(0.56, 0.142, 0.061), vec3(0.011, 0.039, 0.115), uIce);
  float cold = smoothstep(0.0, 0.88, 0.42 * weather - shear.x + roll.y - 0.52 * eddy);
  cloud = mix(cloud, vec3(0.146, 0.193, 0.248), cold * 0.72 * (1.0 - uIce));
  cloud = mix(cloud, heart, clamp((eye * (0.86 + 0.28 * turbulence)
    + (0.19 + eddy * 0.26) * collar) * (1.0 - 0.67 * polar), 0.0, 1.0));
  float anvils = smoothstep(0.14, 0.59, roll.g + 0.58 * plait.x + 0.53 * fleck.b + 0.12 * eddy);
  float high = mix(plumes * 0.38, cirrus * 0.68 + plumes * 0.09
    + 0.45 * anvils * windward * collar, uIce) * (1.0 - eye);
  high += towers * (0.16 + 0.46 * plumes + 0.17 * eye) * (1.0 - uIce * 0.62);
  high = min(1.0, high);
  cloud = mix(cloud, vec3(0.95, 0.93, 0.87), high);
  vec3 filaments = weatherNoise(q.yzx * 368.0 + threads.yzx * 1.26 + 2.8 * folds.zxy).rgb;
  float bright = smoothstep(0.17, 0.72, turbulence + 0.49 * shear.r + 0.13 * storm.w);
  float thread = finer * (0.22 * filaments.g + 0.12 * silk) * bright;
  cloud += vec3(0.22, 0.235, 0.25) * bright * (0.5 + curls.r) * (1.0 - uIce * 0.77);
  float light = max(0.28, 0.86 + (0.61 - 0.34 * uIce) * eddy + 0.18 * storm.w
    + 0.12 * collar + (0.41 - 0.2 * uIce) * turbulence + thread - poleEye * 0.37 + 0.22 * poleLane
    + (0.08 + 0.15 * storm.z) * (plait.g + fleck.r * 0.88));
  float height = top + 0.0013 * eddy + 0.002 * high + 0.0007 * plait.r;
  float coverage = clamp(0.74 + 0.14 * pressure + 0.21 * min(1.0, storm.z) - 0.53 * eye, 0.0, 1.0);
  float density = 0.52 + coverage * 0.64 - 0.36 * eye + 0.42 * high;
  float filigree = 0.36 * plait.z + 0.45 * fleck.g + 0.28 * curls.b;
  light *= 1.0 + (0.55 * collar + 0.42 * eye) * filigree * (1.0 - 0.64 * uIce);
  return Deck(cloud * light, height, density);
}
vec3 giantLight(vec3 p, vec3 ray, vec3 sun, vec3 flux, float starAngle) {
  float mu = dot(p, sun);
  float horizon = smoothstep(-0.15, 0.32, mu);
  float dusk = 1.0 - smoothstep(-0.12, 0.24, mu);
  float forwardGlow = pow(max(dot(ray, sun), 0.0), 8.0);
  vec3 tint = mix(vec3(1.0), vec3(1.28, 0.55, 0.25), dusk);
  vec3 block = uOcculter.xyz - p;
  float along = dot(block, sun);
  float width = max(0.0001, along * starAngle);
  float shadow = 1.0;
  if (uOcculter.w > 0.0 && along > 0.0) {
    shadow = smoothstep(uOcculter.w - width, uOcculter.w + width, length(block - along * sun));
  }
  return flux * tint * horizon * ringShadowTransmission(p * uRadius, sun) * shadow
    * (0.29 + 0.79 * max(mu, 0.0) + 0.34 * forwardGlow);
}
vec3 giantSun(vec3 p, vec3 ray) {
  return giantLight(p, ray, uSunA, uFluxA, uStarSize.x) + giantLight(p, ray, uSunB, uFluxB, uStarSize.y);
}
`;
  if (!gpu) return members + '\n' + code;
  return members + '\n' + code
    .replace(/^(\w+) (\w+)\((.*)\) \{/gm, (_, type, name, args) =>
      'fn ' + name + '(' + args.replace(/(\w+) (\w+)/g, '$2: $1') + ') -> ' + type + ' {')
    .replace(/\b(float|vec[234]|Circulation|Deck) (\w+) =/g, 'var $2 =')
    .replace(/\bfloat\b/g, 'f32').replace(/\bvec([234])\b/g, 'vec$1f')
    .replace(/\bu[A-Z]\w*/g, name => name.startsWith('uPattern') ? name : 'U.' + name);
}
