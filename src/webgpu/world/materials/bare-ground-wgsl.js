// The ground of worlds without rivers (src/landform/bare.js). From afar its
// colour, slopes and shadows come from pages worked out to the pixel; within a
// stone's throw scanned rock, rubble, sand and snow lie on them in the colours
// of the world. Light, air and shadow maps are those of every other ground.
import * as THREE from 'three/webgpu';
import { terrainFieldShader } from '../../../regolith-shader.js';
import { NEAR_SCANS } from '../../../terrain-scan-manifest.js';
import { FACES, PAGE } from '../../../landform/bare-page.js';
import { BARE_LAYOUT, BARE_LOOKUP } from '../bare-lookup-wgsl.js';
import { BarePages } from '../bare-pages.js';
import { FAR_DUST_WGSL } from './far-dust-wgsl.js';
import { SAND_WGSL } from './sand-wgsl.js';
import { TRACK_LAYOUT, TRACK_WGSL } from './track-wgsl.js';
import { TUFT_WGSL } from './tuft-foot-wgsl.js';
import { emptyContact } from '../../../vegetation/woodland-floor.js';
import { GRID_MORPH } from '../grid-morph.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { FOOT_SHADE_WGSL, HEAP_FULL, HEAP_GONE } from '../../../ground-feet.js';
import { SURFACE_ATMOSPHERE_WGSL, SURFACE_LAYOUT, SURFACE_LIGHTING_WGSL, surfaceLutUniforms } from './surface-atmosphere-wgsl.js';

const LAYERS = NEAR_SCANS.length, layerOf = (id) => NEAR_SCANS.findIndex((scan) => scan.id === id);
const LAYOUT = [
  ['diffuse', 'vec3f'], ['fog', 'f32'], ['uLandingPad', 'vec4f'], ['uLandingRadius', 'f32'], ['uNearReady', 'f32'],
  ['uTerrainViewToLocal', 'mat3x3f'], ['uTerrainDomains', 'array<vec4f, 14>'],
  ['uScanFrame', 'mat3x3f'], ['uScanPhase', 'array<vec4f, 4>'], ['uScanTile', 'array<vec4f, 4>'],
  ['uNearMean', `array<vec3f, ${LAYERS}>`], ['uNearLay', `array<vec4f, ${LAYERS}>`],
  // ground, rock, first and second material; then dust (0), ice (1), lava (2), desert (3) or beds of rock (4), and the scans that stand for loose ground, rubble and rock
  ['uBareColour', 'array<vec3f, 4>'], ['uBareMake', 'vec4f'],
  // which way is up where the eye is, and how high it is: heights told from it are good to a millimetre
  ['uBareUp', 'vec4f'],
  ...BARE_LAYOUT, ...SURFACE_LAYOUT, ...TRACK_LAYOUT,
  ['uFloorU', 'vec4f'], ['uFloorV', 'vec4f'], ['uFloorCentre', 'vec2f'],
];
const TEXTURES = [
  ['uNearColor', 3, 'array'], ['uNearDetail', 5, 'array'], ['uBareSlope', 7], ['uBareTone', 9, 'array'],
  ['air_tOpticalDepth', 15], ['air_tMultipleScattering', 17], ['uFloorContact', 20],
];
const MACRO = 19, TABLE = 11;

const declarations = 'struct BareUniforms {\n' + LAYOUT.map(([name, type]) => `  ${name}: ${type},`).join('\n') + '\n}\n@group(2) @binding(0) var<uniform> U: BareUniforms;\n'
  + TEXTURES.map(([name, binding, kind]) => `@group(2) @binding(${binding}) var ${name}: texture_2d${kind === 'array' ? '_array' : ''}<f32>;\n@group(2) @binding(${binding + 1}) var ${name}Sampler: sampler;`).join('\n')
  + `\n@group(2) @binding(${MACRO}) var uMacroTerrainMap: texture_2d<f32>;\n@group(2) @binding(${TABLE}) var uBareTable: texture_2d<u32>;\n`;

