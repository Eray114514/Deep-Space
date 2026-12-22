// The trees beyond those the CPU plants (distant-trees.js): sown on the GPU, a
// page of ground at a time, by the rule of describe() in cell-sampling.js.
//
// They are not other trees like them. A tree has its cell, its place in it and
// its own number from the same lattice and the same mixer; how thickly a place
// is wooded comes from the landform both are evaluated from. So the one the CPU
// plants near the eye and the one sown here are the same tree in the same
// place, and handing it over from the one to the other shows nothing.
import { LANE, SOW_HEAD, f, showPass, sowPasses } from './distant-plants-wgsl.js';
import { GROVE_COVER, GROVE_EDGE, OPEN_LEAST, OUTLOOK, RAIN_STAND_M, RAIN_STEPS, STAND_GAIN, STAND_M, TREE_LANES, UPLAND, WOOD } from '../../vegetation/cell-sampling.js';
import { GROVE_SPREAD, RAIN_KIND, RAIN_TREES, STAGE_SHARE } from '../../vegetation/tree-lanes.js';
import { TREE_FORM_WGSL } from '../../vegetation/tree-form.js';

// Cells of the trees' lattice to a side of a page, kinds of tree, and the parts of
// a kind that are sorted by how early in thinning out they go
export const TILE = 10, KINDS = RAIN_KIND + RAIN_TREES.names.length, PARTS = 4;
export const HOLD = Math.ceil((TILE * TREE_LANES) ** 2 / 64) * 64;   // no page has more places than this
// Every tree stands out to `full` metres. Past it fewer and fewer do, each grown
// wider for those that went, and at `end` the last is less than two pixels tall.
export const DISTANT = { full: 4000, end: 17000, power: 2.6, fade: 0.72, widest: 2.3, tall: 1.12, band: 0.16 };

export const SOW_PASSES = sowPasses(KINDS * PARTS, /* wgsl */`
struct Sow {${SOW_HEAD}
  land: vec4f,                    // the datum, the span and the bend of the height that species go by; the sea
  slope: vec4f,                   // where steep ground lets go of its trees; whether rainforest grows here; metres to a cell
  waves: array<vec4f, 5>,         // of bays and of old windthrow, by the metre from the page's middle; w the phase there
  kinds: array<vec4f, ${RAIN_KIND}>,           // the share of each species inside a wood, at its edge and on high ground; whether there is one
}
const LANES: i32 = ${TREE_LANES};
const PLACES: i32 = ${TREE_LANES ** 2};

fn landOf(h: f32) -> f32 { return pow(saturate((h - sow.land.x) / sow.land.y), sow.land.z); }
fn swell(i: u32, p: vec3f) -> f32 { let turns = (dot(sow.waves[i].xyz, p) + sow.waves[i].w) / TAU; return sin(TAU * fract(turns)); }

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

@compute @workgroup_size(16) fn plant(@builtin(global_invocation_id) id: vec3u) {
  let k = i32(id.x); if (k >= sow.cells.x * sow.cells.y) { return; }
  let ij = vec2i(k % sow.cells.x, k / sow.cells.x); let at = sow.first + ij; let corner = vec2f(ij);
  let own = cellSeed(at);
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
    let t = roots[lane]; let soil = soilAt(t); if (${LANE > 2 ? 'soil.river < 0.5 || soil.rel < 0.8' : 'soil.river < 1.4'} || soil.h - sow.land.w < 0.9) { continue; }
    // from here on as in vegetation-placement-wgsl.js
    let family = u32(((lane % LANES) >> 1u) + ((lane / LANES) >> 1u) * 4); let kin = mixBits(own ^ ((family + 1u) * 0x7f4a7c15u)); let related = (kin & 7u) <= 2u;
    let lot = randomLane(seed, 4u); let sort = select(lot, f32(kin >> 8u) / 16777216.0, related); var kind = u32(sort >= bounds[0]) + u32(sort >= bounds[1]) + u32(sort >= bounds[2]); var rain = false;
    if (steps > 0.0 && f32(mixBits(own ^ ((family + 1u) * 0x27d4eb2fu) ^ 0x51ed270bu) >> 8u) / 16777216.0 * ${f(RAIN_STEPS)} < steps) {
      rain = true; let shares = select(vec2f(${RAIN_TREES.sort[1].map(f).join(',')}), vec2f(${RAIN_TREES.sort[0].map(f).join(',')}), grove); kind = ${RAIN_KIND}u + u32(lot >= shares.x) + u32(lot >= shares.y);
    }
    var age = randomLane(seed, 8u); if (!rain && related && (((lane % LANES) | (lane / LANES)) & 1) != 0) { age = select(0.62 * age, 0.65 + 0.35 * age, (kin & 8u) != 0u); }
    let grown = mix(${f(STAGE_SHARE.open[0])}, ${f(STAGE_SHARE.wood[0])}, crowd); let half_ = grown + mix(${f(STAGE_SHARE.open[1])}, ${f(STAGE_SHARE.wood[1])}, crowd); let stage = u32(age >= grown) + u32(age >= half_);
    let part = min(u32(rank / sow.most * ${f(PARTS)}), ${PARTS - 1}u);
    putDown(seed, kind * ${PARTS}u + part, t, soil.h, 0.25, (stage << 6u) | (u32(rain) << 8u) | (u32(round(crowd * 255.0)) << 16u));
  }
}
`);

export const SHOW_PASS = showPass(DISTANT, /* wgsl */`${TREE_FORM_WGSL}
fn sizeOf(what: u32, seed: u32, wider: f32) -> Size {
  let stage = (what >> 6u) & 3u; let crowd = f32(what >> 16u) / 255.0; let form = treeForm(seed, (what & 63u) >> 2u, crowd);
  let width = form.x * select(1.0, select(u.stage.x, u.stage.y, stage == 2u), stage > 0u) * wider;
  let height = form.y * select(1.0, select(u.stage.z, u.stage.w, stage == 2u), stage > 0u) * mix(1.0, ${f(DISTANT.tall)}, saturate(wider - 1.0));
  return Size(width, height, ${f(1 + GROVE_SPREAD)}, form.x, f32(stage), crowd, woodRoof(crowd, 1.0, 1.0));
}`, true);
