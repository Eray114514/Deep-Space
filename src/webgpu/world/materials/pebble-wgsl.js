// What a stone of a river's bar is shaped like and made of, from one number of
// its own. The stones near by (shingle-stones-wgsl.js) and the picture of them
// further off and under water (tools/bake-shingle.mjs) are both made with this,
// so that a stone keeps its form and its colours whichever way it is drawn.
export const PEBBLE_WGSL = /* wgsl */`
fn pebbleHash(seed: u32, k: u32) -> vec3f {
  var v = vec3u(seed, k * 0x9e3779b9u + 1u, seed ^ (k * 0x85ebca6bu)) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3f(v >> vec3u(8u)) / 16777216.0;
}
fn pebbleLattice(c: vec3i, seed: u32) -> f32 {
  var h = (u32(c.x) * 0x8da6b343u) ^ (u32(c.y) * 0xd8163841u) ^ (u32(c.z) * 0xcb1ab31fu) ^ seed;
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  h = (h ^ (h >> 13u)) * 0x297a2d39u;
  return f32((h ^ (h >> 16u)) & 0xffffffu) / 16777215.0;
}
// Smooth from place to place, in w, and the way it climbs
fn pebbleNoise(p: vec3f, seed: u32) -> vec4f {
  let c = floor(p); let f = p - c; let i = vec3i(c);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  let a = pebbleLattice(i, seed);
  let b = pebbleLattice(i + vec3i(1, 0, 0), seed) - a;
  let c1 = pebbleLattice(i + vec3i(0, 1, 0), seed);
  let d = pebbleLattice(i + vec3i(0, 0, 1), seed);
  let ab = pebbleLattice(i + vec3i(1, 1, 0), seed);
  let ac = pebbleLattice(i + vec3i(1, 0, 1), seed);
  let bc = pebbleLattice(i + vec3i(0, 1, 1), seed);
  let abc = pebbleLattice(i + vec3i(1, 1, 1), seed);
  let ky = c1 - a; let kz = d - a;
  let kxy = ab - a - b - ky; let kyz = bc - c1 - d + a; let kzx = ac - a - b - kz;
  let kxyz = abc - ab - ac - bc + a + b + c1 + d - a;
  let value = a + b * u.x + ky * u.y + kz * u.z + kxy * u.x * u.y + kyz * u.y * u.z + kzx * u.z * u.x + kxyz * u.x * u.y * u.z;
  return vec4f(du * vec3f(b + kxy * u.y + kzx * u.z + kxyz * u.y * u.z,
    ky + kyz * u.z + kxy * u.x + kxyz * u.z * u.x,
    kz + kzx * u.x + kyz * u.y + kxyz * u.x * u.y), value);
}

// A ball with a few flats worn into it and every edge rolled round: how far out
// its skin is that way (over the half axes), and which way it faces there.
struct PebbleForm { lean: vec3f, out: f32 }
fn pebbleForm(q: vec3f, seed: u32) -> PebbleForm {
  var sum = 1.0;
  var lean = q;
  for (var k = 0u; k < 7u; k++) {
    let r = pebbleHash(seed, k + 1u);
    let n = normalize(r - 0.5 + 1e-4);
    let near = 1.0 / mix(0.74, 1.02, fract(r.x * 41.0 + r.z * 17.0));
    let d = dot(q, n) * near;
    if (d > 0.4) {
      let d2 = d * d; let t = d2 * d2 * d2 * d;
      sum += t * d;
      lean += n * (t * near);
    }
  }
  return PebbleForm(lean, inverseSqrt(sqrt(sqrt(sum))));
}

// A place on a stone's skin. way: how far along the way up, less than nothing
// below the rim it shows from above, and round it. up: the ground's, in the
// stone's frame.
fn pebbleDome(way: vec3f, up: vec3f, size: vec3f, seed: u32) -> vec3f {
  let rim = normalize(up / size);
  let side = normalize(cross(rim, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(rim.x) > 0.7)));
  let q = normalize(normalize(up * size) * way.x + side * way.y + cross(rim, side) * way.z);
  return q * pebbleForm(q, seed).out * size;
}

struct PebbleKind { colour: vec3f, speck: f32, band: f32, vein: f32, mottle: f32, polish: f32 }   // band, vein: how many of them have any
const PEBBLE_KINDS = array<PebbleKind, 10>(
  PebbleKind(vec3f(0.206, 0.205, 0.196), 0.14, 0.12, 0.07, 0.34, 0.50),   // greywacke
  PebbleKind(vec3f(0.150, 0.160, 0.166), 0.11, 0.08, 0.09, 0.28, 0.72),   // slate
  PebbleKind(vec3f(0.290, 0.282, 0.264), 0.10, 0.06, 0.03, 0.32, 0.62),   // limestone
  PebbleKind(vec3f(0.310, 0.300, 0.284), 0.85, 0.05, 0.03, 0.16, 0.50),   // granite
  PebbleKind(vec3f(0.150, 0.162, 0.145), 0.12, 0.10, 0.07, 0.26, 0.62),   // greenstone
  PebbleKind(vec3f(0.076, 0.078, 0.080), 0.14, 0.03, 0.06, 0.22, 0.78),   // basalt
  PebbleKind(vec3f(0.214, 0.180, 0.146), 0.20, 0.24, 0.03, 0.36, 0.32),   // brown sandstone
  PebbleKind(vec3f(0.270, 0.216, 0.152), 0.20, 0.22, 0.02, 0.40, 0.32),   // ochre
  PebbleKind(vec3f(0.155, 0.110, 0.092), 0.11, 0.10, 0.09, 0.28, 0.68),   // jasper
  PebbleKind(vec3f(0.460, 0.440, 0.400), 0.10, 0.05, 0.00, 0.50, 0.80));  // quartz
const PEBBLE_SHARE = array<f32, 10>(0.34, 0.58, 0.71, 0.79, 0.83, 0.89, 0.95, 0.968, 0.984, 1.01);

struct PebbleLook { colour: vec3f, rough: f32, bump: vec3f }
// at: metres in the stone's own frame; fine: metres of it to a pixel
fn pebbleLook(at: vec3f, seed: u32, size: vec3f, fine: f32) -> PebbleLook {
  let pick = pebbleHash(seed, 21u); let own = pebbleHash(seed, 22u);
  // (nearly all are one grey or another. What is white or red is small: a large one
  // would be known again in every tile that has it)
  let odd = pick.x * mix(1.0, 0.82, smoothstep(0.018, 0.034, size.y));
  var k = 0; for (; k < 9; k++) { if (odd < PEBBLE_SHARE[k]) { break; } }
  let kind = PEBBLE_KINDS[k];
  var colour = kind.colour * exp((own.x + own.y - 1.0) * mix(0.60, 0.42, smoothstep(0.03, 0.06, size.y)));
  colour *= mix(vec3f(1.0), vec3f(1.08, 1.0, 0.88), (own.z - 0.4) * 0.7);
  var bump = vec3f(0.0);
  let wide = size.y;
  let blot = pebbleNoise(at / (0.55 * wide) + own * 40.0, seed);
  colour *= 1.0 + kind.mottle * (blot.w - 0.5) * 1.5;
  bump += blot.xyz * 0.030;
  // an iron stain, or the pale rind where it has weathered
  let rind = pebbleNoise(at / (0.33 * wide) + pick * 71.0, seed ^ 7u);
  colour = mix(colour, colour * vec3f(1.22, 0.96, 0.66), kind.mottle * smoothstep(0.55, 0.80, rind.w) * step(0.72, own.y));
  if (pick.y < kind.band) {
    // beds, some thick and some thin, a little bent
    let across = normalize(pebbleHash(seed, 23u) - 0.5 + 1e-4);
    let step_ = mix(0.0022, 0.0075, own.z) * (0.6 + 6.0 * wide);
    let s = dot(at, across) / step_ + 0.9 * blot.w;
    let c = floor(s); let f = s - c; let u = f * f * (3.0 - 2.0 * f);
    let bed = mix(pebbleLattice(vec3i(i32(c), 3, 5), seed), pebbleLattice(vec3i(i32(c) + 1, 3, 5), seed), u);
    let seen = 1.0 - smoothstep(0.35 * step_, 1.4 * step_, fine);
    colour *= 1.0 + 0.30 * (bed - 0.5) * seen;
    bump += across * ((bed - 0.5) * 0.06 * seen);
  }
  let grain = 1.0 - smoothstep(0.0006, 0.0022, fine);
  if (grain > 0.0) {
    let a = pebbleNoise(at * 640.0, seed);
    let b = pebbleNoise(at * 360.0 + 9.0, seed ^ 3u);
    colour *= 1.0 + grain * (0.05 + kind.speck) * (1.9 * (a.w - 0.5) + 2.2 * (b.w - 0.5));
    if (kind.speck > 0.5) {
      colour = mix(colour, vec3f(0.060, 0.058, 0.056), grain * 0.62 * smoothstep(0.62, 0.70, b.w));
      colour = mix(colour, vec3f(0.44, 0.41, 0.385), grain * 0.40 * smoothstep(0.68, 0.76, a.w));
    }
    bump += (a.xyz * 0.13 + b.xyz * 0.17) * grain * mix(1.0, 0.35, kind.polish);
  }
  for (var j = 0u; j < 2u; j++) {
    let r = pebbleHash(seed, 24u + j);
    if (r.x > kind.vein) { continue; }
    let across = normalize(pebbleHash(seed, 27u + j) - 0.5 + 1e-4);
    let width = mix(0.0005, 0.0030, r.y * r.y) * (0.5 + 9.0 * wide);
    let off = abs(dot(at, across) - (r.z - 0.5) * 1.1 * wide + (blot.w - 0.5) * 0.10 * wide + (rind.w - 0.5) * 0.05 * wide);
    let there = smoothstep(0.5 * width + 0.7 * fine + 0.0002, 0.5 * width - 0.5 * fine, off) * min(1.0, width / (0.7 * fine + 1e-5));
    colour = mix(colour, vec3f(0.44, 0.425, 0.395), 0.85 * there);
  }
  // the river has ground them smooth: even dry they have a dull gleam against the light
  let rough = mix(0.74, 0.42, kind.polish) + 0.12 * (blot.w - 0.5);
  return PebbleLook(max(colour, vec3f(0.02)), rough, bump);
}

// Water fills the pores: the stone goes dark and its colours deep, and the film
// on it is smooth where the stone is not.
fn pebbleWet(look: PebbleLook, wet: f32) -> PebbleLook {
  let dark = pow(look.colour, vec3f(1.0 + 0.42 * wet)) * (1.0 - 0.16 * wet);
  return PebbleLook(dark, mix(look.rough, 0.11, wet), look.bump * mix(1.0, 0.18, wet));
}
`;
