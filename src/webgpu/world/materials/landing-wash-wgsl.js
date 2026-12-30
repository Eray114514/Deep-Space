// The cloud the lift jets raise (src/landing-wash.js): a march through the flat
// box over the pad. What there is of it, how high it stands and which part of
// the noise belongs to it all come from a profile over the distance; the noise
// is carried outward with it, so lobes travel and roll instead of flickering.
import * as THREE from 'three';
import { wetBackdrop } from '../../../weather/precipitation.js';
import { resolveGpuTexture } from '../../post/wgsl-pass.js';

const LAYOUT = [
  ['uSpan', 'vec4f'],     // half width, lowest and highest point, time
  ['uSun', 'vec4f'],      // toward the light, in the axes of the pad; seed
  ['uSunE', 'vec4f'],     // light of the sun or moon; 1 without air
  ['uSkyE', 'vec4f'], ['uGroundE', 'vec4f'],   // w of the first: spray over water against dust over land
  ['uDust', 'vec4f'],     // reflectance; reach of the profile
  ['uKind', 'vec4f'],     // roughness of the lobes, lines along the ground, 1 where it is snow
  ['uShipX', 'vec4f'], ['uShipY', 'vec4f'], ['uShipZ', 'vec4f'],   // pad to hull
  ['uLamp', 'vec4f'], ['uGlow', 'vec4f'],
  ['uTintA', 'vec4f'], ['uTintB', 'vec4f'],   // of the pieces: longer than wide; round
];

const UNIFORMS = /* wgsl */`
struct WashUniforms {
${LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}
}
@group(2) @binding(0) var<uniform> U: WashUniforms;
`;

