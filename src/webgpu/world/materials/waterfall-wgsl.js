// The falling water of a waterfall and the mist at its foot (src/waterfalls/).
// The sheets carry for every place the time since the water there went over the
// lip, so whatever is drawn on them is let go at the lip and falls: it draws out
// as it gathers speed, by itself. Bodies of water in a fall come down as heads
// with a tail behind them, large ones made of smaller ones; between them the wet
// rock shows. The mist is marched through the box over the pool.
import { sharedVolume } from './landing-wash-wgsl.js';

export const FALL_LAYOUT = [
  ['uSun', 'vec4f'],      // toward the light, in the axes of the fall; time
  ['uSunE', 'vec4f'],     // light of the sun or moon; how much of all this is to be seen
  ['uSkyE', 'vec4f'],     // light of the sky; metres of water across the lip
  ['uGroundE', 'vec4f'],  // light off the ground; metres it falls
  ['uLit', 'vec4f'],      // how much of the sun reaches it: at the lip, a third and two thirds down, at the foot
  ['uWind', 'vec4f'],     // in the axes of the fall; a number of its own
  ['uFoot', 'vec4f'],     // where it lands: down the river, up, across; and seconds it falls
  ['uBox', 'vec4f'],      // of the mist: half across, up, up the river and down the river from the foot
];
const UNIFORMS = /* wgsl */`
struct FallUniforms {
${FALL_LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}
}
@group(2) @binding(0) var<uniform> U: FallUniforms;
// What has been thrown about among drops has lost some of the blue of the sky
fn pale(c: vec3f) -> vec3f { return mix(c, vec3f(dot(c, vec3f(0.30, 0.59, 0.11))), 0.4); }
fn lit(down: f32) -> f32 {
  let at = saturate(down) * 3.0;
  return mix(mix(mix(U.uLit.x, U.uLit.y, saturate(at)), U.uLit.z, saturate(at - 1.0)), U.uLit.w, saturate(at - 2.0));
}
`;

