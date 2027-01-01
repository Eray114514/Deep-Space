// How the mountain of tools/ibex-lab.html looks: soil, scree, dry grass and bare rock from the
// game's own scans (assets/surfaces/scan, CC0), broken cliffs, stones and tufts of grass.
import * as THREE from 'three';
import { THREE_LIGHTING_WGSL } from '/src/webgpu/world/three-chunks-wgsl.js';
import { PMREM_LAYOUT, PMREM_WGSL, pmremUniforms } from '/src/webgpu/world/materials/three-extra-chunks-wgsl.js';
import { portStandardMaterial } from '/src/webgpu/world/standard-wgsl.js';
import { bare as height, height as whole, boulderAt, ROCKS, middle, cover, bumps, hash, smooth, clamp, lerp, COURSE, CLIFFS, GORGE, SECTIONS, SHEER, STONES, KICKERS, edge, lip, stoneAt, profile, RIBS, ribOut, ribTop } from './course.js';
import { lightPool } from './light.js';

const { sin, cos, abs, max, min, hypot, floor, round, sqrt, PI } = Math, V = THREE.Vector3;
const FOLDER = '/assets/surfaces/scan/', LAYERS = [['forest_ground_04', 3.2], ['rocks_ground_02', 2.6], ['withered_grass', 2.4], ['rock_face_03', 3.4]], SIZE = 1024;

