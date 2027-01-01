// One more pass over a page of ground (ground-pages-wgsl.js): the land at the
// corners of the mesh, and what its material wants to know of them, just as
// TerrainHeightField.height and extrasAt have it on the CPU.
import { GROUND_PASSES } from './ground-pages-wgsl.js';

// Tiles are asked for by fours, which is a coarser one broken up. This is the
// most corners such a square can have to a side, with a ring of them around it
// for the slopes along its edge.
export const SIDE = 2 * 64 + 3, WORDS = 8;

export const TILE_PASS = /* wgsl */`
${GROUND_PASSES}
struct Square {
  cell: f32, half_: f32,          // a cell of the mesh on the plane of the face; the corner in the middle
  side: u32, first: u32,          // corners to a side; where they are kept
  middle: vec2f,                  // the middle on the chart of the face
  fold: f32, spare: f32,          // diagonals that disagree by so much are asked about
}
struct Spot { d: vec3f, p: vec3f, texel: vec2f, st: vec2f }
struct Cover { t0: f32, span: f32, curve: f32, sea: f32, cap: f32, band: f32, snow: f32, forest: f32 }
@group(1) @binding(0) var<uniform> square: Square;
@group(1) @binding(1) var<uniform> cover: Cover;
@group(1) @binding(2) var<storage, read_write> corners: array<vec4f>;

// terrainField of the ground's shader
fn latticeValue(at: vec3f) -> f32 {
  var p = fract(at * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z);
}
fn smoothField(at: vec3f) -> f32 {
  let c = floor(at); let q = at - c; let w = q * q * q * (q * (q * 6.0 - 15.0) + 10.0); var on = array<f32, 2>(0.0, 0.0);
  for (var k = 0; k < 2; k++) {
    let z = f32(k); on[k] = mix(mix(latticeValue(c + vec3f(0.0, 0.0, z)), latticeValue(c + vec3f(1.0, 0.0, z)), w.x), mix(latticeValue(c + vec3f(0.0, 1.0, z)), latticeValue(c + vec3f(1.0, 1.0, z)), w.x), w.y);
  }
  return mix(on[0], on[1], w.z);
}
fn snowAt(d: vec3f, h: f32) -> f32 {
  if (cover.snow == 0.0) { return 0.0; }
  let lat = beltAt(world.zone, d) + 0.06 * noise(2u, d * 2.0); let line = world.cover.x * (1.0 - 0.65 * smoothstep(0.45, 0.95, lat) - 0.33 * smoothstep(0.88, 0.99, lat));
  let polar = smoothstep(cover.cap, cover.cap + 0.07, lat); if (polar == 1.0 || h > line + 2.401 * cover.band) { return 1.0; } if (h < line - 1.851 * cover.band) { return polar; }
  let q = d * (world.R + h); let ragged_ = h + cover.band * (2.6 * (smoothField(q * 0.00075 + 2.9) - 0.5) + 1.1 * (smoothField(q.zxy * 0.0052) - 0.5));
  return max(smoothstep(line, line + 0.55 * cover.band, ragged_), polar);
}
fn rainforestAt(d: vec3f, tall: f32, moist: f32) -> f32 {
  let belt = beltAt(world.zone, d); if (belt > 0.38 || tall >= 0.34) { return 0.0; }
  let warm = 1.0 - smoothstep(0.2, 0.3, belt + 0.07 * noise(2u, d * 3.1 + vec3f(40.0, -8.0, 17.0))); if (warm <= 0.0) { return 0.0; }
  return warm * smoothstep(0.2, 0.3, moist) * (1.0 - smoothstep(0.24, 0.34, tall));
}
fn swardAt(d: vec3f) -> f32 {
  let see = page.see; let region = world.R / 2600.0; let patch_ = world.R / 170.0; let fine = world.R / 41.0; if (see <= region) { return 0.5; }
  var s = 0.5 + 0.42 * admit(region, see) * noise(2u, d * region + vec3f(71.0, -19.0, 5.0));
  if (see > patch_) { s += 0.3 * admit(patch_, see) * noise(1u, d.zxy * patch_ + vec3f(-33.0, 8.0, 61.0)); }
  if (see > fine) { s += 0.13 * admit(fine, see) * noise(2u, d.yzx * fine + vec3f(3.0, 90.0, -47.0)); }
  return clamp(s, 0.0, 1.0);
}

// The mesh is even on the plane of its face and the page on the angle from the
// middle of it. Both are counted from the middle of the page.
fn spotAt(corner_: vec2f) -> Spot {
  let at = (corner_ - square.half_) * square.cell; let T = vec2f(page.along.w, page.across.w); let turn = turned(at / (1.0 + (T + at) * T));
  let step = HALF_PI / page.size; let texel = (turn - page.start) / step; let st = clamp(square.middle + turn / HALF_PI, vec2f(0.0), vec2f(1.0));
  let D = at.x * page.along.xyz + at.y * page.across.xyz; let L0 = page.centre.w; let e = 2.0 * L0 * dot(page.centre.xyz, D) + dot(D, D); let L = sqrt(L0 * L0 + e);
  let p = D / L - page.centre.xyz * (e / (L * (L0 + L))); return Spot(page.centre.xyz + p, p, texel, st);
}

@compute @workgroup_size(8, 8) fn corner(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(square.side))) { return; }
  let spot = spotAt(vec2f(id.xy)); let d = spot.d; let st = spot.st;
  let g = sampleGround(d, spot.p, spot.texel, st); let o = square.first + 2u * (id.y * square.side + id.x);
  let lie = clamp(0.55 * g.crease, -0.8, 0.8) - 0.7 * (1.0 - smoothstep(15.0, 190.0, g.floor_)) * (1.0 - g.wet); var tint = vec4f(0.0);
  if (g.h >= cover.sea) {
    let tall = pow(clamp((g.h - cover.t0) * cover.span, 0.0, 1.0), cover.curve); let moist = moistureOf(d, st, g);
    if (cover.forest > 0.0 && tall < 0.6) {
      if (snowAt(d, g.h) <= 0.28) { tint.x = 0.85 * smoothstep(0.05, 0.3, moist) * smoothstep(0.04, 0.1, tall) * (1.0 - smoothstep(0.4, 0.55, tall)); }
      if (g.h >= cover.sea + 1.5) { tint.w = coverOf(d, g, moist); }
    }
    tint.y = rainforestAt(d, tall, moist); let sward = swardAt(d); tint.z = sward - tint.y * max(0.0, sward - 0.42);
  }
  corners[o] = vec4f(g.h, lie, tint.xy); corners[o + 1u] = vec4f(tint.zw, 0.0, 0.0);
}

// Then the height in the middle of the cells whose two diagonals disagree, for the
// mesh to be folded along the nearer: a few in a hundred, and those in mountains
@compute @workgroup_size(8, 8) fn between(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy + 1u >= vec2u(square.side))) { return; }
  let o = square.first + 2u * (id.y * square.side + id.x); let up = 2u * square.side;
  if (abs(corners[o].x + corners[o + up + 2u].x - corners[o + 2u].x - corners[o + up].x) * 0.5 < square.fold) { return; }
  let spot = spotAt(vec2f(id.xy) + 0.5); let kept = corners[o + 1u].xy;
  corners[o + 1u] = vec4f(kept, sampleGround(spot.d, spot.p, spot.texel, spot.st).h, 1.0);
}
`;