export const waterfallWGSL = UNIFORMS + /* wgsl */`
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) at: vec3f,
  @location(1) flow: vec4f,   // metres across, seconds since the lip, metres down, metres from the edge of the sheet
  @location(2) look: vec3f,   // how it has struck the rock, speed, which sheet
  @location(3) thin: f32,
}
@vertex fn vs(@location(0) position: vec3f, @location(1) flow: vec4f, @location(2) look: vec4f) -> VOut {
  var out: VOut;
  var at = position;
  let there = object.modelMatrix * vec4f(at, 1.0);
  let away = distance(there.xyz, frame.cameraPosition);
  // Never narrower than a pixel and a half, but the fainter for it
  let pixel = 2.0 * away / (frame.projectionMatrix[1].y * frame.viewport.w);
  let wider = max(1.0, 1.6 * pixel / max(U.uSkyE.w, 1.0));
  at.x = U.uFoot.z + (at.x - U.uFoot.z) * wider;
  // the wind takes what has come loose
  let loose = max(flow.y, 0.0) * max(flow.y, 0.0) * select(0.014, 0.050, look.z > 1.5);
  at.x += U.uWind.x * loose; at.z += max(U.uWind.z, 0.0) * loose;
  let world = object.modelMatrix * vec4f(at, 1.0);
  // What is drawn of the rock is a mesh with metres between its corners, and lies
  // now in front of the true wall and now behind it. The water is drawn where it is,
  // but goes behind the rock only where that is metres nearer.
  let near = min(0.3 * away, 1.6 + 0.004 * away);
  let ahead = world.xyz + normalize(frame.cameraPosition - world.xyz) * near;
  out.position = frame.projectionMatrix * frame.viewMatrix * world;
  let depth = frame.projectionMatrix * frame.viewMatrix * vec4f(ahead, 1.0);
  out.position.z = depth.z / depth.w * out.position.w;
  out.at = at; out.flow = flow; out.look = look.xyz; out.thin = 1.0 / wider;
  return out;
}

fn hash1(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn noise2(p: vec2f) -> f32 {
  let a = floor(p); let v = p - a; let b = v * v * (3.0 - 2.0 * v);
  return mix(mix(hash1(a), hash1(a + vec2f(1.0, 0.0)), b.x), mix(hash1(a + vec2f(0.0, 1.0)), hash1(a + vec2f(1.0, 1.0)), b.x), b.y);
}
fn hash3(p: vec2f) -> vec3f { var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
// Heads of water, each let go at some time and drawn out behind itself: \`wide\`
// metres apart across the fall, one every \`every\` seconds in each place.
fn heads(u: f32, q: f32, wide: f32, every: f32, seed: f32, blur: vec2f) -> f32 {
  let seen = 1.0 - smoothstep(0.4, 1.1, max(blur.x / wide, blur.y / every));
  if (seen <= 0.0) { return 0.36; }
  let x = u / wide; let first = floor(x - 0.5); var sum = 0.0;
  for (var k = 0; k < 2; k++) {
    let c = first + f32(k); let own = hash1(vec2f(c, seed));
    let t = q / (every * (0.75 + 0.6 * own)) + own * 37.0; let n = floor(t); let f = t - n;
    // no two alike: some hardly there, some twice as thick
    let h = hash3(vec2f(c * 1.7 + 0.3, n + seed * 3.1));
    // a blunt point, widest a third of the way up, and lost upward
    let half_ = (0.10 + 0.72 * sqrt(f)) * (0.5 + 1.0 * h.y);
    let off = abs(x - c - 0.5 - 0.9 * (h.x - 0.5) * (1.0 - 0.4 * f)) / half_;
    if (off < 1.0) { let round_ = 1.0 - off * off; sum += round_ * round_ * smoothstep(0.0, 0.10 + 0.26 * h.z, f) * pow(1.0 - f, 0.7 + 1.1 * h.x) * 1.75 * h.z * (0.45 + h.z); }
  }
  return mix(0.36, sum, seen);
}

// What changes slowly across the fall
struct Lie { stray: f32, share: f32, surge: f32, folds: f32 }
fn lies(u0: f32, q: f32, age: f32, down: f32, sheet: f32) -> Lie {
  var o: Lie;
  let seed = U.uWind.w * 61.0 + sheet * 13.7; let broken = smoothstep(0.15, 1.3, age);
  // threads stray to the side the more the longer they have been falling
  o.stray = (0.16 + 0.22 * broken) * smoothstep(0.0, 1.2, age) * (noise2(vec2f(u0 * 0.55 + seed, q * 1.1)) + 0.5 * noise2(vec2f(u0 * 1.6 - seed, q * 2.7)) - 0.75) * 2.0;
  let u = u0 + o.stray;
  // the stones in the lip share it out, and it closes again further down
  let own = U.uWind.w * 61.0; let across = 2.0 * u / max(U.uSkyE.w, 1.0);
  let stones = noise2(vec2f(u * 0.31 + own, 3.0 + 0.03 * q)) * 0.55 + noise2(vec2f(u * 0.95 - own, 7.0 + 0.08 * q)) * 0.45;
  // (a river is deepest in the middle, wherever that is)
  let deep = 1.0 - 0.75 * pow(abs(across - 0.5 * (U.uWind.w - 0.5)), 2.6);
  o.share = smoothstep(0.34 - 0.20 * down, 0.66 - 0.12 * down, stones + 0.30 * (deep - 0.72));
  o.surge = 0.72 + 0.56 * noise2(vec2f(u * 0.22 + seed, q * 0.9));
  // still whole at the lip: long smooth folds
  o.folds = 0.55; if (broken < 1.0) { o.folds += 0.6 * noise2(vec2f(u * 1.4 + seed, q * 0.35)) + 0.25 * noise2(vec2f(u * 4.1, q * 0.7 + seed)); }
  return o;
}

// How much water there is in front of the rock, in no unit
fn water(u0: f32, q: f32, age: f32, down: f32, sheet: f32, hit: f32, blur: vec2f, lie: Lie) -> f32 {
  let seed = U.uWind.w * 61.0 + sheet * 13.7; let broken = smoothstep(0.15, 1.3, age); let u = u0 + lie.stray;
  let big = heads(u, q, 1.9, 0.62, seed + 1.0, blur);
  let middle = heads(u + 0.3, q * 1.02, 0.85, 0.33, seed + 2.0, blur);
  let small = heads(u, q * 0.98, 0.36, 0.17, seed + 3.0, blur);
  let far = max(blur.x, blur.y * 4.0); var lace = 0.5; var drops = 0.5;
  if (far < 0.16) { lace = mix(0.5, noise2(vec2f(u * 7.0, q * 26.0)), 1.0 - smoothstep(0.05, 0.16, far)); }
  if (far < 0.06) { drops = mix(0.5, noise2(vec2f(u * 17.0, q * 71.0)), 1.0 - smoothstep(0.02, 0.06, far)); }
  // what they have lost hangs between them in long fine threads
  let threads = noise2(vec2f(u * 3.4 + seed, q * 1.9)) * noise2(vec2f(u * 9.5 - seed, q * 3.1)) * (1.0 - smoothstep(0.08, 0.3, blur.x));
  let falling = big * 0.80 + middle * 0.58 + small * (0.26 + 0.25 * lace) + 0.75 * threads + 0.10;
  var d = lie.share * lie.surge * mix(lie.folds, falling * 1.25, broken);
  if (sheet > 1.5) { d = lie.share * max(0.0, falling * 1.25 - 0.62 + 0.25 * down) * broken * 1.5; }
  else if (sheet < 0.5) { d = (0.25 + 0.75 * lie.share) * mix(lie.folds * 0.7, 0.28 + 0.5 * middle + 0.35 * small, broken) * (0.62 + hit); }
  // and all of it is drops
  d *= 1.0 + broken * (0.55 * (lace - 0.5) + 0.75 * (drops - 0.5));
  return d * (1.0 + 0.7 * hit);
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let u = in.flow.x; let age = in.flow.y; let q = U.uSun.w - age; let down = saturate(in.flow.z / U.uGroundE.w); let sheet = round(in.look.z); let hit = in.look.x;
  let blur = vec2f(length(vec2f(dpdx(u), dpdy(u))), length(vec2f(dpdx(age), dpdy(age))));
  let S = U.uSun.xyz;
  // frayed at the sides, more and more on the way down: what is left there are single heads
  let ragged = 0.4 + min(4.5, 0.15 * U.uSkyE.w) * smoothstep(0.0, 0.7, down) + 1.2 * f32(sheet > 1.5);
  let fray = noise2(vec2f(u * 0.35 + 3.0, q * 0.45)) * 0.6 + noise2(vec2f(u * 1.1 + 3.0, q * 1.6)) * 0.4;
  let bare = 1.0 - smoothstep(-0.25 * ragged, 0.35 + 0.75 * ragged, in.flow.w - ragged * fray);
  if (bare >= 0.999) { discard; }
  let lie = lies(u, q, age, down, sheet);
  let d = max(0.0, water(u, q, age, down, sheet, hit, blur, lie) - 1.5 * bare) * (1.0 - bare);
  if (d < 0.004) { discard; }
  // it is a body and no card: one more look toward the light tells its lit side from the other
  let reach = max(0.22, 1.2 * blur.x); let aside = select(-1.0, 1.0, S.x > 0.0);
  let beside = water(u + aside * reach, q - 0.02, age, down, sheet, hit, blur, lie);
  let edge = smoothstep(0.0, 0.35, in.flow.w);
  // the river comes to the lip with air in it already (falls.js, RUSH), more in one thread than in the next; between them it goes over clear
  let air = saturate(max(smoothstep(-0.30, 0.80, age + 0.7 * (d - 0.6)), 0.78 * smoothstep(0.30, 0.95, lie.share * lie.folds + 0.25 * (lie.surge - 1.0))) + hit);
  let body = 1.0 - exp(-mix(1.5, 2.9, air) * d);
  var a = body * edge * mix(0.62, 0.97, air);
  a *= smoothstep(-5.5, -0.8, age * mix(1.5, 4.1, 0.5 * sheet));   // out of the river
  a *= 1.0 - smoothstep(0.93, 1.0, down) * 0.65;
  let sun = lit(down);
  let relief = clamp((d - beside * (1.0 - bare)) * 0.9, -0.6, 0.7);
  let N = normalize(vec3f(aside * relief * 1.3, 0.18, 1.0));
  // from in front it is lit like snow; from behind the thin of it glows
  let front = max(dot(N, S), 0.0) * 0.82 + 0.18 * saturate(0.5 + 0.5 * dot(N, S));
  let E = -normalize(in.at - U_eye());
  let through = pow(saturate(dot(-E, S)), 4.0);
  let glow = exp(-1.7 * d) * (0.30 + 1.9 * through) * saturate(0.25 - S.z);
  let depth_ = mix(0.80, 1.0, saturate(0.5 * sheet)) * (0.52 + 0.48 * saturate(d * 0.7));
  let open = mix(0.95, 0.62, down);
  let white = vec3f(0.55, 0.575, 0.585) / 3.14159265 * (U.uSunE.rgb * sun * (front * depth_ + glow) + pale(U.uSkyE.rgb) * open * depth_ * 0.86 + U.uGroundE.rgb * 0.35);
  // clear water: what it lets through is dark, and it gives back some sky
  let shine = pow(saturate(1.0 - abs(dot(N, E))), 4.0);
  let clear = vec3f(0.030, 0.062, 0.055) / 3.14159265 * (U.uSunE.rgb * sun + U.uSkyE.rgb) * 1.6 + U.uSkyE.rgb / 3.14159265 * (0.05 + 0.35 * shine);
  a = saturate(a) * in.thin * U.uSunE.w;
  if (a < 0.004) { discard; }
  return vec4f(mix(clear, white, air) * a, a);
}
fn U_eye() -> vec3f { return (frame.cameraPosition - object.modelMatrix[3].xyz) * mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz); }
`;

