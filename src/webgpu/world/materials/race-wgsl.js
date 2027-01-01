// What a race is made of (src/surface/race/show.js): all of it light, and all of it seen on
// snow in the sun, which is as bright as light gets. So none of it only adds: each has a
// body, deep in colour, that holds back what is behind it, and what shines shines in that.
import { sharedVolume } from './landing-wash-wgsl.js';

const NOISE = /* wgsl */`
fn hue(c: vec3f, much: f32) -> vec3f { return mix(c, vec3f(1.0), much); }
// a line a wave wide, never thinner than it can be drawn
fn wave(x: f32, thick: f32) -> f32 { let w = fwidth(x); let d = abs(fract(x) - 0.5); return (1.0 - smoothstep(thick, thick + max(w, 0.02), d)) * min(1.0, 0.30 / max(w, 1e-4)); }
`;

export const raceLightWGSL = NOISE + /* wgsl */`
struct LightUniforms {
  uTint: vec4f,      // what shines; how much
  uDeep: vec4f,      // its body; how much that holds back
  uState: vec4f,     // how far it has grown, how it flares, how far it is gone, seconds
  uPlace: vec4f,     // gates: half the way between the blades, how high each of them stands; 1 for the last. Ramps: half their width, their length
  uKind: vec4f,      // 0 the blades, 1 the line between them, 2 a ramp, 3 the veil; where somebody went through it: across, up, seconds ago
  uSun: vec4f,       // toward the sun; how much of it there is
}
@group(2) @binding(0) var<uniform> U: LightUniforms;
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
struct LOut { @builtin(position) position: vec4f, @location(0) world: vec3f, @location(1) normal: vec3f, @location(2) look: vec4f, @location(3) at: vec2f }
@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) aLook: vec4f, @location(3) uv: vec2f) -> LOut {
  var out: LOut; var p = position;
  if (U.uKind.x < 0.5) { p.x += aLook.w * U.uPlace.x; p.y += select(U.uPlace.z, U.uPlace.y, aLook.w < 0.0); }
  let world = object.modelMatrix * vec4f(p, 1.0);
  out.world = world.xyz; out.normal = (object.modelMatrix * vec4f(normal, 0.0)).xyz; out.look = aLook; out.at = uv;
  out.position = frame.projectionMatrix * frame.viewMatrix * world; return out;
}
// how broad a blade is, foot to tip (forms.js)
fn broad(t: f32) -> f32 { return (0.62 + 0.62 * smoothstep(0.0, 0.34, t)) * pow(1.0 - smoothstep(0.42, 1.0, t), 0.8) + 0.012; }
fn haze(p: vec3f) -> vec2f { return textureSampleLevel(uNoise, uWrap, p, 0.0).rg; }
@fragment fn fs(in: LOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let time = U.uState.w; let away = frame.cameraPosition - in.world; let far = length(away); let V = away / max(far, 1e-3);
  let N = normalize(in.normal) * select(-1.0, 1.0, front); let ndv = clamp(abs(dot(N, V)), 0.0, 1.0); let last = U.uPlace.w;
  // the axes of the sheet itself, to look down into it
  let q = in.look.xy; let px = dpdx(in.world); let py = dpdy(in.world); let qx = dpdx(q); let qy = dpdy(q); let det = qx.x * qy.y - qx.y * qy.x; let one = select(1.0 / det, 0.0, abs(det) < 1e-12);
  let T = (px * qy.y - py * qx.y) * one; let B = (py * qx.x - px * qy.x) * one; let into = -vec2f(dot(V, T), dot(V, B)) / max(ndv, 0.30) * 0.66;
  var glow = vec3f(0.0); var body = U.uDeep.rgb; var hold = U.uDeep.w; let tint = U.uTint.rgb; let hot = hue(tint, 0.62); var whole = 1.0; var seed = 0.0; var takes = 1.0;
  if (U.uKind.x > 2.5) {
    // The veil between the blades: light that stands on the line and thins out where one goes through
    let half = U.uPlace.x; let x = in.at.x; let y = in.at.y; let side = abs(x); let up = q.y;
    let n = haze(vec3f(q.x * 0.55, up * 0.10 - time * 0.10, time * 0.05)); let m = haze(vec3f(q.x * 2.3, up * 0.16 - time * 0.22, 0.6 + time * 0.03)); let k = haze(vec3f(q.x * 0.21, up * 0.22 - time * 0.06, 2.0));
    let folds = smoothstep(0.15, 1.05, n.y * 0.7 + m.y * 0.5); let threads = smoothstep(0.45, 0.95, haze(vec3f(q.x * 5.1, up * 0.10 - time * 0.30, 0.2)).y); let near = smoothstep(0.30, 1.0, side); let foot = exp(-up * 0.95);
    let top = 1.0 - smoothstep(0.25, 1.0, y + (k.x - 0.5) * 0.7); var there = top * (0.07 + 0.93 * near * near) * (0.30 + 0.55 * folds + 0.45 * threads) + foot * 0.42 * (0.4 + 0.8 * folds);
    // somebody went through: it opens round them
    let away2 = length(vec2f((q.x - U.uKind.y), (up - U.uKind.z))); let wave2 = U.uKind.w * 11.0; let ring = select(0.0, exp(-abs(away2 - wave2) * 1.1) * exp(-U.uKind.w * 1.6), U.uKind.w < 4.0); there = there * select(1.0, smoothstep(wave2 - 2.0, wave2 + 0.5, away2), U.uKind.w < 4.0) + ring * 0.6;
    glow = tint * (0.40 + 0.5 * folds + 0.5 * threads) + hot * (ring * 1.6 + exp(-up * 7.0) * 0.5); hold = clamp(there * 0.80, 0.0, 0.88); glow *= clamp(there, 0.0, 1.2); body *= 0.7; whole = smoothstep(1.0, 0.985, side) * smoothstep(4.0, 17.0, far);
    // it sinks away into the line, the thin of it first
    takes = 0.0; seed = 3.0; let stays = (1.0 - y) * 0.55 + 0.45 * mix(m.x, k.y, 0.5) + 0.25 - U.uState.z * 1.35; whole *= smoothstep(0.0, 0.30, stays);
    let grown = U.uState.x * 1.2 - (1.0 - side) * 0.6 - y * 0.5; if (grown < 0.0) { discard; } whole *= smoothstep(0.0, 0.25, grown);
  } else if (U.uKind.x > 1.5) {
    // A ramp: so much light as there is snow missing under it
    let high = max(in.look.z, 0.0); let along = q.y; let across = q.x; let deep = high / max(ndv, 0.22); let half = U.uPlace.x; let tail = step(0.0, along);
    let n = haze(vec3f(q * 0.16, high * 0.3 - time * 0.05)); let m = haze(vec3f((q + into * min(high, 1.2)) * 0.31, time * 0.04 + 3.0));
    // layer on layer of it, seen through the top
    var layers = 0.0; for (var i = 1; i < 5; i++) { let d = f32(i) * 0.26; let c = q + into * d; layers += step(d, high) * wave(c.y * 0.62 - 0.5, 0.030) * exp(-d * 1.7) * smoothstep(half + 0.4, half - 0.2, abs(c.x)); }
    let rows = wave(in.look.z * 4.2, 0.09) * smoothstep(0.98, 0.80, abs(N.y) );
    // arrows up it
    let s = (along + abs(across) * 0.62) / 2.1 - time * 0.55; let f = fract(s); let arrow = smoothstep(0.0, 0.035, f - 0.50) * (1.0 - smoothstep(0.80, 0.86, f)) * smoothstep(half - 0.35, half - 0.75, abs(across)) * smoothstep(-U.uPlace.y - 0.1, -U.uPlace.y + 2.2, along) * (1.0 - tail);
    let lip = exp(-abs(along + 0.10) * 7.0) * smoothstep(half + 0.3, half - 0.1, abs(across)); let rail = exp(-abs(abs(across) - half + 0.08) * 11.0) * smoothstep(0.02, 0.25, high);
    let rim = pow(1.0 - ndv, 4.0);
    glow = mix(tint * (0.08 + 0.22 * m.y + 0.45 * layers + 0.6 * rows), vec3f(1.0, 0.24, 0.015) * (0.75 + 0.5 * m.y), arrow) + hot * (lip * 2.0 + rail * 1.2 + rim * 0.5);
    body = mix(body * (0.55 + 0.9 * n.y), vec3f(0.24, 0.02, 0.002), arrow); hold *= clamp(1.0 - exp(-deep * 2.4 - 0.25), 0.0, 1.0); hold = max(hold, max(arrow * 0.94, max(lip, rail) * 0.8)); whole = smoothstep(0.0, 0.10, high); seed = n.x;
    let grown = U.uState.x * (U.uPlace.y + 3.0) - (along + U.uPlace.y); if (grown < 0.0) { discard; } glow += hot * exp(-grown * 3.0) * 3.0 * step(U.uState.x, 0.999);
  } else if (U.uKind.x > 0.5) {
    // The line on the snow between the blades
    let e = abs(in.at.y); let n = haze(vec3f(q * vec2f(0.11, 0.34), time * 0.06)); let side = smoothstep(1.0, 0.94, abs(in.at.x));
    let middle = exp(-abs(q.y) * 13.0); let s = (q.y + 1.15 * abs(fract(q.x / 2.6 + 0.5) - 0.5)) / 0.85 + time * 0.9; let f = fract(s); let chev = smoothstep(0.42, 0.50, f) * (1.0 - smoothstep(0.86, 0.94, f)) * smoothstep(1.0, 0.35, e);
    let square = abs(floor(fract(q.x / 1.5) * 2.0) - floor(fract(q.y / 1.5 + 0.25) * 2.0)); let checks = square * smoothstep(1.0, 0.86, e);
    glow = hot * middle * 1.7 + tint * mix(0.16 + chev * 0.75, checks * 0.95, last) * (0.6 + 0.8 * n.y); body *= 0.6 + 0.8 * n.x;
    hold *= side * max(middle, mix(chev * 0.55 + 0.42, 0.88, last) * smoothstep(1.0, 0.45, e)); whole = side * smoothstep(1.0, 0.8, e); glow *= side;
    let clear = mix(smoothstep(4.0, 11.0, far) * (1.0 - 0.75 * U.uState.y), 1.0, max(smoothstep(0.25, 0.75, middle), last * 0.6)); hold *= clear; glow *= clear; takes = middle * middle;
    let grown = U.uState.x * 1.1 - abs(in.at.x); if (grown < 0.0) { discard; } glow += hot * exp(-grown * 14.0) * 3.0 * step(U.uState.x, 0.999); seed = n.x;
  } else {
    // A blade: glass, the deeper in colour the more of it there is, and in it one within the other the sheets that shine
    let u = in.at.x; let side = abs(u); let t = in.at.y; let thick = in.look.z / max(ndv, 0.20);
    let n = haze(vec3f(q * 0.42 + into * 0.10, time * 0.05 + in.look.w)); let m = haze(vec3f((q + into * 0.20) * vec2f(1.1, 0.30) - vec2f(0.0, time * 0.16), 0.37 * in.look.w));
    var sheets = 0.0; var heads = 0.0; var fill = 0.0;
    for (var i = 0; i < 3; i++) {
      let d = 0.05 + 0.10 * f32(i); let c = q + into * d; let h = clamp(t + into.y * d / 7.6, 0.0, 1.0); let wide = max(broad(h), 0.02) * (0.76 - 0.23 * f32(i)); let e = abs(c.x) * 2.0 / wide; let w = max(fwidth(e), 0.03);
      let rim = 1.0 - smoothstep(0.05, 0.05 + w + 0.05, abs(e - 1.0)); let inside = 1.0 - smoothstep(0.95, 1.0, e); let ends = smoothstep(0.02 + 0.05 * f32(i), 0.10 + 0.05 * f32(i), h) * (1.0 - smoothstep(0.90 - 0.10 * f32(i), 0.97 - 0.10 * f32(i), h));
      let run = pow(fract(h * 1.15 - time * 0.42 + 0.31 * f32(i)), 7.0); let faint = 1.0 - 0.28 * f32(i);
      sheets += rim * ends * (0.35 + 1.5 * run) * faint; fill += inside * ends * 0.33 * (0.35 + 1.1 * run) * faint;
      let bar = fract((c.y - 0.55 * abs(c.x)) / 1.5 - time * 0.36); heads += select(0.0, inside * ends * pow(bar, 3.0) * (1.0 - smoothstep(0.96, 1.0, bar)) * 0.62, i == 1);
    }
    let square = abs(floor(fract((q.x + into.x * 0.08) / 0.62 + 0.5) * 2.0) - floor(fract((q.y + into.y * 0.08) / 0.62) * 2.0)); let checks = square * smoothstep(0.80, 0.70, side);
    let rim = pow(1.0 - ndv, 3.5); let w2 = max(fwidth(u) * 1.5, 0.05); let edge = smoothstep(1.0 - w2 - 0.05, 1.0 - 0.3 * w2, side);
    let R = reflect(-V, N); let sheen = pow(max(dot(R, U.uSun.xyz), 0.0), 90.0) * 2.6 * U.uSun.w; let sky = mix(vec3f(0.30, 0.34, 0.40), vec3f(0.42, 0.62, 0.95), smoothstep(-0.2, 0.5, R.y)) * rim * 0.9 * U.uSun.w;
    glow = tint * (0.05 + 0.40 * m.y * m.y + fill * 0.75 + mix(heads, checks * 0.9, last)) + mix(tint, hot, 0.35) * sheets * 0.95 + hot * (edge * 1.3) + sky + vec3f(1.0, 0.95, 0.86) * sheen;
    body *= 0.45 + 1.1 * n.y; hold *= clamp(0.90 + 0.10 * (1.0 - exp(-thick * 6.0)), 0.0, 1.0); seed = n.x * 0.24 + in.at.y * 0.84;
    let grown = U.uState.x * 1.12 - in.at.y; if (grown < 0.0) { discard; } glow += hot * exp(-grown * 20.0) * 4.0 * step(U.uState.x, 0.999);
    // out of the snow it comes up soft
    whole = smoothstep(0.0, 0.05, in.at.y);
  }
  let flare = U.uState.y; glow = glow * (1.0 + 1.8 * flare * takes) + hot * flare * 0.7 * takes;
  if (U.uState.z > 0.0) { let left = seed * 1.15 + 0.06 - U.uState.z * 1.25; if (left < 0.0) { discard; } glow += mix(tint, hot, exp(-left * 60.0)) * exp(-left * 18.0) * 3.0 * smoothstep(0.0, 0.1, U.uState.z) * step(seed, 2.0); whole *= 1.0 - smoothstep(0.7, 1.0, U.uState.z); }
  // whoever goes through one is not blinded by it
  whole *= smoothstep(0.35, 1.6, far); let a = clamp(hold * whole, 0.0, 0.97);
  return vec4f((glow * U.uTint.w + body * U.uTint.w * a) * whole, a);
}
`;

