// Which stones of the bars round about one camera sees, and how each lies on the
// ground there (shingle-stones.js, called from vegetation-visibility.js).
import { behindDepthWGSL } from './occlusion-depth.js';
import { terrainFieldShader } from '../../regolith-shader.js';
import { HEAP_FULL, HEAP_GONE } from '../../ground-feet.js';
import { SHINGLE_GROUND_WGSL, SHINGLE_TILE, STONE_WORDS, STONY_BEACH_WGSL } from '../../shingle-bed.js';

// A tile of ground has two words of its own, how fast the water falls at its four
// corners, which heaps lie on it, and then the ground at so many nodes a side. The
// heaps come after all the tiles, each a grid of so many places a side.
export const NODES = 5, HEAD = 4, PLACE = 4 + NODES * NODES, RUN = 256;
export const TILES = 1216, HEAPS = 48, HEAP_SIDE = 40, HEAP = 3 + HEAP_SIDE * HEAP_SIDE / 4;
/** Up to so many metres, and from -1 to 1, in one number. */
export const heapWord = (high, loose) => Math.min(4095, Math.max(0, Math.round(high / 0.00012))) * 4096 + Math.min(4095, Math.max(0, Math.round((loose + 1) / 0.0005)));
const T = SHINGLE_TILE.toFixed(1), LAST = `${NODES - 1}`;

// Two lengths of up to 0.4 m to one number of an instance, from `least` on by `step`
export const PAIR_WGSL = /* wgsl */`
fn pairUp(a: vec2f, least: f32, step_: f32) -> f32 { let k = clamp(floor((a - least) / step_ + 0.5), vec2f(0.0), vec2f(4095.0)); return k.x * 4096.0 + k.y; }
fn pairOf(a: f32, least: f32, step_: f32) -> vec2f { let k = floor(a / 4096.0); return vec2f(k, a - k * 4096.0) * step_ + least; }`;
export const TERRAIN_FIELD_WGSL = /* wgsl */`
fn terrainHash(pIn: vec3f) -> f32 {
  var p = fract(pIn * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
${terrainFieldShader(true)}`;