export const landingWashWGSL = UNIFORMS + /* wgsl */`
@group(2) @binding(1) var uRing: texture_2d<f32>;
@group(2) @binding(2) var uGround: texture_2d<f32>;
@group(2) @binding(3) var uNoise: texture_3d<f32>;
@group(2) @binding(4) var uClamp: sampler;
@group(2) @binding(5) var uWrap: sampler;
@group(3) @binding(0) var halfMinDepthTex: texture_2d<f32>;

const TAU = 6.2831853;
const LOOKS = 16;       // along the whole ray, for where the sheet is
const STEPS = 64;       // through it, longer the further off
const PACE = 0.03;
const CLOSE = 13.0;

struct VOut { @builtin(position) position: vec4f, @location(0) world: vec3f }
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  let world = object.modelMatrix * vec4f(position, 1.0);
  out.world = world.xyz;
  out.position = frame.projectionMatrix * frame.viewMatrix * world;
  return out;
}

struct Puff { density: f32, lobe: f32, height: f32, column: f32, at: vec3f, wet: f32 }

fn puff(p: vec3f, lod: f32) -> Puff {
  var o: Puff;
  // two jets under a long hull make a long ring
  let q = vec2f(p.x, p.z * 0.8);
  let a = atan2(q.y, q.x);
  let seed = U.uSun.w;
  let wander = 0.11 * sin(a * 3.0 + seed * 40.0) + 0.07 * sin(a * 5.0 - seed * 70.0 + 1.0) + 0.045 * sin(a * 11.0 + seed * 90.0) + 0.03 * sin(a * 19.0 + seed * 20.0);
  let far = length(q) * (1.0 + wander * (1.0 - 0.8 * U.uSunE.w));
  let ring = textureSampleLevel(uRing, uClamp, vec2f(far / U.uDust.w, 0.5), 0.0);
  if (ring.x < 2e-3) { return o; }
  let under = textureSampleLevel(uGround, uClamp, (p.xz / (2.0 * U.uDust.w) + 0.5) * (32.0 / 33.0) + 0.5 / 33.0, 0.0);
  let ground = under.r;
  let y = (p.y - ground) / ring.y;
  if (y > 1.95) { return o; }
  // the noise repeats a whole number of times around
  let c = vec3f(a / TAU * 8.0, ring.z, (p.y - ground) * 0.062 - ring.w);
  let n = textureSampleLevel(uNoise, uWrap, c, lod);
  let lobe = n.g * 0.5 + n.r * 0.3 + n.a * 0.2;
  let rough = U.uKind.x;
  let top = clamp((1.12 - y + (lobe - 0.52) * 2.4 * rough) * 1.25, 0.0, 1.0);
  let body = top * top * (3.0 - 2.0 * top) * mix(1.0, 0.18 + 2.6 * lobe * lobe, rough);
  // thin fast lines along the ground, before there is a cloud and under it
  let line = smoothstep(0.52, 0.86, n.b * 0.6 + n.a * 0.5) * exp(-max(0.0, p.y - ground) * 2.4) * U.uKind.y;
  o.wet = under.g;
  // (what has come as far as it is followed thins out there: the box has no sides to be seen)
  let column = ring.x * smoothstep(0.002, 0.009, ring.x) * (1.0 - smoothstep(0.80, 0.99, max(abs(p.x), abs(p.z)) / U.uSpan.x));
  o.density = column * (body / ring.y + line * 0.35) * mix(1.0, U.uSkyE.w, o.wet);
  o.lobe = lobe; o.height = max(y, 0.0); o.column = ring.x; o.at = c;
  return o;
}

// Whether a point is in the sheet or within a look's length of it.
fn about(p: vec3f, len: f32) -> bool {
  let r = length(vec2f(p.x, p.z * 0.8)); let reach = 0.2 * r + 0.5 * len;
  let a = textureSampleLevel(uRing, uClamp, vec2f(max(0.0, r - reach) / U.uDust.w, 0.5), 0.0);
  let b = textureSampleLevel(uRing, uClamp, vec2f(r / U.uDust.w, 0.5), 0.0);
  let c = textureSampleLevel(uRing, uClamp, vec2f((r + reach) / U.uDust.w, 0.5), 0.0);
  let ground = textureSampleLevel(uGround, uClamp, (p.xz / (2.0 * U.uDust.w) + 0.5) * (32.0 / 33.0) + 0.5 / 33.0, 0.0).r;
  return max(a.x, max(b.x, c.x)) > 2e-3 && p.y - ground < 1.95 * max(a.y, max(b.y, c.y)) + 0.4 * len;
}

fn inHull(p: vec3f) -> vec3f {
  return vec3f(dot(U.uShipX.xyz, p) + U.uShipX.w, dot(U.uShipY.xyz, p) + U.uShipY.w, dot(U.uShipZ.xyz, p) + U.uShipZ.w);
}

// How much of the sun the hull leaves to a point: its body and its wings as
// two smooth lumps.
fn hullShade(o: vec3f) -> f32 {
  let s = U.uSun.xyz;
  let d = vec3f(dot(U.uShipX.xyz, s), dot(U.uShipY.xyz, s), dot(U.uShipZ.xyz, s));
  var lit = 1.0;
  let bodyO = (o - vec3f(0.0, 1.6, 0.0)) / vec3f(5.2, 2.8, 20.0); let bodyD = d / vec3f(5.2, 2.8, 20.0);
  let wingO = (o - vec3f(0.0, 1.6, 9.0)) / vec3f(17.0, 1.0, 6.5); let wingD = d / vec3f(17.0, 1.0, 6.5);
  let tb = max(0.0, -dot(bodyO, bodyD) / dot(bodyD, bodyD)); let tw = max(0.0, -dot(wingO, wingD) / dot(wingD, wingD));
  lit = min(lit, smoothstep(0.72, 1.12, length(bodyO + bodyD * tb)));
  lit = min(lit, smoothstep(0.70, 1.15, length(wingO + wingD * tw)));
  return lit;
}

fn phase(c: f32) -> f32 {
  // fine dust throws most of the light on; 1 would be even all round
  let g = 0.58;
  let f = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5);
  return min(0.55 + 0.45 * f, 3.6);
}

struct HalfOut { @location(0) color: vec4f, @location(1) depth: f32 }

fn cloud(world: vec3f, opaque: f32) -> HalfOut {
  let axes = mat3x3f(normalize(object.modelMatrix[0].xyz), normalize(object.modelMatrix[1].xyz), normalize(object.modelMatrix[2].xyz));
  let origin = object.modelMatrix[3].xyz - axes[1] * U.uSpan.y;
  let eye = (frame.cameraPosition - origin) * axes;
  let ray = normalize(world - frame.cameraPosition);
  let dir = ray * axes;
  let forward = -vec3f(frame.viewMatrix[0].z, frame.viewMatrix[1].z, frame.viewMatrix[2].z);
  let along = dot(ray, forward);
  // from here to whatever is solid
  let P = frame.projectionMatrix;
  let solid = P[3].z / max(opaque + P[2].z, 1e-9) / along;
  let inv = 1.0 / select(dir, vec3f(1e-5), abs(dir) < vec3f(1e-5));
  let a = (vec3f(-U.uSpan.x, U.uSpan.y, -U.uSpan.x) - eye) * inv;
  let b = (vec3f(U.uSpan.x, U.uSpan.z, U.uSpan.x) - eye) * inv;
  let near = min(a, b); let last = max(a, b);
  let t0 = max(0.0, max(near.x, max(near.y, near.z)));
  let t1 = min(solid, min(last.x, min(last.y, last.z)));
  if (t1 <= t0) { discard; }
  // most of the box is clear air
  let look = (t1 - t0) / f32(LOOKS);
  var enter = t1; var leave = t0;
  for (var i = 0; i <= LOOKS; i++) {
    let t = t0 + f32(i) * look;
    if (about(eye + dir * t, look)) { enter = min(enter, t - look); leave = t + look; }
  }
  enter = max(enter, t0); leave = min(leave, t1);
  if (leave <= enter) { discard; }
  let sun = U.uSun.xyz;
  let shine = phase(dot(dir, sun));
  // light that has bounced from grain to grain comes out paler than it went in
  let dust = pow(U.uDust.rgb, vec3f(0.62)) / 3.14159265;
  // and the paler it is, the deeper light gets into it
  let white = pow(dot(dust, vec3f(0.2126, 0.7152, 0.0722)) * 3.14159265, 2.5);
  let lampAt = vec3f(-dot(vec3f(U.uShipX.x, U.uShipY.x, U.uShipZ.x), vec3f(U.uShipX.w, U.uShipY.w + 1.4, U.uShipZ.w + 5.0)),
    -dot(vec3f(U.uShipX.y, U.uShipY.y, U.uShipZ.y), vec3f(U.uShipX.w, U.uShipY.w + 1.4, U.uShipZ.w + 5.0)),
    -dot(vec3f(U.uShipX.z, U.uShipY.z, U.uShipZ.z), vec3f(U.uShipX.w, U.uShipY.w + 1.4, U.uShipZ.w + 5.0)));
  var light = vec3f(0.0); var through = 1.0; var depth = 0.0; var weight = 0.0;
  // The same distances for every pixel, and each step as thick as the mean of its
  // two ends: what the steps leave to see is smooth, and no screen of dots.
  var k = floor(log(enter / CLOSE + 1.0) / PACE) + 1.0;
  var before = enter; var thick = 0.0; var lit = vec3f(0.0);
  for (var i = 0; i < STEPS; i++) {
    let far = CLOSE * (exp(PACE * k) - 1.0); let done = far >= leave; k += 1.0;
    let t = clamp(far, before, leave); let len = t - before; before = t;
    let p = eye + dir * t;
    let s = puff(p, clamp(log2(PACE * (t + CLOSE) * 0.9), 0.0, 3.0));
    let stop = exp(-0.5 * (s.density + thick) * len); let was = thick; thick = s.density;
    if (s.density < 1e-4 && was < 1e-4) { if (done) { break; } continue; }
    // one more look toward the light gives the lobes their lit and dark sides
    let ahead4 = textureSampleLevel(uNoise, uWrap, s.at + vec3f((sun.x * -p.z + sun.z * p.x) / max(dot(p.xz, p.xz), 9.0) * 0.28, -dot(sun.xz, normalize(p.xz + vec2f(1e-3))) * 0.05, sun.y * 0.085), 0.0);
    let ahead = ahead4.g * 0.5 + ahead4.r * 0.3 + ahead4.a * 0.2;
    let relief = clamp(0.86 + (s.lobe - ahead) * 4.0 * U.uKind.x, 0.15, 1.7);
    let over = s.column * max(0.0, 1.15 - s.height) / max(sun.y, 0.16);
    let pale = mix(white, 0.72, s.wet);
    let sunlight = mix(exp(-over * 1.15) * 0.8 + 0.2 * exp(-over * 0.25), exp(-over * 0.8) * 0.45 + 0.55 * exp(-over * 0.13), pale);
    // Ice takes next to nothing of the light: however thick it is, it is only passed on, and comes out white
    let whiter = max(sunlight, 0.92 / (1.0 + 0.085 * over));
    let h = inHull(p);
    var e0 = U.uSunE.rgb * mix(sunlight, whiter, U.uKind.z) * relief * shine * hullShade(h) * step(-0.02, sun.y);
    let open = clamp(0.35 + 0.65 * s.height, 0.0, 1.0) * exp(-s.column * mix(0.35, 0.08, pale) * max(0.0, 1.0 - s.height));
    e0 += U.uSkyE.rgb * mix(open, max(open, (0.60 + 0.40 * clamp(s.height, 0.0, 1.0)) / (1.0 + 0.06 * s.column)), U.uKind.z) + U.uGroundE.rgb * 0.5 * (1.0 - 0.5 * open);
    let toLamp = lampAt - p; let d2 = dot(toLamp, toLamp);
    e0 += U.uLamp.rgb * U.uLamp.w / (d2 + 3.0) * exp(-sqrt(d2) * s.density * 0.5) * phase(dot(dir, toLamp) / sqrt(d2 + 0.1));
    // the four jets, two a side, light what they stir up
    let jet = vec3f(abs(h.x) - 5.0, h.y + 1.7, abs(h.z - 0.5) - 5.3);
    e0 += U.uGlow.rgb * U.uGlow.w / (dot(jet, jet) + 1.6);
    let here = mix(dust, vec3f(0.28), s.wet) * e0;
    light += through * (1.0 - stop) * select(mix(here, lit, 0.5), here, was < 1e-4); lit = here;
    depth += through * (1.0 - stop) * (t - 0.5 * len); weight += through * (1.0 - stop);
    through *= stop;
    if (through < 0.02) { through = 0.0; break; }
    if (done) { break; }
  }
  if (weight < 2e-3) { discard; }
  // the last of it thins out toward the edge of the box instead of ending there
  let zv = depth / weight * along;
  return HalfOut(vec4f(light, 1.0 - through), P[3].z / zv - P[2].z);
}

@fragment fn fs(in: VOut) -> @location(0) vec4f { return cloud(in.world, 0.0).color; }
@fragment fn fs_half(in: VOut) -> HalfOut {
  return cloud(in.world, textureLoad(halfMinDepthTex, vec2i(in.position.xy), 0).r);
}
`;

