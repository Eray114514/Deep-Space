// The trees beyond those the CPU plants (distant-trees.js): sown on the GPU, a
// page of ground at a time, by the rule of describe() in cell-sampling.js.
//
// They are not other trees like them. A tree has its cell, its place in it and
// its own number from the same lattice and the same mixer; how thickly a place
// is wooded comes from the landform both are evaluated from. So the one the CPU
// plants near the eye and the one sown here are the same tree in the same
// place, and handing it over from the one to the other shows nothing.
import { GROUND_PASSES, FIELD, RIM } from './ground-pages-wgsl.js';
import { behindDepthWGSL } from './occlusion-depth.js';
import { WOOD_LIGHT_WGSL } from '../../vegetation/understorey-light.js';
import { GROVE_COVER, GROVE_EDGE, OPEN_LEAST, OUTLOOK, RAIN_STAND_M, RAIN_STEPS, STAND_GAIN, STAND_M, TREE_LANES, UPLAND, WOOD } from '../../vegetation/cell-sampling.js';
import { GROVE_GROWTH, GROVE_SPREAD, RAIN_KIND, RAIN_TREES, STAGE_SHARE } from '../../vegetation/tree-lanes.js';
import { STRIKE_PROBES, STRIKE_SLOTS } from '../../vegetation/tree-strikes.js';

// Cells of the trees' lattice to a side of a page, kinds of tree, the parts of a
// kind that are sorted by how early in thinning out they go, and the words that a
// tree takes, and what is told of a page
export const TILE = 10, KINDS = RAIN_KIND + RAIN_TREES.names.length, PARTS = 4, WORDS = 5, ROW = 32;
export const HOLD = Math.ceil((TILE * TREE_LANES) ** 2 / 64) * 64;   // no page has more places than this
// Every tree stands out to `full` metres. Past it fewer and fewer do, each grown
// wider for those that went, and at `end` the last is less than two pixels tall.
export const DISTANT = { full: 4000, end: 17000, power: 2.6, fade: 0.72, widest: 2.3, tall: 1.12, band: 0.16 };
// Words of the ground's field to a texel
const LANE = GROUND_PASSES.includes('field[o + 2u]') ? 3 : 2;
const f = (x) => { const s = String(+x); return /[.e]/.test(s) ? s : s + '.0'; };

const LOTS = /* wgsl */`
fn mixBits(input: u32) -> u32 { var x = (input ^ (input >> 16u)) * 0x7feb352du; x = (x ^ (x >> 15u)) * 0x846ca68bu; return x ^ (x >> 16u); }
fn randomLane(seed: u32, lane: u32) -> f32 { return f32(mixBits(seed + lane * 0x9e3779b9u) >> 8u) / 16777216.0; }
`;

// What a page has to know beyond its ground: where the cells of the lattice lie
// on it, and the species and the climate their trees go by.
export const SOW_STRUCT = /* wgsl */`
struct Sow {
  base: vec2f, alongX: vec2f, alongY: vec2f, most: f32, density: f32,   // texel of the first cell's corner, texels to a cell; the share of all trees it holds
  first: vec2i, cells: vec2i, face: i32, seed: u32, start: u32, slot: u32,
  land: vec4f,                    // the datum, the span and the bend of the height that species go by; the sea
  slope: vec4f,                   // where steep ground lets go of its trees; whether rainforest grows here; metres to a cell
  waves: array<vec4f, 5>,         // of bays and of old windthrow, by the metre from the page's middle; w the phase there
  kinds: array<vec4f, ${RAIN_KIND}>,           // the share of each species inside a wood, at its edge and on high ground; whether there is one
  hold: vec4u,                    // the most trees it may keep
}`;
export const SOW_BYTES = 64 + 32 + 80 + 16 * RAIN_KIND + 16;

