// The shaders of voxel-trees.js: the layout of what they share, the passes that
// put voxels on the screen, and what a material reads a pixel's voxel with.
import { FOOT_LANE_WGSL, GROVE_SPREAD } from '../../vegetation/tree-lanes.js';
import { STANDS } from '../../vegetation/tree-impostor.js';
import { BATCH } from './voxel-bake.js';
export { STANDS };

// Workgroups along a dispatch; sizes of voxel that a plant may have
export const ACROSS = 512, LEVELS = 8;
// Bits of the number of a plant in the list of batches; the rest has which batch of its level. And packs there may be.
const PLANT = 21; export const PLANTS = 1 << PLANT, LEVEL_BATCHES = 1 << 32 - PLANT, PACKS = 256;
export const FEATURE = 'atomic-vec2u-min-max';
export const LOOK_BYTES = 128, PACK_BYTES = 128, TREE_BYTES = 64, KIND_BYTES = 32 + 16 * STANDS;
const f = (x) => { const s = String(+x); return /[.e]/.test(s) ? s : s + '.0'; };

const STRUCTS = /* wgsl */`
struct Look {
  clip: mat4x4f,      // from the frame the plants are placed in
  eye: vec4f,         // where it looks from, w: pixels to a metre one metre away; for the sun the way toward it, w: pixels to a metre
  size: vec4f,        // of the picture in pixels; how many of them a voxel is wide; 1 for the sun
  room: vec4u,        // plants and batches there is room for
  how: vec4f,         // above which value of a noise the sun gets through a crown; how much of what a voxel covers is drawn; how far off the plants are that are drawn first
}
struct Pack {
  origin: vec4f,      // w: how tall it was grown
  box: vec4f,         // w: how wide its finest voxel is
  paint: vec4f,       // the hue of its bark; w: one over the brightness of its leaves where nothing shades them
  kind: vec4f,        // the height of the canopy it stands in over its own; how readily it bends; 1 for a shrub
  levels: array<vec2u, ${LEVELS}>,     // first batch and how many
}
struct Tree {
  root: vec3f, what: u32,      // pack 8 bits, level 3, from the sixteenth bit the roof over its foot 8, how closed the wood is round it 8
  x: vec3f, tone: u32,         // its axes, as long as it is wide and high over what it was grown to. Of its leaves' colour roots over two, 8 bits each; its own random number 8
  y: vec3f, bend: u32,         // how far the wind takes its top along x and z, in metres as grown
  z: vec3f, face: u32,         // half a side of a voxel full of leaves, in pixels a metre away: what of its side shows, turned as it is, and what of its top
}
// The workgroups that the next splat takes and the batch it begins with; the batches in the list from its front, and those from its end that wait
struct Args {
  x: atomic<u32>, y: atomic<u32>, z: atomic<u32>, batches: atomic<u32>,
  trees: atomic<u32>, later: atomic<u32>, first: atomic<u32>, near: atomic<u32>,
  siftX: atomic<u32>, siftY: atomic<u32>, siftZ: atomic<u32>, wanted: atomic<u32>,
}
`;
const plain = (code) => code.replaceAll('atomic<u32>', 'u32');

