// Which shoots of moss one camera sees, and how each stands on what it grows on
// (moss-shoots.js, called from vegetation-visibility.js as whoever shows plants).
//
// A place on a skin (../../vegetation/moss-beds.js) bears a shoot where the skin
// itself is drawn as moss: the rule is the one its own shader paints by, asked
// again here with the same noise. So the two never part, and further off, where
// no shoot is drawn, the colour that is left is of the same patches.
import { behindDepthWGSL } from './occlusion-depth.js';
import { BED_RUN, BED_SPAN, BED_WORDS } from '../../vegetation/moss-beds.js';
import { BARK_MOSS_WGSL, SKIN_CUBE, SKIN_SLOPE } from './materials/bark-skin-wgsl.js';
import { STONE_MOSS_WGSL } from './materials/rock-wgsl.js';

/** Before the hosts: what holds for all of them. And the numbers, in fours, that say how one stands. */
export const MOSS_CHART = 4, MOSS_HOST = 8, MOSS_HOSTS = 128;
export const CUBE_WORDS = SKIN_CUBE ** 3;

// How many of the shoots there are still stand by themselves d metres off, those that do being so much larger
export const MOSS_SHARE_WGSL = /* wgsl */`
fn mossShare(d: f32, full: f32, power: f32, fade: f32, end: f32) -> f32 {
  return min(1.0, pow(full / max(d, 0.01), power)) * (1.0 - smoothstep(fade, end, d));
}`;
export const mossShare = (d, { full, power, fade, end }) => { const t = Math.min(1, Math.max(0, (d - fade) / (end - fade))); return Math.min(1, (full / Math.max(d, 0.01)) ** power) * (1 - t * t * (3 - 2 * t)); };

