import { materialBudget } from '../material-budget.js';
// The water that somebody moves (water-ripples.js), as whatever draws water reads it.
//
// Both windows lie in the plane of water-bodies.js: its two axes, and where on it the
// place lies that the material measures from.
import { Vector4 } from 'three';
import { RIPPLE_CELLS, RIPPLE_SIZES, waterRipples } from '../water-ripples.js';
import { waterBodies } from '../../../water-bodies.js';
import { seaWaves } from '../sea-waves.js';
import { BENDS, NET_LENSES, NET_TILE, seaLight } from '../sea-light.js';

export const STIR_LAYOUT = [
  // The two axes, planet-local, and where on the wrapped plane the origin of the material lies
  ['uStirE', 'vec4f'], ['uStirN', 'vec4f'],
  // The middles of the fine and of the wide window, from that origin
  ['uStirAt', 'vec4f'],
  // How much there is to see of either, how far they are the same, and whether it is water of the land
  ['uStirOn', 'vec4f'],
  // How far what floats on it has gone with the stream
  ['uStirRun', 'vec4f'],
  // The short waves of the sea and the net of light under them: its two axes and where on its tile that origin lies; whether they are there
  ['uSeaNetE', 'vec4f'], ['uSeaNetN', 'vec4f'], ['uSeaNetOn', 'vec4f'],
];
export const stirTexture = (binding) => ({ binding, uniform: 'uStir', kind: '2d-array' });

const [FINE, WIDE] = RIPPLE_SIZES.map((size) => size.toFixed(3));
/** sampler: one that repeats, borrowed from another picture of the same material. */
export const stirWGSL = (sampler) => /* wgsl */`
fn stirWindow(off: vec2f, size: f32) -> f32 { return 1.0 - smoothstep(0.34, 0.47, max(abs(off.x), abs(off.y)) / size); }
fn stirPlane(rel: vec3f) -> vec2f { return vec2f(dot(rel, U.uStirE.xyz), dot(rel, U.uStirN.xyz)); }
// Metres that the water stands higher there, over a cell so wide
fn stirLift(rel: vec3f, cell: f32) -> f32 {
  let p = stirPlane(rel); let at = p + vec2f(U.uStirE.w, U.uStirN.w); let lod = log2(max(cell, 0.001) * ${RIPPLE_CELLS}.0);
  let near = U.uStirOn.x * stirWindow(p - U.uStirAt.xy, ${FINE}); let wide = U.uStirOn.y * stirWindow(p - U.uStirAt.zw, ${WIDE}) * (1.0 - near * U.uStirOn.z);
  var h = 0.0;
  if (near > 0.0) { h += near * textureSampleLevel(uStir, ${sampler}, at / ${FINE}, 0, max(0.0, lod - log2(${FINE}))).x; }
  if (wide > 0.0) { h += wide * textureSampleLevel(uStir, ${sampler}, at / ${WIDE}, 1, max(0.0, lod - log2(${WIDE}))).x; }
  return h;
}
struct Stirred { rise: f32, lean: vec2f, white: f32, at: vec2f, dx: vec2f, dy: vec2f }
// The same at a pixel, with how it leans along the two axes and how white it is; ax, ay: the way to the next pixels
fn stirAt(rel: vec3f, ax: vec3f, ay: vec3f) -> Stirred {
  let p = stirPlane(rel); var out = Stirred(0.0, vec2f(0.0), 0.0, p + vec2f(U.uStirE.w, U.uStirN.w), stirPlane(ax), stirPlane(ay));
  let near = U.uStirOn.x * stirWindow(p - U.uStirAt.xy, ${FINE}); let wide = U.uStirOn.y * stirWindow(p - U.uStirAt.zw, ${WIDE}) * (1.0 - near * U.uStirOn.z);
  var sum = vec4f(0.0);
  if (near > 0.0) { sum += near * textureSampleGrad(uStir, ${sampler}, out.at / ${FINE}, 0, out.dx / ${FINE}, out.dy / ${FINE}); }
  if (wide > 0.0) { sum += wide * textureSampleGrad(uStir, ${sampler}, out.at / ${WIDE}, 1, out.dx / ${WIDE}, out.dy / ${WIDE}); }
  out.rise = sum.x; out.lean = sum.yz; out.white = saturate(sum.w); return out;
}
`;

