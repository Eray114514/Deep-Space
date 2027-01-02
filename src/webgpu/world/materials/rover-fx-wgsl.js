// What ARGALI raises from the ground (src/rover/dust.js) and the light that
// marks where it will be set down (src/rover/marker.js).
import { sharedVolume } from './landing-wash-wgsl.js';
import { shadeBody } from '../../../rover/shade.js';

export const dustWGSL = /* wgsl */`
struct DustUniforms { uSun: vec4f, uKey: vec4f, uSky: vec4f, uRise: vec4f }   // (w: air to hang in; how much of a low sun gets through to the near side); how the ground climbs along its x and z
@group(2) @binding(0) var<uniform> U: DustUniforms;
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
struct DOut { @builtin(position) position: vec4f, @location(0) uv: vec2f, @location(1) look: vec4f, @location(2) above: vec2f, @location(3) near: f32, @location(4) @interpolate(flat) tint: vec3f, @location(5) lamp: vec3f, @location(6) lampWay: vec3f }
struct Lamplight { light: vec3f, way: vec3f }
/** What every lamp about gives it, and which way most of that comes from; in view axes. Lamps fall off as they do
 * on the ground it came from (getPointLightInfo), so at night it is no darker than what it is seen against. */
fn lampsOn(p: vec3f, up: vec3f) -> Lamplight {
  var all = Lamplight(vec3f(0.0), vec3f(0.0));
  for (var i = 0u; i < lights.numPointLights; i++) {
    let L = lights.pointLights[i]; let to = L.position - p; let d = max(length(to), 0.001); let way = to / d;
    // (close before a lamp it is no brighter than a couple of metres off: that is air with snow in it, and not a wall)
    var k = 1.0 / max(pow(max(d, 2.3), L.decay), 0.01);
    if (L.distance > 0.0) { let q = d / L.distance; let end = saturate(1.0 - q * q * q * q); k *= end * end; }
    let cone = vec3f(L.coneX, L.coneY, L.coneZ); let wide = length(cone);
    if (wide > 0.5) { let off = -dot(way, cone) / wide; let rim = wide - 1.0; let c = saturate((off - rim) / (1.0 - rim)); k *= c * c * (0.42 + 0.58 * c * c * c * c) + 0.012 * min(1.0, 240.0 / max(L.color.r, 1.0)) * smoothstep(-0.2, 0.6, off); }
    // (a second sun is one of these too, and the land hides it when it is down)
    if (d > 5000.0) { k *= smoothstep(-0.04, 0.08, dot(way, up)); }
    let e = L.color * (1.0 - L.withSun) * k; all.light += e; all.way += way * dot(e, vec3f(0.3333));
  }
  return all;
}
@vertex fn vs(@location(0) position: vec3f, @location(1) aAt: vec4f, @location(2) aLook: vec4f, @location(3) aTint: vec4f) -> DOut {
  var out: DOut;
  let right = vec3f(frame.viewMatrix[0].x, frame.viewMatrix[1].x, frame.viewMatrix[2].x); let above = vec3f(frame.viewMatrix[0].y, frame.viewMatrix[1].y, frame.viewMatrix[2].y);
  let up = normalize(object.modelMatrix[1].xyz);
  let world = (object.modelMatrix * vec4f(aAt.xyz, 1.0)).xyz + (right * position.x + above * position.y) * aAt.w;
  out.position = frame.projectionMatrix * frame.viewMatrix * vec4f(world, 1.0);
  out.uv = position.xy; out.look = aLook; out.tint = aTint.rgb;
  // metres over the ground it was raised from, as that lies: reckoned from a level one a hillside cut it off in a straight line
  let lies = normalize(vec3f(-U.uRise.x, 1.0, -U.uRise.y)); let off_ = normalize((object.modelMatrix * vec4f(lies, 0.0)).xyz);
  out.above = vec2f(aLook.w * lies.y + dot(right * position.x + above * position.y, off_) * aAt.w, aAt.w);
  let seen = (frame.viewMatrix * vec4f(world, 1.0)).xyz; out.near = -seen.z;
  if (aLook.x > 0.003) { let lamps = lampsOn(seen, (frame.viewMatrix * vec4f(up, 0.0)).xyz); out.lamp = lamps.light; out.lampWay = lamps.way; }
  return out;
}
@fragment fn fs(in: DOut) -> @location(0) vec4f {
  let r = length(in.uv); if (r > 1.0 || in.look.x < 0.003) { discard; }
  let turn = in.look.y * 40.0; let c = cos(turn); let s = sin(turn); let q = vec2f(in.uv.x * c - in.uv.y * s, in.uv.x * s + in.uv.y * c);
  // it rolls over as it swells
  let at = vec3f(q * (0.34 + 0.10 * in.look.y), in.look.y * 7.0 + in.look.z * 0.42);
  let n = textureSampleLevel(uNoise, uWrap, at, 0.0); let f = textureSampleLevel(uNoise, uWrap, at * 2.7 + 0.31, 0.0);
  let lump = (n.g - 0.5) * 1.5 + (f.g - 0.5) * 0.8;
  let body = smoothstep(1.0, 0.12, r + lump * 0.75);
  let a = clamp(in.look.x * body * (0.75 + lump) * smoothstep(-0.05, 0.10 + 0.22 * in.above.y, in.above.x) * smoothstep(0.35, 1.6, in.near), 0.0, 0.92);
  if (a < 0.003) { discard; }
  // a lobe is a ball with a day side; light gets through it, and more when it stands before the sun
  let right = vec3f(frame.viewMatrix[0].x, frame.viewMatrix[1].x, frame.viewMatrix[2].x); let up = vec3f(frame.viewMatrix[0].y, frame.viewMatrix[1].y, frame.viewMatrix[2].y); let back = vec3f(frame.viewMatrix[0].z, frame.viewMatrix[1].z, frame.viewMatrix[2].z);
  let lobe = normalize(vec3f(in.uv.x + lump * 0.35, in.uv.y - lump * 0.35, sqrt(max(0.05, 1.0 - r * r)))); let ball = right * lobe.x + up * lobe.y + back * lobe.z;
  let facing = 0.5 + 0.5 * dot(ball, U.uSun.xyz); let through = pow(saturate(-dot(back, U.uSun.xyz)), 6.0) * U.uSun.w;
  // Snow has more snow under it, which throws all of the sky and the sun back up into it: a low sun does not make sand of it.
  let white = smoothstep(0.45, 0.75, min(in.tint.r, min(in.tint.g, in.tint.b)));
  let key = mix(U.uKey.rgb, vec3f(dot(U.uKey.rgb, vec3f(0.2126, 0.7152, 0.0722))), 0.45 * white);
  let toLamp = in.lampWay / max(length(in.lampWay), 1e-5); let side = 0.5 + 0.5 * dot(lobe, toLamp);
  let lamps = in.lamp * (0.14 + 0.62 * side * side + 0.28 * white + 0.6 * pow(saturate(-toLamp.z), 6.0) * (1.0 - a));
  // Powder swallows none of it: light goes on through the whole cloud, so that even its far side is as bright as the slope, and brighter with the sun behind it
  let glow = mix(through, pow(saturate(-dot(back, U.uSun.xyz)), 2.5) * U.uSun.w, white);
  let lit = lamps + U.uSky.rgb * (0.72 + 0.28 * ball.y + 0.5 * white) + key * (U.uKey.w * (mix(0.16, 0.32, white) + 0.74 * facing * facing) + 1.3 * glow * (1.0 - a * (1.0 - 0.5 * white)));
  return vec4f(in.tint * lit / 3.14159265 * a, a);
}
`;
export function portRoverDust(material) {
  material.userData.wgslWorld = {
    code: dustWGSL, layout: [['uSun', 'vec4f'], ['uKey', 'vec4f'], ['uSky', 'vec4f'], ['uRise', 'vec4f']], uniforms: material.uniforms, attributes: [['position'], ['aAt'], ['aLook'], ['aTint']],
    textures: [{ binding: 1, uniform: 'uNoise', kind: '3d', sampler: { binding: 2 } }],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied', decal: true }, castShadow: false,
    onCompile(mat, renderer) {
      const noise = mat.uniforms.uNoise.value;
      mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, noise) } };
    },
  };
}

