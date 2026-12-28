// What a scan of bark cannot say about a whole bole.
//
// A scan is a square metre of one tree, and a rainforest giant wears it six
// times round and twenty times up. Close to, that is one even skin, and the same
// scar comes by again at every turn. What tells one bole from the next, and the
// north of it from the south, is larger than a scan or smaller than its texels:
// lichen, in crumbs and in rounds, the dark runs of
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
import { BARKS } from '../../../vegetation/bark-catalog.js';

// (the first of the barks that are grown, and not scanned: ../../../vegetation/bark-catalog.js)
const GROWN = BARKS.findIndex((bark) => bark.grown);
export const BARK_SKIN = { from: 46, to: 82 };      // metres from the eye over which it goes
const CUBE = 64, CELLS = 8, SLOPE = 2.2;
export { CUBE as SKIN_CUBE, SLOPE as SKIN_SLOPE };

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

// Where there is moss on bark, and how deep it lies. Asked twice: by the bark, for its
// colour, and by the shoots that stand on it near by (../moss-shoots-wgsl.js).
export const BARK_MOSS_WGSL = /* wgsl */`
// The noise is woven on a grid that stands as the stem stands. Asked for in line with it, what
// is cut out of the noise has the grid's corners; so each size of it is asked for at a slant of its own.
const SLANT = mat3x3f(0.36, 0.48, -0.80, -0.80, 0.60, 0.0, 0.48, 0.64, 0.60);
const ASLANT = mat3x3f(0.6442, -0.4256, 0.6355, 0.2933, 0.9048, 0.3087, -0.7064, -0.0125, 0.7077);
fn barkOwn(seed: f32) -> vec3f { return vec3f(seed * 311.0, seed * 71.0, seed * 173.0); }
// aside: how far it is turned from the sun of noon; film: of the rain
fn mossBroad(p: vec3f, seed: f32) -> f32 { return skinNoise(p * 1.6 + seed * 91.0).w; }
// (among buttresses a face is turned any way: what is damp there is a side of the whole tree)
fn mossSide(face: f32, bole: f32, foot: f32, above: f32) -> f32 { return mix(face, bole, 0.9 * step(0.001, foot) * (1.0 - smoothstep(4.0, 7.0, above))); }
fn mossDamp(aside: f32, film: f32, broad: f32) -> f32 { return clamp(0.47 + 0.38 * aside + 0.21 * film + 0.22 * (broad - 0.5), 0.0, 1.0); }
// the backs of the roots, and whatever else about the foot lies open to the rain and holds it
fn mossShelf(facing: f32, above: f32) -> f32 { return smoothstep(0.22, 0.74, facing) * (1.0 - smoothstep(1.3, 4.2, above)); }
// x how much of it is moss, y how deep it lies
fn barkMoss(cushion: f32, bays: f32, frill: f32, tuft: f32, lobes: f32, ridge: f32, above: f32, damp: f32, wet: f32, shelf: f32) -> vec2f {
  let climb = wet * (damp * (1.0 - smoothstep(0.25, 1.1 + 5.2 * wet * damp, above)) + 0.42 * shelf);
  let over = 0.40 * cushion + 0.15 * bays + 0.12 * frill + 0.11 * tuft + 0.20 * (1.0 - ridge) + 0.12 * lobes - 0.80 + 0.62 * climb;
  return vec2f(smoothstep(0.0, 0.13, over), max(over, 0.0));
}
// The same of a place, metres in the tree's own space. z and w are noises of a hand and of a stride there
fn barkMossHere(p: vec3f, seed: f32, above: f32, damp: f32, wet: f32, shelf: f32) -> vec4f {
  let q = p + barkOwn(seed); let bays = skinNoise(ASLANT * q * 13.0 + 47.0); let frill = skinNoise(SLANT * q * 31.0 + 83.0);
  let found = barkMoss(skinNoise(ASLANT * (q + 0.030 * bays.xyz + 0.010 * frill.xyz) * 5.6 + 3.0).w, bays.w, frill.w, skinNoise(ASLANT * q * 36.0 + 7.0).w, skinNoise(SLANT * q * 5.3 + 61.0).w, 0.5, above, damp, wet, shelf);
  return vec4f(found, bays.w, skinNoise(ASLANT * q * 1.9 + 17.0).w);
}
`;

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
// the same of so many waves to a metre, gone to its mean where a pixel covers most of one
fn skinWave(p: vec3f, rate: f32, px: f32) -> vec4f {
  let k = 1.0 - smoothstep(0.35, 0.9, rate * px);
  if (k <= 0.0) { return vec4f(0.0, 0.0, 0.0, 0.5); }
  let n = skinNoise(p);
  return vec4f(n.xyz * k, mix(0.5, n.w, k));
}
// Rounds of lichen, each by itself: x how much of one is here, y which it is, z 0 at its
// middle to 1 at its rim; so great a share of the places for one have it. rag frays the rim.
fn skinRounds(p: vec3f, share: f32, rag: f32) -> vec3f {
  let first = floor(p - 0.5); var best = vec3f(0.0, 0.0, 9.0);
  for (var n = 0; n < 8; n++) {
    let cell = first + vec3f(f32(n & 1), f32((n >> 1) & 1), f32(n >> 2)); let bits = skinBits(vec3i(cell));
    if (f32(bits >> 24u) / 256.0 >= share) { continue; }
    let more = bits * 0x9e3779b1u; let size = f32(more >> 24u) / 255.0;
    let at = cell + 0.5 + 0.7 * (vec3f(vec3u(more, more >> 8u, more >> 16u) & vec3u(255u)) / 255.0 - 0.5);
    let d = length(p - at) / (0.10 + 0.39 * size * size * size) + rag;
    if (d < best.z) { best = vec3f(1.0 - smoothstep(0.72, 1.06, d), f32(bits & 255u) / 255.0, d); }
  }
  return vec3f(best.xy, saturate(best.z));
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

// Leaves of moss no longer than a barleycorn, each lying its own way over the ones beneath: x how near
// its midrib this is, 0 where none lies, y which it is
fn skinLeaves(p: vec3f) -> vec2f {
  let first = floor(p - 0.5); var top = vec3f(0.0, 0.0, -1.0);
  for (var n = 0; n < 8; n++) {
    let cell = first + vec3f(f32(n & 1), f32((n >> 1) & 1), f32(n >> 2)); let bits = skinBits(vec3i(cell));
    let roll = vec4f(vec4u(bits, bits >> 8u, bits >> 16u, bits >> 24u) & vec4u(255u)) / 255.0;
    let off = p - cell - 0.5 - 0.4 * (roll.xyz - 0.5); let turn = 6.2832 * fract(roll.x * 7.3 + roll.w);
    let way = normalize(vec3f(cos(turn), 1.4 * roll.y - 0.7, sin(turn))); let along = dot(off, way) / 0.78;
    let wide = 0.37 * (1.0 - along * along); let aside = length(off - way * dot(off, way));
    if (aside < wide && roll.w > top.z) { top = vec3f(1.0 - aside / wide, roll.z, roll.w); }
  }
  return top.xy;
}
// Short cracks along the stem, each by itself and run out at both its ends, so that they never close
// a ring: x how deep into one this is, 0 to 1, y how near its lip. rate: the places for one to a metre, round the stem and
// up it; so great a share of them have one; wide: half of the widest, metres; n which way the skin faces
fn skinCracks(p: vec3f, rate: vec2f, wide: f32, share: f32, n: vec3f, px: f32) -> vec2f {
  let by = rate.xyx; let at = p * by; let first = floor(at - 0.5); var deep = vec2f(0.0);
  for (var i = 0; i < 8; i++) {
    let cell = first + vec3f(f32(i & 1), f32((i >> 1) & 1), f32(i >> 2)); let bits = skinBits(vec3i(cell));
    if (f32(bits >> 24u) / 256.0 >= share) { continue; }
    let more = bits * 0x9e3779b1u; let roll = vec4f(vec4u(more, more >> 8u, more >> 16u, more >> 24u) & vec4u(255u)) / 255.0;
    let off = at - cell - 0.5 - vec3f(0.5, 0.56, 0.5) * (roll.xyz - 0.5);
    // (it lies in an upright plane of its own; one that runs with the skin is none)
    let turn = f32(bits & 255u) * 0.02464; let way = vec3f(cos(turn), 0.10 * (roll.x - 0.5), sin(turn));
    let slant = length(way - n * dot(way, n)); let run = off.y / (0.22 + 0.48 * roll.w * roll.w);
    let half = wide * (0.3 + 0.7 * roll.w) * (1.0 - run * run) * (1.0 - smoothstep(0.40, 0.74, max(abs(off.x), abs(off.z)))) * smoothstep(0.45, 0.75, slant);
    if (half <= 0.0) { continue; }
    let seen = max(half, 0.6 * px);
    let from_ = abs(dot(off / by, way)) / (max(slant, 0.45) * seen);
    deep = max(deep, half / seen * vec2f(1.0 - smoothstep(0.35, 1.0, from_), smoothstep(0.9, 1.3, from_) * (1.0 - smoothstep(1.4, 3.4, from_))));
  }
  return deep;
}

${BARK_MOSS_WGSL}
struct BarkSkin { albedo: vec3f, rough: f32, slope: vec3f, shade: f32 }
// p metres in the tree's own space; bark the scan's colour here, already of this tree;
// ridge 0 in a crack of it, 1 on a ridge; above metres above the ground; damp 0 to 1;
// shelf how far it lies open to the rain; px the metres of bark a pixel covers; beset how thick the
// shoots of the moss themselves stand there; side the way the mesh faces.
fn barkSkin(p: vec3f, bark: vec3f, ridge: f32, above: f32, seed: f32, damp: f32, shelf: f32, px: f32, near: f32, beset: f32, side: vec3f) -> BarkSkin {
  let layer = i32(U.uBark.x + 0.5);
  let plain = layer == 2 || layer >= ${GROWN};      // smooth: beech, and the giants of the rainforest
  let ringed = layer == 3 || layer == 5;
  let drawn = layer >= ${GROWN};                    // has its wrinkles and its splits already
  let q = p + barkOwn(seed);
  let wet = U.uTreeMoss.a;
  var out = BarkSkin(bark, 0.0, vec3f(0.0), 1.0);

  // the stem is not a pipe: flutes and swellings
  let form = skinNoise(q * vec3f(2.3, 0.62, 2.3));
  let form2 = skinWave(q * vec3f(6.1, 1.7, 6.1) + 13.0, 6.1, px);
  let bulge = select(0.012, 0.05, plain);
  out.slope += (form.xyz * vec3f(2.3, 0.62, 2.3) + 0.4 * form2.xyz * vec3f(6.1, 1.7, 6.1)) * bulge;
  out.shade *= mix(1.0, 0.74 + 0.52 * saturate(form.w * 0.6 + form2.w * 0.4), select(0.35, 0.9, plain));

  // where the rain runs down: dark, a hand wide, feathering out along the stem
  let run = skinWave(q * vec3f(8.3, 0.42, 8.3) + 5.0, 8.3, px).w;
  let lane = skinNoise(q * vec3f(1.6, 0.21, 1.6) + 31.0).w;
  let streak = smoothstep(0.54, 0.74, run) * smoothstep(0.36, 0.66, lane) * select(0.32, 0.72, plain) * (0.45 + 0.55 * damp);

  // wrinkles across a smooth bark, a finger high and a hand or two long
  var wrinkle = 0.0;
  let seen = 1.0 - smoothstep(0.004, 0.013, px);
  if ((plain || ringed) && !drawn && seen > 0.0) {
    let bend = 0.035 * (form2.w - 0.5);
    let w = skinNoise((q + vec3f(0.0, bend, 0.0)) * vec3f(3.4, 31.0, 3.4) + 57.0);
    let fine = skinNoise((q + vec3f(0.0, bend, 0.0)) * vec3f(7.0, 84.0, 7.0) + 91.0);
    let much = smoothstep(0.25, 0.75, form2.w);
    wrinkle = seen * (smoothstep(0.66, 0.86, w.w) * 0.55 * much + smoothstep(0.68, 0.86, fine.w) * 0.40);
    out.slope += seen * vec3f(w.x * 3.4, w.y * 31.0, w.z * 3.4) * (0.0016 * much);
  }

  // No two hands' breadths of a bole are of one brown.
  let lobes = skinWave(SLANT * q * 5.3 + 61.0, 5.3, px); let bays = skinWave(ASLANT * q * 13.0 + 47.0, 13.0, px); let frill = skinWave(SLANT * q * 31.0 + 83.0, 31.0, px);
  let age = skinNoise(ASLANT * q * vec3f(1.9, 1.9, 1.9) + 17.0); let lum = max(dot(bark, vec3f(0.2126, 0.7152, 0.0722)), 1e-3);
  var albedo = bark * (0.80 + 0.26 * age.w + 0.14 * lobes.w) * mix(vec3f(1.08, 0.98, 0.85), vec3f(0.92, 1.02, 1.08), saturate(1.6 * lane - 0.3 + 0.5 * (bays.w - 0.5)));

  // (from where its cracks are too fine to be seen one by one they are still seen by the bundle)
  albedo *= 1.0 + smoothstep(0.006, 0.026, px) * select(1.15, 0.40, plain) * (0.62 * (run - 0.5) + 0.38 * (form2.w - 0.5));

  // Lichen: a crumbling film, thick in one place and nowhere in the next, that has no edge but
  // where its crumbs run out, further on the ridges than in the cracks...
  let share = select(select(0.55, 0.30, layer == 4), 1.0, plain) * (0.5 + 0.8 * fract(seed * 57.31)) * smoothstep(0.1, 1.3, above);
  let where_ = skinNoise(SLANT * q * 0.85 + 9.0).w; let crumb = skinWave(ASLANT * q * 74.0 + 21.0, 74.0, px).w;
  let film = 0.34 * lobes.w + 0.27 * bays.w + 0.22 * frill.w + 0.17 * crumb + 0.10 * (ridge - 0.5);
  let hold = select(smoothstep(0.25, 0.70, ridge), 1.0, plain);
  let much = smoothstep(0.0, 0.17, film - 0.78 + 0.34 * share * where_) * hold * (1.0 - 0.7 * streak);
  // ...and rounds of others, from a thumbnail to a palm across, paler toward the rim
  let fray = 1.1 * (crumb - 0.5) + 0.8 * (frill.w - 0.5);
  let round_ = skinRounds((q + 0.022 * bays.xyz + 0.006 * frill.xyz) * 7.3, 0.34 * share * smoothstep(0.30, 0.62, bays.w * 0.4 + where_ * 0.6) * (1.0 - smoothstep(0.02, 0.05, px)), fray);
  let coin = skinRounds((q + 0.007 * frill.xyz) * 21.0 + 7.0, 0.8 * share * smoothstep(0.46, 0.68, lobes.w * 0.6 + where_ * 0.4) * seen, fray);
  let pale = min(1.0, 2.4 * lum / 0.262);
  albedo = mix(albedo, mix(vec3f(0.262, 0.282, 0.205), vec3f(0.330, 0.335, 0.285), age.w) * pale * (0.62 + 0.76 * crumb), 0.50 * much);
  albedo = mix(albedo, mix(vec3f(0.30, 0.33, 0.25), vec3f(0.42, 0.43, 0.37), round_.y) * pale * (0.70 + 0.30 * round_.z * round_.z + 0.35 * (crumb - 0.3)), round_.x * hold * (0.34 + 0.26 * round_.y));
  albedo = mix(albedo, mix(vec3f(0.36, 0.38, 0.30), vec3f(0.46, 0.46, 0.40), coin.y) * pale * (0.75 + 0.5 * crumb), coin.x * hold * 0.40);
  // (and the bole as a whole no lighter for it than it is from far off)
  albedo /= 1.0 + select(0.12, 0.02, layer == 2) * share * max(0.0, 0.30 * pale / lum - 1.0);
  let crust = max(much, max(round_.x, coin.x) * hold);
  albedo *= mix(vec3f(1.0), vec3f(0.44, 0.46, 0.40), streak);
  albedo *= 1.0 - 0.46 * wrinkle * (1.0 - 0.45 * crust);

  // moss: cushions that have a thickness, up from the foot and up the side that stays damp
  let cushion = skinNoise(ASLANT * (q + 0.030 * bays.xyz + 0.010 * frill.xyz) * 5.6 + 3.0);
  let tuft = skinWave(ASLANT * q * 36.0 + 7.0, 36.0, px);
  let found = barkMoss(cushion.w, bays.w, frill.w, tuft.w, lobes.w, ridge, above, damp, wet, shelf); let moss = found.x;
  if (moss > 0.0) {
    // (tufts a finger wide, and the leaves on them, each turned out of the last one's grain)
    let fine = 1.0 - smoothstep(0.0012, 0.0045, px); var hair = 0.5; var clump = 0.5;
    if (fine > 0.0) {
      let turned = SLANT * q;
      let leaf = skinNoise(turned * 430.0 + 5.0); let limb = skinNoise(turned.yzx * vec3f(150.0, 210.0, 150.0) + 23.0);
      let bent = turned + 0.0046 * limb.xyz + 0.0011 * leaf.xyz; let laid = turned + 0.0011 * limb.xyz + 0.00025 * leaf.xyz;
      // (two layers of them, the one beneath in the shade of the other)
      let over = skinLeaves(laid * 430.0); let under = skinLeaves(laid.zxy * 560.0 + 7.0);
      let leaflet = select(vec2f(0.05 + 0.40 * under.x, 0.70 * under.y), vec2f(0.45 + 0.55 * over.x, over.y), over.x > 0.0);
      hair = mix(0.5, saturate(0.36 * skinTufts(bent * mix(64.0, 104.0, step(0.5, cushion.w))) + 0.22 * limb.w + 0.28 * leaflet.y + 0.36 * leaflet.x - 0.05), fine);
      // (it ends by whole leaves)
      clump = hair - 0.20 * fine * (leaflet.x - 0.3);
    }
    let deep = saturate(found.y * 3.0);
    let alpha = moss * mix(1.0, smoothstep(0.42, 0.56, 1.25 * moss + 1.5 * (clump - 0.56)), fine);
    let own_ = dot(U.uTreeMoss.rgb, vec3f(0.2126, 0.7152, 0.0722));
    let olive = mix(U.uTreeMoss.rgb, own_ * vec3f(0.92, 1.08, 0.38), 0.6);
    let tip = saturate(0.50 * tuft.w + 0.80 * hair - 0.18 + 0.25 * deep);
    let green = olive * mix(vec3f(0.34, 0.33, 0.31), vec3f(1.12, 1.12, 0.86), tip) * (0.72 + 0.56 * cushion.w);
    // (between the shoots one looks down into last year's, brown and in the dark)
    albedo = mix(albedo, green * mix(vec3f(1.0), vec3f(0.50, 0.42, 0.40), beset), alpha * 0.94);
    out.slope = mix(out.slope, transpose(ASLANT) * (cushion.xyz * 5.6 * 0.034 + tuft.xyz * 36.0 * 0.0045), alpha);
    out.shade *= mix(1.0, 0.70 + 0.5 * hair, alpha);
  }
  out.rough = max(moss, crust * 0.8);

  // A smooth bark at arm's length: a fine corky grain, a little drawn out along the stem, short hairs
  // of cracks up it and rows of corky pores across it. No scan has so much in it, and those that are
  // grown stop at a millimetre.
  let arm = (1.0 - smoothstep(0.0005, 0.0015, px)) * (1.0 - 0.85 * moss);
  if (plain && arm > 0.0) {
    let bent = q + 0.0016 * frill.xyz;
    let coarse = skinNoise(ASLANT * bent * vec3f(310.0, 190.0, 310.0) + 3.0); let grit = skinNoise(SLANT * bent * 870.0);
    let sand = skinWave(ASLANT * bent * 2100.0 + 9.0, 2100.0, px); let dust = skinWave(SLANT * bent * 5300.0 + 27.0, 5300.0, px);
    let fibre = skinNoise(bent * vec3f(520.0, 38.0, 520.0) + 19.0).w - 0.5;
    let tone = 0.90 * (coarse.w - 0.5) + 1.10 * (grit.w - 0.5) + 1.15 * (sand.w - 0.5) + 0.60 * (dust.w - 0.5) + 0.60 * fibre;
    // (pits, where a crumb has gone out of it)
    let pit = 1.0 - smoothstep(0.25, 0.39, 0.40 * grit.w + 0.26 * coarse.w + 0.20 * sand.w + 0.20 * (bays.w - 0.25));
    albedo *= (1.0 + arm * 0.62 * tone) * (1.0 - 0.34 * arm * pit);
    // (dust of algae and of crusts lies in its hollows, thick in one place and thin in the next)
    let lies = 0.30 * lobes.w + 0.24 * bays.w + 0.20 * frill.w + 0.16 * (1.0 - coarse.w) + 0.10 * grit.w;
    albedo = mix(albedo, albedo * vec3f(0.76, 0.85, 0.55), arm * 0.70 * smoothstep(0.47, 0.62, lies) * (1.0 - crust));
    let strewn = q + 0.0052 * bays.xyz + 0.0022 * frill.xyz + 0.00080 * coarse.xyz + 0.00034 * grit.xyz + 0.00010 * sand.xyz; let where_split = smoothstep(0.42, 0.64, 0.55 * bays.w + 0.45 * lobes.w);
    let split = skinCracks(strewn, vec2f(52.0, 17.0), 0.00075, 0.10 + 0.55 * where_split, side, px);
    let hairs = skinCracks(strewn * 1.0 + 3.7, vec2f(150.0, 47.0), 0.00024, 0.25 + 0.45 * (1.0 - where_split), side, px);
    // (choked with crumbs in one place and open in the next, the skin curled up along it)
    let torn = max(split.x, 0.55 * hairs.x) * smoothstep(0.10, 0.62, 0.75 * grit.w + 0.35 * coarse.w); let lip = split.y * (1.0 - split.x);
    albedo *= mix(vec3f(1.0), vec3f(0.40, 0.32, 0.27), arm * torn); out.shade *= 1.0 - 0.30 * arm * torn;
    albedo *= 1.0 + 0.42 * arm * lip * (0.2 + grit.w);
    let row = smoothstep(0.44, 0.60, skinNoise(q * vec3f(2.6, 34.0, 2.6) + 73.0).w);
    let pore = skinRounds(bent * vec3f(62.0, 175.0, 62.0) + 11.0, 0.62 * row, 1.5 * (grit.w - 0.5) + 0.9 * (sand.w - 0.5));
    albedo = mix(albedo, lum * vec3f(1.22, 1.08, 0.84) * (0.75 + 0.6 * grit.w + 0.5 * (sand.w - 0.5)), arm * 0.74 * pore.x * (1.0 - 0.6 * crust));
    // (each split across its middle)
    albedo *= 1.0 - arm * pore.x * max(0.40 * smoothstep(0.60, 0.95, pore.z), 0.55 * (1.0 - smoothstep(0.16, 0.40, pore.z)));
    out.slope += arm * 0.55 * (transpose(ASLANT) * (coarse.xyz * vec3f(310.0, 190.0, 310.0) * 0.00034 + sand.xyz * 2100.0 * 0.00005) + transpose(SLANT) * (grit.xyz * 870.0 * 0.00012 + dust.xyz * 5300.0 * 0.000016));
  }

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
