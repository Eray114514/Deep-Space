// What flies when a rock of a ring is struck (src/ring-wreck.js): the pieces, lit and
// skinned as the rocks are, the ice dust, and the ship's field where it took the blow.
// A piece is thrown once and never touched again: nothing out there holds it back.
import { RING_LAYOUT, RING_MAP, ringLightWGSL, ringPlaceWGSL } from '../../../ring-optics.js';
import { head, hullWGSL, ROCK_MAPS, uniformsOf } from './planetary-ring-wgsl.js';

export const WRECK = ['chunk', 'plume', 'shield'];
const wreckLayout = [...RING_LAYOUT, ['uDetail', 'vec4f'], ['uWreck', 'vec4f']];

// In place of the rocks' own vertex stage: from, birth; way, radius; spin, life; colour, cleanness.
const pieceVertexWGSL = /* wgsl */`
@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f,
  @location(2) start: vec4f, @location(3) push: vec4f, @location(4) spin: vec4f, @location(5) look: vec4f) -> VOut {
  var out: VOut;
  let t = U.uWreck.w - start.w;
  if (t < 0.0 || t > spin.w || push.w <= 0.0) { return out; }
  let rate = length(spin.xyz);
  let lot = fract(rate * 7.31 + push.w * 91.7 + look.x * 53.0);
  let half = 0.5 * (6.2831853 * lot + rate * t);
  let turn = vec4f(spin.xyz / max(rate, 0.00001) * sin(half), cos(half));
  let stretch = vec3f(0.80 + 0.6 * lot, 0.62 + 0.42 * fract(lot * 17.0), 0.82 + 0.3 * fract(lot * 41.0));
  let radius = push.w * (1.0 - smoothstep(0.86, 1.0, t / spin.w));
  let middle = U.uWreck.xyz + start.xyz + push.xyz * t;
  let shape = position * stretch;
  let p = middle + turned(turn, shape) * radius;
  let d = length(middle);
  out.place = p;
  out.grain = shape * push.w;
  out.hollow = smoothstep(0.62, 1.02, length(position));
  out.normal = normal / stretch;
  out.turn = turn;
  out.tone = look;
  let lane = ringLane(U.uSlab.x + middle.x * U.uSpan.w, 0.0);
  let mist = ringMist(d);
  let height = U.uEye.y + middle.y;
  out.litA = vec4f(U.uFluxA.rgb * ringShade(middle, U.uSunA).rgb * ringReach(height, 0.5 * lane.w, mist, U.uSunA), push.w);
  out.litB = vec4f(U.uFluxB.rgb * ringShade(middle, U.uSunB).rgb * ringReach(height, 0.5 * lane.w, mist, U.uSunB), lot);
  out.rest = ringAmbient(middle);
  out.haze = ringVeilTo(middle, lane);
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(p, 1.0);
  return out;
}
`;