export const fallMistWGSL = UNIFORMS + /* wgsl */`
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
@group(3) @binding(0) var halfMinDepthTex: texture_2d<f32>;
struct VOut { @builtin(position) position: vec4f, @location(0) world: vec3f }
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  let at = vec3f(position.x * U.uBox.x, select(-3.0, U.uBox.y, position.y > 0.0), select(-U.uBox.z, U.uBox.w, position.z > 0.0)) + vec3f(U.uFoot.z, U.uFoot.y, U.uFoot.x);
  let world = object.modelMatrix * vec4f(at, 1.0);
  out.world = world.xyz;
  out.position = frame.projectionMatrix * frame.viewMatrix * world;
  return out;
}
struct HalfOut { @location(0) color: vec4f, @location(1) depth: f32 }
const STEPS = 22;

// Spray at \`p\` from the middle of the foot of the fall: how thick it is
fn spray(p: vec3f, lod: f32, fine: bool) -> vec2f {
  let H = U.uGroundE.w; let half_ = 0.5 * U.uSkyE.w; let T = U.uSun.w;
  // the wind leans it over, the higher the more
  let lean = U.uWind.xz * (0.10 + 0.012 * max(p.y, 0.0)) * max(p.y, 0.0) * 0.35;
  let g = vec3f(p.x - lean.x, p.y, p.z - lean.y);
  let out_ = length(vec2f(max(abs(g.x) - 0.8 * half_, 0.0), select(g.z, g.z * 1.6, g.z < 0.0)));
  let long = 0.42 * H + 7.0; let away = out_ / long;
  if (away > 1.9) { return vec2f(0.0); }
  // it is flung out along the water, and stands up as it slows
  let high = 0.05 * H + 1.4 + 0.30 * out_ + 0.10 * H * exp(-away * 3.0);
  let y = max(g.y, 0.0) / high; let under = smoothstep(-3.0, 0.0, g.y);
  let roll = vec3f(g.x * 0.052, (g.y - T * 1.7) * 0.050, (g.z - T * 3.1) * 0.046) * (26.0 / (0.35 * H + 12.0)) + U.uWind.w * vec3f(3.1, 1.7, 5.3);
  let n = textureSampleLevel(uNoise, uWrap, roll, lod);
  var m = vec4f(0.5); if (fine) { m = textureSampleLevel(uNoise, uWrap, roll * 2.9 + vec3f(0.31, -T * 0.021, 0.17), lod + 1.0); }
  let lobe = n.r * 0.45 + n.b * 0.25 + n.g * 0.15 + m.r * 0.15;
  let shape = clamp((1.10 - y * 0.62 - away * 0.62 + (lobe - 0.5) * 1.7) * 0.95, 0.0, 1.0);
  let d = shape * shape * (3.0 - 2.0 * shape) * exp(-y * 1.05) * exp(-away * away * 1.15) * smoothstep(0.0, 0.30, 1.9 - away) * under;
  // boiling where it strikes
  let boil = exp(-out_ * out_ / (0.018 * H * H + 9.0)) * exp(-max(g.y, 0.0) / ((0.060 * H + 1.4) * (0.4 + 1.3 * n.r))) * (0.35 + 1.3 * m.g) * under;
  return vec2f((d * 0.125 + boil * 1.2) * (30.0 / (H + 14.0) + 0.45), lobe);
}
fn bow(x: f32) -> vec3f { let d = (vec3f(x) - vec3f(0.91, 0.5, 0.15)) / vec3f(0.32, 0.37, 0.36); return exp(-d * d) + 0.13 * vec3f(1.0, 0.0, 1.0) * exp(-16.0 * (x - 0.1) * (x - 0.1)); }

fn mist(world: vec3f, opaque: f32) -> HalfOut {
  let axes = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  let foot = vec3f(U.uFoot.z, U.uFoot.y, U.uFoot.x);
  let eye = (frame.cameraPosition - object.modelMatrix[3].xyz) * axes - foot;
  let ray = normalize(world - frame.cameraPosition); let dir = ray * axes;
  let forward = -vec3f(frame.viewMatrix[0].z, frame.viewMatrix[1].z, frame.viewMatrix[2].z);
  let along = dot(ray, forward); let P = frame.projectionMatrix;
  let solid = P[3].z / max(opaque + P[2].z, 1e-9) / along;
  let inv = 1.0 / select(dir, vec3f(1e-5), abs(dir) < vec3f(1e-5));
  let a = (vec3f(-U.uBox.x, -3.0, -U.uBox.z) - eye) * inv; let b = (vec3f(U.uBox.x, U.uBox.y, U.uBox.w) - eye) * inv;
  let near = min(a, b); let last = max(a, b);
  let t0 = max(0.0, max(near.x, max(near.y, near.z))); let t1 = min(solid, min(last.x, min(last.y, last.z)));
  if (t1 <= t0) { discard; }
  let S = U.uSun.xyz; let c = dot(dir, S); let H = U.uGroundE.w;
  // drops throw the light on, and a little of it straight back
  let g = 0.62; let phase = min(0.62 + 0.38 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5), 3.4) + 0.12 * smoothstep(-0.6, -1.0, c);
  let turn = degrees(acos(clamp(-c, -1.0, 1.0)));
  let arc = 0.5 * (bow((turn - 39.6) / 3.0) + 0.10 * bow((54.2 - turn) / 4.0) + vec3f(0.16) * smoothstep(33.0, 40.0, turn) * (1.0 - smoothstep(40.0, 42.0, turn))) * smoothstep(0.0, 0.06, S.y);
  let len = (t1 - t0) / f32(STEPS); let lod = clamp(log2(len * 0.9 + 0.004 * t0), 0.0, 3.0);
  let start = fract(52.9829189 * fract(dot(floor(world.xy * 0.0) + vec2f(0.37, 0.71), vec2f(0.06711056, 0.00583715))));
  var light = vec3f(0.0); var through = 1.0; var depth = 0.0; var weight = 0.0; var before = 0.0;
  for (var i = 0; i < STEPS; i++) {
    let t = t0 + (f32(i) + start) * len; let p = eye + dir * t;
    let s = spray(p, lod, true); let thick = s.x; let stop = exp(-0.5 * (thick + before) * len); before = thick;
    if (stop > 0.9999) { continue; }
    let sun = lit(1.0 - p.y / H);
    let ahead = spray(p + S * (3.0 + 0.05 * H), lod, false); let relief = clamp(0.92 + (s.y - ahead.y) * 2.2, 0.35, 1.6) * mix(1.0, exp(-ahead.x * 7.0), 0.65);
    let here = 0.80 / 3.14159265 * (U.uSunE.rgb * sun * (0.48 * phase * relief + arc * 0.38) + pale(U.uSkyE.rgb) * (0.80 + 0.20 * saturate(2.5 * p.y / H)) + U.uGroundE.rgb * 0.6);
    light += through * (1.0 - stop) * here; depth += through * (1.0 - stop) * t; weight += through * (1.0 - stop);
    through *= stop; if (through < 0.02) { break; }
  }
  if (weight < 2e-3) { discard; }
  let z = depth / weight * along;
  let told = U.uSunE.w * (1.0 - smoothstep(3800.0, 5200.0, length(eye)));   // (index.js leaves it out from there on)
  return HalfOut(vec4f(light, 1.0 - through) * told, P[3].z / z - P[2].z);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f { return mist(in.world, 0.0).color; }
@fragment fn fs_half(in: VOut) -> HalfOut { return mist(in.world, textureLoad(halfMinDepthTex, vec2i(in.position.xy), 0).r); }
`;

export function portWaterfall(material) {
  material.userData.wgslWorld = {
    code: waterfallWGSL, layout: FALL_LAYOUT, uniforms: material.uniforms, attributes: [['position'], ['flow'], ['look']], textures: [],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied' }, castShadow: false,
  };
}
export function portFallMist(material) {
  material.userData.wgslWorld = {
    code: fallMistWGSL, layout: FALL_LAYOUT, uniforms: material.uniforms, attributes: [['position']],
    textures: [{ binding: 1, uniform: 'uNoise', kind: '3d', sampler: { binding: 2 } }],
    phase: 'transparent', halfRes: true, state: { depthTest: false, depthWrite: false, cullMode: 'front', blend: 'premultiplied' }, castShadow: false,
    onCompile(mat, renderer) { mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, mat.uniforms.uNoise.value) } }; },
  };
}