const LAYOUT = [['uTint', 'vec4f'], ['fog', 'f32'], ['useEnv', 'f32'], ...PMREM_LAYOUT];
const WGSL = (instanced) => THREE_LIGHTING_WGSL + /* wgsl */`
struct GroundUniforms { ${LAYOUT.map(([n, t]) => `${n}: ${t},`).join(' ')} }
@group(2) @binding(0) var<uniform> U: GroundUniforms;
@group(2) @binding(1) var envMap: texture_cube<f32>;
@group(2) @binding(2) var envMapSampler: sampler;
@group(2) @binding(3) var scans: texture_2d_array<f32>;
@group(2) @binding(4) var wrap: sampler;
@group(2) @binding(5) var lean: texture_2d_array<f32>;
${PMREM_WGSL}
struct Out { @builtin(position) clip: vec4f, @location(0) viewPos: vec3f, @location(1) normal: vec3f, @location(2) world: vec3f, @location(3) kinds: vec4f, @location(4) shadow: vec4f, @location(5) lit: vec2f }
fn laid(p: vec3f, n: vec3f, kinds: vec4f, lit: vec2f) -> Out {
  var o: Out; let wp = vec4f(p, 1.0); let v = frame.viewMatrix * wp;
  o.clip = frame.projectionMatrix * v; o.viewPos = -v.xyz; o.normal = n; o.world = p; o.kinds = kinds; o.lit = lit;
  if (lights.numDirectionalShadows > 0u) { o.shadow = lights.directionalShadowMatrix[0] * (wp + vec4f(n * lights.directionalLightShadows[0].shadowNormalBias, 0.0)); }
  return o;
}
@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) kinds: vec4f, @location(3) lit: vec4f) -> Out { return laid((object.modelMatrix * vec4f(p, 1.0)).xyz, normalize((object.modelMatrix * vec4f(n, 0.0)).xyz), kinds, lit.xy); }
${instanced ? `@vertex fn vsInstanced(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) kinds: vec4f, @location(3) lit: vec4f, @location(4) c0: vec4f, @location(5) c1: vec4f, @location(6) c2: vec4f, @location(7) c3: vec4f) -> Out { return stone(p, n, kinds, vec2f(1.0), c0, c1, c2, c3); }
@vertex fn vsShaded(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) kinds: vec4f, @location(3) lit: vec4f, @location(4) c0: vec4f, @location(5) c1: vec4f, @location(6) c2: vec4f, @location(7) c3: vec4f, @location(8) shade: vec3f) -> Out { return stone(p, n, kinds, shade.xy, c0, c1, c2, c3); }
fn stone(p: vec3f, n: vec3f, kinds: vec4f, lit: vec2f, c0: vec4f, c1: vec4f, c2: vec4f, c3: vec4f) -> Out {
  let m = mat4x4f(c0, c1, c2, c3); let s = vec3f(dot(c0.xyz, c0.xyz), dot(c1.xyz, c1.xyz), dot(c2.xyz, c2.xyz)); return laid((m * vec4f(p, 1.0)).xyz, normalize((m * vec4f(n / s, 0.0)).xyz), kinds, lit); }` : ''}
fn gHash(p: vec2f) -> f32 { var h = vec3f(fract(p.xyx * .1031)); h += dot(h, h.yzx + 33.33); return fract((h.x + h.y) * h.z); }
fn gNoise(p: vec2f) -> f32 { let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f); return mix(mix(gHash(i), gHash(i + vec2f(1.0, 0.0)), u.x), mix(gHash(i + vec2f(0.0, 1.0)), gHash(i + vec2f(1.0, 1.0)), u.x), u.y); }
// (a noise finer than a pixel is no noise, but its middle)
fn gSoft(p: vec2f, foot: f32) -> f32 { return mix(gNoise(p), .5, smoothstep(.25, .9, foot)); }
struct Bit { colour: vec3f, high: f32, tilt: vec2f, rough: f32, open: f32 }
fn bit(uv: vec2f, layer: i32, dx: vec2f, dy: vec2f, far: f32) -> Bit {
  // laid twice, each time from another place in it, and the one or the other by a slow noise: no square of it comes back in rows
  let coarse = length(dx) + length(dy); let pick = mix(gNoise(uv * .43 + f32(layer) * 7.0) * 6.0 + gNoise(uv * 1.7) * .5, 3.0, smoothstep(.12, .50, coarse)); let i = floor(pick); let f = pick - i; let ta = i * 2.4; let tb = ta + 2.4; let ra = mat2x2f(cos(ta), sin(ta), -sin(ta), cos(ta)); let rb = mat2x2f(cos(tb), sin(tb), -sin(tb), cos(tb)); let oa = sin(vec2f(3.0, 7.0) * i) * 5.0; let ob = sin(vec2f(3.0, 7.0) * (i + 1.0)) * 5.0;
  let ca = textureSampleGrad(scans, wrap, ra * uv + oa, layer, ra * dx, ra * dy); let cb = textureSampleGrad(scans, wrap, rb * uv + ob, layer, rb * dx, rb * dy); let k = smoothstep(.25, .75, f + .35 * (cb.a - ca.a));
  let la = textureSampleGrad(lean, wrap, ra * uv + oa, layer, ra * dx, ra * dy); let lb = textureSampleGrad(lean, wrap, rb * uv + ob, layer, rb * dx, rb * dy); let c = mix(ca, cb, k); let l = mix(la, lb, k); var b: Bit;
  b.colour = c.rgb; b.high = c.a; b.tilt = mix((la.xy * 2.0 - 1.0) * ra, (lb.xy * 2.0 - 1.0) * rb, k); b.rough = l.z; b.open = l.w;
  // further off the same scan again, five times as wide and turned, so that no square of it is seen to come back
  let q = vec2f(uv.x * .19 + uv.y * .07, uv.y * .19 - uv.x * .07) + .37; let w = textureSampleGrad(scans, wrap, q, layer, dx * .2, dy * .2);
  b.colour = mix(b.colour, w.rgb, .32 + .50 * far); b.colour = mix(b.colour, textureSampleLevel(scans, wrap, uv, layer, 9.0).rgb, .62 * smoothstep(.10, .60, coarse)); b.high = mix(b.high, w.a, .25 + .6 * far); b.tilt *= 1.0 - .55 * far; return b;
}
@fragment fn fs(in: Out) -> @location(0) vec4f {
  let P = in.world; let N = normalize(in.normal); let far = smoothstep(14.0, 95.0, length(in.viewPos)); let dPx = dpdx(P); let dPy = dpdy(P);
  let foot = length(dPx) + length(dPy); let patchy = gSoft(P.xz * .21, foot * .21) * .45 + gSoft(P.xz * .73 + 7.0, foot * .73) * .30 + gNoise(P.xz * .013) * .25; let fine = gSoft(P.xz * 3.1, foot * 3.1);
  // how much of what: a worn way, scree, grass, rock
  var w = vec4f(in.kinds.x, 0.0, 0.0, 0.0); let steep = smoothstep(.84, .66, N.y + .10 * (patchy - .5)); w.w = clamp(max(steep, in.kinds.y * smoothstep(.40, .62, patchy + .30 * in.kinds.y)), 0.0, 1.0);
  w.x = clamp(w.x + (fine - .5) * .3 * smoothstep(0.0, .3, w.x) * (1.0 - smoothstep(.8, 1.0, w.x)), 0.0, 1.0) * (1.0 - w.w); let rest = (1.0 - w.w) * (1.0 - w.x);
  w.y = rest * clamp(in.kinds.z * .8 + smoothstep(.48, .80, patchy) * .62, 0.0, 1.0); w.z = max(rest - w.y, 0.0);
  var bits: array<Bit, 4>; let scale = vec4f(${LAYERS.map(([, s]) => (1 / s).toFixed(4)).join(', ')});
  for (var i = 0; i < 3; i++) { if (w[i] > .004) { let k = scale[i]; bits[i] = bit(P.xz * k + f32(i) * .31, i, dPx.xz * k, dPy.xz * k, far); } }
  if (w.w > .004) {
    let k = scale.w; let a = pow(abs(N), vec3f(5.0)); let s = a / (a.x + a.y + a.z); var r: Bit; r.colour = vec3f(0.0); var t3 = vec3f(0.0);
    if (s.x > .02) { let b = bit(vec2f(P.z, -P.y) * k, 3, vec2f(dPx.z, -dPx.y) * k, vec2f(dPy.z, -dPy.y) * k, far); r.colour += b.colour * s.x; r.high += b.high * s.x; r.rough += b.rough * s.x; r.open += b.open * s.x; t3 += vec3f(0.0, b.tilt.y, b.tilt.x) * s.x; }
    if (s.y > .02) { let b = bit(P.xz * k, 3, dPx.xz * k, dPy.xz * k, far); r.colour += b.colour * s.y; r.high += b.high * s.y; r.rough += b.rough * s.y; r.open += b.open * s.y; t3 += vec3f(b.tilt.x, 0.0, -b.tilt.y) * s.y; }
    if (s.z > .02) { let b = bit(vec2f(P.x, -P.y) * k + .5, 3, vec2f(dPx.x, -dPx.y) * k, vec2f(dPy.x, -dPy.y) * k, far); r.colour += b.colour * s.z; r.high += b.high * s.z; r.rough += b.rough * s.z; r.open += b.open * s.z; t3 += vec3f(b.tilt.x, b.tilt.y, 0.0) * s.z; }
    // beds of the rock, one paler and one darker
    let bed = P.y * .42 + .9 * gNoise(P.xz * .045) + .25 * gNoise(vec2f(P.x * .3, P.y * 1.1)); let bw = .42 * (abs(dPx.y) + abs(dPy.y)) + .05 * (length(dPx.xz) + length(dPy.xz)); let stripe = mix(.5, gNoise(vec2f(bed * 2.1, 3.0)), .6 * (1.0 - smoothstep(.12, .5, bw * 2.1))) + mix(0.0, gNoise(vec2f(bed * 6.7, 9.0)) - .5, .4 * (1.0 - smoothstep(.12, .5, bw * 6.7)));
    // and great ones, some metres thick: cream, rust, plum
    let great = P.y * .062 + .5 * gNoise(P.xz * .011) + .10 * gNoise(P.xz * .09); let gf = (abs(dPx.y) + abs(dPy.y)) * .105 + foot * .004; let g0 = gSoft(vec2f(great * 1.7, 21.0), gf); let g1 = gSoft(vec2f(great * 1.7, 47.0), gf); let grey = dot(r.colour, vec3f(.30, .55, .15));
    let sheer = mix(.42, 1.0, smoothstep(.75, .35, N.y)); r.colour = mix(r.colour, vec3f(1.62, 1.24, .84) * grey, sheer * smoothstep(.50, .78, g0)); r.colour = mix(r.colour, r.colour * vec3f(.80, .62, .58), sheer * smoothstep(.55, .75, g1) * (1.0 - smoothstep(.52, .72, g0)));
    r.colour *= mix(vec3f(.72, .68, .66), vec3f(1.30, 1.21, 1.12), stripe); r.tilt = t3.xz; bits[3] = r; bits[3].open = r.open * (.75 + .25 * smoothstep(.25, .6, stripe));
    // (its tilt has three parts: the third goes with the colour of none)
    tiltY = t3.y;
  }
  // what stands higher is seen first where two of them meet
  var top = 0.0; var h = vec4f(0.0); for (var i = 0; i < 4; i++) { if (w[i] > .004) { h[i] = w[i] + bits[i].high * .55 * smoothstep(0.0, .25, w[i]); top = max(top, h[i]); } }
  var sum = 0.0; var colour = vec3f(0.0); var tilt = vec3f(0.0); var rough = 0.0; var open = 0.0;
  for (var i = 0; i < 4; i++) { let k = max(h[i] - top + .22, 0.0) * step(.004, w[i]); if (k > 0.0) { let b = bits[i]; sum += k; var c = b.colour; if (i == 0) { c *= U.uTint.rgb; } if (i == 1) { c = mix(c, dot(c, vec3f(.3, .55, .15)) * vec3f(1.30, 1.02, .76), .6) * 1.12; } if (i == 2) { c *= mix(vec3f(.78, .74, .50), vec3f(1.0, .90, .66), patchy); } colour += c * k; tilt += select(vec3f(b.tilt.x, 0.0, -b.tilt.y), vec3f(b.tilt.x, tiltY, b.tilt.y), i == 3) * k; rough += b.rough * k; open += b.open * k; } }
  colour /= sum; tilt /= sum; rough /= sum; open /= sum; colour *= .86 + .26 * gNoise(P.xz * .037) + (in.kinds.w - .5) * .3;
  let nWorld = normalize(N + (tilt - N * dot(tilt, N)) * mix(1.05, .7, w.x)); let normal = normalize((frame.viewMatrix * vec4f(nWorld, 0.0)).xyz);
  var material: PhysicalMaterial; material.diffuseColor = colour; material.diffuseContribution = colour; material.metalness = 0.0; material.roughness = clamp(rough * .3 + .70, .74, 1.0); material.specularColor = vec3f(.022); material.specularColorBlended = vec3f(.022); material.specularF90 = .10;
  let at = -in.viewPos; let view = normalize(in.viewPos); material.dfg = dfgSample(vec2f(material.roughness, saturate(dot(normal, view))));
  var lit = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0)); var light: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) { light = getPointLightInfo(lights.pointLights[i], at); RE_Direct(light, at, normal, view, vec3f(0.0), material, &lit); }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    light = getDirectionalLightInfo(lights.directionalLights[i]);
    if (i < lights.numDirectionalShadows && light.visible && object.receiveShadow > .5) { let s = lights.directionalLightShadows[0]; light.color *= getShadow(s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, in.shadow, fragCoordGL(in.clip)); } if (i == 0u) { light.color *= in.lit.x; }
    RE_Direct(light, at, normal, view, vec3f(0.0), material, &lit);
  }
  var ibl = vec3f(0.0); var radiance = vec3f(0.0); if (U.useEnv > .5) { ibl = getIBLIrradiance(normal); radiance = getIBLRadiance(view, normal, material.roughness); }
  // the land lights itself: warm from below
  if (lights.numDirectionalLights > 0u) { let sunUp = (transpose(frame.viewMatrix) * vec4f(lights.directionalLights[0].direction, 0.0)).y; ibl += lights.directionalLights[0].color * vec3f(.105, .080, .058) * max(sunUp, 0.0) * (1.25 - .75 * nWorld.y); }
  RE_Indirect(vec3f(0.0), ibl, radiance, at, normal, view, normal, material, 1.0, &lit); let shut = mix(1.0, open, .85) * in.lit.y;
  return vec4f(lit.directDiffuse * mix(1.0, open, .35) + lit.directSpecular + (lit.indirectDiffuse + lit.indirectSpecular) * shut, 1.0);
}
var<private> tiltY: f32;`;

