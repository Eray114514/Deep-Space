// What a scan of bark cannot say about a whole bole.
//
// A scan is a square metre of one tree, and a rainforest giant wears it six
// times round and twenty times up. Close to, that is one even skin, and the same
// scar comes by again at every turn. What tells one bole from the next, and the
// north of it from the south, is larger than a scan or smaller than its texels:
// the crusts of lichen that grow out in rounds till they meet, the dark runs of
// the rain, the wrinkles across a smooth bark, moss with a thickness to it, and
// the flutes of the stem itself.
//
// All of it lies in the tree's own space, in metres, so it has no seam where the
// bark closes and is not drawn out over a swollen foot. It is for trees within a
// few dozen strides, and leaves the mean colour of the bark where it was: what
// takes over further out is the scan alone.
//
// Most of it is one soft noise asked for at many sizes. That is kept as a cube of
// CUBE texels that repeats: its slope along x, y and z over SLOPE, and its height.
import * as THREE from 'three';

export const BARK_SKIN = { from: 15, to: 32 };      // metres from the eye over which it goes
const CUBE = 64, CELLS = 8, SLOPE = 2.2;

let cube = null;
export function skinCube() {
  if (cube) return cube;
  const roll = (x, y, z) => { let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f); h = Math.imul(h ^ (h >>> 13), 0x5bd1e995); h = Math.imul(h ^ (h >>> 15), 0x27d4eb2f); return ((h ^ (h >>> 14)) >>> 8) / 16777216; };
  const at = new Float32Array(CELLS ** 3); for (let i = 0; i < at.length; i++) at[i] = roll(i % CELLS + 1, Math.floor(i / CELLS) % CELLS + 1, Math.floor(i / CELLS ** 2) + 1);
  // where each texel lies between its two corners, and how the way over runs there
  const low = [], high = [], u = [], du = [];
  for (let i = 0; i < CUBE; i++) { const p = (i + 0.5) * CELLS / CUBE, k = Math.floor(p), f = p - k; low.push(k); high.push((k + 1) % CELLS); u.push(f * f * f * (f * (f * 6 - 15) + 10)); du.push(30 * f * f * (f * (f - 2) + 1)); }
  const data = new Uint8Array(CUBE ** 3 * 4), byte = (v) => Math.round(255 * Math.min(1, Math.max(0, v))), slope = (v) => byte(0.5 + 0.5 * v / SLOPE);
  for (let z = 0, o = 0; z < CUBE; z++) for (let y = 0; y < CUBE; y++) for (let x = 0; x < CUBE; x++, o += 4) {
    const c = (i, j, k) => at[(k ? high[z] : low[z]) * CELLS * CELLS + (j ? high[y] : low[y]) * CELLS + (i ? high[x] : low[x])];
    const a = c(0, 0, 0), b = c(1, 0, 0), d = c(0, 1, 0), e = c(1, 1, 0), g = c(0, 0, 1), h = c(1, 0, 1), j = c(0, 1, 1), k = c(1, 1, 1), X = u[x], Y = u[y], Z = u[z];
    const xy = a - b - d + e, yz = a - d - g + j, zx = a - b - g + h, all = b + d + g + k - a - e - h - j;
    data[o] = slope(du[x] * (b - a + xy * Y + zx * Z + all * Y * Z)); data[o + 1] = slope(du[y] * (d - a + yz * Z + xy * X + all * Z * X)); data[o + 2] = slope(du[z] * (g - a + zx * X + yz * Y + all * X * Y));
    data[o + 3] = byte(a + (b - a) * X + (d - a) * Y + (g - a) * Z + xy * X * Y + yz * Y * Z + zx * Z * X + all * X * Y * Z);
  }
  cube = new THREE.Data3DTexture(data, CUBE, CUBE, CUBE); cube.name = 'bark-noise';
  cube.wrapS = cube.wrapT = cube.wrapR = THREE.RepeatWrapping; cube.minFilter = cube.magFilter = THREE.LinearFilter; cube.needsUpdate = true;
  return cube;
}

