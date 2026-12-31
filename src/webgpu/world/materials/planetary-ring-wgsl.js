import { MIST_REACH, RING_LAYOUT, RING_MAP, ringLightWGSL, ringPlaceWGSL, ringRockWGSL, ringSheetWGSL, ringUniforms } from '../../../ring-optics.js';
import { REACH } from '../../../ring-rocks.js';
import { FAR_RATIO } from '../../../ring-chip-hull.js';
import { portRingWreck, WRECK } from './ring-wreck-wgsl.js';
// The rings of planets and giants (src/rings.js, src/ring-debris.js): the sheet, the
// haze near the eye, and the rocks. All of them read one description of the ring.

export const head = (more = '') => /* wgsl */`
${more || ringUniforms('RingUniforms')}
@group(2) @binding(0) var<uniform> U: RingUniforms;
@group(2) @binding(1) var ringMap: texture_2d<f32>;
fn ringPixel() -> f32 { return 2.0 / (frame.projectionMatrix[1][1] * max(frame.viewport.w, 1.0)); }
`;

const sheetLayout = [...RING_LAYOUT, ['uArc', 'f32']];
export const uniformsOf = (layout) => `struct RingUniforms {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

export const planetaryRingWGSL = /* wgsl */`
${head(uniformsOf(sheetLayout))}
${ringPlaceWGSL}
${ringLightWGSL}
${ringSheetWGSL}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) rel: vec3f,
}
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  // The disk lies in its own XY plane. Turn it into the eye's place in the ring.
  out.rel = vec3f(position.x * U.uEye.z + position.y * U.uEye.w - U.uEye.x, -U.uEye.y,
    position.y * U.uEye.z - position.x * U.uEye.w);
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let t = length(in.rel);
  if (U.uRim.w > 0.5 && t < ${MIST_REACH}.0) { discard; }
  // The half of the disk behind the planet's air is drawn before it, the other after it.
  let here = vec3f(U.uEye.x + in.rel.x, 0.0, in.rel.z);
  let facing = dot(here, -in.rel);
  if ((U.uArc < 0.0 && facing > 0.0) || (U.uArc > 0.0 && facing <= 0.0)) { discard; }
  let sheet = ringSheet(in.rel / t, ringPixel());
  if (sheet.cover * U.uSlab.y < 0.0015) { discard; }
  return vec4f(sheet.light * U.uSlab.y, sheet.cover * U.uSlab.y);
}
`;

const sheetState = { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied' };

export function portPlanetaryRing(material) {
  material.userData.wgslWorld = {
    code: planetaryRingWGSL, layout: sheetLayout, uniforms: material.uniforms, textures: [RING_MAP],
    attributes: [['position']], phase: 'transparent', castShadow: false, state: sheetState,
  };
  return material;
}

// The ring within reach of the eye, on the inside of a box that goes with it.
const mistWGSL = /* wgsl */`
${head()}
${ringPlaceWGSL}
${ringLightWGSL}
${ringSheetWGSL}
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) way: vec3f,
}
@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  out.way = position;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let way = normalize(in.way);
  let cross = -U.uEye.y / select(way.y, 0.0000001, abs(way.y) < 0.0000001);
  if (cross >= ${MIST_REACH}.0) {
    // The disk has this one, unless the line meets the plane beyond the ring's edges.
    let u = U.uSlab.x + ringAway(way * cross).x * U.uSpan.w;
    if (u > 0.0 && u < 1.0) { discard; }
  }
  let sheet = ringSheet(way, ringPixel());
  let seen = sheet.cover * U.uSlab.y;
  if (seen < 0.0002) { discard; }
  /* @motion
  let spot = way * max(sheet.range, 1.0);
  motionClip = CameraPairData.previous.projectionMatrix * (ObjectPairData.previous.modelViewMatrix * vec4f(spot + U.uMoved.xyz, 1.0));
  let hit = frame.projectionMatrix * (object.modelViewMatrix * vec4f(spot, 1.0));
  let rush = smoothstep(0.004, 0.06, length(U.uMoved.xyz) / max(sheet.range, 1.0));
  motionSurface = vec3f(clamp(hit.z / max(0.00001, hit.w), 0.0, 1.0), seen * mix(0.03, 0.6, rush), seen * mix(0.05, 0.8, rush));
  */
  return vec4f(sheet.light * U.uSlab.y, seen);
}
`;

export function portRingDust(material) {
  material.userData.wgslWorld = {
    code: mistWGSL, layout: RING_LAYOUT, uniforms: material.uniforms, textures: [RING_MAP],
    attributes: [['position']], phase: 'transparent', castShadow: false,
    state: { ...sheetState, cullMode: 'front' },
  };
  return material;
}

// What a rock is made of, by its lot, in the colours of the lane it goes in.
const rockToneWGSL = /* wgsl */`
fn rockLot(chance: vec4u, k: u32) -> f32 { return fract(ringPart(chance.w) * f32(1u << (k * 5u + 1u))); }
fn rockTone(lane: vec3f, chance: vec4u) -> vec4f {
  let lot = rockLot(chance, 0u);
  let kind = rockLot(chance, 1u);
  let grey = dot(lane, vec3f(0.3, 0.55, 0.15));
  // Most are the ring's own dusty ice; some have a dark rind, a few are clean.
  var tone = mix(lane, vec3f(grey), 0.25) * (0.66 + 0.38 * lot);
  tone = mix(tone, mix(lane, vec3f(grey), 0.45) * vec3f(0.40, 0.37, 0.345), smoothstep(0.80, 0.86, kind));
  let clean = 1.0 - smoothstep(0.045, 0.09, kind);
  tone = mix(tone, mix(vec3f(grey), vec3f(0.78, 0.83, 0.86), 0.6), clean);
  return vec4f(tone, clean);
}
`;

// Rocks too small in the picture to have a shape: a lit ball each, down to a hundredth of a pixel.
const farWGSL = /* wgsl */`
${head()}
${ringPlaceWGSL}
${ringRockWGSL}
${ringLightWGSL}
${rockToneWGSL}
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) spot: vec3f,
  @location(1) @interpolate(flat) sunA: vec4f,
  @location(2) @interpolate(flat) sunB: vec3f,
  @location(3) @interpolate(flat) litA: vec3f,
  @location(4) @interpolate(flat) litB: vec3f,
  @location(5) @interpolate(flat) rest: vec4f,
}
@vertex fn vs(@location(0) position: vec3f, @location(1) block: u32, @location(2) broken: vec2u) -> VOut {
  var out: VOut;
  let index = u32(position.z);
  let gone = select(broken.x, broken.y, index > 31u);
  if (((gone >> (index & 31u)) & 1u) == 1u) { return out; }
  let level = i32(block >> 16u);
  let whole = U.uCellAt[level];
  let turns = whole.z >> 3u;
  let along = (whole.y >> 3u) + i32(block & 255u) - ${REACH / 8};
  let corner = vec2i(((whole.x >> 3u) + i32((block >> 8u) & 255u) - ${REACH / 8}) * 8, (along + select(0, turns, along < 0) - select(0, turns, along >= turns)) * 8);
  let cell = vec2u(corner) + vec2u(index & 7u, index >> 3u);
  // The block as a whole, before anything is worked out for its rocks.
  let mv = object.modelViewMatrix;
  let wide = rockCell[level].x * 8.0;
  var dj = corner.y - whole.y;
  if (dj * 2 > whole.z) { dj -= whole.z; } else if (dj * 2 < -whole.z) { dj += whole.z; }
  let mid = vec2f((f32(corner.x - whole.x) - U.uCell[level].x) * rockCell[level].x + 0.5 * wide, (f32(dj) - U.uCell[level].y + 4.0) * U.uCell[level].w);
  let arc = sin(0.5 * mid.y);
  let r = U.uEye.x + mid.x;
  let ball = (mv * vec4f(mid.x - 2.0 * r * arc * arc, -U.uEye.y, r * sin(mid.y), 1.0)).xyz;
  let size8 = 0.75 * wide + rockCell[level].w + 130.0 * f32(level == 0);
  let lens = vec2f(frame.projectionMatrix[0][0], frame.projectionMatrix[1][1]);
  if (any(abs(ball.xy) * lens + ball.z > size8 * sqrt(lens * lens + 1.0))) { return out; }
  let rock = ringRock(level, cell);
  if (rock.radius <= 0.0) { return out; }
  let d = length(rock.place);
  let reach = rockCell[level].x * ${REACH}.0;
  let edge = 1.0 - smoothstep(0.72, 0.97, max(abs(rock.place.x), abs(rock.place.z)) / reach);
  let near = smoothstep(${(FAR_RATIO * .84).toFixed(1)}, ${FAR_RATIO.toFixed(1)}, d / rock.radius);
  let pixel = ringPixel();
  let size = rock.radius * 0.94 / (d * pixel);
  let drawn = max(size, 0.62);
  let part = (size / drawn) * (size / drawn) * edge * near * U.uSlab.y;
  if (part < 0.012) { return out; }
  // (its front stands as near as the front of the shape that takes its place)
  let clip = frame.projectionMatrix * mv * vec4f(rock.place * (1.0 - min(0.5, 1.6 * rock.radius / d)), 1.0);
  let spot = position.xy * (drawn * 1.18 + 0.75);
  out.position = clip + vec4f(spot * 2.0 / frame.viewport.zw * clip.w, 0.0, 0.0);
  out.spot = vec3f(spot, drawn);
  let toEye = -rock.place / d;
  let right = vec3f(mv[0].x, mv[1].x, mv[2].x);
  let up = vec3f(mv[0].y, mv[1].y, mv[2].y);
  let veil = ringVeilTo(rock.place, rock.lane);
  let tone = rockTone(rock.lane.rgb, rock.chance).rgb;
  let mist = ringMist(d);
  let height = U.uEye.y + rock.place.y;
  out.sunA = vec4f(dot(U.uSunA.xyz, right), dot(U.uSunA.xyz, up), dot(U.uSunA.xyz, toEye), part);
  out.sunB = vec3f(dot(U.uSunB.xyz, right), dot(U.uSunB.xyz, up), dot(U.uSunB.xyz, toEye));
  out.litA = tone * U.uFluxA.rgb * ringShade(rock.place, U.uSunA).rgb * (ringReach(height, 0.5 * rock.lane.w, mist, U.uSunA) * veil.a);
  out.litB = tone * U.uFluxB.rgb * ringShade(rock.place, U.uSunB).rgb * (ringReach(height, 0.5 * rock.lane.w, mist, U.uSunB) * veil.a);
  out.rest = vec4f(tone * ringAmbient(rock.place) * veil.a + veil.rgb, 6.2831853 * ringPart(rock.chance.w));
  return out;
}
fn ballLight(n: vec3f, sun: vec3f) -> f32 {
  return 1.45 * max(dot(n, sun), 0.0) + 0.05 * max(0.4 + dot(n, sun), 0.0);
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  // Once it covers a few pixels it is seen to be no ball.
  let lot = in.rest.w;
  let uneven = 0.17 * smoothstep(1.2, 3.0, in.spot.z);
  let round = in.spot.xy / max(length(in.spot.xy), 0.001);
  let twice = vec2f(round.x * round.x - round.y * round.y, 2.0 * round.x * round.y);
  let thrice = vec2f(twice.x * round.x - twice.y * round.y, twice.x * round.y + twice.y * round.x);
  let away = length(in.spot.xy) * (1.0 + uneven * (dot(twice, vec2f(cos(lot), sin(lot))) + 0.5 * dot(thrice, vec2f(cos(lot * 7.0), sin(lot * 7.0)))));
  let cover = clamp(in.spot.z + 0.5 - away, 0.0, 1.0) * in.sunA.w;
  if (cover < 0.004) { discard; }
  let flat = in.spot.xy / max(in.spot.z, away);
  var n = vec3f(flat, sqrt(max(0.0, 1.0 - dot(flat, flat))));
  n = normalize(n + uneven * 2.6 * sin(n.yzx * 3.3 + vec3f(lot * 3.0, lot * 5.0, lot * 11.0)));
  return vec4f(in.rest.rgb + in.litA * ballLight(n, in.sunA.xyz) + in.litB * ballLight(n, in.sunB), cover);
}
`;

// The rocks near enough to have a shape. Each step of detail starts as the last one left off.
const hullLayout = [...RING_LAYOUT, ['uDetail', 'vec4f']];
const rockVertexWGSL = /* wgsl */`
fn rockTurn(chance: vec4u, radius: f32) -> vec4f {
  let z = 2.0 * ringPart(chance.z) - 1.0;
  let a = 6.2831853 * rockLot(chance, 2u);
  let s = sqrt(max(0.0, 1.0 - z * z));
  let spin = (rockLot(chance, 0u) - 0.5) * 0.42 / pow(max(radius, 0.2), 0.45);
  let half = 0.5 * (6.2831853 * fract(ringPart(chance.z) * 512.0) + U.uSlab.z * spin);
  return vec4f(vec3f(s * cos(a), z, s * sin(a)) * sin(half), cos(half));
}
fn rockStretch(chance: vec4u) -> vec3f {
  return vec3f(0.92 + 0.42 * fract(ringPart(chance.y) * 256.0), 0.70 + 0.30 * fract(ringPart(chance.y) * 1024.0), 0.88 + 0.20 * fract(ringPart(chance.x) * 256.0));
}
@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) parent: vec3f, @location(3) parentNormal: vec3f,
  @location(4) cell: vec4u) -> VOut {
  var out: VOut;
  let rock = ringRock(i32(cell.z), cell.xy);
  let d = length(rock.place);
  let grown = 1.0 - smoothstep(0.66, 0.98, d / max(rock.radius, 0.0001) / U.uDetail.x);
  let stretch = rockStretch(rock.chance);
  let turn = rockTurn(rock.chance, rock.radius);
  let shape = mix(parent, position, grown) * stretch;
  let p = rock.place + turned(turn, shape) * rock.radius;
  out.place = p;
  out.grain = shape * rock.radius;
  out.hollow = smoothstep(0.62, 1.02, length(mix(parent, position, grown)));
  out.normal = mix(parentNormal, normal, grown) / stretch;
  out.turn = turn;
  out.tone = rockTone(rock.lane.rgb, rock.chance);
  let mist = ringMist(d);
  let height = U.uEye.y + rock.place.y;
  let veil = ringVeilTo(rock.place, rock.lane);
  let a = ringShade(rock.place, U.uSunA);
  let b = ringShade(rock.place, U.uSunB);
  out.litA = vec4f(U.uFluxA.rgb * a.rgb * ringReach(height, 0.5 * rock.lane.w, mist, U.uSunA), rock.radius);
  out.litB = vec4f(U.uFluxB.rgb * b.rgb * ringReach(height, 0.5 * rock.lane.w, mist, U.uSunB), ringPart(rock.chance.w));
  out.rest = ringAmbient(rock.place);
  out.haze = veil;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(p, 1.0);
  return out;
}
`;
export const hullWGSL = (fine, vertex = rockVertexWGSL, layout = hullLayout, least = 1.2) => /* wgsl */`
${head(uniformsOf(layout))}
@group(2) @binding(2) var rockColor: texture_2d<f32>;
@group(2) @binding(3) var rockColorSampler: sampler;
@group(2) @binding(4) var rockNormal: texture_2d<f32>;
@group(2) @binding(5) var rockNormalSampler: sampler;
${ringPlaceWGSL}
${ringRockWGSL}
${ringLightWGSL}
${rockToneWGSL}
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) place: vec3f,
  @location(1) grain: vec3f,
  @location(2) normal: vec3f,
  @location(3) @interpolate(flat) turn: vec4f,
  @location(4) @interpolate(flat) tone: vec4f,
  @location(5) @interpolate(flat) litA: vec4f,
  @location(6) @interpolate(flat) litB: vec4f,
  @location(7) @interpolate(flat) rest: vec3f,
  @location(8) @interpolate(flat) haze: vec4f,
  @location(9) hollow: f32,
}
fn turned(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
${vertex}
struct Skin { value: f32, bump: vec3f }
fn skin(at: vec3f, w: vec3f) -> Skin {
  var s: Skin;
  let nx = textureSample(rockNormal, rockNormalSampler, at.yz).rgb * 2.0 - 1.0;
  let ny = textureSample(rockNormal, rockNormalSampler, at.zx).rgb * 2.0 - 1.0;
  let nz = textureSample(rockNormal, rockNormalSampler, at.xy).rgb * 2.0 - 1.0;
  let cx = textureSample(rockColor, rockColorSampler, at.yz).rgb;
  let cy = textureSample(rockColor, rockColorSampler, at.zx).rgb;
  let cz = textureSample(rockColor, rockColorSampler, at.xy).rgb;
  s.value = dot(w.x * cx + w.y * cy + w.z * cz, vec3f(0.35, 0.5, 0.15));
  s.bump = w.x * vec3f(0.0, nx.x, nx.y) + w.y * vec3f(ny.y, 0.0, ny.x) + w.z * vec3f(nz.x, nz.y, 0.0);
  return s;
}
fn rockSun(n: vec3f, bent: vec3f, toEye: vec3f, sun: vec3f, clean: f32, gloss: f32, radius: f32) -> vec3f {
  let face = dot(n, sun);
  let half = normalize(sun + toEye);
  let shine = pow(max(dot(n, half), 0.0), 38.0) * gloss * smoothstep(0.0, 0.2, face);
  // Ice lets a little light round its edges and, where it is clean, through itself.
  let soft = 0.05 * max(0.4 + face, 0.0);
  let through = pow(max(dot(-sun, toEye), 0.0), 3.0) * pow(1.0 - abs(dot(bent, toEye)), 3.0) * smoothstep(-0.75, 0.1, face) / (1.0 + 0.05 * radius);
  return vec3f(1.45 * max(face, 0.0) * smoothstep(-0.12, 0.10, dot(bent, sun)) + soft + shine)
    + mix(vec3f(0.95, 0.90, 0.82), vec3f(0.70, 0.86, 0.96), clean) * (through * (0.30 + 0.25 * clean));
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let bent = normalize(in.normal);
  let radius = in.litA.w;
  let toEye = -normalize(in.place);
  ${fine ? `
  let w4 = bent * bent * bent * bent;
  let w = w4 / (w4.x + w4.y + w4.z);
  // One stretch of the scan covers a fair part of the rock, a second the last few metres of it.
  let shift = vec3f(in.litB.w * 7.13, in.litB.w * 3.71, in.litB.w * 11.9);
  let size = max(radius, ${least});
  let broad = skin(in.grain * (0.62 / size) + shift, w);
  let closer = skin(in.grain * (0.62 / size) * exp2(clamp(round(log2(size / 3.2)), 1.0, 6.0)) + shift.zxy, w);
  let value = (broad.value + 0.6 * closer.value) / 1.6;
  let bump = broad.bump + 0.75 * closer.bump;` : `
  let value = 0.445;
  let bump = vec3f(0.0);`}
  let nLocal = normalize(bent + (bump - bent * dot(bump, bent)) * 0.95);
  let n = turned(in.turn, nLocal);
  let ball = turned(in.turn, bent);
  let worn = clamp(1.0 + (value - 0.445) * 2.8, 0.3, 1.5) * (0.62 + 0.45 * in.hollow);
  let tone = in.tone.rgb * worn;
  let gloss = (0.10 + 0.6 * in.tone.w) * clamp(worn, 0.5, 1.4);
  let light = in.rest * (0.75 + 0.25 * worn)
    + in.litA.rgb * rockSun(n, ball, toEye, U.uSunA.xyz, in.tone.w, gloss, radius)
    + in.litB.rgb * rockSun(n, ball, toEye, U.uSunB.xyz, in.tone.w, gloss, radius);
  return vec4f(tone * light * in.haze.a + in.haze.rgb, 1.0);
}
`;

export const ROCK_MAPS = [
  { binding: 2, uniform: 'rockColor', sampler: { binding: 3 } },
  { binding: 4, uniform: 'rockNormal', sampler: { binding: 5 } },
];

export function portRingDebris(material, kind = 'far') {
  if (WRECK.includes(kind)) return portRingWreck(material, kind);
  material.userData.wgslWorld = kind === 'far' ? {
    code: farWGSL, layout: RING_LAYOUT, uniforms: material.uniforms, textures: [RING_MAP],
    attributes: [['position', 'vec3f'], ['block', 'u32'], ['broken', 'vec2u']], phase: 'transparent', castShadow: false,
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'alpha' },
  } : {
    code: hullWGSL(kind === 'fine'), layout: hullLayout, uniforms: material.uniforms, textures: [RING_MAP, ...ROCK_MAPS],
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['parent', 'vec3f'], ['parentNormal', 'vec3f'], ['cell', 'vec4u']],
    phase: 'opaque', castShadow: false,
    state: { depthTest: true, depthWrite: true, cullMode: 'back', blend: 'none' },
  };
  return material;
}