export const STONES_SHOWN = /* wgsl */`
struct Show {                     // as in distant-plants-wgsl.js
  clip: mat4x4f, rowLengths: vec4f,
  eye: vec4f, origin: vec4f,
  moved: vec4f,                   // of the origin since the last picture; w: the instances there is room for
  stage: vec4f, viewport: vec4f, runs: vec4u, thin: vec4f,
}
struct Box { centre: vec4f, x: vec4f, z: vec4f }
@group(0) @binding(0) var<uniform> u: Show;
@group(0) @binding(1) var<storage, read> pool: array<u32>;        // the stones of all beds
@group(0) @binding(2) var<storage, read> runs: array<vec4u>;      // first stone, how many, on which tile; 1 for gravel
@group(0) @binding(3) var<storage, read> places: array<vec4f>;    // the chart, then the tiles
@group(0) @binding(4) var<storage, read_write> visible: array<mat4x4f>;
@group(0) @binding(5) var<storage, read_write> prior: array<mat4x4f>;
@group(0) @binding(6) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(7) var pyramid: texture_2d<f32>;
@group(0) @binding(8) var<uniform> strikes: array<vec4u, 1>;
@group(0) @binding(9) var<storage, read> boxes: array<Box>;
fn saturate_(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
${TERRAIN_FIELD_WGSL}
${PAIR_WGSL}
${SHINGLE_GROUND_WGSL}
${STONY_BEACH_WGSL}
${behindDepthWGSL}
fn cleared(root: vec3f) -> bool {
  for (var k = 0u; k < u.runs.z; k++) {
    let b = boxes[k]; let d = root - b.centre.xyz;
    if (dot(d, d) <= b.centre.w * b.centre.w && abs(dot(d, b.x.xyz)) <= b.x.w + 0.1 && abs(dot(d, b.z.xyz)) <= b.z.w + 0.1) { return true; }
  }
  return false;
}
// How much of the ground is a bar: landCover's rule (materials/land-cover-wgsl.js), near by. y: the country it is in
fn barAt(up: vec3f, R: f32, h: f32, rel: f32, river: f32, tilt: f32) -> vec2f {   // tilt: past how steeply the water falls
  if (river > 60.0 || h < 0.3) { return vec2f(0.0); }
  let p = up * R; let a = terrainField(p * 0.00041 + 5.3); let b = terrainField(p.yzx * 0.0027 + a * 1.6);
  let c = terrainField(p.zxy * 0.017 + b * 1.3); let d = terrainField(p * 0.094 + c * 1.1);
  let top = max(0.30 + 0.018 * clamp(river, 0.0, 45.0) + 0.5 * (c - 0.5) + 0.3 * (d - 0.5), 0.12 - river);
  let bank = (rel + 0.018) / (max(river, 0.0) + 0.15) + 0.22 * (d - 0.5); let edge = smoothstep(-0.45, -0.10, rel);
  return vec2f((1.0 - smoothstep(top - 0.10, top + 0.16, rel)) * (1.0 - max(smoothstep(0.15, 0.31, bank), smoothstep(0.17, 0.32, tilt) * edge)), a);
}
// What the ground has heaped against a great stone (ground-heaps.js) at a place: how high, how coarse, and which way it climbs
struct Heaped { lies: vec2f, climb: vec3f }
fn heapCell(o: u32, i: u32, j: u32) -> vec2f { let k = j * ${HEAP_SIDE}u + i; let word = places[o + 3u + (k >> 2u)][k & 3u]; let high = floor(word / 4096.0); return vec2f(high * 0.00012, (word - high * 4096.0) * 0.0005 - 1.0); }
fn heapSample(o: u32, p: vec2f) -> vec2f {
  if (any(p < vec2f(0.0)) || any(p >= vec2f(${HEAP_SIDE - 1}.0))) { return vec2f(0.0); }
  let c = vec2u(p); let f = fract(p); return mix(mix(heapCell(o, c.x, c.y), heapCell(o, c.x + 1u, c.y), f.x), mix(heapCell(o, c.x, c.y + 1u), heapCell(o, c.x + 1u, c.y + 1u), f.x), f.y);
}
fn heapedAt(on: vec4f, place: vec3f, half: f32) -> Heaped {
  var found = Heaped(vec2f(0.0), vec3f(0.0));
  for (var k = 0; k < 4; k++) {
    if (on[k] < 0.5) { break; }
    let o = ${HEAD + TILES * PLACE}u + (u32(on[k]) - 1u) * ${HEAP}u; let corner = places[o]; let x = places[o + 1u]; let y = places[o + 2u]; let d = place - corner.xyz;
    let per = vec2f(corner.w, x.w); let p = vec2f(dot(d, x.xyz), dot(d, y.xyz)) * per; let here = heapSample(o, p); if (here.x <= found.lies.x) { continue; }
    let e = max(half * per, vec2f(1.0)); let rise = vec2f(heapSample(o, p + vec2f(e.x, 0.0)).x - heapSample(o, p - vec2f(e.x, 0.0)).x, heapSample(o, p + vec2f(0.0, e.y)).x - heapSample(o, p - vec2f(0.0, e.y)).x) * 0.5 * per / e;
    found = Heaped(here, x.xyz * rise.x + y.xyz * rise.y);
  }
  return found;
}
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) k: u32) {
  if ((group.x >> 2u) >= u.runs.y) { return; }
  let run = runs[u.runs.x + (group.x >> 2u)]; let i = (group.x & 3u) * 64u + k; if (i >= run.y) { return; }
  let o = (run.x + i) * ${STONE_WORDS}u; let t = ${HEAD}u + run.z * ${PLACE}u;
  let T = places[0].xyz; let B = places[1].xyz; let N = places[2].xyz; let own = places[t]; let more = places[t + 1u];
  let su = vec2f(bitcast<f32>(pool[o]), bitcast<f32>(pool[o + 1u])); let size = vec3f(bitcast<f32>(pool[o + 4u]), bitcast<f32>(pool[o + 5u]), bitcast<f32>(pool[o + 6u]));

  // the ground under it, between four nodes of its tile
  let q = clamp(su * (f32(${LAST}) / ${T}), vec2f(0.0), vec2f(f32(${LAST}) - 0.001)); let c0 = vec2u(q); let f = fract(q); let n = t + 4u + c0.y * ${NODES}u + c0.x;
  let n00 = places[n]; let n10 = places[n + 1u]; let n01 = places[n + ${NODES}u]; let n11 = places[n + ${NODES + 1}u];
  let ground = mix(mix(n00, n10, f.x), mix(n01, n11, f.x), f.y); let grid = f32(${LAST}) / ${T};
  var climb = vec2f(mix(n10.x - n00.x, n11.x - n01.x, f.y), mix(n01.x - n00.x, n11.x - n10.x, f.x)) * grid;
  var place = T * (own.x + su.x) + B * (own.y + su.y) + N * ground.x; let away = distance(place, u.eye.xyz);
  var heap = heapedAt(places[t + 3u], place, size.x); let stands = 1.0 - smoothstep(${HEAP_FULL}.0, ${HEAP_GONE}.0, away); heap.lies.x *= stands;
  climb += vec2f(dot(heap.climb, T), dot(heap.climb, B)) * stands; place += N * heap.lies.x;
  let grown = shingleGrown(size.y, away) * smoothstep(0.0, 0.5, places[1].w - more.w); if (grown <= 0.0) { return; }
  // (snow lies on some of them before it lies on all)
  if (more.x > 0.0 && fract(f32(run.x + i) * 0.7548777) < smoothstep(0.08, 0.55, more.x)) { return; }
  let c = u.clip * vec4f(place, 1.0); let e = u.rowLengths * (1.3 * size.x + 0.12);
  if (any(abs(c.xy) > vec2f(c.w + e.w) + e.xy) || c.z < -e.z || behind(c, e)) { return; }

  let rel = ground.y; let up = normalize(u.origin.xyz + place); let beach = more.z > 0.5; var bar = vec2f(0.0);
  let corner = places[t + 2u]; let part = su / ${T}; let falls = mix(mix(corner.x, corner.y, part.x), mix(corner.z, corner.w, part.x), part.y);
  if (beach) { let p = up * places[0].w; bar = vec2f(stonyBeach(p, rel, ground.w), terrainField(p * 0.00041 + 5.3)); } else { bar = barAt(up, places[0].w, more.y, rel, ground.z, ground.w - falls); }
  if (bar.x < 0.08) { return; }
  let plot = own.zw + part; let lie = shingleHeaped(shingleLie(plot, rel, ground.z, falls, bar.x), plot, heap.lies); let over = max(lie.x, lie.y);
  // The ground that is drawn is what lies uppermost, and where a river runs its surface
  let under = select(max(-rel, 0.0), 0.0, beach); let gravel = run.w == 1u; let lift = select(0.0, lie.x, gravel); let sunk = max(over, 0.0) + under - lift;
  let tall = bitcast<f32>(pool[o + 10u]); if (tall + lift < 0.004 + select(over, lie.y, gravel)) { return; }
  let top = tall - sunk; if (top < 0.002 || cleared(place)) { return; }
  let slot = atomicAdd(&args[1], 1u); let room = u32(u.moved.w); if (slot >= room) { atomicMin(&args[1], room); return; }

  let level = normalize(N - T * climb.x - B * climb.y); let east = normalize(T - level * dot(T, level)); let north = cross(level, east);
  let lean = normalize(vec3f(-bitcast<f32>(pool[o + 8u]), -bitcast<f32>(pool[o + 9u]), 1.0)); let turn = bitcast<f32>(pool[o + 7u]);
  let along = vec3f(cos(turn), sin(turn), 0.0); let x = normalize(along - lean * dot(along, lean)); let y = cross(lean, x);
  let high = bitcast<f32>(pool[o + 2u]) - sunk - (1.0 - grown) * top; let root = place + level * high;
  let m = mat4x4f(vec4f(root, f32(pool[o + 3u] & 0xffffffu)), vec4f((east * x.x + north * x.y + level * x.z) * size.x, size.z),
    vec4f((east * y.x + north * y.y + level * y.z) * size.y, shingleDamp(plot, max(rel, 0.0) + heap.lies.x, ground.z)),
    vec4f(pairUp(lie, -0.1, 0.0001), high, pairUp(climb, -1.0, 0.0005), floor(saturate_(bar.y) * 255.0) + select(0.0, 256.0, gravel) + min(((1.0 - grown) * top + under) * 4.0, 0.9) + f32(strikes[0].x & 0u)));
  visible[slot] = m; prior[slot] = mat4x4f(vec4f(root + u.moved.xyz, m[0].w), m[1], m[2], m[3]);
}
`;