// Where a voxel is. A crown reaches for the gaps beside it in a closed wood, and the
// wind bends the stem (crownSpread and treeWind in farflora-wgsl.js).
//
// A plant changes from one size of voxel to the next over HAND of an octave of its distance either
// way, voxel by voxel, each in a WAY-th of that time: both sizes of it are drawn meanwhile. Changed
// in one frame, every crown of a hillside that is flown over flickered once as its turn came.
const HAND = 0.24, WAY = 0.35;
const SIZES = /* wgsl */`
// the size of voxel that a place this far off wants, over the finest there is, in doublings
fn voxelWants(k: ptr<storage, Pack>, l: vec4f, eye: vec4f, away: f32, size: f32, rand: f32) -> f32 { return log2(max(l.z * away / eye.w / ((*k).box.w * size), 1e-6)) + 0.5 * (rand - 0.5); }
// how much of a voxel of that level is drawn where so much is wanted; lot: its own, 0 to 1
fn voxelShare(k: ptr<storage, Pack>, level: u32, wants: f32, lot: f32) -> f32 {
  let turn = saturate((vec2f(wants) - vec2f(f32(level)) + vec2f(0.5, -0.5)) * ${f(0.5 / HAND)} + 0.5);     // from the finer to this, from this to the coarser
  let done = saturate((turn * ${f(1 + WAY)} - lot) * ${f(1 / WAY)}); let last = level == ${LEVELS - 1}u || (*k).levels[min(level + 1u, ${LEVELS - 1}u)].y == 0u;
  return select(done.x, 1.0, level == 0u) * select(1.0 - done.y, 1.0, last);
}
`;
const PLACE = /* wgsl */`
fn voxelOwn(k: ptr<storage, Pack>, w: u32) -> vec3f { return (*k).origin.xyz + (*k).box.xyz * vec3f(f32(w & 1023u) / 1023.0, f32((w >> 10u) & 4095u) / 4095.0, f32(w >> 22u) / 1023.0); }
fn voxelSpread(t: Tree, high: f32) -> f32 { return 1.0 + ${f(GROVE_SPREAD)} * f32(t.what >> 24u) / 255.0 * smoothstep(0.12, 0.42, high); }
fn voxelPlace(t: Tree, own: vec3f, high: f32) -> vec3f {
  let spread = voxelSpread(t, high); if (t.bend == 0u) { return t.root + t.x * (own.x * spread) + t.y * own.y + t.z * (own.z * spread); }
  let lean = unpack2x16float(t.bend) * pow(clamp(high, 0.0, 1.25), 2.2);
  return t.root + t.x * (own.x * spread + lean.x) + t.y * (own.y - dot(lean, lean) / max(2.0 * own.y, 1.0)) + t.z * (own.z * spread + lean.y);
}
`;

/**
 * First pass, once for each species in sight: of the instances that vegetation
 * placement left (the matrices of showPass and vegetation-cull-wgsl.js) it makes
 * plants with a size of voxel each, and lists their batches.
 * `own` may define what else becomes of a plant on its way, in group 2:
 *   growPlant(plant: ptr<function, Plant>, lane: f32, pack: u32)
 * lane is what placement left in the last lane of its matrix.
 */
