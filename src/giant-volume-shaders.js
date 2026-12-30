import { BOLT_RUNS, BOLT_STEPS } from './giant-lightning.js';
import { GIANT_VORTICES } from './giant-weather.js';
import { WEATHER_LENGTH } from './universe-scale.js';

// Distances in body radii. Both renderers integrate exactly the same
// intervals and sample the same periodic 3D cloud field.
export function giantFunctions(gpu) {
  function fn(result, name, args, body) {
    if (!gpu) return result + ' ' + name + '(' + args + ') {' + body + '}\n';
    const params = args.replace(/(float|vec[34]) (\w+)/g, '$2: $1');
    return 'fn ' + name + '(' + params + ') -> ' + result + ' {' + body + '}\n';
  }
  const sample = gpu ? 'textureSampleLevel(uCloud, uCloudSampler, q, 0.0)' : 'textureLod(uCloud, q, 0.0)';
  const code = 'var<private> stirred: f32;\n' + fn('float', 'stirring', 'float unrest, float wall', ' return max(smoothstep(0.22, 0.85, unrest), min(1.0, 1.3 * wall)); ')
    + fn('vec4', 'field', 'vec3 q', ' return ' + sample + '; ')
    + fn('float', 'localScale', '', ` return max(1.0, uRadius / ${WEATHER_LENGTH}.0); `)
    + fn('vec3', 'discharge', 'vec3 p, float grain', `
  // Irradiance falls away from a wandering channel inside the cloud.
  // Integrate with the vapour, so an opaque eddy can hide a whole flash.
  if (uFlash.w <= 0.0) { return vec3(0.0); }
  vec3 delta = (p - uFlash.xyz) * (100.0 * localScale());
  vec3 axis = normalize(uFlash.xyz + vec3(0.44, 0.62, -0.32));
  float h = dot(delta, axis);
  float at = clamp((h / 1.24 + 0.5) * ${3 * BOLT_STEPS}.0, 0.0, ${3 * BOLT_STEPS}.0);
  ${gpu ? 'let k = min(i32(at)' : 'int k = min(int(at)'}, ${3 * BOLT_STEPS - 1});
  ${gpu ? 'let first' : 'int first'} = k + (k / ${BOLT_STEPS}) * 2 + 1;
  vec3 off = delta - mix(uBolt[first].xyz, uBolt[first + 1].xyz, at - float(k));
  float fall = dot(off, off) + 0.042 * h * h;
  float light = (0.062 / (0.09 + 2.4 * fall) + 0.042 / (0.0017 + 2.0 * fall))
    * (1.0 - smoothstep(0.22, 1.0, abs(h)));
  return vec3(0.39, 0.68, 1.18) * uFlash.w * light * clamp(0.9 + grain, 0.2, 1.6);
`)
    + fn('vec3', 'channel', 'vec3 eye, vec3 ray', `
  // The channels are much thinner than a march step. Integrate the bright
  // filament analytically, then attenuate it through the foreground gas.
  if (uFlash.w <= 0.0) { return vec3(0.0); }
  vec3 origin = (uFlash.xyz - eye) * (100.0 * localScale());
  float glow = 0.0;
  float weightedDepth = 0.0;
  float weight = 0.0;
  // Reject complete branches before resolving any segments. The
  // conservative sphere includes the soft tail of the scattering halo.
  for (int j = 0; j < ${BOLT_RUNS}; j++) {
    ${gpu ? 'let base' : 'int base'} = j * ${BOLT_STEPS + 2};
    vec4 sphere = uBolt[base];
    vec3 center = origin + sphere.xyz;
    vec3 miss = center - ray * max(0.0, dot(ray, center));
    if (dot(miss, miss) >= sphere.w * sphere.w) { continue; }
    vec4 previous = uBolt[base + 1];
    for (int k = 0; k < ${BOLT_STEPS}; k++) {
      vec4 node = uBolt[base + k + 2];
      vec3 segment = node.xyz - previous.xyz;
      vec3 lastPoint = origin + previous.xyz;
      vec3 side = segment - ray * dot(ray, segment);
      float f = clamp(-dot(lastPoint, side) / max(0.0000001, dot(side, side)), 0.0, 1.0);
      vec3 hit = lastPoint + segment * f;
      float range = dot(hit, ray);
      vec3 residual = hit - ray * range;
      float d2 = dot(residual, residual);
      if (d2 < 0.019) {
        // Add short lateral steps to resolved filaments only. Zero
        // displacement at the end points keeps every fork attached.
        if (d2 < 0.00068) {
          vec3 ripples = vec3(1.0) - abs(fract(vec3(1.0, 3.0, 9.0) * f) * 2.0 - vec3(1.0));
          vec3 rough = fract((node.zxy + previous.xyz) * 159.3) - vec3(0.5);
          float kink = dot(ripples * rough, vec3(0.016, 0.0084, 0.0039));
          vec3 transverse = cross(ray, segment);
          residual += transverse * (kink / sqrt(max(0.00001, dot(transverse, transverse))));
          d2 = dot(residual, residual);
        }
        float power = mix(previous.w, node.w, f) * smoothstep(0.0, 0.12, range);
        float focus = 0.61 + 0.39 * power;
        float radiance = 4.7 / (1.0 + 345000.0 * d2 / (focus * focus)) + 0.21 / (1.0 + 1560.0 * d2);
        float light = power * radiance * (1.0 - smoothstep(0.003, 0.019, d2));
        glow = max(glow, light);
        weightedDepth += range * light;
        weight += light;
      }
      previous = node;
    }
  }
  return vec3(0.01 * weightedDepth / (max(0.00001, weight) * localScale()), glow * uFlash.w * uFlash.w, 0.0);
`)
    + fn('vec3', 'interior', 'vec3 eye, vec3 ray, vec3 shift, float jitter, vec3 arc', `
  // Integrate the local visible path. Compress it as pressure rises,
  // then carry the eye through the convective core without a radial UV
  // singularity, a turn of the camera or a luminous sphere at the origin.
  float depth = 1.0 - length(eye);
  float dense = smoothstep(0.08, 0.68, depth);
  float core = smoothstep(0.68, 0.99, depth);
  float metric = localScale();
  float span = mix(0.089, 0.064, dense) / metric;
  vec3 drift = vec3(cos(uFlow), sin(uFlow), cos(uFlow + 1.8));
  vec3 cold = mix(mix(vec3(0.027, 0.053, 0.112), vec3(0.024, 0.103, 0.146), uIce), uVeil.rgb * vec3(0.10, 0.11, 0.14), 0.35);
  vec3 ember = uEmber.rgb * mix(1.1, 0.8, uIce);
  vec3 incandescent = mix(vec3(1.62, 0.86, 0.34), vec3(0.86, 0.95, 1.24), uIce) * mix(vec3(1.0), uEmber.rgb / max(0.2, dot(uEmber.rgb, vec3(0.333))), 0.22);
  // There is no ground at the bottom of a giant. Its heavy heart is dissolved in what lies
  // over it: a glow without an edge that fills the way ahead, that a ship can cross. What
  // reaches the eye of it is the column of a soft ball along this ray, from here on out.
  vec3 aside = cross(eye, ray);
  float ahead = -dot(eye, ray) / 0.20;
  float beside = dot(aside, aside);
  float ball = (0.80 * exp(-pow(beside / 0.050, 1.6)) + 0.20 * exp(-beside / 0.20))
    * (0.5 + 0.5 * ahead / sqrt(1.0 + ahead * ahead));
  float heart = ball * smoothstep(0.30, 0.72, depth);
  // Down here nothing else gives light: what stands before the heart is black against it
  float still = smoothstep(0.50, 0.76, depth);
  float lit = mix(1.0, 0.10 + 0.85 * heart, still);
  // In it the gas is a metal that runs like water: long smooth sheets instead of billows
  float fluid = smoothstep(0.60, 0.88, depth);
  vec3 scattered = vec3(0.0);
  float remaining = 1.0;
  float arcPower = arc.y;
  float last = 0.0;
  // Inside the storms sunlight arrives from above. Farther down the
  // warmer uprising columns are the source. Tilt the core away from
  // the radial field before crossing the origin.
  vec3 axis = eye / max(0.23, length(eye));
  vec3 lamp = normalize(axis * 0.35 + 0.20 * uSunA + vec3(0.33, 0.22, 0.60));
  for (int j = 0; j < 36; j++) {
    float s = float(j + 1) / 36.0;
    float endT = s * (0.45 + 0.55 * s);
    float segment = endT - last;
    // Keep near plumes coherent. Only the denser, undersampled far part
    // of the ray needs the full random displacement of a stratum.
    float scatter = fract(jitter + float(j) * 0.618034) - 0.5;
    float t = last + segment * (0.5 + scatter * (0.48 + 0.50 * s));
    last = endT;
    vec3 p = eye + ray * (t * span);
    // Broad folds carry the finer cells. The outer columns follow local
    // gravity while the hot inner plumes shear along the rotation axis.
    vec3 flow = field(p * (4.7 * metric) + shift + 0.087 * drift).bar - vec3(0.5);
    // Axisymmetric waves and returning plumes distort the layer
    // normal on a larger scale than the billows inside the boundary.
    float shellRadius = mix(length(p), p.y + 0.24 * p.x, smoothstep(0.08, 0.68, 1.0 - length(p)));
    float lane = sin(137.0 * shellRadius + 2.45 * flow.x - 0.43 * drift.y);
    vec3 q = p * metric + 0.007 * flow;
    vec3 curl = vec3(-p.z, 0.0, p.x);
    q += curl * (flow.y * 0.012) + p * (0.004 * flow.x);
    vec3 coord = q * vec3(6.7, 11.6, 8.2) + shift - drift * 0.14;
    vec4 cell = field(coord);
    vec3 shear = vec3(cell.r - 0.5, cell.b - 0.5, cell.a - 0.5);
    vec3 parcel = q.zxy * 19.8 + 0.18 * shear + shift.yzx + drift.zxy * 0.16;
    vec4 lobe = field(parcel);
    vec4 fine = field(p.yzx * (123.0 * metric) + 0.44 * lobe.rab + shift.zxy + 0.19 * drift);
    float grain = (fine.r - 0.51) * 0.64 + (fine.g - 0.51) * 0.32;
    float folds = 0.49 * flow.x + 0.70 * shear.y + 0.65 * shear.x + 0.33 * shear.z + 0.21 * lane;
    float pocket = (lobe.a - 0.5) * 0.37 + (lobe.r - 0.5) * 0.84 + (lobe.b - 0.5) * 0.70;
    float mottle = (fine.b - 0.5) * 0.55 + grain;
    float bank = folds * 0.76 + 0.59 * pocket + 0.32 * mottle;
    float close = 1.0 - smoothstep(0.07, 0.35, t);
    if (close > 0.0) {
      // Near the eye lighter patches interrupt even a dense return flow.
      vec4 crust = field(p.zxy * (211.0 * metric) + fine.rab * 0.16 + shift + 0.13 * drift);
      bank = mix(bank, 0.25 * folds + 0.49 * pocket + 0.81 * mottle
        + 0.26 * (crust.a + crust.r - 1.0), close);
    }
    float sheet = 0.0;
    if (fluid > 0.0) {
      vec3 run = q * vec3(17.0, 6.0, 17.0) + 0.75 * flow + shift - drift * 0.22;
      vec4 slow = field(run);
      vec4 quick = field(run.zxy * 2.9 + 0.60 * slow.rab + 0.2 * drift);
      vec4 fret = field(run.yzx * vec3(9.7, 7.9, 9.7) + 0.80 * quick.bra + 0.3 * drift);
      float crease = abs(slow.r + 0.45 * quick.b + 0.14 * fret.r - 0.80);
      float second = abs(slow.b + 0.50 * quick.r + 0.18 * fret.b - 0.85);
      sheet = fluid * (exp(-crease * crease * 1500.0) + 0.6 * exp(-second * second * 2600.0));
      bank = mix(bank, 1.10 * (slow.a - 0.5) + 0.80 * (quick.a - 0.5) + 0.42 * (fret.a - 0.5) + 0.25 * flow.x, 0.90 * fluid);
    }
    float vapor = smoothstep(0.002, 0.17, bank);
    float shell = 1.0 - smoothstep(0.0, 0.157, abs(bank - 0.04));
    float exposure = smoothstep(0.06, 0.58, cell.g + grain + lobe.r - 0.56);
    float heat = smoothstep(0.19, 0.78, 1.0 - length(p) + 0.14 * flow.z);
    // Cold sinking plumes intercept light from hotter cells below.
    vec3 toward = lamp * (1.0 - 0.54 * heat) - axis * (0.95 * heat);
    vec4 crest = field(coord + toward * 0.035);
    vec4 knob = field(parcel + 0.032 * toward.zxy);
    vec4 remote = field(coord + toward * 0.115);
    float gradient = dot(cell.rba - crest.rba, vec3(0.46, 0.53, 0.21));
    gradient += dot(lobe.rba - knob.rba, vec3(0.52, 0.41, 0.22));
    float shelter = smoothstep(-0.15, 0.28, folds + dot(remote.rba - cell.rba, vec3(0.65, 0.70, 0.33)));
    float haze = smoothstep(-0.19, 0.25, 1.43 * gradient + 0.15 * mottle - bank * 0.72);
    float light = haze * (1.0 - 0.78 * shelter);
    float rim = shell * (0.34 + 0.82 * exposure) * (0.14 + 1.86 * light);
    float plume = smoothstep(-0.45, 0.34, 1.63 * flow.z - 1.07 * folds + 0.43 * (lobe.b - 0.5));
    float hot = heat * plume * (0.04 + 1.65 * rim + 0.19 * exposure) * (1.0 - 0.83 * vapor);
    vec3 glow = mix(ember, incandescent, clamp(core * (0.22 + 0.56 * light) + 0.49 * hot, 0.0, 1.0));
    float exposureEdge = smoothstep(-0.15, 0.47, 0.36 * (fine.g - 0.5) + mottle + 0.38 * pocket);
    vec3 source = cold * (0.063 + 0.32 * haze + 0.64 * light + 1.47 * rim + 0.28 * exposureEdge) * (0.68 + 0.51 * lobe.g);
    source *= vec3(0.56, 0.80, 1.0) + haze * vec3(0.88, 0.43, 0.26);
    source += glow * (hot * (0.44 + 0.45 * core) + heat * (0.012 + 0.008 * core) * (0.54 + exposureEdge));
    source += discharge(p, grain) * (0.37 + 1.83 * rim + 0.31 * exposure);
    source *= lit;
    source += mix(ember, incandescent, 0.35 + 0.65 * heart) * sheet * (0.10 + 2.6 * heart * heart);
    scattered += remaining * mix(ember, incandescent, 0.25 + 0.5 * heart) * sheet * segment * (0.5 + 5.0 * heart * heart) * smoothstep(0.02, 0.2, t);
    float optical = (0.29 + 22.8 * vapor + 3.8 * shell) * (1.0 - 0.45 * fluid) * segment * smoothstep(0.0, 0.26, t);
    scattered += remaining * glow * (0.014 + 0.039 * core) * heat * (0.05 + 2.8 * plume)
      * (0.37 + 0.51 * light + 0.51 * rim + 0.41 * mottle) * segment * lit;
    float absorb = 1.0 - exp(-optical);
    scattered += remaining * absorb * source;
    ${gpu ? 'cloudDistance += remaining * absorb * t * span;' : ''}
    if (arcPower > 0.0 && arc.x <= endT * span) {
      scattered += vec3(0.49, 0.74, 1.0) * remaining * arcPower;
      arcPower = 0.0;
    }
    remaining *= 1.0 - absorb;
    if (remaining < 0.006) { break; }
  }
  float gap = remaining;
  // A hole still looks into the next bank, not a constant environment.
  // Widen the footprint past the last resolved lobe as visibility falls.
  float distanceOut = span;
  float wideHeat = smoothstep(0.19, 0.79, depth);
  for (int k = 0; k < 13; k++) {
    if (remaining < 0.006) { break; }
    float i = float(k);
    float pitch = (0.0031 + 0.00106 * i) / metric;
    float t = distanceOut + pitch * (0.53 + 0.88 * (fract(jitter + i * 0.618034) - 0.5));
    vec3 p = (eye + ray * t) * metric;
    vec3 flow = field(p * 4.7 + shift + 0.087 * drift).bar - vec3(0.5);
    vec3 coord = (p + 0.008 * flow) * vec3(6.7, 11.6, 8.2) + shift - drift * 0.14;
    vec4 cell = field(coord);
    vec4 tuft = field(p.zxy * 18.9 + shift.yzx + drift.zxy * 0.16 + 0.24 * cell.rba);
    float cover = dot(cell.rba, vec3(0.65, 0.70, 0.33)) + 0.28 * flow.x - 0.85;
    float high = smoothstep(-0.2, 0.36, cover + 0.47 * (tuft.r + tuft.b - 1.0));
    float ledge = smoothstep(-0.30, 0.43, 1.12 * flow.z + 0.81 * tuft.b - 0.44 + 0.33 * (tuft.r - 0.5));
    vec3 light = cold * (0.26 + 2.1 * ledge) + wideHeat * mix(ember, incandescent, ledge)
      * (0.14 + 0.75 * core + 0.31 * ledge);
    float opacity = 1.0 - exp(-pitch * metric * (13.0 + 212.0 * high + 1.74 * i * i));
    scattered += remaining * opacity * light * (0.26 + 0.92 * ledge) * (1.0 - 0.66 * high) * lit;
    ${gpu ? 'cloudDistance += remaining * opacity * t;' : ''}
    remaining *= 1.0 - opacity;
    distanceOut += pitch;
  }
  // The heart shows through the gaps, and faintly through everything. Slow masses turn over in it.
  vec4 mass = field(eye * (metric * 1.7) + ray * 0.17 + shift + 0.06 * drift);
  vec4 part = field(ray.zxy * 0.43 + eye.yzx * (metric * 2.6) + 0.22 * mass.rgb + shift.zxy);
  heart *= mix(1.0, 0.16 + 1.9 * smoothstep(0.36, 0.68, 0.55 * mass.r + 0.45 * part.b), 0.25 + 0.75 * fluid);
  vec3 seen = mix(ember * 0.60, incandescent * 1.25, smoothstep(0.10, 0.85, heart)) * mix(1.0, 0.42, fluid);
  scattered *= 1.0 - 0.45 * fluid;
  scattered += seen * heart * (0.07 + 0.86 * smoothstep(0.0, 0.55, gap));
  return scattered;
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
  if (abs(d.y) > 0.96) {
    a += polarPressure(polarCell(d));
  }
  vec4 own = bandAt(d.y);
  float wave = sin((d.x * uDrift.x + d.z * uDrift.y) * 13.0 + d.y * 18.0 + uProfile.y);
  a.x += 1.7 * own.y - 2.0 * smoothstep(0.82, 0.995, abs(d.y)) + 0.7 * wave;
  return vec4(a.x, min(1.0, a.y), min(1.0, a.z), 0.83 * own.x + 0.5 * a.w);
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
  // Tall cells rise, tip downwind and spread under the inversion.
  // Lower cells keep their own condensation level and lateral extent.
  float rise = smoothstep(-1.0, 9.0, altitude);
  vec3 plume = advect + d * (0.00055 * altitude)
    + rise * (0.0065 * (bank.arb - vec3(0.5)) + east * (0.011 * (bank.r - 0.5)));
  vec4 cells = field(plume.zxy * 26.0 + 0.21 * bank.bra + shift.yzx);
  float swell = ((bank.b - 0.49) * 1.6 + (bank.a - 0.47) * 0.8) * (0.45 + 0.55 * stirred);
  float mass = swell * 0.72 + (cells.a - 0.48) * 1.13 + (cells.r - 0.5) * 0.76;
  float cap = 4.3 + 3.8 * bank.r + 2.4 * (cells.b - 0.5) + 1.65 * swell;
  float anvil = smoothstep(0.0, 0.88, rise) * (1.0 - smoothstep(cap, cap + 4.6, altitude));
  float core = mass - 0.20 * (1.0 - stirred) + 0.34 * air.z - 1.1 * air.y + anvil * (0.042 + 0.31 * (bank.r - 0.40));
  float top = air.x + 0.58 + 2.5 * swell + cap * smoothstep(0.085, 0.86, core) + 1.29 * air.z;
  float floorH = -1.7 + 2.9 * (cells.b - 0.5) - 2.6 * air.z + 0.21 * air.x - 3.4 * swell;
  float tower = min(min(top - h, h - floorH), 9.4 * (core - 0.058));
  // Inside the eye the upper convection subsides. Expose isolated
  // sunlit banks rising from the lower deck, well below the eye wall.
  float updraft = air.y * smoothstep(0.055, 0.51, mass);
  float sea = -7.5 + 0.42 * air.x + 5.2 * swell + 3.1 * (cells.r - 0.5) + 5.2 * updraft - h;
  return vec4(tower, sea, top, bank.g);
`)
    + fn('float', 'shadeBank', 'vec3 p, vec3 sun, vec4 air, vec3 shift, float travel', `
  vec3 q = p + 0.001 * travel * sun;
  float h = (length(q) - 1.0) * 1000.0;
  if (h > 19.0) { return 0.0; }
  vec4 b = column(q, h, air, shift);
  return smoothstep(-1.25, 1.65, max(b.x, b.y));
`)
    + fn('float', 'directBeam', 'vec3 p, vec3 sun, vec4 air, vec3 shift, float grain, float farView', `
  // Reuse the closest blocker for the resolved shadow at the rim.
  // Far banks only need the energy passing through the broad column.
  vec3 q = p + sun * (0.00055 + 0.00056 * farView);
  float h = (length(q) - 1.0) * 1000.0;
  vec4 bank = column(q, h, air, shift);
  float a = smoothstep(-1.25, 1.65, max(bank.x, bank.y));
  float b = shadeBank(p, sun, air, shift, 4.2);
  float c = shadeBank(p, sun, air, shift, 10.5);
  float tau = 1.48 * a + 2.06 * b + 1.51 * c;
  if (farView < 1.0) {
    // Let each crest shadow the next wrinkle. Evaluate the same folded
    // surface toward the star, including the column's varying noise offset.
    vec4 tuft = field(q * 64.0 + shift + vec3(bank.w * 0.15));
    float lobe = smoothstep(0.21, 0.77, tuft.a + 0.44 * (tuft.r - 0.5));
    float ridge = (tuft.r - 0.5) * 2.8 + (tuft.g - 0.52) * 1.28;
    // Include the same fine erosion on the sunward face. Otherwise a
    // bright rim can be buried under the smooth shadow of its parent.
    vec4 chip = field(q.yzx * 218.0 + tuft.rab * 0.22 + shift.zxy);
    ridge += (chip.r - 0.52) * 1.55 + (chip.g - 0.48) * 0.88;
    float margin = max(bank.x, bank.y) + ridge * 0.82 + (lobe - 0.54) * 0.86;
    float shadowing = smoothstep(-0.52, 0.68, margin);
    tau += (1.0 - farView) * (1.53 * shadowing - 0.95 * a + 1.02 * (ridge - grain));
  }
  return exp(-max(0.0, tau));
`)
    + fn('float', 'wisp', 'vec3 p, vec3 shift, float blur', `
  // Shear the plumes in latitude and let the cooler upper strands
  // drift away from the core. Never stretch a single sample across
  // the full depth of a glancing ray.
  vec3 east = vec3(-p.z, 0.0, p.x);
  float shear = 0.69 * (length(p) - 1.0135);
  vec4 bank = field(p * 8.3 + shift.zxy);
  vec3 wind = bank.arg - vec3(0.5);
  vec3 arc = p + 0.027 * wind - east * (0.008 * wind.x + shear);
  vec4 swash = field(arc * vec3(13.0, 29.0, 13.0) + shift + wind.yzx * 0.29);
  vec3 bent = arc + 0.008 * (swash.bra - vec3(0.5));
  vec4 strand = field(bent.zxy * vec3(43.0, 43.0, 142.0) + shift);
  vec4 fine = field(bent * vec3(106.0, 331.0, 106.0) + strand.bra * 0.17 + shift.yzx);
  float envelope = smoothstep(0.31, 0.73, bank.r + 0.51 * wind.z);
  float strandMask = smoothstep(0.49, 0.90, swash.a + 0.66 * (swash.b - 0.5)
      + (0.85 - 0.68 * blur) * (strand.r - 0.5) + 0.41 * (1.0 - blur) * (fine.g - 0.5));
  return envelope * strandMask;
`)
    + fn('vec3', 'veilPath', 'vec3 start, vec3 ray, float ta, float tb, vec3 shift', `
  // Find each crossing of the ice-rich shear layer, including the case
  // where the observer is in the layer. The two sides of the limb meet
  // at closest approach. Integrate the resulting optical depth below.
  float a = max(0.0, ta);
  float span = tb - a;
  if (span <= 0.000001) { return vec3(0.0); }
  if (span >= 0.102) { return vec3(a, 1.0 / span, 0.015 * 0.074 * 0.036); }
  float blur = smoothstep(0.015, 0.052, span);
  vec3 mid = start + (a + 0.5 * span) * ray;
  vec3 delta = ray * (0.276 * span);
  float vapor = 0.48 * wisp(mid, shift, blur)
    + 0.26 * (wisp(mid - delta, shift, blur) + wisp(mid + delta, shift, blur));
  float density = mix(vapor, 0.074, smoothstep(0.027, 0.102, span));
  return vec3(a, 1.0 / span, 0.015 * density * min(0.036, span));
`)
    + fn('vec4', 'giantMedium', 'vec3 eye, vec3 ray, float jitter', `
  float radius = length(eye);
  vec3 shift = vec3(uSeed, 0.025 * sin(uPhase), 0.025 * cos(uPhase));
  vec3 arc = channel(eye, ray);
  vec3 deepColor = vec3(0.0);
  if (radius < 0.989) {
    deepColor = interior(eye, ray, shift, jitter, arc);
    if (radius < 0.979) { return vec4(deepColor, 1.0); }
  }
  float b = dot(eye, ray);
  float impact2 = dot(cross(eye, ray), cross(eye, ray));
  float disc = 1.026 * 1.026 - impact2;
  float halfChord = sqrt(max(disc, 0.0));
  float entry = max(0.0, -b - halfChord);
  float leave = -b + halfChord;
  if (disc <= 0.0 || leave <= entry) { return vec4(0.0); }
  // A local step budget is not a visibility distance. At the top of
  // the atmosphere a tangent ray can still have half a radius to go.
  // Stop early only on the inbound side of the optically thick deck.
  float chordLength = leave - entry;
  float minR2 = impact2 + max(0.0, b + entry) * max(0.0, b + entry);
  // Beyond 0.68 R the ray has either exited or crossed the dense
  // interior (the longest chord tangent to 0.97 R is 0.669 R).
  float span = min(0.68, chordLength);
  // Integrate the actual path in a slowly varying pressure field. Four
  // knots cost less than evaluating every vortex at every ray step.
  vec3 start = eye + ray * entry;
  vec4 a0 = pressure(normalize(start));
  vec4 a1 = pressure(normalize(start + 0.019 * ray));
  vec4 a2 = pressure(normalize(start + 0.071 * ray));
  vec4 a3 = pressure(normalize(start + 0.208 * ray));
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
  float coverage = mix(nadir, 1.0, smoothstep(0.0, 0.17, entry));
  float chart = coverage * smoothstep(0.023, 0.085, coverage);
  vec3 pigmentMap = vec3(0.0);
  if (chart > 0.0) {
    // Seen aslant, a spot of the map covers a long strip of cloud
    float slant = max(0.10, -dot(pole, ray));
    Deck deck = weatherDeck(pole, max(0.00008, focusT * 0.00145 / sqrt(slant)));
    pigmentMap = deck.color;
  }
  // At grazing angles a point on the mean sphere can be hundreds of km
  // behind the cloud in front of the windshield. Follow the first bank
  // instead, so neither its pigment nor an orbital ring shadow floats.
  vec3 litPole = normalize(start + ray * min(0.026, focusT - entry));
  vec3 key = giantDay(litPole, ray, uSunA, uFluxA);
  vec3 fill = giantDay(litPole, ray, uSunB, uFluxB);
  vec3 auroral = ovalIrradiance(litPole);
  vec3 bounceLight = ringFill(litPole) + auroral;
  float limb = mix(1.0, limbLight(pole, ray), smoothstep(0.12, 0.85, entry));
  key *= limb;
  fill *= limb;
  vec3 flux = key + fill + bounceLight;
  float forward = max(0.0, dot(ray, uSunA));
  float conjugate = max(0.0, dot(ray, uSunB));
  vec3 sunlightA = key * (1.11 + 0.39 * pow(forward, 4.0) + 1.22 * pow(forward, 25.0));
  vec3 sunlightB = fill * (1.11 + 0.39 * pow(conjugate, 4.0) + 1.22 * pow(conjugate, 25.0));
  vec3 hazeColor = mix(vec3(0.197, 0.384, 0.78), vec3(0.083, 0.34, 0.68), uIce);
  hazeColor = mix(hazeColor, uVeil.rgb * 0.62, 0.40);
  // The gas the ship is in, broadly: its own cloud, and the pale heads that rise out of it
  vec4 around = cloudAt(litPole, 0.006).dye;
  stirred = stirring(bandAt(litPole.y).w, a0.z);
  vec3 brow = mix(dyed(1.0, around.z), vec3(1.0, 0.98, 0.94), 0.45) * 1.12;
  // High aerosol has a soft forward lobe, narrow around each star. It
  // disappears with the path length in space and behind the first cloud.
  vec3 scattering = hazeColor * (vec3(0.009) + flux * (0.65 + 0.16 * forward));
  scattering += key * (0.023 + 0.136 * pow(forward, 6.0) + 0.51 * pow(forward, 30.0) + 3.9 * pow(forward, 248.0));
  scattering += fill * (0.023 + 0.136 * pow(conjugate, 6.0) + 0.51 * pow(conjugate, 30.0) + 3.9 * pow(conjugate, 248.0));
  float distant = smoothstep(0.03, 0.48, entry);
  float nearWeight = 1.0 - smoothstep(1.005, 1.041, radius);
  // A low, grazing view crosses many more columns than a vertical dive.
  // Spend the extra intervals on silhouettes, never on a distant disk.
  float skim = nearWeight * (1.0 - smoothstep(0.12, 0.55, abs(b)));
  float steps = mix(98.0, 46.0, distant) + 18.0 * skim;
  float metric = localScale();
  float mistScale = sqrt(metric);
  float nearStride = mix(0.00016 / mistScale, 0.00037, 1.0 - nearWeight) + 0.00086 * distant;
  // Resolve the lighting of a whole cloud field as its footprint shrinks.
  // The regional colour is reflected by the same banks, not a second disk
  // added behind them. Broad indirect light keeps the storm lanes visible.
  vec3 reflected = (flux + vec3(0.008)) * pigmentMap;
  vec3 base = dyed(around.x, around.z);
  float arcPower = arc.y;
  // Integrate the clear air above the first possible bank in one
  // interval. The softened secant keeps the starting distance continuous
  // at a grazing angle and reserves fine steps for actual cloud.
  float approach = max(0.0, -dot(start, ray));
  float lead = min(span, max(0.0, length(start) - 1.0185) / sqrt(0.024 + approach * approach));
  float leadH = (length(start + ray * (lead * 0.5)) - 1.0) * 1000.0;
  float trans = exp(-3.1 * (1.0 - smoothstep(6.0, 26.0, leadH)) * lead);
  vec3 accum = (1.0 - trans) * scattering;
  float previous = lead;
  // Mean and spread of the actual light receivers along this ray.
  // Keep the moments relative to the atmospheric entry for precision.
  vec3 moments = vec3(0.0);
  float c = b + entry;
  float skyOuter = sqrt(max(0.0, 1.016 * 1.016 - impact2));
  float skyInner = sqrt(max(0.0, 1.011 * 1.011 - impact2));
  vec3 iceIn = veilPath(start, ray, -c - skyOuter, -c - skyInner, shift);
  vec3 iceOut = vec3(0.0);
  // A chord through the opaque lower deck never reaches the far veil.
  if (c >= 0.0 || impact2 > 0.976) {
    iceOut = veilPath(start, ray, -c + skyInner, -c + skyOuter, shift);
  }
  // Move continuously along the ray: a hard step retry based on a
  // density threshold changes both the lighting and where the following
  // strata land. It cuts rectangular facets into a grazing silhouette.
  // Shift the integration grid itself between pairs of rays. Each
  // pair still covers both halves of a stratum, but the boost in
  // stride doesn't lock neighbouring rays into the same depth slices.
  float shiftGrid = fract(jitter * 2.0) - 0.5;
  float advance = nearStride * (1.0 + 1.04 * shiftGrid);
  for (int i = 0; i < 118; i++) {
    float indexF = float(i);
    float segment = min(span - previous, advance);
    float endT = previous + segment;
    float stagger = mix(0.54, 0.85, smoothstep(0.00018, 0.00064, segment));
    float phaseJitter = fract(jitter + indexF * 0.618034) - 0.5;
    float u = previous + segment * (0.5 + stagger * phaseJitter);
    float t = entry + u;
    vec3 p = start + ray * u;
    float h = (length(p) - 1.0) * 1000.0;
    vec4 air = mix(a0, a1, min(1.0, u / 0.019));
    air = mix(air, a2, clamp((u - 0.019) / 0.052, 0.0, 1.0));
    air = mix(air, a3, clamp((u - 0.071) / 0.137, 0.0, 1.0));
    // A long grazing path through the lower aerosol layer loses
    // transmission even where there is no individual convective tower.
    float haze = (1.0 - smoothstep(6.0, 26.0, h)) * 0.0031
      + 0.0049 * (1.0 - smoothstep(-1.5, 8.0, h));
    // Dense gas still absorbs starlight in holes between the lower
    // banks. Integrate this only below the deck, including on ascent.
    float lowerHaze = 0.36 * (1.0 - smoothstep(-14.0, -7.0, h));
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
    float unresolved = confidence * t / (t + 0.062);
    float vapor = 0.0;
    float clearance = 1.0;
    float ice = 0.0;
    if (previous < -c + skyOuter && endT > -c - skyOuter) {
      float veil = 0.0;
      // The exact interval integral avoids aliasing wisps against the
      // coarser steps at the horizon, even if a single step spans them.
      vec3 layer = iceOut;
      if (previous < -c) {
        float a = (previous - iceIn.x) * iceIn.y;
        float z = (endT - iceIn.x) * iceIn.y;
        veil = smoothstep(0.0, 1.0, z) - smoothstep(0.0, 1.0, a);
        ice = veil * iceIn.z;
      }
      float f = (previous - layer.x) * layer.y;
      float g = (endT - layer.x) * layer.y;
      float crossing = smoothstep(0.0, 1.0, g) - smoothstep(0.0, 1.0, f);
      ice += crossing * layer.z;
      if (uIce > 0.5 && (veil + crossing) > 0.0) {
        float chord = 1.0 / max(0.001, ${gpu ? 'select(layer.y, iceIn.y, veil > 0.0)' : 'veil > 0.0 ? iceIn.y : layer.y'});
        float blur = smoothstep(0.002, 0.017, segment);
        float crystal = iceStream(normalize(p), blur);
        float resolved = 1.0 - smoothstep(0.30, 0.90, t);
        vec4 plume = field(p.zxy * vec3(82.0, 82.0, 162.0) + shift);
        float detail = smoothstep(0.34, 0.72, plume.r + 0.51 * (plume.b - 0.5));
        float condensate = mix(0.96, 0.09 + 1.69 * detail, resolved);
        ice += (veil + crossing) * 0.23 * min(chord, 0.014) * crystal * condensate;
      }
      ice *= (1.0 - 0.78 * air.y) / max(0.000001, segment);
    }
    // Under the decks direct light is extinct. Continue integrating
    // the local shear, without tracing a sun ray through every lobe
    // between here and the weather surface.
    float basal = 1.0 - smoothstep(-13.0, -10.0, h);
    vec3 local = scattering;
    if (h < 20.0 && h > -13.0) {
      vec4 bank = column(p, h, air, shift);
      float body = max(bank.x, bank.y);
      clearance = smoothstep(0.65, 5.85, -body);
      float closeUp = 1.0 - smoothstep(0.015, 0.10, t);
      if (body > -2.1) {
        vec4 lobes = field(p * 64.0 + shift + vec3(bank.w * 0.15));
        vec4 erosion = field(p.yzx * 218.0 + lobes.rab * 0.22 + shift.zxy);
        // A footprint can span several wisps on a grazing ray. Fade the
        // highest octave before its phase becomes screen-space noise.
        float footprint = max(segment, 0.0011 * t);
        float fineWeight = closeUp * (1.0 - smoothstep(0.00027, 0.00115, footprint));
        float micro = 0.0;
        if (fineWeight > 0.0) {
          vec4 fine = field(p.zxy * 747.0 + erosion.bgr * 0.23 + shift);
          micro = fineWeight * (fine.g + fine.r - 1.0);
          float resolved = 1.0 - smoothstep(0.00014, 0.00055, footprint * mistScale);
          if (resolved > 0.0) {
            vec4 flecks = field(p.yzx * (891.0 * mistScale) + fine.grb * 0.19 + shift.yzx);
            micro += 0.46 * resolved * (flecks.r + flecks.g - 1.0);
          }
        }
        // A cell smaller than the ray step changes too fast for a single
        // sample. Integrate its mean and widen the edge by its lost variance.
        float detail = 1.0 - smoothstep(0.00036, 0.0026, footprint);
        float envelope = 1.0 - smoothstep(0.00135, 0.0065, footprint);
        float grain = (lobes.r - 0.5) * 2.8 + (lobes.g - 0.52) * 1.28
          + ((erosion.r - 0.52) * 1.55 + (erosion.g - 0.48) * 0.88) * (0.39 + 0.61 * detail)
          + micro * (0.21 + 0.76 * detail);
        // Fold back the margin into rounded heads instead of stamping a
        // bright flat outline on every noisy sample. Preserve the dense core.
        float scallop = smoothstep(0.21, 0.77, lobes.a + 0.44 * (lobes.r - 0.5));
        float signedEdge = body + (grain * 0.82 + (scallop - 0.54) * 0.86) * (0.60 + 0.40 * envelope);
        float feather = 0.33 + 0.34 * (1.0 - detail) + 0.49 * (1.0 - envelope);
        float condensate = smoothstep(-feather, feather, signedEdge);
        vapor = condensate * (0.36 + 0.64 * condensate) * (0.97 + 1.52 * lobes.b);
        if (vapor > 0.002) {
          float lower = smoothstep(-1.0, 1.0, bank.y - bank.x);
          float relative = mix(h - bank.z, signedEdge * -1.0, lower);
          float openness = smoothstep(-5.3, 0.45, relative);
          float brim = smoothstep(0.0, 6.0, h - air.x) * (1.0 - lower);
          float inner = 1.0 - smoothstep(-17.0, -8.0, h);
          float lightingWidth = max(max(0.76 * smoothstep(0.00085, 0.0036, segment), distant), smoothstep(0.14, 0.33, t));
          float beam = 0.0;
          if (dot(key, key) > 0.00001) {
            beam = directBeam(p, uSunA, air, shift, grain, lightingWidth);
          }
          vec3 direct = sunlightA * beam;
          if (dot(fill, fill) > 0.002) {
            direct += sunlightB * directBeam(p, uSunB, air, shift, grain, lightingWidth);
          }
          vec3 head = brow;
          float regional = confidence * t / (t + 0.028);
          vec3 eyeTint = base * 0.8;
          vec3 pigment = mix(mix(base, eyeTint, air.y), pigmentMap,
            mix(0.40 + 0.29 * bank.w, 1.0, regional) * confidence);
          vec3 dye = mix(pigment, head, (0.13 + 0.72 * brim) * (1.0 - lower) * (1.0 - 0.57 * regional));
          dye *= 1.0 - lower * (0.13 + 0.12 * air.y);
          float crest = lower * air.y * smoothstep(-8.1, -3.2, h) * (1.0 - regional);
          dye = mix(dye, head, 0.64 * crest);
          vec3 ambient = mix(vec3(0.018, 0.032, 0.071), vec3(0.083, 0.135, 0.254), openness);
          float exposed = 1.0 - smoothstep(-0.2, 1.7, signedEdge);
          // Diffuse skylight reaches the protruding heads even when a
          // neighbouring tower occludes the star. Keep recesses cool.
          float face = closeUp * exposed * clamp(0.75 * grain + micro, -0.75, 0.85);
          ambient *= 1.0 + 0.54 * face;
          direct *= 1.0 + 0.31 * face;
          float powder = 1.0 - (0.46 - 0.26 * forward) * exp(-2.2 * vapor);
          vec3 silver = (0.058 + 0.49 * forward * forward) * exposed * head;
          local = 0.007 * hazeColor + (1.0 - inner) * (flux * ambient * (vec3(0.45) + 0.63 * dye)
            + direct * (dye + silver) * (1.05 + 0.37 * grain) * powder);
          local += auroral * (0.16 + 0.61 * exposed + 0.50 * brim) * (0.42 + 0.41 * grain) * openness;
          // Retain the warm/cold circulation signature in light bounced
          // off the deep deck. Deposit this only where there is vapour.
          float relief = 1.0 - smoothstep(0.05, 0.55, t);
          float illumination = 0.77 + 0.15 * openness + 0.19 * beam + 0.05 * brim
            + relief * (0.43 * beam - 0.27 + 0.22 * grain);
          vec3 diffuse = reflected * illumination;
          float indirect = mix(0.08 * confidence + 0.78 * unresolved, 0.09 * confidence + 0.85 * unresolved, lower);
          indirect += (1.0 - indirect) * uIce * confidence * smoothstep(0.08, 0.63, t) * 0.53;
          local = mix(local, diffuse, indirect);
          // Cold scattered light on the nightward ascent. No direct
          // sunlight through the planet and no rim outside the volume.
          float bounce = 0.35 + exposed + 0.43 * grain;
          local += hazeColor * (0.008 + 0.013 * bounce) * (1.0 - regional) + discharge(p, grain);
          // Nearby condensate changes the visible free path as we enter
          // a tower. Remain in the body frame even when flying backwards.
          float mistRange = t * mistScale;
          if (mistRange < 0.009 && signedEdge > -0.32) {
            // Advected condensate strands open sight lines through a
            // dense bank. Cooler cores occlude light from the billows
            // behind them. Resolve broad forms before fine erosion.
            float mist = (1.0 - smoothstep(0.0012, 0.009, mistRange)) * smoothstep(-0.32, 0.35, signedEdge);
            vec3 wind = vec3(-p.z, 0.0, p.x) * (0.00037 * air.w * h);
            vec3 scale = vec3(191.0, 296.0, 178.0);
            vec3 coord = (p - wind) * metric * scale + shift
              + lobes.bra * 0.19 + vec3(0.0, 0.08 * sin(uFlow), 0.0);
            vec4 fold = field(coord);
            float mass = (fold.a - 0.5) * 1.64 + (fold.b - 0.5) * 1.82 + 0.19 * grain;
            float fleck = smoothstep(-0.15, 0.31, mass + 0.27 * micro);
            float opening = 1.0 - fleck;
            float curl = 4.0 * opening * fleck;
            float path = smoothstep(0.0, 0.0027, mistRange);
            vapor *= mix(1.0, (0.035 + 1.28 * fleck) * (0.07 + 0.93 * path), mist);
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
            local *= 1.0 + mist * (0.25 * curl - 0.88 * fleck + 0.75 * lit);
            local *= 1.0 - 0.34 * mist * (1.0 - folds);
            local += mist * (0.16 + 0.88 * lit) * (0.64 * curl + 0.28 * opening)
              * (flux * ambient + 0.074 * hazeColor);
          }
        }
      }
    }
    if (basal > 0.0) {
      // A continuous pressure fog hides the handoff into the deep
      // columns. Match the return flow in the convective field.
      vec4 eddy = field(p.zxy * 65.0 + shift + vec3(0.13 * cos(uFlow), 0.0, 0.13 * sin(uFlow)));
      vec4 thin = field(p.yzx * 241.0 + 0.18 * eddy.rba + shift.yzx);
      float billow = eddy.r + eddy.b + 0.65 * (thin.b + thin.r - 1.0) - 1.0;
      float veil = smoothstep(-0.15, 0.22, billow);
      float path = smoothstep(0.0007, 0.0048, t);
      lowerHaze *= 1.0 - 0.89 * basal * (1.0 - path);
      float buried = (0.25 + 1.14 * veil) * (0.04 + 0.96 * path);
      vec3 cold = hazeColor * (0.0015 + 0.098 * (1.0 - veil) + 0.067 * thin.g * thin.g);
      float emissive = buried * basal;
      float total = vapor * (1.0 - basal) + emissive;
      local = (local * vapor * (1.0 - basal) + emissive * (cold + discharge(p, thin.r - 0.5))) / max(0.00001, total);
      vapor = total;
    }
    vapor *= mix(1.0, mistScale, 1.0 - smoothstep(0.001, 0.009, t * mistScale));
    float density = vapor + haze + lowerHaze + ice;
    vec3 underLight = mix(0.022 * hazeColor, reflected, unresolved);
    vec3 source = (scattering * haze + underLight * lowerHaze
      + local * vapor + (vec3(0.02) + flux * 1.20) * ice) / max(0.000001, density);
    float tau = density * (1000.0 * segment);
    float absorb = 1.0 - exp(-tau);
    float covered = trans * absorb;
    moments += covered * (vapor + ice + 0.30 * lowerHaze) / max(0.000001, density) * vec3(1.0, u, u * u);
    accum += covered * source;
    if (arcPower > 0.0 && arc.x <= entry + endT) {
      accum += vec3(0.49, 0.74, 1.0) * trans * arcPower;
      arcPower = 0.0;
    }
    trans *= 1.0 - absorb;
    if (trans < 0.006) { trans = 0.0; break; }
    if (endT >= span || indexF >= steps) { break; }
    previous = endT;
    // Estimate free path from the slow-varying envelope only. Bound
    // growth in gaps where the next column could be just out of reach.
    float empty = max(smoothstep(8.0, 17.0, h - air.x), air.y * smoothstep(-8.0, -0.5, h - air.x));
    float flight = smoothstep(0.0015, 0.009, t);
    float budget = min(0.00165, endT * 0.014) + nearWeight * 0.00010 * flight;
    float stride = nearStride + budget + flight * ((0.00073 + 0.0014 * distant) * clearance + 0.00150 * empty);
    stride *= 1.0 - 0.32 * skim * (1.0 - clearance) * flight;
    stride = mix(stride, 0.00041 + 0.00063 * flight, basal);
    // Reserve the tail of the budget for the long path above the
    // horizon. The steep final ramp always traverses the whole chord.
    float tail = clamp((indexF / steps - 0.57) / 0.43, 0.0, 1.0);
    float t2 = tail * tail;
    float t4 = t2 * t2;
    advance = stride * (1.0 + 0.038 * shiftGrid) + (120.0 / steps) * t2 * (0.0038 + t4 * (0.010 + 0.24 * t4 * t2));
  }
  // Close the deep end of a descending path. Behind broken banks the
  // sightline ends in gas, independently of any backing mesh or the stars.
  // The planet's occultation is determined by the closest approach
  // along the forward ray, not by the altitude at the end of the chord.
  // Inside the weather layer an outward view can still see the sky.
  float horizon = sqrt(clamp(radius * radius - 1.0, 0.000144, 0.0049));
  float remainingGas = trans * (1.0 - smoothstep(1.0, 1.012, minR2)) * smoothstep(0.0, horizon, -b);
  accum += remainingGas * mix(scattering, 0.022 * hazeColor, smoothstep(0.0, 0.02, 1.0 - minR2));
  float alpha = 1.0 - trans + remainingGas;
  vec3 color = accum / max(0.0001, alpha);
  // Resolve the angular light source at the visible bank, not a flat
  // sphere. Widely separated layers receive a broader penumbra.
  if (moments.x > 0.001 && (uRingShadowEnabled > 0.5 || uOcculter.w > 0.0)) {
    float depth = moments.y / moments.x;
    float spread = sqrt(max(0.0, moments.z / moments.x - depth * depth));
    vec3 receiver = start + ray * depth;
    // Only depth differences transverse to a shadow soften it. Looking
    // along the light shaft leaves the projected bands well separated.
    float broadening = min(0.022, spread);
    float baseBlur = 0.0025 + min(0.005, 0.001 * entry);
    float slopeA = dot(uRingNormal, ray) - dot(uRingNormal, uSunA) * dot(uSunA, ray);
    float blur = baseBlur + abs(slopeA) * broadening;
    vec3 blocked = key * (vec3(1.0) - skyTransmission(receiver, uSunA, uStarSize.x, blur));
    if (dot(fill, fill) > 0.00001) {
      float slopeB = dot(uRingNormal, ray) - dot(uRingNormal, uSunB) * dot(uSunB, ray);
      blocked += fill * (vec3(1.0) - skyTransmission(receiver, uSunB, uStarSize.y, baseBlur + abs(slopeB) * broadening));
    }
    color *= vec3(1.0) - blocked * smoothstep(0.0, 0.73, moments.x) / (flux + vec3(0.011));
  }
  // Curtains emit independently of the shadow falling on the bank.
  vec3 airglow = skyOval(start, ray, 0.00121 * (entry + 0.032), max(0.0, trans - remainingGas));
  float opacity = max(alpha, min(0.089, airglow.b * 0.41));
  color = (color * alpha + airglow) / max(0.0001, opacity);
  alpha = opacity;
  float deep = 1.0 - smoothstep(0.979, 0.989, radius);
  ${gpu ? `float meanRange = entry + moments.y / max(0.0001, moments.x);
  float atmosphericRange = mix(focusT, meanRange, smoothstep(0.0, 0.23, moments.x));
  cloudDistance = mix(atmosphericRange, cloudDistance, deep);` : ''}
  return vec4(mix(color, deepColor, deep), mix(alpha, 1.0, deep) * uBlend);
`);
  if (!gpu) return code;
  return code.replace(/\b(float|vec[34]|Deck) (\w+) =/g, 'var $2 =')
    .replace(/\bfloat\b/g, 'f32').replace(/\bvec([34])\b/g, 'vec$1f')
    .replace(/int (\w+) = 0/g, 'var $1 = 0')
    .replace(/\bu[A-Z]\w*/g, name => name === 'uCloud' || name === 'uCloudSampler' ? name : 'U.' + name);
}
