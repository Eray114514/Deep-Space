// What the jump rig is drawn with (src/skydive-rig.js): the wing's cloth, its
// lines, and the made things (webbing, rings, the bag, the dial).
//
// Cloth: the CPU solves twelve knots on each rib (src/skydive/cloth.js) and
// gives them in a small table. A vertex is a place on the pattern. It finds its
// place between two ribs along their curves, and how far the cloth stands out
// between them follows from how much nearer they are than the cloth is wide.
// The table holds two frames, so the last one is there for motion vectors.
import * as THREE from 'three/webgpu';
import { COMMON_WGSL, SHADOWMAP_PARS_WGSL } from '../three-chunks-wgsl.js';
import { RIBS, CHAMBERS, TAIL } from '../../../skydive/wing.js';
import { LETTERS, SLIDER } from '../../../skydive/wing-mesh.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const LIGHT = [
  ['ink', 'vec3f'], ['sun', 'vec3f'], ['vertical', 'vec3f'], ['uKeyDir', 'vec3f'], ['uKeyRadiance', 'vec3f'],
  ['uSkyZenith', 'vec3f'], ['uSkyHorizon', 'vec3f'], ['uSkyHorizonSun', 'vec3f'], ['uGroundBounce', 'vec3f'],
  ['uMatParams', 'vec3f'], ['cloud', 'f32'], ['uNight', 'f32'], ['clock', 'f32'],
];
const SAIL = [...LIGHT, ['slot', 'f32'], ['gust', 'f32'], ['run', 'f32'], ['laid', 'f32']];
const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };
/** Rows of the table: the ribs, then the slider's two edges. */
export const TABLE_ROWS = RIBS + 2;

const head = (layout) => `${COMMON_WGSL}${SHADOWMAP_PARS_WGSL}
${struct('SkydiveRigUniforms', layout)}
@group(2) @binding(0) var<uniform> U: SkydiveRigUniforms;
fn sampleSkyDome(d: vec3f) -> vec3f {
  let elev = dot(d, U.vertical);
  let sunAz = max(dot(d, U.sun), 0.0);
  let hor = mix(U.uSkyHorizon, U.uSkyHorizonSun, sunAz * sunAz);
  if (elev >= 0.0) { return mix(hor, U.uSkyZenith, pow(clamp(elev, 0.0, 1.0), 0.58)); }
  return mix(U.uGroundBounce, hor, exp(elev * 8.0) * 0.36);
}
fn cloudGlow() -> vec3f { return (U.uSkyHorizon * 0.72 + U.uSkyZenith * 0.28) * 1.15; }
// What of the sun gets past the land, the trees and whatever else throws a shadow. Asked
// some metres up the light from the place, so that a thing this thin is not its own shade.
fn keyLight(toEye: vec3f, pixel: vec4f, off: f32) -> vec3f {
  var past = 1.0;
  if (lights.numDirectionalShadows > 0u) {
    let map = lights.directionalLightShadows[0];
    let at = lights.directionalShadowMatrix[0] * vec4f(frame.cameraPosition - toEye + normalize(U.uKeyDir) * off, 1.0);
    past = getShadow(map.shadowMapSize, map.shadowIntensity, map.shadowBias, map.shadowRadius, at, fragCoordGL(pixel));
  }
  return U.uKeyRadiance * (past * (1.0 - U.cloud * 0.84));
}
// The same for the wing in the air: only hills and hulls reach it there, and one look will do.
fn keyLightAloft(toEye: vec3f, off: f32) -> vec3f {
  var past = 1.0;
  if (lights.numDirectionalShadows > 0u && lights.cascadeCount > 0u) {
    let at = lights.directionalShadowMatrix[0] * vec4f(frame.cameraPosition - toEye + normalize(U.uKeyDir) * off, 1.0);
    let layer = cascadeIndex(length(at.xyz));
    let c = (lights.cascadeMatrices[layer] * at).xyz;
    if (all(c > vec3f(0.0)) && all(c < vec3f(1.0))) {
      past = mix(1.0, textureSampleCompareLevel(directionalShadowMap, shadowSampler, vec2f(c.x, 1.0 - c.y), i32(layer), c.z), lights.cascadeParams[layer].w);
    }
  }
  return U.uKeyRadiance * (past * (1.0 - U.cloud * 0.84));
}
`;