export const claimWGSL = (own = /* wgsl */`
fn growPlant(plant: ptr<function, Plant>, lane: f32, pack: u32) {}`) => /* wgsl */`
${STRUCTS}${SIZES}
struct Kind {
  stages: vec4u,      // how many plants of each stage; w: instances at most
  shift: vec4f,       // from the frame of its instances to that of the look; w: from where on it is drawn from voxels, for growPlant
  stands: array<vec4f, ${STANDS}>,     // of each plant: its pack, its width and height over those the instance has
}
struct Plant {
  root: vec3f, x: vec3f, y: vec3f,
  rand: f32, roof: f32,
  cover: f32,         // how closed the wood is round it (a shrub: how dry its country is)
  tone: vec3f, bend: vec2f,
  there: f32,         // how much of it is there yet, 0 to 1
}
@group(0) @binding(0) var<uniform> look: Look;
@group(0) @binding(1) var<storage, read> packs: array<Pack>;
@group(0) @binding(2) var<storage, read_write> args: Args;
@group(0) @binding(3) var<storage, read_write> trees: array<Tree>;
@group(0) @binding(4) var<storage, read_write> batches: array<u32>;
@group(1) @binding(0) var<uniform> kind: Kind;
@group(1) @binding(1) var<storage, read> matrices: array<mat4x4f>;
@group(1) @binding(2) var<storage, read> drawn: array<u32>;      // the instances' draw arguments
${FOOT_LANE_WGSL}${own}
@compute @workgroup_size(64) fn claim(@builtin(global_invocation_id) g: vec3u) {
  let i = g.y * ${ACROSS * 64}u + g.x; if (i >= min(kind.stages.w, drawn[1])) { return; }
  let m = matrices[i]; let packed = -m[1].w - 100.0; let gone = floor(packed * 0.5 + 0.001); let presence = 1.0 - gone / 31.0;
  // which plant of its species (pictureStand in farflora-wgsl.js)
  let lane = m[3].w; let kin = select(lane, -lane - 4.0 * floor(-lane * 0.25), lane < 0.0); let stage = u32(kin); let n = kind.stages;
  let first = select(select(0u, n.x, stage == 1u), n.x + n.y, stage > 1u); let count = select(select(n.x, n.y, stage == 1u), n.z, stage > 1u); let stand = kind.stands[first + min(u32(fract(kin) * f32(count)), count - 1u)];
  let pack = u32(stand.x); let k = &packs[pack]; var t = Plant(m[3].xyz + kind.shift.xyz, m[0].xyz * (stand.y * presence), m[1].xyz * (stand.z * presence), m[0].w, footRoof(m[2].w), clamp(packed - 2.0 * gone, 0.0, 1.0), vec3f(1.0), vec2f(0.0), 1.0);
  growPlant(&t, lane, pack);
  let wide = length(t.x); let tall = length(t.y); if (tall <= 0.0 || t.there <= 0.0) { return; } let up = t.y / tall; let high = (*k).origin.w * tall;
  let middle = t.root + up * (0.5 * high); let radius = max(0.5 * high, 0.5 * max((*k).box.x, (*k).box.z) * wide * ${f(1 + GROVE_SPREAD)});
  let c = look.clip * vec4f(middle, 1.0); let sun = look.size.w > 0.5; if (!sun && c.w < -radius) { return; }
  if (any(abs(c.xy) > vec2f(max(c.w, 0.0)) + 2.6 * radius * look.eye.w / look.size.xy)) { return; }
  // As large a voxel as wanted, in pixels. Neighbours do not all change over at one distance, and a plant
  // that is changing has both of its sizes in the list (the sun looks from one distance only).
  let away = select(max(distance(look.eye.xyz, middle), 1.0), 1.0, sun); let wants = voxelWants(k, look.size, look.eye, away, 0.5 * (wide + tall), t.rand);
  let slack = select(${f(HAND)} + 0.01 + 1.45 * radius / max(away - radius, 0.25 * radius), 0.0, sun);
  var low = i32(round(wants)); var most = low; if (!sun) { low = i32(floor(wants - 0.5 - slack)) + 1; most = i32(ceil(wants + 0.5 + slack)) - 1; }
  var last = ${LEVELS - 1}; while (last > 0 && (*k).levels[last].y == 0u) { last--; } low = clamp(low, 0, last); most = clamp(most, low, last);
  // how it is turned to whoever looks, and what of a voxel's faces that shows
  let z = cross(t.x, up); let d = select((look.eye.xyz - middle) / max(distance(look.eye.xyz, middle), 1e-3), look.eye.xyz, sun); let turned = abs(vec3f(dot(d, t.x), dot(d, up), dot(d, z)));
  let crown = 1.0 + ${f(0.9 * GROVE_SPREAD)} * t.cover;
  for (var level = low; level <= most; level++) {
  let span = (*k).levels[level].y; let slot = atomicAdd(&args.trees, 1u); if (slot >= look.room.x) { return; }
  let half = 0.5 * (*k).box.w * f32(1u << u32(level)) * look.eye.w;
  let face = half * sqrt(saturate(t.there) * look.how.y / 63.0 * vec2f((turned.x + turned.z) * crown * tall, turned.y * wide * wide * crown * crown));
  let what = pack | (u32(level) << 8u) | (u32(saturate(t.roof) * 255.0 + 0.5) << 16u) | (u32(saturate(t.cover) * 255.0 + 0.5) << 24u);
  trees[slot] = Tree(t.root, what, t.x, pack4x8unorm(vec4f(sqrt(t.tone) * 0.5, t.rand)), t.y, pack2x16float(t.bend), z, pack2x16float(face));
  if (sun || distance(look.eye.xyz, middle) < look.how.z) { let to = atomicAdd(&args.batches, span); for (var q = to; q < min(to + span, look.room.y); q++) { batches[q] = slot | ((q - to) << ${PLANT}u); } }
  else { let to = atomicAdd(&args.later, span); for (var q = to; q < min(to + span, look.room.y); q++) { batches[look.room.y - 1u - q] = slot | ((q - to) << ${PLANT}u); } }
  }
}
fn turnsFor(n: u32) { atomicStore(&args.x, min(n, ${ACROSS}u)); atomicStore(&args.y, (n + ${ACROSS - 1}u) / ${ACROSS}u); atomicStore(&args.z, 1u); }
// before the first splat, and before that of what the sift has left
@compute @workgroup_size(1) fn order() {
  let all = atomicLoad(&args.batches); let later = atomicLoad(&args.later); let n = min(all, look.room.y); let sifts = (min(later, look.room.y) + 63u) / 64u; turnsFor(n);
  atomicStore(&args.wanted, all + later); atomicStore(&args.batches, n); atomicStore(&args.near, n); atomicStore(&args.siftX, min(sifts, ${ACROSS}u)); atomicStore(&args.siftY, (sifts + ${ACROSS - 1}u) / ${ACROSS}u); atomicStore(&args.siftZ, 1u);
}
@compute @workgroup_size(1) fn rest() {
  let near = atomicLoad(&args.near); let n = min(atomicLoad(&args.batches), look.room.y); atomicStore(&args.batches, n); atomicStore(&args.first, near); turnsFor(n - near);
}
`;

