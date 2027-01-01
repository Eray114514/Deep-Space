// The ferns, weeds and tufts beyond those that the CPU hands out
// (distant-ground-plants.js): sown on the GPU, a page of ground at a time, by the
// rules of plant-placement.js. Each of them is the plant that the CPU puts there
// when somebody comes near: the same roll of the same dice at the same root.
import { LANE, LOTS, SOW_HEAD, SOW_HEAD_WORDS, WORDS, f, sowPasses } from './distant-plants-wgsl.js';
import { behindDepthWGSL } from './occlusion-depth.js';
import { TERRAIN_FIELD_WGSL } from './shingle-stones-wgsl.js';
import { WOOD_LIGHT_WGSL } from '../../vegetation/understorey-light.js';
import { RAINFOREST_WGSL } from '../../vegetation/scrub-country.js';
import { FLOOD } from '../../landform/channel.js';
import { STRIKE_SLOTS } from '../../vegetation/tree-strikes.js';
import { COUNTRY, GRID, HEM, SETS, VALLEY, steps } from '../../plant-placement.js';
import { CARD_KINDS, CARD_TIERS } from '../../plant-cards.js';

// Cells of the plants to a side of a page, and the parts of a kind that are sorted by how early in thinning out they go
export const TILE = 8, KINDS = CARD_KINDS.length, PARTS = 8;
// Of all the rules those whose plants there are cards for
const RULES = SETS.lush.map((rule, index) => ({ rule, index, kind: CARD_KINDS.findIndex(({ id }) => id === rule.plant) })).filter(({ kind }) => kind >= 0);
export const WORK = RULES.length, HOLD = 77824;
export const THIN = { full: 74, end: 340, power: 1.6, band: 0.16, widest: 1.9, tall: 1.25 };
const W = GRID + 1, NODES = W * W, OWN = SOW_HEAD_WORDS;