/** The four scans, as two stacks of pictures: colour with height, and lean with roughness and how open it lies. */
async function scans() {
  const read = async (name) => { const image = new Image(); image.src = FOLDER + name + '.webp'; await image.decode(); const c = new OffscreenCanvas(SIZE, SIZE), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(image, 0, 0, SIZE, SIZE); return g.getImageData(0, 0, SIZE, SIZE).data; };
  const colour = new Uint8Array(SIZE * SIZE * 4 * 4), lean = new Uint8Array(SIZE * SIZE * 4 * 4);
  await Promise.all(LAYERS.map(async ([name], k) => {
    const [c, n, h] = await Promise.all(['_color', '_nrm', '_hao'].map((s) => read(name + s))), o = k * SIZE * SIZE * 4;
    for (let i = 0; i < SIZE * SIZE * 4; i += 4) { colour[o + i] = c[i]; colour[o + i + 1] = c[i + 1]; colour[o + i + 2] = c[i + 2]; colour[o + i + 3] = h[i]; lean[o + i] = n[i]; lean[o + i + 1] = n[i + 1]; lean[o + i + 2] = h[i + 2]; lean[o + i + 3] = h[i + 1]; }
  }));
  const stack = (data, space) => { const t = new THREE.DataArrayTexture(data, SIZE, SIZE, 4); t.colorSpace = space; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t; };
  return { colour: stack(colour, THREE.SRGBColorSpace), lean: stack(lean, THREE.NoColorSpace) };
}