// Of a voxel's number: its batch in the list and its place in that. And where the records of a batch begin, in pairs of words
const NAMED = /* wgsl */`
fn plantOf(entry: u32) -> u32 { return entry & ${PLANTS - 1}u; }
fn packOf(t: Tree) -> u32 { return t.what & 255u; }
fn levelOf(t: Tree) -> u32 { return (t.what >> 8u) & 7u; }
fn batchOf(k: ptr<storage, Pack>, t: Tree, entry: u32) -> u32 { return (*k).levels[levelOf(t)].x + (entry >> ${PLANT}u); }
fn recordsOf(k: ptr<storage, Pack>, t: Tree, entry: u32) -> u32 { return batchOf(k, t, entry) * ${2 * BATCH}u; }
`;
// A crown is not a lid: here and there the sun comes down through it (fs_shadow in farflora-wgsl.js).
const GAPS = /* wgsl */`
fn gapHash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn gapNoise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(gapHash(i), gapHash(i + vec2f(1.0, 0.0)), u.x), mix(gapHash(i + vec2f(0.0, 1.0)), gapHash(i + vec2f(1.0, 1.0)), u.x), u.y);
}
`;
// Where in a pixel its samples lie, from the middle
const SPOTS = { 1: ['vec2f(0.0, 0.0)'], 2: ['vec2f(-0.25, -0.25)', 'vec2f(0.25, 0.25)'] };
/**
 * Second pass: every voxel as a square of the screen, as large as what its leaves
 * cover seen from there. Of all that fall on a pixel the nearest has to stay.
 *   wide   depth and number go in with one atomic write of sixty-four bits (FEATURE)
 *   near   without that: the depths alone, and
 *   name   then the numbers, by whoever finds its own depth there
 *   sun    depths alone, of a map that is nearest at 0
 */