const volume = { binding: 1, uniform: 'uNoise', kind: '3d', sampler: { binding: 2 } };
const withNoise = (mat, renderer) => { mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, mat.uniforms.uNoise.value) } }; };
export function portRaceLight(material) {
  material.userData.wgslWorld = {
    code: raceLightWGSL, layout: ['uTint', 'uDeep', 'uState', 'uPlace', 'uKind', 'uSun'].map((n) => [n, 'vec4f']), uniforms: material.uniforms, attributes: [['position'], ['normal'], ['aLook'], ['uv']], textures: [volume],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: material.side === 2 ? 'none' : 'back', blend: 'premultiplied', decal: true }, castShadow: false, onCompile: withNoise,
  };
}

// Those who ride along: the suit and the board of the game, in light. `solid`: only how deep
// they lie, drawn first, so that nothing of their far side shows through them.
const ghostCode = (solid) => NOISE + /* wgsl */`
struct GhostUniforms {
  uTint: vec4f,      // whose light it is; how much
  uSun: vec4f,       // toward the sun; how much of it there is
  uState: vec4f,     // how much of them is there, how hard they burn, how far they are gone, seconds
}
@group(2) @binding(0) var<uniform> U: GhostUniforms;
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
struct GOut { @invariant @builtin(position) position: vec4f, @location(0) world: vec3f, @location(1) normal: vec3f, @location(2) rest: vec3f, @location(3) part: vec2f }
@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) aPart: vec2f) -> GOut {
  var out: GOut; var objectNormal = normal; var transformed = position;
  /* world_deform_vertex */
  let world = object.modelMatrix * vec4f(transformed, 1.0); out.position = frame.projectionMatrix * frame.viewMatrix * world;
  out.world = world.xyz; out.normal = (object.modelMatrix * vec4f(objectNormal, 0.0)).xyz; out.rest = position; out.part = aPart; return out;
}
fn here(rest: vec3f) -> f32 {
  let n = textureSampleLevel(uNoise, uWrap, rest * 0.9 + vec3f(0.0, U.uState.w * 0.05, 0.0), 0.0).r;
  return min(U.uState.x * 2.35 - rest.y - n * 0.35, (n * 0.8 + 0.25 - U.uState.z * 1.25) * 2.0);
}
@fragment fn fs(in: GOut) -> @location(0) vec4f {
  let turns = length(fwidth(in.normal)); let left = here(in.rest); if (left < 0.0) { discard; }
${solid ? '  return vec4f(0.0);' : /* wgsl */`
  let away = frame.cameraPosition - in.world; let far = length(away); let V = away / max(far, 1e-3); var N = normalize(in.normal); if (dot(N, V) < 0.0) { N = -N; }
  // (where it turns within a pixel there is no edge to light, only a speck)
  let calm = 1.0 / (1.0 + 6.0 * turns * turns + 0.6 * turns); let dark = saturate(2.0 - 2.0 * U.uSun.w); let ndv = saturate(dot(N, V)); let rim = pow(1.0 - ndv, 3.2) * calm; let tint = U.uTint.rgb; let hot = hue(tint, 0.55); let light = in.part.x; let mark = step(0.5, in.part.y) * (1.0 - step(1.5, in.part.y)); let board = step(1.5, in.part.y);
  // lit as anything is that stands there, so that it has a shape; and in slices, as it was sent
  let sun = pow(0.5 + 0.5 * dot(N, U.uSun.xyz), 1.7) * U.uSun.w; let above = 0.5 + 0.5 * N.y; let slices = wave(in.rest.y * 38.0 - U.uState.w * 0.35, 0.20); let band = exp(-10.0 * fract(in.rest.y * 0.55 - U.uState.w * 0.33));
  let n = textureSampleLevel(uNoise, uWrap, in.rest * 1.1 + vec3f(0.0, -U.uState.w * 0.10, 0.0), 0.0).g;
  let sheen = pow(max(dot(reflect(-V, N), U.uSun.xyz), 0.0), 40.0) * U.uSun.w * calm;
  var glow = tint * (0.10 + 0.62 * light) * (0.16 + 0.22 * dark + 0.74 * sun + 0.22 * above) * (0.80 + 0.30 * slices) * (0.70 + 0.6 * n);
  glow += tint * band * (0.35 + 0.35 * dark) + hot * rim * (1.5 + 1.1 * dark) - glow * mark * 0.75 + mix(tint, hot, 0.5) * mark * (0.10 + 0.55 * pow(above, 3.0) + 0.4 * band) + tint * board * 0.12 + hot * sheen * 0.7;
  glow += hot * exp(-left * 13.0) * 3.0 * (step(U.uState.x, 0.999) + step(0.001, U.uState.z));
  glow += hot * board * U.uState.y * smoothstep(0.35, 0.80, in.rest.x) * 3.0;
  let a = clamp(0.86 + 0.10 * rim, 0.0, 0.96) * smoothstep(0.5, 1.5, far);
  return vec4f(glow * U.uTint.w * smoothstep(0.5, 1.5, far), a);`}
}
`;
export const raceGhostWGSL = ghostCode(false), raceGhostDepthWGSL = ghostCode(true);
const ghost = (code, depthWrite) => (material) => {
  material.userData.wgslWorld = {
    code, layout: ['uTint', 'uSun', 'uState'].map((n) => [n, 'vec4f']), uniforms: material.uniforms, attributes: [['position'], ['normal'], ['aPart']], textures: [volume], deformation: true,
    phase: 'transparent', state: { depthTest: true, depthWrite, cullMode: 'back', blend: 'premultiplied', decal: true }, castShadow: false, onCompile: withNoise,
  };
};
export const portRaceGhost = ghost(raceGhostWGSL, false), portRaceGhostDepth = ghost(raceGhostDepthWGSL, true);