// From N, V, base, rough, metal, sheenAmt and ao to colour.
const SHADE = /* wgsl */`
  let L = normalize(U.uKeyDir);
  let H = normalize(L + V);
  let keyRad = keyLight(in.eyeW, in.position, 0.5);
  let ndl = max(dot(N, L), 0.0);
  let ndv = max(dot(N, V), 0.001);
  let ndh = max(dot(N, H), 0.0);
  let vdh = max(dot(V, H), 0.0);
  let a = max(0.045, rough * rough);
  let a2 = a * a;
  let dDenom = ndh * ndh * (a2 - 1.0) + 1.0;
  let D = a2 / max(PI * dDenom * dDenom, 1e-5);
  let k = rough + 1.0;
  let kG = (k * k) * 0.125;
  let G = (ndv / (ndv * (1.0 - kG) + kG)) * (ndl / (ndl * (1.0 - kG) + kG));
  let F0 = mix(vec3f(0.04), base, metal);
  let F = F0 + (vec3f(1.0) - F0) * pow(max(1.0 - vdh, 0.0), 5.0);
  let specDirect = (D * G * F) / max(4.0 * ndv * ndl, 1e-4);
  // Energy-conserving diffuse + subtle wrap for cloth microfibers
  let kD = (vec3f(1.0) - F) * (1.0 - metal);
  let wrapDiff = max((dot(N, L) + 0.12 * sheenAmt) / (1.0 + 0.12 * sheenAmt), 0.0);
  let direct = (kD * base * RECIPROCAL_PI * wrapDiff + specDirect * ndl) * keyRad;
  let skyDiffuse = mix(sampleSkyDome(N), cloudGlow(), U.cloud * 0.78);
  let R = reflect(-V, N);
  let envRefl = mix(sampleSkyDome(mix(R, N, rough * rough * 0.7)), cloudGlow(), U.cloud * 0.78);
  let Fenv = F0 + (max(vec3f(1.0 - rough), F0) - F0) * pow(max(1.0 - ndv, 0.0), 5.0);
  // @lighting exportMaterial((frame.viewMatrix * vec4f(N,0)).xyz, rough, metal, base);
  // @lighting lightingEnvironment = packRadiance(envRefl * Fenv * mix(0.85, 0.22, rough) * ao);
  let indirect = (kD * base * skyDiffuse * 0.82 + envRefl * Fenv * mix(0.85, 0.22, rough)) * ao;
  // Cloth microfiber grazing sheen (Charlie-inspired rim scatter)
  let grazing = pow(max(1.0 - ndv, 0.0), 3.2);
  let sheenTint = mix(base, vec3f(1.0), 0.35);
  let clothSheen = sheenTint * (skyDiffuse * 0.55 + keyRad * (0.14 + 0.28 * max(dot(V, -L), 0.0)))
    * grazing * sheenAmt * ao * 0.45;
  var color = direct + indirect + clothSheen;
`;

const cache = new Map();
const once = (key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };

// ---------------------------------------------------------------------------
// Things that were made

const made = ({ dial, webbing, band, useColor, instanced }) => once(`made|${+dial}|${+webbing}|${+band}|${+useColor}|${+instanced}`, () => {
  const at = useColor ? 4 : 3;
  return head(LIGHT) + /* wgsl */`
${dial ? '@group(2) @binding(1) var cloth: texture_2d<f32>;\n@group(2) @binding(2) var clothSampler: sampler;' : ''}
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) nW: vec3f,
  @location(1) tint: vec3f,
  @location(2) pLocal: vec3f,
  @location(3) eyeW: vec3f,
  @location(4) tex: vec2f,
}
@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) uv: vec2f,${useColor ? ' @location(3) color: vec3f,' : ''}
  ${instanced ? [0, 1, 2, 3].map((i) => `@location(${at + i}) im${i}: vec4f,`).join(' ') : ''}) -> VOut {
  var out: VOut;
  out.tex = uv;
  out.pLocal = ${band ? 'vec3f(uv, 0.0)' : 'position'};
  out.tint = ${useColor ? 'color' : 'vec3f(1.0)'};
  var n = normal;
  var p = vec4f(position, 1.0);
${instanced ? /* wgsl */`
  let instanceMatrix = mat4x4f(im0, im1, im2, im3);
  let im = mat3x3f(im0.xyz, im1.xyz, im2.xyz);
  n = im * (n / max(vec3f(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2])), vec3f(1e-12)));
  p = instanceMatrix * p;
  out.pLocal = position * vec3f(length(im0.xyz), length(im1.xyz), length(im2.xyz));` : ''}
  let mvPosition = object.modelViewMatrix * p;
  out.position = frame.projectionMatrix * mvPosition;
  out.nW = inverseTransformDirection(normalize(object.normalMatrix * n), frame.viewMatrix);
  out.eyeW = (vec4f(-mvPosition.xyz, 0.0) * frame.viewMatrix).xyz;
  return out;
}
@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  var N = normalize(in.nW) * select(-1.0, 1.0, frontFacing);
  let V = normalize(in.eyeW);
  var base = U.ink * in.tint;
  let metal = U.uMatParams.x;
  var rough = U.uMatParams.y;
  var sheenAmt = U.uMatParams.z;
  let ao = 0.72 + 0.28 * (dot(N, U.vertical) * 0.5 + 0.5);
${dial ? `
  let dialTex = textureSample(cloth, clothSampler, in.tex).rgb;
  base *= dialTex;
  rough = 0.14;` : ''}${webbing ? /* wgsl */`
  // A woven tape: ribs along it, crossed by the weft, and a flat selvage.
  let across = in.pLocal.x * 520.0;
  let along = in.pLocal.y * 360.0;
  let near = 1.0 - smoothstep(0.25, 0.9, max(fwidth(across), fwidth(along)));
  let rib = cos(6.28318 * across);
  let weft = cos(6.28318 * (along + 0.5 * floor(across + 0.5)));
  base *= 1.0 + near * (0.09 * rib + 0.08 * weft - 0.06);
  let tapeAcross = normalize(cross(dpdy(-in.eyeW), N) * dpdx(in.pLocal.x) + cross(N, dpdx(-in.eyeW)) * dpdy(in.pLocal.x) + vec3f(1e-9));
  N = normalize(N - tapeAcross * near * 0.18 * sin(6.28318 * across));` : ''}
${SHADE}
${dial ? /* wgsl */`
  // Subtle sapphire glass specular reflection + luminous tritium dial markings at night
  let glassFres = 0.04 + 0.96 * pow(max(1.0 - ndv, 0.0), 5.0);
  color += sampleSkyDome(R) * glassFres * 0.65;
  let tickGlow = smoothstep(0.45, 0.85, dot(dialTex, vec3f(0.3, 0.5, 0.2)));
  color += dialTex * vec3f(0.55, 0.92, 0.78) * tickGlow * U.uNight * 0.28;` : ''}
  return vec4f(max(color, vec3f(0.0)), 1.0);
}
`;
});

