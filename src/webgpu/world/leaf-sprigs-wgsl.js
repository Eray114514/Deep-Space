// Which sprigs of which plants stand as real leaves (leaf-sprigs.js).
// The eye and each cascade choose a sprig's level once. Adjacent levels
// share the same plant and have disjoint distance ranges.
import { LEAF_LANE_WGSL, LEAF_REAL_WGSL } from './materials/leaf-wgsl.js';
import { BLADE_LEVELS } from '../../vegetation/procgen/leaf-blade.js';
import { SPRIG_LEVELS } from '../../vegetation/procgen/leaf-sprig.js';
import { behindDepthWGSL } from './occlusion-depth.js';

export const LEAF_PLANTS = 256;       // most plants with real leaves at a time, of one kind and size
export const LEAF_LEVELS = SPRIG_LEVELS;
export const LEAF_VIEW_BYTES = 208;

const VIEW = /* wgsl */`
struct View {
  clip: mat4x4f,      // from the frame of the plants
  rows: vec4f,        // how long the rows of it are
  eye: vec3f, reach: f32,
  viewport: vec4f,    // its size, whether there is a pyramid of depths, by how many levels a shadow is coarser
  levels: array<vec4f, 2>,   // the metres at which leaves change level
  plant: vec4f,       // as grown: height, how far a crown spreads in a grove, how far wind may carry it; 0 for a shrub, 1 for a tree, 2 where struck trees have their second pose
  low: vec4f,         // the box its sprigs stand in, as grown; how much further than it has got the eye may get before this is asked again
  high: vec4f,        // and the finest level there is
  cuts: vec4u,        // starts of variants 1..3 and the levels with draws
}
@group(0) @binding(0) var<uniform> u: View;
// the level of a sprig d metres away, on a plant of that size
fn levelAt(d: f32, size: f32, finest: f32) -> u32 {
  let a = vec4f(d) >= u.levels[0] * size;
  let b = vec4f(d) >= u.levels[1] * size;
  let past = dot(select(vec4u(0u), vec4u(1u), a), vec4u(1u)) + dot(select(vec4u(0u), vec4u(1u), b), vec4u(1u));
  // (a shadow is far coarser than the leaves that cast it)
  return min(${LEAF_LEVELS - 1}u, max(past + u32(u.viewport.w), u32(finest)));
}
`;

export const leafGatherWGSL = /* wgsl */`${VIEW}
@group(0) @binding(1) var<storage, read> plants: array<mat4x4f>;
@group(0) @binding(2) var<storage, read> shown: array<u32>;
struct Close { count: array<atomic<u32>, 8>, rows: array<vec4u, ${LEAF_PLANTS * LEAF_LEVELS}> }      // which they are, and their colour
@group(0) @binding(3) var<storage, read_write> close: Close;
// since it was last read: the most plants in reach at a time for each level, and which levels are about to have one
struct Tally { close: array<atomic<u32>, 7>, near: atomic<u32> }
@group(0) @binding(4) var<storage, read_write> tally: Tally;
@group(0) @binding(5) var<storage, read> colours: array<f32>;     // of shrubs, three to a plant; a tree tells its own
@compute @workgroup_size(64) fn gather(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= min(shown[1], arrayLength(&plants))) { return; }
  let m = plants[id.x];
  let size = max(length(m[1].xyz), max(length(m[0].xyz), length(m[2].xyz)));
  // the nearest and the furthest any of its sprigs can be
  let spread = vec3f(1.0 + u.plant.y, 1.0, 1.0 + u.plant.y);
  let low = min(u.low.xyz, u.low.xyz * spread);
  let high = max(u.high.xyz, u.high.xyz * spread);
  let to = u.eye - m[3].xyz;
  let eye = vec3f(dot(to, m[0].xyz) / dot(m[0].xyz, m[0].xyz), dot(to, m[1].xyz) / dot(m[1].xyz, m[1].xyz), dot(to, m[2].xyz) / dot(m[2].xyz, m[2].xyz));
  let stretch = vec3f(length(m[0].xyz), length(m[1].xyz), length(m[2].xyz));
  let first = length((eye - clamp(eye, low, high)) * stretch);
  let last = min(length(max(abs(eye - low), abs(eye - high)) * stretch), u.reach);
  let eager = u.low.w;
  if (first - eager > u.reach) { return; }
  let up = stretch.y;
  let soon = levelAt(max(first - eager, 0.0), up, 0.0);
  let late = levelAt(min(last + eager, u.reach), up, 0.0);
  atomicOr(&tally.near, (2u << late) - (1u << soon));
  if (first > u.reach) { return; }
  var tone = vec3f(1.0);
  if (u.plant.w < 0.5) { tone = vec3f(colours[3u * id.x], colours[3u * id.x + 1u], colours[3u * id.x + 2u]); }
  let c = vec3u(clamp(tone * 255.75, vec3f(0.0), vec3f(1023.0)) + 0.5);
  // (one that was struck may have come any way towards the eye: each of its sprigs is asked)
  let struck = u.plant.w > 0.5 && m[3].w < 0.0;
  if (struck) { atomicOr(&tally.near, ${2 ** LEAF_LEVELS - 1}u); }
  let end = select(levelAt(last, up, u.high.w), ${LEAF_LEVELS - 1}u, struck);
  var mask = 0u;
  for (var level = select(levelAt(first, up, u.high.w), levelAt(0.0, up, u.high.w), struck); level <= end; level++) {
    let slot = atomicAdd(&close.count[level], 1u);
    if (slot < ${LEAF_PLANTS}u) { mask |= 1u << level; }
  }
  if ((mask & u.cuts.w) == 0u) { return; }
  let index = atomicAdd(&close.count[7], 1u);
  atomicMax(&tally.close[0], index + 1u);
  close.rows[index] = vec4u(id.x, c.r | (c.g << 10u) | (c.b << 20u), mask & u.cuts.w, 0u);
}
`;