export const MOSS_SHOWN = /* wgsl */`
struct Show {                     // as in distant-plants-wgsl.js
  clip: mat4x4f, rowLengths: vec4f,
  eye: vec4f, origin: vec4f,
  moved: vec4f,                   // of the origin since the last picture; w: the instances there is room for
  stage: vec4f,                   // from how near to how far this mesh is the one
  viewport: vec4f, runs: vec4u, thin: vec4f,
}
struct Box { centre: vec4f, x: vec4f, z: vec4f }
@group(0) @binding(0) var<uniform> u: Show;
@group(0) @binding(1) var<storage, read> pool: array<u32>;        // the noise of the skins, then the beds
@group(0) @binding(2) var<storage, read> runs: array<vec4u>;      // first place; how many, which run of how many places in the patch; on what; the middle of the patch
@group(0) @binding(3) var<storage, read> places: array<vec4f>;    // what they grow on
@group(0) @binding(4) var<storage, read_write> visible: array<mat4x4f>;
@group(0) @binding(5) var<storage, read_write> prior: array<mat4x4f>;
@group(0) @binding(6) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(7) var pyramid: texture_2d<f32>;
@group(0) @binding(8) var<uniform> strikes: array<vec4u, 1>;
@group(0) @binding(9) var<storage, read> boxes: array<Box>;
fn saturate_(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
${behindDepthWGSL}
${MOSS_SHARE_WGSL}
fn scramble(n: u32) -> u32 { var h = (n ^ 0x9e3779b9u) * 0x85ebca6bu; h = (h ^ (h >> 13u)) * 0xc2b2ae35u; return h ^ (h >> 16u); }
fn cubeAt(c: vec3i) -> vec4f { let k = vec3u(c & vec3i(${SKIN_CUBE - 1})); return unpack4x8unorm(pool[(k.z * ${SKIN_CUBE}u + k.y) * ${SKIN_CUBE}u + k.x]); }
// (skinNoise in materials/bark-skin-wgsl.js, without a sampler)
fn skinNoise(p: vec3f) -> vec4f {
  let q = p * ${(SKIN_CUBE / 8).toFixed(1)} - 0.5; let c = floor(q); let f = q - c; let i = vec3i(c);
  let s = mix(mix(mix(cubeAt(i), cubeAt(i + vec3i(1, 0, 0)), f.x), mix(cubeAt(i + vec3i(0, 1, 0)), cubeAt(i + vec3i(1, 1, 0)), f.x), f.y),
    mix(mix(cubeAt(i + vec3i(0, 0, 1)), cubeAt(i + vec3i(1, 0, 1)), f.x), mix(cubeAt(i + vec3i(0, 1, 1)), cubeAt(i + vec3i(1, 1, 1)), f.x), f.y), f.z);
  return vec4f((s.xyz * 2.0 - 1.0) * ${SKIN_SLOPE}, s.w);
}
${BARK_MOSS_WGSL}
${STONE_MOSS_WGSL}
// Ground that is kept clear, for a ship above all: none grows into its rooms. (A stem that
// stands there is in none of them, and its moss goes no further out than its own bark.)
fn cleared(root: vec3f) -> bool {
  for (var k = 0u; k < u.runs.z; k++) {
    let b = boxes[k]; let d = root - b.centre.xyz;
    if (dot(d, d) <= b.centre.w * b.centre.w && abs(dot(d, b.x.xyz)) <= b.x.w + 0.05 && abs(dot(d, b.z.xyz)) <= b.z.w + 0.05) { return true; }
  }
  return false;
}
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) k: u32) {
  if ((group.x >> 2u) >= u.runs.y) { return; }
  let run = runs[u.runs.x + (group.x >> 2u)]; let i = (group.x & 3u) * 64u + k; if (i >= (run.y & 511u)) { return; }
  let o = run.x + i * ${BED_WORDS}u; let a = pool[o]; let b = pool[o + 1u];
  let middle = vec3f(bitcast<f32>(pool[run.w]), bitcast<f32>(pool[run.w + 1u]), bitcast<f32>(pool[run.w + 2u]));
  let at = middle + (vec3f(f32(a & 1023u), f32((a >> 10u) & 1023u), f32((a >> 20u) & 1023u)) / 1023.0 * 2.0 - 1.0) * ${BED_SPAN};
  let h = ${MOSS_CHART}u + run.z * ${MOSS_HOST}u;
  let X = places[h]; let Y = places[h + 1u]; let Z = places[h + 2u]; let W = places[h + 3u]; let more = places[h + 4u]; let land = places[h + 5u];
  let long = vec3f(length(X.xyz), length(Y.xyz), length(Z.xyz)); let own = at * long;       // metres in its own frame
  let bed = places[h + 6u]; let tree = X.w < 0.5; let above = select((own.y - bed.x - dot(bed.yz, own.xz)) * inverseSqrt(1.0 + dot(bed.yz, bed.yz)), own.y - Y.w, tree);
  if (above < select(0.03 + 0.05 * f32((a ^ b) & 15u) / 15.0, -0.02, tree)) { return; }
  var root = W.xyz + X.xyz * at.x + Y.xyz * at.y + Z.xyz * at.z;
  if (tree) { root += Y.xyz / long.y * (dot(land.xy, own.xz) * (1.0 - smoothstep(0.0, 2.4, above))); }   // (footLift in materials/farflora-wgsl.js)

  // near enough, and not one of those that are left out this far off
  let away = distance(root, u.eye.xyz); let dice = scramble(o ^ (run.z * 0x9e3779b1u));
  let turn = away * (0.90 + 0.20 * f32(dice & 1023u) / 1023.0); if (turn < u.stage.x || turn >= u.stage.y) { return; }
  let rank = (f32(((run.y >> 9u) & 127u) * ${BED_RUN}u + i) + 0.5) / f32(max(run.y >> 16u, 1u));
  let share = mossShare(away, u.thin.x, u.thin.y, u.thin.z, u.thin.w); if (rank >= share) { return; }
  let grown = min(1.0, (share - rank) / (0.35 * share)) * W.w;
  let c = u.clip * vec4f(root, 1.0); let e = u.rowLengths * 0.09;
  if (any(abs(c.xy) > vec2f(c.w + e.w) + e.xy) || c.z < -e.z || behind(c, e)) { return; }

  let p = f32(b & 255u) / 255.0 * 2.0 - 1.0; let q = f32((b >> 8u) & 255u) / 255.0 * 2.0 - 1.0; var way = vec3f(p, 1.0 - abs(p) - abs(q), q);
  if (way.y < 0.0) { way = vec3f((1.0 - abs(q)) * select(-1.0, 1.0, p >= 0.0), way.y, (1.0 - abs(p)) * select(-1.0, 1.0, q >= 0.0)); }
  // (the foot of a tree leans with the hill it stands on, and what faces up there is mossy: as the vertices of farflora-wgsl.js have it)
  if (tree) { let lean = land.xy * (1.0 - smoothstep(0.0, 2.4, above)); way = vec3f(way.x - lean.x * way.y, way.y, way.z - lean.y * way.y); }
  var n = normalize(X.xyz * (way.x / (long.x * long.x)) + Y.xyz * (way.y / (long.y * long.y)) + Z.xyz * (way.z / (long.z * long.z)));
  let up = normalize(u.origin.xyz + root); let flat_ = dot(n, up);

  // is it moss there, and how deep in it
  var found = vec4f(0.0);        // how much, how deep, two noises of a hand and of a stride
  if (tree) { found = barkMossHere(own, Z.w, above, mossDamp(mossSide(dot(n, places[0].xyz), dot(normalize(X.xyz * (own.x / long.x) + Z.xyz * (own.z / long.z) + vec3f(0.0, 1e-5, 0.0)), places[0].xyz), land.z, above), places[0].w, mossBroad(own, Z.w)), places[1].w, mossShelf(flat_, above)); }
  else { found = stoneMossHere(own, land.xyz, land.w, flat_, above, more.w); }
  // (or was when the thing was scanned: that is in its colour)
  let scanned = f32(a >> 30u) / 3.0 * places[h + 7u].w; var tone = more.rgb;
  if (scanned > 0.2) { let c = vec3f(f32(b >> 27u) / 31.0, f32((b >> 21u) & 63u) / 63.0, f32((b >> 16u) & 31u) / 31.0); let was = c * c * places[h + 7u].rgb; let light = dot(was, vec3f(0.2126, 0.7152, 0.0722)) / max(dot(tone, vec3f(0.2126, 0.7152, 0.0722)), 1e-4);
    // (as light as it was there, and only a little of its hue: what is photographed dry is straw)
    tone = mix(tone, mix(tone * light, was, 0.30), saturate_(scanned * 1.5)); found = vec4f(max(found.x, scanned), max(found.y, 0.10 + 0.25 * scanned * found.z), found.zw); }
  let edge = f32((dice >> 10u) & 255u) / 255.0;
  // (where the stone is half the colour of moss there is a whole sward of it: only its rim is thin)
  if (found.x < select(0.07 + 0.24 * edge, 0.10 + 0.30 * edge, tree) || (!tree && cleared(root))) { return; }
  let slot = atomicAdd(&args[1], 1u); let room = u32(u.moved.w); if (slot >= room) { atomicMin(&args[1], room); return; }

  // It lies in cushions, a finger deep where they are thickest
  let swell = skinNoise(ASLANT * own * 15.0 + 5.0); let deep = saturate_(found.y * 4.0) * found.x; let high = 0.026 * deep;
  let lean = swell.xyz * ASLANT; let tilt = (X.xyz / long.x * lean.x + Y.xyz / long.y * lean.y + Z.xyz / long.z * lean.z) * (15.0 * high);
  let level = n; n = normalize(n - (tilt - n * dot(tilt, n))); root += level * (high * (swell.w - 0.12));

  // It runs down whatever is steep, and any way on what is level
  let roll = 6.2831853 * f32((dice >> 18u) & 1023u) / 1024.0;
  let first = normalize(cross(n, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.8))); let second = cross(n, first);
  // (the places lie as evenly as tiles: each is pushed off its own by as much as they are apart)
  let push = scramble(dice); root += (first * (f32(push & 1023u) / 1023.0 - 0.5) + second * (f32((push >> 10u) & 1023u) / 1023.0 - 0.5)) * 0.013;
  let any_ = first * cos(roll) + second * sin(roll); let down = -(up - n * flat_); let trail = normalize(any_ * mix(0.55, 1.0, saturate_(abs(flat_))) + down * 1.35);
  // Colonies of two kinds: mats of feathers, and cushions of upright shoots where it is level enough to stand
  let sort = found.w + 0.16 * (found.z - 0.5) + 0.05 * (edge - 0.5); let star = sort > 0.565 && flat_ > select(-0.15, 0.25, tree);
  let size = select(mix(0.024, 0.050, f32((dice >> 4u) & 255u) / 255.0), mix(0.017, 0.035, f32((dice >> 4u) & 255u) / 255.0), star) * mix(select(0.60, 0.42, tree), 1.10, saturate_(deep * select(1.0, 1.5, tree))) * grown * pow(max(share, 0.02), -0.37);
  let m = mat4x4f(vec4f(root, f32(dice & 0x3fffffu)), vec4f(n, size), vec4f(tone, saturate_(0.5 * found.z + 0.9 * swell.w - 0.2)), vec4f(trail, select(0.0, 2.0, star) + select(0.0, 4.0, tree) + saturate_(found.y * 2.0) * 0.99 + f32(strikes[0].x & 0u)));
  visible[slot] = m; prior[slot] = mat4x4f(vec4f(root + u.moved.xyz, m[0].w), m[1], m[2], m[3]);
}
`;
