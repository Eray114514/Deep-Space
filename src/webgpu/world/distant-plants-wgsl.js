// Plants beyond those the processor plants (distant-plants.js): sown on the GPU,
// a page of ground at a time. What grows where is each kind's own rule, that of
// distant-trees-wgsl.js or distant-scrub-wgsl.js, which names a pass `plant`
// that puts down what it finds; the passes round it are the same for all.
import { GROUND_PASSES, FIELD, RIM } from './ground-pages-wgsl.js';
import { behindDepthWGSL } from './occlusion-depth.js';
import { WOOD_LIGHT_WGSL } from '../../vegetation/understorey-light.js';
import { STRIKE_PROBES, STRIKE_SLOTS } from '../../vegetation/tree-strikes.js';

// The words that a plant takes, what is told of a page, and the words that the
// card tells of one with so many groups
export const WORDS = 5, SOW_BYTES = 512;
export const rowOf = (groups) => 8 * Math.ceil((groups + 3) / 8);
export const tallyOf = (groups) => 2 * groups + 3;
// Words of the ground's field to a texel
export const LANE = GROUND_PASSES.includes('field[o + 2u]') ? 3 : 2;
export const f = (x) => { const s = String(+x); return /[.e]/.test(s) ? s : s + '.0'; };

export const LOTS = /* wgsl */`
fn mixBits(input: u32) -> u32 { var x = (input ^ (input >> 16u)) * 0x7feb352du; x = (x ^ (x >> 15u)) * 0x846ca68bu; return x ^ (x >> 16u); }
fn randomLane(seed: u32, lane: u32) -> f32 { return f32(mixBits(seed + lane * 0x9e3779b9u) >> 8u) / 16777216.0; }
`;

// What a page has to know beyond its ground: where the cells of the lattice lie on it
export const SOW_HEAD = /* wgsl */`
  base: vec2f, alongX: vec2f, alongY: vec2f, most: f32, density: f32,   // texel of the first cell's corner, texels to a cell; the share of all plants it holds
  first: vec2i, cells: vec2i, face: i32, seed: u32, start: u32, slot: u32,
  hold: vec4u,                    // the most plants it may keep`;
export const SOW_HEAD_WORDS = 20;

/**
 * @param groups  kinds by the parts that each is sorted into, 128 at most
 * @param rule    WGSL of a struct Sow that opens with SOW_HEAD, and of the pass `plant`
 */
export const sowPasses = (groups, rule) => /* wgsl */`
${GROUND_PASSES}
${LOTS}
const GROUPS: u32 = ${groups}u;
@group(1) @binding(0) var<uniform> sow: Sow;
@group(1) @binding(1) var<storage, read_write> found: array<u32>;             // the plants of this page as they turn up
@group(1) @binding(2) var<storage, read_write> tally: array<atomic<u32>>;    // how many; then by kind and part; then where the next of each goes
@group(1) @binding(3) var<storage, read_write> pool: array<u32>;
@group(1) @binding(4) var<storage, read_write> rows: array<u32>;            // what the processor asks of each page: how many of each kind and part, the lowest root and the highest

struct Soil { h: f32, crease: f32, rock: f32, river: f32, moist: f32, cover: f32${LANE > 2 ? ', rel: f32, marsh: f32' : ''} }
fn soilAt(texel: vec2f) -> Soil {
  let q = clamp(texel + ${RIM + 1}.0, vec2f(0.0), vec2f(${FIELD - 1}.0 - 0.001)); let i = vec2u(q); let k = fract(q); let o = (i.y * ${FIELD}u + i.x) * ${LANE}u; let r = ${FIELD * LANE}u;
  let a = mix(mix(field[o], field[o + ${LANE}u], k.x), mix(field[o + r], field[o + r + ${LANE}u], k.x), k.y);
  let b = mix(mix(field[o + 1u], field[o + ${LANE + 1}u], k.x), mix(field[o + r + 1u], field[o + r + ${LANE + 1}u], k.x), k.y);${LANE > 2 ? `
  let c = mix(mix(field[o + 2u].w, field[o + ${LANE + 2}u].w, k.x), mix(field[o + r + 2u].w, field[o + r + ${LANE + 2}u].w, k.x), k.y);` : ''}
  return Soil(a.x, a.y, max(a.z, 0.0), a.w, b.x, b.y${LANE > 2 ? ', c, saturate(-a.z)' : ''});
}
fn ramp(a: f32, b: f32, x: f32) -> f32 { let t = saturate((x - a) / (b - a)); return t * t * (3.0 - 2.0 * t); }
fn texelOf(cell: vec2f) -> vec2f { return sow.base + cell.x * sow.alongX + cell.y * sow.alongY; }
fn cellSeed(at: vec2i) -> u32 { return mixBits(sow.seed ^ (u32(sow.face + 1) * 0x4ded731u) ^ (u32(at.x) * 0x13c6ef37u) ^ (u32(at.y) * 0x7c15d93bu)); }
// Put a plant down: its number, its kind and part, its place and what else it is
fn putDown(seed: u32, group: u32, t: vec2f, h: f32, sink: f32, more: u32) {
  let n = atomicAdd(&tally[0], 1u); if (n >= sow.hold.x) { return; }
  atomicAdd(&tally[1u + group], 1u); let high_ = u32(clamp(h + 20000.0, 0.0, 1e5) * 4.0); atomicMin(&tally[2u * GROUPS + 1u], high_); atomicMax(&tally[2u * GROUPS + 2u], high_);
  let p = placeOf(t); let root = p * world.R + (page.centre.xyz + p) * (h - sink); let o = n * ${WORDS}u;
  found[o] = bitcast<u32>(root.x); found[o + 1u] = bitcast<u32>(root.y); found[o + 2u] = bitcast<u32>(root.z); found[o + 3u] = seed; found[o + 4u] = group | more;
}
${rule}
@compute @workgroup_size(64) fn fresh(@builtin(global_invocation_id) id: vec3u) { if (id.x < arrayLength(&tally)) { atomicStore(&tally[id.x], select(0u, 0xffffffffu, id.x == 2u * GROUPS + 1u)); } }

// where each kind and part begins
@compute @workgroup_size(1) fn order() {
  var sum = 0u; let o = sow.slot * ${rowOf(groups)}u;
  for (var g = 0u; g < GROUPS; g++) { let n = atomicLoad(&tally[1u + g]); atomicStore(&tally[1u + GROUPS + g], sum); rows[o + g] = n; sum += n; }
  rows[o + GROUPS] = atomicLoad(&tally[2u * GROUPS + 1u]); rows[o + GROUPS + 1u] = atomicLoad(&tally[2u * GROUPS + 2u]); rows[o + GROUPS + 2u] = atomicLoad(&tally[0]);
}
@compute @workgroup_size(64) fn sort(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= min(atomicLoad(&tally[0]), sow.hold.x)) { return; }
  let o = i * ${WORDS}u; let to = (sow.start + atomicAdd(&tally[1u + GROUPS + (found[o + 4u] & 127u)], 1u)) * ${WORDS}u;
  for (var w = 0u; w < ${WORDS}u; w++) { pool[to + w] = found[o + w]; }
}
`;
export const SOW_STEPS = ['fresh', 'plant', 'order', 'sort'];