export const SOW_PASSES = /* wgsl */`
${GROUND_PASSES}
${LOTS}
${SOW_STRUCT}
@group(1) @binding(0) var<uniform> sow: Sow;
@group(1) @binding(1) var<storage, read_write> found: array<u32>;             // the trees of this page as they turn up
@group(1) @binding(2) var<storage, read_write> tally: array<atomic<u32>>;    // how many; then by kind and part; then where the next of each goes
@group(1) @binding(3) var<storage, read_write> pool: array<u32>;
@group(1) @binding(4) var<storage, read_write> rows: array<u32>;            // what the processor asks of each page: how many of each kind and part, the lowest root and the highest
const GROUPS: u32 = ${KINDS * PARTS}u;
const LANES: i32 = ${TREE_LANES};
const PLACES: i32 = ${TREE_LANES ** 2};

struct Soil { h: f32, river: f32, moist: f32, cover: f32 }
fn soilAt(texel: vec2f) -> Soil {
  let q = clamp(texel + ${RIM + 1}.0, vec2f(0.0), vec2f(${FIELD - 1}.0 - 0.001)); let i = vec2u(q); let k = fract(q); let o = (i.y * ${FIELD}u + i.x) * ${LANE}u; let r = ${FIELD * LANE}u;
  let a = mix(mix(field[o], field[o + ${LANE}u], k.x), mix(field[o + r], field[o + r + ${LANE}u], k.x), k.y);
  let b = mix(mix(field[o + 1u], field[o + ${LANE + 1}u], k.x), mix(field[o + r + 1u], field[o + r + ${LANE + 1}u], k.x), k.y);
  return Soil(a.x, a.w, b.x, b.y);
}
fn ramp(a: f32, b: f32, x: f32) -> f32 { let t = saturate((x - a) / (b - a)); return t * t * (3.0 - 2.0 * t); }
fn landOf(h: f32) -> f32 { return pow(saturate((h - sow.land.x) / sow.land.y), sow.land.z); }
fn swell(i: u32, p: vec3f) -> f32 { let turns = (dot(sow.waves[i].xyz, p) + sow.waves[i].w) / TAU; return sin(TAU * fract(turns)); }
fn texelOf(cell: vec2f) -> vec2f { return sow.base + cell.x * sow.alongX + cell.y * sow.alongY; }

// how much of a cell's wood is rainforest (rainShare in cell-sampling.js, rainforestAt in terrain-height-field.js)
fn rainShare(d: vec3f, h: f32, moist: f32) -> f32 {
  if (sow.slope.z < 0.5 || abs(d.y) > 0.38) { return 0.0; }
  let land = landOf(h); if (land >= 0.34) { return 0.0; }
  let lat = abs(d.y) + noise(2u, d * 3.1 + vec3f(40.0, -8.0, 17.0)) * 0.07;
  let rain = (1.0 - smoothstep(0.2, 0.3, lat)) * smoothstep(0.2, 0.3, moist) * (1.0 - smoothstep(0.24, 0.34, land));
  if (rain <= 0.0 || rain >= 1.0) { return saturate(rain); }
  let a = world.R / ${f(RAIN_STAND_M[0])}; let b = world.R / ${f(RAIN_STAND_M[1])};
  let stand = 0.6 * noise(1u, d * a + vec3f(-31.7, 12.9, 58.1)) + 0.4 * noise(1u, d * b + vec3f(7.3, -44.1, -19.6));
  return ramp(0.3, 0.7, rain + 2.4 * stand * rain * (1.0 - rain));
}

@compute @workgroup_size(64) fn fresh(@builtin(local_invocation_index) i: u32) { atomicStore(&tally[i], select(0u, 0xffffffffu, i == 2u * GROUPS + 1u)); }

@compute @workgroup_size(16) fn plant(@builtin(global_invocation_id) id: vec3u) {
  let k = i32(id.x); if (k >= sow.cells.x * sow.cells.y) { return; }
  let ij = vec2i(k % sow.cells.x, k / sow.cells.x); let at = sow.first + ij; let corner = vec2f(ij);
  let own = mixBits(sow.seed ^ (u32(sow.face + 1) * 0x4ded731u) ^ (u32(at.x) * 0x13c6ef37u) ^ (u32(at.y) * 0x7c15d93bu));
  let middle = texelOf(corner + 0.5); let centre = normalize(page.centre.xyz + placeOf(middle)); let here = soilAt(middle); let land = landOf(here.h);
  let jungle = rainShare(centre, here.h, here.moist); let steps = round(${f(RAIN_STEPS)} * jungle);
  // the lie of the cell, by its corners
  var corners: array<vec3f, 4>;
  for (var j = 0; j < 4; j++) { let t = texelOf(corner + vec2f(f32(j & 1), f32(j >> 1))); let p = placeOf(t); corners[j] = p * world.R + (page.centre.xyz + p) * soilAt(t).h; }
  let dx = corners[1] - corners[0]; let dy = corners[2] - corners[0]; let across_ = cross(dx, dy); let area = length(across_) / (sow.slope.w * sow.slope.w);
  let rooted = 1.0 - ramp(sow.slope.x, sow.slope.y, 1.0 - abs(dot(normalize(across_), centre))); if (rooted < 0.02) { return; }
  // ground that falls away before one opens a view here and there (outlook in cell-sampling.js)
  var view = vec3f(0.0); var aside = vec3f(0.0); var opens = false;
  if ((own & 7u) == 1u && jungle < 0.55 && max(1.0 - ramp(14.0, 86.0, here.h - sow.land.w), ramp(0.28, 0.42, land)) > 0.06) {
    let east = normalize(vec3f(-centre.z, 0.0, centre.x)); let north = cross(centre, east);
    let ds = (placeOf(middle + vec2f(1.0, 0.0)) - placeOf(middle - vec2f(1.0, 0.0))) * (0.5 * world.R); let dt = (placeOf(middle + vec2f(0.0, 1.0)) - placeOf(middle - vec2f(0.0, 1.0))) * (0.5 * world.R);
    let ss = dot(ds, ds); let tt = dot(dt, dt); let st = dot(ds, dt); let per = ${f(OUTLOOK.reach)} / (ss * tt - st * st);
    let e = vec2f(dot(east, ds) * tt - dot(east, dt) * st, dot(east, dt) * ss - dot(east, ds) * st) * per; let n = vec2f(dot(north, ds) * tt - dot(north, dt) * st, dot(north, dt) * ss - dot(north, ds) * st) * per;
    let fall = vec2f(soilAt(middle - e).h - soilAt(middle + e).h, soilAt(middle - n).h - soilAt(middle + n).h);
    if (dot(fall, fall) >= ${f(OUTLOOK.least)}) { let w = normalize(fall); view = east * w.x + north * w.y; aside = cross(centre, view); opens = soilAt(middle + (e * w.x + n * w.y) * ${f(OUTLOOK.fore / OUTLOOK.reach)}).h < here.h - ${f(OUTLOOK.fall)}; }
  }
  // which of its places lie in a grove, and how thickly both sides are stocked
  var inside = 0; var groveCover = 0.0; var openCover = 0.0; var groves = vec2u(0u); var roots: array<vec2f, ${TREE_LANES ** 2}>;
  let middle_ = placeOf(middle) * world.R;
  for (var lane = 0; lane < PLACES; lane++) {
    let seed = mixBits(own ^ (u32(lane + 1) * 0x85ebca6bu) ^ 0xc2b2ae35u);
    let t = texelOf(corner + vec2f(f32(lane % LANES) + randomLane(seed, 1u), f32(lane / LANES) + randomLane(seed, 2u)) / f32(LANES)); roots[lane] = t;
    var c = soilAt(t).cover;
    if (c > 0.1) {
      let p = placeOf(t) * world.R; let bay = swell(0u, p) * swell(1u, p); let hem = ramp(0.06, 0.32, c) * (1.0 - ramp(0.46, 0.79, c));
      let gale = ramp(1.46, 1.94, swell(2u, p) + swell(3u, p) + 0.14 * swell(4u, p));
      c = max(0.0, c + hem * bay * 0.23 - 0.91 * gale * (1.0 - jungle));
      if (opens) {
        let q = p - middle_; let along = dot(q, view); let fan = ramp(-21.0, -6.0, along) * (1.0 - ramp(24.0, 43.0, along));
        c *= 1.0 - fan * (1.0 - ramp(5.0, 14.0, abs(dot(q, aside) + 4.0 * bay) - max(0.0, along) * 0.19));
      }
    }
    if (c <= ${f(GROVE_COVER)} + ${f(GROVE_EDGE)} * randomLane(seed, 9u)) { openCover += c; continue; }
    inside++; groveCover += c; if (lane < 32) { groves.x |= 1u << u32(lane); } else { groves.y |= 1u << u32(lane - 32); }
  }
  let cover = select(0.0, groveCover / f32(max(inside, 1)), inside > 0); let closed = ${f(WOOD)} * min(1.0, 0.45 + cover);
  var open = select(0.0, 0.35 * openCover / f32(max(PLACES - inside, 1)), inside < PLACES);
  if (open < ${f(OPEN_LEAST)}) { open = select(0.0, ${f(OPEN_LEAST)}, f32(mixBits(own ^ 0x9a42d4c3u)) / 4294967296.0 < open / ${f(OPEN_LEAST)}); }
  if (inside == 0 && open == 0.0) { return; }
  // whose country it is (speciesThresholds)
  let within = ramp(0.3, 0.75, cover); let high = ramp(${f(UPLAND[0])}, ${f(UPLAND[1])}, land); let often = world.R / ${f(STAND_M)}; var share: array<f32, ${RAIN_KIND}>; var all = 0.0;
  for (var s = 0u; s < ${RAIN_KIND}u; s++) {
    let kind = sow.kinds[s]; share[s] = 0.0; if (kind.w < 0.5) { continue; }
    let stand = noise(1u, centre * often + vec3f(17.3 * f32(s) + 5.0, -9.1 * f32(s), 3.7 * f32(s)));
    share[s] = ((kind.y + (kind.x - kind.y) * within) * (1.0 - high) + kind.z * high) * exp(${f(STAND_GAIN)} * stand); all += share[s];
  }
  var bounds: array<f32, 3>; var run = 0.0; for (var s = 0u; s < 3u; s++) { run += share[s] / max(all, 1e-9); bounds[s] = select(1.0, run, sow.kinds[s + 1u].w > 0.5); }
  for (var lane = 0; lane < PLACES; lane++) {
    let seed = mixBits(own ^ (u32(lane + 1) * 0x85ebca6bu) ^ 0xc2b2ae35u); let rank = randomLane(seed, 9u); if (rank >= sow.most) { continue; }
    let grove = ((select(groves.x >> u32(lane & 31), groves.y >> u32(lane & 31), lane >= 32)) & 1u) == 1u; let crowd = select(0.0, cover, grove);
    if (randomLane(seed, 0u) >= select(open, closed, grove) * rooted * area * sow.density) { continue; }
    let t = roots[lane]; let soil = soilAt(t); if (soil.river < 1.4 || soil.h - sow.land.w < 0.9) { continue; }
    // from here on as in vegetation-placement-wgsl.js
    let family = u32(((lane % LANES) >> 1u) + ((lane / LANES) >> 1u) * 4); let kin = mixBits(own ^ ((family + 1u) * 0x7f4a7c15u)); let related = (kin & 7u) <= 2u;
    let lot = randomLane(seed, 4u); let sort = select(lot, f32(kin >> 8u) / 16777216.0, related); var kind = u32(sort >= bounds[0]) + u32(sort >= bounds[1]) + u32(sort >= bounds[2]); var rain = false;
    if (steps > 0.0 && f32(mixBits(own ^ ((family + 1u) * 0x27d4eb2fu) ^ 0x51ed270bu) >> 8u) / 16777216.0 * ${f(RAIN_STEPS)} < steps) {
      rain = true; let shares = select(vec2f(${RAIN_TREES.sort[1].map(f).join(',')}), vec2f(${RAIN_TREES.sort[0].map(f).join(',')}), grove); kind = ${RAIN_KIND}u + u32(lot >= shares.x) + u32(lot >= shares.y);
    }
    var age = randomLane(seed, 8u); if (!rain && related && (((lane % LANES) | (lane / LANES)) & 1) != 0) { age = select(0.62 * age, 0.65 + 0.35 * age, (kin & 8u) != 0u); }
    let grown = mix(${f(STAGE_SHARE.open[0])}, ${f(STAGE_SHARE.wood[0])}, crowd); let half_ = grown + mix(${f(STAGE_SHARE.open[1])}, ${f(STAGE_SHARE.wood[1])}, crowd); let stage = u32(age >= grown) + u32(age >= half_);
    let part = min(u32(rank / sow.most * ${f(PARTS)}), ${PARTS - 1}u); let n = atomicAdd(&tally[0], 1u); if (n >= sow.hold.x) { return; }
    let group = kind * ${PARTS}u + part; atomicAdd(&tally[1u + group], 1u); let high_ = u32(clamp(soil.h + 20000.0, 0.0, 1e5) * 4.0); atomicMin(&tally[2u * GROUPS + 1u], high_); atomicMax(&tally[2u * GROUPS + 2u], high_);
    let p = placeOf(t); let root = p * world.R + (page.centre.xyz + p) * (soil.h - 0.25); let o = n * ${WORDS}u;
    found[o] = bitcast<u32>(root.x); found[o + 1u] = bitcast<u32>(root.y); found[o + 2u] = bitcast<u32>(root.z); found[o + 3u] = seed;
    found[o + 4u] = group | (stage << 6u) | (u32(rain) << 8u) | (u32(round(crowd * 255.0)) << 16u);
  }
}

// where each kind and part begins
@compute @workgroup_size(1) fn order() {
  var sum = 0u; let o = sow.slot * ${ROW}u;
  for (var g = 0u; g < GROUPS; g++) { let n = atomicLoad(&tally[1u + g]); atomicStore(&tally[1u + GROUPS + g], sum); rows[o + g] = n; sum += n; }
  rows[o + GROUPS] = atomicLoad(&tally[2u * GROUPS + 1u]); rows[o + GROUPS + 1u] = atomicLoad(&tally[2u * GROUPS + 2u]); rows[o + GROUPS + 2u] = atomicLoad(&tally[0]);
}
@compute @workgroup_size(64) fn sort(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x; if (i >= min(atomicLoad(&tally[0]), sow.hold.x)) { return; }
  let o = i * ${WORDS}u; let to = (sow.start + atomicAdd(&tally[1u + GROUPS + (found[o + 4u] & 63u)], 1u)) * ${WORDS}u;
  for (var w = 0u; w < ${WORDS}u; w++) { pool[to + w] = found[o + w]; }
}
`;
export const SOW_STEPS = ['fresh', 'plant', 'order', 'sort'];