// Dust, in puffs: from, birth; way, size; growth, life, lot, density; the way it was flung, as long as it is drawn out.
const plumeWGSL = () => /* wgsl */`
${head(uniformsOf(wreckLayout))}
${ringPlaceWGSL}
${ringLightWGSL}
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) spot: vec2f,
  @location(1) @interpolate(flat) light: vec4f,
  @location(2) @interpolate(flat) kind: vec4f,
}
@vertex fn vs(@location(0) corner: vec3f, @location(1) start: vec4f, @location(2) push: vec4f, @location(3) fate: vec4f, @location(4) fling: vec4f) -> VOut {
  var out: VOut;
  let t = U.uWreck.w - start.w;
  if (t < 0.0 || t > fate.y) { return out; }
  let middle = U.uWreck.xyz + start.xyz + push.xyz * t;
  let size = push.w + fate.x * t;
  let d = length(middle);
  let old = t / fate.y;
  // The same dust in an ever larger puff, and little of it close before the eye: from the
  // seat a blow should show what broke, not hide it.
  let there = fate.w * pow(push.w / size, 1.05) * pow(1.0 - old, 1.5) * smoothstep(0.7, 5.5, d / size);
  if (there < 0.002) { return out; }
  let mv = object.modelViewMatrix;
  let right = vec3f(mv[0].x, mv[1].x, mv[2].x);
  let up = vec3f(mv[0].y, mv[1].y, mv[2].y);
  // drawn out along the way it was flung, as far as that is seen from here
  let seen = vec2f(dot(fling.xyz, right), dot(fling.xyz, up));
  let long = length(seen);
  let along = select(vec2f(cos(fate.z * 6.28), sin(fate.z * 6.28)), seen / long, long > 0.05);
  let wide = vec2f(corner.x * (1.0 + long), corner.y) * size;
  let flat = along * wide.x + vec2f(-along.y, along.x) * wide.y;
  out.position = frame.projectionMatrix * mv * vec4f(middle + right * flat.x + up * flat.y, 1.0);
  out.spot = corner.xy;
  let lane = ringLane(U.uSlab.x + middle.x * U.uSpan.w, 0.0);
  let height = U.uEye.y + middle.y;
  let toEye = -middle / max(d, 0.01);
  let aspect = ringAspect(toEye);
  let a = ringShade(middle, U.uSunA).rgb * ringReach(height, 0.5 * lane.w, 0.0, U.uSunA);
  let b = ringShade(middle, U.uSunB).rgb * ringReach(height, 0.5 * lane.w, 0.0, U.uSunB);
  // Fine ice: bright with the sun behind the eye, brighter still with the sun behind the dust.
  let ice = mix(lane.rgb, vec3f(0.87, 0.86, 0.86), 0.55);
  out.light = vec4f(ice * (U.uFluxA.rgb * a * (0.78 * aspect.a.x + 0.34 * min(aspect.a.y, 7.0))
    + U.uFluxB.rgb * b * (0.78 * aspect.b.x + 0.34 * min(aspect.b.y, 7.0)) + ringAmbient(middle) * 1.6), there);
  let sun = vec2f(dot(U.uSunA.xyz, right), dot(U.uSunA.xyz, up));
  out.kind = vec4f(fate.z, old, dot(sun, along), dot(sun, vec2f(-along.y, along.x)));
  return out;
}
fn puffHash(p: vec2f, lot: f32) -> f32 {
  return ringPart(ringStir(vec4u(u32(i32(p.x) + 4096), u32(i32(p.y) + 4096), u32(lot * 65535.0), 77u)).x);
}
fn puffNoise(p: vec2f, lot: f32) -> f32 {
  let i = floor(p);
  var q = p - i;
  q = q * q * (3.0 - 2.0 * q);
  return mix(mix(puffHash(i, lot), puffHash(i + vec2f(1.0, 0.0), lot), q.x), mix(puffHash(i + vec2f(0.0, 1.0), lot), puffHash(i + vec2f(1.0, 1.0), lot), q.x), q.y);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let r2 = dot(in.spot, in.spot);
  if (r2 > 1.0) { discard; }
  let lot = in.kind.x;
  let warp = vec2f(puffNoise(in.spot * 2.3 + 11.0, lot), puffNoise(in.spot * 2.3 + 29.0, lot)) - 0.5;
  let p = in.spot + warp * 0.55;
  let body = puffNoise(p * 2.4 + 7.0, lot) * 0.50 + puffNoise(p * 5.6 + 31.0, lot) * 0.32 + puffNoise(p * 13.0 + 3.0, lot) * 0.18;
  let fall = (1.0 - r2) * (1.0 - r2);
  // it frays as it thins
  let cloud = fall * smoothstep(0.24 + 0.22 * in.kind.y, 0.84, body + 0.20 * fall);
  let cover = 1.0 - exp(-1.35 * in.light.a * cloud);
  if (cover < 0.002) { discard; }
  /* @motion
  motionSurface = vec3f(in.position.z, cover * 0.6, cover * 0.8);
  */
  // (its own far side is a little in its shade)
  let shade = 0.80 + 0.62 * clamp(dot(in.spot + warp, in.kind.zw), -1.0, 1.0);
  return vec4f(in.light.rgb * shade * cover, cover * 0.88);
}
`;