export const splatWGSL = (way, samples = 1) => /* wgsl */`
${way === 'wide' ? 'enable atomic_vec2u_min_max;' : ''}
${plain(STRUCTS)}${SIZES}${PLACE}${NAMED}${way === 'sun' ? GAPS : ''}
const SAMPLES = ${samples}; const SPOTS = array<vec2f, ${samples}>(${SPOTS[samples].join(', ')});
@group(0) @binding(0) var<uniform> look: Look;
@group(0) @binding(1) var<storage, read> packs: array<Pack>;
@group(0) @binding(2) var<storage, read> voxels: array<vec2u>;
@group(0) @binding(3) var<storage, read> args: Args;
@group(0) @binding(4) var<storage, read> trees: array<Tree>;
@group(0) @binding(5) var<storage, read> batches: array<u32>;
@group(0) @binding(6) var<storage, read_write> cells: array<atomic<${way === 'wide' ? 'vec2u' : 'u32'}>>;
${way === 'name' ? '@group(0) @binding(7) var<storage, read_write> names: array<atomic<u32>>;' : ''}
@compute @workgroup_size(${BATCH}) fn splat(@builtin(workgroup_id) g: vec3u, @builtin(local_invocation_index) i: u32) {
  let n = args.first + g.y * ${ACROSS}u + g.x; if (n >= args.batches) { return; }
  let entry = batches[n]; let t = trees[plantOf(entry)]; let k = &packs[packOf(t)]; let v = voxels[recordsOf(k, t, entry) + i]; if (v.y == 0u) { return; }
  let sun = look.size.w > 0.5; let own = voxelOwn(k, v.x); let place = voxelPlace(t, own, own.y / (*k).origin.w);
  let c = look.clip * vec4f(place, 1.0); if (c.w < 0.5) { return; } let near = c.z / c.w; if (near <= 0.0 || near >= 1.0) { return; }
  ${way === 'sun' ? 'if (((v.y >> 12u) & 15u) > 7u && look.how.x < 1.0) { let root = look.clip * vec4f(t.root, 1.0); if (gapNoise((c.xy - root.xy) * look.size.xy * (0.375 / look.eye.w) + vec2f(61.0, 37.0) * f32(t.tone >> 24u) / 255.0) > look.how.x) { return; } }' : ''}
  var h = (v.x ^ (v.x >> 15u)) * 2654435769u; h = (h ^ (h >> 13u)) * 3266489917u; h ^= h >> 16u;
  let wide = length(t.x); let tall = length(t.y); var share = 1.0;
  if (!sun) { share = voxelShare(k, levelOf(t), voxelWants(k, look.size, look.eye, max(distance(look.eye.xyz, place), 1.0), 0.5 * (wide + tall), f32(t.tone >> 24u) / 255.0), f32((h >> 8u) & 65535u) / 65535.0); if (share <= 0.0) { return; } }
  let face = unpack2x16float(t.face); let half = sqrt(share * dot(face * face, vec2f(f32(v.y & 63u), f32((v.y >> 6u) & 63u)))) / c.w; let across = i32(look.size.x);
  // What a voxel is not full of lies about its leaves anyhow, not evenly round them: with every one in the
  // middle of its own, a crown that stands square to the eye had the gaps of all its rows in line, as bars.
  let cell = (*k).box.w * f32(1u << levelOf(t)) * look.eye.w / c.w * vec2f(wide * voxelSpread(t, own.y / (*k).origin.w), tall);
  let loose = (vec2f(f32(h & 65535u), f32(h >> 16u)) / 65535.0 - 0.5) * max(cell - 2.0 * half, 0.7 * cell);
  let at = (c.xy / c.w * vec2f(0.5, -0.5) + 0.5) * look.size.xy + loose;
  let name = (n << 6u) | i; let key = bitcast<u32>(select(near, 1.0 - near, sun));
  for (var s = 0; s < SAMPLES; s++) {
    let from_ = at - SPOTS[s] - 0.5; let lo = max(vec2i(ceil(from_ - half)), vec2i(0)); let hi = min(vec2i(ceil(from_ + half)), vec2i(look.size.xy));
    for (var y = lo.y; y < hi.y; y++) { for (var x = lo.x; x < hi.x; x++) {
      let p = (y * across + x) * SAMPLES + s;
      ${{ wide: 'atomicStoreMax(&cells[p], vec2u(name, key));', name: 'if (atomicLoad(&cells[p]) == key) { atomicStore(&names[p], name); }' }[way] || 'atomicMax(&cells[p], key);'}
    } }
  }
}
`;

/**
 * Seen from low down most of a wood stands behind its first trees. Those are drawn first; then of every square of eight
 * pixels the depth that nothing in it is farther than, the ground's included, and of the batches that wait only those
 * that reach before that go on into the list.
 */