// Trees shown to one camera, a kind at a time. A run is a stretch of the pool
// that belongs to one page; a group of 64 takes a quarter of one.
export const RUN = 256, SHOW_BYTES = 192;
export const SHOW_PASS = /* wgsl */`
struct Show {
  clip: mat4x4f, rowLengths: vec4f,
  eye: vec4f,                     // w: how far past its foot the tallest tree reaches, over its size
  origin: vec4f,                  // of the mesh, from the middle of the world; w: where the trees the CPU plants end
  moved: vec4f,                   // of that since the last picture; w: the instances there is room for
  stage: vec4f, viewport: vec4f,  // z: whether there is a depth pyramid, w: whether any tree was struck
  runs: vec4u,                    // the first run, how many; the places that are kept clear
  thin: vec4f,                    // from where the trees thin out and how fast; from where the last of them go, and where none is left
}
struct Box { centre: vec4f, x: vec4f, z: vec4f }
@group(0) @binding(0) var<uniform> u: Show;
@group(0) @binding(1) var<storage, read> pool: array<u32>;
@group(0) @binding(2) var<storage, read> runs: array<vec4u>;      // first tree, how many, whose page
@group(0) @binding(3) var<storage, read> places: array<vec4f>;    // of the pages, from the mesh's origin; w: the share of all trees a page has, and in 64ths above two how far it has come in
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
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) k: u32) {
  if ((group.x >> 2u) >= u.runs.y) { return; }
  let run = runs[u.runs.x + (group.x >> 2u)]; let i = (group.x & 3u) * 64u + k; if (i >= run.y) { return; }
  let o = (run.x + i) * ${WORDS}u; let place = places[run.z]; let root = place.xyz + vec3f(bitcast<f32>(pool[o]), bitcast<f32>(pool[o + 1u]), bitcast<f32>(pool[o + 2u]));
  let seed = pool[o + 3u]; let rank = randomLane(seed, 9u); let far = distance(root, u.eye.xyz);
  if (far < u.origin.w * (0.94 + 0.12 * rank)) { return; }
  // those that are left stand for those that went
  let come = floor(place.w * 0.5); let gone = 1.0 - smoothstep(u.thin.z, u.thin.w, far); let share = min(pow(u.thin.x / max(far, u.thin.x), u.thin.y), place.w - 2.0 * come); let keep = share * gone * come / 64.0;
  let presence = saturate((keep * ${f(1 + DISTANT.band)} - rank) / (keep * ${f(DISTANT.band)} + 1e-6)); if (presence <= 0.0) { return; }
  let wider = clamp(pow(share, -0.4), 1.0, ${f(DISTANT.widest)});
  let what = pool[o + 4u]; let stage = (what >> 6u) & 3u; let rain = ((what >> 8u) & 1u) == 1u; let crowd = f32(what >> 16u) / 255.0; let variation = randomLane(seed, 3u);
  let scale = mix(select(0.74, ${f(RAIN_TREES.scale[0])}, rain), select(1.2, ${f(RAIN_TREES.scale[1])}, rain), variation) * (1.0 + ${f(GROVE_GROWTH)} * crowd);
  let width = scale * select(1.0, select(u.stage.x, u.stage.y, stage == 2u), stage > 0u) * wider;
  let height = scale * (0.92 + 0.2 * randomLane(seed, 5u)) * select(1.0, select(u.stage.z, u.stage.w, stage == 2u), stage > 0u) * mix(1.0, ${f(DISTANT.tall)}, saturate(wider - 1.0));
  let c = u.clip * vec4f(root, 1.0); let e = u.rowLengths * (u.eye.w * max(width * ${f(1 + GROVE_SPREAD)}, height) + 0.2);
  if (any(abs(c.xy) > vec2f(c.w + e.w) + e.xy) || c.z < -e.z || c.z - e.z > c.w + e.w || behind(c, e)) { return; }
  if (cleared(root, scale)) { return; }
  let slot = atomicAdd(&args[1], 1u); let room = u32(u.moved.w); if (slot >= room) { atomicMin(&args[1], room); return; }
  // from here on as plantTransform in vegetation-placement-wgsl.js
  let up = normalize(u.origin.xyz + root); let pole = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(up.y) > 0.93); let tangent = normalize(cross(pole, up)); let bitangent = cross(tangent, up);
  let angle = randomLane(seed, 6u) * 6.28318530718; let axis = tangent * cos(angle) + bitangent * sin(angle); let side = cross(axis, up);
  let struck = select(0u, struckBy(seed), u.viewport.w > 0.5); let kin = f32(stage) + min(randomLane(seed, 11u), 0.99999); let row = 2.0 * f32(struck & 2047u) - 1.0;
  let m = mat4x4f(vec4f(axis * width, variation), vec4f(up * height, -100.0 - (crowd + 2.0 * round((1.0 - presence) * 31.0))), vec4f(side * width, woodRoof(crowd, 1.0, 1.0)),
    vec4f(root, select(kin, -4.0 * (row + select(0.0, 1.0, (struck & 2048u) != 0u)) - kin, struck != 0u)));
  visible[slot] = m; var old = m; old[3] = vec4f(root + u.moved.xyz, m[3].w); prior[slot] = old;
}
`;