function groundMaterial(maps, env, instanced = false) {
  const m = new THREE.ShaderMaterial(); m.name = 'ibex-ground'; m.envMap = env; m.envMapIntensity = 1; m.envMapRotation = new THREE.Euler(); const pm = () => env;
  m.userData.wgslWorld = {
    code: WGSL(instanced), layout: LAYOUT, bindingScope: 'pass', instanceVertex: instanced ? 'vsInstanced' : undefined, instanceColorVertex: instanced ? 'vsShaded' : undefined,
    uniforms: { ...pmremUniforms(m, pm), uTint: { value: new THREE.Vector4(1.30, 1.12, .92, 0) }, fog: { value: 0 }, useEnv: { value: 1 }, envMap: { value: env }, scans: { value: maps.colour }, lean: { value: maps.lean } },
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['kinds', 'vec4f'], ['lit', 'vec4f']],
    textures: [{ binding: 1, uniform: 'envMap', kind: 'cube', sampler: { binding: 2 } }, { binding: 3, uniform: 'scans', kind: 'array', sampler: { binding: 4 } }, { binding: 5, uniform: 'lean', kind: 'array' }],
    phase: 'opaque', state: { depthTest: true, depthWrite: true, cullMode: 'back', blend: 'none' },
  };
  return m;
}

let pool = null;
const sheet = (rows, cols, at, kinds, material, flip = false, shade = true) => {
  const n = rows * cols, p = new Float32Array(n * 3), q = new Float32Array(n * 3), k4 = new Uint8Array(n * 4), index = new Uint32Array((rows - 1) * (cols - 1) * 6), v = [0, 0, 0];
  for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) { at(j, i, v); p[3 * k] = v[0]; p[3 * k + 1] = v[1]; p[3 * k + 2] = v[2]; }
  let m = 0; for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) { const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1; if (!flip) { index[m++] = a; index[m++] = b; index[m++] = d; index[m++] = a; index[m++] = d; index[m++] = c; } else { index[m++] = a; index[m++] = d; index[m++] = b; index[m++] = a; index[m++] = c; index[m++] = d; } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setIndex(new THREE.BufferAttribute(index, 1)); g.computeVertexNormals(); q.set(g.attributes.normal.array);
  for (let k = 0; k < n; k++) { const c = kinds(p[3 * k], p[3 * k + 1], p[3 * k + 2], q[3 * k + 1], k); for (let i = 0; i < 4; i++) k4[4 * k + i] = round(255 * clamp(c[i], 0, 1)); }
  const lit = new THREE.BufferAttribute(new Uint8Array(n * 4).fill(255), 4, true); g.setAttribute('lit', lit);
  if (shade) pool.ask(p, shade === true ? null : { cols, near: Array.from({ length: rows }, (_, j) => shade(j)) }).then((l) => { for (let k = 0; k < n; k++) { lit.array[4 * k] = l[2 * k]; lit.array[4 * k + 1] = l[2 * k + 1]; } lit.needsUpdate = true; });
  g.setAttribute('kinds', new THREE.BufferAttribute(k4, 4, true)); g.computeBoundingSphere(); const mesh = new THREE.Mesh(g, material); mesh.receiveShadow = true; return mesh;
};