export const markerWGSL = /* wgsl */`
struct MarkUniforms { uTint: vec4f, uBeat: vec4f }
@group(2) @binding(0) var<uniform> U: MarkUniforms;
struct MOut { @builtin(position) position: vec4f, @location(0) v: vec4f }
@vertex fn vs(@location(0) position: vec3f, @location(1) aLook: vec4f) -> MOut {
  var out: MOut;
  out.position = frame.projectionMatrix * frame.viewMatrix * object.modelMatrix * vec4f(position, 1.0); out.v = aLook;
  return out;
}
@fragment fn fs(in: MOut) -> @location(0) vec4f {
  let v = in.v; var a = 1.0 - v.x * v.x;
  if (v.w > 1.5) { a *= pow(1.0 - v.z, 1.6) * 1.3; }
  else { a *= 0.55 + 0.9 * exp(-6.0 * fract(U.uBeat.y - v.y / 6.0)) * step(v.w, 0.5) + 0.35 * step(0.5, v.w); }
  a *= U.uTint.w;
  return vec4f(U.uTint.rgb * a, min(0.25 * a, 0.4));
}
`;
export function portRoverMarker(material) {
  material.userData.wgslWorld = {
    code: markerWGSL, layout: [['uTint', 'vec4f'], ['uBeat', 'vec4f']], uniforms: material.uniforms, attributes: [['position'], ['aLook']], textures: [],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied', decal: true }, castShadow: false,
  };
}