export const tilesWGSL = (wide = true, samples = 1) => /* wgsl */`
${plain(STRUCTS)}
@group(0) @binding(0) var<uniform> look: Look;
@group(0) @binding(1) var<storage, read> cells: array<${wide ? 'vec2u' : 'u32'}>;
@group(0) @binding(2) var<storage, read_write> tiles: array<f32>;
@group(0) @binding(3) var ground: texture_depth_2d;
@compute @workgroup_size(8, 8) fn tile(@builtin(global_invocation_id) g: vec3u) {
  let size = vec2u(look.size.xy); let count = (size + 7u) / 8u; if (any(g.xy >= count)) { return; } var far = 1.0;
  for (var y = g.y * 8u; y < min(g.y * 8u + 8u, size.y) && far > 0.0; y++) { for (var x = g.x * 8u; x < min(g.x * 8u + 8u, size.x); x++) {
    let floor_ = textureLoad(ground, vec2u(x, y), 0); for (var s = 0u; s < ${samples}u; s++) { far = min(far, max(floor_, bitcast<f32>(cells[(y * size.x + x) * ${samples}u + s]${wide ? '.y' : ''}))); }
  } }
  tiles[g.y * count.x + g.x] = far;
}
`;
export const siftWGSL = /* wgsl */`
${STRUCTS}${PLACE}${NAMED}
@group(0) @binding(0) var<uniform> look: Look;
@group(0) @binding(1) var<storage, read> packs: array<Pack>;
@group(0) @binding(2) var<storage, read_write> args: Args;
@group(0) @binding(3) var<storage, read> trees: array<Tree>;
@group(0) @binding(4) var<storage, read_write> batches: array<u32>;
@group(0) @binding(5) var<storage, read> tiles: array<f32>;
@group(0) @binding(6) var<storage, read> bounds: array<u32>;     // of every batch the middle in its plant's box and how far it reaches from there, over half the box's longest way through
fn hidden(entry: u32) -> bool {
  let t = trees[plantOf(entry)]; let k = &packs[packOf(t)]; let ball = unpack4x8unorm(bounds[batchOf(k, t, entry)]); let own = (*k).origin.xyz + (*k).box.xyz * ball.xyz;
  let place = voxelPlace(t, own, own.y / (*k).origin.w); let reach = 0.2 + ball.w * 0.5 * length((*k).box.xyz) * max(length(t.x) * voxelSpread(t, 1.0), length(t.y));
  let way = look.eye.xyz - place; let away = length(way); let c = look.clip * vec4f(place, 1.0); if (c.w < 2.0 * reach) { return false; }
  let count = (vec2i(look.size.xy) + 7) / 8; let at = (c.xy / c.w * vec2f(0.5, -0.5) + 0.5) * look.size.xy; let half = 1.0 + 1.1 * reach * look.eye.w / c.w;
  let lo = max(vec2i(floor((at - half) / 8.0)), vec2i(0)); let hi = min(vec2i(floor((at + half) / 8.0)), count - 1); if (any(hi < lo)) { return true; } if (any(hi - lo > vec2i(4))) { return false; }
  var far = 1.0; for (var y = lo.y; y <= hi.y; y++) { for (var x = lo.x; x <= hi.x; x++) { far = min(far, tiles[y * count.x + x]); } }
  let front = look.clip * vec4f(place + way * (1.1 * reach / away), 1.0); return front.z / front.w < far;
}
@compute @workgroup_size(64) fn sift(@builtin(global_invocation_id) g: vec3u) {
  let q = g.y * ${ACROSS * 64}u + g.x; if (q >= min(atomicLoad(&args.later), look.room.y)) { return; }
  let entry = batches[look.room.y - 1u - q]; if (hidden(entry)) { return; }
  let to = atomicAdd(&args.batches, 1u); if (to < look.room.y) { batches[to] = entry; }
}
`;

/**
 * What a material reads its pixel with, in a pass over the whole screen:
 *   voxelIn(pixel, sample)   number and depth of the voxel there; a depth of 0 bits is nothing
 *   voxelNamed(number)       the voxel
 *   voxelLift(voxel, texel)  how many metres nearer to the sun to look it up in a shadow map of `texel` metres
 *   voxelShade(voxel, sun, toEye, map, texel, away)   how much of the sun it has, where the map says `map`
 * @param at    the group and the first binding of the buffers, in the order of `readBuffers`
 * @param wide  whether depth and number were written together
 */