export async function buildGround(scene, env, rest = () => new Promise((r) => setTimeout(r))) {
  pool = lightPool(); const maps = await scans(), material = groundMaterial(maps, env), stony = groundMaterial(maps, env, true), D = COURSE.long, near = [];
  // How far across: fine where one rides, coarse up the sides
  const half = []; for (let x = 0; x < 250; x += x < 9 ? .42 : x < 26 ? .72 : min(8, .8 + (x - 26) * .045)) half.push(x); const across = [...half.slice(1).reverse().map((x) => -x), ...half];
  // Rows down it: as far apart as the slope lets them be, and one on each side of every edge
  const cuts = [...CLIFFS.map((c, k) => ({ d: c.d, at: (x) => edge(k, x), drop: c.drop, k })), { d: GORGE.from, at: (x) => lip(0, x), wide: .8 }, { d: GORGE.to - .8, at: (x) => lip(1, x) - .8, wide: .8 }];
  const jumpy = (d) => KICKERS.some((k) => d > -k.z - k.long - 2 && d < -k.z + k.top + k.fall + 2) || d > STONES.from && d < STONES.to;
  let rows = []; for (let d = -60; d < D + 260;) { rows.push(d); const s = abs(profile(d + .3) - profile(d)) / .3; d += clamp((jumpy(d) ? .42 : d < D ? .75 : 2.2) / sqrt(1 + s * s), .085, 2.2); }
  for (const c of cuts) { const w = c.wide || SHEER; rows = rows.filter((d) => abs(d - c.d - w / 2) > .30); rows.push(c.d - .24, c.d - .07, c.d, c.d + w * .5, c.d + w, c.d + w + .12, c.d + w + .3); } rows.sort((a, b) => a - b);
  // the brink of a cliff is worn pale
  const brink = (x, d) => { let k = 0; for (const c of cuts) if (abs(d - c.d) < 30) { const off = c.at(x) - d; if (off > -.1 && c.drop) k = max(k, 1 - smooth(.3, 2.4, off)); } return k; };
  // every row bends as the edges before and behind it do
  const bent = (d, x) => { let k = 0; while (k < cuts.length && cuts[k].d < d) k++; const a = cuts[k - 1], b = cuts[k], gap = a && b ? b.d - a.d : 1e9, near = min(42, gap - 1.2), of = (c, far) => c && far < near ? (c.at(x) - c.d) * (1 - smooth(1.2, near, far)) : 0; return d + of(a, a ? d - a.d : 0) + of(b, b ? b.d - d : 0); };
  for (let from = 0, n = 0; from < rows.length - 1; n++) {
    const to = min(rows.length - 1, from + 96), part = rows.slice(from, to + 1), mid = middle(-part[part.length >> 1]);
    const mesh = sheet(part.length, across.length, (j, i, v) => { const x = mid + across[i], d = bent(part[j], x); v[0] = x; v[1] = height(x, -d); v[2] = -d; }, (x, y, z, up) => { const c = cover(x, z, up); return [c.way, c.rock, .10 + .5 * smooth(1.6, 5, abs(x - middle(z))) * (.5 + .5 * bumps(x / 9, z / 8)), .5 + .3 * bumps(x / 3.1, z / 3.4) + .45 * brink(x, -z)]; }, material, false, (j) => cuts.some((c) => abs(part[j] - c.d) < 2.6));
    mesh.name = 'ground'; scene.add(mesh); from = to; if (n % 6 === 5) await rest();
  }
  // The cliffs themselves, in beds, with cracks and ledges: the mountain has them as plain steps
  const wall = (z, x0, x1, top, foot, out, face) => {
    const nx = round((x1 - x0) / .5), tall = 34, ny = round(tall / .42); void face; const mesh = sheet(ny + 1, nx + 1, (j, i, v) => {
      const x = x0 + (x1 - x0) * i / nx, a = top(x), b = foot(x), y = lerp(b - .5, a + .02, 1 - j / ny), u = clamp((a - y) / max(a - b, .01), 0, 1), hem = smooth(0, .10, u) * smooth(1.02, .9, u);
      const beds = abs(bumps(y / 1.9 + 3, x / 31)) * .30 + (bumps(y / .62, x / 13 + 5) > .1 ? .12 : 0), cracks = max(0, 1 - abs(bumps(x / 3.3, y / 19 + 2)) * 7) * .55, lumps = bumps(x / 4.7, y / 3.9) * .38 + bumps(x / 1.5, y / 1.3) * .12;
      v[0] = x; v[1] = y; v[2] = z(x) + out * (.05 + hem * (.16 + beds + lumps * .8 - cracks));
    }, () => [0, 1, 0, .5], material, out > 0); mesh.name = 'cliff'; mesh.castShadow = true; scene.add(mesh); return mesh;
  };
  CLIFFS.forEach((c, k) => { const m = middle(c.z); wall((x) => -(edge(k, x) + SHEER * .5), m - 110, m + 110, (x) => height(x, -edge(k, x) + .02), (x) => height(x, -(edge(k, x) + SHEER) - .02), -1); });
  { const m = middle(-GORGE.from); wall((x) => -(lip(0, x) + .4), m - 120, m + 120, (x) => height(x, -lip(0, x) + .02), (x) => height(x, -(lip(0, x) + .82)), -1); wall((x) => -(lip(1, x) - .4), m - 120, m + 120, (x) => height(x, -lip(1, x) - .02), (x) => height(x, -(lip(1, x) - .82)), 1); }
  // What stands beside the way: round it and up, and then in over the top of it
  for (const r of RIBS) {
    const low = min(...[-1, 0, 1].flatMap((a) => [-1, 0, 1].map((b) => { const u = a * r.long, v = b * r.wide; return height(r.x + u * r.s + v * r.c, r.z - u * r.c + v * r.s); }))) - 1.5, nx = round((r.long + r.wide) * 4 / .55), tall = max(r.from, r.to) - low, ny = round(tall / .42), caps = 7;
    const mesh = sheet(ny + caps + 1, nx + 1, (j, i, v) => {
      const a = (i % nx) / nx * 2 * PI + .5 * PI * r.side, ca = cos(a), sa = sin(a), sq = 1 / (ca ** 4 + sa ** 4) ** .25, out = ribOut(r, a) * sq, at = (k) => [ca * r.long * out * k, sa * r.wide * out * k], [u1, v1] = at(.985), top = ribTop(r, u1, v1), up = min(j, ny) / ny, y = lerp(low, top, up);
      const hem = smooth(1.0, .93, up), beds = abs(bumps(y / 1.9 + 3, r.n * 3 + (u1 + v1) / 31)) * .34 + (bumps(y / .62, r.n + (u1 - v1) / 13) > .1 ? .13 : 0), cracks = max(0, 1 - abs(bumps((u1 - v1 * 1.3) / 3.1 + r.n, y / 17 + 2)) * 7) * .5, lumps = bumps((u1 + v1) / 3.7, y / 3.9 + r.n) * .40 + bumps((u1 - v1) / 1.4, y / 1.3) * .13, grow = hem * (.10 + beds + lumps * .8 - cracks) + .5 * (1 - up) ** 2;
      const [u, w] = j <= ny ? [u1 + grow * ca * sq ** 2, v1 + grow * sa * sq ** 2] : at(.985 * (1 - ((j - ny) / caps) ** .8)); v[0] = r.x + u * r.s + w * r.c; v[1] = j <= ny ? y : ribTop(r, u, w); v[2] = r.z - u * r.c + w * r.s;
    }, () => [0, 1, 0, .5], material, true); mesh.name = 'rib'; mesh.castShadow = true; scene.add(mesh);
  }
  await rest();
  country(scene, material); await rest(); near.push(...stones(scene, stony), ...tufts(scene, env)); const lit = pool.end();
  return { material, stony, near, lit, /** What is small is drawn only near by. */ update(at) { for (const m of near) m.visible = abs(m.userData.z - at.z) < m.userData.far + 34; } };
}