// The dark the pair makes on the deck of a hall (src/rover/shade.js) and on the land.
// (A decal, as all of these: the sheet is wider than its shade, and what is on record of
// the ground under it is what the air and the clouds light it by.)
export const shadeWGSL = () => {
  const open = shadeBody('vec2f').replaceAll('uAmount', 'U.uAmount');
  return /* wgsl */`
struct ShadeUniforms { uAmount: vec4f }     // of the car, of the hoist over it
@group(2) @binding(0) var<uniform> U: ShadeUniforms;
struct SOut { @builtin(position) position: vec4f, @location(0) v: vec3f }
@vertex fn vs(@location(0) position: vec3f, @location(1) aPlan: vec3f) -> SOut {
  var out: SOut;
  out.position = frame.projectionMatrix * frame.viewMatrix * object.modelMatrix * vec4f(position, 1.0); out.v = aPlan;
  return out;
}
fn sh(d: vec2f, b: f32) -> f32 { let r = length(max(d, vec2f(0.0))) / b; return exp(-r * r); }
@fragment fn fs(in: SOut) -> @location(0) vec4f {
  let p = vec2f(abs(in.v.x), in.v.y);
  return vec4f(0.0, 0.0, 0.0, 1.0 - pow(max(1e-3, ${open}), U.uAmount.x * in.v.z));
}
`;
};
export function portRoverShade(material) {
  material.userData.wgslWorld = {
    code: shadeWGSL(), layout: [['uAmount', 'vec4f']], uniforms: material.uniforms, attributes: [['position'], ['aPlan']], textures: [],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'back', blend: 'premultiplied', decal: true }, castShadow: false,
  };
}