export const FROTH_WGSL = /* wgsl */`
fn stirHash(p: vec2f) -> vec2f { var q = fract(p.xyx * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
// How far it is to the wall between two bubbles. The holes are round: where three of them meet the froth is
// thick, and between two it is a thread
fn stirCells(p: vec2f, round_: f32) -> f32 {
  let c = floor(p); let f = p - c; var a = 9.0; var b = 9.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let o = vec2f(f32(x), f32(y)); let at = c + o; let d = o + stirHash(at - round_ * floor(at / round_)) - f; let m = dot(d, d);
    if (m < a) { b = a; a = m; } else if (m < b) { b = m; }
  } }
  let c0 = sqrt(a); return mix(sqrt(b) - c0, max(0.0, 1.04 - 1.42 * c0), 0.45);
}
fn stirLumps(p: vec2f, round_: f32) -> vec2f {
  let c = floor(p); let f = p - c; let w = f * f * (3.0 - 2.0 * f); let d = c + 1.0; let a = c - round_ * floor(c / round_); let b = d - round_ * floor(d / round_);
  return mix(mix(stirHash(a), stirHash(vec2f(b.x, a.y)), w.x), mix(stirHash(vec2f(a.x, b.y)), stirHash(b), w.x), w.y);
}
// Froth: a web of bubbles that closes where it lies thick and comes apart as it dies. at: on a plane that begins
// again after round_ metres; size: metres to the next pixel. x: how much of the water it hides, y: how it stands
// up over it
fn laidFroth(at: vec2f, white: f32, size: f32, round_: f32) -> vec2f {
  if (white < 0.012) { return vec2f(0.0); }
  let n = 2.0 * round(round_ / 0.72); let p = at * (n / round_); let near = smoothstep(0.0, 0.2, white);
  let k0 = 1.0 - smoothstep(0.25, 0.8, size); let k1 = 1.0 - smoothstep(0.08, 0.25, size); let k2 = 1.0 - smoothstep(0.020, 0.065, size); let k3 = 1.0 - smoothstep(0.005, 0.017, size);
  // It gathers in rafts and strings, and no two holes in it are of a size
  // (what little is left of it is a film one sees the water through)
  var thick = white * 1.15; var bent = p;
  if (k0 > 0.0) {
    let a = stirLumps(p * 0.5, n * 0.5); let b = stirLumps(p * 2.0 + 0.9 * a, n * 2.0); bent += 0.9 * (a - 0.5) + 0.34 * (b - 0.5);
    thick += k0 * near * (0.95 * (0.62 * a.x + 0.38 * b.y - 0.52));
  }
  if (k1 > 0.0) { thick += k1 * near * 0.40 * (0.27 - stirCells(bent * 1.0, n)); }
  if (k2 > 0.0) { thick += k2 * near * 0.62 * (0.27 - stirCells(bent * 3.0, n * 3.0)); }
  if (k3 > 0.0) { thick += k3 * near * 0.46 * (0.27 - stirCells(bent * 11.0, n * 11.0)); }
  let soft = mix(0.45, 0.17, k1); return vec2f(smoothstep(0.42 - soft, 0.42 + soft, thick) * smoothstep(0.012, 0.09, white) * (0.16 + 0.84 * smoothstep(0.06, 0.46, white)), thick);
}
// On fresh water it holds together badly: small bubbles in little rafts, no web, soon gone
fn freshFroth(at: vec2f, white: f32, size: f32, round_: f32) -> vec2f {
  if (white < 0.012) { return vec2f(0.0); }
  let n = 2.0 * round(round_ / 0.36); let p = at * (n / round_);
  let a = stirLumps(p * 0.5, n * 0.5); let b = stirLumps(p * 2.0 + 0.7 * a, n * 2.0); let c = stirLumps(p * 7.0 + 0.8 * b, n * 7.0);
  let bent = p + 0.8 * (a - 0.5) + 0.3 * (b - 0.5) + 0.08 * (c - 0.5);
  let raft = smoothstep(0.50, 0.78, white * 0.95 + 0.62 * (0.50 * a.x + 0.30 * b.y + 0.20 * c.x));
  // (how full of bubbles a raft is; each is a rim about a clear middle)
  let k = 1.0 - smoothstep(0.002, 0.007, size); let rim = 1.0 - smoothstep(0.04, 0.42, stirCells(bent * 15.0 + 0.7 * (c - 0.5), n * 15.0));
  let film = mix(mix(0.50, 0.24 + 0.76 * rim, k), 0.96 - 0.2 * k * (1.0 - rim), smoothstep(0.45, 1.05, white)); let thick = raft * film * smoothstep(0.0, 0.25, white);
  return vec2f(0.85 * thick, 0.3 + 0.7 * raft * film);
}
// ... and with the sun on it: z is how much it lies toward it, about one. sun: along the plane
fn litFroth(at: vec2f, white: f32, size: f32, round_: f32, sun: vec2f) -> vec3f {
  let here = laidFroth(at, white, size, round_); if (here.x < 0.01 || size > 0.05) { return vec3f(here, 1.0); }
  let step_ = max(0.014, 1.5 * size); let next = laidFroth(at + sun * step_, white, size, round_);
  return vec3f(here, clamp(0.94 + 1.1 * (here.y - next.y) * (1.0 - smoothstep(0.02, 0.05, size)), 0.52, 1.30));
}
`;