export const bareGroundWGSL = THREE_LIGHTING_WGSL + declarations + BARE_LOOKUP + SURFACE_ATMOSPHERE_WGSL + GRID_MORPH + TRACK_WGSL + TUFT_WGSL + SAND_WGSL + /* wgsl */`
// what the world is made of, see MAKES
const MAKE = 0.0;
// and whether it has no air at all: dust that nothing but impacts has ever moved
const VOID = false;
fn terrainHash(pIn: vec3f) -> f32 {
  var p = fract(pIn * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
${terrainFieldShader(true)}
// The ship stands on the ground as it is drawn, whatever its mesh leaves out.
fn landingOffset(local: vec3f) -> vec3f {
  if (U.uLandingPad.w == 0.0) { return vec3f(0.0); }
  let weight = 1.0 - smoothstep(U.uLandingRadius, 2.0 * U.uLandingRadius, distance(local, U.uLandingPad.xyz));
  return normalize(U.uLandingPad.xyz) * (U.uLandingPad.w * weight);
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vFogDepth: f32,
  @location(2) vLocalPos: vec3f,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vLocalNrm: vec3f,
  @location(5) vExtra: vec4f,
  @location(6) vLean: vec3f,   // of a heap, on top of how the plain ground under it leans
  @location(7) vFoot: vec2f,   // how far off its stone is, and its share of small stones, or under 0 of blown snow (looseAt in src/ground-heaps.js)
  @location(8) vAside: vec3f,  // which way that stone is not
}
@vertex fn vs(
  @location(0) position: vec3f, @location(1) normal: vec3f, @location(2) aLocal: vec3f,
  @location(3) aMat: vec3f, @location(4) aSurfaceHeight: vec2f, @location(5) aExtra: vec4f,
  @location(6) aPositionDelta: vec3f, @location(7) aNormalDelta: vec3f, @location(8) aMatDelta: vec3f,
  @location(9) aExtraDelta: vec4f, @location(10) gridBand: f32,
) -> VOut {
  let band = gridMorphValue(gridBand); let morph = max(band, 0.0); var out: VOut;
  out.vLocalNrm = normalize(normal + aNormalDelta * morph); out.vLocalPos = aLocal + aPositionDelta * morph; out.vExtra = aExtra + aExtraDelta * morph;
  var transformed = position + aPositionDelta * morph + landingOffset(out.vLocalPos);
  // what the ground has piled against a stone (src/ground-heaps.js), as in terrain-wgsl.js
  out.vFoot = vec2f(9.0, 0.0);
  if (band < 0.0) {
    let stands = 1.0 - smoothstep(${HEAP_FULL}.0, ${HEAP_GONE}.0, length((object.modelViewMatrix * vec4f(transformed, 1.0)).xyz)); let up = normalize(aLocal);
    transformed -= up * ((aPositionDelta.x + 0.03) * (1.0 - stands)); out.vLocalNrm = aNormalDelta; out.vAside = aMatDelta; out.vFoot = vec2f(aPositionDelta.y + 9.0 * (1.0 - stands), select(max(aPositionDelta.z - 2.0, 0.0), aPositionDelta.z, aPositionDelta.z < 0.0) * stands);
    out.vLean = (aNormalDelta / max(dot(aNormalDelta, up), 0.2) - normal / max(dot(normal, up), 0.2)) * stands;
  }
  let view = object.modelViewMatrix * vec4f(transformed, 1.0);
  out.position = frame.projectionMatrix * vec4f(view.xyz * select(1.0, 0.9995, band < 0.0), 1.0); out.vViewPosition = -view.xyz; out.vFogDepth = -view.z;
  if (lights.numDirectionalShadows > 0u) {
    let facing = transformNormalByInverseViewMatrix(normalize(object.normalMatrix * out.vLocalNrm), frame.viewMatrix);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * (object.modelMatrix * vec4f(transformed, 1.0) + vec4f(facing * lights.directionalLightShadows[0].shadowNormalBias, 0.0));
  }
  return out;
}
@vertex fn vs_shadow(@location(0) position: vec3f, @location(2) aLocal: vec3f, @location(6) aPositionDelta: vec3f, @location(10) gridBand: f32) -> @builtin(position) vec4f {
  let morph = gridMorphValue(gridBand);
  return frame.projectionMatrix * object.modelViewMatrix * vec4f(position + aPositionDelta * morph + landingOffset(aLocal + aPositionDelta * morph), 1.0);
}

const LUMA: vec3f = vec3f(0.2126, 0.7152, 0.0722);
struct Scan { shade: vec3f, height: f32, slope: vec2f, rough: f32, open: f32 }

${FOOT_SHADE_WGSL}

// A scan without its repeat: each cell of a hexagonal grid takes it from its
// own place, and the nearest three are blended by what stands proud in them.
fn scanHash(p: vec2f) -> vec2f {
  let q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); let r = q + dot(q, q.yzx + 33.33); return fract((r.xx + r.yz) * r.zy);
}
fn scanLaid(layer: i32, uv: vec2f, tile: vec2f, dx: vec2f, dy: vec2f, lit: bool) -> Scan {
  let skewed = mat2x2f(1.0, 0.0, -0.57735027, 1.15470054) * ((uv + tile) * 1.3); let cell = floor(skewed); let f = fract(skewed); let z = 1.0 - f.x - f.y; let s = step(0.0, -z); let s2 = 2.0 * s - 1.0;
  var k = vec3f(-z * s2, s - f.y * s2, s - f.x * s2); k = k * k * k; k /= k.x + k.y + k.z;
  var out = Scan(vec3f(0.0), 0.0, vec2f(0.0), 0.0, 0.0); let mean = max(U.uNearMean[layer], vec3f(0.02));
  for (var i = 0; i < 3; i++) {
    let w = k[i]; if (w < 0.02) { continue; }
    let id = cell + select(select(vec2f(1.0 - s, s), vec2f(s, 1.0 - s), i == 1), vec2f(s, s), i == 0); let at = uv + scanHash(id);
    let c = textureSampleGrad(uNearColor, uNearColorSampler, at, layer, dx, dy); out.shade += c.rgb / mean * w; out.height += c.a * w;
    if (lit) { let n = textureSampleGrad(uNearDetail, uNearDetailSampler, at, layer, dx, dy); let t = n.rg * 2.0 - 1.0; out.slope += t / sqrt(max(1.0 - dot(t, t), 0.06)) * w; out.rough += n.b * w; out.open += n.a * w; }
  }
  if (!lit) { out.rough = 0.9; out.open = 1.0; }
  out.slope = vec2f(out.slope.x, -out.slope.y) * U.uNearLay[layer].z; return out;
}

// Worn pits in cells of 2^k texels, as they lie all over ground nothing renews:
// how they slope, and in w how deep this point lies in one.
fn pits(g: BareGround, k: u32, share: f32) -> vec4f {
  let c = g.whole >> vec2u(k); let f = (vec2f(g.whole - (c << vec2u(k))) + g.rest) / f32(1u << k); let corner = vec2i(floor(f - 0.5)); var out = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let at = corner + vec2i(i & 1, i >> 1u); let h = bareHash(c + at, g.face * 32 + i32(k)); if (h.x > share) { continue; }
    let e = f - vec2f(at) - 0.22 - 0.56 * h.yz; let o = e.x * g.du + e.y * g.dv; let r = length(o) / (0.12 + 0.28 * h.w * h.w); if (r >= 1.5) { continue; }
    let depth = (0.25 + 0.75 * fract(h.x * 97.0)) * (1.0 - smoothstep(0.56, 0.71, max(abs(e.x), abs(e.y))));
    let slope = 1.2 * r * (1.0 - smoothstep(0.62, 1.12, r)) - 0.3 * smoothstep(0.8, 1.1, r) * (1.0 - smoothstep(1.1, 1.5, r));
    out += vec4f(o / max(length(o), 1e-4) * slope, max(0.0, 1.0 - r)) * depth;
  }
  return out;
}

${FAR_DUST_WGSL}
// The place in cells of 2^k texels, counted from the page's own grid: nothing
// repeats, and nothing moves with the eye. The shift is in texels.
struct Spot { cell: vec2i, at: vec2f }
fn spot(g: BareGround, k: vec2i, shift: vec2f) -> Spot {
  let p = g.rest + shift; let n = floor(p); let w = g.whole + vec2i(n); let big = vec2u(max(k, vec2i(0))); let small = vec2u(max(-k, vec2i(0))); let c = w >> big;
  let s = (vec2f(w - (c << big)) + p - n) / vec2f(vec2i(1) << big) * vec2f(vec2i(1) << small); let m = floor(s); return Spot((c << small) + vec2i(m), s - m);
}
// Smooth noise over those cells, 0 to 1, and in yz how it rises from cell to cell.
fn grain(s: Spot, key: i32) -> vec3f {
  let f = s.at; let w = f * f * (3.0 - 2.0 * f); let d = 6.0 * f * (1.0 - f);
  let a = bareHash(s.cell, key).x; let b = bareHash(s.cell + vec2i(1, 0), key).x; let c = bareHash(s.cell + vec2i(0, 1), key).x; let e = bareHash(s.cell + vec2i(1, 1), key).x;
  return vec3f(mix(mix(a, b, w.x), mix(c, e, w.x), w.y), mix(b - a, e - c, w.y) * d.x, mix(c - a, e - b, w.x) * d.y);
}
// Pits as in pits(), in cells of any size: a hand across, and less.
fn dimples(g: BareGround, s: Spot, key: i32, share: f32) -> vec4f {
  let corner = vec2i(floor(s.at - 0.5)); var out = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let at = corner + vec2i(i & 1, i >> 1u); let h = bareHash(s.cell + at, key); if (h.x > share) { continue; }
    let e = s.at - vec2f(at) - 0.22 - 0.56 * h.yz; let o = e.x * g.du + e.y * g.dv; let r = length(o) / (0.10 + 0.30 * h.w * h.w); if (r >= 1.5) { continue; }
    let depth = (0.25 + 0.75 * fract(h.x * 97.0)) * (1.0 - smoothstep(0.56, 0.71, max(abs(e.x), abs(e.y))));
    out += vec4f(o / max(length(o), 1e-4) * (1.2 * r * (1.0 - smoothstep(0.62, 1.12, r)) - 0.4 * smoothstep(0.8, 1.1, r) * (1.0 - smoothstep(1.1, 1.5, r))), max(0.0, 1.0 - r)) * depth;
  }
  return out;
}
// Lumps with no grain to them: how high, about -0.7 to 0.7, and how it rises from cell to cell.
fn lumps(s: Spot, key: i32) -> vec3f {
  let f = s.at; let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let v = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  let ga = bareHash(s.cell, key).xy * 3.0 - 1.5; let gb = bareHash(s.cell + vec2i(1, 0), key).xy * 3.0 - 1.5; let gc = bareHash(s.cell + vec2i(0, 1), key).xy * 3.0 - 1.5; let gd = bareHash(s.cell + vec2i(1, 1), key).xy * 3.0 - 1.5;
  let a = dot(ga, f); let b = dot(gb, f - vec2f(1.0, 0.0)); let c = dot(gc, f - vec2f(0.0, 1.0)); let d = dot(gd, f - 1.0); let k = a - b - c + d;
  return vec3f(a + w.x * (b - a) + w.y * (c - a) + w.x * w.y * k, ga + w.x * (gb - ga) + w.y * (gc - ga) + w.x * w.y * (ga - gb - gc + gd) + v * (vec2f(b, c) - a + w.yx * k));
}
// Small stones, each sunk to its middle in the dust, and the shadow it throws.
// sun is the way to the star along du and dv, as long as the shadow of a
// thing one high. In xy how a stone slopes, in z that there is one and how pale,
// in w how much light its neighbours let by.
fn pebbles(s: Spot, key: i32, share: f32, large: f32, sun: vec2f) -> vec4f {
  let long = length(sun); let way = sun / max(long, 1e-4); var out = vec4f(0.0, 0.0, 0.0, 1.0);
  for (var i = 0; i < 9; i++) {
    let at = vec2i(i % 3 - 1, i / 3 - 1); let h = bareHash(s.cell + at, key); if (h.x > share) { continue; }
    let own = fract(h.x * 113.0); let size = (0.035 + 0.16 * h.w * h.w * h.w * h.w) * large; let e = s.at - vec2f(at) - 0.25 - 0.5 * h.yz;
    let turn = own * 6.2831853; let c = vec2f(cos(turn), sin(turn)); let o = vec2f(dot(e, c), dot(e, vec2f(-c.y, c.x)) * (1.15 + 0.7 * fract(own * 7.0))) / size;
    // cornered, not round
    let r = max(length(o), 0.80 * (abs(o.x) + abs(o.y)) * (0.8 + 0.3 * fract(own * 31.0))); let tall = 0.45 + 0.45 * fract(own * 17.0);
    if (r < 1.0) {
      let q = -o * (tall * 1.1 / max(sqrt(1.0 - r * r), 0.45)); out = vec4f(c * q.x + vec2f(-c.y, c.x) * q.y, smoothstep(1.0, 0.82, r) * (0.6 + 0.4 * fract(own * 53.0)), out.w);
    } else {
      let back = -dot(e, way) / size; let aside = abs(e.x * way.y - e.y * way.x) / size; let reach = min(long * tall, 1.05 / size);
      if (back > 0.0) { out.w = min(out.w, 1.0 - (1.0 - smoothstep(0.70, 0.95, aside + 0.35 * back / max(reach, 0.3))) * (1.0 - smoothstep(0.75 * reach, reach + 0.35, back))); }
    }
  }
  return out;
}

// The way to the star, before the light is worked out.
fn starWay(local: vec3f) -> vec3f {
  if (U.uLocalStarCount <= 0) { return normalize(U.uSurfaceViewToLocal * lights.directionalLights[0].direction); }
  return normalize(U.uLocalStars[0].xyz - local);
}

// Frost splits hard ice into blocks: the way to the nearest seam between two
// of them, in cells, and how far off it is in widths of that seam.
fn seam(s: Spot, key: i32, width: f32) -> vec3f {
  var points: array<vec3f, 9>; var own = vec3f(0.0); var best = 1e9;
  for (var i = 0; i < 9; i++) {
    let at = vec2i(i % 3 - 1, i / 3 - 1); let h = bareHash(s.cell + at, key); let p = vec2f(at) + 0.1 + 0.8 * h.xy - s.at; points[i] = vec3f(p, h.z); let d = dot(p, p); if (d < best) { best = d; own = points[i]; }
  }
  var out = vec3f(0.0, 0.0, 1e9);
  for (var i = 0; i < 9; i++) {
    let b = points[i].xy - own.xy; let l = length(b); if (l < 1e-4) { continue; }
    let r = dot(points[i].xy + own.xy, b) / (2.0 * l * width * (0.25 + 1.5 * fract((points[i].z + own.z) * 7.7))); if (r < out.z) { out = vec3f(b / l, r); }
  }
  return out;
}

// Lava that welled up in lobes and toes, each over the ones before it. A place
// on one: where from its middle, its own numbers and how far to its rim, in
// cells, with a number the two on either side of that share; how it slopes to
// its neighbours, and how they shut out the sky. The
// round shoulder and the gap reach that far in from the rim, and are so steep
// and dark first toward those it lies over and then toward those over it.
struct Toe { at: vec2f, own: vec4f, edge: f32, pair: f32, slope: vec2f, shut: f32 }
fn toeAt(s: Spot, key: i32, shoulder: f32, gap: f32, steep: vec2f, dark: vec2f) -> Toe {
  var points: array<vec3f, 9>; var out = Toe(vec2f(0.0), vec4f(0.0), 1e9, 0.0, vec2f(0.0), 0.0); var best = 1e9;
  for (var i = 0; i < 9; i++) {
    let at = vec2i(i % 3 - 1, i / 3 - 1); let h = bareHash(s.cell + at, key); let p = vec2f(at) + 0.08 + 0.84 * h.xy - s.at; points[i] = vec3f(p, h.w); let d = dot(p, p); if (d < best) { best = d; out.at = -p; out.own = h; }
  }
  for (var i = 0; i < 9; i++) {
    let b = points[i].xy + out.at; let l = length(b); if (l < 1e-4) { continue; }
    let r = dot(points[i].xy - out.at, b) / (2.0 * l); if (r < out.edge) { out.edge = r; out.pair = fract((points[i].z + out.own.w) * 7.7); } let over = out.own.w > points[i].z; let round_ = 1.0 - smoothstep(0.0, shoulder, r);
    out.slope -= b / l * (select(steep.y, steep.x, over) * round_ * round_); out.shut = max(out.shut, select(dark.y, dark.x, over) * (1.0 - smoothstep(0.0, gap, r)));
  }
  return out;
}
// Light in a gap gape cells wide to either side, where a pixel spans fine
// texels: its walls dull red up to a ragged lip, and bright in the depth only
// where it stands wide open, between rafts of skin.
fn gapLight(edge: f32, gape: f32, fine: f32, skin: f32) -> f32 {
  let drawn = max(gape, 0.16 * fine); let x = edge / drawn * (1.7 - 1.4 * skin); let wide = smoothstep(0.008, 0.035, gape) * (0.35 + 0.65 * smoothstep(0.30, 0.55, skin));
  return (0.10 * skin * (1.0 - smoothstep(0.9, 1.9, x)) + 0.52 * (1.0 - smoothstep(0.45, 1.05, x)) + 1.0 * wide * (1.0 - smoothstep(0.15, 0.9, x))) * pow(gape / drawn, 0.6);
}
struct Crust { slope: vec2f, shade: f32, open: f32, crack: f32 }
// fine is what a pixel spans in texels and texel that in metres; aa how
// far the crust is broken to clinker, and heat how much of it still glows.
fn lavaCrust(g: BareGround, key: i32, fine: f32, texel: f32, aa: f32, heat: f32, away: f32) -> Crust {
  var out = Crust(vec2f(0.0), 1.0, 1.0, 0.0); let whole = 1.0 - aa; let far = 1.0 - smoothstep(0.9, 3.2, fine); if (far <= 0.0) { return out; }
  let big = grain(spot(g, vec2i(2), vec2f(0.0)), key + 20); let bend = vec2f(big.x, grain(spot(g, vec2i(2), vec2f(17.3, 5.9)), key + 21).x) - 0.5;
  let mid = grain(spot(g, vec2i(0), vec2f(0.0)), key + 23); let small = grain(spot(g, vec2i(-2), vec2f(0.0)), key + 24); let crook = vec2f(mid.x, grain(spot(g, vec2i(0), vec2f(3.7, 9.1)), key + 25).x) - 0.5;
  // lobes a few paces wide, tilted where the melt drained from under them
  let t = toeAt(spot(g, vec2i(2), bend * 2.4 + crook * 0.6), key + 22, 0.17, 0.07, vec2f(1.0, 0.0), vec2f(0.0, 0.62)); let k = far * mix(1.0, 0.3, aa);
  // (told alike all over, their edges would make it a field of dried mud: most lie welded, and from far off the skin is one)
  let told = mix(0.22, 1.0, smoothstep(0.42, 0.62, 0.55 * big.x + 0.3 * mid.x + 0.15 * fract(t.pair * 5.1))) * mix(1.0, 0.10, max(smoothstep(0.04, 0.26, fine), smoothstep(16.0, 70.0, away))); let apart = 1.0 - max(smoothstep(0.06, 0.34, fine), 0.8 * smoothstep(20.0, 80.0, away));
  out.slope += ((t.own.zw - 0.5) * mix(0.05, 0.26, apart) * mix(0.45, 1.0, told) + t.slope * told) * k; out.shade *= mix(1.0, 0.94 + 0.12 * fract(t.own.x * 13.7), k * apart * mix(0.4, 1.0, told)); out.open *= 1.0 - t.shut * told * k;
  // each gap has a width of its own, pinched and gaping along the way, and closed for a stretch here and there
  var skin = small.x; if (fine < 0.3) { skin = mix(skin, grain(spot(g, vec2i(-4), vec2f(0.0)), key + 27).x, 0.55 * (1.0 - smoothstep(0.12, 0.3, fine))); }
  let run = 0.2 * big.x + 0.45 * mid.x + 0.35 * small.x; let pinch = smoothstep(0.30, 0.74, run); let ajar = 0.0016 + 0.05 * heat * pinch * pinch;
  out.crack = gapLight(t.edge, ajar * (0.2 + 1.2 * t.pair * t.pair), fine, skin) * smoothstep(0.32, 0.44, run + 0.24 * (t.pair - 0.5) + 0.10 * heat) * far;
  let close_ = (1.0 - smoothstep(0.07, 0.24, fine)) * whole; if (close_ <= 0.0) { return out; }
  // some of them budded into toes at the front
  let budding = smoothstep(0.80, 0.90, fract(t.own.y * 7.7) + 0.35 * crook.x);
  if (budding > 0.01) {
    let u = toeAt(spot(g, vec2i(0), crook * 0.45 + (vec2f(small.x, small.y * 0.5) - 0.5) * 0.09), key + 26, 0.30, 0.09, vec2f(1.15, 0.35), vec2f(0.15, 0.5)); let q = budding * close_ * (1.0 - smoothstep(12.0, 40.0, away));
    out.slope += u.slope * q; out.shade *= mix(1.0, 0.80 + 0.40 * u.own.z, q); out.open *= 1.0 - u.shut * q;
    out.crack = max(out.crack, gapLight(u.edge, 1.4 * ajar * (0.15 + 1.2 * u.pair * u.pair), 4.0 * fine, skin) * smoothstep(0.38, 0.50, run + 0.3 * (u.pair - 0.5)) * q * smoothstep(0.25, 0.7, heat));
  }
  // on others the skin was pushed up into folds, tight at the front and none behind,
  // some 10 cm from crest to crest, no two alike; gone where three pixels span one
  let cell = 4.0 * texel; let turn = 6.2831853 * (big.x * 1.4 + 0.22 * (t.own.z - 0.5)); let ran = vec2f(cos(turn), sin(turn)); let ahead = dot(t.at, ran);
  let from_ = t.at + ran * (0.26 + 0.5 * t.own.x) + crook * 0.10; let r = max(length(from_), 1e-3); let out_ = from_ / r; let fold = (0.08 + 0.09 * t.own.w) / cell;
  let ropes = (1.0 - budding) * smoothstep(-0.30, -0.04, ahead + 0.5 * crook.y - 0.05) * smoothstep(0.22, 0.44, fract(t.own.x * 5.3) + 0.5 * mid.x - 0.1) * whole * (1.0 - smoothstep(0.12, 0.32, 1.6 * fine * texel / (fold * cell) * (1.0 + 0.5 * max(ahead, 0.0) + 0.5 * r)));
  if (ropes > 0.01) {
    let even = r / fold * (1.0 + 0.5 * ahead) + 1.5 * mid.x + 0.22 * small.x; let p = even + 0.34 * sin(1.7 * even + 6.3 * t.own.y) + 0.30 * sin(0.61 * even + 17.0 * t.own.w); let row = floor(p); let f = fract(p) - 0.5; let deep = 4.0 * f * f;
    let tall = fract(sin(row * 12.9 + t.own.y * 41.0) * 437.5); let keep = ropes * smoothstep(0.12, 0.5, tall + 0.8 * small.x - 0.1) * (0.35 + 0.75 * fract(tall * 7.3));
    out.slope -= (out_ + small.yz * 0.22) * (2.6 * f * (1.0 - 0.35 * deep) * keep); out.shade *= 1.0 + (0.14 - 0.40 * deep * deep) * keep; out.open *= 1.0 - 0.4 * deep * deep * keep;
  }
  // and a skin as thin as that never lies flat
  out.slope += (mid.yz * 0.10 + small.yz * 0.07) * close_; return out;
}

// Wind lays sand in ripples, long to windward and short to lee, one behind
// another the whole country over: turns counts them along the axes of the page
// and must be a whole number in 1024 texels. In xy the slope, in z the crest.
fn ripples(g: BareGround, turns: vec2f, steep: f32, wander: f32) -> vec3f {
  let f = round(turns * 1024.0) / 1024.0; let t = fract(fract(dot(vec2f(g.whole & vec2i(1023)), f)) + dot(g.rest, f) + wander);
  let rise = mix(1.0, -2.1, smoothstep(0.60, 0.74, t)) * (1.0 - smoothstep(0.95, 1.0, t) * 0.6); return vec3f(normalize(turns) * (rise * steep), smoothstep(0.35, 0.66, t) * (1.0 - smoothstep(0.66, 0.86, t)));
}

// Beds of rock seen from the side, tall metres each and no two alike. Joints of
// its own part every bed into blocks about 2^k texels long. high is the
// height in metres, whole and rest the way along the wall in texels.
struct Cut { tone: vec2f, tilt: vec2f, open: f32, ledge: f32 }   // how pale and how light; how a block leans along the wall and up it; what the seams leave open; how much of a shelf it is
fn bedEdge(n: i32, key: i32) -> f32 { return f32(n) + 0.66 * (bareHash(vec2i(n, key), 211).x - 0.5); }
// breaks: how many of the joints that could cross a bed do. Between those that do not the bed
// runs on, and only its shade drifts.
fn cutAt(high: f32, whole: i32, rest: f32, texel: f32, tall: f32, k: u32, key: i32, blurred: f32, breaks: f32) -> Cut {
  let h = high / tall; var n = i32(floor(h)); if (h < bedEdge(n, key)) { n -= 1; } else if (h >= bedEdge(n + 1, key)) { n += 1; }
  let low = (h - bedEdge(n, key)) * tall; let top = (bedEdge(n + 1, key) - h) * tall; let own = bareHash(vec2i(n, key), 223); let over = bareHash(vec2i(n + 1, key), 223); let under = bareHash(vec2i(n - 1, key), 223);
  let size = k + select(0u, 1u, own.z > 0.55); let at = whole + i32(own.w * 4096.0); let cell = at >> size; let wide = f32(1u << size); let f = (f32(at - (cell << size)) + rest) / wide;
  let row = n * 4 + 1; let a = 0.62 * (bareHash(vec2i(cell, row), key).x - 0.5); let b = 1.0 + 0.62 * (bareHash(vec2i(cell + 1, row), key).x - 0.5);
  var id = cell; var left = f - a; var right = b - f;
  if (left < 0.0) { id -= 1; right = -left; left = f + 1.0 - 0.62 * (bareHash(vec2i(cell - 1, row), key).x - 0.5); } else if (right < 0.0) { id += 1; left = -right; right = 2.0 + 0.62 * (bareHash(vec2i(cell + 2, row), key).x - 0.5) - f; }
  let past = left / (left + right); left *= wide * texel; right *= wide * texel; let mine = bareHash(vec2i(id, row), key + 7); let next_ = bareHash(vec2i(id + 1, row), key + 7);
  let cutL = step(mine.w, breaks); let cutR = step(next_.w, breaks); var block = mine;
  block = mix(block, 0.5 * (mine + bareHash(vec2i(id - 1, row), key + 7)), (1.0 - cutL) * (1.0 - smoothstep(0.0, 0.5, past))); block = mix(block, 0.5 * (mine + next_), (1.0 - cutR) * smoothstep(0.5, 1.0, past));
  // seams gape by a share of the bed, and never show finer than the pixel
  let gape = 0.045 * tall * (0.4 + 1.2 * block.y); let drawn = max(gape, 0.7 * blurred); let thin = gape / drawn; let hard = own.y;
  let seam_ = max(cutL * (1.0 - smoothstep(0.3, 1.0, left / drawn)), cutR * (1.0 - smoothstep(0.3, 1.0, right / drawn))) * thin + thin * max((1.0 - smoothstep(0.3, 1.0, low / drawn)) * own.z * own.z, (1.0 - smoothstep(0.3, 1.0, top / drawn)) * over.z * over.z);
  // corners are worn round, soft beds are worn back under hard ones
  let round_ = 0.16 * tall; let bend = cutR * (1.0 - smoothstep(0.0, round_, right)) - cutL * (1.0 - smoothstep(0.0, round_, left)); let brow = smoothstep(0.0, round_, low) - smoothstep(0.0, round_, top);
  let overhung = max(0.0, over.y - hard) * (1.0 - smoothstep(0.0, 0.55 * tall, top)); let shelf = max(0.0, hard - over.y) * (1.0 - smoothstep(0.0, 0.22 * tall, top));
  var out: Cut; out.tone = vec2f(own.x, (0.80 + 0.40 * own.w) * (0.90 + 0.20 * block.z)); out.tilt = vec2f((block.x - 0.5) * 0.42 + 0.42 * bend, (block.z - 0.5) * 0.30 + 0.34 * brow + 0.6 * shelf);
  out.open = (1.0 - 0.72 * min(seam_, 1.0)) * (1.0 - 0.62 * overhung); out.ledge = shelf; return out;
}
// Old lava shrank into columns as it cooled, each broken across at heights of its own.
fn columnAt(high: f32, whole: i32, rest: f32, texel: f32, k: u32, key: i32, blurred: f32) -> Cut {
  let cell = whole >> k; let wide = f32(1u << k); let f = (f32(whole - (cell << k)) + rest) / wide; let a = 0.5 * (bareHash(vec2i(cell, 5), key).x - 0.5); let b = 1.0 + 0.5 * (bareHash(vec2i(cell + 1, 5), key).x - 0.5);
  var id = cell; var left = f - a; var right = b - f; if (left < 0.0) { id -= 1; right = -left; left = 0.75; } else if (right < 0.0) { id += 1; left = -right; right = 0.75; }
  let own = bareHash(vec2i(id, 9), key); let metres = wide * texel; let tall = metres * (1.6 + 2.6 * own.x); let h = high / tall + own.y; let n = floor(h); let up = (h - n) * tall; let block = bareHash(vec2i(id, i32(n)), key + 3);
  let drawn = max(0.07 * metres, 0.7 * blurred); let thin = 0.07 * metres / drawn; let edge = min(left, right) * metres; let across_ = (right - left) / (right + left);
  var out: Cut; out.tone = vec2f(own.z, 0.82 + 0.36 * block.x); let bend = 0.30 + 0.24 * own.z; let soft = max(0.04, 0.8 * blurred / metres); out.tilt = vec2f(0.62 * (smoothstep(bend - soft, bend + soft, -across_) - smoothstep(bend - soft, bend + soft, across_)) + 0.42 * (own.w - 0.5), (block.y - 0.5) * 0.30);
  out.open = 1.0 - 0.75 * thin * max(1.0 - smoothstep(0.3, 1.0, edge / drawn), 0.6 * (1.0 - smoothstep(0.3, 1.0, min(up, tall - up) / drawn))); out.ledge = 0.0; return out;
}

// What was blown against a stone thins out over the ground in tongues, that lie as the
// frost about them does: how much of it there is where the heap has that share, and in xyz
// how its edges stand up.
fn blownSnow(g: BareGround, share: f32, footprint: f32) -> vec4f {
  if (share <= 0.0 || share >= 1.0 || g.weight <= 0.0) { return vec4f(0.0, 0.0, 0.0, saturate(share)); }
  let key = g.face * 64 + 20; let bent = vec2f(0.0, 0.3 * grain(spot(g, vec2i(0), vec2f(0.0)), key).x); let near = 1.0 - smoothstep(0.012, 0.05, footprint);
  let a = grain(spot(g, vec2i(0, -2), bent), key + 1) - vec3f(0.5, 0.0, 0.0); let b = grain(spot(g, vec2i(-1, -3), bent), key + 2) - vec3f(0.5, 0.0, 0.0); let c = (grain(spot(g, vec2i(-3, -5), bent), key + 3) - vec3f(0.5, 0.0, 0.0)) * near;
  let texel = 1.5707963 * U.uBarePage.y / (${PAGE}.0 * f32(1u << u32(U.uBarePage.x - 1.0))); let t = saturate((share - 0.75 * saturate(0.5 + 0.85 * a.x + 0.5 * b.x + 0.35 * c.x)) / 0.25);
  let lean = 0.85 * a.yz * vec2f(1.0, 4.0) + 0.5 * b.yz * vec2f(2.0, 8.0) + 0.35 * c.yz * vec2f(8.0, 32.0);
  return vec4f(-(g.du * lean.x + g.dv * lean.y) * (6.0 * t * (1.0 - t) * 3.0 * 0.007 / texel), t * t * (3.0 - 2.0 * t) * mix(0.6, 1.0, smoothstep(0.1, 0.55, share)));
}

@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  vViewPosition = in.vViewPosition; vLocalPos = in.vLocalPos;
  if (U.uSurfaceDepthOnly > 0.5) { return vec4f(0.0); }
  if (lights.cascadeCount > 0u && lights.cascadeDebug > 0u) { return vec4f(cascadeDebugColor(in.vDirectionalShadowCoord0), 1.0); }
  initializeSurfaceCloudLighting(vLocalPos);
  let viewDist = length(vViewPosition); let offset = U.uTerrainViewToLocal * -vViewPosition; let px = dpdx(offset); let py = dpdy(offset); let footprint = max(length(px), length(py));
  let up = normalize(vLocalPos); let ground = bareGround(offset, vLocalPos, px, py);
  let meshN = normalize(in.vLocalNrm);
  // The page knows to the pixel where a cliff begins, the mesh to the cell. What the mesh has
  // hung down the wall is wall, or the flat ground would run down it in teeth.
  let hung = up - meshN / max(dot(meshN, up), 0.2); let overhang = select(0.0, smoothstep(0.35, 0.9, length(hung) - length(ground.slope)), MAKE >= 2.0); var slope = mix(hung, ground.slope, ground.weight * (1.0 - overhang));
  let blown = blownSnow(ground, -in.vFoot.y, footprint); let drift = blown.w; let own = mix(vec4f(in.vExtra.z * 2.0, in.vExtra.w, in.vExtra.x, in.vExtra.y), ground.tone, ground.weight); let tone = own * vec4f(1.0, vec3f(1.0 - drift)); let steep = length(slope); let ice = select(0.0, 1.0, MAKE == 1.0); let hot = select(0.0, tone.w, MAKE == 2.0);

  // ---- what lies here
  var rock = saturate(tone.y + smoothstep(0.62, 0.95, steep) * 0.7 * (1.0 - ice)); let light = tone.x;
  // without air every slope that dust can lie on is dust to the eye beside it, however pale it is from afar
  let laidBare = rock; if (VOID) { rock = 0.9 * smoothstep(0.85, 1.35, steep); }
  var base = mix(mix(U.uBareColour[0], U.uBareColour[2], tone.z), U.uBareColour[3], tone.w - hot) * light; var roughness = mix(select(0.92, 0.7, MAKE == 2.0), mix(0.72, 0.42, tone.w), ice);
  var open = 1.0; var facing = vec3f(0.0); var dark = -1.0; var bed = 0.0; let desert = MAKE == 3.0; let strata = desert || MAKE == 4.0;
  if (strata) {
    // LOOSE, BARED and LAVA of src/landform/strata.js; what stands steep is bedrock whatever else it is
    dark = smoothstep(0.50, 0.66, tone.y); bed = max(smoothstep(0.28, 0.42, tone.y), smoothstep(0.85, 1.25, steep)) * (1.0 - dark); rock = max(bed, dark);
  }

  // ---- close by: pits too small for a page, and the scans
  let near = (1.0 - smoothstep(70.0, 240.0, viewDist)) * U.uNearReady; let phase = offset * U.uTerrainDomains[13].w + U.uTerrainDomains[13].xyz; var loose = vec3f(0.0); var hard = 0.0;
  let texel = 1.5707963 * U.uBarePage.y / (${PAGE}.0 * f32(1u << u32(U.uBarePage.x - 1.0))); let seenAs = sqrt(length(px) * length(py)) / texel; let key = ground.face * 64;
  if (ice > 0.5 && ground.weight > 0.0 && seenAs < 24.0) {
    // frost drifts over hard blue ice, which the cold has split
    let here = ground.weight * (1.0 - smoothstep(8.0, 24.0, seenAs)); let mid = 1.0 - smoothstep(2.0, 6.0, seenAs); let fine = 1.0 - smoothstep(0.5, 1.6, seenAs);
    let a = grain(spot(ground, vec2i(6), vec2f(0.0)), key + 1) - vec3f(0.5, 0.0, 0.0); let b = (grain(spot(ground, vec2i(4), a.yz * 9.0), key + 2) - vec3f(0.5, 0.0, 0.0)) * mid; let c = (grain(spot(ground, vec2i(3, 1), b.yz * 3.0), key + 3) - vec3f(0.5, 0.0, 0.0)) * fine;
    let d = (grain(spot(ground, vec2i(1, -1), c.yz * 2.0), key + 12) - vec3f(0.5, 0.0, 0.0)) * fine;
    let bar = 0.05 + 0.35 * own.z - 0.28 * own.w - 0.3 * smoothstep(0.1, 0.7, steep) + 0.5 * rock; let t = saturate((0.5 * a.x + 0.34 * b.x + 0.2 * c.x + 0.1 * d.x - bar) / 0.05); hard = t * t * (3.0 - 2.0 * t) * here * (1.0 - drift);
    let lean = 0.5 * a.yz / 64.0 + 0.34 * b.yz / 16.0 + 0.2 * c.yz / vec2f(8.0, 2.0) + 0.1 * d.yz / vec2f(2.0, 0.5); loose -= (ground.du * lean.x + ground.dv * lean.y) * (6.0 * t * (1.0 - t) / 0.05 * 0.11 / texel * here * (1.0 - drift));
    // no seam runs ruler-straight
    let wander = (vec2f(grain(spot(ground, vec2i(1), vec2f(0.0)), key + 4).x, grain(spot(ground, vec2i(1), vec2f(0.0)), key + 7).x) - 0.5) * (0.9 * fine); var open_ = 0.0; var vein = 0.0;
    for (var i = 0; i < 2; i++) {
      let k = 5 - 2 * i; let show = here * select(fine, mid, i == 0); if (show < 0.02) { continue; }
      let s = seam(spot(ground, vec2i(k), b.yz * 2.0 + wander), key + 8 + i, select(0.02, 0.026, i == 0)); let r = s.z;
      let fall = 0.25 * smoothstep(0.9, 1.5, r) * (1.0 - smoothstep(1.5, 3.2, r)) - 1.2 * smoothstep(0.3, 0.6, r) * (1.0 - smoothstep(0.7, 1.1, r));
      let held = show * (1.0 - drift) * mix(0.25, 1.0, hard) * smoothstep(-0.2, 0.14, a.x + 0.3 * b.x); loose += (ground.du * s.x + ground.dv * s.y) * fall * held; open_ = max(open_, (1.0 - smoothstep(0.5, 1.0, r)) * held);
    }
    var cloudy = 1.0; let close_ = 1.0 - smoothstep(0.03, 0.16, seenAs);
    if (hard > 0.02 && fine > 0.02) {
      // healed cracks show white in it, and it is milky in places
      let s = seam(spot(ground, vec2i(2), wander * 1.3), key + 10, 0.0045); vein = (1.0 - smoothstep(0.5, 1.5, s.z)) * 0.34;
      if (close_ > 0.02) { let u = seam(spot(ground, vec2i(-1), wander * 0.5), key + 11, 0.012); vein = max(vein, (1.0 - smoothstep(0.3, 1.6, u.z)) * 0.16 * close_); }
      vein *= hard * fine; cloudy = mix(1.0, 0.8 + 0.45 * grain(spot(ground, vec2i(-1, 0), b.yz * 3.0), key + 13).x, fine);
    }
    let clean = U.uBareColour[3] * light * cloudy; base = mix(mix(base, vec3f(0.60, 0.62, 0.64) * light, 0.3 * here * (1.0 - rock) * (1.0 - 0.8 * tone.z)), clean * 0.62, 0.72 * hard * (1.0 - rock));
    base = mix(mix(base, vec3f(0.7), vein), clean * vec3f(0.22, 0.31, 0.38), open_ * 0.75); roughness = mix(roughness, 0.24, hard * (1.0 - open_)); open -= 0.5 * open_;
  }
  // ---- lava: ropy where it ran freely, clinker where it was torn, and light in its cracks
  var glow = hot; var skin = 0.0; let flowed = select(0.0, 1.0, MAKE == 2.0);
  if (flowed > 0.5) {
    let aa = smoothstep(0.24, 0.46, tone.y); rock = saturate(smoothstep(0.62, 0.95, steep) * 0.7);
    base *= mix(vec3f(1.0), mix(vec3f(1.05, 1.06, 1.10), vec3f(0.66, 0.60, 0.57), aa), 1.0 - smoothstep(2000.0, 9000.0, viewDist));
    if (ground.weight > 0.0 && seenAs < 4.0) {
      let crust = lavaCrust(ground, key, seenAs, texel, aa, hot, viewDist); let here = ground.weight * (1.0 - rock); skin = here * (1.0 - aa) * (1.0 - smoothstep(0.22, 0.8, seenAs));
      loose += (ground.du * crust.slope.x + ground.dv * crust.slope.y) * here; base *= mix(1.0, crust.shade, here); open *= mix(1.0, crust.open, here);
      // what the page knows as a warm patch is a cold crust with its light in the cracks
      glow = mix(1.1 * smoothstep(0.04, 0.5, hot), max(crust.crack * smoothstep(0.02, 0.35, hot) * (0.55 + 0.45 * hot), 0.42 * smoothstep(0.6, 1.0, hot) * crust.shade), here * (1.0 - smoothstep(0.8, 2.6, seenAs)));
    }
    // smooth sheets shine like lead, and what was torn or has weathered is dull
    if (ground.weight > 0.0 && seenAs < 60.0) {
      let sheet = grain(spot(ground, vec2i(7), vec2f(0.0)), key + 41); let run = grain(spot(ground, vec2i(4), (sheet.yz * 1.5)), key + 42).x; let small = grain(spot(ground, vec2i(1), vec2f(run * 2.0, sheet.x)), key + 43).x;
      base *= mix(1.0, mix(0.58, 1.45, smoothstep(0.34, 0.66, 0.5 * sheet.x + 0.34 * run + 0.16 * small)), ground.weight * (1.0 - rock) * (1.0 - smoothstep(20.0, 60.0, seenAs)));
    }
    roughness = mix(roughness, 0.5, skin);
  }
  // ---- desert: ripples on the sand, and stones where there is none
  var sand = 0.0; var stones = 0.0; var darkTone = 1.0; var swept = 0.0;   // (and where the wind has it to itself)
  if (MAKE == 3.0) {
    sand = saturate(tone.z * 1.15) * (1.0 - rock); let metres = max(footprint, 1e-4);
    if (ground.weight > 0.0 && seenAs < 8.0) {
      let wide = grain(spot(ground, vec2i(5), vec2f(0.0)), key + 30); let mid = grain(spot(ground, vec2i(2), vec2f(0.0)), key + 31); let small = grain(spot(ground, vec2i(-1), vec2f(0.0)), key + 32);
      let lies = sand * smoothstep(0.30, 0.75, sand) * ground.weight * (1.0 - smoothstep(0.34, 0.58, steep));
      let great = (1.0 - smoothstep(0.16, 0.5, metres)) * smoothstep(0.46, 0.60, wide.x) * lies; let fine = (1.0 - smoothstep(0.022, 0.06, metres)) * lies * smoothstep(0.22, 0.42, 0.5 * wide.x + 0.5 * mid.x);
      if (great > 0.01) { let r = ripples(ground, vec2f(0.83, 0.55) * (texel / 1.15), 0.10, 2.2 * mid.x + 0.4 * small.x); loose += (ground.du * r.x + ground.dv * r.y) * great; base *= 1.0 - 0.10 * r.z * great; }
      if (fine > 0.01) { let r = ripples(ground, vec2f(0.83, 0.55) * (texel / 0.125), 0.13, 7.0 * mid.x + 1.1 * small.x); loose += (ground.du * r.x + ground.dv * r.y) * fine; base *= 1.0 + 0.07 * (r.z - 0.4) * fine; }
    }
  }
  if (strata && ground.weight > 0.0 && rock < 0.98 && seenAs < 24.0) {
    // wind has combed the open sand, left a lag of small stones where it carried the sand off, and a crust between
    let dune = select(0.0, saturate(tone.z * 1.15), desert); let metres = max(footprint, 1e-4); let lies = (1.0 - rock) * (1.0 - dune) * ground.weight; let heap = smoothstep(0.04, 0.17, tone.y); let level = 1.0 - smoothstep(0.30, 0.52, steep);
    let wide = grain(spot(ground, vec2i(6), vec2f(0.0)), key + 30); let mid = grain(spot(ground, vec2i(3), vec2f(0.0)), key + 31); let small = grain(spot(ground, vec2i(0), vec2f(0.0)), key + 32); let tiny = grain(spot(ground, vec2i(-3), vec2f(0.0)), key + 33);
    // (it strips the side of a rise that it blows on, and drops the sand behind)
    let faces = dot(vec2f(dot(slope, ground.du), dot(slope, ground.dv)), vec2f(0.86, 0.51)); let windward = smoothstep(0.03, 0.24, faces) - smoothstep(0.03, 0.24, -faces);
    let where_ = 0.55 * wide.x + 0.3 * mid.x + 0.15 * small.x - 0.09 * windward; let clear_ = smoothstep(0.50, 0.60, where_) * level * (1.0 - heap); let crust = (1.0 - smoothstep(0.38, 0.46, where_)) * level * (1.0 - heap);
    stones = max(1.0 * heap * smoothstep(0.20, 0.55, 0.5 * mid.x + 0.3 * small.x + 0.35 * heap), 0.75 * smoothstep(0.62, 0.80, 0.5 * wide.y * 0.4 + 0.62 * mid.x + 0.38 * small.x + 0.08 * windward) * (1.0 - clear_)) * (1.0 - dune); sand = 1.0 - stones;
    base *= mix(1.0, 0.90 + 0.20 * mid.x, lies * (1.0 - smoothstep(0.8, 3.0, metres)));
    swept = max(max(0.45 * (1.0 - crust), clear_), dune);
    let great = (1.0 - smoothstep(0.10, 0.34, metres)) * clear_ * lies; let bare_ = 1.0 - 0.9 * smoothstep(0.15, 0.5, stones); let fine = (1.0 - smoothstep(0.018, 0.05, metres)) * bare_ * lies * level * (1.0 - 0.6 * crust) * (1.0 - heap) * smoothstep(0.26, 0.42, 0.45 * wide.x + 0.55 * small.x);
    if (great > 0.01) { let r = ripples(ground, vec2f(0.86, 0.51) * (texel / 0.92), 0.085, 2.4 * mid.x + 0.5 * small.x); loose += (ground.du * r.x + ground.dv * r.y) * great; base *= 1.0 - 0.09 * (r.z - 0.3) * great; }
    if (fine > 0.01) { let r = ripples(ground, vec2f(0.86, 0.51) * (texel / 0.105), 0.15, 9.0 * mid.x + 1.5 * small.x + 0.22 * tiny.x); loose += (ground.du * r.x + ground.dv * r.y) * fine; base *= 1.0 + 0.08 * (r.z - 0.4) * fine; }
    // the crust is dull and a little darker, its skin blistered and pitted
    let held = crust * lies * (1.0 - smoothstep(0.02, 0.10, metres));
    if (held > 0.01) {
      let pit = grain(spot(ground, vec2i(-5), vec2f(0.0)), key + 34); let low = smoothstep(0.50, 0.72, 0.55 * tiny.x + 0.45 * pit.x);
      loose += (ground.du * (small.y * 0.05 + tiny.y * 0.10 + pit.y * 0.10) + ground.dv * (small.z * 0.05 + tiny.z * 0.10 + pit.z * 0.10)) * held; base *= 1.0 - 0.10 * low * held; open *= 1.0 - 0.14 * low * held;
    }
    base *= 1.0 - 0.10 * crust * lies * (1.0 - smoothstep(0.5, 2.0, metres));
  }
  if (MAKE == 0.0 && ground.weight > 0.0 && rock < 0.9) {
    let old = (1.0 - rock) * ground.weight;
    for (var k = 0u; k < 7u; k += 2u) {
      let cell = texel * f32(1u << k); let seen = 1.0 - smoothstep(0.1, 0.3, footprint / cell); if (seen <= 0.0) { continue; }
      // the small ones are the most worn, and lie thicker in one place than in the next
      let p = pits(ground, k, 0.62); let kept = 0.35 + 1.1 * smoothstep(0.3, 0.7, grain(spot(ground, vec2i(i32(k) + 3), vec2f(0.0)), key + 40 + i32(k)).x);
      loose += p.xyz * (seen * old * kept * select(0.17, 0.13, k == 0u) * select(1.0, 1.5, VOID)); open -= p.w * seen * old * kept * 0.1;
    }
    // stones lie about where something struck not long ago
    if (viewDist < 240.0) { stones = 0.55 * old * smoothstep(0.56, 0.74, 0.65 * grain(spot(ground, vec2i(4), vec2f(0.0)), key + 48).x + 0.35 * grain(spot(ground, vec2i(1), vec2f(0.0)), key + 49).x); }
  }
  var spared = 1.0;
  if (VOID && ground.weight > 0.0 && rock < 0.95) {
    // (a pixel is long and narrow on ground seen aslant: by its length alone the dust went smooth a few steps off)
    let spans = max(sqrt(length(px) * length(py)), 0.5 * footprint);
    let old = (1.0 - rock) * ground.weight; let star = starWay(vLocalPos); let sun = vec2f(dot(star, ground.du), dot(star, ground.dv)) / max(dot(up, star), 0.03);
    // beyond some fifty metres it is as uneven as at one's feet, only the sizes are others
    let beyond = farDust(ground, texel, spans, viewDist, key + 300, saturate(tone.z), i32(round(1.5707963 * U.uBarePage.y / texel))); loose += (ground.du * beyond.slope.x + ground.dv * beyond.slope.y) * old; base *= mix(1.0, beyond.shade, old); open *= mix(1.0, beyond.open, old);
    // ground turned over lately lies in paler patches among the darker, from a stone's throw down to a stride
    if (footprint < 9.0) {
      let a = grain(spot(ground, vec2i(5), vec2f(0.0)), key + 80).x - 0.5; let b = grain(spot(ground, vec2i(3), vec2f(3.1, 7.7)), key + 81).x - 0.5; let c = grain(spot(ground, vec2i(1), vec2f(5.3, 1.9)), key + 82).x - 0.5;
      base *= 1.0 + old * (0.13 * a * (1.0 - smoothstep(3.0, 9.0, footprint)) + 0.15 * b * (1.0 - smoothstep(0.7, 2.4, footprint)) + 0.12 * c * (1.0 - smoothstep(0.2, 0.7, footprint)));
    }
    // no wind has smoothed it: it is lumpy at every size, and the more the smaller
    let stirred = 0.55 + 0.9 * smoothstep(0.25, 0.75, 0.6 * grain(spot(ground, vec2i(1), vec2f(9.1, 2.3)), key + 98).x + 0.4 * grain(spot(ground, vec2i(-1), vec2f(0.0)), key + 99).x);
    for (var k = -6; k < 5; k++) {
      let cell = texel * exp2(f32(k)); let seen = 1.0 - smoothstep(0.16, 0.50, spans / cell); if (seen <= 0.0) { continue; }
      let p = lumps(spot(ground, vec2i(k), vec2f(0.37, 0.71) * f32(k * k + 3)), key + 110 + k); let much = mix(0.020, 0.115, 1.0 - smoothstep(-6.0, -0.5, f32(k))) * mix(1.0, stirred, step(f32(k), 0.0));
      // what stands up is clods, what lies low has filled with the finest
      let up_ = smoothstep(-0.25, 0.35, p.x); loose -= (ground.du * p.y + ground.dv * p.z) * (much * (0.45 + 0.75 * up_) * seen * old); base *= 1.0 + 0.09 * p.x * seen * old;
    }
    for (var k = -4; k < 0; k += 2) {
      let cell = texel * exp2(f32(k)); let seen = 1.0 - smoothstep(0.10, 0.30, spans / cell); if (seen <= 0.0) { continue; }
      let p = dimples(ground, spot(ground, vec2i(k), vec2f(0.0)), key + 84 + k, 0.55); let kept = 0.3 + 1.1 * smoothstep(0.3, 0.7, grain(spot(ground, vec2i(k + 3), vec2f(0.0)), key + 88 + k).x);
      loose += p.xyz * (seen * old * kept * 0.24); open -= p.w * seen * old * kept * 0.16;
    }
    // stones a stride, a hand and a finger apart, thick where something struck and few between
    let strewn = smoothstep(0.42, 0.78, 0.45 * tone.y + 0.6 * grain(spot(ground, vec2i(4), vec2f(0.0)), key + 48).x + 0.4 * grain(spot(ground, vec2i(1), vec2f(0.0)), key + 49).x);
    for (var k = -4; k < 1; k += 2) {
      let cell = texel * exp2(f32(k)); let seen = 1.0 - smoothstep(0.025, 0.085, spans / (cell * select(1.0, 0.45, k == 0))); if (seen <= 0.0) { continue; }
      let p = pebbles(spot(ground, vec2i(k), vec2f(1.7, 4.3) * f32(k + 5)), key + 92 + k, mix(select(0.24, 0.10, k == 0), select(0.72, 0.50, k == 0), strewn), select(1.0, 0.36, k == 0), sun); let stone = min(p.z * 1.6, 1.0) * seen * old;
      loose = mix(loose, loose * 0.7 - (ground.du * p.x + ground.dv * p.y), stone); base *= mix(1.0, 0.86 + 0.42 * p.z, stone); spared *= mix(1.0, p.w, seen * old * (1.0 - stone));
    }
  }
  // sand close by is worked out as on every other world (sand-wgsl.js), prints and the feet of grass in it
  var worked = 0.0;
  if (strata) { worked = near * ground.weight * (1.0 - rock) * (1.0 - smoothstep(0.10, 0.60, stones)) * (1.0 - smoothstep(26.0, 64.0, viewDist)); }
  let dusty = strata || MAKE == 0.0;
  if (dusty && ground.weight > 0.0 && rock < 0.98) {
    // grains, for as long as one can be told from the next, and on a world without wind the clods they have stuck together to
    let grit = (1.0 - smoothstep(0.003, 0.012, footprint)) * (1.0 - rock) * (1.0 - worked) * ground.weight; let clods = select(0.0, 1.0 - smoothstep(0.012, 0.045, footprint), MAKE == 0.0 && !VOID) * (1.0 - rock) * ground.weight;
    if (grit > 0.01) { let g = grain(spot(ground, vec2i(-7), vec2f(0.0)), key + 35); let g2 = grain(spot(ground, vec2i(-9), vec2f(0.0)), key + 36); base *= 1.0 + ((g.x - 0.5) * 0.16 + (g2.x - 0.5) * 0.22) * grit; loose += (ground.du * (g.y * 0.10 + g2.y * 0.12) + ground.dv * (g.z * 0.10 + g2.z * 0.12)) * grit; }
    if (clods > 0.01) {
      let a = grain(spot(ground, vec2i(-3), vec2f(0.0)), key + 37); let b = grain(spot(ground, vec2i(-5), vec2f(2.9, 8.3)), key + 38); let c = grain(spot(ground, vec2i(-4), vec2f(5.3, 2.7)), key + 39); let up_ = smoothstep(0.50, 0.86, 0.5 * a.x + 0.3 * b.x + 0.2 * c.x + 0.08);
      loose -= (ground.du * (0.5 * a.y + 0.55 * b.y + 0.3 * c.y) + ground.dv * (0.5 * a.z + 0.55 * b.z + 0.3 * c.z)) * (0.42 * clods * (0.3 + 1.1 * up_)); base *= 1.0 + 0.10 * (up_ - 0.3) * clods;
    }
  }
  // ---- beds of rock: laid bare in walls, sand and broken stone below them
  if (strata || flowed > 0.5) {
    let wall = smoothstep(0.55, 1.15, steep) * select(rock, 1.0 - skin, flowed > 0.5); let R = U.uBarePage.y; let o = dot(offset, U.uBareUp.xyz); let high = U.uBareUp.w + o + max(dot(offset, offset) - o * o, 0.0) / (2.0 * (R + U.uBareUp.w));
    let rise = max(abs(dot(px, up)), abs(dot(py, up))); let run = max(length(px - up * dot(px, up)), length(py - up * dot(py, up)));
    if (wall > 0.01 && viewDist < 60000.0) {
      let lean = up - meshN / max(dot(meshN, up), 0.2); let p = dot(lean, ground.du); let q = dot(lean, ground.dv); let turned = abs(p) > abs(q); let along = select(ground.du, ground.dv, turned); let far = select(ground.whole.x, ground.whole.y, turned); let rest = select(ground.rest.x, ground.rest.y, turned);
      let out_ = normalize(-lean + vec3f(1e-5, 0.0, 0.0)); let side = normalize(along - out_ * dot(along, out_)); let steepest = normalize(up * dot(out_, out_) - normalize(up - lean) * dot(up, normalize(up - lean)));
      // no bed lies quite level, nor keeps its thickness
      let broad = grain(spot(ground, vec2i(9), vec2f(0.0)), key + 50).x; let breaks = mix(0.25, 1.5, smoothstep(0.38, 0.66, 0.6 * broad + 0.4 * grain(spot(ground, vec2i(7), vec2f(0.0)), key + 53).x)) * mix(0.3, 1.0, smoothstep(0.8, 1.5, steep)); let sway = broad * 26.0 + grain(spot(ground, vec2i(6), vec2f(0.0)), key + 51).x * 5.0 + grain(spot(ground, vec2i(3), vec2f(0.0)), key + 52).x * 0.9; let h = high + sway;
      let unit_ = max(0.0, round(log2(1.0 / texel))); let seen = max(rise, 0.5 * run); var pale = 0.5; var light_ = 1.0; var ledge = 0.0; var whole_ = 0.0;
      // of the flows laid bare in a pit's wall some shrank to columns, and the rest are broken crust
      if (flowed > 0.5) { let own_ = cutAt(h, far, rest, texel, 14.0, u32(4.0 + unit_), key + 66, seen, 0.75); dark = select(0.05, 0.9, own_.tone.x > 0.45) * (1.0 - smoothstep(0.16, 0.42, seen / 14.0)) * smoothstep(1.35, 2.1, steep); open *= mix(1.0, own_.open, 0.8 * wall); }
      let tall = array<f32, 4>(31.0, 8.6, 2.3, 0.62); let long = array<f32, 4>(5.0, 4.0, 2.0, 0.0); let say = array<f32, 4>(0.55, 0.50, 0.34, 0.2); let press = array<f32, 4>(0.45, 0.8, 0.9, 0.8); let often = array<f32, 4>(0.55, 0.26, 0.07, 0.03);
      for (var i = 0; i < 4; i++) {
        let show = (1.0 - smoothstep(0.16, 0.42, seen / tall[i])) * (1.0 - dark); if (show < 0.02) { continue; }
        let c = cutAt(h, far, rest, texel, tall[i], u32(long[i] + unit_), key + 60 + i, seen, select(often[i] * breaks, 0.75, flowed > 0.5)); pale += (c.tone.x - 0.5) * say[i] * show; light_ *= mix(1.0, c.tone.y, say[i] * show); let k = show * press[i];
        facing += (side * c.tilt.x + steepest * c.tilt.y) * k; open *= mix(1.0, c.open, k); ledge = max(ledge, c.ledge * show * smoothstep(0.0, 0.8, f32(i)));
      }
      if (dark > 0.02) {
        for (var i = 0; i < 2; i++) {
          let metres = select(3.0, 14.0, i == 0); let show = (1.0 - smoothstep(0.10, 0.30, max(seen, run) / metres)) * dark; if (show < 0.02) { continue; }
          let c = columnAt(h, far, rest, texel, u32(select(1.0, 4.0, i == 0) + unit_), key + 70 + i, max(seen, run)); facing += (side * c.tilt.x + steepest * c.tilt.y) * (show * select(0.9, 0.45, i == 0)); open *= mix(1.0, c.open, show); light_ *= mix(1.0, c.tone.y, 0.4 * show);
        }
      }
      // ochre with cream and rust between, as the beds were laid down
      let cream = smoothstep(0.52, 0.86, pale); let rust = 1.0 - smoothstep(0.10, 0.42, pale); let creamy = select(U.uBareColour[2], U.uBareColour[3], desert); let rusty = select(U.uBareColour[3], U.uBareColour[1], desert);
      let own_ = mix(mix(U.uBareColour[0], creamy, 0.75 * cream), mix(U.uBareColour[0], rusty, 0.55) * vec3f(1.12, 0.88, 0.74), 0.8 * rust) * (0.84 * light_ * mix(1.0, light, 0.6));
      let laid = mix(own_, U.uBareColour[0] * (0.95 * light), 0.85 * smoothstep(0.05, 0.4, ledge)); if (flowed > 0.5) { base *= mix(1.0, light_ * mix(0.8, 1.15, smoothstep(0.3, 0.7, pale)), wall); } else { base = mix(base, laid, wall * (1.0 - dark) * 0.86); } facing *= wall; open = mix(1.0, open, wall); dark = min(dark, 1.0); darkTone = mix(1.0, light_, wall);
    }
  }
  if (viewDist < 900.0 && !strata && !VOID) {
    let patchy = grain(spot(ground, vec2i(2), vec2f(0.0)), key + 5).x * 0.6 + grain(spot(ground, vec2i(0), vec2f(0.0)), key + 6).x * 0.4;
    rock = saturate(rock + (patchy - 0.62) * 0.9 * smoothstep(0.08, 0.35, steep + rock));
  }
  if (near > 0.001) {
    let chart = offset * U.uScanFrame; let cx = px * U.uScanFrame; let cy = py * U.uScanFrame; let scale = U.uScanPhase[0].w; let wideScale = U.uScanPhase[1].w; let wideK = smoothstep(7.0, 34.0, viewDist);
    let q = chart * scale + U.uScanPhase[0].xyz; let w = chart * wideScale + U.uScanPhase[1].xyz; let lit = viewDist < 90.0;
    let axes = abs(meshN * U.uScanFrame); let side = smoothstep(0.55, 1.1, steep); let flank = axes.x > axes.y;
    var rubble = saturate(max(max(smoothstep(0.12, 0.5, tone.y + 0.5 * steep) * 1.2 * (1.0 - sand), stones), 0.8 * in.vFoot.y) - rock); if (strata) { rubble = (1.0 - rock) * max(stones, 0.8 * in.vFoot.y); } if (VOID) { rubble = 0.0; } var share = vec3f(max(0.0, 1.0 - rock - rubble), rubble, rock); if (dusty) { share.x *= 0.12; } let layers = vec3i(U.uBareMake.yzw);
    var shade = vec3f(0.0); var tilt = vec2f(0.0); var total = 0.0; var rough = 0.0; var hollow = 0.0; var stand = 0.0;
    for (var i = 0; i < 3; i++) {
      if (share[i] < 0.02) { continue; }
      if (dusty && i == 0) { let k = share.x * 8.33 * 0.7; total += k; shade += vec3f(k); rough += 0.95 * k; hollow += k; stand += 0.55 * k; continue; }
      var one: Scan; let layer = layers[i]; let turned = i == 2 && side > 0.5;
      let uv = select(q.xy, select(q.xz, q.yz, flank), turned); let gx = select(cx.xy, select(cx.xz, cx.yz, flank), turned) * scale; let gy = select(cy.xy, select(cy.xz, cy.yz, flank), turned) * scale;
      one = scanLaid(layer, uv, select(U.uScanTile[0].xy, select(U.uScanTile[0].xz, U.uScanTile[0].yz, flank), turned), gx, gy, lit);
      if (wideK > 0.02) {
        let wuv = select(w.yx, select(w.xz, w.yz, flank), turned); let wx = select(cx.yx, select(cx.xz, cx.yz, flank), turned) * wideScale; let wy = select(cy.yx, select(cy.xz, cy.yz, flank), turned) * wideScale;
        let far = scanLaid(layer, wuv, select(U.uScanTile[1].yx, select(U.uScanTile[1].xz, U.uScanTile[1].yz, flank), turned), wx, wy, false);
        one.shade = mix(one.shade, far.shade, wideK); one.height = mix(one.height, far.height, wideK); one.slope *= 1.0 - wideK;
      }
      let k = share[i] * (0.4 + one.height) * (0.4 + one.height); total += k; shade += one.shade * k; tilt += one.slope * k * select(1.0, 0.0, turned); if (strata && turned) { facing += (select(U.uScanFrame[0], U.uScanFrame[1], flank) * one.slope.x + U.uScanFrame[2] * one.slope.y) * (0.8 * share.z * near); } rough += one.rough * k; hollow += one.open * k; stand += one.height * k;
    }
    shade /= max(total, 1e-4); tilt /= max(total, 1e-4); rough /= max(total, 1e-4); hollow /= max(total, 1e-4); stand /= max(total, 1e-4);
    // dust has one colour whatever it lies on: take the scan's shade and little of its hue
    let grey = vec3f(dot(shade, LUMA)); var taken = clamp(mix(grey, shade, 0.25), vec3f(0.3), vec3f(2.2)); if (MAKE == 0.0) { taken = mix(vec3f(1.0), taken, 0.5); } let hand = (1.0 - smoothstep(12.0, 45.0, viewDist)) * (1.0 - 0.6 * hard);
    base *= mix(vec3f(1.0), taken * mix(1.0, mix(0.72, 1.1, smoothstep(0.15, 0.75, stand)) * mix(1.0, hollow, 0.6), hand), near * mix(0.75, 1.0, rock) * (1.0 - 0.4 * skin)); roughness = mix(roughness, clamp(rough + 0.12, 0.3, 1.0), near * 0.6 * (1.0 - hard) * (1.0 - 0.7 * skin));
    tilt *= min(1.0, 2.4 / max(length(tilt), 1e-4)); let depth = mix(0.62 + 0.3 * max(ice, flowed), 1.0, rock) * near * (1.0 - 0.75 * hard) * (1.0 - 0.5 * skin);
    loose -= (U.uScanFrame[0] * tilt.x + U.uScanFrame[1] * tilt.y) * depth;
  }
  if (strata) { rock = dark; }
  base = mix(base, U.uBareColour[1] * darkTone * mix(light, 1.0, 0.6) * mix(1.0, dot(base, LUMA) / max(dot(U.uBareColour[0], LUMA) * light, 0.01), near * 0.8), max(rock, select(0.0, laidBare, VOID)));
  if (strata && worked > 0.01) {
    let chart = offset * U.uScanFrame; let lies = normalize(up - slope) * U.uScanFrame; let toEye = normalize(-chart); let sun = starWay(vLocalPos) * U.uScanFrame; tuftFind(offset, viewDist);
    var here: SandSpot; here.at = chart.xy * U.uScanPhase[0].w + U.uScanPhase[0].xy; here.tile = U.uScanTile[0].xy; here.chart = chart.xy; here.dx = (px * U.uScanFrame).xy; here.dy = (py * U.uScanFrame).xy; here.away = viewDist;
    here.eye = vec3f(toEye.xy, max(dot(toEye, lies), 0.02)); here.sun = vec3f(sun.xy, dot(sun, lies)); here.down = (slope * U.uScanFrame).xy; here.tone = base; here.dry = 1.0; here.wind = swept; here.flow = 0.0; here.tide = 0.0; here.rise = 1e3; here.shells = 0.0;
    let made = sandLaid(here); base = mix(base, made.colour, worked); roughness = mix(roughness, made.rough, worked); open = mix(open, made.sky, worked); spared *= mix(1.0, made.sun, worked);
    loose = mix(loose, U.uScanFrame[0] * made.slope.x + U.uScanFrame[1] * made.slope.y, worked);
  }
  if (U.uTrackCount > 0.5 && viewDist < 80.0 && worked < 0.99) {
    let chart = offset * U.uScanFrame; let lies = normalize(up - slope) * U.uScanFrame; let toEye = normalize(-chart); let sun = starWay(vLocalPos) * U.uScanFrame; let k = (1.0 - rock) * (1.0 - hard) * (1.0 - worked);
    let trod = trackSeen(chart.xy, vec3f(toEye.xy, max(dot(toEye, lies), 0.05)), vec3f(sun.xy, dot(sun, lies)), 0.7 * footprint, viewDist);
    loose = mix(loose, loose * trod.left + U.uScanFrame[0] * trod.slope.x + U.uScanFrame[1] * trod.slope.y, k); spared *= mix(1.0, trod.sun, k); open *= mix(1.0, trod.sky, k); base *= 1.0 - 0.10 * k * (1.0 - trod.left);
  }
  slope += loose + in.vLean + blown.xyz; let localN = normalize(normalize(up - slope) + facing); let beside = exp(-max(in.vFoot.x, 0.0) * vec2f(1.0, 6.0)) * (1.0 - 0.85 * max(-in.vFoot.y - 1.0, 0.0)); open *= (1.0 - 0.25 * beside.x) * (1.0 - 0.4 * beside.y); base *= 1.0 - 0.3 * beside.y;

  // ---- light
  var diffuseColor = vec4f(base * U.diffuse, 1.0); var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0)); var totalEmissiveRadiance = vec3f(0.0); var cold = 1.0;
  if (hot > 0.0) {
    // yellow where it is freshest, cherry red as the crust closes over it. The film
    // turns bright red to pink: so no brighter than it can hold, no blue at all, and
    // none of the daylight that falls on it
    // and it shines through the hollows of the crust before its bumps
    let rind = clamp(dot(base, LUMA) / max(dot(U.uBareColour[0], LUMA) * light, 0.004), 0.4, 1.7);
    let heat = min(1.1, glow * mix(0.6 + 0.8 * terrainField(phase * 640.0), 1.0, smoothstep(40.0, 400.0, viewDist)) * mix(1.0, 1.7 - 0.7 * rind, near * (1.0 - smoothstep(0.4, 0.9, glow)))); let h3 = heat * heat * heat;
    totalEmissiveRadiance = vec3f(1.0, 0.045 + 0.20 * heat * heat, 0.0) * (0.30 * heat + 0.40 * h3); cold = 1.0 - smoothstep(mix(0.10, 0.02, near), mix(0.55, 0.24, near), glow);
  }
  initializeSurfaceMedium(vLocalPos);
  // a page holds high horizons more coarsely than low ones: under a high sun
  // their steps would comb the edge of every shadow, so it widens with them
  let soft = 0.011 * (0.8 + 1.7 * sqrt(clamp(vec2f(dot(up, gStarDir0), dot(up, gStarDir1)), vec2f(0.0), vec2f(1.0))));
  if (ground.weight > 0.0) {
    if (U.uOwnSun > 0.5) {
      gStarTrans0 *= mix(1.0, bareSun(ground, up, gStarDir0, soft.x), ground.weight);
      if (U.uLocalStarCount > 1) { gStarTrans1 *= mix(1.0, bareSun(ground, up, gStarDir1, soft.y), ground.weight); }
    } else { gSunContact = mix(1.0, bareSun(ground, up, gStarDir0, soft.x), ground.weight); }
  }
  gSunContact *= spared * (1.0 - 0.75 * beside.y) * (1.0 - footShade(in.vFoot.x, in.vAside, gStarDir0));   // (the shadow map does not reach into the crack along a stone)
  if (VOID) {
    // dustGain (own-air-shader.js) stops short 105 degrees from the star, which draws a line across level
    // ground under a low one: here it goes on to the other side of the sky
    let star = starWay(vLocalPos); let back = -normalize(offset); let phase_ = degrees(acos(clamp(dot(star, back), -1.0, 1.0))); let mu = max(max(dot(localN, star), 0.0) + max(dot(localN, back), 0.0), 0.12);
    let cut = clamp(1.0 - phase_ * (0.019 - phase_ * (0.000242 - phase_ * 1.46e-6)), 0.0, 1.0); let whole_ = exp(-phase_ / 62.0) * pow(max(1.0 - phase_ / 180.0, 0.0), 0.3);
    gSunContact *= mix(1.0, (2.0 * whole_ / mu + 1.0 - whole_) / (2.0 * cut / mu + 1.0 - cut), U.uOwnRegolith);
  }
  let normal = normalize(localN * U.uTerrainViewToLocal);
  var material: PhysicalMaterial; material.diffuseColor = diffuseColor.rgb; material.diffuseContribution = diffuseColor.rgb; material.metalness = 0.0;
  let dn = max(abs(dpdx(normal)), abs(dpdy(normal))); material.roughness = min(max(roughness, 0.2) + max(max(dn.x, dn.y), dn.z), 1.0);
  material.specularColor = vec3f(0.04); material.specularColorBlended = vec3f(0.04); material.specularF90 = 1.0;
${SURFACE_LIGHTING_WGSL}
  // Shut-in ground sees less of the sky, and in its place the sunlit slopes across from it.
  let sky = mix(1.0, ground.sky, ground.weight) * open; let day = smoothstep(-0.02, 0.25, dot(up, gStarDir0));
  let across = diffuseColor.rgb * diffuseColor.rgb * U.uOwnStar0 * (0.3183 * gStarVis0 * day * (0.03 + 0.7 * (1.0 - sky)) * max(dot(up, gStarDir0), 0.1)) * select(1.0, 0.38, VOID);
  var color = (reflectedLight.indirectDiffuse * sky + reflectedLight.directDiffuse + reflectedLight.indirectSpecular * sky + reflectedLight.directSpecular + across) * cold + totalEmissiveRadiance;
  if (U.fog > 0.5) { color = applyFog(color, in.vFogDepth); }
  return vec4f(color, 1.0);
}
`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };
const UP = new THREE.Vector4();
// Where the eye stands, from what BarePages.look made of it.
const upFrom = ({ x: f, y: s, z: t, w: out }, R) => { if (f < 0) return UP; const [a, b, c] = FACES[f], long = Math.hypot(1, s, t), v = (i) => (c[i] + s * a[i] + t * b[i]) / long; return UP.set(v(0), v(1), v(2), out * long - R); };
const DUST = ['coast_sand_03', 'rocks_ground_02', 'rock_face_03'], MAKES = { ice: [1, ['snow_02', 'alpine_rock', 'rock_face_03']], lava: [2, ['alpine_rock', 'rocks_ground_02', 'rock_face_03']], desert: [3, ['coast_sand_03', 'rocks_ground_02', 'crag']], strata: [4, ['coast_sand_03', 'rocks_ground_02', 'crag']] };

