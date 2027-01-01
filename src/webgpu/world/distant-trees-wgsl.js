// The trees beyond those the CPU plants (distant-trees.js): sown on the GPU, a
// page of ground at a time, by the rule of describe() in cell-sampling.js.
//
// They are not other trees like them. A tree has its cell, its place in it and
// its own number from the same lattice and the same mixer; how thickly a place
// is wooded comes from the landform both are evaluated from. So the one the CPU
// plants near the eye and the one sown here are the same tree in the same
// place, and handing it over from the one to the other shows nothing.
import { LANE, SOW_HEAD, f, showPass, sowPasses } from './distant-plants-wgsl.js';
import { GROVE_COVER, GROVE_EDGE, OUTLOOK, RAIN_STAND_M, RAIN_STEPS, STRAYS, TREE_LANES, WOOD } from '../../vegetation/cell-sampling.js';
import { KINDS as KIND_NAMES, RAIN_BITS, TREE_COUNTRY_WGSL } from '../../vegetation/tree-country.js';
import { WADES, WATERLINE } from '../../vegetation/river-bank.js';
import { GROVE_SPREAD, INDIVIDUAL_WGSL, TREE_LANES_WGSL } from '../../vegetation/tree-lanes.js';
import { STATURE_WGSL } from '../../vegetation/stand-age.js';
import { TREE_FORM_WGSL } from '../../vegetation/tree-form.js';

// Cells of the trees' lattice to a side of a page, kinds of tree, and the parts of
// a kind that are sorted by how early in thinning out they go
export const TILE = 10, KINDS = KIND_NAMES.length, PARTS = 4;
export const HOLD = Math.ceil((TILE * TREE_LANES) ** 2 / 64) * 64;   // no page has more places than this
// Every tree stands out to `full` metres. Past it fewer and fewer do, each grown
// wider for those that went, and at `end` the last is less than two pixels tall.
export const DISTANT = { full: 4000, end: 17000, power: 2.6, fade: 0.72, widest: 2.3, tall: 1.12, band: 0.16 };