// A device that takes no more pictures at a time than it must goes without
const NONE = /* wgsl */`
fn stirLift(rel: vec3f, cell: f32) -> f32 { return 0.0; }
struct Stirred { rise: f32, lean: vec2f, white: f32, at: vec2f, dx: vec2f, dy: vec2f }
fn stirAt(rel: vec3f, ax: vec3f, ay: vec3f) -> Stirred { return Stirred(0.0, vec2f(0.0), 0.0, vec2f(0.0), vec2f(0.0), vec2f(0.0)); }
`;
export function fitStir(desc, device, sampler) {
  if (device.limits.maxSampledTexturesPerShaderStage > 16) return;
  desc.textures = desc.textures.filter(({ uniform }) => uniform !== 'uStir');
  desc.code = desc.code.replace(stirWGSL(sampler), NONE).replace(/@group\(2\) @binding\(\d+\) var uStir: [^\n]*\n?/, '');
}

/** Whether a material of this device has room for the pictures of the water. */
export const stirs = (device) => device.limits.maxSampledTexturesPerShaderStage > 16;
const LIT = 70;                                          // metres over the sea from where on the net is no longer made
/** The light under the sea, once the sea has moved (sea-waves.js). */
export function lightSea(device, sea, height) { if (!materialBudget.compactWater && height < LIT && height > -30 && stirs(device)) seaLight(device).step(sea); }

/** origin: where the material measures from now, planet-local. */
export function stirUniforms(planet, origin, device) {
  const vectors = Object.fromEntries(['uStirE', 'uStirN', 'uStirAt', 'uStirOn', 'uStirRun', 'uSeaNetE', 'uSeaNetN', 'uSeaNetOn'].map((name) => [name, { value: new Vector4() }]));
  const [e, n, at, on, run, netE, netN, netOn] = Object.values(vectors).map(({ value }) => value), part = (x) => x - Math.floor(x);
  return {
    /** Once a frame, before any of them is read. */
    update() {
      if (waterBodies.planet === planet && waterBodies.live) { waterBodies.seenFrom(origin(), e, n, at, on, run); on.w = waterBodies.river ? 1 : 0; }
      else on.set(0, 0, 0, 0);
      const sea = seaWaves(device), from = origin();
      if (materialBudget.compactWater || !stirs(device) || sea.planet !== planet || !(sea.strength > 0) || !seaLight(device).ready || sea.foot.distanceToSquared(from) > (LIT * 3) ** 2) { netOn.set(0, 0, 0, 0); return; }
      const { along, across, foot, phase } = sea, x = from.x - foot.x, y = from.y - foot.y, z = from.z - foot.z;
      netE.set(along.x, along.y, along.z, part(phase[2][0] + (x * along.x + y * along.y + z * along.z) / NET_TILE));
      netN.set(across.x, across.y, across.z, part(phase[2][1] + (x * across.x + y * across.y + z * across.z) / NET_TILE));
      netOn.set(1, 0, 0, 0);
    },
    uniforms: { ...vectors, uStir: { get value() { return waterRipples(device).map; } } },
  };
}