// Every make has a program of its own: what the others need of registers slowed all of
// them down to less than half, even where it was skipped.
const programs = new Map(), programOf = (kind, airless = false) => {
  const name = airless ? 'void' : kind;
  if (!programs.has(name)) programs.set(name, bareGroundWGSL.replace('const MAKE = 0.0;', `const MAKE = ${kind}.0;`).replace('const VOID = false;', `const VOID = ${airless};`));
  return programs.get(name);
};

/** Draw planet.terrainMaterial of a world with a `bare` landform. Uniforms are those of its own patch, as in terrain-wgsl.js. */
export function portBareGround(material, planet) {
  const pages = new BarePages(planet), landingPad = new THREE.Vector4(0, 0, 0, 0), landingRadius = { value: 0 }, { look, spec } = planet.bare;
  const colours = ['ground', 'rock', 'first', 'second'].map((name) => { const c = new THREE.Color(look[name]); return new THREE.Vector3(c.r, c.g, c.b); });
  const [kind, scans] = MAKES[spec.form] ?? [0, DUST], make = new THREE.Vector4(kind, ...scans.map(layerOf));
  const floorU = new THREE.Vector4(0, 0, 0, 0), floorV = new THREE.Vector4(0, 0, 0, 0), floorCentre = new THREE.Vector2();
  const desc = {
    // where the tufts about the walker stand (vegetation/woodland-floor.js)
    syncFloor(eye) { if (this.floor) this.floor.sync(eye, floorU, floorV, floorCentre); else floorU.set(0, 0, 0, 0); },
    ground: pages, landingPad, landingRadius, terrainCaster: true, gridShadowViewOnly: true, cascadeInvariant: true,
    code: programOf(kind, !!spec.options.lunar), layout: LAYOUT, bindingScope: 'pass', uniforms: {},
    attributes: [['position'], ['normal'], ['aLocal'], ['aMat'], ['aSurfaceHeight'], ['aExtra'], ['aPositionDelta'], ['aNormalDelta'], ['aMatDelta'], ['aExtraDelta'], ['aLodMorph']],
    textures: [
      ...TEXTURES.map(([uniform, binding, kind = '2d']) => ({ binding, uniform, kind, sampler: { binding: binding + 1 } })),
      { binding: MACRO, uniform: 'uMacroTerrainMap', kind: '2d' }, { binding: TABLE, uniform: 'uBareTable', kind: '2d', sampleType: 'uint' },
    ],
    // Only the world the camera is at may hold a frame up for its ground.
    get firstDrawRequired() { return planet?.lod?.focused !== false; },
    chunkBundles: true, phase: 'opaque', state: { cullMode: CULL[material.side] ?? 'back' }, shadowVertex: 'vs_shadow', shadowLocations: [0, 2, 6, 10],
    onCompile(mat, renderer) {
      const shader = runOnBeforeCompile(mat, renderer); pages.attach(renderer.backend.device);
      desc.uniforms = {
        ...shader.uniforms, ...surfaceLutUniforms(shader.uniforms),
        uLandingPad: { value: landingPad }, uLandingRadius: landingRadius, uBareColour: { value: colours }, uBareMake: { value: make }, uBareUp: { get value() { return upFrom(pages.eye, pages.R); } },
        uFloorU: { value: floorU }, uFloorV: { value: floorV }, uFloorCentre: { value: floorCentre }, uFloorContact: { get value() { return desc.floor?.map ?? emptyContact; } },
        uBarePage: { value: pages.params }, uBareEye: { value: pages.eye }, uBareEyeCell: { value: pages.eyeCell },
        uBareSlope: { get value() { return pages.atlas.slope; } }, uBareTone: { get value() { return pages.atlas.tone; } }, uBareTable: { get value() { return pages.tableMap; } },
        diffuse: { get value() { return mat.color; } }, fog: { get value() { return mat.fog ? 1 : 0; } },
      };
    },
    version: 1,
  };
  material.userData.wgslWorld = desc; return material;
}
