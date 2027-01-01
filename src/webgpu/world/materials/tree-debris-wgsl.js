// The pieces that fly when the ship goes through a wood (src/vegetation/tree-debris.js):
// each follows the way it was thrown on, tumbles, lies down flat where that
// ends, and is gone some seconds later. What it is is cut out of its card here.
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { registerWebGPUPort } from '../../registry.js';
import { CAR_ROOM_WGSL } from './tree-strike-wgsl.js';

const LAYOUT = [['uTime', 'f32'], ['uPull', 'f32'], ['uUp', 'vec4f'], ['uWind', 'vec4f'], ['uCarAt', 'vec4f'], ['uCarTurn', 'vec4f']];

const code = THREE_LIGHTING_WGSL + CAR_ROOM_WGSL + /* wgsl */`
struct DebrisUniforms {
${LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}
}
@group(2) @binding(0) var<uniform> U: DebrisUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vCard: vec2f,
  @location(3) vColour: vec3f,
  @location(4) @interpolate(flat) vWhat: vec2f,
  @location(5) vDirectionalShadowCoord0: vec4f,
}

fn spun(axis: vec3f, angle: f32, v: vec3f) -> vec3f {
  let s = sin(angle); let c = cos(angle);
  return v * c + cross(axis, v) * s + axis * dot(axis, v) * (1.0 - c);
}

@vertex fn vs(@location(0) position: vec3f, @location(1) aFrom: vec4f, @location(2) aPush: vec4f, @location(3) aLook: vec4f, @location(4) aFate: vec4f) -> VOut {
  var out: VOut;
  let age = U.uTime - aFrom.w;
  if (age < 0.0 || age >= aFate.y || aFate.y <= 0.0) { out.position = vec4f(2.0, 2.0, 2.0, 1.0); return out; }
  let up = U.uUp.xyz;
  let kind = i32(aFate.w + 0.5);
  let hold = aPush.w;
  let t = min(age, aFate.x);
  let calm = U.uWind.xyz - up * (U.uPull * hold);
  var at = aFrom.xyz + calm * t + (aPush.xyz - calm) * (hold * (1.0 - exp(-t / hold)));
  let lot = fract(vec4f(aFate.z * 17.31, aFate.z * 91.7, aFate.z * 313.1, aFate.z * 709.3));
  // a leaf does not fall straight: it swings from side to side as it comes down
  let side = normalize(cross(up, vec3f(0.31, 0.27, 0.91)));
  let ahead = cross(side, up);
  let turn = lot.x * 6.2832;
  let east = side * cos(turn) + ahead * sin(turn);
  let light = select(0.0, 1.0, kind < 3);
  let swing = light * (1.0 - exp(-1.6 * t)) * saturate((aFate.x - t) * 1.5) * (0.2 + 0.4 * lot.y);
  let beat = t * (3.4 + 3.0 * lot.z) + lot.w * 6.0;
  at += (east * sin(beat) + cross(up, east) * cos(beat * 0.71)) * swing + up * (abs(cos(beat)) * swing * 0.4);
  if (U.uCarAt.w > 0.5) {
    // nothing flies through the cab of the car
    let q = U.uCarTurn; let d = at - U.uCarAt.xyz;
    if (carRoom(d + 2.0 * cross(-q.xyz, cross(-q.xyz, d) + q.w * d))) { out.position = vec4f(2.0, 2.0, 2.0, 1.0); return out; }
  }
  // how it is turned: over and over in the air, and flat once it is down
  let flat = smoothstep(aFate.x - 0.2, aFate.x + 0.05, age);
  let axis = normalize(lot.xyz - 0.5 + vec3f(0.01, 0.02, 0.0));
  let spin = (lot.w - 0.5) * mix(22.0, 13.0, light) * hold / (hold + 0.05) * t + 2.0 * (1.0 - exp(-t * 3.0));
  var along = spun(axis, spin, normalize(cross(axis, vec3f(0.53, 0.71, 0.17))));
  var face = spun(axis, spin, axis * 0.55 + 0.83 * normalize(cross(axis, along)));
  let lying = normalize(up + (east * (lot.z - 0.5) + cross(up, east) * (lot.w - 0.5)) * 0.7);
  along = normalize(mix(along, east, flat));
  face = normalize(mix(face, lying, flat));
  along = normalize(along - face * dot(face, along));
  let wide = cross(along, face);
  // (one that flies right past the eye would fill the picture)
  let apart = length((object.modelViewMatrix * vec4f(at, 1.0)).xyz);
  let size = aLook.w * (1.0 - smoothstep(aFate.y - 1.2, aFate.y, age)) * smoothstep(0.7, 2.6, apart);
  let slim = array<f32, 5>(0.62, 0.6, 0.5, 0.13, 0.55)[kind];
  let curl = (position.x * position.x * 0.22 - position.y * position.y * 0.3) * mix(0.5, 1.3, lot.y);
  at += (along * position.y + wide * (position.x * slim) + face * curl) * size + up * (0.012 + 0.03 * flat * lot.x);
  let view = object.modelViewMatrix * vec4f(at, 1.0);
  out.position = frame.projectionMatrix * view;
  out.vViewPosition = -view.xyz;
  out.vNormal = normalize(object.normalMatrix * normalize(face - wide * (position.x * 0.35) + along * (position.y * 0.4)));
  out.vCard = position.xy;
  out.vColour = aLook.rgb;
  out.vWhat = vec2f(f32(kind), aFate.z);
  let world = object.modelMatrix * vec4f(at, 1.0);
  if (lights.numDirectionalShadows > 0u) { out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * (world + vec4f(up * 0.05, 0.0)); }
  return out;
}

// a pointed leaf along y, a length of 1 either way
fn leafShape(p: vec2f) -> f32 { return (1.0 - p.y * p.y) * (0.86 - 0.3 * p.y) - abs(p.x); }

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  let p = in.vCard;
  let kind = i32(in.vWhat.x + 0.5);
  let lot = in.vWhat.y;
  var colour = in.vColour;
  var body = 0.0;
  var green = 1.0;
  if (kind == 0) {
    body = leafShape(p);
    colour *= mix(0.72, 1.0, smoothstep(0.0, 0.07, abs(p.x)));
  } else if (kind == 1) {
    // a twig with its leaves, one after the other on either side
    body = 0.045 - abs(p.x + 0.08 * sin(p.y * 3.0 + lot * 9.0)) - 0.02 * p.y;
    var bare = body;
    for (var i = 0; i < 9; i++) {
      let hand = select(-1.0, 1.0, (i & 1) == 0);
      let foot = vec2f(0.0, -0.72 + 0.17 * f32(i));
      let bend = 0.75 + 0.4 * fract(lot * 13.0 + f32(i) * 0.37);
      let way = select(vec2f(hand * sin(bend), cos(bend)), vec2f(0.0, 1.0), i == 8);
      let reach = 0.27 + 0.1 * fract(lot * 29.0 + f32(i) * 0.61);
      let q = p * vec2f(0.62, 1.0) - foot - way * reach;
      let one = leafShape(vec2f(dot(q, vec2f(way.y, -way.x)) / (reach * 0.55), dot(q, way) / reach));
      if (one > 0.0) { colour = in.vColour * (0.82 + 0.4 * fract(lot * 7.0 + f32(i) * 0.43)); bare = -1.0; }
      body = max(body, one);
    }
    if (bare > 0.0) { colour = vec3f(0.12, 0.085, 0.055); green = 0.0; }
  } else if (kind == 2) {
    let half = 0.82 * sqrt(max(0.0, 1.0 - p.y * p.y));
    let comb = abs(fract((p.y - abs(p.x) * 0.62) * 8.5 + lot) - 0.5);
    body = select(-1.0, 0.24 - comb, abs(p.x) < half * (0.8 + 0.2 * sin(p.y * 40.0)));
    if (abs(p.x) < 0.05) { body = 1.0; colour = vec3f(0.12, 0.08, 0.05); green = 0.0; }
  } else {
    green = 0.0;
    let ragged = 0.22 * sin(p.y * 7.0 + lot * 40.0) + 0.12 * sin(p.y * 19.0 + lot * 80.0);
    body = select(0.95 - abs(p.y) * abs(p.y) * 0.9 - abs(p.x) + ragged, 0.72 - abs(p.x) - 0.3 * abs(p.y) + ragged * 0.8, kind == 4);
    colour *= 0.78 + 0.34 * sin(p.x * 11.0 + lot * 30.0) * sin(p.x * 23.0 + p.y * 1.7);
  }
  if (body <= 0.0) { discard; }
  let toEye = normalize(in.vViewPosition);
  var normal = normalize(in.vNormal);
  if (!frontFacing) { normal = -normal; }
  let place = -in.vViewPosition;
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) { irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], normal); }
  // (what flies through a wood has more about it than blue sky: leaves and the ground send theirs back)
  irradiance = mix(irradiance, dot(irradiance, vec3f(0.2126, 0.7152, 0.0722)) * vec3f(1.04, 1.02, 0.72), 0.7);
  var light = irradiance * colour * RECIPROCAL_PI;
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let sun = getDirectionalLightInfo(lights.directionalLights[i]);
    var shade = 1.0;
    if (i < lights.numDirectionalShadows && object.receiveShadow > 0.5) {
      let map = lights.directionalLightShadows[0];
      shade = getShadow(map.shadowMapSize, map.shadowIntensity, map.shadowBias, map.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position));
    }
    let facing = dot(normal, sun.direction);
    let through = saturate(-facing) * 0.75 * green * (0.5 + 0.9 * pow(saturate(dot(-toEye, sun.direction)), 3.0));
    light += sun.color * shade * RECIPROCAL_PI * (colour * saturate(facing) + colour * vec3f(1.34, 1.26, 0.42) * through);
  }
  for (var i = 0u; i < lights.numPointLights; i++) {
    let lamp = getPointLightInfo(lights.pointLights[i], place);
    light += lamp.color * nearLamp(lights.pointLights[i], place) * RECIPROCAL_PI * colour * abs(dot(normal, lamp.direction));
  }
  return vec4f(applyFog(light, in.vViewPosition.z), 1.0);
}
`;

export function portTreeDebris(material) {
  material.userData.wgslWorld = {
    code, layout: LAYOUT, uniforms: material.uniforms, textures: [],
    attributes: [['position'], ['aFrom'], ['aPush'], ['aLook'], ['aFate']],
    phase: 'opaque', state: { depthTest: true, depthWrite: true, cullMode: 'none', blend: 'none' }, castShadow: false,
  };
}
registerWebGPUPort('tree-debris', portTreeDebris);