// The rules themselves, read off plant-placement.js
const inWGSL = (fn) => { const body = /^\(?e\)?\s*=>\s*([\s\S]*)$/.exec(String(fn))[1]; return body.replace(/\bMath\.max\(/g, 'max(').replace(/\bsmooth\(/g, 'ramp(').replace(/\b(\w+)\(e\)/g, '$1_(e)'); };
const COUNTRY_WGSL = Object.entries(COUNTRY).map(([name, fn]) => `fn ${name}_(e: Env) -> f32 { return ${inWGSL(fn)}; }`).join('\n');
const one = ({ rule: r, index, kind }) => `Rule(${[r.peak, r.rich ?? 1, r.drift[1], r.drift[2], r.stray, r.fine?.[1] ?? 0, r.fine?.[2] ?? 1].map(f).join(', ')}, ${steps(r.drift[0])}, ${steps(r.drift[0] * 0.29)}, ${r.fine ? steps(r.fine[0]) : 0}, ${(Math.imul(index + 1, 0x3c6ef372) >>> 0)}u, ${kind}u, vec2f(${(r.valley ?? [0, 0]).map(f).join(', ')}))`;
const kindsWith = (test) => `(${CARD_KINDS.map(({ id }, k) => (test(id) ? `kind == ${k}u` : null)).filter(Boolean).join(' || ')})`;

export const SOW_PASSES = sowPasses(KINDS * PARTS, /* wgsl */`
struct Sow {${SOW_HEAD}
  land: vec4f,                    // the sea; the datum, the span and the bend of the height that kinds of country go by
  metres: vec4i, part: vec4f,     // the page's centre at the level of the world's radius, from the middle of the world: whole metres, and the rest
  snow: vec4f,                    // its line, how wide a band, the latitude of the polar caps; whether there is any
}
${TERRAIN_FIELD_WGSL}
${RAINFOREST_WGSL}
struct Env { wood: f32, moist: f32, snow: f32, hem: f32, rain: f32, t: f32, slope: f32, bank: f32, bar: f32 }
struct Rule { peak: f32, rich: f32, lo: f32, hi: f32, stray: f32, fineLo: f32, fineHi: f32, many: i32, frayed: i32, fine: i32, salt: u32, kind: u32, valley: vec2f }
const RULES = array<Rule, ${WORK}>(${RULES.map(one).join(',\n  ')});
${COUNTRY_WGSL}
fn suited(rule: u32, e: Env) -> f32 {
  switch (rule) {
${RULES.map(({ rule }, k) => `    case ${k}u: { return ${inWGSL(rule.suit)}; }`).join('\n')}
    default: { return 0.0; }
  }
}
// Noise over metres (noise in plant-placement.js), of a place told from the page's
// centre: \`many\` squares of its lattice to 256 metres
fn latticeAt(x: i32, y: i32, z: i32, salt: u32) -> f32 { return f32(mixBits((u32(x) * 0x8da6b343u) ^ (u32(y) * 0xd8163841u) ^ (u32(z) * 0xcb1ab31fu) ^ salt) >> 8u) / 16777216.0; }
fn fieldOf(at: vec3f, many: i32, salt: u32) -> f32 {
  let whole = sow.metres.xyz * many; let q = vec3f(whole & vec3i(255)) / 256.0 + (sow.part.xyz + at) * (f32(many) / 256.0);
  let i = (whole >> vec3u(8u)) + vec3i(floor(q)); let g = fract(q); let k = g * g * (3.0 - 2.0 * g);
  return mix(mix(mix(latticeAt(i.x, i.y, i.z, salt), latticeAt(i.x + 1, i.y, i.z, salt), k.x), mix(latticeAt(i.x, i.y + 1, i.z, salt), latticeAt(i.x + 1, i.y + 1, i.z, salt), k.x), k.y),
    mix(mix(latticeAt(i.x, i.y, i.z + 1, salt), latticeAt(i.x + 1, i.y, i.z + 1, salt), k.x), mix(latticeAt(i.x, i.y + 1, i.z + 1, salt), latticeAt(i.x + 1, i.y + 1, i.z + 1, salt), k.x), k.y), k.z);
}
// (and of the field of countries, whose squares are longer than that)
fn countryOf(at: vec3f, salt: u32) -> f32 {
  let whole = sow.metres.xyz; let q = (vec3f(whole & vec3i(${VALLEY - 1})) + sow.part.xyz + at) / ${f(VALLEY)};
  let i = (whole >> vec3u(${Math.log2(VALLEY)}u)) + vec3i(floor(q)); let g = fract(q); let k = g * g * (3.0 - 2.0 * g);
  return mix(mix(mix(latticeAt(i.x, i.y, i.z, salt), latticeAt(i.x + 1, i.y, i.z, salt), k.x), mix(latticeAt(i.x, i.y + 1, i.z, salt), latticeAt(i.x + 1, i.y + 1, i.z, salt), k.x), k.y),
    mix(mix(latticeAt(i.x, i.y, i.z + 1, salt), latticeAt(i.x + 1, i.y, i.z + 1, salt), k.x), mix(latticeAt(i.x, i.y + 1, i.z + 1, salt), latticeAt(i.x + 1, i.y + 1, i.z + 1, salt), k.x), k.y), k.z);
}
fn thickness(rule: Rule, salt: u32, at: vec3f) -> f32 {
  var country = 1.0; if (rule.valley.y > 0.0) { country = ramp(rule.valley.x, rule.valley.y, countryOf(at, salt ^ 0x6a09e667u)); if (country <= 0.0) { return 0.0; } }
  var thick = ramp(rule.lo, rule.hi, 0.68 * fieldOf(at, rule.many, salt) + 0.32 * fieldOf(at, rule.frayed, salt ^ 0x5bd1e995u));
  if (rule.fine > 0 && thick > 0.0) { thick *= ramp(rule.fineLo, rule.fineHi, fieldOf(at, rule.fine, salt ^ 0x2545f491u)); }
  return min(1.0, thick + rule.stray) * country;
}
fn landOf(h: f32) -> f32 { return pow(saturate((h - sow.land.y) / sow.land.z), sow.land.w); }
// snowWeightAt in terrain-height-field.js
// (hemOf in plant-placement.js)
fn hemOf(d: vec3f, h: f32) -> f32 {
  if (sow.snow.w < 0.5) { return 0.0; }
  let lat = beltAt(world.zone, d); let line = sow.snow.x * (1.0 - 0.65 * ramp(0.45, 0.95, lat) - 0.33 * ramp(0.88, 0.99, lat));
  return ramp(${f(HEM[0])}, ${f(HEM[1])}, (h - line) / sow.snow.y);
}
fn snowOf(d: vec3f, h: f32) -> f32 {
  if (sow.snow.w < 0.5) { return 0.0; }
  let lat = beltAt(world.zone, d) + noise(2u, d * 2.0) * 0.06; let line = sow.snow.x * (1.0 - 0.65 * ramp(0.45, 0.95, lat) - 0.33 * ramp(0.88, 0.99, lat)); let band = sow.snow.y;
  let polar = ramp(sow.snow.z, sow.snow.z + 0.07, lat); let p = d * (world.R + h);
  let high = h + (terrainField(p * 0.00075 + 2.9) - 0.5) * band * 2.6 + (terrainField(p.zxy * 0.0052) - 0.5) * band * 1.1;
  return max(ramp(line, line + band * 0.55, high), polar);
}
// strandAt in plant-placement.js
fn strandOf(d: vec3f, shore: f32, river: f32) -> f32 {
  if (shore >= 8.0) { return 0.0; } let sway = terrainField(d * world.R * 0.013 + 3.7) - 0.5;
  return (1.0 - ramp(1.8, 6.0, shore + 4.0 * sway)) * max(ramp(30.0, 190.0, river * (1.0 + 1.1 * sway)), 1.0 - ramp(0.0, 0.9, shore));
}
// riverBank in vegetation/river-bank.js: the bank, and the stones
fn besideRiver(river: f32, rel: f32) -> vec2f {
  if (river >= 60.0) { return vec2f(0.0); }
  let top = ${f(FLOOD[0])} + ${f(FLOOD[1])} * clamp(river, 0.0, ${f(FLOOD[2])});
  let bar = (1.0 - ramp(top - 0.10, top + 0.16, rel)) * (1.0 - ramp(0.15, 0.31, (rel + 0.018) / (max(river, 0.0) + 0.15)));
  return vec2f((1.0 - bar) * (1.0 - ramp(5.0, 20.0, river) * ramp(top + 0.3, top + 0.9, rel)) * (1.0 - ramp(35.0, 60.0, river)), bar);
}
fn cellSeedOf(at: vec2i) -> u32 { return mixBits((u32(sow.face + 1) * 0x9e3779b1u) ^ (u32(at.x) * 0x85ebca77u) ^ (u32(at.y) * 0xc2b2ae3du) ^ sow.seed); }

@compute @workgroup_size(16) fn plant(@builtin(global_invocation_id) id: vec3u) {
  let work = i32(id.x); let k = work / ${WORK}; if (k >= sow.cells.x * sow.cells.y) { return; }
  let which = u32(work % ${WORK}); let rule = RULES[which];
  let ij = vec2i(k % sow.cells.x, k / sow.cells.x); let corner = vec2f(ij);
  // the climate of the cell, at its corners: cover, wet, snow, rainforest
  var corners: array<vec4f, 4>; var hems: array<f32, 4>;      // (and where the lowest drifts of the snow lie)
  for (var j = 0; j < 4; j++) {
    let t = texelOf(corner + vec2f(f32(j & 1), f32(j >> 1))); let soil = soilAt(t); let d = normalize(page.centre.xyz + placeOf(t)); let land = landOf(soil.h); let snow = snowOf(d, soil.h);
    hems[j] = max(snow, hemOf(d, soil.h));
    corners[j] = vec4f(select(soil.cover, 0.0, land >= 0.6 || soil.h < sow.land.x), soil.moist, snow, rainforest(d, land, soil.moist));
  }
  var climate: array<vec4f, ${NODES}>; var soils: array<vec3f, ${NODES}>; var at: array<vec3f, ${NODES}>;      // soils: height, metres from a river, metres over it
  for (var n = 0; n < ${NODES}; n++) {
    let q = vec2f(f32(n % ${W}), f32(n / ${W})) / ${f(GRID)}; let t = texelOf(corner + q); let soil = soilAt(t);
    climate[n] = mix(mix(corners[0], corners[1], q.x), mix(corners[2], corners[3], q.x), q.y); at[n] = placeOf(t) * world.R; soils[n] = vec3f(soil.h, soil.river, ${LANE > 2 ? 'soil.rel' : '9.0'});
  }
  let side = distance(at[${GRID}], at[0]); let span = side / ${f(GRID)}; let area = side * side;
  // how thick it stands at each node: nothing of it grows in a cell where that is nowhere
  let salt = mixBits(sow.seed ^ rule.salt); var thick: array<f32, ${NODES}>; var most = 0.0; var high: array<f32, ${NODES}>;
  for (var n = 0; n < ${NODES}; n++) {
    let i = n % ${W}; let j = n / ${W}; let i0 = max(0, i - 1); let i1 = min(${GRID}, i + 1); let j0 = max(0, j - 1); let j1 = min(${GRID}, j + 1); let ground = soils[n];
    var e: Env; e.t = landOf(ground.x); high[n] = e.t;
    e.slope = length(vec2f((soils[j * ${W} + i1].x - soils[j * ${W} + i0].x) / (f32(i1 - i0) * span), (soils[j1 * ${W} + i].x - soils[j0 * ${W} + i].x) / (f32(j1 - j0) * span)));
    let beside = besideRiver(ground.y, ground.z); let shore = ground.x - sow.land.x; let tide = ramp(0.12, 0.8, climate[n].w) * (1.0 - ramp(2.5, 9.0, shore)); e.bank = max(tide, beside.x); e.bar = beside.y;
    let sand = strandOf(normalize(page.centre.xyz + at[n] / world.R), shore, ground.y);
    climate[n] = vec4f(climate[n].x * (1.0 - sand), mix(climate[n].y, -0.45, sand), climate[n].z, climate[n].w * (1.0 - sand));
    let q = vec2f(f32(i), f32(j)) / ${f(GRID)}; e.hem = mix(mix(hems[0], hems[1], q.x), mix(hems[2], hems[3], q.x), q.y);
    e.wood = climate[n].x; e.moist = climate[n].y; e.snow = climate[n].z; e.rain = climate[n].w;
    let s = suited(which, e) * (1.0 - 0.94 * e.bar); thick[n] = 0.0; if (s > 0.01) { thick[n] = s * thickness(rule, salt, at[n]); } most = max(most, thick[n]);
  }
  if (most < 0.003) { return; }
  let lanes = i32(max(1.0, ceil(sqrt(rule.peak * rule.rich * area)))); let each = rule.peak * area / f32(lanes * lanes); let kindSeed = mixBits(cellSeedOf(sow.first + ij) ^ salt);
  for (var lane = 0; lane < lanes * lanes; lane++) {
    let seed = mixBits(kindSeed ^ (u32(lane + 1) * 0x165667b1u)); let rank = randomLane(seed, 14u); if (rank >= sow.most) { continue; }
    let roll = randomLane(seed, 0u); if (roll >= each * most) { continue; }
    let q = vec2f(f32(lane % lanes) + randomLane(seed, 1u), f32(lane / lanes) + randomLane(seed, 2u)) / f32(lanes);
    let square = min(floor(q * ${f(GRID)}), vec2f(${f(GRID - 1)})); let a = q * ${f(GRID)} - square; let c = i32(square.y) * ${W} + i32(square.x); let c2 = c + ${W};
    if (roll >= each * mix(mix(thick[c], thick[c + 1], a.x), mix(thick[c2], thick[c2 + 1], a.x), a.y)) { continue; }
    let t = texelOf(corner + q); let soil = soilAt(t); let river = mix(mix(soils[c].y, soils[c + 1].y, a.x), mix(soils[c2].y, soils[c2 + 1].y, a.x), a.y);
    if (soil.h < sow.land.x + 1.6 || river < 0.6${LANE > 2 ? ' || (river < 2.0 * span + 3.0 && soil.river < 1.0 && soil.rel < -0.03)' : ''}) { continue; }
    if (length(vec2f(mix(soils[c + 1].x - soils[c].x, soils[c2 + 1].x - soils[c2].x, a.y), mix(soils[c2].x - soils[c].x, soils[c2 + 1].x - soils[c + 1].x, a.x))) / span > 0.55) { continue; }
    // what its shape and its colour go by: for a fern how damp it stands, for the coarse grasses how bleached
    let here = mix(mix(climate[c], climate[c + 1], a.x), mix(climate[c2], climate[c2 + 1], a.x), a.y); let kind = rule.kind; var state = 0.0;
    if ${kindsWith((id) => id.endsWith('_fern'))} { state = ramp(-0.15, 0.45, here.y); }
    if ${kindsWith((id) => id.includes('grass'))} { state = max(1.0 - ramp(-0.32, 0.04, here.y), 0.85 * ramp(0.36, 0.52, mix(mix(high[c], high[c + 1], a.x), mix(high[c2], high[c2 + 1], a.x), a.y))); }
    putDown(seed, kind * ${PARTS}u + min(u32(rank / sow.most * ${f(PARTS)}), ${PARTS - 1}u), t, soil.h, 0.03,
      (u32(round(saturate(here.x) * 255.0)) << 24u) | (u32(round(saturate(state) * 255.0)) << 16u) | (which << 8u));
  }
}
`);

// Those that one camera sees, of all kinds at once: a tier of the cards at a time
export const SHOW_PASS = /* wgsl */`
struct Show {                     // as in distant-plants-wgsl.js
  clip: mat4x4f, rowLengths: vec4f,
  eye: vec4f, origin: vec4f,
  moved: vec4f,                   // of the origin since the last picture; w: the instances there is room for
  stage: vec4f,                   // which tier; from how far off it is wanted, and how far; what the distances of the kinds are to be taken times
  viewport: vec4f, runs: vec4u, thin: vec4f,
}
struct Box { centre: vec4f, x: vec4f, z: vec4f }
@group(0) @binding(0) var<uniform> u: Show;
@group(0) @binding(1) var<storage, read> pool: array<u32>;
@group(0) @binding(2) var<storage, read> runs: array<vec4u>;
@group(0) @binding(3) var<storage, read> places: array<vec4f>;
@group(0) @binding(4) var<storage, read_write> visible: array<mat4x4f>;
@group(0) @binding(5) var<storage, read_write> prior: array<mat4x4f>;
@group(0) @binding(6) var<storage, read_write> args: array<atomic<u32>>;
@group(0) @binding(7) var pyramid: texture_2d<f32>;
@group(0) @binding(8) var<uniform> strikes: array<vec4u, ${STRIKE_SLOTS / 2}>;
@group(0) @binding(9) var<storage, read> boxes: array<Box>;
${LOTS}
${WOOD_LIGHT_WGSL}
${behindDepthWGSL}
fn ramp(a: f32, b: f32, x: f32) -> f32 { let t = saturate((x - a) / (b - a)); return t * t * (3.0 - 2.0 * t); }
fn cleared(root: vec3f, padding: f32) -> bool {
  for (var k = 0u; k < u.runs.z; k++) {
    let b = boxes[k]; let d = root - b.centre.xyz;
    if (dot(d, d) <= b.centre.w * b.centre.w && abs(dot(d, b.x.xyz)) <= b.x.w + padding && abs(dot(d, b.z.xyz)) <= b.z.w + padding) { return true; }
  }
  return false;
}
// of each rule: the least and the greatest size, how far one's green leans from the next one's
const RULES = array<vec3f, ${WORK}>(${RULES.map(({ rule }) => `vec3f(${f(rule.size[0])}, ${f(rule.size[1])}, ${f(rule.vary ?? 0)})`).join(', ')});
// of each kind: its first model, how many variants; how far off all of them stand, and the last of them
const KINDS = array<vec4f, ${KINDS}>(${CARD_KINDS.map(({ first, variants, full, end }) => `vec4f(${f(first)}, ${f(variants)}, ${f(full)}, ${f(end)})`).join(', ')});
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) k: u32) {
  if ((group.x >> 2u) >= u.runs.y) { return; }
  let run = runs[u.runs.x + (group.x >> 2u)]; let i = (group.x & 3u) * 64u + k; if (i >= run.y) { return; }
  let o = (run.x + i) * ${WORDS}u; let place = places[run.z]; let root = place.xyz + vec3f(bitcast<f32>(pool[o]), bitcast<f32>(pool[o + 1u]), bitcast<f32>(pool[o + 2u])); let far = distance(root, u.eye.xyz);
  if (far < u.stage.y || far > u.stage.z) { return; }
  let seed = pool[o + 3u]; let what = pool[o + 4u]; let kind = (what & 127u) / ${PARTS}u; let own = KINDS[kind]; let rule = RULES[(what >> 8u) & 31u]; let full = own.z * u.stage.w; let end = own.w * u.stage.w;
  // those that are left stand for those that went
  let rank = randomLane(seed, 14u); let come = floor(place.w * 0.5); let share = min(pow(full / max(far, full), u.thin.y), place.w - 2.0 * come); let keep = share * (1.0 - smoothstep(0.62 * end, end, far)) * come / 64.0;
  let presence = saturate((keep * ${f(1 + THIN.band)} - rank) / (keep * ${f(THIN.band)} + 1e-6)); if (presence <= 0.0) { return; }
  let wider = clamp(pow(share, -0.4), 1.0, ${f(THIN.widest)}); let roll = randomLane(seed, 3u); let size = (rule.x + (rule.y - rule.x) * roll * roll) * wider;
  let c = u.clip * vec4f(root, 1.0); let e = u.rowLengths * (u.eye.w * size + 0.2);
  if (any(abs(c.xy) > vec2f(c.w + e.w) + e.xy) || c.z < -e.z || c.z - e.z > c.w + e.w || behind(c, e)) { return; }
  if (cleared(root, 0.6) || min(strikes[0].x, 0u) > 0u) { return; }   // (none of these is ever struck; the binding has to be there)
  let slot = atomicAdd(&args[1], 1u); let room = u32(u.moved.w); if (slot >= room) { atomicMin(&args[1], room); return; }
  // its shape and its colours, as buildPlantCell has them
  let state = f32((what >> 16u) & 255u) / 255.0; let cover = f32(what >> 24u) / 255.0; let shade = 0.86 + 0.26 * randomLane(seed, 6u); let lean = (randomLane(seed, 7u) - 0.5) * rule.z;
  var damp = 0.0; var dry = 0.0; var bleached = 0.0; var high = 1.0; var spread = 1.0; var tilt = 0.0;
  if ${kindsWith((id) => id.endsWith('_fern'))} {
    let age = randomLane(seed, 10u); damp = state; dry = ramp(0.59, 0.98, age) * (1.0 - 0.58 * damp); let young = 1.0 - ramp(0.08, 0.46, age);
    high = 0.68 + 0.36 * randomLane(seed, 11u) + 0.18 * damp + 0.36 * young - 0.22 * dry; spread = 1.0 + (0.12 + 0.27 * age) * randomLane(seed, 12u); tilt = (randomLane(seed, 13u) - 0.5) * (0.55 - 0.24 * young - 0.14 * dry);
  } else if ${kindsWith((id) => id.includes('grass'))} { bleached = state; }
  let colour = shade * vec3f(1.0 + lean + dry * 0.85 - damp * 0.27 - bleached * 0.22, 1.0 + lean * 0.25 - dry * 0.28 - bleached * 0.30, 1.0 - lean * 0.6 + damp * 0.26 + bleached * 0.30);
  let bytes = round(clamp(colour, vec3f(0.0), vec3f(2.0)) * 127.5); let packed = bytes.x + 256.0 * bytes.y + 65536.0 * bytes.z;
  // plantAxes there
  let up = normalize(u.origin.xyz + root); let east = normalize(select(vec3f(-up.y, up.x, 0.0), vec3f(1.0, 0.0, 0.0), dot(up.xy, up.xy) < 1e-6)); let north = cross(up, east);
  let turn = randomLane(seed, 4u) * 6.28318530718; let side = east * cos(turn) + north * sin(turn); let across = north * cos(turn) - east * sin(turn);
  let model = own.x + ${CARD_TIERS.length}.0 * min(floor(randomLane(seed, 5u) * own.y), own.y - 1.0) + u.stage.x; let tall = size * mix(1.0, ${f(THIN.tall / THIN.widest)}, saturate((wider - 1.0) / ${f(THIN.widest - 1)}));
  var m = mat4x4f(vec4f((side * cos(tilt) - up * sin(tilt)) * (size * spread), woodRoof(cover, 1.0, 1.0)), vec4f((up * cos(tilt) + side * sin(tilt)) * (tall * high), 0.0),
    vec4f(across * (size / spread), model + 0.98 * (1.0 - presence)), vec4f(root, packed));
  visible[slot] = m; m[3] = vec4f(root + u.moved.xyz, packed); prior[slot] = m;
}
`;
