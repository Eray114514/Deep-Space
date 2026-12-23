// Which sprigs of which plants stand as real leaves (leaf-sprigs.js).
//   gather  the plants a view shows that are within reach of the eye
//   choose  for one sprig at one level of detail: the cards it stands for that
//           are in view, as instances of its leaves
import { LEAF_LANE_WGSL, LEAF_TABLE_WGSL } from './materials/leaf-wgsl.js';
import { behindDepthWGSL } from './occlusion-depth.js';

export const LEAF_PLANTS = 256;       // most plants with real leaves at a time, of one kind and size
export const LEAF_VIEW_BYTES = 160;

const VIEW = /* wgsl */`
struct View {
  clip: mat4x4f,      // from the frame of the plants
  rows: vec4f,        // how long the rows of it are
  eye: vec3f, reach: f32,
  viewport: vec4f,    // its size, whether there is a pyramid of depths, by how many levels a shadow is coarser
  levels: vec4f,      // the metres at which leaves change level, how far wind may carry them
  plant: vec4f,       // as grown: height, how far a crown spreads in a grove, radius about the foot; 1 for a tree
  eager: vec4f,       // metres beyond reach from which a plant is announced
}
@group(0) @binding(0) var<uniform> u: View;
`;

export const leafGatherWGSL = /* wgsl */`${VIEW}
@group(0) @binding(1) var<storage, read> plants: array<mat4x4f>;
@group(0) @binding(2) var<storage, read> shown: array<u32>;
struct Close { count: atomic<u32>, rows: array<vec2u, ${LEAF_PLANTS}> }      // which they are, and their colour
@group(0) @binding(3) var<storage, read_write> close: Close;
// since it was last read: the most plants in reach at a time, whether any is about to be
struct Tally { close: atomic<u32>, near: atomic<u32> }
@group(0) @binding(4) var<storage, read_write> tally: Tally;
@group(0) @binding(5) var<storage, read> colours: array<f32>;     // of shrubs, three to a plant; a tree tells its own
@compute @workgroup_size(64) fn gather(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= min(shown[1], arrayLength(&plants))) { return; }
  let m = plants[id.x];
  let size = max(length(m[1].xyz), max(length(m[0].xyz), length(m[2].xyz)));
  let away = distance(m[3].xyz, u.eye) - u.plant.z * size - u.reach;
  if (away > u.eager.x) { return; }
  atomicStore(&tally.near, 1u);
  if (away > 0.0) { return; }
  let slot = atomicAdd(&close.count, 1u);
  atomicMax(&tally.close, slot + 1u);
  if (slot >= ${LEAF_PLANTS}u) { return; }
  var tone = vec3f(1.0);
  if (u.plant.w < 0.5) { tone = vec3f(colours[3u * id.x], colours[3u * id.x + 1u], colours[3u * id.x + 2u]); }
  let c = vec3u(clamp(tone * 255.75, vec3f(0.0), vec3f(1023.0)) + 0.5);
  close.rows[slot] = vec2u(id.x, c.r | (c.g << 10u) | (c.b << 20u));
}
`;

export const leafChooseWGSL = /* wgsl */`${VIEW}
struct Pick { first: u32, count: u32, level: u32, room: u32 }
@group(0) @binding(1) var<uniform> pick: Pick;
@group(0) @binding(2) var<storage, read> places: array<vec4f>;     // two to a sprig: middle and length, lot and number
@group(0) @binding(3) var<storage, read> close: array<u32>;
@group(0) @binding(4) var<storage, read> plants: array<mat4x4f>;
@group(0) @binding(5) var<storage, read> before: array<mat4x4f>;   // the same a frame ago
@group(0) @binding(6) var<storage, read_write> now: array<mat4x4f>;
@group(0) @binding(7) var<storage, read_write> then: array<mat4x4f>;
@group(0) @binding(8) var<storage, read_write> draw: array<atomic<u32>, 5>;
@group(0) @binding(9) var pyramid: texture_2d<f32>;
@group(0) @binding(10) var<storage, read_write> most: atomic<u32>;      // how full this draw has been
${behindDepthWGSL}
fn leafIsReal(d: f32, lot: f32, reach: f32) -> bool { return lot >= 0.0 && d < reach * (0.8 + 0.2 * lot); }
${LEAF_LANE_WGSL}
@compute @workgroup_size(64) fn choose(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= pick.count || id.y >= min(close[0], ${LEAF_PLANTS}u)) { return; }
  let a = places[2u * (pick.first + id.x)];
  let b = places[2u * (pick.first + id.x) + 1u];
  let row = close[2u + 2u * id.y];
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
  // a shadow is far coarser than the leaves that cast it
  var level = select(select(select(3u, 2u, d < u.levels.z * size), 1u, d < u.levels.y * size), 0u, d < u.levels.x * size);
  level = min(3u, level + u32(u.viewport.w));
  if (level != pick.level) { return; }
  // a tree that was struck stands somewhere else than it grew: leave it in
  if (u.plant.w < 0.5 || m[3].w >= 0.0) {
    let r = a.w * size * 0.64 + u.levels.w;
    let c = u.clip * vec4f(p, 1.0);
    let e = u.rows * r;
    if (abs(c.x) > c.w + e.w + e.x || abs(c.y) > c.w + e.w + e.y || c.w + e.w < 0.0) { return; }
    if (behind(c, e)) { return; }
  }
  let slot = atomicAdd(&draw[1], 1u);
  if (4u * slot >= 3u * pick.room) { atomicMax(&most, slot + 1u); }
  if (slot >= pick.room) { atomicSub(&draw[1], 1u); return; }
  let lane = leafLane(u32(b.y), select(0.0, m[0].w, u.plant.w > 0.5));
  m[0].w = lane;
  if (u.plant.w < 0.5) {
    // a shrub leaves the other lanes free
    let c = close[3u + 2u * id.y];
    m[1].w = f32(c & 1023u) / 255.75;
    m[2].w = f32((c >> 10u) & 1023u) / 255.75;
    m[3].w = f32(c >> 20u) / 255.75;
  }
  now[slot] = m;
  var old = before[row];
  old[0].w = lane;
  then[slot] = old;
}
`;
