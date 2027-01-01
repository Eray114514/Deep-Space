// The ground of a frozen world, made here and not photographed: hard blue ice one looks
// some way into, the snow the wind has laid over it, the cracks that opened in it and
// those that healed, and the rock that stands out of it.
//
// Ice that has lain for long is clear, and takes the red out of the light that goes
// through it; what is young or lies on top is white with air. A crack that froze shut
// is a sheet of small bubbles standing in it at a slant: from above a white line, and
// from the side a veil that goes down from it. One that gapes shows its walls, the bluer
// the further down. None runs on for ever and few meet, or they would make it a field of
// dried mud.
//
// Whoever uses it brings BareGround, bareHash, Spot, grain and lumps (bare-ground-wgsl.js) and
// the lattices of the sand (sand-wgsl.js), which the snow is laid on.
import { SNOW_WGSL } from './snow-wgsl.js';
import { ICE_CRACKS_WGSL } from './ice-cracks-wgsl.js';

export const ICE_WGSL = SNOW_WGSL + ICE_CRACKS_WGSL + /* wgsl */`
struct IceIn {
  ground: BareGround, offset: vec3f, px: vec3f, py: vec3f, up: vec3f, sun: vec3f,
  away: f32, texel: f32, steep: f32, drift: f32, high: f32,       // (how high it lies, in metres)
  tilt: vec3f,                                                    // (which way it rises, and steep is how much)
  base: vec3f, rock: vec3f, first: vec3f, second: vec3f,          // the four colours of the world
  at: vec2f, tile: vec2f, chartX: vec3f, chartY: vec3f,           // the chart of the sand and the snow
}
struct IceOut { colour: vec3f, rough: f32, slope: vec3f, sky: f32, sun: f32, spark: f32, wrap: f32, glow: vec3f, hard: f32, rock: f32 }

// A lattice turned by whole numbers and 2^k of the finest texels to a cell, each way its own
fn iceSpot(g: BareGround, m: vec2i, k: vec2i, shift: vec2f) -> Spot {
  var t = g; t.whole = vec2i(g.whole.x * m.x + g.whole.y * m.y, g.whole.y * m.x - g.whole.x * m.y); t.rest = vec2f(g.rest.x * f32(m.x) + g.rest.y * f32(m.y), g.rest.y * f32(m.x) - g.rest.x * f32(m.y)); return spot(t, k, shift);
}
// (as grain(), off the lattice of the sand, which is a third of the work)
fn iceGrain(s: Spot, salt: u32) -> vec3f {
  let f = s.at; let w = f * f * (3.0 - 2.0 * f); let d = 6.0 * f * (1.0 - f); let a = sandChance(s.cell, salt).x; let b = sandChance(s.cell + vec2i(1, 0), salt).x; let c = sandChance(s.cell + vec2i(0, 1), salt).x; let e = sandChance(s.cell + vec2i(1, 1), salt).x;
  return vec3f(mix(mix(a, b, w.x), mix(c, e, w.x), w.y), mix(b - a, e - c, w.y) * d.x, mix(c - a, e - b, w.x) * d.y);
}
// How such clouds rise, across a cell. (Heights on a lattice are level along its lines, and in a low light that is a grid.)
fn iceRough(s: Spot, salt: u32) -> vec2f {
  let f = s.at; let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let v = 30.0 * f * f * (1.0 - f) * (1.0 - f); let ga = sandChance(s.cell, salt).xy - 0.5; let gb = sandChance(s.cell + vec2i(1, 0), salt).xy - 0.5; let gc = sandChance(s.cell + vec2i(0, 1), salt).xy - 0.5; let gd = sandChance(s.cell + vec2i(1, 1), salt).xy - 0.5;
  let a = dot(ga, f); let b = dot(gb, f - vec2f(1.0, 0.0)); let c = dot(gc, f - vec2f(0.0, 1.0)); let d = dot(gd, f - 1.0);
  return 2.0 * (mix(mix(ga, gb, w.x), mix(gc, gd, w.x), w.y) + v * vec2f(mix(b - a, d - c, w.y), mix(c - a, d - b, w.x)));
}
fn iceMist(s: Spot, salt: u32) -> f32 { return iceMurk(s.cell, s.at, -1, salt); }
// One layer of the air that hangs in the ice: the larger its clouds the deeper it lies. (Written out where
// it is used and not looped over, so that each is made for its own size.)
struct IceSee { down: vec2f, foot: f32, texel: f32, salt: u32 }
fn iceHaze(g: BareGround, m: vec2i, k: i32, see: IceSee, was: f32) -> f32 {
  let size = exp2(f32(k)) / length(vec2f(m)) * see.texel; let show = iceShows(size, see.foot); if (show <= 0.0) { return 0.0; }
  let n = see.down * min(0.35 * size, 1.4); return show * (iceMist(iceSpot(g, m, vec2i(k), vec2f(n.x * f32(m.x) + n.y * f32(m.y), n.y * f32(m.x) - n.x * f32(m.y)) + 1.5 * was * exp2(f32(k))), see.salt + u32(k + 8)) - 0.5);
}
// how something rises along such a lattice, back on the ground and by the metre
fn iceTurned(d: vec2f, m: vec2i, k: vec2i, texel: f32) -> vec2f { let e = d / (vec2f(exp2(f32(k.x)), exp2(f32(k.y))) * texel); return vec2f(e.x * f32(m.x) - e.y * f32(m.y), e.x * f32(m.y) + e.y * f32(m.x)); }
fn iceShows(size: f32, foot: f32) -> f32 { return 1.0 - smoothstep(0.28, 0.9, foot / size); }

// Cracks side by side, one to a cell and each with a length of its own. How far off the one
// here is, in metres and to which side; how wide it stands open where it is widest, as a share;
// its number; and how it runs on.
struct IceCrack { off: f32, wide: f32, id: f32, run: f32, lean: f32 }
fn iceCrack(s: Spot, key: i32, across: f32, share: f32, skew: f32) -> IceCrack {
  let h = bareHash(s.cell, key); if (h.x > share) { return IceCrack(1e3, 0.0, 0.0, 0.0, 0.0); }
  let half = 0.26 + 0.24 * h.y; let mid = 0.5 + (0.5 - half) * (2.0 * h.z - 1.0); let u = (s.at.y - mid) / half; if (abs(u) >= 1.0) { return IceCrack(1e3, 0.0, 0.0, 0.0, 0.0); }
  let turn = fract(h.w * 37.3) - 0.5;    // each lies a little its own way, and none quite straight
  // (where fewer of them come it narrows to nothing, and is not cut off)
  return IceCrack((s.at.x - 0.36 - 0.28 * h.w - skew * turn * u - skew * 0.5 * (fract(h.z * 71.9) - 0.5) * (u * u - 0.33)) * across, sqrt(1.0 - u * u) * min((share - h.x) * 9.0, 1.0), fract(h.x * 91.7), u, fract(h.y * 53.1) * 1.6 - 0.8);
}

fn iceBand(h: f32, metres: f32, key: i32) -> f32 { let at = h / metres; let i = i32(floor(at)); let f = at - floor(at); return mix(bareHash(vec2i(i, 7), key).x, bareHash(vec2i(i + 1, 7), key).x, smoothstep(0.15, 0.85, f)); }

// Rock breaks into blocks, each with a face of its own: how that leans, how dark it is, and how far off its nearest edge lies
fn iceBlock(s: Spot, key: i32) -> vec4f {
  var best = 9.0; var next_ = 9.0; var id = vec4f(0.5);
  for (var i = 0; i < 9; i++) { let o = vec2i(i % 3 - 1, i / 3 - 1); let h = bareHash(s.cell + o, key); let d = abs(s.at - vec2f(o) - 0.15 - 0.7 * h.xy); let l = max(d.x, d.y) + 0.35 * min(d.x, d.y); if (l < best) { next_ = best; best = l; id = h; } else if (l < next_) { next_ = l; } }
  return vec4f(fract(id.z * 7.31) - 0.5, fract(id.w * 5.17) - 0.5, id.z, next_ - best);
}

// One set of beds, each so thick: what lies here of two things, out of what it holds at the corners of a stretch of ground and in the bed above
// and below. None is the same all along, so it swells, pinches out and comes again.
fn iceBeds(c: SandCell, h: f32, thick: f32, salt: u32) -> vec2f {
  let at = h / thick; let i = floor(at); let w = c.f * c.f * (3.0 - 2.0 * c.f); var v = array<vec2f, 2>(vec2f(0.0), vec2f(0.0));
  for (var n = 0; n < 2; n++) { let key = salt + 7919u * u32(i32(i) + n + 65536); let one = vec2i(c.wrap); v[n] = mix(mix(sandChance(c.id, key).xz, sandChance((c.id + vec2i(1, 0)) & one, key).xz, w.x), mix(sandChance((c.id + vec2i(0, 1)) & one, key).xz, sandChance((c.id + vec2i(1, 1)) & one, key).xz, w.x), w.y); }
  return mix(v[0], v[1], smoothstep(0.32, 0.68, at - i)) - 0.5;
}
// What a wall of it shows. x: how white it is, 0 to 1; y: how much dirt; z: how rime and small breaks have mottled it. h: how high up;
// span: metres of height to a pixel; side: which way it rises
fn iceYears(at: vec2f, tile: vec2f, h: f32, span: f32, side: vec2f, salt: u32) -> vec3f {
  // (laid out over the ground a wall is drawn out into fur: up a wall these go on by its height as well, along whichever axis it rises most)
  var rime = 0.0; let turned = smoothstep(0.36, 0.64, side.x * side.x / max(dot(side, side), 1e-6));
  for (var j = 0; j < 2; j++) {
    let much = select(1.0 - turned, turned, j == 0); if (much < 0.01) { continue; } let on = at + 0.55 * h * select(vec2f(0.0, sign(side.y)), vec2f(sign(side.x), 0.0), j == 0); var v = 0.0;
    for (var i = 0; i < 4; i++) { let size = array<f32, 4>(1.0733, 0.3795, 0.1664, 0.0557)[i]; let show = 1.0 - smoothstep(0.25, 0.8, 1.4 * span / size); if (show <= 0.0) { break; } let c = sandCell(on + 0.10 * v, tile, array<vec2i, 4>(vec2i(2, 1), vec2i(-1, 3), vec2i(3, -2), vec2i(2, 5))[i], u32(i)); v += show * array<f32, 4>(1.0, 0.75, 0.55, 0.40)[i] * (iceMurk(c.id, c.f, c.wrap, salt + 9u + u32(i)) - 0.5); }
    rime += much * v;
  }
  let m = array<vec2i, 5>(vec2i(0, 1), vec2i(1, 1), vec2i(1, 2), vec2i(3, 1), vec2i(4, 3)); let far_ = array<u32, 5>(3u, 2u, 2u, 1u, 0u); let thick = array<f32, 5>(3.10, 1.13, 0.37, 0.124, 0.041);
  var air = 0.0; var fold = 0.05 * rime; var laid = vec3f(0.0);
  for (var i = 0; i < 5; i++) {
    let show = 1.0 - smoothstep(0.20, 0.75, span / thick[i]); if (show <= 0.0) { break; } let g = i32(1u << far_[i]); let c = sandCell(at, tile, m[i], 0u); let cell = SandCell(c.id >> vec2u(far_[i]), (vec2f(c.id & vec2i(g - 1)) + c.f) / f32(g), c.wrap >> far_[i]);
    let b = iceBeds(cell, h + fold, thick[i], salt + u32(i)); fold += 0.30 * thick[i] * b.y; air += show * array<f32, 5>(0.30, 0.34, 0.42, 0.50, 0.40)[i] * b.x; if (i > 0 && i < 4) { laid[i - 1] = b.y * show; }
  }
  // (thin seams, where the thicker bed they lie in is a dusty one, and only as far as that goes; and rime hides much of all this)
  let plain = smoothstep(0.30, -0.22, rime); let dusty = smoothstep(-0.06, 0.24, laid.x + 0.30 * laid.y); let seam = smoothstep(0.05, 0.24, laid.z + 0.30 * laid.y); return vec3f(saturate(0.5 + air * mix(0.35, 1.25, plain)), dusty * seam * mix(0.25, 1.0, plain), rime);
}

// How stone is broken, on the ground or on the chart of a wall: xy how that rises, z how pale it is
fn iceStone(g: BareGround, bent: vec2f, foot: f32, texel: f32, key: i32) -> vec3f {
  var v = 0.0; var bump = vec2f(0.0); let rag = vec2f(grain(spot(g, vec2i(2), vec2f(0.6, 0.1)), key + 78).x, grain(spot(g, vec2i(1), vec2f(0.2, 0.9)), key + 79).x) - 0.5;
  for (var i = 0; i < 6; i++) { let k = 6 - 2 * i; let size = texel * exp2(f32(k)); let show = iceShows(size * 0.8, foot); if (show <= 0.0) { continue; } let p = lumps(spot(g, vec2i(k), vec2f(0.37, 0.71) * f32(k * k + 3) + min(3.0 * exp2(-f32(k)), 1.5) * rag), key + 70 + i); let r = 1.0 - 2.2 * abs(p.x); v += r * show * 0.20; bump += p.yz * sign(-p.x) * (0.24 * show * (0.4 + 0.6 * f32(i) / 5.0)); }
  // blocks upon blocks, split along the beds and across them
  var joint = 0.0; let mm = array<vec2i, 5>(vec2i(3, 2), vec2i(2, -5), vec2i(1, 3), vec2i(4, -1), vec2i(5, 1)); let kb = array<vec2i, 5>(vec2i(7, 7), vec2i(6, 7), vec2i(3, 2), vec2i(2, 2), vec2i(5, 5));
  for (var i = 0; i < 5; i++) {
    let size = exp2(f32(kb[i].x)) / length(vec2f(mm[i])) * texel; let show = iceShows(size * 0.7, foot); if (show <= 0.0) { continue; }
    let c = iceBlock(iceSpot(g, mm[i], kb[i], vec2f(3.0 * bent.x + 0.34 * rag.x, 2.0 * bent.y + 0.34 * rag.y)), key + 80 + i); bump += c.xy * (0.95 * show); v += (c.z - 0.5) * 0.24 * show; joint = max(joint, (1.0 - smoothstep(0.02, 0.05 + 0.8 * foot / size, c.w)) * show * smoothstep(0.55, 0.95, c.z) * smoothstep(-0.1, 0.3, rag.x + rag.y));
  }
  v -= 0.5 * joint;
  return vec3f(bump, v);
}

const ICE_WIND = vec2i(5, 3);   // the way the wind blows, and the ways the ice has parted
fn iceGround(q: IceIn) -> IceOut {
  var out: IceOut; let g = q.ground; let tone = g.tone; let texel = q.texel; let key = g.face * 64; let here = 1000u + 64u * u32(g.face); let a = length(q.px); let b = length(q.py); let long = max(max(a, b), 1e-4); let foot = pow(max(min(a, b), 1e-4), 0.35) * pow(long, 0.65);
  let ray = normalize(q.offset); let eye = vec3f(dot(ray, g.du), dot(ray, g.dv), -max(-dot(ray, q.up), 0.06)); let sun = vec3f(dot(q.sun, g.du), dot(q.sun, g.dv), dot(q.sun, q.up)); let level = 1.0 - smoothstep(0.30, 0.85, q.steep);
  let light = tone.x; let stain = tone.z; var slope = vec2f(0.0);
  // (where the fourth colour is no blue it is clean frost, and lies on top)
  let clean = 1.0 - smoothstep(0.22, 0.42, 1.0 - min(q.second.r, q.second.b) / max(q.second.b, 0.01)); let blue = tone.w * (1.0 - clean); let frost = tone.w * clean;
  // ---- how deep the snow lies: long drifts with the wind, the small upon the great
  let edge = clamp(0.05 + 0.25 * foot, 0.05, 0.6); var deep = 0.58 - 1.15 * blue - 0.55 * smoothstep(0.35, 0.9, q.steep); var run = vec2f(0.0); var sway = 0.0; var last = 0.0; var swell = 0.5; var strays = vec3f(0.0); var strays2 = vec3f(0.0); var lies = vec2f(0.0);
  for (var i = 0; i < 7; i++) {
    let k = 10 - 2 * i; let size = texel * exp2(f32(k)) / 5.83; let show = iceShows(size * 1.4, foot); if (show <= 0.0) { continue; }
    if (tone.y < 0.001 && (i == 6 || (i == 5 && deep > 0.52))) { break; }   // (only stone asks for the smallest: snow has its threads, and where it lies deep nothing of them shows)
    let much = array<f32, 7>(0.36, 0.32, 0.26, 0.20, 0.15, 0.10, 0.06)[i] * (1.0 - select(0.0, smoothstep(0.38, 0.52, deep), i == 5)); let v = iceGrain(iceSpot(g, ICE_WIND, vec2i(k + 2, k), vec2f(0.0, sway * exp2(f32(k)) * 0.6)), here + 1u + u32(i));
    deep += (v.x - 0.5) * 2.0 * much * show * (1.0 - 0.5 * smoothstep(0.18, 0.55, stain)); let lean = iceTurned(v.yz, ICE_WIND, vec2i(k + 2, k), texel); lies += lean * (much * show);
    // (how far the tongues below stray from the wind: by sizes that go with their own. By the smallest one alone they were cut up into its squares)
    if (i > 1) {
      let stray = vec3f(v.x - 0.5, lean) * show; strays += stray * (select(0.0, 1.2, i == 2) + select(0.0, 0.24, i == 4)); strays2 += stray * select(0.0, 1.2, i == 3);
      let crest = v.x - 0.5; run += lean * (much * show * min(0.5, 0.35 * size) * (0.35 - 1.5 * clamp(crest * 14.0, -1.0, 1.0)));   // (a drift has an edge along its back)
    }
    sway = v.x - 0.5; last = v.x; if (i == 2) { swell = v.x; }
    if (i > 1 && tone.y < 0.001 && deep < -max(edge, 0.08) - array<f32, 7>(1.09, 0.77, 0.51, 0.31, 0.16, 0.06, 0.0)[i]) { break; }   // (none of the smaller ones could bring snow here)
  }
  // The wind undercuts the snow where it meets it, and behind it draws it out in threads: so its edge is short on
  // the one side and long on the other, and thin snow lets through what it lies on.
  let threads = iceShows(0.043 * texel, foot); let lee = 0.5 - 0.5 * dot(lies, vec2f(0.857493, 0.514496)) / (length(lies) + 0.02); let soft = max(edge, mix(0.05, 0.08, lee * lee * (3.0 - 2.0 * lee)) * threads); var thin = deep;
  if (threads > 0.0 && abs(deep) < 0.667 * soft + threads * 0.12 * (0.35 + lee)) {   // (further off they could change nothing)
    let a = iceGrain(iceSpot(g, ICE_WIND, vec2i(2, -2), vec2f(0.0, strays2.x)), here + 9u); thin += (a.x - 0.5) * threads * 0.24 * (0.35 + lee) * (1.0 - smoothstep(0.14, 0.35, abs(deep)));
  }
  var snowy = max(saturate(0.5 + 0.75 * thin / soft), q.drift);
  // (where its own rim is too fine to see it is thin all over)
  slope += run * 0.30 * smoothstep(-0.1, 0.25, deep) * (1.0 - smoothstep(0.5, 1.4, deep));
  // ---- rock, and what lies on its ledges
  var rock = tone.y * mix(0.35, 1.0, smoothstep(0.25, 0.62, q.steep));     // (snow stays where it is not steep)
  if (rock > 0.01) {
    let p = lumps(spot(g, vec2i(5), vec2f(3.1, 1.7)), key + 20).x * iceShows(32.0 * texel, foot); let r = lumps(spot(g, vec2i(3), vec2f(0.4, 5.2)), key + 21).x * iceShows(8.0 * texel, foot); let s = lumps(spot(g, vec2i(1), vec2f(2.4, 0.9)), key + 22).x * iceShows(2.0 * texel, foot); let u = lumps(spot(g, vec2i(-1), vec2f(1.4, 6.9)), key + 23).x * iceShows(0.5 * texel, foot);
    let sure = 0.55 / (1.0 + 6.0 * smoothstep(2.0, 60.0, foot)) ; let w = rock + 0.55 * p + 0.42 * r + 0.30 * s + 0.2 * u - 0.5; rock = mix(rock, smoothstep(-0.10, 0.10, w), iceShows(32.0 * texel, foot));
    snowy *= 1.0 - rock;
  }
  // ---- the ice itself
  var clear = vec3f(0.0); var colour = vec3f(0.0); var rough = 0.30; var sky = 1.0; var lit = 1.0; var glow = vec3f(0.0); let bare = (1.0 - snowy) * (1.0 - rock);
  let hue = mix(vec3f(1.0), q.second / max(dot(q.second, vec3f(0.30, 0.59, 0.11)), 0.02), 0.14); let milk = mix(vec3f(dot(q.base, vec3f(0.30, 0.59, 0.11))), vec3f(0.60, 0.68, 0.72), 0.70);
  let thickBlue = vec3f(0.275, 0.378, 0.415) * hue; let abyss = vec3f(0.036, 0.076, 0.094) * hue; let body = thickBlue;
  if (bare > 0.01) {
    var hard = vec2f(0.0);
    // layers it was laid down in, white with air and clear by turns, tilted and squeezed since
    let bend = iceGrain(spot(g, vec2i(5), vec2f(0.0)), here + 30u); let bend2 = iceGrain(spot(g, vec2i(2), vec2f(0.0)), here + 31u); let warp = vec2f(bend.x - 0.5, bend2.x - 0.5);
    let wall = smoothstep(0.55, 1.05, q.steep + 0.5 * (bend2.x - 0.5) + 0.35 * (swell - 0.5)); let sheerly = wall > 0.99; var bandA = 0.5; var bandB = 0.5;   // (a wall shows other things: iceYears)
    if (!sheerly) { bandA = iceMist(iceSpot(g, vec2i(2, -7), vec2i(4, 9), vec2f(60.0 * warp.x + 12.0 * warp.y, 0.0)), here + 32u); bandB = iceMist(iceSpot(g, vec2i(2, -7), vec2i(2, 8), vec2f(60.0 * warp.x + 12.0 * warp.y, 0.0)), here + 33u); }
    var white = 0.34 + 0.55 * (bandA - 0.5) * iceShows(2.2 * texel, foot) + 0.40 * (bandB - 0.5) * iceShows(0.55 * texel, foot) - 0.35 * (blue - 0.4);
    // where it breaks off, the years lie one on another: bubbly and white, clear and blue, and a few with the dust of a summer in them
    var beds = vec3f(0.5, 0.0, 0.0);
    if (wall > 0.01) { beds = iceYears(q.at, q.tile, q.high + 2.4 * warp.x + 0.8 * warp.y, foot * q.steep, vec2f(dot(q.tilt, q.chartX), dot(q.tilt, q.chartY)), here + 34u); white = mix(white, 0.30, wall); }
    let spanX = vec2f(dot(q.px, g.du), dot(q.px, g.dv)); let spanY = vec2f(dot(q.py, g.du), dot(q.py, g.dv));   // (a crack is as fine as a pixel is across it, however long that lies along it)
    // refracted, one looks more steeply down than one stands
    let bent = eye.xy / 1.31; let down = bent / sqrt(max(1.0 - dot(bent, bent), 0.05)); var gape = 0.0; var walls = vec3f(0.0); var lip = 0.0;
    // ---- healed cracks (ice-cracks-wgsl.js): old and broad ones many paces apart, down to hairs a foot apart, and more of them where it was strained
    var sheets = IceSheets(0.0, 0.0, 0.0); let m = array<vec2i, 4>(vec2i(3, 1), vec2i(-2, 5), vec2i(-1, 3), vec2i(5, -2)); let kk = array<i32, 4>(6, 5, 2, 1); let wide = array<f32, 4>(20.238577, 5.942251, 1.264911, 0.371391); let way = array<vec2f, 4>(vec2f(0.948683, 0.316228), vec2f(-0.371391, 0.928477), vec2f(-0.316228, 0.948683), vec2f(0.928477, -0.371391));
    for (var i = 0; i < 4; i++) {
      let mm = m[i]; let across = wide[i] * texel; let show = iceShows(across * select(0.05, 0.08, i > 1), foot); if (show <= 0.0) { continue; }
      let s = iceSpot(g, mm, vec2i(kk[i], kk[i] + 3), vec2f(warp.x * 0.7 + warp.y * 0.3, warp.y * 2.0) * array<f32, 4>(8.0, 5.656854, 2.0, 1.414214)[i]); let n = way[i];
      let strained = smoothstep(0.30, 0.72, select(bend.x, bend2.x, i > 2)); let had = sheets; let far_ = iceSheets(s.cell, s.at, -1, vec2f(across, 8.0 * across), vec2f(dot(down, n), dot(down, vec2f(-n.y, n.x))), min(0.55 * across, 3.6), mix(0.30, array<f32, 4>(0.90, 0.88, 0.72, 0.42)[i], strained), max(0.75 * (abs(dot(spanX, n)) + abs(dot(spanY, n))), 0.3 * foot), 800u + 8u * u32(i) + 64u * u32(g.face), sheets);
      sheets = IceSheets(mix(had.line, far_.line, show), mix(had.veil, far_.veil, show), far_.low);
    }
    // ---- and those that gape: lens after lens, side by side, blue in the depth
    for (var i = 0; i < 2; i++) {
      let mm = select(vec2i(2, 5), vec2i(3, 4), i == 1); let k = select(6, 3, i == 1); let cells = exp2(f32(k)) / length(vec2f(mm)) * texel; let most = cells * select(0.045, 0.028, i == 1); if (iceShows(cells, foot) <= 0.0) { continue; }
      var c = iceCrack(iceSpot(g, mm, vec2i(k, k + 2), vec2f(warp.x * 12.0 + warp.y * 4.0, 0.0)), key + 50 + i, cells, mix(0.06, 0.42, smoothstep(0.38, 0.66, bend.x)), 0.3); if (c.wide <= 0.0) { continue; }
      // (it tore, and was not cut)
      let tear = vec2i(i32(c.id * 4096.0), i); c.off += cells * (0.070 * iceKink(c.run * 4.3, tear, 850u) + 0.018 * iceKink(c.run * 17.0, tear, 851u) + 0.006 * iceKink(c.run * 71.0, tear, 852u));
      let n = vec2f(f32(mm.x), f32(mm.y)) / length(vec2f(mm)); let half = most * (0.35 + 0.65 * c.id) * c.wide * (0.75 + 0.5 * bend2.x); let soft = max(0.4 * (abs(dot(spanX, n)) + abs(dot(spanY, n))), 0.003); let on = (1.0 - smoothstep(half - soft, half + soft, abs(c.off))) * min(1.0, half / soft);
      let across = dot(eye.xy, n) / -eye.z; let z = max(half - c.off * sign(across), 0.0) / max(abs(across), 0.08); let toSun = dot(sun.xy, n); let shine = 2.0 * half * max(sun.z, 0.0) / max(abs(toSun), 0.05) * step(0.0, -toSun * across);
      let deepest = exp(-z / vec3f(0.35, 1.1, 1.9)); let wall = mix(body * 0.10, vec3f(0.62, 0.83, 0.92), deepest) * (0.03 + 1.25 / (1.0 + 7.0 * z * z / (4.0 * half * half + 1e-6))) * (0.55 + 0.9 * (1.0 - smoothstep(0.7 * shine, shine + 0.02, z)) * step(0.001, shine));
      if (on > gape) { gape = on; walls = wall * mix(1.0, 0.25, 1.0 - exp(-z * 0.5)); } let brow = smoothstep(half + 0.035 * cells, half, abs(c.off)) * (1.0 - on) * c.wide * (0.5 + 1.2 * iceKink(c.run * 9.0, tear, 853u)); lip = max(lip, brow); hard += n * (sign(c.off) * brow * -0.10);
    }
    // ---- the sun has eaten it out in cups, each with a sharp rim
    let cup = iceShows(0.26, foot) * step(0.40, bend.x);
    if (cup > 0.0) {
      let s = spot(g, vec2i(-2), vec2f(0.7 * bend2.y, 0.7 * bend2.z)); var best = 9.0; var next_ = 9.0; var to = vec2f(0.0);
      for (var i = 0; i < 9; i++) { let o = vec2i(i % 3 - 1, i / 3 - 1); let h = sandChance(s.cell + o, here + 60u); let d = s.at - vec2f(o) - 0.15 - 0.7 * h.xy; let l = dot(d, d) * (0.8 + 0.5 * h.z); if (l < best) { next_ = best; best = l; to = d; } else if (l < next_) { next_ = l; } }
      hard += to * (0.09 * cup * smoothstep(0.40, 0.85, bend.x) * smoothstep(0.0, 0.16, next_ - best));
    }
    let pocked = iceShows(0.035, foot); if (pocked > 0.0) { let r = iceRough(iceSpot(g, vec2i(2, 1), vec2i(-4), vec2f(0.0)), here + 61u); hard += vec2f(2.0 * r.x - r.y, r.x + 2.0 * r.y) * (0.010 * pocked); }
    white += 0.22 * lip;
    // how clear it is, layer under layer: clouds of air hang in it at half a pace and at two, and slide under what is above them
    var cloud = 0.0; let into = IceSee(down / texel, foot, texel, here + 40u);
    if (!sheerly) { cloud += 0.42 * iceHaze(g, vec2i(2, 1), 5, into, cloud); cloud += 0.42 * iceHaze(g, vec2i(3, -2), 4, into, cloud); cloud += 0.36 * iceHaze(g, vec2i(1, 4), 2, into, cloud); }
    let wisp = iceHaze(g, vec2i(-3, 4), 1, into, cloud); cloud += 0.26 * wisp; let shred = iceHaze(g, vec2i(5, 2), -1, into, cloud); cloud += 0.24 * shred; if (!sheerly) { cloud += 0.24 * iceHaze(g, vec2i(2, -3), -4, into, cloud); }
    let pure = saturate(0.11 + 0.36 * blue - 0.62 * (white - 0.20) + 0.62 * cloud * (1.0 - wall) + wall * (0.55 - 0.76 * beds.x - 0.30 * beds.z) + 0.09 * (1.0 - iceShows(8.0 * texel, foot)));   // (from afar the clear and the clouded run together, and that is bluer than the middle of the two)
    clear = mix(mix(milk, thickBlue, smoothstep(0.02, 0.70, pure)), abyss, smoothstep(0.56, 0.95, pure) * 0.80);
    // gas in it (ice-cracks-wgsl.js), where one can look some way in
    let near = 1.0 - smoothstep(0.020, 0.060, foot); let rich = 1.45 * near * smoothstep(0.33, 0.50, bend2.x) * smoothstep(0.04, 0.22, pure);
    if (rich >= 0.06) {
      let look = vec2f(dot(ray, q.chartX), dot(ray, q.chartY)) / 1.31; let gas = iceGas(q.at, q.tile, look / sqrt(max(1.0 - dot(look, look), 0.05)), vec2f(wisp, shred), rich, foot, 860u);
      clear = mix(clear, milk, 0.30 * gas.haze); clear = mix(clear, mix(vec3f(0.97, 1.0, 1.0), thickBlue * vec3f(1.15, 1.45, 1.55), 1.0 - exp(-gas.low / 0.07)), gas.seen);
    }
    clear = mix(clear, vec3f(0.74, 0.84, 0.88) * mix(vec3f(1.0), vec3f(0.42, 0.82, 0.95), saturate(0.75 * sheets.low)), sheets.veil); clear = mix(clear, vec3f(0.84, 0.90, 0.93), sheets.line * 0.85 * (1.0 - 0.8 * smoothstep(0.18, 0.45, q.steep))); clear = mix(clear, q.first, stain * 0.75); clear = mix(clear, mix(q.first, vec3f(0.15, 0.145, 0.14), 0.55), 0.62 * wall * beds.y);
    clear = mix(clear, walls, gape); sky = mix(1.0, 0.75, gape * bare); rough = mix(mix(0.10, 0.32, 1.0 - pure), 0.9, gape); glow = clear * (0.30 * (1.0 - gape) * bare);
    rough = max(rough, mix(0.10, 0.72, max(smoothstep(0.03, 0.5, foot), smoothstep(0.20, 0.60, q.steep))));    // (cups and rime too small to be seen spread its glint, and on a slope it is all rime)
    slope = mix(slope, slope - hard, bare); lit = mix(1.0, 0.35, gape * bare);
  }
  // ---- the snow on it
  var white = vec3f(0.0); var snowRough = 0.7; var made = vec2f(0.0); let fell = mix(mix(mix(q.base, vec3f(0.76, 0.79, 0.82), 0.62), mix(q.second, vec3f(0.80, 0.83, 0.86), 0.4), frost), q.first * 1.1, 0.85 * max(stain - 0.16 * (1.0 - smoothstep(0.2, 0.6, stain)), 0.0));
  if (snowy > 0.01) {
    let thick = smoothstep(0.05, 0.6, deep);
    var spotted: SandSpot; spotted.at = q.at; spotted.tile = q.tile; spotted.dx = vec2f(dot(q.px, q.chartX), dot(q.px, q.chartY)) / SAND_TILE; spotted.dy = vec2f(dot(q.py, q.chartX), dot(q.py, q.chartY)) / SAND_TILE; spotted.sun = vec3f(dot(q.sun, q.chartX), dot(q.sun, q.chartY), sun.z); spotted.eye = vec3f(-dot(ray, q.chartX), -dot(ray, q.chartY), -eye.z); spotted.away = q.away;
    white = fell; let close_ = 1.0 - smoothstep(40.0, 110.0, q.away);
    // (under a low sun light that went in comes out on the dark side too: every dimple would else be a black hole)
    // ridges the wind has cut in it, a stride long and a dozen, by the field and not everywhere
    var high = 0.0; var made2 = vec2f(0.0);
    let much = 0.8 * thick * smoothstep(0.38, 0.72, swell); let gnaws = iceShows(0.045 * texel, foot) * smoothstep(0.12, 0.22, much);   // (and none at all where the wind has left it smooth)
    if (gnaws > 0.0) {   // (their flanks are eaten into, in threads)
      let v = iceGrain(iceSpot(g, ICE_WIND, vec2i(2, -1), vec2f(0.0, 2.0 * strays2.x)), here + 8u); let gnawn = vec3f(v.x - 0.5, iceTurned(v.yz, ICE_WIND, vec2i(2, -1), texel)) * gnaws; strays += gnawn * 0.0896; strays2 += gnawn * 0.28;
    }
    for (var i = 0; i < 2; i++) {
      let k = select(vec2i(4, 2), vec2i(6, 4), i == 0); let cells = exp2(f32(k.y)) / 5.83 * texel; let show = iceShows(cells * 0.7, foot); if (show <= 0.0 || much <= 0.08) { continue; }
      let off = select(strays2, strays, i == 0); let s = iceSpot(g, ICE_WIND, k, vec2f(0.0, off.x)); let t = snowTongues(SandCell(s.cell, s.at, 0x7fffffff), 201u + u32(i), much); let tall = cells * 0.16; made2 += (iceTurned(vec2f(min(t.x, 0.9), t.y), ICE_WIND, k, texel) + t.y * off.yz) * (tall * show * smoothstep(0.0, 0.05, t.z) * smoothstep(0.08, 0.30, much));
      // (its nose is blunt, or from the air each would be a black dot, and a row of them a track)
      high = max(high, t.z * show);
    }
    slope += made2 * (snowy / sqrt(1.0 + dot(made2, made2) * 4.9383));   // (no steeper than snow stands)
    if (close_ > 0.0) { let s = snowLaid(spotted, SnowSpot(0.0, thick, fell)); made = s.slope * (close_ * mix(0.62, 1.0, smoothstep(0.12, 0.50, sun.z))); white = mix(white, s.colour, close_); snowRough = mix(0.7, s.rough, close_); out.spark = s.spark * snowy * (1.0 - smoothstep(25.0, 60.0, q.away)) * iceShows(0.05, foot); sky *= mix(1.0, s.sky, snowy * close_); lit *= mix(1.0, s.sun, snowy * close_); }
    white *= mix(vec3f(0.93, 0.97, 1.0), vec3f(1.02, 1.01, 1.0), smoothstep(0.0, 0.5, high)); let under = mix(mix(body, milk, 0.34), clear, smoothstep(0.01, 0.2, bare)); white = mix(under * 0.4 + white * 0.6, white, smoothstep(0.0, 0.25, deep));
  }
  // ---- stone
  var stone = q.rock * 0.8; var onWall = vec3f(0.0);
  if (rock > 0.01) {
    // (laid out over the ground a face would be drawn out into threads: up a wall the chart goes on by the height, along
    // whichever way it runs most, and where it changes over from one to the next both are laid)
    let side = vec2f(dot(q.tilt, g.du), dot(q.tilt, g.dv)); let by = side * side * side * side; let stands = smoothstep(0.15, 0.85, (by.x + by.y) / (1.0 + by.x + by.y)); let turned = smoothstep(0.15, 0.85, by.y / max(by.x + by.y, 1e-6));
    var v = 0.0; var bump = vec2f(0.0); let bent = vec2f(sway, last);
    if (stands < 0.99) { let s = iceStone(g, bent, foot, texel, key); bump = s.xy * (1.0 - stands); v = s.z * (1.0 - stands); }
    if (stands > 0.01) {
      let out_ = normalize(q.up - q.tilt); let rise = normalize(q.up - out_ * dot(q.up, out_)); let long_ = 0.6 * stands * sqrt(1.0 + q.steep * q.steep); var wall = g; let level_ = q.high / texel; wall.whole.y = i32(floor(level_)); wall.rest.y = fract(level_);
      if (turned > 0.01) { wall.whole.x = g.whole.x; wall.rest.x = g.rest.x; let s = iceStone(wall, bent, foot, texel, key); v += s.z * stands * turned; onWall += (normalize(g.du - out_ * dot(g.du, out_)) * s.x + rise * s.y) * (long_ * turned); }
      if (turned < 0.99) { wall.whole.x = g.whole.y; wall.rest.x = g.rest.y; let s = iceStone(wall, bent, foot, texel, key + 7); v += s.z * stands * (1.0 - turned); onWall += (normalize(g.dv - out_ * dot(g.dv, out_)) * s.x + rise * s.y) * (long_ * (1.0 - turned)); }
      onWall *= rock;
    }
    // in beds, some dark and some pale
    let bedding = (iceBand(q.high + 6.0 * sway, 31.0, 95) - 0.5) * (1.0 - smoothstep(5.0, 20.0, foot * q.steep)) + 0.8 * (iceBand(q.high + 3.0 * last, 7.0, 96) - 0.5) * (1.0 - smoothstep(1.2, 4.5, foot * q.steep));
    stone *= clamp(1.0 + v + 0.45 * bedding, 0.40, 1.7) * mix(vec3f(0.95, 1.0, 1.06), vec3f(1.07, 1.0, 0.91), saturate(0.5 + bedding)); slope += bump * rock * vec2f(1.0); rough = mix(rough, 0.85, rock);
  }
  colour = mix(mix(clear, white, snowy), stone, rock);
  out.colour = colour * light; out.rough = mix(mix(rough, snowRough, snowy), 0.88, rock); out.sky = sky; out.sun = lit; out.wrap = 0.35 * bare + 0.12 * snowy; out.glow = glow * light; out.hard = bare; out.rock = rock;
  let laid = made * snowy; let onto = q.chartX * laid.x + q.chartY * laid.y; out.slope = g.du * (slope.x) + g.dv * (slope.y) + onto + onWall; return out;
}
`;
export const ICE_LAB = ICE_WGSL;
