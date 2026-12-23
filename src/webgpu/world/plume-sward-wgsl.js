import { SILK } from '../../vegetation/procgen/plume-grass.js';
import { SWARDS } from '../../vegetation/procgen/meadow.js';

// Silver grass (vegetation/procgen/plume-grass.js) as the planted field and the
// ground beyond it both know it: where it stands, how tall, where it is in head,
// which way it has been laid, and what a hillside of it does with the light.
const vec = (v) => `vec3f(${v.map((x) => x.toFixed(4)).join(', ')})`;
// What the drawn heads need of it (materials/scatter-wgsl.js), and the ground as well
export const SILK_WGSL = /* wgsl */`
// Silk over its colour in full sun, by how nearly one looks into the sun through it.
fn silkThrough(toward: f32) -> f32 {
  let t = saturate(toward); let t2 = t * t;
  return 0.30 + 0.95 * t2 * t + 1.10 * pow(t, 14.0);
}
// Stems and hairs take the sun from the side. Where they lean toward it or away along
// its rays there is less of them for it to fall on: that is what shows how a bank lies.
fn fibreLight(stem: vec3f, sun: vec3f) -> f32 { let along = dot(stem, sun); return 0.34 + 0.86 * (1.0 - along * along) * (1.0 - along * along); }
fn silkHash(x: f32) -> f32 { return fract(sin(x * 12.9898) * 43758.547); }
// A strip of fringe: a thread, and hairs of every length off it to both sides, slanting
// forward. x: across it, -1 to 1; t: along it; pixel: how much of x and of t one spans.
// Returned is how much of the place they cover, a hair by itself where one shows.
fn silkHair(x: f32, t: f32, pixel: vec2f) -> f32 {
  let out = abs(x); var cover = 0.0;
  for (var k = 0; k < 2; k++) {
    let n = select(37.0, 61.0, k == 1); let s = t * n - out * select(2.6, 4.1, k == 1) + select(0.0, 0.5, x > 0.0); let hair = floor(s);
    let long = 0.25 + 0.75 * silkHash(hair + 7.0 * sign(x) + 91.0 * f32(k)); let wide = 0.36 * (1.0 - 0.78 * out / long);
    let soft = max(pixel.y * n + pixel.x * 2.6, 0.02);
    let line = saturate((wide - abs(fract(s) - 0.5)) / soft + 0.5) * min(1.0, 0.5 + wide / soft);
    cover = max(cover, line * (1.0 - smoothstep(long - 0.1 - pixel.x, long + pixel.x, out)));
  }
  let whole = 0.60 * (1.0 - 0.72 * out);   // (what they come to where none can be told from the next)
  return max(mix(cover, whole, smoothstep(0.25, 0.9, pixel.x)), 1.0 - smoothstep(0.05, 0.11 + pixel.x, out));
}
`;
// Part of GROUND_COVER_WGSL, whose noise it goes by. A place is given by its meadowCoords.
export const PLUME_SWARD_WGSL = SILK_WGSL + /* wgsl */`
const SILVER = ${SWARDS.length}u;   // its number among the sorts of grass, after all of SWARDS
const SILK_YOUNG = ${vec(SILK[0])};
const SILK_OLD = ${vec(SILK[1])};
// How much of a place is its own: the deepest of the sward, short of the high ground and of the wet.
fn plumeShare(depth: f32, c: vec3f) -> f32 {
  return smoothstep(0.61, 0.75, depth) * (1.0 - smoothstep(0.35, 0.80, c.z)) * (1.0 - 0.75 * smoothstep(0.5, 1.0, c.y));
}
struct PlumeBank {
  way: vec2f,    // the way it lies, on the level
  lean: f32,     // how far over, 0 upright
  bloom: f32,    // the share of its stems that are in head
  swell: f32,    // its height there, over what it has round about
  open: f32,     // how far a gust gets at it: they cross a hill in patches, not in rows
}
// Whole banks of it lie one way, as wind and rain left them, with lanes in them that
// went over further or stand up. It rises and falls in swells of some ten metres.
fn plumeBank(q: vec4f) -> PlumeBank {
  let bank = meadowNoise(q.xyz + 0.17, vec3u(4, 2, 2)); let lane = meadowNoise(q.xzw + bank * vec3f(0.06, 0.05, -0.08) + 0.83, vec3u(8, 4, 2));
  // No wave of the meadow is longer than 177 m, so that any one lattice comes round again
  // and again and sets the stands in rows, for all to see from the air. Of three it never
  // does: whole-number mixtures of the waves are as seamless, and lie at other angles.
  let r = vec3f(dot(q, vec4f(2.0, 2.0, 1.0, -1.0)), q.x + q.y - q.w, q.x - q.y); let s = vec3f(q.x + 2.0 * q.y - q.w, q.x + q.y, q.x - q.y - q.z);
  let first = meadowNoise(r + bank * vec3f(0.17, -0.12, 0.20) + 0.37, vec3u(4, 2, 2)); let second = meadowNoise(s + first * vec3f(0.20, 0.25, -0.20) + 0.71, vec3u(2, 2, 2));
  let head = 0.54 * (first + second + meadowNoise(q.xyz + second * vec3f(0.12, -0.20, 0.25) + 0.61, vec3u(4, 2, 2))); let swell = meadowNoise(r + 0.43, vec3u(16, 8, 8));
  let a = 0.9 + 5.2 * bank + 2.4 * lane; let lean = saturate(0.34 + 0.95 * bank + 0.95 * lane);
  return PlumeBank(vec2f(cos(a), sin(a)), 0.62 * lean, saturate(0.38 + 1.70 * head + 0.50 * swell), 1.0 + 0.72 * swell - 0.22 * lean, 0.36 * saturate(0.45 + 1.1 * lane + 1.5 * head));
}
// How tall a plant of it is over what was grown: low at the rim of a stand, to the chest in the heart of it.
fn plumeRise(depth: f32) -> f32 { return mix(0.66, 1.20, smoothstep(0.62, 0.90, depth)); }

struct PlumeSeen {
  colour: vec3f,   // of the stand as a whole, for what light falls on it
  glow: vec3f,     // what more comes through its silk, over the sunlight there
  tilt: vec3f,     // of its top, off the ground's normal
}
// A stand from so far that no stem of it shows. eye and sun: the ways there; n: the
// ground's normal; a, b: the level axes of the bank; leaf: the colour of the sward;
// wide: metres of it in a pixel; wave: the wind's (meadowWave), which runs over it as a sheen.
fn plumeSeen(q: vec4f, it: PlumeBank, eye: vec3f, sun: vec3f, n: vec3f, a: vec3f, b: vec3f, leaf: vec3f, wide: f32, wave: f32) -> PlumeSeen {
  let clump = meadowNoise(q.xyz + 0.29, vec3u(64, 32, 32)) * (1.0 - smoothstep(0.9, 5.0, wide));
  // from overhead one looks down between the heads, along the slope one sees little else
  let heads = it.bloom * (1.0 - exp(-0.30 / max(dot(eye, n), 0.04)));
  let way = a * it.way.x + b * it.way.y; let stem = normalize(n + way * it.lean);
  // hollows between the swells and the tussocks lie in the shade of the next one
  let deep = saturate(0.70 + 1.05 * (it.swell - 0.93) + 0.85 * clump); let lit = fibreLight(stem, sun);
  let silk = mix(SILK_YOUNG, SILK_OLD, saturate(0.25 + 0.75 * it.bloom)); let ripe = leaf * vec3f(1.12, 1.02, 0.86);
  var out: PlumeSeen;
  // (a stem that leans shows the sky the side it leans away from)
  out.tilt = -1.1 * (stem - n);
  out.colour = mix(ripe * (0.40 + 0.66 * deep), silk * (0.45 + 0.60 * deep), 0.86 * heads);
  let toward = dot(-eye, sun); let sheen = 1.0 + it.open * wave;
  out.colour *= 1.0 + 0.5 * it.open * wave;
  out.glow = (silk * heads * silkThrough(toward) * lit * sheen + ripe * vec3f(1.25, 1.10, 0.46) * ((1.0 - heads) * (0.12 + 0.95 * pow(saturate(toward), 2.4)))) * (0.17 + 0.40 * deep);
  return out;
}
`;