export const BARK_SKIN_WGSL = /* wgsl */`
fn skinBits(c: vec3i) -> u32 {
  let u = bitcast<vec3u>(c);
  var h = (u.x * 0x8da6b343u) ^ (u.y * 0xd8163841u) ^ (u.z * 0xcb1ab31fu);
  h = (h ^ (h >> 13u)) * 0x5bd1e995u;
  h = (h ^ (h >> 15u)) * 0x27d4eb2fu;
  return h ^ (h >> 14u);
}
// smooth noise in space: its slope, and in w its value, 0 to 1
fn skinNoise(p: vec3f) -> vec4f {
  let s = textureSampleLevel(skinCube, skinCubeSampler, p * 0.125, 0.0);
  return vec4f((s.xyz * 2.0 - 1.0) * ${SLOPE}, s.w);
}
// Crusts of lichen that have grown out till they met their neighbours, so that they
// lie side by side like the lands on a map, with bare bark where none took hold. x how
// much of one is here, y which it is, z how far in from its edge, w how near the dark
// line where two of them meet
fn skinCrusts(p: vec3f, share: f32, soft: f32) -> vec4f {
  let first = floor(p - 0.5);
  var near = 9.0; var next = 9.0; var which = 0.0; var here = false; var there = false;
  for (var n = 0; n < 8; n++) {
    let cell = first + vec3f(f32(n & 1), f32((n >> 1) & 1), f32(n >> 2));
    let bits = skinBits(vec3i(cell));
    let more = bits * 0x9e3779b1u;
    let at = cell + 0.5 + 0.62 * (vec3f(vec3u(more, more >> 8u, more >> 16u) & vec3u(255u)) / 255.0 - 0.5);
    // (some grow faster than others)
    let d = length(p - at) - 0.34 * f32(more >> 24u) / 255.0; let grows = f32(bits >> 24u) / 256.0 < share;
    if (d < near) { next = near; there = here; near = d; here = grows; which = f32(bits & 255u) / 255.0; }
    else if (d < next) { next = d; there = grows; }
  }
  let edge = next - near;
  let much = select(0.0, select(smoothstep(0.0, soft, edge), 1.0, there), here);
  return vec4f(much, which, saturate(edge * 2.5), select(0.0, 1.0 - smoothstep(0.0, 0.045, edge), here && there));
}
// Tufts: how high one stands here, 0 between them to 1 on top
fn skinTufts(p: vec3f) -> f32 {
  let first = floor(p - 0.5); var near = 9.0;
  for (var n = 0; n < 8; n++) {
    let cell = first + vec3f(f32(n & 1), f32((n >> 1) & 1), f32(n >> 2)); let bits = skinBits(vec3i(cell));
    let off = p - cell - 0.5 - 0.8 * (vec3f(vec3u(bits, bits >> 8u, bits >> 16u) & vec3u(255u)) / 255.0 - 0.5); near = min(near, dot(off, off));
  }
  return 1.0 - smoothstep(0.0, 0.85, sqrt(near));
}

// The noise is woven on a grid that stands as the stem stands. Asked for in line with it, what
// is cut out of the noise has the grid's corners; so each size of it is asked for at a slant of its own.
const SLANT = mat3x3f(0.36, 0.48, -0.80, -0.80, 0.60, 0.0, 0.48, 0.64, 0.60);
const ASLANT = mat3x3f(0.6442, -0.4256, 0.6355, 0.2933, 0.9048, 0.3087, -0.7064, -0.0125, 0.7077);

struct BarkSkin { albedo: vec3f, rough: f32, slope: vec3f, shade: f32 }
// p metres in the tree's own space; bark the scan's colour here, already of this tree;
// ridge 0 in a crack of it, 1 on a ridge; above metres above the ground; damp 0 to 1;
// px the metres of bark a pixel covers.
fn barkSkin(p: vec3f, bark: vec3f, ridge: f32, above: f32, seed: f32, damp: f32, px: f32, near: f32) -> BarkSkin {
  let layer = i32(U.uBark.x + 0.5);
  let plain = layer == 2;                       // smooth: beech, and the giants of the rainforest
  let ringed = layer == 3 || layer == 5;
  let own = vec3f(seed * 311.0, seed * 71.0, seed * 173.0);
  let q = p + own;
  let wet = U.uTreeMoss.a;
  var out = BarkSkin(bark, 0.0, vec3f(0.0), 1.0);

  // the stem is not a pipe: flutes and swellings
  let form = skinNoise(q * vec3f(2.3, 0.62, 2.3));
  let form2 = skinNoise(q * vec3f(6.1, 1.7, 6.1) + 13.0);
  let bulge = select(0.012, 0.05, plain);
  out.slope += (form.xyz * vec3f(2.3, 0.62, 2.3) + 0.4 * form2.xyz * vec3f(6.1, 1.7, 6.1)) * bulge;
  out.shade *= mix(1.0, 0.74 + 0.52 * saturate(form.w * 0.6 + form2.w * 0.4), select(0.35, 0.9, plain));

  // where the rain runs down: dark, a hand wide, feathering out along the stem
  let run = skinNoise(q * vec3f(8.3, 0.42, 8.3) + 5.0).w;
  let lane = skinNoise(q * vec3f(1.6, 0.21, 1.6) + 31.0).w;
  let streak = smoothstep(0.54, 0.74, run) * smoothstep(0.36, 0.66, lane) * select(0.32, 0.72, plain) * (0.45 + 0.55 * damp);

  // wrinkles across a smooth bark, a finger high and a hand or two long
  var wrinkle = 0.0;
  let seen = 1.0 - smoothstep(0.004, 0.013, px);
  if ((plain || ringed) && seen > 0.0) {
    let bend = 0.035 * (form2.w - 0.5);
    let w = skinNoise((q + vec3f(0.0, bend, 0.0)) * vec3f(3.4, 31.0, 3.4) + 57.0);
    let fine = skinNoise((q + vec3f(0.0, bend, 0.0)) * vec3f(7.0, 84.0, 7.0) + 91.0);
    let much = smoothstep(0.25, 0.75, form2.w);
    wrinkle = seen * (smoothstep(0.66, 0.86, w.w) * 0.55 * much + smoothstep(0.68, 0.86, fine.w) * 0.40);
    out.slope += seen * vec3f(w.x * 3.4, w.y * 31.0, w.z * 3.4) * (0.0016 * much);
  }

  // lichen: lands of a foot or two across, side by side, each a shade of its own and none
  // far from that of the bark; on the higher side, and least where the rain runs
  let share = select(select(0.34, 0.14, layer == 4), 0.74, plain) * (0.62 + 0.62 * fract(seed * 57.31)) * smoothstep(0.1, 1.3, above);
  // (their edges are lobed as a coast is: the slope of a noise is a displacement as good as any)
  let lobes = skinNoise(SLANT * q * 5.3 + 61.0); let bays = skinNoise(ASLANT * q * 13.0 + 47.0); let frill = skinNoise(SLANT * q * 31.0 + 83.0);
  let ragged = q + 0.050 * lobes.xyz + 0.022 * bays.xyz + 0.0085 * frill.xyz + vec3f(0.0, 0.016 * (ridge - 0.5), 0.0);
  // (against bare bark one ends in crumbs, further out on the ridges than in the cracks)
  let grit = 0.42 * ridge + 0.34 * frill.w + 0.24 * bays.w;
  var big = skinCrusts(ragged * vec3f(2.9, 2.1, 2.9), share, 0.42); big.x = select(0.0, smoothstep(0.30, 0.66, big.x + 0.9 * (grit - 0.5)), big.x > 0.0);
  // (and what they have left bare is taken in by young ones, a hand across)
  if (big.x < 0.98) {
    var young = skinCrusts((ragged + 0.012 * bays.zxy) * vec3f(9.1, 7.4, 9.1) + 29.0, 0.30 + 0.42 * share, 0.5); young.x = 0.72 * select(0.0, smoothstep(0.34, 0.74, young.x + 0.9 * (grit - 0.5)), young.x > 0.0);
    if (young.x > big.x) { big = young; }
  }
  // (and spots of others, each by itself, a coin or two wide)
  let spots = skinNoise(ragged * vec3f(9.5, 7.6, 9.5) + 19.0).w; let small = vec2f(seen * smoothstep(0.0, 0.05, spots - 0.83 + 0.30 * share), fract(big.y * 7.0 + 0.4 * lobes.w));
  let hold = select(smoothstep(0.30, 0.72, ridge), 1.0, plain);
  let lum = max(dot(bark, vec3f(0.2126, 0.7152, 0.0722)), 1e-3);
  var tint = mix(vec3f(0.300, 0.318, 0.240), vec3f(0.372, 0.372, 0.312), smoothstep(0.35, 0.65, big.y));
  tint = mix(tint, vec3f(0.215, 0.205, 0.150), smoothstep(0.82, 0.88, big.y));
  tint *= (0.80 + 0.26 * ridge + 0.18 * frill.w) * (1.0 - 0.10 * big.z) * (1.0 - 0.34 * big.w * seen);
  let crust = big.x * hold * (0.40 + 0.26 * big.y) * (1.0 - 0.6 * streak);
  let fleck = small.x * hold * (0.34 + 0.24 * small.y) * (1.0 - 0.75 * big.x);

  // (what of the lichen there is on the mean, so that the bole stays as light as it was)
  let pale = min(1.0, 2.4 * lum / 0.262);
  let cover = 0.50 * share * select(0.5, 1.0, plain);
  let even = 1.0 / mix(1.0, 0.300 * pale / lum, cover);
  var albedo = mix(bark, tint * pale, crust);
  albedo = mix(albedo, vec3f(0.405, 0.412, 0.350) * pale * (0.82 + 0.3 * frill.w), fleck);
  albedo *= mix(1.0, clamp(even, 0.6, 1.15), 0.8);
  albedo *= mix(vec3f(1.0), vec3f(0.44, 0.46, 0.40), streak);
  albedo *= 1.0 - 0.46 * wrinkle * (1.0 - 0.45 * crust);

  // moss: cushions that have a thickness, up from the foot and up the side that stays damp
  let cushion = skinNoise(ASLANT * (q + 0.030 * bays.xyz + 0.010 * frill.xyz) * 5.6 + 3.0);
  let tuft = skinNoise(ASLANT * q * 36.0 + 7.0);
  let climb = wet * damp * (1.0 - smoothstep(0.25, 1.1 + 5.2 * wet * damp, above));
  let thick = 0.42 * cushion.w + 0.14 * bays.w + 0.14 * tuft.w + 0.18 * (1.0 - ridge) + 0.14 * lobes.w;
  let moss = smoothstep(0.0, 0.13, thick - 0.80 + 0.62 * climb);
  if (moss > 0.0) {
    // (tufts a finger wide, and the leaves on them, each turned out of the last one's grain)
    let fine = 1.0 - smoothstep(0.0012, 0.0045, px); var hair = 0.5;
    if (fine > 0.0) {
      let turned = SLANT * q;
      let leaf = skinNoise(turned * 430.0 + 5.0); let limb = skinNoise(turned.yzx * vec3f(150.0, 210.0, 150.0) + 23.0);
      let bent = turned + 0.0046 * limb.xyz + 0.0011 * leaf.xyz;
      hair = mix(0.5, saturate(0.50 * skinTufts(bent * mix(64.0, 104.0, step(0.5, cushion.w))) + 0.34 * leaf.w + 0.34 * limb.w - 0.07), fine);
    }
    let deep = saturate((thick - 0.80 + 0.62 * climb) * 3.0);
    let own_ = dot(U.uTreeMoss.rgb, vec3f(0.2126, 0.7152, 0.0722));
    let olive = mix(U.uTreeMoss.rgb, own_ * vec3f(0.92, 1.08, 0.38), 0.6);
    let tip = saturate(0.50 * tuft.w + 0.80 * hair - 0.18 + 0.25 * deep);
    let green = olive * mix(vec3f(0.34, 0.33, 0.31), vec3f(1.12, 1.12, 0.86), tip) * (0.72 + 0.56 * cushion.w);
    albedo = mix(albedo, green, moss * 0.94);
    out.slope = mix(out.slope, transpose(ASLANT) * (cushion.xyz * 5.6 * 0.034 + tuft.xyz * 36.0 * 0.0045), moss);
    out.shade *= mix(1.0, 0.70 + 0.5 * hair, moss);
  }
  out.rough = max(moss, crust * 0.8);

  // the pores of the bark itself, finer than the scan has them
  let pore = 1.0 - smoothstep(0.0006, 0.0022, px);
  if (pore > 0.0) {
    let a = skinNoise(q * vec3f(260.0, 150.0, 260.0)); let b = skinNoise(q * vec3f(610.0, 390.0, 610.0) + 11.0);
    albedo *= 1.0 + pore * (0.34 * (a.w - 0.5) + 0.26 * (b.w - 0.5));
    out.slope += pore * (1.0 - 0.7 * moss) * (a.xyz * vec3f(260.0, 150.0, 260.0) * 0.00042 + b.xyz * vec3f(610.0, 390.0, 610.0) * 0.00012);
  }
  out.albedo = mix(bark, albedo, near); out.slope *= near; out.shade = mix(1.0, out.shade, near); out.rough *= near;
  return out;
}
`;