// One GPU copy with the cloud pass, its mip chain included: three would build
// the smaller levels of a volume as if it were a stack of layers.
let volume = null;
export function sharedVolume(renderer, texture) {
  if (volume?.of !== texture || volume.on !== renderer) {
    const { wrapS, wrapT, wrapR, minFilter, magFilter, anisotropy } = texture;
    volume = { of: texture, on: renderer, value: { isCloudVolume: true, texture: resolveGpuTexture(renderer, renderer.backend.device, texture, '3d'),
      wrapS, wrapT, wrapR, minFilter, magFilter, anisotropy } };
  }
  return volume.value;
}

export function portLandingWash(material) {
  const clampTo = { binding: 4 }, wrap = { binding: 5 };
  material.userData.wgslWorld = {
    code: landingWashWGSL, layout: LAYOUT, uniforms: material.uniforms, attributes: [['position']],
    textures: [
      { binding: 1, uniform: 'uRing', kind: '2d', sampler: clampTo },
      { binding: 2, uniform: 'uGround', kind: '2d' },
      { binding: 3, uniform: 'uNoise', kind: '3d', sampler: wrap },
    ],
    phase: 'transparent', halfRes: true,
    state: { depthTest: false, depthWrite: false, cullMode: 'front', blend: 'premultiplied' },
    castShadow: false,
    onCompile(mat, renderer) {
      const noise = mat.uniforms.uNoise.value;
      mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, noise) } };
    },
  };
}

