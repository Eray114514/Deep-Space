// The scrub beyond that which the CPU plants (distant-scrub.js): sown on the GPU,
// a page of ground at a time, by the rule of scrub-country.js. Each shrub is
// the one that the CPU plants there when somebody comes near.
import { LANE, SOW_HEAD, f, showPass, sowPasses } from './distant-plants-wgsl.js';
import { FALLS, FIELD, RIM } from './ground-pages-wgsl.js';
import { REED_WIDE } from '../../vegetation/reed-bed.js';
import { SCRUB_DRY_WGSL, SCRUB_KINDS, SCRUB_LANES, SCRUB_SIZE_WGSL, SCRUB_WALL, SCRUB_WGSL } from '../../vegetation/scrub-country.js';

// Cells of the shrubs' lattice to a side of a page, their kinds, and the parts of
// a kind that are sorted by how early in thinning out they go
export const TILE = 10, KINDS = SCRUB_KINDS.length, PARTS = 4;
export const HOLD = Math.ceil((TILE * SCRUB_LANES) ** 2 * SCRUB_WALL / 64) * 64;   // the most that a page can have
// All of them stand out to `full` metres. A shrub is as high as a man at best:
// at `end` there is a pixel of it left.
export const SCRUB = { full: 460, end: 2200, power: 1.9, fade: 0.62, widest: 2.2, tall: 1.2, band: 0.16 };