// ---------------------------------------------------------------------------
// Lines: a flat strip turned to the eye, never narrower than a pixel and a
// third. What it is wider than the cord it covers that much less.

const LINES = () => once('lines', () => head(LIGHT) + /* wgsl */`
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) side: vec3f,
  @location(1) toEye: vec3f,
  @location(2) across: f32,
  @location(3) cover: f32,
  @location(4) tint: vec3f,
  @location(5) run: vec2f,
  @location(6) eyeW: vec3f,
}
@vertex fn vs(@location(0) position: vec3f, @location(1) im0: vec4f, @location(2) im1: vec4f, @location(3) im2: vec4f, @location(4) im3: vec4f) -> VOut {
  // im0: from, thickness; im1: to, how far it hangs; im2: which way, how much it whips; im3: colour, phase
  let t = position.y;
  let bow = 4.0 * t * (1.0 - t);
  let d = im1.xyz - im0.xyz;
  let whip = im2.w * sin(3.14159 * t) * vec3f(sin(t * 11.0 + im3.w), 0.4 * cos(t * 9.0 + im3.w * 1.3), cos(t * 13.0 + im3.w * 1.7));
  let p = im0.xyz + d * t + im2.xyz * (im1.w * bow) + whip;
  let tangent = d + im2.xyz * (im1.w * 4.0 * (1.0 - 2.0 * t));
  let mv = (object.modelViewMatrix * vec4f(p, 1.0)).xyz;
  let dir = (object.modelViewMatrix * vec4f(tangent, 0.0)).xyz;
  let eye = normalize(-mv);
  let side = normalize(cross(dir, eye) + vec3f(1e-9, 0.0, 0.0));
  let pixel = 2.0 * max(-mv.z, 0.02) / (frame.projectionMatrix[1][1] * frame.viewport.w);
  let wide = max(im0.w, 1.35 * pixel * step(1e-6, im0.w));
  var out: VOut;
  out.position = frame.projectionMatrix * vec4f(mv + side * (0.5 * wide * position.x), 1.0);
  out.side = inverseTransformDirection(side, frame.viewMatrix);
  out.toEye = inverseTransformDirection(eye, frame.viewMatrix);
  out.eyeW = (vec4f(-mv, 0.0) * frame.viewMatrix).xyz;
  out.across = position.x;
  out.cover = im0.w / max(wide, 1e-6);
  out.tint = im3.xyz;
  out.run = vec2f(t * length(d), pixel);
  return out;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let s = clamp(in.across, -1.0, 1.0);
  let V = normalize(in.toEye);
  let N = normalize(in.side * s + V * sqrt(max(0.0, 1.0 - s * s)));
  // the braid of the sheath, where it is near enough to be seen
  let braid = 1.0 - 0.22 * (1.0 - smoothstep(0.0004, 0.0016, in.run.y)) * smoothstep(0.1, 0.9, abs(sin(in.run.x * 900.0 + s * 2.4)));
  let base = U.ink * in.tint * braid;
  // (thin and pale: light goes round in the sheath, whichever side it comes from)
  let L = normalize(U.uKeyDir);
  let key = keyLight(in.eyeW, in.position, 0.5);
  let sky = mix(0.5 * (sampleSkyDome(N) + sampleSkyDome(V)), cloudGlow(), U.cloud * 0.78);
  let lit = 0.55 * max(dot(N, L), 0.0) + 0.42 * max(0.0, 1.0 - 0.6 * abs(dot(V, L)));
  let color = base * (RECIPROCAL_PI * key * lit * 1.25 + sky * 0.90);
  return vec4f(max(color, vec3f(0.0)), clamp(in.cover * 1.12, 0.0, 1.0));
}
`);