export const voxelReadWGSL = ({ group, binding = 0 }, wide = true, samples = 1) => /* wgsl */`
${plain(STRUCTS)}${PLACE}${NAMED}
const VOXEL_SAMPLES = ${samples}u;
@group(${group}) @binding(${binding}) var<storage, read> voxelLook: Look;
@group(${group}) @binding(${binding + 1}) var<storage, read> voxelPacks: array<Pack>;
@group(${group}) @binding(${binding + 2}) var<storage, read> voxelRecords: array<vec2u>;
@group(${group}) @binding(${binding + 3}) var<storage, read> voxelTrees: array<Tree>;
@group(${group}) @binding(${binding + 4}) var<storage, read> voxelBatches: array<u32>;
@group(${group}) @binding(${binding + 5}) var<storage, read> voxelCells: array<${wide ? 'vec2u' : 'u32'}>;
${wide ? '' : `@group(${group}) @binding(${binding + 6}) var<storage, read> voxelNames: array<u32>;`}
struct Voxel {
  place: vec3f, size: f32,      // where, and metres to a side
  normal: vec3f, high: f32,     // as long as its leaves agree on it; the height as a share of the plant's
  color: vec3f, leaf: f32,      // as grown; how much of it is leaf
  tone: vec3f, rand: f32,       // of its plant's leaves
  root: vec3f, above: f32,      // metres over its foot
  roof: f32, cover: f32, pack: u32, sides: u32,
  axes: mat3x3f,
}
fn voxelIn(pixel: vec2u, sample_: u32) -> vec2u { let p = (pixel.y * u32(voxelLook.size.x) + pixel.x) * VOXEL_SAMPLES + sample_; ${wide ? 'return voxelCells[p];' : 'return vec2u(voxelNames[p], voxelCells[p]);'} }
fn voxelNamed(name: u32) -> Voxel {
  let entry = voxelBatches[name >> 6u]; let t = voxelTrees[plantOf(entry)]; let k = &voxelPacks[packOf(t)]; let at = recordsOf(k, t, entry) + (name & 63u); let v = vec4u(voxelRecords[at], voxelRecords[at + ${BATCH}u]); let own = voxelOwn(k, v.x); let high = own.y / (*k).origin.w;
  let e = vec2f(f32(v.z & 255u), f32((v.z >> 8u) & 255u)) / 127.5 - 1.0; let z = 1.0 - abs(e.x) - abs(e.y); let o = max(-z, 0.0); let grown = normalize(vec3f(e.x + select(o, -o, e.x >= 0.0), e.y + select(o, -o, e.y >= 0.0), z));
  let wide = length(t.x); let tall = length(t.y); let axes = mat3x3f(t.x / wide, t.y / tall, t.z / wide); let normal = normalize(axes * (grown / vec3f(wide, tall, wide)));
  let root = vec3f(f32((v.z >> 16u) & 31u) / 31.0, f32((v.z >> 21u) & 63u) / 63.0, f32(v.z >> 27u) / 31.0); let tone = unpack4x8unorm(t.tone);
  return Voxel(voxelPlace(t, own, high), (*k).box.w * f32(1u << levelOf(t)) * wide, normal * (f32(v.w & 31u) / 31.0), saturate(high), root * root * (0.6 * exp2(f32(v.w >> 29u) - 6.0)), f32((v.y >> 12u) & 15u) / 15.0,
    4.0 * tone.rgb * tone.rgb, tone.a, t.root, own.y * tall, f32((t.what >> 16u) & 255u) / 255.0, f32(t.what >> 24u) / 255.0, packOf(t), v.w, axes);
}
// what comes to it through the rest of its own plant
fn voxelOpen(v: Voxel, sun: vec3f) -> f32 {
  let d = sun * v.axes; let through = vec3f((vec3u(v.sides) >> select(vec3u(9u, 17u, 25u), vec3u(5u, 13u, 21u), d > vec3f(0.0))) & vec3u(15u)) / 15.0;
  return min(1.0, 2.0 * dot(through * through, d * d));
}
fn voxelLift(v: Voxel, texel: f32) -> f32 { return max(max(0.3, 0.35 * v.size), 1.25 * texel); }
// A map of coarse texels cannot tell one side of a crown from the other, and none can tell what is shaded inside a wide voxel. The meshes go
// by the map alone, whatever its texels: so do voxels where they take over from them, and have their own crown's shade from there on out.
// Whoever looks along the light sees the leaves that have it, and of those in the shade nothing.
const HOT_SPOT = 5.0;
fn voxelShade(v: Voxel, sun: vec3f, toEye: vec3f, map: f32, texel: f32, away: f32) -> f32 {
  let shade = mix(map, min(map, voxelOpen(v, sun)), max(smoothstep(0.8, 2.4, texel) * smoothstep(200.0, 700.0, away), smoothstep(0.4, 1.6, v.size))); let along = dot(sun, toEye);
  return pow(shade, 1.0 - exp(-HOT_SPOT * sqrt(max(0.0, 1.0 - along) / max(1e-3, 1.0 + along))));
}
`;

// The sun's depths into a shadow map
export const castWGSL = /* wgsl */`
${plain(STRUCTS)}
@group(0) @binding(0) var<uniform> look: Look;
@group(0) @binding(1) var<storage, read> cells: array<u32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.5, 1.0); }
@fragment fn fs(@builtin(position) at: vec4f) -> @builtin(frag_depth) f32 { let key = cells[u32(at.y) * u32(look.size.x) + u32(at.x)]; if (key == 0u) { discard; } return 1.0 - bitcast<f32>(key); }
`;