/** The land round about: mesas and ridges, with a hole where the finer ground is. */
function country(scene, material) {
  const step = 34, x0 = -5600, x1 = 5600, z0 = -9000, z1 = 2400, nx = round((x1 - x0) / step), nz = round((z1 - z0) / step), D = COURSE.long;
  const ridged = (x, z) => { let a = .5, f = 1 / 2300, sum = 0, last = 1; for (let k = 0; k < 7; k++) { let v = 1 - abs(bumps(x * f + 11.3 * k, z * f + 5.7 * k)); v *= v; sum += v * a * last; last = clamp(v * 1.7, 0, 1); a *= .5; f *= 2.13; } return sum; };
  const steps = (h, x, z) => { const lies = 38 * bumps(x / 940 + 3, z / 860) + 15 * bumps(x / 310, z / 330 + 8); h += lies; const t = h / 85, i = floor(t), f = t - i; return (i + smooth(.32, .92, f) * (.8 + .4 * hash(i, 5)) + (1 - .8 - .4 * hash(i, 5)) * f) * 85 - lies; };
  const mesh = sheet(nz + 1, nx + 1, (j, i, v) => {
    const x = x0 + i * step, z = z1 - j * step, d = clamp(-z, 0, D), off = abs(x - middle(-d)), across = clamp((x - middle(-d)) / 500 + .5, 0, 1), zz = clamp(z, -D - 250, 50), base = lerp(lerp(height(middle(-d) - 250, zz), height(middle(-d) + 250, zz), across) - 2.5, profile(D) - 60, smooth(D + 200, D + 1500, -z)), side = smooth(262, 1200, off), ahead = smooth(D + 500, D + 2600, -z), back = smooth(-60, -900, -z), rise = max(side, ahead, back), r = ridged(x + 900, z);
    v[0] = x; v[2] = z; v[1] = base - 230 * side * (1 - ahead) + steps(rise * (r - .20) * lerp(780, 1100, ahead), x, z) - (off < 236 && -z < D + 225 && -z > -30 ? 190 : 0);
  }, () => [0, .35, .25, .5], material, false, false); mesh.name = 'country'; mesh.receiveShadow = false; scene.add(mesh);
}