/** How the bed of the sea is seen through its waves, and what they do to the sun on it. */
export const seabedWGSL = (sampler) => /* wgsl */`
var<private> gSeaNet: f32 = 1.0;                 // the sun that comes to a place on the bed, of what goes in over it
var<private> gSeaNetK: f32 = 0.0;
var<private> gSeaBent: vec3f = vec3f(0.0);       // from where the sun seems to come in for it, off the place itself
fn seaNetPlane(p: vec3f) -> vec2f { return vec2f(dot(p, U.uSeaNetE.xyz), dot(p, U.uSeaNetN.xyz)) * ${(1 / NET_TILE).toFixed(8)}; }
fn seaNetAt(p: vec2f, dx: vec2f, dy: vec2f, lens: f32) -> f32 {
  let s = textureSampleGrad(uStir, ${sampler}, p, 3, dx, dy); let at = log(max(lens, 1e-5) * ${(1 / NET_LENSES[0]).toFixed(4)}) * ${((NET_LENSES.length - 1) / Math.log(NET_LENSES.at(-1) / NET_LENSES[0])).toFixed(5)};
  if (at < 0.0) { return mix(1.0, s.x, saturate(lens * ${(1 / NET_LENSES[0]).toFixed(4)})); }
  if (at < 1.0) { return mix(s.x, s.y, at); } if (at < 2.0) { return mix(s.y, s.z, at - 1.0); } return mix(s.z, s.w, min(at - 2.0, 1.0));
}
fn stirLean(at: vec2f, level: f32) -> vec2f { return textureSampleLevel(uStir, ${sampler}, at / ${FINE}, 0, level).yz; }
// place: from the eye, planet-local, with the way to the next pixels; depth: metres of water over it
fn seabedSeen(place: vec3f, px: vec3f, py: vec3f, depth: f32) {
  let far_ = length(place); let k = U.uSeaNetOn.x * (1.0 - smoothstep(45.0, 100.0, far_)); if (k <= 0.0 || depth <= 0.0) { return; }
  let up = normalize(vLocalPos); let eye = -place / max(far_, 0.01); let rise = dot(eye, up); let d = min(depth, 6.0);
  let dx = seaNetPlane(px); let dy = seaNetPlane(py); let home = vec2f(U.uSeaNetE.w, U.uSeaNetN.w); let stirred = U.uStirOn.x > 0.0 && U.uStirOn.w < 0.5;
  if (rise > 0.02) {
    // A sight goes under where it meets the surface and is turned there by the waves of that place
    // (waves much shorter than the water is deep fold the picture many times over, and what is left of it is a blur)
    let grow = max(1.0, 0.10 * d / max(max(length(px), length(py)), 1e-4));
    let over = place + eye * (d / max(rise, 0.12)); let s = textureSampleGrad(uStir, ${sampler}, seaNetPlane(over) + home, 2, dx * grow, dy * grow).xy; var lean = U.uSeaNetE.xyz * s.x + U.uSeaNetN.xyz * s.y;
    if (stirred) { let w = stirAt(over, px * grow, py * grow).lean; lean += U.uStirE.xyz * w.x + U.uStirN.xyz * w.y; }
    let steep = sqrt(1.0 - 0.5625 * (1.0 - rise * rise)); lean -= up * dot(lean, up); lean *= min(1.0, 0.7 / max(length(lean), 0.01));
    gSink = -lean * ((steep - 0.75 * rise) / steep * d * k);
  }
  let low = dot(up, U.uCanopySun); if (low < 0.03) { return; }
  let level = U.uCanopySun - up * low; let entry = level * (0.75 / sqrt(1.0 - 0.5625 * (1.0 - low * low)));
  let from_ = place + gSink + entry * d; let p = seaNetPlane(from_) + home; let lens = ${BENDS} * d / sqrt(1.0 - 0.5625 * (1.0 - low * low));
  var net = seaNetAt(p, dx, dy, lens); let s = textureSampleGrad(uStir, ${sampler}, p, 2, dx, dy).xy; var lean = U.uSeaNetE.xyz * s.x + U.uSeaNetN.xyz * s.y;
  if (stirred) {
    let q = stirPlane(from_); let near = U.uStirOn.x * stirWindow(q - U.uStirAt.xy, ${FINE}) * (1.0 - smoothstep(12.0, 24.0, far_));
    if (near > 0.0) {
      let at = q + vec2f(U.uStirE.w, U.uStirN.w); let e = vec2f(max(${(1.5 * RIPPLE_SIZES[0] / RIPPLE_CELLS).toFixed(5)}, 0.08 * d), 0.0); let v = log2(e.x * ${(RIPPLE_CELLS / RIPPLE_SIZES[0] / 1.5).toFixed(5)});
      let l = stirLean(at - e, v); let r = stirLean(at + e, v); let b = stirLean(at - e.yx, v); let t = stirLean(at + e.yx, v);
      let xx = (r.x - l.x) / (2.0 * e.x); let yy = (t.y - b.y) / (2.0 * e.x); let xy = (t.x - b.x) / (2.0 * e.x); let j = (1.0 + lens * xx) * (1.0 + lens * yy) - lens * lens * xy * xy;
      net *= mix(1.0, clamp(1.0 / max(abs(j), 0.2), 0.4, 4.0), near); let mid = 0.25 * (l + r + b + t); lean += (U.uStirE.xyz * mid.x + U.uStirN.xyz * mid.y) * near;
    }
  }
  gSeaNetK = k; gSeaNet = mix(1.0, net, k * exp(-0.09 * depth));
  gSeaBent = ((entry - level / max(low, 0.25)) + (lean - up * dot(lean, up)) * ${BENDS}) * (d * k);
}
`;
