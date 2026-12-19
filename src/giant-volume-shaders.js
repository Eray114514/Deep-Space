import { GIANT_VORTICES } from './giant-weather.js';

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
    + fn('vec3', 'discharge', 'vec3 p, float grain', `
  // Irradiance falls away from a wandering channel inside the cloud.
  // Integrate with the vapour, so an opaque eddy can hide a whole flash.
  if (uFlash.w <= 0.0) { return vec3(0.0); }
  vec3 delta = (p - uFlash.xyz) * 100.0;
  vec3 axis = normalize(uFlash.xyz + vec3(0.44, 0.62, -0.32));
  float h = dot(delta, axis);
  vec3 bend = field(uFlash.xyz * 19.0 + vec3(0.22 * h, 0.0, 0.0)).rag - vec3(0.5);
  vec3 off = delta - axis * h + bend * 0.42;
  float fall = dot(off, off) + 0.042 * h * h;
  float light = (0.072 / (0.09 + 2.4 * fall) + 0.067 / (0.001 + 2.0 * fall))
    * (1.0 - smoothstep(0.22, 1.0, abs(h)));
  return vec3(0.39, 0.68, 1.18) * uFlash.w * light * clamp(0.9 + grain, 0.2, 1.6);
`)
    + fn('vec3', 'channel', 'vec3 eye, vec3 ray', `
  // The channels are much thinner than a march step. Integrate the bright
  // filament analytically, then attenuate it through the foreground gas.
  if (uFlash.w <= 0.0) { return vec3(0.0); }
  vec3 axis = normalize(uFlash.xyz + vec3(0.44, 0.62, -0.32));
  vec3 origin = (uFlash.xyz - eye) * 100.0;
  float along = dot(origin, ray);
  vec3 miss = origin - ray * along;
  if (along < -0.92 || dot(miss, miss) > 1.44) { return vec3(0.0); }
  vec3 lastPoint = origin - axis * 0.62;
  vec3 fork = origin;
  float glow = 0.0;
  float lastStrength = 0.0;
  float forkPower = 0.0;
  for (int k = 0; k < 31; k++) {
    float stepId = float(k);
    float h = (stepId - 10.0) * 0.058;
    vec3 bend = field(uFlash.xyz * 19.0 + vec3(0.22 * h, 0.0, 0.0)).rag - vec3(0.5);
    vec3 rough = field(uFlash.zxy * 93.0 + vec3(0.27, 0.41, 0.67) * stepId).gra - vec3(0.5);
    vec3 node = origin + axis * h - bend * 0.42 + 0.122 * rough;
    float strength = 1.0 - smoothstep(0.31, 0.66, abs(h));
    if (k == 9) {
      fork = node;
      forkPower = 0.47 * strength;
    }
    if (k >= 21) {
      if (k == 21) {
        lastPoint = fork;
        lastStrength = forkPower;
      }
      float branch = (stepId - 20.0) * 0.1;
      node = fork + branch * (0.29 * axis + vec3(-0.24, 0.25, 0.28)) + rough.zxy * 0.12;
      strength = forkPower * (1.0 - branch);
    }
    vec3 segment = node - lastPoint;
    vec3 side = segment - ray * dot(ray, segment);
    float f = clamp(-dot(lastPoint, side) / max(0.0000001, dot(side, side)), 0.0, 1.0);
    vec3 hit = lastPoint + segment * f;
    float range = dot(hit, ray);
    vec3 residual = hit - ray * range;
    float d2 = dot(residual, residual);
    // Compare continuous radiances, never the ID of the closest segment.
    // The branch can end in front of the main stroke without cutting a
    // polygon-shaped hole out of its halo.
    float power = mix(lastStrength, strength, f) * smoothstep(0.0, 0.12, range);
    float radiance = 3.6 / (1.0 + 202000.0 * d2) + 0.32 / (1.0 + 1620.0 * d2);
    glow = max(glow, power * radiance);
    lastPoint = node;
    lastStrength = strength;
  }
  float fade = 1.0 - smoothstep(0.92, 1.44, dot(miss, miss));
  return vec3(max(0.0, along * 0.01), glow * fade * uFlash.w * uFlash.w, 0.0);
`)
    + fn('vec3', 'interior', 'vec3 eye, vec3 ray, vec3 shift, float jitter, vec3 arc', `
  // Integrate the local visible path. Compress it as pressure rises,
  // then carry the eye through the convective core without a radial UV
  // singularity, a turn of the camera or a luminous sphere at the origin.
  float depth = 1.0 - length(eye);
  float dense = smoothstep(0.08, 0.68, depth);
  float core = smoothstep(0.68, 0.99, depth);
  float span = mix(0.089, 0.064, dense);
  vec3 drift = vec3(cos(uFlow), sin(uFlow), cos(uFlow + 1.8));
  vec3 cold = mix(vec3(0.027, 0.053, 0.112), vec3(0.024, 0.103, 0.146), uIce);
  vec3 ember = mix(vec3(0.98, 0.14, 0.024), vec3(0.023, 0.43, 0.76), uIce);
  vec3 incandescent = mix(vec3(1.43, 0.66, 0.18), vec3(0.85, 0.93, 1.28), uIce);
  vec3 scattered = vec3(0.0);
  float remaining = 1.0;
  float arcPower = arc.y;
  float last = 0.0;
  for (int j = 0; j < 32; j++) {
    float s = float(j + 1) / 32.0;
    float endT = s * (0.54 + 0.46 * s);
    float segment = endT - last;
    // Keep near plumes coherent. Only the denser, undersampled far part
    // of the ray needs the full random displacement of a stratum.
    float t = last + segment * (0.5 + jitter * (0.50 + 0.46 * s));
    last = endT;
    vec3 p = eye + ray * (t * span);
    // Broad folds carry the finer cells. The outer columns follow local
    // gravity while the hot inner plumes shear along the rotation axis.
    vec3 flow = field(p * 4.7 + shift + 0.087 * drift).bar - vec3(0.5);
    vec3 q = p + 0.016 * flow;
    vec3 curl = vec3(-q.z, 0.0, q.x);
    q += curl * (flow.y * 0.012) + p * (0.004 * flow.x);
    vec3 coord = q * vec3(13.7, 22.1, 13.5) + shift - drift * 0.14;
    vec4 cell = field(coord);
    vec3 shear = vec3(cell.r - 0.5, cell.b - 0.5, cell.a - 0.5);
    vec4 lobe = field(q.zxy * 43.0 + 0.38 * shear + shift.yzx + drift.zxy * 0.16);
    vec4 fine = field(p.yzx * 123.0 + 0.44 * lobe.rab + shift.zxy + 0.19 * drift);
    float grain = (fine.r - 0.51) * 0.64 + (fine.g - 0.51) * 0.32;
    float folds = 0.50 * flow.x + 0.81 * shear.y + 0.58 * shear.z + 0.69 * shear.x;
    float bank = folds + 0.55 * (lobe.a + lobe.r - 1.0) + grain * 0.51;
    float vapor = smoothstep(-0.07, 0.24, bank);
    // Dense cold tongues eclipse the brighter rising material behind
    // them. Broken hot margins leave depth cues inside otherwise dark cells.
    float shell = 1.0 - smoothstep(0.0, 0.17, abs(bank - 0.055));
    float exposure = smoothstep(0.06, 0.58, cell.g + grain + lobe.r - 0.56);
    float heat = smoothstep(0.19, 0.78, depth + 0.14 * flow.z);
    float rim = shell * exposure;
    float plume = smoothstep(-0.31, 0.34, flow.z - folds + 0.28 * (lobe.b - 0.5));
    float flame = heat * plume * (0.04 + 1.73 * rim + 0.24 * exposure) * (1.0 - 0.88 * vapor);
    vec3 glow = mix(ember, incandescent, clamp(core * (0.29 + 0.61 * rim) + 0.24 * flame, 0.0, 1.0));
    float sky = (0.38 + 2.87 * rim) * (1.0 - 0.92 * vapor);
    vec3 source = cold * (0.036 + sky * (0.42 + 0.68 * exposure));
    source += glow * (flame * (0.65 + 1.39 * core) + heat * (0.008 + 0.016 * core));
    source += discharge(p, grain) * (0.41 + 2.3 * rim);
    // Keep an open foreground path between the viewer and the next bank.
    float optical = (0.25 + 8.5 * vapor + 2.5 * shell) * segment * smoothstep(0.0, 0.33, t);
    float absorb = 1.0 - exp(-optical);
    scattered += remaining * absorb * source;
    if (arcPower > 0.0 && arc.x <= endT * span) {
      scattered += vec3(0.49, 0.74, 1.0) * remaining * arcPower;
      arcPower = 0.0;
    }
    remaining *= 1.0 - absorb;
    if (remaining < 0.006) { break; }
  }
  return scattered + remaining * (cold * 0.87 + incandescent * (0.26 + 0.53 * core) * smoothstep(0.21, 0.87, depth));
`)
    + fn('vec4', 'front', 'vec3 d, vec4 center, vec4 shape', `
  if (dot(d, center.xyz) < 0.88) { return vec4(0.0); }
  vec3 east = normalize(vec3(-center.z, 0.0, center.x));
  float x = dot(d, east) / center.w;
  float y = dot(d, cross(east, center.xyz)) / (center.w * shape.x);
  float r = sqrt(x * x + y * y);
  float weight = (1.0 - smoothstep(0.7, 1.8, r)) * shape.w;
  float eye = 1.0 - smoothstep(0.15, 0.66, r);
  float lift = smoothstep(0.27, 0.73, r);
  float wall = smoothstep(0.33, 0.53, r) * (1.0 - smoothstep(0.60, 0.91, r));
  return weight * vec4(4.5 * lift - 5.0 * eye, eye, wall, shape.y);
`)
    + fn('vec4', 'pressure', 'vec3 d', `
  vec4 a = vec4(0.0);
  ${gpu ? `for (var j = 0u; j < ${GIANT_VORTICES}u; j++) {
    a += front(d, uCatalog[j * 2u], uCatalog[j * 2u + 1u]);
  }` : Array.from({ length: GIANT_VORTICES }, (_, i) =>
    `a += front(d, uCenter${i}, uShape${i});`).join('\n  ')}
  float jet = d.y * uProfile.x + 1.18 * sin(9.0 * d.y + uProfile.y) + uProfile.y;
  float curl = 0.6 * sin(jet) + 0.4 * cos(2.17 * jet + uProfile.y);
  float wave = sin((d.x * uDrift.x + d.z * uDrift.y) * 13.0 + d.y * 18.0 + uProfile.y);
  a.x += 1.7 * curl - 2.0 * smoothstep(0.82, 0.995, abs(d.y)) + 0.7 * wave;
  return vec4(a.x, min(1.0, a.y), min(1.0, a.z), 0.83 * cos(jet) + 0.5 * a.w);
`)
    // Height and distances in thousandths of body radius. Horizontal
    // structure is attached to the sphere. The upper head leans with the
    // local jet, with a much narrower channel feeding it from below.
    + fn('vec4', 'column', 'vec3 p, float h, vec4 air, vec3 shift', `
  vec3 d = p / (1.0 + 0.001 * h);
  float altitude = h - air.x;
  vec3 east = vec3(-d.z, 0.0, d.x);
  vec3 advect = d - east * (0.00035 * air.w * altitude);
  vec4 bank = field(advect * 9.0 + shift);
  vec4 cells = field(advect.zxy * 26.0 + 0.21 * bank.bra + shift.yzx);
  float swell = (bank.b - 0.49) * 1.6 + (bank.a - 0.47) * 0.8;
  float mass = swell * 0.72 + (cells.a - 0.48) * 1.13 + (cells.r - 0.5) * 0.76;
  float anvil = smoothstep(1.8, 6.5, altitude) * (1.0 - smoothstep(6.5, 12.0, altitude));
  float core = mass + 0.34 * air.z - 1.1 * air.y + anvil * 0.061;
  float top = air.x + 0.66 + 2.3 * swell + 6.2 * smoothstep(0.11, 0.73, core) + 1.45 * air.z;
  float floorH = -1.6 + 2.1 * (cells.b - 0.5) - 2.3 * air.z + 0.21 * air.x;
  float tower = min(min(top - h, h - floorH), 9.4 * (core - 0.042));
  float sea = -8.8 + 0.42 * air.x + 4.5 * swell + 2.8 * (cells.r - 0.5) - h;
  return vec4(tower, sea, top, bank.g);
`)
    + fn('float', 'shadeBank', 'vec3 p, vec3 sun, vec4 air, vec3 shift, float travel', `
  vec3 q = p + 0.001 * travel * sun;
  float h = (length(q) - 1.0) * 1000.0;
  if (h > 17.0) { return 0.0; }
  vec4 b = column(q, h, air, shift);
  return smoothstep(-1.25, 1.65, max(b.x, b.y));
`)
    + fn('float', 'directBeam', 'vec3 p, vec3 sun, vec4 air, vec3 shift, float grain, float farView', `
  float a = shadeBank(p, sun, air, shift, 1.2);
  float b = shadeBank(p, sun, air, shift, 4.2);
  float c = shadeBank(p, sun, air, shift, 10.5);
  float tau = 1.05 * a + 1.62 * b + 1.34 * c;
  if (farView < 1.0) {
    // Let each crest shadow the next wrinkle. Evaluate the same folded
    // surface toward the star, including the column's varying noise offset.
    vec3 q = p + sun * 0.00053;
    float h = (length(q) - 1.0) * 1000.0;
    vec4 bank = column(q, h, air, shift);
    vec4 tuft = field(q * 64.0 + shift + vec3(bank.w * 0.15));
    float lobe = smoothstep(0.21, 0.77, tuft.a + 0.44 * (tuft.r - 0.5));
    float ridge = (tuft.r - 0.5) * 2.8 + (tuft.g - 0.52) * 1.28;
    float margin = max(bank.x, bank.y) + ridge * 0.82 + (lobe - 0.54) * 0.86;
    float shadowing = smoothstep(-0.74, 0.74, margin);
    tau += (1.0 - farView) * (0.92 * shadowing - 0.42 * a + 0.62 * (ridge - grain));
  }
  return exp(-max(0.0, tau));
`)
    + fn('vec4', 'giantMedium', 'vec3 eye, vec3 ray, float jitter', `
  float radius = length(eye);
  vec3 shift = vec3(uSeed, 0.025 * sin(uPhase), 0.025 * cos(uPhase));
  vec3 arc = channel(eye, ray);
  vec3 deepColor = vec3(0.0);
  if (radius < 0.987) {
    deepColor = interior(eye, ray, shift, jitter, arc);
    if (radius < 0.965) { return vec4(deepColor, 1.0); }
  }
  float b = dot(eye, ray);
  float impact2 = dot(cross(eye, ray), cross(eye, ray));
  float disc = 1.026 * 1.026 - impact2;
  float halfChord = sqrt(max(disc, 0.0));
  float entry = max(0.0, -b - halfChord);
  float leave = -b + halfChord;
  if (disc <= 0.0 || leave <= entry) { return vec4(0.0); }
  // Follow the full tangent through the cloud tops. On a descending
  // chord stop in the opaque gas, never behind the far side of the disk.
  float slope = abs(b + entry);
  float outer = smoothstep(0.945, 1.0, impact2) * smoothstep(0.0, 0.32, entry);
  float span = min(leave - entry, mix(0.047 / sqrt(0.064 + slope * slope), 0.48, outer));
  // Integrate the actual path in a slowly varying pressure field. Four
  // knots cost less than evaluating every vortex at every ray step.
  vec3 start = eye + ray * entry;
  vec3 chord = ray * span;
  vec4 a0 = pressure(normalize(start));
  vec4 a1 = pressure(normalize(start + 0.10 * chord));
  vec4 a2 = pressure(normalize(start + 0.39 * chord));
  vec4 a3 = pressure(normalize(start + chord));
  float grazing = 1.0 - impact2;
  float root = sqrt(0.5 * (grazing + sqrt(grazing * grazing + 0.000025)));
  float focusT = clamp(-b - root, entry, leave);
  // The same ray through the storm always addresses the same pigment.
  // Never slide the projected weather map toward the pilot's nadir.
  vec3 pole = normalize(eye + ray * focusT);
  // A spherical chart is well-conditioned for a nadir view. Along the
  // horizon its derivative diverges. Use local clouds there, with the
  // coarse circulation still present in their pressure and shear.
  float nadir = smoothstep(0.26, 0.72, -b / radius) * smoothstep(1.002, 1.030, radius);
  float chart = mix(nadir, 1.0, smoothstep(0.0, 0.17, entry));
  vec3 pigmentMap = vec3(0.0);
  if (chart > 0.0) {
    Deck deck = weatherDeck(pole, max(0.00008, focusT * 0.00145));
    pigmentMap = deck.color;
  }
  // At grazing angles a point on the mean sphere can be hundreds of km
  // behind the cloud in front of the windshield. Follow the first bank
  // instead, so neither its pigment nor an orbital ring shadow floats.
  vec3 litPole = normalize(start + ray * min(0.026, focusT - entry));
  vec3 key = giantLight(litPole, ray, uSunA, uFluxA, uStarSize.x);
  vec3 fill = giantLight(litPole, ray, uSunB, uFluxB, uStarSize.y);
  vec3 flux = key + fill;
  float forward = max(0.0, dot(ray, uSunA));
  float phase = 1.04 + 0.6 * pow(forward, 4.0) + 1.95 * pow(forward, 20.0);
  vec3 hazeColor = mix(vec3(0.49, 0.59, 0.78), vec3(0.19, 0.44, 0.74), uIce);
  vec3 scattering = hazeColor * (vec3(0.011) + flux * (0.59 + 0.26 * forward));
  float distant = smoothstep(0.03, 0.48, entry);
  float steps = mix(88.0, 35.0, distant);
  float nearEye = 1.0 - smoothstep(0.0, 0.022, entry);
  float curve = nearEye * (1.0 - smoothstep(1.005, 1.026, radius));
  float slant = smoothstep(0.05, 0.18, span);
  // Resolve the lighting of a whole cloud field as its footprint shrinks.
  // The regional colour is reflected by the same banks, not a second disk
  // added behind them. Broad indirect light keeps the storm lanes visible.
  vec3 reflected = (flux + vec3(0.008)) * pigmentMap;
  vec3 base = mix(vec3(0.57, 0.28, 0.147), vec3(0.062, 0.235, 0.47), uIce);
  float arcPower = arc.y;
  vec3 accum = vec3(0.0);
  float trans = 1.0;
  float previous = 0.0;
  for (int i = 0; i < 88; i++) {
    float s = min(1.0, float(i + 1) / steps);
    float endT = s * mix(1.0, 0.10 + 0.55 * s + 0.35 * s * s, max(curve, slant * nearEye));
    float segment = endT - previous;
    // Keep successive strata equidistant in sample space, including
    // at grazing incidence where a partial jitter leaves visible slices.
    float u = previous + segment * (0.5 + jitter);
    previous = endT;
    float t = entry + span * u;
    vec3 p = start + chord * u;
    float h = (length(p) - 1.0) * 1000.0;
    vec4 air = mix(a0, a1, min(1.0, u * 10.0));
    air = mix(air, a2, clamp((u - 0.10) / 0.29, 0.0, 1.0));
    air = mix(air, a3, clamp((u - 0.39) / 0.61, 0.0, 1.0));
    float haze = (1.0 - smoothstep(4.0, 26.0, h)) * 0.0044;
    // Dense gas still absorbs starlight in holes between the lower
    // banks. Integrate this only below the deck, including on ascent.
    float lowerHaze = 0.29 * (1.0 - smoothstep(-12.0, -3.2, h));
    // Broken tendrils in the shear layer separate the returning column
    // from the base of the towers. Keep the opaque floor intact.
    if (lowerHaze > 0.0 && h > -14.0 && t < 0.015) {
      float shear = smoothstep(-14.0, -9.0, h) * (1.0 - smoothstep(0.006, 0.015, t));
      vec3 drift = vec3(-p.z, 0.0, p.x) * (0.00029 * air.w * h);
      vec4 streamer = field((p - drift).zxy * vec3(84.0, 141.0, 235.0) + shift.zxy
        + vec3(0.0, 0.07 * sin(uFlow), 0.0));
      float ribbon = smoothstep(-0.15, 0.26, streamer.a + 0.78 * streamer.r + 0.34 * streamer.g - 1.06);
      lowerHaze *= mix(1.0, 0.12 + 3.2 * ribbon * ribbon, shear);
    }
    float confidence = chart * (1.0 - smoothstep(0.017 + 0.18 * t, 0.048 + 0.46 * t, abs(t - focusT)));
    float unresolved = confidence * t / (t + 0.105);
    float vapor = 0.0;
    float ice = 0.0;
    vec3 local = scattering;
    if (h < 20.0) {
      vec4 bank = column(p, h, air, shift);
      float body = max(bank.x, bank.y);
      float closeUp = 1.0 - smoothstep(0.015, 0.10, t);
      if (body > -2.1) {
        vec4 lobes = field(p * 64.0 + shift + vec3(bank.w * 0.15));
        vec4 erosion = field(p.yzx * 218.0 + lobes.rab * 0.22 + shift.zxy);
        float micro = 0.0;
        if (closeUp > 0.0) {
          vec4 fine = field(p.zxy * 747.0 + erosion.bgr * 0.23 + shift);
          micro = closeUp * (fine.g + fine.r - 1.0);
        }
        // A cell smaller than the ray step changes too fast for a single
        // sample. Integrate its mean and widen the edge by its lost variance.
        float footprint = max(segment * span, 0.0011 * t);
        float detail = 1.0 - smoothstep(0.00042, 0.0026, footprint);
        float grain = (lobes.r - 0.5) * 2.8 + (lobes.g - 0.52) * 1.28
          + ((erosion.r - 0.52) * 1.55 + (erosion.g - 0.48) * 0.88) * (0.43 + 0.57 * detail)
          + micro * (0.13 + 0.35 * detail);
        // Fold back the margin into rounded heads instead of stamping a
        // bright flat outline on every noisy sample. Preserve the dense core.
        float scallop = smoothstep(0.21, 0.77, lobes.a + 0.44 * (lobes.r - 0.5));
        float signedEdge = body + grain * 0.82 + (scallop - 0.54) * 0.86;
        float feather = 0.64 + 0.43 * (1.0 - detail);
        float condensate = smoothstep(-feather, feather, signedEdge);
        vapor = condensate * (0.36 + 0.64 * condensate) * (0.80 + 1.28 * lobes.b);
        if (vapor > 0.002) {
          float lower = smoothstep(-1.0, 1.0, bank.y - bank.x);
          float relative = mix(h - bank.z, signedEdge * -1.0, lower);
          float openness = smoothstep(-7.0, 0.4, relative);
          float brim = smoothstep(0.0, 6.0, h - air.x) * (1.0 - lower);
          float inner = 1.0 - smoothstep(-16.0, -6.0, h);
          float beam = directBeam(p, uSunA, air, shift, grain, distant);
          vec3 direct = key * beam;
          if (dot(fill, fill) > 0.002) {
            direct += fill * directBeam(p, uSunB, air, shift, grain, distant);
          }
          vec3 head = mix(vec3(1.0, 0.90, 0.78), vec3(0.84, 0.94, 1.0), uIce);
          float regional = confidence * t / (t + 0.028);
          vec3 eyeTint = mix(vec3(0.51, 0.135, 0.058), vec3(0.029, 0.08, 0.20), uIce);
          vec3 pigment = mix(mix(base, eyeTint, air.y), pigmentMap,
            mix(0.40 + 0.29 * bank.w, 1.0, regional) * confidence);
          vec3 dye = mix(pigment, head, (0.16 + 0.59 * brim) * (1.0 - lower) * (1.0 - 0.57 * regional));
          dye *= 1.0 - lower * (0.13 + 0.12 * air.y);
          vec3 ambient = mix(vec3(0.048, 0.068, 0.133), vec3(0.152, 0.19, 0.295), openness);
          float exposed = 1.0 - smoothstep(-0.2, 1.7, signedEdge);
          float powder = 1.0 - (0.46 - 0.26 * forward) * exp(-2.2 * vapor);
          vec3 silver = (0.045 + 0.46 * forward * forward) * exposed * head;
          local = 0.009 * hazeColor + (1.0 - inner) * (flux * ambient * (vec3(0.45) + 0.63 * dye)
            + direct * phase * (dye + silver) * (0.98 + 0.19 * grain) * powder);
          // Retain the warm/cold circulation signature in light bounced
          // off the deep deck. Deposit this only where there is vapour.
          float illumination = 0.86 + 0.12 * openness + 0.11 * beam + 0.05 * brim;
          vec3 diffuse = reflected * illumination;
          float indirect = mix(0.08 * confidence + 0.70 * unresolved, 0.25 * confidence + 0.68 * unresolved, lower);
          local = mix(local, diffuse, indirect);
          // Cold scattered light on the nightward ascent. No direct
          // sunlight through the planet and no rim outside the volume.
          float bounce = 0.35 + exposed + 0.43 * grain;
          local += hazeColor * (0.014 + 0.024 * bounce) * (1.0 - regional) + discharge(p, grain);
          // Nearby condensate changes the visible free path as we enter
          // a tower. Remain in the body frame even when flying backwards.
          if (t < 0.009 && signedEdge > -0.32) {
            // Advected condensate strands open sight lines through a
            // dense bank. Cooler cores occlude light from the billows
            // behind them. Resolve broad forms before fine erosion.
            float mist = (1.0 - smoothstep(0.001, 0.009, t)) * smoothstep(-0.32, 0.78, signedEdge);
            vec3 wind = vec3(-p.z, 0.0, p.x) * (0.00037 * air.w * h);
            vec3 scale = vec3(191.0, 296.0, 178.0);
            vec3 coord = (p - wind) * scale + shift
              + lobes.bra * 0.19 + vec3(0.0, 0.08 * sin(uFlow), 0.0);
            vec4 fold = field(coord);
            float mass = (fold.a - 0.5) * 1.64 + (fold.b - 0.5) * 1.82 + 0.19 * grain;
            float fleck = smoothstep(-0.15, 0.31, mass + 0.27 * micro);
            float opening = 1.0 - fleck;
            float curl = 4.0 * opening * fleck;
            float path = smoothstep(0.0, 0.0014, t);
            vapor *= mix(1.0, (0.09 + 1.64 * fleck) * (0.16 + 0.84 * path), mist);
            float folds = smoothstep(-0.33, 0.39, (lobes.a - 0.5) * 1.8 + (fold.r - 0.5) * 1.3);
            // A short optical path within the same moving fold, below
            // the resolution of the broad cloud shadow. Keep the diffuse
            // night colour and the secondary star on binary worlds.
            float lit = 0.18 + 0.68 * folds;
            float day = smoothstep(0.001, 0.10, dot(key, key));
            if (day > 0.0) {
              vec4 shade = field(coord + uSunA * scale * 0.00047);
              float over = (shade.a - 0.5) * 1.64 + (shade.b - 0.5) * 1.82;
              float windowLight = smoothstep(-0.22, 0.31, mass - over - 0.21 * fleck);
              lit = mix(lit, windowLight, day * 0.82);
              vec3 shadeColor = mix(vec3(0.37, 0.49, 0.68), vec3(1.15, 1.08, 0.99), windowLight);
              local *= mix(vec3(1.0), shadeColor, mist * day / (1.0 + dot(fill, fill)));
            }
            local *= 1.0 + mist * (0.39 * curl - 0.81 * fleck + 0.71 * lit);
            local += mist * (0.16 + 0.88 * lit) * (0.64 * curl + 0.28 * opening)
              * (flux * ambient + 0.074 * hazeColor);
          }
        }
      }
      if (h > 7.0) {
        vec3 d = p / (1.0 + 0.001 * h);
        vec4 stream = field(d * 10.1 + shift);
        float sheet = abs(h - 13.4 - 0.36 * air.x - 2.8 * (stream.b - 0.5));
        if (sheet < 3.0) {
          // Anchor the streaks to the local jet. Sweeping their entire
          // height through one zonal offset smears a bright comb over the
          // eye, most visible in projection against a dark methane deck.
          vec3 east = vec3(-d.z, 0.0, d.x);
          vec3 bend = stream.arg - vec3(0.5);
          float shear = air.w * (0.0026 + (h - 13.4) * 0.00032);
          vec3 q = p + 0.011 * bend - east * shear;
          vec4 wisp = field(q * vec3(19.0, 54.0, 19.0) + shift + 0.32 * stream.rgb);
          vec3 fold = 0.42 * wisp.bra + 0.25 * bend;
          vec4 threads = field(q.zxy * vec3(72.0, 72.0, 246.0) + fold + shift);
          float strands = 0.65 * (wisp.b - 0.5) + wisp.a + 0.54 * (threads.r - 0.5);
          float thin = smoothstep(0.55, 0.94, strands + 0.08 * air.z) * smoothstep(0.26, 0.72, stream.r);
          ice = 0.043 * thin * (1.0 - smoothstep(0.0, 3.0, sheet)) * (1.0 - 0.78 * air.y);
        }
      }
    }
    float density = vapor + haze + lowerHaze + ice;
    vec3 underLight = mix(0.022 * hazeColor, reflected, unresolved);
    vec3 source = (scattering * haze + underLight * lowerHaze
      + local * vapor + (vec3(0.02) + flux * 1.20) * ice) / max(0.000001, density);
    float tau = density * (1000.0 * span * segment);
    float absorb = 1.0 - exp(-tau);
    accum += trans * absorb * source;
    if (arcPower > 0.0 && arc.x <= entry + endT * span) {
      accum += vec3(0.49, 0.74, 1.0) * trans * arcPower;
      arcPower = 0.0;
    }
    trans *= 1.0 - absorb;
    if (trans < 0.002) { trans = 0.0; break; }
    if (s >= 1.0) { break; }
  }
  // Close the deep end of a descending path. Behind broken banks the
  // sightline ends in gas, independently of any backing mesh or the stars.
  float remainingGas = trans * (1.0 - smoothstep(0.98, 1.0, length(start + chord)));
  accum += remainingGas * (0.022 * hazeColor);
  float alpha = 1.0 - trans + remainingGas;
  vec3 color = accum / max(0.0001, alpha);
  float deep = 1.0 - smoothstep(0.965, 0.987, radius);
  return vec4(mix(color, deepColor, deep), mix(alpha, 1.0, deep) * uBlend);
`);
  if (!gpu) return code;
  return code.replace(/\b(float|vec[34]|Deck) (\w+) =/g, 'var $2 =')
    .replace(/\bfloat\b/g, 'f32').replace(/\bvec([34])\b/g, 'vec$1f')
    .replace(/int (\w+) = 0/g, 'var $1 = 0')
    .replace(/\bu[A-Z]\w*/g, name => name === 'uCloud' || name === 'uCloudSampler' ? name : 'U.' + name);
}