function boulder(seed, detail) {
  const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position, v = new V(), planes = Array.from({ length: 9 }, (_, i) => new V(hash(seed, i) - .5, hash(seed + 3, i) - .4, hash(seed + 7, i) - .5).normalize());
  for (let k = 0; k < p.count; k++) { v.fromBufferAttribute(p, k); let r = 1; planes.forEach((n, i) => { const d = v.dot(n), cut = .62 + .30 * hash(seed + 11, i); if (d > .05) r = min(r, cut / d); }); r *= 1 + .07 * bumps(v.x * 3 + seed, v.y * 3 + v.z * 2.1) + .03 * bumps(v.x * 8 + seed, v.z * 8 - v.y * 5); v.multiplyScalar(r); p.setXYZ(k, v.x, v.y, v.z); }
  // smooth over the faces, and sharp between them
  const n = new Float32Array(p.count * 3), sums = new Map(), key = (k) => `${round(p.getX(k) * 500)},${round(p.getY(k) * 500)},${round(p.getZ(k) * 500)}`, a = new V(), b = new V(), c = new V();
  for (let k = 0; k < p.count; k += 3) { a.fromBufferAttribute(p, k); b.fromBufferAttribute(p, k + 1).sub(a); c.fromBufferAttribute(p, k + 2).sub(a); b.cross(c); for (let i = 0; i < 3; i++) { const q = key(k + i); (sums.get(q) || sums.set(q, []).get(q)).push(b.clone()); } }
  for (let k = 0; k < p.count; k++) { const f = floor(k / 3) * 3; a.fromBufferAttribute(p, f); b.fromBufferAttribute(p, f + 1).sub(a); c.fromBufferAttribute(p, f + 2).sub(a); const own = b.cross(c).clone().normalize(), out = new V(); for (const m of sums.get(key(k))) if (m.clone().normalize().dot(own) > .80) out.add(m); out.normalize().toArray(n, 3 * k); }
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); g.deleteAttribute('uv'); g.setAttribute('kinds', new THREE.BufferAttribute(new Uint8Array(p.count * 4).map((_, i) => [0, 255, 0, 128][i % 4]), 4, true)); g.setAttribute('lit', new THREE.BufferAttribute(new Uint8Array(p.count * 4).fill(255), 4, true)); return g;
}
function stones(scene, material) {
  const kinds = [1, 2, 3, 4].map((s) => boulder(s * 17, 3)), pebble = boulder(5, 1), out = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), lay = new Map();
  const put = (g, z, matrix, far) => { const cell = floor(-z / 48), key = g + ':' + cell; (lay.get(key) || lay.set(key, { g, cell, far, list: [] }).get(key)).list.push(matrix.clone()); };
  // where the ground is stony each has its own place, which the wheels know as well
  for (let j = floor(-STONES.to / STONES.grid); j < -STONES.from / STONES.grid; j++) { const mid = middle(j * STONES.grid); for (let i = floor((mid - 30) / STONES.grid); i < (mid + 30) / STONES.grid; i++) { const s = stoneAt(i, j); if (!s) continue; const top = whole(s.x, s.z), y = top - s.h * 1.02, w = s.r * .94; m.compose(new V(s.x, y, s.z), q.setFromEuler(e.set(.2 * sin(s.turn), s.turn, 0)), new V(w, s.h * 1.25, w * (.75 + .3 * hash(i, j)))); put(floor(hash(i, j + 9) * 4), s.z, m, 170); } }
  // and here and there beside the way
  for (let n = 0; n < 5200; n++) { const d = hash(n, 71) * COURSE.long, side = hash(n, 72) < .5 ? -1 : 1, small = true, off = 1.7 + 20 * hash(n, 73) ** 1.6, x = middle(-d) + side * off, z = -d; if (CLIFFS.some((c) => abs(d - c.d) < 8 && !small) || d > GORGE.from - 3 && d < GORGE.to + 3) continue; const r = small ? .035 + .11 * hash(n, 74) ** 2.2 : .22 + 1.5 * hash(n, 74) ** 3.4; m.compose(new V(x, height(x, z) - r * .22, z), q.setFromEuler(e.set(hash(n, 75) * 6, hash(n, 76) * 6, 0)), new V(r, r * (.55 + .4 * hash(n, 77)), r * (.7 + .5 * hash(n, 78)))); put(small ? 4 : n % 4 === 0 ? floor(hash(n, 79) * 4) : 0, z, m, small ? 46 : 420); }
  for (let j = floor(-COURSE.long / ROCKS); j <= 0; j++) { const mid = middle(j * ROCKS); for (let i = floor((mid - 80) / ROCKS); i <= (mid + 80) / ROCKS; i++) { const s = boulderAt(i, j); if (!s) continue; m.compose(new V(s.x, height(s.x, s.z) - s.h * .10, s.z), q.setFromEuler(e.set(0, s.turn, 0)), new V(s.r * 1.12, s.h * 1.30, s.r * 1.12)); put(s.kind, s.z, m, 420); } }
  const shades = (mesh, list) => shaded(mesh, list, .2, (l0, l1, c) => c.setRGB(l0, l1, 1));
  for (const { g, cell, far, list } of lay.values()) { const mesh = new THREE.InstancedMesh(g === 4 ? pebble : kinds[g], material, list.length); list.forEach((a, k) => mesh.setMatrixAt(k, a)); shades(mesh, list); mesh.castShadow = g !== 4; mesh.receiveShadow = true; mesh.computeBoundingSphere(); mesh.userData = { z: -(cell + .5) * 48, far }; mesh.name = 'stones'; scene.add(mesh); out.push(mesh); }
  return out;
}