// Plants shown to one camera, a kind at a time. A run is a stretch of the pool
// that belongs to one page; a group of 64 takes a quarter of one.
export const RUN = 256, SHOW_BYTES = 192;
/**
 * @param range  how they thin out: \`band\`, the share over which one comes in, and \`widest\`, the most it grows for those that went
 * @param size   WGSL of fn sizeOf(what: u32, seed: u32, wider: f32) -> Size
 * @param struck whether they can be struck, as trees can
 * @param turn   WGSL of the angle one is turned by, of `what`, `seed`, `up`, `tangent` and `bitangent`
 */
export const showPass = (range, size, struck, turn = 'randomLane(seed, 6u) * 6.28318530718') => /* wgsl */`
struct Show {
  clip: mat4x4f, rowLengths: vec4f,
  eye: vec4f,                     // w: how far past its foot the tallest reaches, over its size
  origin: vec4f,                  // of the mesh, from the middle of the world; w: where those the CPU plants end
  moved: vec4f,                   // of that since the last picture; w: the instances there is room for
  stage: vec4f, viewport: vec4f,  // z: whether there is a depth pyramid, w: whether any tree was struck
  runs: vec4u,                    // the first run, how many; the places that are kept clear
  thin: vec4f,                    // from where they thin out and how fast; from where the last of them go, and where none is left
}
struct Box { centre: vec4f, x: vec4f, z: vec4f }
@group(0) @binding(0) var<uniform> u: Show;
@group(0) @binding(1) var<storage, read> pool: array<u32>;
@group(0) @binding(2) var<storage, read> runs: array<vec4u>;      // first plant, how many, whose page
@group(0) @binding(3) var<storage, read> places: array<vec4f>;    // of the pages, from the mesh's origin; w: the share of all plants a page has, and in 64ths above two how far it has come in
@group(0) @binding(4) var<storage, read_write> visible: array<mat4x4f>;
@group(0) @binding(5) var<storage, read_write> prior: array<mat4x4f>;
@group(0) @binding(6) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(7) var pyramid: texture_2d<f32>;
@group(0) @binding(8) var<uniform> strikes: array<vec4u, ${STRIKE_SLOTS / 2}>;
@group(0) @binding(9) var<storage, read> boxes: array<Box>;
${LOTS}
${WOOD_LIGHT_WGSL}
${behindDepthWGSL}
fn struckBy(seed: u32) -> u32 {
  var slot = seed & ${STRIKE_SLOTS - 1}u;
  for (var k = 0u; k < ${STRIKE_PROBES}u; k++) {
    let pair = strikes[slot >> 1u]; let entry = select(pair.xy, pair.zw, (slot & 1u) == 1u);
    if (entry.y == 0u) { return 0u; } if (entry.x == seed) { return entry.y; } slot = (slot + 1u) & ${STRIKE_SLOTS - 1}u;
  }
  return 0u;
}
fn cleared(root: vec3f, padding: f32) -> bool {
  for (var k = 0u; k < u.runs.z; k++) {
    let b = boxes[k]; let d = root - b.centre.xyz;
    if (dot(d, d) <= b.centre.w * b.centre.w && abs(dot(d, b.x.xyz)) <= b.x.w + padding && abs(dot(d, b.z.xyz)) <= b.z.w + padding) { return true; }
  }
  return false;
}
// how wide and high it is over its mesh, how far it reaches past its own width, what room it keeps, and which it is of its kind
struct Size { width: f32, height: f32, spread: f32, room: f32, kin: f32, crowd: f32, roof: f32 }
${size}
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) k: u32) {
  if ((group.x >> 2u) >= u.runs.y) { return; }
  let run = runs[u.runs.x + (group.x >> 2u)]; let i = (group.x & 3u) * 64u + k; if (i >= run.y) { return; }
  let o = (run.x + i) * ${WORDS}u; let place = places[run.z]; let root = place.xyz + vec3f(bitcast<f32>(pool[o]), bitcast<f32>(pool[o + 1u]), bitcast<f32>(pool[o + 2u]));
  let seed = pool[o + 3u]; let rank = randomLane(seed, 9u); let far = distance(root, u.eye.xyz);
  if (far < u.origin.w * (0.94 + 0.12 * rank)) { return; }
  // those that are left stand for those that went${struck ? /* wgsl */`. Against the sky and along the
  // ground that takes width; from overhead the ground's own picture of the wood does it,
  // and a crown grown for its neighbours would be a bright dot in it
  let from_ = u.eye.xyz - root; let foot = u.origin.xyz + root; let over = smoothstep(0.42, 0.80, dot(from_, foot) / (far * length(foot)));` : /* wgsl */`
  let over = 0.0;`}
  let come = floor(place.w * 0.5); let gone = 1.0 - smoothstep(u.thin.z * (1.0 - 0.45 * over), u.thin.w * (1.0 - 0.36 * over), far); let share = min(pow(u.thin.x / max(far, u.thin.x), u.thin.y), place.w - 2.0 * come); let keep = share * gone * come / 64.0;
  let presence = saturate((keep * ${f(1 + range.band)} - rank) / (keep * ${f(range.band)} + 1e-6)); if (presence <= 0.0) { return; }
  let it = sizeOf(pool[o + 4u], seed, mix(clamp(pow(share, -0.4), 1.0, ${f(range.widest)}), 1.0, over));
  let c = u.clip * vec4f(root, 1.0); let e = u.rowLengths * (u.eye.w * max(it.width * it.spread, it.height) + 0.2);
  if (any(abs(c.xy) > vec2f(c.w + e.w) + e.xy) || c.z < -e.z || c.z - e.z > c.w + e.w || behind(c, e)) { return; }
  if (cleared(root, it.room)) { return; }
  let slot = atomicAdd(&args[1], 1u); let room = u32(u.moved.w); if (slot >= room) { atomicMin(&args[1], room); return; }
  // from here on as plantTransform in vegetation-placement-wgsl.js
  let up = normalize(u.origin.xyz + root); let pole = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(up.y) > 0.93); let tangent = normalize(cross(pole, up)); let bitangent = cross(tangent, up);
  let what = pool[o + 4u]; let angle = ${turn}; let axis = tangent * cos(angle) + bitangent * sin(angle); let side = cross(axis, up);
  let struck = ${struck ? 'select(0u, struckBy(seed), u.viewport.w > 0.5)' : 'min(strikes[0].x, 0u)'}; let kin = it.kin; let row = 2.0 * f32(struck & 2047u) - 1.0;
  let m = mat4x4f(vec4f(axis * it.width, randomLane(seed, 3u)), vec4f(up * it.height, -100.0 - (it.crowd + 2.0 * round((1.0 - presence) * 31.0))), vec4f(side * it.width, it.roof),
    vec4f(root, select(kin, -4.0 * (row + select(0.0, 1.0, (struck & 2048u) != 0u)) - kin, struck != 0u)));
  var old = m; old[3] = vec4f(root + u.moved.xyz, m[3].w); prior[slot] = old;
  var shown = m;${struck ? '' : /* wgsl */`
  // Far off, the ground is a mesh of wide triangles, and what is as low as this may
  // lie under one: bring it toward the eye, as much smaller, and it keeps its place
  // on the screen (scatterVertex in scatter-wgsl.js does so for the ones near by).
  let ahead = 1.0 - 0.02 * smoothstep(70.0, 220.0, far);
  for (var j = 0; j < 3; j++) { shown[j] = vec4f(m[j].xyz * ahead, m[j].w); }
  shown[3] = vec4f(u.eye.xyz + (root - u.eye.xyz) * ahead, m[3].w);`}
  visible[slot] = shown;
}
`;
