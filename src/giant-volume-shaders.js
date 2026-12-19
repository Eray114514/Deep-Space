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
  vec4 tuft = field((p + sun * 0.00062) * 64.0 + shift + vec3(0.075));
  float ridge = (tuft.r - 0.5) * 2.8 + (tuft.g - 0.52) * 1.28;
  float tau = 1.05 * a + 1.62 * b + 1.34 * c;
  return exp(-max(0.0, tau + (ridge * 0.96 - grain * 0.49) * (1.04 - 0.65 * farView)));
`)
    + fn('vec4', 'giantMedium', 'vec3 eye, vec3 ray, float jitter', `
  float radius = length(eye);
  vec3 shift = vec3(uSeed, 0.025 * sin(uPhase), 0.025 * cos(uPhase));
  vec3 deepColor = vec3(0.0);
  if (radius < 0.987) {
    deepColor = interior(eye, ray, shift);
    if (radius < 0.965) { return vec4(deepColor, 1.0); }
  }
  float b = dot(eye, ray);
  float impact2 = dot(cross(eye, ray), cross(eye, ray));
  float disc = 1.026 * 1.026 - impact2;
  float halfChord = sqrt(max(disc, 0.0));
  float entry = max(0.0, -b - halfChord);
  float leave = -b + halfChord;
  if (disc <= 0.0 || leave <= entry) { return vec4(0.0); }
  float slope = abs(b + entry);
  float span = min(leave - entry, 0.046 / sqrt(0.056 + slope * slope));
  // Integrate the actual path in a slowly varying pressure field. Four
  // knots cost less than evaluating every vortex at every ray step.
  vec3 start = eye + ray * entry;
  vec3 chord = ray * span;
  vec4 a0 = pressure(normalize(start));
  vec4 a1 = pressure(normalize(start + 0.20 * chord));
  vec4 a2 = pressure(normalize(start + 0.53 * chord));
  vec4 a3 = pressure(normalize(start + chord));
  float grazing = 1.0 - impact2;
  float root = sqrt(0.5 * (grazing + sqrt(grazing * grazing + 0.000025)));
  float focusT = clamp(-b - root, entry, leave);
  float wideView = smoothstep(1.008, 1.065, radius);
  // A local cloud must not borrow a distant tangent point's pigment as
  // the camera pitches through the horizon.
  vec3 pole = normalize(eye + ray * (focusT * wideView));
  Deck deck = weatherDeck(pole, mix(0.002, focusT * 0.00145, wideView));
  vec3 key = giantLight(pole, ray, uSunA, uFluxA, uStarSize.x);
  vec3 fill = giantLight(pole, ray, uSunB, uFluxB, uStarSize.y);
  vec3 flux = key + fill;
  float forward = max(0.0, dot(ray, uSunA));
  float phase = 1.04 + 0.6 * pow(forward, 4.0) + 1.95 * pow(forward, 20.0);
  vec3 hazeColor = mix(vec3(0.49, 0.59, 0.78), vec3(0.19, 0.44, 0.74), uIce);
  vec3 scattering = hazeColor * (vec3(0.011) + flux * (0.59 + 0.26 * forward));
  float distant = smoothstep(1.02, 1.14, radius);
  float steps = mix(88.0, 28.0, distant);
  // Increase optical thickness from the top down over the distant deck.
  float pathWeight = uBlend / (1.0 + (1.0 - uBlend) * 13.0);
  vec3 accum = vec3(0.0);
  float trans = 1.0;
  float previous = 0.0;
  for (int i = 0; i < 88; i++) {
    float s = min(1.0, float(i + 1) / steps);
    float endT = s * mix(0.11 + 0.54 * s + 0.35 * s * s, 0.67 + 0.33 * s, distant);
    float segment = endT - previous;
    // Keep successive strata equidistant in sample space, including
    // at grazing incidence where a partial jitter leaves visible slices.
    float u = previous + segment * (0.5 + jitter);
    previous = endT;
    float t = entry + span * u;
    vec3 p = start + chord * u;
    float h = (length(p) - 1.0) * 1000.0;
    vec4 air = mix(a0, a1, min(1.0, u * 5.0));
    air = mix(air, a2, clamp((u - 0.20) / 0.33, 0.0, 1.0));
    air = mix(air, a3, clamp((u - 0.53) / 0.47, 0.0, 1.0));
    float haze = (1.0 - smoothstep(4.0, 26.0, h)) * mix(0.0058, 0.003, distant);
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
        float grain = (lobes.r - 0.5) * 2.8 + (lobes.g - 0.52) * 1.28
          + (erosion.r - 0.52) * 1.55 + (erosion.g - 0.48) * 0.88 + micro * 0.48;
        float signedEdge = body + grain;
        float feather = 0.32 + 0.48 * (1.0 - closeUp);
        vapor = smoothstep(-feather, feather, signedEdge) * (0.92 + 1.13 * lobes.b);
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
          vec3 base = mix(vec3(0.57, 0.28, 0.147), vec3(0.062, 0.235, 0.47), uIce);
          vec3 pigment = mix(base, deck.color, mix(0.35 + 0.28 * bank.w, 1.0, wideView));
          vec3 dye = mix(pigment, head, (0.24 + 0.59 * brim) * (1.0 - 0.87 * distant));
          dye *= 1.0 - lower * (0.25 + 0.21 * air.y) * (1.0 - 0.86 * wideView);
          vec3 ambient = mix(vec3(0.041, 0.055, 0.098), vec3(0.149, 0.17, 0.26), openness);
          float exposed = 1.0 - smoothstep(-0.2, 1.7, signedEdge);
          vec3 silver = (0.15 + 0.24 * forward) * exposed * head;
          local = 0.009 * hazeColor + (1.0 - inner) * (flux * ambient * (vec3(0.45) + 0.63 * dye)
            + direct * phase * (dye + silver) * (0.91 + 0.22 * grain));
          // Retain the warm/cold circulation signature in light bounced
          // off the deep deck. Deposit this only where there is vapour.
          vec3 diffuse = (flux + vec3(0.008)) * deck.color * (0.78 + 0.21 * openness);
          local = mix(local, diffuse, wideView * (0.38 + 0.47 * lower));
          // Nearby condensate changes the visible free path as we enter
          // a tower. Remain in the body frame even when flying backwards.
          if (t < 0.004) {
            float mist = (1.0 - smoothstep(0.0005, 0.004, t)) * smoothstep(0.0, 1.35, signedEdge);
            float fleck = smoothstep(-0.41, 0.47, 1.8 * micro + 0.62 * grain);
            vapor *= 1.0 + mist * (1.24 * fleck - 0.64);
            local *= 1.0 - mist * (0.08 + 0.43 * fleck);
          }
        }
      }
      if (h > 7.0) {
        vec3 d = p / (1.0 + 0.001 * h);
        vec4 stream = field(d * 10.1 + shift);
        float sheet = abs(h - 13.4 - 0.36 * air.x - 2.8 * (stream.b - 0.5));
        if (sheet < 3.0) {
          vec3 q = p + 0.006 * stream.arg - vec3(-d.z, 0.0, d.x) * (h * (0.0016 + air.w * 0.00064));
          vec4 wisp = field(q * vec3(23.0, 93.0, 23.0) + shift + 0.28 * stream.rgb);
          vec4 threads = field(q * vec3(57.0, 312.0, 57.0) + 0.36 * wisp.gbr + shift);
          float strands = wisp.b + 0.76 * (wisp.a - 0.5) + 0.78 * (threads.r - 0.5);
          float thin = smoothstep(0.57, 0.91, strands + 0.08 * air.z) * smoothstep(0.22, 0.72, stream.r);
          ice = 0.073 * thin * (1.0 - smoothstep(0.0, 3.0, sheet));
        }
      }
    }
    vec3 source = (scattering * haze + local * vapor + (vec3(0.02) + flux * 1.20) * ice)
      / max(0.000001, vapor + haze + ice);
    float tau = (vapor + haze + ice) * (1000.0 * span * segment);
    float absorb = 1.0 - exp(-tau * pathWeight);
    accum += trans * absorb * source;
    trans *= 1.0 - absorb;
    if (trans < 0.002) { trans = 0.0; break; }
    if (s >= 1.0) { break; }
  }
  float alpha = 1.0 - trans;
  vec3 color = accum / max(0.0001, alpha);
  float deep = 1.0 - smoothstep(0.965, 0.987, radius);
  return vec4(mix(color, deepColor, deep), mix(alpha, 1.0, deep));
`);
  if (!gpu) return code;
  return code.replace(/\b(float|vec[34]|Deck) (\w+) =/g, 'var $2 =')
    .replace(/\bfloat\b/g, 'f32').replace(/\bvec([34])\b/g, 'vec$1f')
    .replace(/int (\w+) = 0/g, 'var $1 = 0')
    .replace(/\bu[A-Z]\w*/g, name => name === 'uCloud' || name === 'uCloudSampler' ? name : 'U.' + name);
}