// The plumes of the hoist (src/rover/plume.js), marched inside a box under each mouth.
export const plumeWGSL = /* wgsl */`
struct PlumeUniforms { uJet: vec4f, uLook: vec4f }   // thrust, reach, time, air; how much wider than life, gain, metres to the ground, night
@group(2) @binding(0) var<uniform> U: PlumeUniforms;
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
struct POut { @builtin(position) position: vec4f, @location(0) p: vec3f, @location(1) eye: vec3f, @location(2) @interpolate(flat) seed: f32, @location(3) @interpolate(flat) craft: f32 }
const MOUTH = 0.34; const STEPS = 32;
fn plumeGirth(d: f32) -> f32 { return mix(MOUTH + 0.62 * pow(d, 0.82), MOUTH * 0.98 + 0.058 * d, U.uJet.w); }
@vertex fn vs(@location(0) position: vec3f, @location(1) aNozzle: vec4f) -> POut {
  var out: POut;
  let half = plumeGirth(U.uJet.y) * 1.55; let wide = vec3f(U.uLook.x, 1.0, U.uLook.x);
  out.p = position * vec3f(2.0 * half, U.uJet.y, 2.0 * half) - vec3f(0.0, 0.5 * U.uJet.y, 0.0);
  let world = object.modelMatrix * vec4f(out.p * wide + aNozzle.xyz, 1.0);
  let axes = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  out.eye = ((frame.cameraPosition - object.modelMatrix[3].xyz) * axes / dot(axes[0], axes[0]) - aNozzle.xyz) / wide;
  out.seed = aNozzle.w; out.craft = step(0.5, dot(axes[0], axes[0]));
  out.position = frame.projectionMatrix * frame.viewMatrix * world;
  return out;
}
@fragment fn fs(in: POut) -> @location(0) vec4f {
  // (no two of the four burn quite alike)
  let thrust = U.uJet.x; let own = fract(in.seed * 0.618 + 0.31); let reach = U.uJet.y * (0.82 + 0.18 * own); let time = U.uJet.z; let air = U.uJet.w; let seed = in.seed * 0.37;
  let ray = normalize(in.p - in.eye); let safe = select(ray, vec3f(1e-5), abs(ray) < vec3f(1e-5));
  let side = plumeGirth(reach) * 1.55;
  let ta = (vec3f(-side, -reach, -side) - in.eye) / safe; let tb = (vec3f(side, 0.0, side) - in.eye) / safe;
  let tn = min(ta, tb); let tf = max(ta, tb);
  let t0 = max(0.0, max(tn.x, max(tn.y, tn.z))); let t1 = min(tf.x, min(tf.y, tf.z));
  if (t1 <= t0) { discard; }
  // closest to the axis is where it is: put the steps there
  let flat2 = max(dot(ray.xz, ray.xz), 1e-4); let mid = clamp(-dot(in.eye.xz, ray.xz) / flat2, t0, t1);
  let dAtMid = clamp(-(in.eye.y + ray.y * mid), 0.0, reach); let hold = plumeGirth(dAtMid) * 1.5 / sqrt(flat2) + 0.4;
  let a = max(t0, mid - hold); let b = min(t1, mid + hold); let len = (b - a) / f32(STEPS);
  let jitter = fract(52.9829189 * fract(dot(in.position.xy, vec2f(0.06711056, 0.00583715)) + time * 7.0));
  let beat = 1.0 + 0.06 * sin(time * (27.0 + 9.0 * own) + in.seed * 4.0) + 0.04 * sin(time * 53.0 + in.seed * 2.3);
  let coreLong = (0.30 + 0.16 * thrust) * reach * mix(0.26, 1.0, air) * (1.0 + 0.10 * sin(time * 19.0 + in.seed * 2.0));
  var light = vec3f(0.0);
  for (var i = 0; i < STEPS; i++) {
    let off = a + (f32(i) + jitter) * len; let q = in.eye + ray * off;
    let d = -q.y; if (d < 0.0 || d > min(reach, U.uLook.z)) { continue; }
    let s = d / reach; let rho = length(q.xz); let girth = plumeGirth(d);
    // the flow tears at its edge, the more the further it has come
    let n = textureSampleLevel(uNoise, uWrap, vec3f(q.x * 0.55 + seed, d * 0.16 - time * 3.1, q.z * 0.55 - seed), 0.0);
    let f = textureSampleLevel(uNoise, uWrap, vec3f(q.x * 1.7 - seed, d * 0.30 - time * 5.3, q.z * 1.7 + seed), 0.0);
    let loose = smoothstep(0.04, 0.5, s) * mix(0.35, 1.0, air) * (1.0 - 0.55 * smoothstep(0.45, 1.0, s));
    let torn = rho / girth + ((n.g - 0.5) * 1.5 + (f.g - 0.5) * 0.9) * loose;
    let thread = mix(1.0, clamp(0.80 + ((f.r - 0.5) * 1.5 + (n.r - 0.5) * 1.4) * (1.0 - 0.6 * smoothstep(0.3, 0.9, s)), 0.0, 1.6), loose);
    let shell = exp(-max(torn, 0.0) * max(torn, 0.0) * mix(4.6, 2.6, air)) * pow(1.0 - s, mix(2.6, 3.2, air)) * thread * mix(MOUTH * MOUTH / (girth * girth) * 0.30, 1.0, air)
      * (1.0 - smoothstep(0.8, 1.45, rho / girth));
    let c = d / coreLong; let cr = rho / (MOUTH * mix(0.80 + 0.5 * c, mix(0.84, 0.60, smoothstep(0.0, 0.7, d)) * max(0.30, 1.0 - 0.55 * c), air));
    let core = exp(-cr * cr * 1.7) * exp(-c * c * 2.4) * mix(0.55, 1.0, air);
    // standing shocks: lozenges, closer together and fainter the further down
    let cell = (0.92 + 0.38 * thrust) * (0.92 + 0.16 * own) * (1.0 + 0.012 * sin(time * 43.0 + in.seed)); let k = d / cell; let kk = k * (1.0 + 0.09 * k);
    let along = abs(fract(kk + 0.42) - 0.5) * 2.0; let wide = MOUTH * 0.62 / (1.0 + 0.22 * kk);
    let node = smoothstep(1.0, 0.1, along * 1.55 + rho / wide);
    let shock = node * node * exp(-kk * 0.95) * air * smoothstep(0.35, 0.9, thrust);
    // blue where it burns; further down it is only hot, and all but clear
    let blue = mix(mix(vec3f(0.44, 0.68, 1.12), vec3f(0.30, 0.60, 1.28), air), mix(vec3f(0.36, 0.42, 0.62), vec3f(0.44, 0.50, 0.66), air), smoothstep(0.02, 0.40, s));
    // Who hangs on the hoist's line looks out from between the four. What passes that near is clear hot air, not a beam.
    let near = mix(1.0, smoothstep(3.0, 10.0, off), in.craft);
    // (where it strikes the ground it is spent: cut off there by the ground itself it was a strip with an end to it)
    let strikes = 1.0 - smoothstep(0.50, 0.97, d / U.uLook.z);
    light += near * strikes * (blue * shell * 1.55 + vec3f(3.6, 4.6, 5.6) * core + vec3f(8.5, 8.6, 8.4) * shock) * len;
  }
  // an eye used to the dark sees the colour of it, which by day drowns in its brightness
  light *= mix(vec3f(1.0), vec3f(0.34, 0.74, 1.30), U.uLook.w * (1.0 - 0.6 * smoothstep(3.0, 9.0, light.g)));
  light *= (0.35 + 0.75 * thrust) * beat * U.uLook.y * smoothstep(0.0, 0.25, thrust);
  let lum = dot(light, vec3f(0.25, 0.55, 0.20));
  // (in the dark the eye is wide open: what is dropped has to be nothing there as well)
  if (lum < 0.00002) { discard; }
  return vec4f(light, clamp(lum * 0.06, 0.0, 0.25));
}
`;
export function portRoverPlume(material) {
  material.userData.wgslWorld = {
    code: plumeWGSL, layout: [['uJet', 'vec4f'], ['uLook', 'vec4f']], uniforms: material.uniforms, attributes: [['position'], ['aNozzle']],
    textures: [{ binding: 1, uniform: 'uNoise', kind: '3d', sampler: { binding: 2 } }],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'back', blend: 'premultiplied' }, castShadow: false,
    onCompile(mat, renderer) { mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, mat.uniforms.uNoise.value) } }; },
  };
}