// The ship's field. Four blows at a time: which way each came (in the ship's frame), its age; its strength.
const shieldLayout = [['uHit', 'array<vec4f, 4>'], ['uForce', 'vec4f'], ['uLevel', 'vec4f']];
const shieldWGSL = /* wgsl */`
struct ShieldUniforms { uHit: array<vec4f, 4>, uForce: vec4f, uLevel: vec4f }
@group(2) @binding(0) var<uniform> U: ShieldUniforms;
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) way: vec3f,
  @location(1) seen: vec3f,
  @location(2) face: vec3f,
}
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  let view = object.modelViewMatrix * vec4f(position, 1.0);
  out.position = frame.projectionMatrix * view;
  out.way = position;
  out.seen = view.xyz;
  // (an ellipsoid: its slope is not its direction)
  let k = vec3f(length(object.modelViewMatrix[0].xyz), length(object.modelViewMatrix[1].xyz), length(object.modelViewMatrix[2].xyz));
  out.face = (object.modelViewMatrix * vec4f(position / (k * k), 0.0)).xyz;
  return out;
}
fn cell(p: vec3f) -> f32 {
  let i = floor(p);
  var q = p - i;
  q = q * q * (3.0 - 2.0 * q);
  var c: array<f32, 8>;
  for (var n = 0; n < 8; n++) {
    let o = vec3f(f32(n & 1), f32((n >> 1) & 1), f32(n >> 2));
    c[n] = fract(sin(dot(i + o, vec3f(127.1, 311.7, 74.7))) * 43758.547);
  }
  return mix(mix(mix(c[0], c[1], q.x), mix(c[2], c[3], q.x), q.y), mix(mix(c[4], c[5], q.x), mix(c[6], c[7], q.x), q.y), q.z);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let n = normalize(in.way);
  let edge = 1.0 - abs(dot(normalize(in.face), normalize(in.seen)));
  var glow = 0.0;
  var hot = 0.0;
  // threads of the field, drawn thin where two sheets of noise cross
  let q = n * 6.4;
  let warp = vec3f(cell(q + 11.0), cell(q + 23.0), cell(q + 37.0)) - 0.5;
  let thread = pow(1.0 - abs(2.0 * cell(n * 11.0 + warp * 2.6) - 1.0), 7.0) + 0.6 * pow(1.0 - abs(2.0 * cell(n * 25.0 + warp * 4.0) - 1.0), 9.0);
  for (var i = 0; i < 4; i++) {
    let age = U.uHit[i].w;
    let force = U.uForce[i];
    if (force <= 0.0 || age > 1.6) { continue; }
    let away = acos(clamp(dot(n, U.uHit[i].xyz), -1.0, 1.0));
    let front = 0.10 + 2.5 * age / (1.0 + 0.9 * age);
    let wide = 0.05 + 0.16 * age;
    let x = (away - front) / wide;
    // it lights where it was struck and runs round the ship, thinning as it goes
    let wave = exp(-x * x) * exp(-age * 2.7) * 0.75;
    let after = select(0.0, exp(-(front - away) * 3.4), away < front) * exp(-age * 4.2);
    let spot = exp(-away * away / (0.018 + 0.05 * force)) * exp(-age * 8.5);
    glow += force * (wave * (0.22 + 1.5 * thread) + after * (0.06 + 0.9 * thread));
    hot += force * spot;
  }
  if (glow + hot < 0.002) { discard; }
  let rim = 0.30 + 0.70 * edge * edge;
  // blue while it is whole, orange when little is left, and by way of white from one to the other
  let whole = smoothstep(0.12, 0.45, U.uLevel.x);
  let colour = mix(vec3f(1.0, 0.42, 0.16), vec3f(0.30, 0.68, 1.0), whole) + whole * (1.0 - whole) * vec3f(1.3, 1.4, 1.2);
  let near = smoothstep(2.0, 9.0, length(in.seen));
  return vec4f((colour * glow * 2.4 * rim + mix(colour, vec3f(1.0), 0.65) * hot * 1.7) * near * U.uLevel.y, 0.0);
}
`;

const streams = (...names) => names.map(n => [n, 'vec4f']);
const across = { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied' };

export function portRingWreck(material, kind) {
  const u = { uniforms: material.uniforms, castShadow: false };
  material.userData.wgslWorld = kind === 'shield' ? {
    ...u, code: shieldWGSL, layout: shieldLayout, attributes: [['position', 'vec3f']], phase: 'transparent', state: across,
  } : kind === 'plume' ? {
    ...u, code: plumeWGSL(), layout: wreckLayout, textures: [RING_MAP],
    attributes: [['position', 'vec3f'], ...streams('aFrom', 'aPush', 'aFate', 'aFling')], phase: 'transparent', state: across,
  } : {
    ...u, code: hullWGSL(true, pieceVertexWGSL, wreckLayout, 0.25), layout: wreckLayout, textures: [RING_MAP, ...ROCK_MAPS],
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ...streams('aFrom', 'aPush', 'aSpin', 'aLook')], phase: 'opaque',
    state: { depthTest: true, depthWrite: true, cullMode: 'back', blend: 'none' },
  };
  return material;
}