export const leafChooseWGSL = /* wgsl */`${VIEW}
struct Pick { base: u32, room: u32, counter: u32, feedback: u32 }
@group(0) @binding(1) var<uniform> picks: array<Pick, ${4 * LEAF_LEVELS}>;
@group(0) @binding(2) var<storage, read> places: array<vec4f>;     // two to a sprig: middle and length, lot and number
@group(0) @binding(3) var<storage, read> close: array<u32>;
@group(0) @binding(4) var<storage, read> plants: array<mat4x4f>;
@group(0) @binding(5) var<storage, read> before: array<mat4x4f>;   // the same a frame ago
@group(0) @binding(6) var<storage, read_write> now: array<mat4x4f>;
@group(0) @binding(7) var<storage, read_write> then: array<mat4x4f>;
@group(0) @binding(8) var<storage, read_write> draw: array<atomic<u32>>;
@group(0) @binding(9) var pyramid: texture_2d<f32>;
@group(0) @binding(10) var<storage, read_write> most: array<atomic<u32>>;      // how full this draw has been
@group(0) @binding(11) var strikes: texture_2d<f32>;       // of trees (vegetation/tree-strikes.js)
// How far from the eye a sprig of a struck tree is, that grew p from its root: as
// near as its stem tells (struckTree and struckVertex in tree-strike-wgsl.js).
fn struckAway(lane: f32, root: vec3f, p: vec3f) -> f32 {
  let code = i32(round(-lane)) - 1;
  let at = 8 + 8 * i32(u.plant.w > 1.5) + 4 * (code & 1);
  let q = textureLoad(strikes, vec2i(at, code >> 1u), 0);
  let shift = textureLoad(strikes, vec2i(at + 1, code >> 1u), 0).xyz;
  return distance(root + p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p) + shift, u.eye);
}
${behindDepthWGSL}
${LEAF_REAL_WGSL}${LEAF_LANE_WGSL}
fn sprig(index: u32, own: u32) {
  let a = places[2u * index];
  let b = places[2u * index + 1u];
  let row = close[own];
  var m = plants[row];
  var at = a.xyz;
  if (u.plant.w > 0.5) {
    // (crownSpread in farflora-wgsl.js)
    let k = 1.0 + u.plant.y * clamp(-m[1].w - 100.0, 0.0, 1.0) * smoothstep(0.12, 0.42, at.y / max(u.plant.x, 1.0));
    at = vec3f(at.x * k, at.y, at.z * k);
  }
  let p = m[3].xyz + m[0].xyz * at.x + m[1].xyz * at.y + m[2].xyz * at.z;
  let d = distance(p, u.eye);
  if (!leafIsReal(d, b.x, u.reach)) { return; }
  let size = length(m[1].xyz);
  // (whether it is real the cards ask of where it grew; how fine it has to be is another matter)
  var away = d;
  if (u.plant.w > 0.5 && m[3].w < 0.0) {
    away = struckAway(m[3].w, m[3].xyz, p - m[3].xyz);
    // what sweeps over the lens itself would only blind it
    if (away < 0.75) { return; }
  }
  let level = levelAt(away, size, u.high.w);
  if ((close[own + 2u] & (1u << level)) == 0u) { return; }
  let variant = dot(select(vec3u(0u), vec3u(1u), vec3u(index) >= u.cuts.xyz), vec3u(1u));
  let pick = picks[4u * level + variant];
  if (pick.room == 0u) { return; }
  // While the blades of a kind are still being made ready it is all flakes, which are not to be seen against the lens
  if (u.high.w > ${BLADE_LEVELS.length - 1}.5 && u.viewport.w < 0.5 && away < 1.4 + 0.5 * a.w * size) { return; }
  // a tree that was struck stands somewhere else than it grew: leave it in
  if (u.plant.w < 0.5 || m[3].w >= 0.0) {
    let r = a.w * size * 0.64 + u.plant.z;
    let c = u.clip * vec4f(p, 1.0);
    let e = u.rows * r;
    if (abs(c.x) > c.w + e.w + e.x || abs(c.y) > c.w + e.w + e.y || c.w + e.w < 0.0) { return; }
    if (behind(c, e)) { return; }
  }
  let atSlot = atomicAdd(&draw[pick.counter], 1u);
  if (4u * atSlot >= 3u * pick.room) { atomicMax(&most[pick.feedback], atSlot + 1u); }
  if (atSlot >= pick.room) { atomicSub(&draw[pick.counter], 1u); return; }
  let slot = pick.base + atSlot;
  let lane = leafLane(u32(b.y), select(0.0, m[0].w, u.plant.w > 0.5));
  m[0].w = lane;
  if (u.plant.w < 0.5) {
    // a shrub leaves the other lanes free
    let c = close[own + 1u];
    m[1].w = f32(c & 1023u) / 255.75;
    m[2].w = f32((c >> 10u) & 1023u) / 255.75;
    m[3].w = f32(c >> 20u) / 255.75;
  }
  now[slot] = m;
  var old = before[row];
  old[0].w = lane;
  then[slot] = old;
}
// A delayed estimate only sets the width of the dispatch. Even after a
// fast turn, every row found in this view is visited before drawing.
@compute @workgroup_size(64) fn choose(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {
  if (id.x >= arrayLength(&places) / 2u) { return; }
  for (var row = id.y; row < close[7]; row += groups.y) { sprig(id.x, 8u + 4u * row); }
}
`;