const _tint = new THREE.Color();
/** Things that stand about have one light each, in the colour of the instance. */
function shaded(mesh, list, up, how) {
  const p = new Float32Array(list.length * 3); list.forEach((a, k) => { p[3 * k] = a.elements[12]; p[3 * k + 1] = a.elements[13]; p[3 * k + 2] = a.elements[14]; mesh.setColorAt(k, _tint.setRGB(1, 1, 1)); });
  pool.ask(p, null, up).then((l) => { list.forEach((_, k) => { how(l[2 * k] / 255, l[2 * k + 1] / 255, _tint); mesh.setColorAt(k, _tint); }); mesh.instanceColor.needsUpdate = true; });
}
function tufts(scene, env) {
  // a handful of blades that lean every way; lit as the ground under it is, or half of it is black
  const make = (blades, seed) => { const p = [], n = [], c = []; for (let k = 0; k < blades; k++) { const a = hash(seed, k) * 2 * PI, tall = .13 + .26 * hash(seed + 1, k), lean = .10 + .55 * hash(seed + 2, k) ** 1.4, r = .07 * sqrt(hash(seed + 3, k)), w = .0038 + .003 * hash(seed, k + 60), b = hash(seed + 4, k) * 2 * PI, o = new V(r * cos(b), -.02, r * sin(b)), dir = new V(cos(a), 0, sin(a)), side = new V(-sin(a), 0, cos(a)), at = (t) => o.clone().addScaledVector(dir, tall * lean * t * t).add(new V(0, tall * t * (1 - .22 * lean * t), 0)), pale = .55 + .75 * hash(seed + 5, k);
    const rows = [0, .45, .8, 1].map((t, i) => { const m = at(t), ww = w * [1, .9, .55, 0][i]; return [m.clone().addScaledVector(side, -ww), m.clone().addScaledVector(side, ww), t]; });
    const col = (t) => [lerp(.17, .56, t) * pale, lerp(.125, .43, t) * pale, lerp(.06, .20, t) * pale], tri = (...v) => { for (const order of [[0, 1, 2], [0, 2, 1]]) for (const i of order) { const [q, t] = v[i]; p.push(q.x, q.y, q.z); n.push(dir.x * .35, .9, dir.z * .35); c.push(...col(t)); } };
    for (let i = 0; i < 3; i++) { const [a0, b0, t0] = rows[i], [a1, b1, t1] = rows[i + 1]; tri([a0, t0], [b0, t0], [b1, t1]); if (i < 2) tri([a0, t0], [b1, t1], [a1, t1]); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); return g; };
  const kinds = [make(16, 3), make(11, 41), make(22, 77)], material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .85, envMap: env, envMapIntensity: .8 }); portStandardMaterial(material, true);
  const lay = new Map(), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new V(0, 1, 0), out = [];
  for (let n = 0; n < 62000; n++) {
    const d = hash(n, 171) * COURSE.long, side = hash(n, 172) < .5 ? -1 : 1, off = 1.75 + 27 * hash(n, 173) ** 1.35, x = middle(-d) + side * off, z = -d; if (bumps(x / 5.1, z / 4.6) + .5 * bumps(x / 1.7, z / 1.9) < -.12) continue; if (d > GORGE.from - 1 && d < GORGE.to + 1) continue; const c = cover(x, z); if (c.up < .80 || c.rock > .55 && hash(n, 9) < .72 || c.way > .25) continue;
    const s = .7 + .9 * hash(n, 174); m.compose(new V(x, height(x, z), z), q.setFromAxisAngle(up, hash(n, 175) * 6.3), new V(s, s * (.8 + .5 * hash(n, 176)), s)); const g = n % 3, cell = floor(d / 32), key = g * 1000 + cell; (lay.get(key) || lay.set(key, { g, cell, list: [] }).get(key)).list.push(m.clone());
  }
  for (const { g, cell, list } of lay.values()) { const mesh = new THREE.InstancedMesh(kinds[g], material, list.length); list.forEach((a, k) => mesh.setMatrixAt(k, a)); shaded(mesh, list, .1, (l0, l1, c) => { const w = .30 * l1 + .70 * l0; c.setRGB(w * lerp(.86, 1, l0), w * lerp(.93, 1, l0), w); }); mesh.castShadow = false; mesh.receiveShadow = true; mesh.computeBoundingSphere(); mesh.userData = { z: -(cell + .5) * 32, far: 84 }; mesh.name = 'grass'; scene.add(mesh); out.push(mesh); }
  return out;
}
export { SECTIONS, whole };
