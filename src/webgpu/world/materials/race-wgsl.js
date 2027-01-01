// What a race is made of (src/surface/race/show.js). Little of it shines, and that little
// shines hard: wires, hairlines and edges, no wider than they have to be. What carries them is
// dark glass, so that they are seen on snow in the sun, which is as bright as light gets, as
// well as at night; it has the sky in it, and lets through what is behind.
import { sharedVolume } from './landing-wash-wgsl.js';

const NOISE = /* wgsl */`
fn hue(c: vec3f, much: f32) -> vec3f { return mix(c, vec3f(1.0), much); }
// a line a wave wide, never thinner than it can be drawn
fn wave(x: f32, thick: f32) -> f32 { let w = fwidth(x); let d = abs(fract(x) - 0.5); return (1.0 - smoothstep(thick, thick + max(w, 0.02), d)) * min(1.0, 0.30 / max(w, 1e-4)); }
`;
const LINES = /* wgsl */`
// A line along d = 0, half as wide as 'half' and never under 'least' pixels: what it is widened by it loses in light
fn thin(d: f32, half: f32, least: f32) -> f32 { let w = max(fwidth(d), 1e-6); let h = max(half, least * w); return (1.0 - smoothstep(h - 0.5 * w, h + 0.5 * w, abs(d))) * pow(half / h, 0.45); }
// one at every whole x; far off, where they run together, as much light as they had
fn comb(x: f32, half: f32, least: f32) -> f32 { let w = max(fwidth(x), 1e-6); let h = max(half, least * w); let d = abs(fract(x + 0.5) - 0.5); return mix((1.0 - smoothstep(h - 0.5 * w, h + 0.5 * w, d)) * pow(half / h, 0.6), 2.0 * half, smoothstep(0.22, 0.45, w)); }
fn burning(d: f32, half: f32, least: f32, tint: vec3f) -> vec3f { return tint * thin(d, half, least) * 2.2 + hue(tint, 0.80) * thin(d, half * 0.42, 0.0) * 3.4; }
fn chance(n: f32) -> f32 { return fract(sin(n * 12.9898 + 4.1) * 43758.547); }
`;