const bitsWGSL = UNIFORMS + /* wgsl */`
struct BOut { @builtin(position) position: vec4f, @location(0) uv: vec2f, @location(1) light: vec3f, @location(2) fade: f32 }
@vertex fn vs(@location(0) position: vec3f, @location(1) aAt: vec4f, @location(2) aTurn: vec4f) -> BOut {
  var out: BOut;
  let long = U.uTintA.w; let round = U.uTintB.w;
  let c = cos(aTurn.x); let s = sin(aTurn.x); let d = cos(aTurn.y); let e = sin(aTurn.y);
  // a tumbling blade, or a grain that always shows its face
  let right = mix(vec3f(c, s * e, s * d), vec3f(frame.viewMatrix[0].x, frame.viewMatrix[1].x, frame.viewMatrix[2].x) * mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz), round);
  let above = mix(vec3f(0.0, d, -e), vec3f(frame.viewMatrix[0].y, frame.viewMatrix[1].y, frame.viewMatrix[2].y) * mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz), round);
  let view = frame.viewMatrix * object.modelMatrix * vec4f(aAt.xyz, 1.0);
  // never thinner than most of a pixel, but fainter for it
  let pixel = -2.0 * view.z / (frame.projectionMatrix[1].y * frame.viewport.w);
  let wide = max(aAt.w / long, pixel * 0.8); let tall = max(aAt.w, pixel * 0.8);
  let at = aAt.xyz + (right * position.x * wide + above * position.y * tall) * step(1e-4, aAt.w);
  out.position = frame.projectionMatrix * frame.viewMatrix * object.modelMatrix * vec4f(at, 1.0);
  out.uv = position.xy * 2.0;
  let n = normalize(cross(right, above));
  let facing = mix(abs(dot(n, U.uSun.xyz)), 0.6, round);
  out.light = mix(U.uTintA.rgb, U.uTintB.rgb, aTurn.z) / 3.14159265 * (U.uSunE.rgb * facing * step(-0.02, U.uSun.y) + U.uSkyE.rgb * 0.7 + U.uGroundE.rgb * 0.4);
  out.fade = aTurn.w * clamp(aAt.w / long / wide * 1.25, 0.0, 1.0) * clamp(aAt.w / tall * 1.25, 0.0, 1.0);
  return out;
}
@fragment fn fs(in: BOut) -> @location(0) vec4f {
  let d = dot(in.uv, in.uv);
  let a = in.fade * (1.0 - smoothstep(0.55, 1.0, d));
  if (a < 0.02) { discard; }
  return vec4f(in.light * a, a);
}
`;