// ---------------------------------------------------------------------------
// The wing

// What light becomes in going through once: a strong dye gives it its colour, a pale one hardly.
const DYED = /* wgsl */`
fn dyed(ink: vec3f) -> vec3f {
  let c = max(ink, vec3f(0.0));
  let high = max(c.r, max(c.g, c.b));
  let strong = 1.0 - min(c.r, min(c.g, c.b)) / max(high, 1e-4);
  return mix(vec3f(dot(c, vec3f(0.35, 0.50, 0.15))), c, mix(0.42, 1.0, smoothstep(0.40, 0.90, strong))) * 0.60;
}`;

const CLOTH = () => once('sail', () => head(SAIL) + /* wgsl */`
@group(2) @binding(1) var cloth: texture_2d<f32>;
@group(2) @binding(2) var clothSampler: sampler;
@group(2) @binding(3) var knots: texture_2d<f32>;
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) nW: vec3f,
  @location(1) spanW: vec3f,
  @location(2) chordW: vec3f,
  @location(3) eyeW: vec3f,
  @location(4) tex: vec2f,
  // across the cell, its number, what it is, how full it is
  @location(5) cell: vec4f,
  // metres across the wing, along it, how deep the cell is, how much cloth is over
  @location(6) size: vec4f,
  @location(7) lieW: vec3f,      // the outside of the whole sheet, waves left out
}
fn knot(rib: i32, row: i32) -> vec4f { return textureLoad(knots, vec2i(row, rib + i32(U.slot) * ${TABLE_ROWS}), 0); }
// 0..6 along the upper skin, 0..5 along the lower one
fn place(rib: i32, n: i32, low: bool) -> vec3f {
  if (low) { return knot(rib, select(7 + clamp(n, 0, 4), 6, n >= 5)).xyz; }
  return knot(rib, clamp(n, 0, 6)).xyz;
}
struct Along { p: vec3f, d: vec3f }
fn along(rib: i32, u: f32, low: bool) -> Along {
  let last = select(6, 5, low);
  let i = clamp(i32(floor(u)), 0, last - 1);
  let t = u - f32(i);
  let b = place(rib, i, low);
  let c = place(rib, i + 1, low);
  var a = 2.0 * b - c;
  var d = 2.0 * c - b;
  if (i > 0) { a = place(rib, i - 1, low); }
  if (i + 1 < last) { d = place(rib, i + 2, low); }
  let m0 = 0.5 * (c - a);
  let m1 = 0.5 * (d - b);
  let q = b - c;
  let k2 = -3.0 * q - 2.0 * m0 - m1;
  let k3 = 2.0 * q + m0 + m1;
  return Along(b + t * (m0 + t * (k2 + t * k3)), m0 + t * (2.0 * k2 + 3.0 * t * k3));
}
@vertex fn vs(@location(0) position: vec3f, @location(1) aWing: vec4f, @location(2) aTex: vec4f) -> VOut {
  // position: cell, across it, along the skin; aWing: kind, along the lower skin, width of the cloth, depth
  let kind = aWing.x;
  let rib = i32(position.x);
  var p: vec3f;
  var n: vec3f;
  var span: vec3f;
  var chord: vec3f;
  var over = 0.0;
  var full = knot(rib, 0).w;
  var lie = vec3f(0.0, 1.0, 0.0);
  if (kind > 1.5 && kind < 2.5) {
    // a rib: a sheet between the two curves
    let t = along(rib, position.z, false);
    let l = along(rib, aWing.y, true);
    p = mix(l.p, t.p, position.y);
    chord = t.d;
    span = t.p - l.p;
    n = cross(chord, span);
  } else {
    let low = kind > 0.5 && kind < 1.5;
    let a = along(rib, position.z, low);
    let b = along(rib + 1, position.z, low);
    let x = position.y;
    let d = b.p - a.p;
    let far = max(length(d), 1e-4);
    let wide = aWing.z;
    chord = mix(a.d, b.d, x);
    n = normalize(cross(chord, d) + vec3f(0.0, 1e-7, 0.0)) * select(1.0, -1.0, low);
    lie = n;
    // An arc as long as the cloth is wide, over ribs that stand nearer.
    let spare = clamp(wide - far, 0.0, 0.75 * wide);
    over = spare / wide;
    let shape = 4.0 * x * (1.0 - x);
    var sag = sqrt(0.375 * spare * min(far + 0.35 * spare, wide)) * mix(0.42, 1.0, clamp(full, 0.0, 1.0));
    var hem = 1.0;
    if (kind < 1.5) { hem = 1.0 - smoothstep(select(5.2, 4.3, low), select(6.0, 5.0, low), position.z); }
    // (the wind blows the slider up less than its cloth would let it, and hardly once it is drawn together)
    let drawn = select(0.0, clamp((1.0 - full) / 0.7, 0.0, 1.0), kind > 2.5);
    sag *= hem * select(1.0, mix(0.70, 0.10, drawn), kind > 2.5);
    // Loose, it lies in pleats and they run about in the wind.
    let loose = (1.0 - clamp(full, 0.0, 1.0)) * over * hem;
    let deepPleat = select(0.20, 0.0, kind > 2.5);
    let pleat = loose * wide * deepPleat * sin(x * 12.6 + position.z * 1.9 + f32(rib) * 2.3 + U.run) * shape;
    let wave = 0.012 * U.gust * shape * hem * sin(position.z * 2.6 - U.clock * 17.0 + f32(rib) * 1.7);
    let h = sag * shape + pleat + wave;
    p = mix(a.p, b.p, x) + n * h;
    span = d + n * (sag * 4.0 * (1.0 - 2.0 * x) + loose * wide * deepPleat * 12.6 * cos(x * 12.6 + position.z * 1.9 + f32(rib) * 2.3 + U.run) * shape);
    if (kind > 2.5) {
      // the slider, held by its corners alone: soft waves run through it
      let w1 = x * 6.1 + position.z * 0.95 - U.clock * 11.0;
      let w2 = x * 3.7 - position.z * 1.55 + U.clock * 7.3 + 1.0;
      let high = wide * mix(0.026, 0.013, clamp(full, 0.0, 1.0)) * (1.0 - 0.8 * drawn);
      let bend = high * (sin(w1) + 0.7 * sin(w2));
      p += n * bend * shape;
      span += n * (high * (6.1 * cos(w1) + 2.6 * cos(w2)) * shape + bend * 4.0 * (1.0 - 2.0 * x));
      chord += n * high * (0.95 * cos(w1) - 1.09 * cos(w2)) * shape;
      // Its draw string pulled, it is a rope of folds from ring to ring, narrow in the middle.
      let across = chord * ${TAIL.toFixed(1)};
      let v = position.z / ${TAIL.toFixed(1)} - 0.5;
      let waist = drawn * 0.72 * sqrt(max(shape, 0.0));
      p -= across * v * waist;
      let turn = v * 27.0 + x * 5.0 + 1.6 * sin(x * 7.0);
      let fold = 0.0085 * drawn * smoothstep(0.0, 0.12, min(x, 1.0 - x));
      p += n * fold * sin(turn);
      chord = chord * (1.0 - waist) + n * fold * cos(turn) * 27.0 / ${TAIL.toFixed(1)};
      span += n * fold * cos(turn) * (5.0 + 11.2 * cos(x * 7.0));
    }
    n = cross(chord, span) * select(1.0, -1.0, low);
  }
  let m = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  let mvPosition = object.modelViewMatrix * vec4f(p, 1.0);
  var out: VOut;
  // On the ground the skins lie on each other and would show through: the upper one is
  // taken as nearer than it is, along the way it is looked at, and is seen in the same place.
  let nearer = select(0.0, min(0.07, 0.2 * length(mvPosition.xyz)), kind < 0.5) * U.laid;
  out.position = frame.projectionMatrix * vec4f(mvPosition.xyz * (1.0 - nearer / max(length(mvPosition.xyz), 1e-3)), 1.0);
  // (and what is between them, once it is flat, is not seen at all)
  if (kind > 1.5 && kind < 2.5 && full < 0.45 * U.laid) { out.position = vec4f(0.0, 0.0, -2.0, 1.0); }
  out.nW = m * normalize(n + vec3f(0.0, 1e-9, 0.0));
  out.lieW = m * lie;
  out.spanW = m * (span / max(length(span), 1e-5));
  out.chordW = m * (chord / max(length(chord), 1e-5));
  out.eyeW = (vec4f(-mvPosition.xyz, 0.0) * frame.viewMatrix).xyz;
  out.tex = aTex.xy;
  out.cell = vec4f(position.y, position.x, kind, full);
  out.size = vec4f(aTex.zw, aWing.w, over);
  return out;
}
${DYED}
fn facing(c: f32) -> f32 { return 0.5 * (c + sqrt(c * c + 0.045)); }
fn line(d: f32, half: f32, soft: f32) -> f32 { return 1.0 - smoothstep(half - 0.5 * soft, half + 0.5 * soft, d); }
fn hash(p: f32) -> f32 { return fract(sin(p * 127.1) * 43758.5453); }
fn spot(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn blotch(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(spot(i), spot(i + vec2f(1.0, 0.0)), u.x), mix(spot(i + vec2f(0.0, 1.0)), spot(i + vec2f(1.0, 1.0)), u.x), u.y);
}
// Nylon that has been in a bag: flat cloth between creases that run on nearly straight,
// each until it has died away, and cross. (The second of them is how much of which there is at the place.)
fn crease(x: f32) -> f32 { let f = fract(x) - 0.5; return sqrt(4.0 * f * f + 0.004); }
fn creased(p: vec2f) -> vec2f { return vec2f(blotch(p * 0.55 + 3.7), blotch(p.yx * 0.62 + 11.3)); }
fn crumple(p: vec2f, much: vec2f) -> f32 {
  let q = p + 0.16 * sin(p.yx * vec2f(1.3, 1.7) + vec2f(0.4, 2.1));
  let a = dot(q, vec2f(0.51, 0.14));
  let b = dot(q, vec2f(-0.25, 0.62));
  let c = dot(q, vec2f(0.83, -0.74));
  return 0.55 * much.x * crease(a + 0.45 * sin(b * 1.9)) + 0.50 * (1.0 - much.x) * crease(b + 0.40 * sin(a * 2.3 + 1.0)) + 0.34 * much.y * crease(c + 0.35 * sin(b * 2.9));
}
fn layOf(s: f32, c: f32, cell: f32) -> vec2f { return vec2f(s * 0.9 + c * 0.35, c * 0.75 - s * 0.3) + vec2f(cell * 5.3, cell * 2.1); }
// How the cloth stands up off its own mean surface, in metres.
fn relief(s: f32, c: f32, seam: f32, cell: f32, slack: f32, much: vec4f, fine: f32) -> f32 {
  // puckers along the seams, drawn into them, and longer creases where it is slack
  let run = c + 0.02 * sin(c * 9.0 + cell * 2.0);
  let pucker = (sin(run * 96.0 + 3.0 * sin(run * 17.0 + cell)) + 0.6 * sin(run * 161.0 + cell * 5.0)) * exp(-seam * 26.0) * 0.00085 * fine;
  var fold = 0.0;
  if (slack > 0.05) {
    let at = layOf(s, c, cell);
    fold = slack * 0.030 * crumple(at * 5.5, much.xy);
    if (slack > 0.35) { fold += slack * 0.0080 * crumple(at.yx * 14.0, much.zw) * (0.4 + 0.6 * fine); }
  }
  let ripple = sin(c * 21.0 - U.clock * 21.0 + sin(s * 4.0 + cell)) * 0.0016 * U.gust;
  return pucker + fold + ripple;
}
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let kind = in.cell.z;
  let x = in.cell.x;
  let isRib = kind > 1.5 && kind < 2.5;
  let isLow = kind > 0.5 && kind < 1.5;
  let isWing = kind < 1.5;
  let V = normalize(in.eyeW);
  let S = normalize(in.spanW);
  let C = normalize(in.chordW);
  // the outside of the cell
  var O = normalize(in.nW);
  let mile = max(length(fwidth(in.size.xy)), 1e-6);
  let widthM = 0.461;
  let seam = min(x, 1.0 - x) * widthM;
  let k = 1.0 - smoothstep(0.02, 0.07, mile);
  if (!isRib && k > 0.0) {
    let fine = 1.0 - smoothstep(0.006, 0.020, mile);
    let e = 0.004;
    // (the slider is never quite slack: it creases less)
    let over = select(in.size.w, 0.0, kind > 2.5);
    let full = select(in.cell.w, mix(1.0, in.cell.w, 0.3), kind > 2.5);
    let slack = clamp(over * 3.0 - 0.1, 0.0, 1.0) * 0.4 + (1.0 - clamp(full, 0.0, 1.0)) * 1.6;
    var much = vec4f(0.0);
    if (slack > 0.05) {
      let at = layOf(in.size.x, in.size.y, in.cell.y);
      much = vec4f(creased(at * 5.5), 0.0, 0.0);
      if (slack > 0.35) { much = vec4f(much.xy, creased(at.yx * 14.0)); }
    }
    let h0 = relief(in.size.x, in.size.y, seam, in.cell.y, slack, much, fine);
    let h1 = relief(in.size.x + e, in.size.y, seam, in.cell.y, slack, much, fine);
    let h2 = relief(in.size.x, in.size.y + e, seam, in.cell.y, slack, much, fine);
    O = normalize(O - (S * (h1 - h0) + C * (h2 - h0)) / e * k);
  }
  // (which side of the slider is seen is for the whole sheet to say: a wave that leans past the eye
  // would else be cut out of it, triangle by triangle, in the light of the other side)
  let outside = select(dot(O, V) >= 0.0, dot(in.lieW, V) >= 0.0, kind > 2.5);
  var N = select(-O, O, outside);
  if (kind > 2.5) { N = normalize(N + V * max(0.0, 0.40 - dot(N, V))); }
  // The lettering is read from below; on the upper skin it is turned over.
  let letters = vec4f(${LETTERS.map((v) => v.toFixed(3)).join(', ')});
  let onLetters = kind < 0.5 && all(in.tex > letters.xy) && all(in.tex < letters.zw);
  var ink = textureSample(cloth, clothSampler, select(in.tex, vec2f(in.tex.x, letters.y + letters.w - in.tex.y), onLetters)).rgb;
  // (a rib is white; but till its cells have filled it shows between folds of the skins it is sewn to, and is of their colour)
  if (isRib) { ink = mix(ink, vec3f(0.74, 0.72, 0.66), smoothstep(0.70, 0.98, in.cell.w)); }
  if (kind > 2.5) { ink = vec3f(0.60, 0.13, 0.022); }

  // How many layers there are at a place: tapes, hems and patches are folded over.
  var layers = 1.0;
  let ply = max(mile, 0.0012);
  if (isWing) {
    // (every other rib has lines, and is sewn in twice as wide)
    let left = select(0.0055, 0.0115, fract(in.cell.y * 0.5) < 0.25);
    let right = select(0.0055, 0.0115, fract(in.cell.y * 0.5) > 0.25);
    let tape = max(line(x * widthM, left, ply), line((1.0 - x) * widthM, right, ply));
    let v = 1.0 - in.tex.y;
    let run = in.size.y / max(v, 0.02);
    let hemmed = max(line(abs(v - 1.0) * run, 0.022, ply), line(max(v - select(0.0, 0.045, isLow), 0.0) * run, 0.020, ply));
    var patchy = 0.0;
    if (isLow) {
      // where a line comes in the cloth is doubled, in a fan
      let toRib = select((1.0 - x), x, fract(in.cell.y * 0.5) < 0.25) * widthM;
      let c = abs(vec4f(v) - vec4f(0.13, 0.36, 0.60, 0.83)) * run;
      patchy = line(length(vec2f(toRib * 1.35, min(min(c.x, c.y), min(c.z, c.w)))), 0.075, ply);
    }
    layers = 1.0 + 2.0 * tape + 1.0 * hemmed + 1.0 * patchy;
    // twin needle tracks, each side of the tape
    let stitch = line(abs(min(x * widthM / left, (1.0 - x) * widthM / right) - 0.72), 0.10, ply / 0.008) * step(0.35, fract(in.size.y * 310.0));
    ink *= 1.0 - 0.18 * tape + 0.16 * stitch * (1.0 - smoothstep(0.0012, 0.003, mile));
  }
  if (kind > 2.5) {
    // the slider: taped round its edge, and double at the corners where its rings are
    let edge = vec2f(min(in.size.x, ${SLIDER.wide.toFixed(2)} - in.size.x), min(in.size.y, ${SLIDER.deep.toFixed(2)} - in.size.y));
    let tape = line(min(edge.x, edge.y), 0.013, ply);
    layers = 1.0 + 0.9 * tape + 1.0 * line(edge.x + edge.y, 0.10, ply) + 1.6 * clamp((1.0 - in.cell.w) / 0.7, 0.0, 1.0);
    ink *= 1.0 - 0.20 * tape;
  }
  // Ripstop: a heavier thread every six millimetres, both ways.
  let weave = in.size.xy / 0.006;
  let thread = smoothstep(vec2f(0.80), vec2f(0.97), abs(fract(weave) * 2.0 - 1.0)) * (vec2f(1.0) - smoothstep(vec2f(0.18), vec2f(0.6), fwidth(weave)));
  let ripstop = max(thread.x, thread.y);

  let L = normalize(U.uKeyDir);
  // (in the air, past the whole wing, which is let through further on)
  var key: vec3f;
  if (U.laid > 0.5) { key = keyLight(in.eyeW, in.position, 0.12); } else { key = keyLightAloft(in.eyeW, 3.2); }
  let glow = mix(sampleSkyDome(-N), cloudGlow(), U.cloud * 0.78);
  let sky = mix(sampleSkyDome(N), cloudGlow(), U.cloud * 0.78);
  // Zero-porosity nylon. A little under half of what falls on light cloth comes
  // through it, the more so the paler the dye, and next to none through the dark.
  let through = dyed(ink);
  let letThrough = pow(through + vec3f(1e-4), vec3f(layers)) * (1.0 - 0.10 * ripstop);
  let face = ink * (1.0 + 0.05 * ripstop) * mix(1.0, 0.92, clamp(layers - 1.0, 0.0, 1.0));

  // What reaches this skin from inside the cell, through the one across from it
  let ndl = dot(O, L);
  var inSun = vec3f(0.0);
  var inSky = vec3f(0.0);
  let shut = clamp(in.cell.w, 0.0, 1.0);
  let deep = max(in.size.z, 0.01) * shut;
  // the sun is on the far side of the cell: follow it across to where it came in
  // (by the lie of the cell, not of each crease in it)
  let away = max(-dot(normalize(in.nW), L), 0.10);
  let slip = clamp(deep * dot(S, L) / away / widthM, -3.0, 3.0);
  let entryAt = x + slip;
  // the further it has come, the softer the shade of what stood in its way
  let blur = max(fwidth(entryAt), 0.012 + 0.16 * abs(slip));
  if (isWing) {
    // each rib on the way is one more layer, and its shade lies on the cloth
    var ribs = 0.0;
    for (var i = -2; i <= 3; i++) {
      let r = f32(i);
      ribs += smoothstep(r - blur, r + blur, max(entryAt, x)) - smoothstep(r - blur, r + blur, min(entryAt, x));
    }
    let entry = in.tex + vec2f(slip / ${CHAMBERS}.0, -deep * dot(C, L) / away / 2.9);
    let other = textureSampleLevel(cloth, clothSampler, clamp(entry, vec2f(0.002), vec2f(0.998)), 1.0 + 1.6 * abs(slip)).rgb;
    let filterBy = dyed(other);
    let seamAt = abs(fract(entryAt + 0.5) - 0.5) * widthM;
    let seamShade = 1.0 - 0.45 * line(seamAt, 0.010, 0.010);
    inSun = filterBy * pow(vec3f(0.52, 0.50, 0.46), vec3f(ribs)) * seamShade;
    // light that has been about inside the cell
    inSky = filterBy * 0.55 + vec3f(0.10);
    // on the ground, or in a bundle, the skins lie on each other
    inSun = mix(filterBy, inSun, shut);
  } else {
    inSun = vec3f(1.0); inSky = vec3f(1.0);
  }

  var color: vec3f;
  let rough = 0.52;
  let ndv = max(dot(N, V), 0.001);
  // (threads are round: along the light a cloth takes some on both its faces)
  let lit = facing(ndl);
  let shade = facing(-ndl);
  // (flat on the ground there is no inside: a skin turned over is only its back)
  let flat = U.laid * (1.0 - shut) > 0.5;
  if (outside || !isWing || flat) {
    // Seen from without. Its own face: sun and sky; through it: the light in the cell.
    let front = select(facing(dot(N, L)), lit, isWing && !flat);
    let behind = select(facing(-dot(N, L)), shade, isWing && !flat);
    color = face * (RECIPROCAL_PI * key * front + sky * 0.80)
      + letThrough * (RECIPROCAL_PI * key * behind * inSun * 2.1 + glow * inSky * 0.62 + U.uGroundBounce * 0.05);
    // forward scatter: a halo in the cloth where the sun stands behind it
    let into = pow(max(dot(-V, L), 0.0), 9.0);
    color += letThrough * key * behind * inSun * into * 1.15;
  } else {
    // Seen from in the cell, by its mouth: the sun through this skin, and dusk
    let back = max(ndl, 0.0);
    color = letThrough * RECIPROCAL_PI * key * back * 2.0 + face * (glow * 0.16 + sky * 0.10) + letThrough * glow * 0.4;
  }
  // a thin gloss: calendered nylon catches the sky along the edge of each cell
  let H = normalize(L + V);
  let ndh = max(dot(N, H), 0.0);
  let alpha = rough * rough;
  let q = ndh * ndh * (alpha * alpha - 1.0) + 1.0;
  let front2 = max(dot(N, L), 0.0);
  let gloss = alpha * alpha / (PI * q * q) * 0.25 / max(0.25, ndv + front2);
  let fres = 0.035 + 0.55 * pow(1.0 - ndv, 5.0);
  let R = reflect(-V, N);
  color += (gloss * front2 * key * 0.045 + mix(sampleSkyDome(R), cloudGlow(), U.cloud * 0.78) * fres * 0.42) * select(0.25, 1.0, outside || !isWing);
  // (it is dark in there once the skins lie on each other)
  if (isRib) { color *= mix(0.55, mix(0.92, 0.45, smoothstep(0.05, 0.9, in.size.y)), shut); }
  // @lighting exportMaterial((frame.viewMatrix * vec4f(N,0)).xyz, rough, 0.0, face);
  // @lighting lightingEnvironment = packRadiance(vec3f(0.0));
  return vec4f(max(color, vec3f(0.0)), 1.0);
}
`);