export const raceLightWGSL = NOISE + LINES + /* wgsl */`
struct LightUniforms {
  uTint: vec4f,      // what shines; how much
  uDeep: vec4f,      // the glass; how much it holds back
  uState: vec4f,     // how far it has grown, how it flares, how far it is gone, seconds
  uPlace: vec4f,     // gates: half the way between the masts, how high each of them stands; 1 for the last. Ramps: half their width, their length, their height
  uKind: vec4f,      // 0 the masts, 1 the line between them, 2 a ramp, 3 what hangs between them; where somebody went through it: across, up, seconds ago
  uSun: vec4f,       // toward the sun; how much of it there is
  uSky: vec4f,       // the light of the sky, for the glass to throw back
}
@group(2) @binding(0) var<uniform> U: LightUniforms;
@group(2) @binding(1) var uNoise: texture_3d<f32>;
@group(2) @binding(2) var uWrap: sampler;
struct LOut { @builtin(position) position: vec4f, @location(0) world: vec3f, @location(1) normal: vec3f, @location(2) look: vec4f, @location(3) at: vec2f, @location(4) spread: f32 }
@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) aLook: vec4f, @location(3) uv: vec2f) -> LOut {
  var out: LOut; var p = position; out.spread = 1.0; out.normal = (object.modelMatrix * vec4f(normal, 0.0)).xyz;
  if (U.uKind.x < 0.5) { p.x += aLook.w * U.uPlace.x; p.y += select(U.uPlace.z, U.uPlace.y, aLook.w < 0.0); }
  var world = object.modelMatrix * vec4f(p, 1.0);
  if (U.uKind.x < 0.5 && aLook.z > 0.5) {
    // the wire and the air about it have no width of their own: one is a pixel or two across from wherever it is seen
    let to = frame.cameraPosition - world.xyz; let far = length(to); let pixel = 2.0 * far / (frame.projectionMatrix[1][1] * max(frame.viewport.w, 1.0));
    if (aLook.z < 1.5) { let r = max(aLook.x, 1.15 * pixel * step(0.001, aLook.x)); out.spread = pow(clamp(aLook.x / max(r, 1e-5), 0.0, 1.0), 0.35); world = vec4f(world.xyz + normalize(out.normal) * r, 1.0); }
    else { let s = cross(normalize(out.normal), to / max(far, 1e-3)); world = vec4f(world.xyz + s / max(length(s), 1e-3) * uv.x * aLook.w * max(aLook.x, 7.0 * pixel), 1.0); }
  }
  out.world = world.xyz; out.look = aLook; out.at = uv;
  out.position = frame.projectionMatrix * frame.viewMatrix * world; return out;
}
fn haze(p: vec3f) -> vec2f { return textureSampleLevel(uNoise, uWrap, p, 0.0).rg; }
// what the glass throws back: the sky over it, the ground under it, and the sun
fn thrown(N: vec3f, V: vec3f, up: f32) -> vec4f {
  let R = reflect(-V, N); let f = 0.045 + 0.955 * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.0); let sky = U.uSky.rgb * mix(0.35, mix(1.35, 0.75, smoothstep(0.05, 0.8, R.y)), smoothstep(-0.12, 0.10, R.y));
  let s = max(dot(R, U.uSun.xyz), 0.0); return vec4f(sky * f + vec3f(1.0, 0.93, 0.82) * U.uSun.w * (pow(s, 900.0) * 9.0 + pow(s, 60.0) * 0.16) * (0.25 + f), f);
}
@fragment fn fs(in: LOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let time = U.uState.w; let away = frame.cameraPosition - in.world; let far = length(away); let V = away / max(far, 1e-3);
  let N = normalize(in.normal) * select(-1.0, 1.0, front); let ndv = clamp(abs(dot(N, V)), 0.0, 1.0); let last = U.uPlace.w;
  let q = in.look.xy; let tint = U.uTint.rgb; let hot = hue(tint, 0.72);
  // light: of itself, and by how much of the sun there is; still: what of it is only thrown back; hold: what it keeps from behind it
  var glow = vec3f(0.0); var still = vec3f(0.0); var hold = 0.0; var whole = 1.0; var seed = 0.0; var takes = 1.0;
  if (U.uKind.x > 2.5) {
    // Between the masts: beams from one to the other as of a light gate that times who comes by, and hairs of light that thin out from each
    let half = U.uPlace.x; let x = in.at.x; let up = q.y; let edge = (1.0 - abs(x)) * half; let cell = q.x / 0.17; let id = floor(cell + 0.5); let some = chance(id);
    let flow = smoothstep(0.30, 0.95, haze(vec3f(id * 0.37, up * 0.10 - time * (0.10 + 0.12 * some), 0.3)).y); let high = 1.0 - smoothstep(0.15 + 0.5 * some, 0.45 + 0.55 * some, in.at.y);
    let hairs = comb(cell, 0.020, 0.55) * (0.15 + 0.85 * some) * (0.25 + 1.3 * flow);
    // somebody went through: the beams are cut where they did, and the hairs light up outward from there
    let went = U.uKind.w < 3.0; let away2 = length(vec2f(q.x - U.uKind.y, up - U.uKind.z)); let wave2 = U.uKind.w * 13.0; let ring = select(0.0, (exp(-abs(away2 - wave2) * 1.5) + 0.25 * step(away2, wave2)) * exp(-U.uKind.w * 2.4), went); let cut = select(1.0, smoothstep(wave2 - 0.6, wave2 + 0.2, abs(q.x - U.uKind.y)), went);
    let run = pow(fract(abs(q.x) * 0.055 - time * 0.55), 10.0);
    let beam = thin(up - 0.62, 0.010, 0.9); let lit = burning(up - 0.62, 0.010, 0.9, tint); let beside = thin(up - 0.50, 0.0035, 0.5) + thin(up - 0.74, 0.0035, 0.5); let air = exp(-abs(up - 0.62) * 9.0);
    let there = exp(-edge * 0.95) * high; let film = exp(-edge * 0.55) * high;
    glow = lit * cut * (1.0 + 1.6 * run) + tint * (beside * cut * 1.3 + hairs * (there * 2.4 + ring * high * 3.0) + film * 0.10 + air * cut * 0.11 + ring * high * 0.20);
    hold = max(beam * 0.95 * cut, clamp(air * 0.16 * cut + hairs * there * 0.85 + film * 0.14 + ring * high * 0.14, 0.0, 0.8));
    whole = smoothstep(2.0, 9.0, far); takes = 0.25;
    let stays = (1.0 - in.at.y) * 0.5 + 0.5 * some + 0.2 - U.uState.z * 1.4; whole *= smoothstep(0.0, 0.25, stays); let grown = U.uState.x * 1.25 - (1.0 - abs(x)) * 0.9 - in.at.y * 0.2; whole *= smoothstep(0.0, 0.12, grown); seed = 3.0;
  } else if (U.uKind.x > 1.5) {
    // A ramp: a sheet of smoked glass drawn up out of the ground, with its edges, the way up it and its lip in light
    let high = max(in.look.z, 0.0); let along = q.y; let side = abs(q.x); let half = U.uPlace.x; let long = U.uPlace.y; let climb = clamp((along + long) / long, 0.0, 1.0); let ridge = max(U.uPlace.z * climb * climb * (1.25 - 0.25 * climb), 0.02);
    let back = smoothstep(0.0, 0.06, along); let flank = smoothstep(half - 0.10, half - 0.02, side); let falls = max(back, flank); let down = clamp(high / ridge, 0.0, 1.0); let n = haze(vec3f(q * 0.21, 0.7)); let warm = vec3f(1.0, 0.36, 0.055); let bright = hue(warm, 0.60);
    let mirror = thrown(N, V, 1.0); let deep = high / max(ndv, 0.25);
    // on it: lines along it and across, drawn in the glass and hardly there
    let grid = (comb(q.x / 0.62 + 0.5, 0.010, 0.5) * 0.7 + comb(along / 0.5, 0.008, 0.5) * 0.5) * (1.0 - falls);
    // the way up: three lines side by side, each thinner than the last, and light that runs up through them
    let s = (along + side * 1.15) / 2.7; let f = fract(s) * 2.7; let w = max(fwidth(s) * 2.7, 1e-5); let ends = smoothstep(half - 0.38, half - 0.44, side) * smoothstep(-long + 0.5, -long + 2.4, along) * (1.0 - smoothstep(-0.30, -0.22, along));
    let bars = (smoothstep(1.10 - w, 1.10, f) - smoothstep(1.30, 1.30 + w, f)) + 0.62 * (smoothstep(1.48 - w, 1.48, f) - smoothstep(1.57, 1.57 + w, f)) + 0.38 * (smoothstep(1.74 - w, 1.74, f) - smoothstep(1.78, 1.78 + w, f)); let pulse = exp(-5.5 * fract(climb * 0.85 - time * 0.62 + 0.15)); let arrow = clamp(bars, 0.0, 1.0) * ends;
    let rail = thin(side - half + 0.07, 0.018, 0.9) * smoothstep(0.03, 0.16, high) * (1.0 - back); let inner = thin(side - half + 0.20, 0.004, 0.5) * smoothstep(0.03, 0.16, high) * (1.0 - back);
    let lw = max(fwidth(along), 1e-6); let lh = max(0.030, 1.2 * lw); let lip = (1.0 - smoothstep(lh - 0.5 * lw, lh + 0.5 * lw, abs(along + 0.055))) * smoothstep(half - 0.04, half - 0.09, side); let near = exp(-max(-along - 0.05, 0.0) * 3.4) * (1.0 - back) * (1.0 - flank); let foot = thin(along + long - 0.55, 0.008, 0.7) * (1.0 - flank);
    // down its sides light runs like water down a pane, and is gone before the ground
    let strand = mix(along, q.x, back * (1.0 - flank)) / 0.13; let threads = comb(strand, 0.030, 0.5) * (0.2 + 0.8 * chance(floor(strand + 0.5))) * falls * smoothstep(0.05, 1.0, down) * smoothstep(0.05, 0.4, ridge);
    glow = tint * (grid * 0.42 + inner * 1.4 + threads * mix(1.5, 0.5, back) + falls * down * down * mix(0.16, 0.04, back) + rail * 1.6) + hot * (rail * 2.2 + foot * 1.6) + warm * (arrow * (1.7 + 2.2 * pulse) + near * 0.30 + lip * 3.2) + bright * (arrow * pulse * pulse * 1.6 + lip * 2.6);
    still = mirror.rgb * mix(1.0, 0.45, falls); hold = mix((0.46 + 0.30 * (1.0 - exp(-deep * 0.9)) + 0.10 * (n.y - 0.5)) * smoothstep(0.0, 0.14, high), mix(0.58, 0.30, back) * down * smoothstep(0.02, 0.2, ridge), falls); hold = max(mix(hold, 0.92, mirror.w * 0.85 * (1.0 - falls)), max(max(arrow * 0.90, max(rail, lip)), max(grid * 0.20, threads * 0.75)));
    whole = smoothstep(0.0, 0.05, high); seed = n.x; takes = 0.3;
    let grown = U.uState.x * (long + 3.0) - (along + long); if (grown < 0.0) { discard; } glow += hot * exp(-grown * 5.0) * 4.0 * step(U.uState.x, 0.999);
  } else if (U.uKind.x > 0.5) {
    // The line on the ground between the masts, and the light of it all on what lies about
    let half = U.uPlace.x; let edge = (1.0 - abs(in.at.x)) * half; let v = q.y; let sides = smoothstep(0.0, 0.25, edge); let n = haze(vec3f(q * 0.33, 0.2));
    let core = thin(v, 0.018, 0.9) * sides; let lit = burning(v, 0.018, 0.9, tint) * sides; let pool = exp(-(edge * edge + v * v) * 0.9); let spill = (exp(-abs(v) * 2.0) * 0.55 * sides + pool * 0.75) * (0.75 + 0.5 * n.y) * smoothstep(2.5, 1.9, abs(v));
    let metre = comb(q.x, 0.010, 0.6) * smoothstep(0.10, 0.11, v) * smoothstep(0.34, 0.33, v) * sides;
    // the last: squares as such a line has always had, two rows of them
    let cell = vec2f(q.x / 0.5, v / 0.5 + 0.5); let w = max(fwidth(cell.x), fwidth(cell.y)); let c = abs(fract(cell * 0.5) * 2.0 - 1.0) - 0.5; let soft = clamp(c / max(w, 1e-4) * 0.9, vec2f(-0.5), vec2f(0.5)); let square = 0.5 - 2.0 * soft.x * soft.y * (1.0 - smoothstep(0.5, 1.4, w)); let rows = last * smoothstep(0.52, 0.49, abs(v)) * smoothstep(0.1, 0.8, edge);
    glow = lit * (1.0 - rows) + tint * (spill * 0.36 * (1.0 - rows) + metre * 1.1 * (1.0 - last)) + vec3f(0.92, 0.86, 0.74) * rows * square * 0.55 + hot * rows * thin(abs(v) - 0.53, 0.010, 0.7) * 2.5; hold = max(max(core * 0.95, rows * 0.88), spill * 0.34 + metre * 0.4);
    whole = mix(smoothstep(1.5, 6.0, far), 1.0, max(core, rows)); takes = 0.35 * core + 0.1; seed = n.x;
    let grown = U.uState.x * 1.1 - abs(in.at.x); if (grown < 0.0) { discard; } glow += hot * exp(-grown * 14.0) * 2.0 * core * step(U.uState.x, 0.999);
  } else {
    // A mast
    let t = in.at.y; let run = exp(-7.0 * fract(t * 0.9 - time * 0.45)); let n = haze(vec3f(q * 0.42, in.look.w)); let first = smoothstep(0.0, 0.06, t); let lengths = comb(q.y / 0.74, 0.011, 0.0); let notches = comb(q.y / 0.25, 0.012, 0.5);
    if (in.look.z > 1.5) {
      let u = in.at.x; let a = exp(-u * u * 5.0) - 0.0067; glow = tint * a * (0.15 + 0.22 * run) * smoothstep(0.09, 0.25, t) * smoothstep(0.96, 0.80, t); hold = a * 0.16 * smoothstep(0.09, 0.25, t) * smoothstep(0.96, 0.80, t); takes = 1.0; whole = smoothstep(1.2, 5.0, far);
    } else if (in.look.z > 0.5) {
      // (dark for a finger's breadth every so often: it is made in lengths)
      let joint = 1.0 - lengths * (1.0 - smoothstep(18.0, 40.0, far)); let beacon = smoothstep(0.885, 0.925, t);
      let middle = smoothstep(0.62, 0.97, ndv) * in.spread; glow = (tint * (2.2 + 2.2 * run + 1.6 * beacon) + hue(tint, 0.80) * middle * (2.4 + 5.0 * run + 4.0 * beacon)) * joint; hold = 0.96 * mix(1.0, in.spread, 0.3);
    } else {
      let mirror = thrown(N, V, 1.0); let gap = exp(-abs(q.x + 0.030) * 26.0); let lit = smoothstep(0.10, 0.30, t) * smoothstep(0.97, 0.80, t); let rim = smoothstep(0.90, 0.995, abs(in.at.x));
      let marks = notches * smoothstep(0.020, 0.030, q.x) * smoothstep(0.062, 0.052, q.x) * (1.0 - smoothstep(10.0, 24.0, far));
      still = mirror.rgb + U.uSky.rgb * 0.05 * rim; glow = tint * (gap * lit * (0.16 + 0.45 * run) + marks * 0.5 * lit + rim * 0.10 * lit); hold = mix(0.86, 0.97, mirror.w); takes = 0.06;
    }
    seed = n.x * 0.24 + t * 0.84; let grown = U.uState.x * 1.12 - t; if (grown < 0.0) { discard; } glow += hot * exp(-grown * 26.0) * 5.0 * step(U.uState.x, 0.999) * step(in.look.z, 1.5); whole *= first;
  }
  let flare = U.uState.y; glow = glow * (1.0 + 2.2 * flare * (0.3 + 0.7 * takes)) + hot * flare * 0.5 * takes * hold;
  if (U.uState.z > 0.0) { let left = seed * 1.15 + 0.06 - U.uState.z * 1.25; if (left < 0.0) { discard; } glow += mix(tint, hot, exp(-left * 60.0)) * exp(-left * 22.0) * 2.2 * smoothstep(0.0, 0.1, U.uState.z) * step(seed, 2.0) * hold; whole *= 1.0 - smoothstep(0.7, 1.0, U.uState.z); }
  // whoever goes through one is not blinded by it
  whole *= smoothstep(0.35, 1.6, far); let a = clamp(hold, 0.0, 0.97) * whole;
  return vec4f(glow * U.uTint.w * whole + (U.uDeep.rgb * (0.15 + U.uSky.rgb) + still) * a, a);
}
`;