export function portLandingBits(material) {
  material.userData.wgslWorld = {
    code: bitsWGSL, layout: LAYOUT, uniforms: material.uniforms, attributes: [['position'], ['aAt'], ['aTurn']], textures: [],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied', decal: true }, castShadow: false,
  };
}

// The jets that carry the ship, from their nozzles down: a small hard core in
// a cyan glow, a short pointed flame, and below it only thin pale vapour and
// the bending of what is seen through the gas.
export const liftJetWGSL = /* wgsl */`
struct JetUniforms { uJet: vec4f, uGnd: vec4f, uLit: vec4f }   // thrust, reach, time, air; ground below the nozzle, daylight
@group(2) @binding(0) var<uniform> U: JetUniforms;
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
@group(2) @binding(3) var uBack: texture_2d<f32>;
struct JOut { @builtin(position) position: vec4f, @location(0) p: vec3f, @location(1) ray: vec3f, @location(2) seed: f32 }
const WIDE = 1.7;
const LONG = 2.1;
const STEPS = 28;
@vertex fn vs(@location(0) position: vec3f, @location(1) aNozzle: vec4f) -> JOut {
  var out: JOut;
  let deep = max(0.3, min(U.uJet.y, U.uGnd.x));
  out.p = position * vec3f(2.0 * WIDE, deep, 2.0 * LONG) - vec3f(0.0, 0.5 * deep, 0.0);
  let world = object.modelMatrix * vec4f(out.p + aNozzle.xyz, 1.0);
  out.ray = (world.xyz - frame.cameraPosition) * mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  out.seed = aNozzle.w;
  out.position = frame.projectionMatrix * frame.viewMatrix * world;
  return out;
}
@fragment fn fs(in: JOut) -> @location(0) vec4f {
  let ray = normalize(in.ray);
  let air = U.uJet.w; let time = U.uJet.z; let seed = in.seed * 0.37;
  // no two nozzles breathe together
  let beat = sin(time * (23.0 + 3.1 * in.seed) + in.seed * 4.0) * sin(time * (7.3 + 0.9 * in.seed) + in.seed);
  let thrust = U.uJet.x * (1.0 + 0.16 * beat);
  let reach = U.uJet.y; let ground = U.uGnd.x; let day = U.uGnd.y;
  let safe = select(ray, vec3f(1e-5), abs(ray) < vec3f(1e-5));
  let deep = max(0.3, min(reach, ground));
  let lo = vec3f(-WIDE, -deep, -LONG); let hi = vec3f(WIDE, 0.0, LONG);
  let ta = (lo - in.p) / safe; let tb = (hi - in.p) / safe;
  let tn = min(ta, tb); let tf = max(ta, tb);
  let t0 = max(0.0, max(tn.x, max(tn.y, tn.z))); let t1 = min(tf.x, min(tf.y, tf.z));
  if (t1 <= t0) { discard; }
  // the flame: a thin point one or two mouths long, with no end to it
  var light = vec3f(0.0);
  let jitter = fract(52.9829189 * fract(dot(in.position.xy, vec2f(0.06711056, 0.00583715)) + time * 7.0));
  let tip = 1.5;
  let fa = (vec3f(-0.5, -tip, -0.7) - in.p) / safe; let fb = (vec3f(0.5, 0.0, 0.7) - in.p) / safe;
  let fn0 = min(fa, fb); let fn1 = max(fa, fb);
  let s0 = max(t0, max(fn0.x, max(fn0.y, fn0.z))); let s1 = min(t1, min(fn1.x, min(fn1.y, fn1.z)));
  if (s1 > s0) {
    let len = (s1 - s0) / 24.0;
    for (var i = 0; i < 24; i++) {
      let q = in.p + ray * (s0 + (f32(i) + jitter) * len);
      let d = max(0.0, -q.y);
      // eddies rolling down with the flow, and fine threads inside them
      let n = textureSampleLevel(uNoise, uWrap, vec3f(q.x * 1.6 + seed, d * 1.1 - time * 9.0, q.z * 1.6 - seed), 0.0);
      let f = textureSampleLevel(uNoise, uWrap, vec3f(q.x * 4.3 - seed, d * 1.7 - time * 15.0, q.z * 4.3 + seed), 0.0);
      let turb = (n.g - 0.5) * 3.4;
      let thread = clamp(0.5 + (f.r - 0.5) * 3.2 + (f.g - 0.5) * 1.6, 0.0, 1.7);
      let long = (0.75 + 0.45 * thrust) * (1.0 + 0.3 * turb + 0.14 * beat);
      let t = d / long;
      let loose = smoothstep(0.02, 0.55, t);
      let r = max(0.0, length(q.xz / (vec2f(0.13, 0.18) * max(0.16, 1.0 - 0.8 * t))) + (turb * 0.35 + (f.b - 0.5) * 1.5) * loose);
      let flame = exp(-r * r * 1.5) * exp(-t * t * 2.0) * (1.0 - smoothstep(0.75, 1.45, t)) * mix(1.0, thread, loose);
      var diamond = exp(-pow((d - 0.27) / 0.055, 2.0)) + 0.5 * exp(-pow((d - 0.61) / 0.07, 2.0));
      diamond *= air * smoothstep(0.5, 1.0, thrust) * exp(-r * r * 2.0);
      let tint = mix(vec3f(0.55, 1.35, 2.1), vec3f(0.08, 0.36, 0.72), smoothstep(0.18, 0.8, t));
      let white = vec3f(4.0, 5.2, 6.2) * exp(-d * d / 0.03 - r * r * 1.2);
      light += ((tint + white) * flame + vec3f(1.1, 2.0, 2.5) * diamond) * len * 2.3;
    }
  }
  // the glow round the mouth, the same from every side; after dark the eye
  // needs less of it
  let off = vec3f(0.0, -0.1, 0.0) - in.p;
  let miss = off - ray * dot(off, ray);
  let m2 = dot(miss * vec3f(1.0, 1.0, 0.75), miss * vec3f(1.0, 1.0, 0.75));
  light += (vec3f(1.6, 3.0, 4.2) * exp(-m2 / 0.0022) + vec3f(0.03, 0.13, 0.24) * exp(-m2 / 0.01)) * mix(0.5, 1.0, day);
  // the mouth: a hard white centre, and the bars of the throat warmed by it
  if (ray.y > 0.001) {
    let th = (-0.02 - in.p.y) / ray.y;
    if (th > 0.0) {
      let at = in.p.xz + ray.xz * th;
      let e = length(at / vec2f(0.34, 0.5));
      let face = smoothstep(0.0, 0.25, ray.y);
      light += vec3f(2.0, 3.6, 5.2) * exp(-e * e * 11.0) * face;
      let bar = 1.0 - smoothstep(0.045, 0.075, abs(fract(at.y / 0.28 + 0.5) - 0.5) * 0.28);
      let inside = (1.0 - smoothstep(0.42, 0.48, abs(at.x))) * (1.0 - smoothstep(0.6, 0.68, abs(at.y)));
      let grain = textureSampleLevel(uNoise, uWrap, vec3f(at * 1.7 + seed, time * 1.3), 0.0).g;
      let warm = exp(-dot(at / vec2f(0.34, 0.5), at / vec2f(0.34, 0.5)) * 1.4) * (0.6 + 0.8 * grain);
      light += vec3f(0.75, 0.11, 0.02) * warm * inside * (0.12 + bar) * face * (1.0 - exp(-e * e * 6.0));
    }
  }
  // by day it is faint; after dark it lights itself
  light *= thrust * mix(0.85, 0.75, day);
  // what the flame leaves behind: gas still glowing for a few metres, and a thin
  // pale vapour, widening and coming apart, seen only by the light that falls on
  // it. It is gone past too fast to be seen as puffs: the eye gets it in streaks.
  var haze = 0.0; var tail = 0.0;
  if (air > 0.5) {
    let len = (t1 - t0) / f32(STEPS);
    for (var i = 0; i < STEPS; i++) {
      let q = in.p + ray * (t0 + (f32(i) + jitter) * len);
      let d = max(0.0, -q.y);
      let spread = 1.0 + 0.5 * d;
      let c = vec3f(q.x * 0.8 / sqrt(spread) + seed, d * 0.085 - time * 5.0, q.z * 0.8 / sqrt(spread) - seed);
      let n = textureSampleLevel(uNoise, uWrap, c, 0.0);
      let f = textureSampleLevel(uNoise, uWrap, vec3f(c.x * 2.9 + 0.37, d * 0.19 - time * 11.0, c.z * 2.9 + 0.61), 0.0);
      let turb = (n.g - 0.5) * 1.7 + (f.r - 0.5) * 1.1;
      let r = length(q.xz / (vec2f(0.2, 0.28) * spread)) + turb * smoothstep(0.3, 2.4, d) * 0.6;
      let wisp = clamp(0.62 + turb * 1.15, 0.05, 1.8);
      let ends = 1.0 - smoothstep(0.45, 1.0, d / deep);
      haze += exp(-r * r * 1.3) * wisp * smoothstep(0.6, 2.8, d) * exp(-d * 0.16) / spread * ends * len;
      let hot = length(q.xz / (vec2f(0.13, 0.19) * (1.0 + 0.16 * d))) + turb * smoothstep(0.4, 2.0, d) * 0.5;
      tail += exp(-hot * hot * 1.6) * (0.45 + wisp) * smoothstep(0.35, 1.1, d) * exp(-max(d - 1.0, 0.0) * 0.95) * ends * len;
    }
  }
  light += vec3f(0.05, 0.22, 0.46) * tail * thrust * thrust * mix(1.5, 1.0, day);
  let veil = (1.0 - exp(-haze * 1.25 * thrust)) * 0.6;
  light += U.uLit.rgb * 1.35 * veil;
  // hot gas bends the view: nearest pass of the ray to the axis of the jet
  var bent = vec3f(0.0); var cover = 0.0;
  let flat2 = dot(ray.xz, ray.xz);
  let size = textureDimensions(uBack);
  if (air > 0.5 && flat2 > 0.02 && size.x > 1u) {
    let th = -dot(in.p.xz, ray.xz) / flat2;
    let q = in.p + ray * th;
    let d = -q.y;
    let run = max(0.6, min(reach, ground));
    let wide = vec2f(0.36, 0.54) * (1.0 + 0.3 * max(d, 0.0));
    var m = exp(-dot(q.xz / wide, q.xz / wide)) * smoothstep(0.05, 0.6, d) * (1.0 - smoothstep(0.55, 1.0, d / run));
    // the copy behind knows nothing of the hull: leave it alone where it stands behind the jet
    if (ray.y > 0.0) { m *= smoothstep(5.0, 9.0, max(d, 0.0) / ray.y * sqrt(flat2)); }
    if (m > 0.01) {
      let c = vec3f(q.x * 1.1 + seed, q.y * 1.1 + time * 5.5, q.z * 1.1);
      let a = textureSampleLevel(uNoise, uWrap, c, 0.0);
      let b = textureSampleLevel(uNoise, uWrap, c * 2.1 + vec3f(0.5, time * 4.0, 0.2), 0.0);
      let push = vec2f(a.g - 0.5 + (b.r - 0.5) * 0.8, b.g - 0.5 + (a.r - 0.5) * 0.8);
      let pixels = f32(size.y) * 0.017 * thrust * m / (1.0 + 0.03 * max(th, 0.0));
      let at = clamp(vec2i(in.position.xy + push * pixels), vec2i(0), vec2i(size) - 1);
      cover = smoothstep(0.01, 0.12, m);
      bent = textureLoad(uBack, at, 0).rgb;
    }
  }
  return vec4f(light + bent * cover * (1.0 - veil), 1.0 - (1.0 - cover) * (1.0 - veil));
}
`;

export function portLiftJets(material) {
  material.userData.wgslWorld = {
    code: liftJetWGSL, layout: [['uJet', 'vec4f'], ['uGnd', 'vec4f'], ['uLit', 'vec4f']], uniforms: material.uniforms, attributes: [['position'], ['aNozzle']],
    textures: [{ binding: 1, uniform: 'uNoise', kind: '3d', sampler: { binding: 2 } }, { binding: 3, uniform: 'uBack' }],
    // A decal: the box is wider than the flame, and the ground seen through its clear
    // part must keep its record, by which the air and the clouds light it.
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'back', blend: 'premultiplied', decal: true }, castShadow: false,
    onCompile(mat, renderer) {
      const noise = mat.uniforms.uNoise.value;
      const none = new THREE.DataTexture(new Uint8Array(4), 1, 1); none.needsUpdate = true;
      mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, noise) },
        uBack: { get value() { return wetBackdrop.value ?? none; } } };
    },
  };
}