// What they leave on the snow: a band of their light, two lines where the edges went.
export const raceTrailWGSL = NOISE + /* wgsl */`
struct TrailUniforms { uLight: vec4f }      // how much light, seconds
@group(2) @binding(0) var<uniform> U: TrailUniforms;
struct TOut { @builtin(position) position: vec4f, @location(0) look: vec4f, @location(1) tint: vec4f, @location(2) near: f32 }
@vertex fn vs(@location(0) position: vec3f, @location(1) aLook: vec4f, @location(2) aTint: vec4f) -> TOut {
  var out: TOut; let world = object.modelMatrix * vec4f(position, 1.0); let seen = frame.viewMatrix * world; out.position = frame.projectionMatrix * seen; out.look = aLook; out.tint = aTint; out.near = -seen.z; return out;
}
@fragment fn fs(in: TOut) -> @location(0) vec4f {
  let u = in.look.x; let age = in.look.y; let along = in.look.z; let there = in.look.w * pow(1.0 - age, 1.5) * smoothstep(1.0, 0.80, abs(u)); if (there < 0.004) { discard; }
  let edges = exp(-abs(abs(u) - 0.60) * 15.0); let fill = smoothstep(0.66, 0.50, abs(u)); let soft = exp(-u * u * 4.5) * 0.5; let f = fract(along * 0.085 - U.uLight.y * 0.7); let run = pow(f, 6.0) * (1.0 - smoothstep(0.90, 1.0, f));
  let glow = hue(in.tint.rgb, 0.12) * edges * (0.62 + 1.7 * run) + in.tint.rgb * (0.33 * fill + 0.14 * soft + 0.55 * fill * run); let near = smoothstep(0.4, 1.6, in.near);
  return vec4f(glow * U.uLight.x * there * near, clamp((0.30 * soft + 0.80 * edges + 0.42 * fill) * there, 0.0, 0.94) * near);
}
`;
export function portRaceTrail(material) {
  material.userData.wgslWorld = {
    code: raceTrailWGSL, layout: [['uLight', 'vec4f']], uniforms: material.uniforms, attributes: [['position'], ['aLook'], ['aTint']], textures: [],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied', decal: true }, castShadow: false,
  };
}