const volume = { binding: 1, uniform: 'uNoise', kind: '3d', sampler: { binding: 2 } };
const withNoise = (mat, renderer) => { mat.userData.wgslWorld.uniforms = { ...mat.uniforms, uNoise: { value: sharedVolume(renderer, mat.uniforms.uNoise.value) } }; };
export function portRaceLight(material) {
  material.userData.wgslWorld = {
    code: raceLightWGSL, layout: ['uTint', 'uDeep', 'uState', 'uPlace', 'uKind', 'uSun', 'uSky'].map((n) => [n, 'vec4f']), uniforms: material.uniforms, attributes: [['position'], ['normal'], ['aLook'], ['uv']], textures: [volume],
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
  let calm = 1.0 / (1.0 + 6.0 * turns * turns + 0.6 * turns); let dark = saturate(2.0 - 2.0 * U.uSun.w); let ndv = saturate(dot(N, V)); let rim = pow(1.0 - ndv, 4.5) * calm; let edge = pow(1.0 - ndv, 1.9) * calm; let tint = U.uTint.rgb; let hot = hue(tint, 0.55); let light = in.part.x; let mark = step(0.5, in.part.y) * (1.0 - step(1.5, in.part.y)); let board = step(1.5, in.part.y);
  // lit as anything is that stands there, so that it has a shape; and in slices, as it was sent
  let sun = pow(0.5 + 0.5 * dot(N, U.uSun.xyz), 1.7) * U.uSun.w; let above = 0.5 + 0.5 * N.y; let slices = wave(in.rest.y * 38.0 - U.uState.w * 0.35, 0.20); let band = exp(-10.0 * fract(in.rest.y * 0.55 - U.uState.w * 0.33));
  let n = textureSampleLevel(uNoise, uWrap, in.rest * 1.1 + vec3f(0.0, -U.uState.w * 0.10, 0.0), 0.0).g;
  let sheen = pow(max(dot(reflect(-V, N), U.uSun.xyz), 0.0), 40.0) * U.uSun.w * calm;
  var glow = tint * (0.16 + 0.60 * light) * (0.20 + 0.16 * dark + 0.46 * sun + 0.18 * above) * (0.90 + 0.22 * slices) * (0.85 + 0.3 * n);
  glow += tint * band * (0.16 + 0.22 * dark) + tint * edge * (0.85 + 0.55 * dark) + hot * rim * (1.1 + 0.6 * dark) - glow * mark * 0.75 + mix(tint, hot, 0.5) * mark * (0.10 + 0.40 * pow(above, 3.0) + 0.3 * band) + tint * board * 0.10 + hot * sheen * 0.10;
  glow += hot * exp(-left * 13.0) * 3.0 * (step(U.uState.x, 0.999) + step(0.001, U.uState.z));
  glow += hot * board * U.uState.y * smoothstep(0.35, 0.80, in.rest.x) * 3.0;
  let a = clamp(0.74 + 0.10 * light + 0.24 * edge, 0.0, 0.95) * smoothstep(0.5, 1.5, far);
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

// What they leave on the ground: for a moment, and no more than a breath of their light.
export const raceTrailWGSL = NOISE + /* wgsl */`
struct TrailUniforms { uLight: vec4f }      // how much light, seconds
@group(2) @binding(0) var<uniform> U: TrailUniforms;
struct TOut { @builtin(position) position: vec4f, @location(0) look: vec4f, @location(1) tint: vec4f, @location(2) near: f32 }
@vertex fn vs(@location(0) position: vec3f, @location(1) aLook: vec4f, @location(2) aTint: vec4f) -> TOut {
  var out: TOut; let world = object.modelMatrix * vec4f(position, 1.0); let seen = frame.viewMatrix * world; out.position = frame.projectionMatrix * seen; out.look = aLook; out.tint = aTint; out.near = -seen.z; return out;
}
@fragment fn fs(in: TOut) -> @location(0) vec4f {
  let u = in.look.x; let there = in.look.w * pow(1.0 - in.look.y, 2.4) * smoothstep(0.6, 3.0, in.near); if (there < 0.004) { discard; }
  let soft = max(exp(-u * u * 5.0) - 0.0067, 0.0); let w = max(fwidth(u), 1e-5); let h = max(0.07, 0.7 * w); let core = (1.0 - smoothstep(h - 0.5 * w, h + 0.5 * w, abs(u))) * sqrt(0.07 / h);
  return vec4f(in.tint.rgb * U.uLight.x * (0.10 * soft + 0.30 * core) * there, clamp((0.08 * soft + 0.22 * core) * there, 0.0, 0.4));
}
`;
export function portRaceTrail(material) {
  material.userData.wgslWorld = {
    code: raceTrailWGSL, layout: [['uLight', 'vec4f']], uniforms: material.uniforms, attributes: [['position'], ['aLook'], ['aTint']], textures: [],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied', decal: true }, castShadow: false,
  };
}