export const SOW_PASSES = sowPasses(KINDS * PARTS, /* wgsl */`
struct Sow {${SOW_HEAD}
  land: vec4f,                    // the datum, the span and the bend of the height that species go by; the sea
  kinds: vec4f,                   // which kinds this world has (growsOf); metres to a cell
  waves: array<vec4f, 3>,         // of bays, by the metre from the page's middle; w the phase there
}
const LANES: i32 = ${TREE_LANES};
const PLACES: i32 = ${TREE_LANES ** 2};
${TREE_COUNTRY_WGSL}${STATURE_WGSL}
${TREE_LANES_WGSL}

fn landOf(h: f32) -> f32 { return pow(saturate((h - sow.land.x) / sow.land.y), sow.land.z); }
fn swell(i: u32, p: vec3f) -> f32 { let turns = (dot(sow.waves[i].xyz, p) + sow.waves[i].w) / TAU; return sin(TAU * fract(turns)); }

// how much of a cell's wood is rainforest (rainShare in cell-sampling.js, rainforestAt in terrain-height-field.js)
fn rainShare(d: vec3f, h: f32, moist: f32) -> f32 {
  if ((bitcast<u32>(sow.kinds.x) & ${RAIN_BITS}u) == 0u ) { return 0.0; } let belt = beltAt(world.zone, d); if (belt > 0.38) { return 0.0; }
  let land = landOf(h); if (land >= 0.34) { return 0.0; }
  let lat = belt + noise(2u, d * 3.1 + vec3f(40.0, -8.0, 17.0)) * 0.07;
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
  let swamp = ramp(0.3, 0.7, here.marsh); let jungle = rainShare(centre, here.h, here.moist) * (1.0 - 0.85 * swamp); let steps = u32(floor(${f(RAIN_STEPS)} * jungle + 0.5));
  // the lie of the cell, by its corners
  var corners: array<vec3f, 4>;
  for (var j = 0; j < 4; j++) { let t = texelOf(corner + vec2f(f32(j & 1), f32(j >> 1))); let p = placeOf(t); corners[j] = p * world.R + (page.centre.xyz + p) * soilAt(t).h; }
  let dx = corners[1] - corners[0]; let dy = corners[2] - corners[0]; let across_ = cross(dx, dy); let area = length(across_) / (sow.kinds.y * sow.kinds.y);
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
  // (in the open each goes by the cover at its own root: strayRoll in cell-sampling.js)
  var inside = 0; var groveCover = 0.0; var open = 0.0; var groves = vec2u(0u); var roots: array<vec2f, ${TREE_LANES ** 2}>; var strays: array<f32, ${TREE_LANES ** 2}>;
  let middle_ = placeOf(middle) * world.R;
  for (var lane = 0; lane < PLACES; lane++) {
    let seed = mixBits(own ^ (u32(lane + 1) * 0x85ebca6bu) ^ 0xc2b2ae35u);
    let t = texelOf(corner + vec2f(f32(lane % LANES) + randomLane(seed, 1u), f32(lane / LANES) + randomLane(seed, 2u)) / f32(LANES)); roots[lane] = t;
    let bed = soilAt(t); var c = select(bed.cover, 0.0, bed.marsh <= 0.5 && (bed.river < 0.5 || bed.rel < 0.15));
    if (c > 0.1) {
      let p = placeOf(t) * world.R; let bay = swell(0u, p) * swell(1u, p); let hem = ramp(0.06, 0.32, c) * (1.0 - ramp(0.46, 0.79, c));
      c = max(0.0, c + hem * bay * 0.23);
      if (opens) {
        let q = p - middle_; let along = dot(q, view); let nib = swell(2u, p); let far = along + 9.0 * bay + 5.0 * nib; let fan = ramp(-21.0, -6.0, far) * (1.0 - ramp(24.0, 43.0, far));
        c *= 1.0 - fan * (1.0 - ramp(5.0, 14.0, abs(dot(q, aside) + 9.0 * bay - 4.0 * nib) - max(0.0, along) * 0.19));
      }
    }
    if (c <= ${f(GROVE_COVER)} + ${f(GROVE_EDGE)} * randomLane(seed, 9u)) { strays[lane] = ${f(STRAYS)} * c; let roll = randomLane(seed, 0u); if (roll < strays[lane]) { open = max(open, roll + 1e-6); } continue; }
    inside++; groveCover += c; if (lane < 32) { groves.x |= 1u << u32(lane); } else { groves.y |= 1u << u32(lane - 32); }
  }
  let cover = select(0.0, groveCover / f32(max(inside, 1)), inside > 0); let closed = ${f(WOOD)} * min(1.0, 0.45 + cover);
  if (inside == 0 && open == 0.0) { return; }
  let lat = beltAt(world.zone, centre); let last = world.cover.x * (1.0 - 0.65 * smoothstep(0.45, 0.95, lat) - 0.33 * smoothstep(0.88, 0.99, lat));
  let sorts = treeCountry(centre, coldAt(here.h / last, lat), wetAt(here.moist), ramp(0.3, 0.75, cover), here.river, here.h - sow.land.w, swamp, winterAt((here.h - last) / world.cover.w, lat, world.cover.y), steps, bitcast<u32>(sow.kinds.x));
  let stand = stature(centre, stuntedAt((here.h - lastTrees(last, woodCap(world.zone, world.cover.y), lat, here.moist)) / treeBand(world.cover.x) - districtAt(centre)));
  for (var lane = 0; lane < PLACES; lane++) {
    let seed = mixBits(own ^ (u32(lane + 1) * 0x85ebca6bu) ^ 0xc2b2ae35u); let rank = randomLane(seed, 9u); if (rank >= sow.most) { continue; }
    let grove = groveAt(groves.x, groves.y, u32(lane)); let crowd = crowdAt(groves.x, groves.y, u32(lane), u32(LANES), cover);
    let roll = randomLane(seed, 0u); if (roll >= select(open, closed * area, grove) * sow.density || (!grove && roll >= strays[lane])) { continue; }
    let t = roots[lane]; let soil = soilAt(t); let wades = soil.marsh > 0.5;
    if (select(select((soil.river < 0.5) || (soil.rel < 0.8), (soil.rel < 0.15), (soil.cover > 0.5)) || soil.h - sow.land.w < 0.45, soil.rel < ${f(-WADES[0])} || soil.h - sow.land.w < 0.3, wades)) { continue; }
    // from here on as in vegetation-placement-wgsl.js
    let kind = treeKind(sorts, own, u32(lane), u32(LANES), grove, seed); let stage = treeStage(kind, own, u32(lane), u32(LANES), crowd, seed);
    let part = min(u32(rank / sow.most * ${f(PARTS)}), ${PARTS - 1}u);
    putDown(seed, kind * ${PARTS}u + part, t, soil.h, select(0.25, mix(${f(WATERLINE)}, 0.25, ramp(-0.15, 0.2, soil.rel)), wades), (stage << 8u) | (u32(round(crowd * 255.0)) << 16u) | (stand << 24u));
  }
}
`);

export const SHOW_PASS = showPass(DISTANT, /* wgsl */`${TREE_FORM_WGSL}${INDIVIDUAL_WGSL}
fn sizeOf(what: u32, seed: u32, wider: f32) -> Size {
  let stage = (what >> 8u) & 3u; let crowd = f32((what >> 16u) & 255u) / 255.0; let form = treeForm(seed, (what & 255u) >> 2u, crowd, statureIn(2.0 * f32(what >> 24u)));
  let width = form.x * select(1.0, select(u.stage.x, u.stage.y, stage == 2u), stage > 0u) * wider;
  let height = form.y * select(1.0, select(u.stage.z, u.stage.w, stage == 2u), stage > 0u) * mix(1.0, ${f(DISTANT.tall)}, saturate(wider - 1.0));
  return Size(width, height, ${f(1 + GROVE_SPREAD)}, form.x, f32(stage) + min(individualRoll((what & 255u) >> 2u, crowd, seed), 0.99999), crowd, woodRoof(crowd, 1.0, 1.0));
}`, true);