/** One port for all of it: `defines` says which. */
export function portSkydiveRig(material, { instanced = false, hasColor = true } = {}) {
  const defs = material.defines || {}, base = {
    uniforms: material.uniforms,
    get state() {
      return { depthTest: material.depthTest !== false, depthWrite: material.depthWrite !== false, cullMode: CULL[material.side] ?? 'back',
        ...(material.transparent ? { blend: 'alpha' } : {}) };
    },
  };
  if (defs.SAIL) {
    material.userData.wgslWorld = { ...base, code: CLOTH(), layout: SAIL, attributes: [['position'], ['aWing', 'vec4f'], ['aTex', 'vec4f']], phase: 'opaque',
      textures: [{ binding: 1, uniform: 'cloth', kind: '2d', sampler: { binding: 2 } }, { binding: 3, uniform: 'knots', kind: '2d', sampleType: 'unfilterable-float', texelData: true }] };
  } else if (defs.LINES) {
    material.userData.wgslWorld = { ...base, code: LINES(), layout: LIGHT, attributes: [['position']], textures: [], phase: 'transparent', castShadow: false };
  } else {
    const dial = Boolean(defs.DIAL), webbing = Boolean(defs.WEBBING), band = Boolean(defs.BAND), useColor = Boolean(material.vertexColors) && hasColor;
    material.userData.wgslWorld = { ...base, code: made({ dial, webbing, band, useColor, instanced }), layout: LIGHT,
      attributes: [['position'], ['normal'], ['uv'], ...(useColor ? [['color']] : [])],
      textures: dial ? [{ binding: 1, uniform: 'cloth', kind: '2d', sampler: { binding: 2 } }] : [], phase: 'opaque' };
  }
  return material;
}
