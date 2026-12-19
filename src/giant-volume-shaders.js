// Distances in body radii. Both renderers integrate exactly the same
// intervals and sample the same periodic 3D cloud field.
export function giantFunctions(gpu) {
  function fn(result, name, args, body) {
    if (!gpu) return result + ' ' + name + '(' + args + ') {' + body + '}\n';
    const params = args.replace(/(float|vec[34]) (\w+)/g, '$2: $1');
    return 'fn ' + name + '(' + params + ') -> ' + result + ' {' + body + '}\n';
  }
  const sample = gpu ? 'textureSampleLevel(uCloud, uCloudSampler, q, 0.0)' : 'textureLod(uCloud, q, 0.0)';
  const code = fn('vec4', 'field', 'vec3 q', ' return ' + sample + '; ')
    + fn('float', 'giantTop', 'vec3 d', `
  float jets = sin(d.y * 39.0 + 1.8 * sin(d.x * 9.0 + d.z * 5.0 + uPhase) + uSeed);
  float ridge = sin(d.z * 21.0 - d.x * 7.0 + d.y * 16.0 - uPhase);
  return jets * 0.0021 + ridge * 0.0013;
`)
    + fn('vec3', 'giantLight', 'vec3 p, vec3 ray, vec3 sun, vec3 flux', `
  float mu = dot(p, sun);
  float horizon = smoothstep(-0.15, 0.32, mu);
  float dusk = 1.0 - smoothstep(-0.12, 0.24, mu);
  float forwardGlow = pow(max(dot(ray, sun), 0.0), 8.0);
  vec3 tint = mix(vec3(1.0), vec3(1.28, 0.55, 0.25), dusk);
  return flux * tint * horizon * ringShadowTransmission(p * uRadius, sun)
    * (0.32 + 0.87 * max(mu, 0.0) + 0.38 * forwardGlow);
`)
    + fn('vec3', 'interior', 'vec3 eye, vec3 ray, vec3 shift', `
  // In the opaque interior a ray samples only its local mean free path.
  // Cartesian flow remains continuous across the centre and the poles.
  float depth = 1.0 - length(eye);
  float core = smoothstep(0.65, 0.98, depth);
  float hot = smoothstep(0.18, 0.79, depth);
  vec3 base = mix(vec3(0.015, 0.022, 0.044), vec3(0.018, 0.045, 0.071), uIce);
  vec3 ember = mix(vec3(0.61, 0.136, 0.035), vec3(0.06, 0.32, 0.52), uIce);
  vec3 heat = mix(ember, vec3(1.14, 0.57, 0.21), core);
  vec3 scattered = vec3(0.0);
  float remaining = 1.0;
  for (int j = 0; j < 9; j++) {
    float t = (float(j) + 0.55) / 9.0;
    vec3 point = eye + ray * (t * (0.023 + 0.014 * t));
    vec3 flow = field(point * 9.7 + shift).gbr - vec3(0.5);
    vec3 coord = point * vec3(19.0, 42.0, 21.1) + flow * 0.38 + shift;
    vec4 billows = field(coord);
    vec3 thread = field(coord.zxy * 3.1 + billows.abr * 0.31).rgb;
    float fold = billows.a * 0.57 + billows.r * 0.32 + thread.y * 0.11;
    float window = smoothstep(0.39, 0.61, fold);
    float wisps = smoothstep(0.57, 0.77, thread.x + 0.24 * billows.b);
    float lit = (0.025 + 0.975 * window) * (0.12 + billows.g + 0.8 * wisps);
    vec3 veil = base * (0.14 + 2.6 * lit) + vec3(0.096, 0.126, 0.185) * wisps * window;
    vec3 glow = heat * (0.015 + lit * lit * (0.73 + 0.91 * core));
    float opacity = (0.09 + 0.36 * window + 0.35 * wisps) * smoothstep(0.0, 0.32, t);
    scattered += remaining * opacity * (veil + glow * hot);
    remaining *= 1.0 - opacity;
  }
  return scattered + remaining * (base * 0.5 + heat * hot * 0.08);
`)
    + fn('vec4', 'giantMedium', 'vec3 eye, vec3 ray', `
  float radius = length(eye);
  vec3 shift = vec3(uSeed, 0.025 * sin(uPhase), 0.025 * cos(uPhase));
  vec3 deepColor = vec3(0.0);
  if (radius < 0.998) {
    deepColor = interior(eye, ray, shift);
    if (radius < 0.965) { return vec4(deepColor, 1.0); }
  }
  // Clip against the outer haze and stop below the opaque bank. When
  // already immersed, never jump to the opposite side of the planet.
  float b = dot(eye, ray);
  float impact2 = dot(cross(eye, ray), cross(eye, ray));
  float disc = 1.026 * 1.026 - impact2;
  float halfChord = sqrt(max(disc, 0.0));
  float entry = max(0.0, -b - halfChord);
  float leave = -b + halfChord;
  if (disc <= 0.0 || leave <= entry) { return vec4(0.0); }
  // A hard switch at the inner tangent changes every quadrature
  // point across a single pixel. Bound the visible path continuously
  // with the entry slope and fall back to local integration in fog.
  float slope = max(0.0, -(b + entry));
  float exterior = smoothstep(0.996, 1.026, radius);
  float limit = mix(0.05, 0.062 / sqrt(0.014 + slope * slope), exterior);
  float span = min(leave - entry, limit);
  float focusT = clamp(-b - sqrt(max(0.0, 1.0 - impact2)), entry, leave);
  vec3 pole = normalize(eye + ray * focusT);
  vec3 incident = giantLight(pole, ray, uSunA, uFluxA) + giantLight(pole, ray, uSunB, uFluxB);
  vec3 hazeColor = mix(vec3(0.51, 0.59, 0.71), vec3(0.26, 0.5, 0.76), uIce);
  vec3 ochre = mix(vec3(0.46, 0.24, 0.118), vec3(0.041, 0.143, 0.34), uIce);
  vec3 chalk = mix(vec3(0.97, 0.85, 0.67), vec3(0.44, 0.76, 0.94), uIce);
  vec3 accum = vec3(0.0);
  float trans = 1.0;
  float previous = entry;
  for (int i = 0; i < 20; i++) {
    float s = (float(i) + 1.0) / 20.0;
    float endT = entry + span * s * mix(0.18 + 0.82 * s, 0.76 + 0.24 * s, exterior);
    float stepSize = endT - previous;
    float t = previous + 0.5 * stepSize;
    previous = endT;
    vec3 p = eye + ray * t;
    float r = length(p);
    vec3 d = p / max(0.1, r);
    float h = r - 1.0 - giantTop(d);
    float mist = (1.0 - smoothstep(-0.001, 0.023, h)) * 12.0;
    float column = 0.0;
    vec3 source = hazeColor * (vec3(0.011) + incident * 0.68);
    if (h < 0.014) {
      // Bank, billows and fraying edges in a body-fixed volume.
      vec4 banks = field(p * vec3(1.36, 4.0, 1.36) + shift);
      vec3 coord = p * 9.4 + (banks.abr - vec3(0.5)) * 0.13 + shift;
      vec4 rolls = field(coord);
      vec4 fine = field(coord.zxy * 3.73 + 0.17 * rolls.bra);
      vec4 eddy = field(p.yzx * 132.0 + fine.rba * 0.23 + shift);
      float detail = (eddy.a + eddy.r - 1.0) * (1.0 - smoothstep(0.02, 0.17, t));
      float relief = (banks.b - 0.5) * 0.008 + (rolls.a - 0.5) * 0.006
        + (fine.r - 0.5) * 0.003 + (fine.g - 0.5) * 0.0015 + detail * 0.003;
      float delta = h - relief;
      float cover = 1.0 - smoothstep(-0.005, 0.005, delta);
      float belt = smoothstep(0.2, 0.8, banks.a * 0.63 + 0.37 * rolls.r);
      vec3 pigment = mix(ochre, chalk, belt);
      float crest = smoothstep(-0.002, 0.005, h) * smoothstep(0.27, 0.74, fine.r);
      vec3 cloud = mix(pigment, vec3(1.0, 0.96, 0.90), crest * 0.88);
      float illumination = smoothstep(-0.026, 0.002, h) * (0.15 + 0.85 * smoothstep(-0.005, 0.003, delta));
      float shape = 0.28 + 0.37 * rolls.g + 0.56 * fine.a + 0.33 * fine.r + detail * 0.62;
      column = cover * (140.0 + 280.0 * rolls.g) + 190.0 * (1.0 - smoothstep(-0.021, -0.009, h));
      vec3 diffuse = vec3(0.009, 0.014, 0.027) * (0.68 + rolls.g)
        + cloud * incident * (illumination * shape);
      source = mix(source, diffuse, column / max(0.001, mist + column));
    }
    float absorb = 1.0 - exp(-stepSize * (mist + column));
    accum += trans * absorb * source;
    trans *= 1.0 - absorb;
    if (trans < 0.001) { trans = 0.0; break; }
  }
  float alpha = 1.0 - trans;
  vec3 color = accum / max(0.0001, alpha);
  float deep = 1.0 - smoothstep(0.965, 0.998, radius);
  return vec4(mix(color, deepColor, deep), mix(alpha, 1.0, deep));
`);
  if (!gpu) return code;
  return code.replace(/\b(float|vec[34]) (\w+) =/g, 'var $2 =')
    .replace(/\bfloat\b/g, 'f32').replace(/\bvec([34])\b/g, 'vec$1f')
    .replace(/int (\w+) = 0/g, 'var $1 = 0')
    .replace(/\bu[A-Z]\w*/g, name => name === 'uCloud' || name === 'uCloudSampler' ? name : 'U.' + name);
}