export const SOW_PASSES = sowPasses(KINDS * PARTS, /* wgsl */`
struct Sow {${SOW_HEAD}
  land: vec4f,                    // the sea; the datum, the span and the bend of the height that kinds of country go by
}
const LANES: i32 = ${SCRUB_LANES};
const PLACES: i32 = ${SCRUB_LANES ** 2};
${SCRUB_WGSL}${SCRUB_DRY_WGSL}
// Which way the river there runs, and packed into the length of that how fast (ground-pages-wgsl.js)
var<private> askedAt: vec2f;   // the texel that is asked about
fn wayAt(texel: vec2f) -> vec3f { let q = vec2u(clamp(texel + ${RIM + 1}.5, vec2f(0.0), vec2f(${FIELD - 1}.0))); return ${LANE > 2 ? `field[(q.y * ${FIELD}u + q.x) * ${LANE}u + 2u].xyz` : 'vec3f(0.0)'}; }
fn fallAt(texel: vec2f) -> f32 { let told = floor(max(length(wayAt(texel)) - 0.999, 0.0)) / 255.0; return ${f(FALLS)} * told * told; }
// (for the reeds: reed-bed.js)
fn streamBeside(d: vec3f, metres: f32) -> f32 {
  let way = wayAt(askedAt); if (dot(way, way) < 0.5) { return 1e3; }
  let over = cross(normalize(way), d) * metres; let p = placeOf(askedAt); let a = (placeOf(askedAt + vec2f(1.0, 0.0)) - p) * world.R; let b = (placeOf(askedAt + vec2f(0.0, 1.0)) - p) * world.R;
  let aa = dot(a, a); let ab = dot(a, b); let bb = dot(b, b); let step = vec2f(dot(over, a) * bb - dot(over, b) * ab, dot(over, b) * aa - dot(over, a) * ab) / (aa * bb - ab * ab);
  return min(soilAt(askedAt + step).river, soilAt(askedAt - step).river);
}
fn landOf(h: f32) -> f32 { return pow(saturate((h - sow.land.y) / sow.land.z), sow.land.w); }
fn highOf(d: vec3f, h: f32) -> f32 { let lat = beltAt(world.zone, d); return h / (world.cover.x * (1.0 - 0.65 * smoothstep(0.45, 0.95, lat) - 0.33 * smoothstep(0.88, 0.99, lat))); }
@compute @workgroup_size(16) fn plant(@builtin(global_invocation_id) id: vec3u) {
  let k = i32(id.x); if (k >= sow.cells.x * sow.cells.y) { return; }
  let ij = vec2i(k % sow.cells.x, k / sow.cells.x); let corner = vec2f(ij); let own = cellSeed(sow.first + ij);
  let centre = normalize(page.centre.xyz + placeOf(texelOf(corner + 0.5)));
  // the lie of the cell, by its corners
  var corners: array<vec3f, 4>;
  for (var j = 0; j < 4; j++) { let t = texelOf(corner + vec2f(f32(j & 1), f32(j >> 1))); let p = placeOf(t); corners[j] = p * world.R + (page.centre.xyz + p) * soilAt(t).h; }
  let steep = 1.0 - abs(dot(normalize(cross(corners[1] - corners[0], corners[2] - corners[0])), centre)); if (steep >= ${f(0.34)}) { return; }
  let mid = soilAt(texelOf(corner + 0.5)); let dry = scrubDry(mid.moist, highOf(centre, mid.h), mid.h - sow.land.x);
  for (var lane = 0; lane < PLACES; lane++) {
    let seed = mixBits(own ^ (u32(lane + 1) * 0x85ebca6bu) ^ ${(Math.imul(2, 0xc2b2ae35) >>> 0).toString()}u); let rank = randomLane(seed, 9u); if (rank >= sow.most) { continue; }
    let roll = randomLane(seed, 0u); if (roll >= sow.density * ${f(SCRUB_WALL)}) { continue; }
    let t = texelOf(corner + vec2f(f32(lane % LANES) + randomLane(seed, 1u), f32(lane / LANES) + randomLane(seed, 2u)) / f32(LANES));
    let soil = soilAt(t); let d = normalize(page.centre.xyz + placeOf(t));
    let ground = vec4f(soil.h - sow.land.x, soil.river, ${LANE > 2 ? 'soil.rock - soil.marsh' : 'soil.rock'}, soil.crease); let high = highOf(d, soil.h);
    askedAt = t; let found = scrubChance(d, ground, ${LANE > 2 ? 'soil.rel, select(0.0, fallAt(t), soil.river < 8.0)' : '9.0, 0.0'}, soil.moist, soil.cover, steep, high, landOf(soil.h)); if (roll >= sow.density * found.chance) { continue; }
    let kind = scrubKind(d, ground, soil.moist, high, found.jungle, randomLane(seed, 12u));
    putDown(seed, kind * ${PARTS}u + min(u32(rank / sow.most * ${f(PARTS)}), ${PARTS - 1}u), t, soil.h, 0.0,
      (u32(round(saturate(found.deep) * 255.0)) << 24u) | (u32(round(saturate(soil.cover) * 255.0)) << 16u) | (u32(round(saturate(dry) * 255.0)) << 8u));
  }
}
`);

export const SHOW_PASS = showPass(SCRUB, /* wgsl */`
${SCRUB_SIZE_WGSL}fn sizeOf(what: u32, seed: u32, wider: f32) -> Size {
  let kind = (what & 127u) / ${PARTS}u; let own = scrubSize(kind, randomLane(seed, 3u), f32(what >> 24u) / 255.0);
  return Size(own * wider * select(1.0, ${f(REED_WIDE)}, kind == ${SCRUB_KINDS.indexOf('reed')}u), own * mix(1.0, ${f(SCRUB.tall)}, saturate(wider - 1.0)), 1.0, 1.1 * own * SCRUB_SPAN[min(kind, ${KINDS - 1}u)], min(randomLane(seed, 11u), 0.99999),
    select(select(0.0, 1.0, kind == ${SCRUB_KINDS.indexOf('reed')}u), clamp(f32((what >> 8u) & 255u) / 255.0, 0.004, 0.996), kind == 0u), woodRoof(f32((what >> 16u) & 255u) / 255.0, 1.0, 1.0));   // (in place of how crowded, how dry it is for a hazel; all of it for reeds, and nothing for the rest)
}`, false, `scrubTurn((what & 127u) / ${PARTS}u, randomLane(seed, 6u), up, tangent, bitangent)`);
