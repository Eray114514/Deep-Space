// A shoot of moss (../moss-shoots.js). One mesh serves both ways moss grows: so
// many narrow strips, which stand here as the branches of a feather that lies over
// the ones below it, or as the leaves of a few upright stars. Which, and where, was
// settled when the shoot was found (../moss-shoots-wgsl.js).
import * as THREE from 'three/webgpu';
import { worldMaterialPort } from '../../registry.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { LAMBERT_PARS_WGSL } from './farflora-wgsl.js';
import { lightIsolation } from '../../../vegetation/woodland-view.js';
import { weatherFilm } from '../../../weather/precipitation.js';
import { WOOD_CHART_LAYOUT, WOOD_LIGHT_WGSL, WOOD_SUN_WGSL, woodChartBindings, woodChartTextures, woodChartWGSL, woodCharts } from '../../../vegetation/understorey-light.js';

const LAYOUT = [['uFilm', 'vec4f'], ['uOrigin', 'vec3f'], ['uCamL', 'vec3f'],
  // the light from the sky and from the ground that bark has on top of the lamps (farflora-wgsl.js); w how much
  ['uBarkSky', 'vec4f'], ['uBarkGround', 'vec3f'], ...WOOD_CHART_LAYOUT];

export const MOSS_SHOOT_WGSL = THREE_LIGHTING_WGSL + LAMBERT_PARS_WGSL + /* wgsl */`
struct MossUniforms {
  ${LAYOUT.map(([name, type]) => name + ': ' + type + ',').join('\n  ')}
}
@group(2) @binding(0) var<uniform> U: MossUniforms;
${woodChartBindings(2, 1)}${WOOD_LIGHT_WGSL}${WOOD_SUN_WGSL}${woodChartWGSL('U')}
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,                        // the strip's, as it lies
  @location(2) vSkin: vec3f,                          // and that of what it grows on
  @location(3) vAcross: vec3f,                        // the way across the strip
  @location(4) vPlace: vec4f,                         // across it (-1 to 1), along it, along the shoot, rows of leaves on it
  @location(5) vTone: vec4f,                          // a: how much of the sky is left down there
  @location(6) vDirectionalShadowCoord0: vec4f,
  @location(7) @interpolate(flat) vWood: vec3f,       // the roof over it, the light out of the leaves, how far off
}
fn part(seed: f32, k: f32) -> f32 { return fract(sin(seed * 0.000173 + k * 78.233) * 43758.5453); }
struct Strand { at: vec3f, n: vec3f, across: vec3f, tone: vec3f, high: f32, rows: f32 }

// A feather: a stem that comes up out of the mat and arches over on it, and branches off
// both sides of that, the longest low down. Each droops, and bends on toward the tip.
fn feather(strip: vec3f, how: vec3f, id: vec2f, long: f32, n: vec3f, trail: vec3f, seed: f32) -> Strand {
  let b = cross(n, trail); let a = part(seed, 1.0); let c = part(seed, 2.0); let sway = part(seed, 3.0) - 0.5; let stem = how.x == 0.0;
  let s = select(strip.x, strip.y, stem); let lift = 0.42 + 0.42 * a; let fall = lift * (0.62 + 0.35 * c);
  let on = trail * (s - 0.10 * s * s) + n * (0.03 + lift * s - fall * s * s) + b * (sway * 0.55 * s * s);
  let along = normalize(trail * (1.0 - 0.20 * s) + n * (lift - 2.0 * fall * s) + b * (sway * 1.1 * s));
  let roll = (a - 0.5) * 0.9; let level = normalize(n - along * dot(n, along)); let flat_ = cross(level, along);
  let side = flat_ * cos(roll) + level * sin(roll); let top = cross(along, side);
  var out: Strand; let t = strip.y; out.rows = 11.0;
  if (stem) {
    out.across = side; out.at = long * (on + side * (strip.z * 0.011 * how.y * (1.0 - 0.7 * s))); out.n = top; out.high = 0.25 + 0.6 * s;
    out.tone = mix(vec3f(0.85, 0.62, 0.42), vec3f(1.15, 1.05, 0.70), s); return out;
  }
  let own = part(seed, 10.0 + id.x); let full = 1.0 - 0.84 * s * s; let reach = long * 0.43 * (0.30 + 0.70 * smoothstep(0.0, 0.34, s)) * full * (0.78 + 0.40 * own);
  let open = mix(1.12, 0.62, s) + 0.24 * (own - 0.5); let way = along * cos(open) + side * (how.x * sin(open));
  let droop = 0.10 + 0.34 * part(seed, 40.0 + id.x);
  let curve = way * t + along * (0.20 * t * t) + top * (0.10 * t - droop * t * t); let to = normalize(way + along * (0.40 * t) + top * (0.10 - 2.0 * droop * t));
  let across = normalize(cross(top, to)); let wide = long * 0.0235 * how.y * (0.55 + 0.45 * smoothstep(0.0, 0.2, t)) * (1.0 - 0.80 * t * t * t);
  // (its leaves stand off it in pairs: the strip is cut into them)
  let tooth = select(0.52, 1.18, how.z > 0.5);
  out.at = long * on + reach * curve + across * (strip.z * wide * tooth) + to * (abs(strip.z) * wide * 1.1 * how.z);
  out.across = across; out.n = normalize(cross(to, across)); out.high = saturate(0.30 + 0.55 * s + 0.25 * t);
  // last year's low down, dull and brown; this year's at the tips
  let young = saturate(0.15 + 0.75 * s + 0.35 * t); out.tone = mix(vec3f(0.46, 0.44, 0.36), vec3f(1.20, 1.32, 0.88), young) * (0.80 + 0.40 * own);
  return out;
}

// Stars: a few shoots that stand up together, leaves all round each, the inner ones upright and the outer bent back
fn stars(strip: vec3f, how: vec3f, id: vec2f, long: f32, n: vec3f, trail: vec3f, seed: f32) -> Strand {
  let b = cross(n, trail); let many = select(3.0, select(2.0, 1.0, id.y < 6.0), id.y < 10.0); let which = id.x - many * floor(id.x / many); let leaf = floor(id.x / many); let leaves = id.y / many;
  let own = part(seed, 5.0 + which); let turn = 2.399963 * which + 6.283 * part(seed, 1.0); let out_ = 0.36 * sqrt((which + 0.4) / many);
  let foot = (trail * cos(turn) + b * sin(turn)) * out_; let lean = normalize(n + (trail * cos(turn) + b * sin(turn)) * (0.42 * (own - 0.2)) );
  let tall = 0.20 + 0.52 * own; let ring = (leaf + 0.5) / leaves; let spin = 2.399963 * leaf + 6.283 * own + 0.4 * part(seed, 20.0 + id.x);
  let e1 = normalize(trail - lean * dot(trail, lean)); let e2 = cross(lean, e1); let away = e1 * cos(spin) + e2 * sin(spin); let across = cross(lean, away);
  let t = strip.y; let open = mix(0.30, 1.22, ring) + 0.25 * (part(seed, 60.0 + id.x) - 0.5); let bend = 0.16 + 0.50 * ring;
  let reach = 0.40 * (0.72 + 0.5 * ring) * (0.8 + 0.4 * own); let up_ = lean * cos(open) + away * sin(open);
  let to = normalize(up_ + away * (0.9 * bend * t) - lean * (1.5 * bend * t));
  let wide = 0.041 * how.y * (0.62 + 0.55 * smoothstep(0.0, 0.25, t)) * (1.0 - t * t);
  var out: Strand; out.at = long * (foot + lean * (tall - 0.15 * ring) + reach * (up_ * t + away * (0.45 * bend * t * t) - lean * (0.75 * bend * t * t)) + across * (strip.z * wide));
  out.across = across; out.n = normalize(cross(across, to)); if (dot(out.n, lean) < 0.0) { out.n = -out.n; }
  out.high = saturate(0.34 + 0.40 * tall + 0.42 * t - 0.20 * ring); out.rows = 0.0;
  out.tone = mix(vec3f(0.44, 0.48, 0.42), vec3f(1.08, 1.24, 0.78), saturate(0.72 * t + 0.42 * (1.0 - ring))) * (0.82 + 0.36 * own); return out;
}

fn shootVertex(strip: vec3f, how: vec3f, id: vec2f, m: mat4x4f) -> VOut {
  var out: VOut; let root = m[0].xyz; let seed = m[0].w; let n = m[1].xyz; let long = m[1].w; let trail = normalize(m[3].xyz - n * dot(m[3].xyz, n)); let tree = m[3].w >= 4.0; let star = fract(m[3].w * 0.25) >= 0.5; let deep = fract(m[3].w);
  var s: Strand; if (star) { s = stars(strip, how, id, long, n, trail, seed); } else { s = feather(strip, how, id, long, n, trail, seed); }
  // (at the rim of a mat nothing stands over the foot of one: it is no black twig on bright moss)
  let thin = 1.0 - smoothstep(0.10, 0.45, deep); s.high = mix(s.high, max(s.high, 0.80), thin); s.tone = mix(s.tone, max(s.tone, vec3f(0.98, 1.06, 0.74)), 0.85 * thin);
  let at = root + s.at - n * (0.05 * long); let mv = object.modelViewMatrix * vec4f(at, 1.0);
  out.position = frame.projectionMatrix * mv; out.vViewPosition = -mv.xyz;
  out.vNormal = object.normalMatrix * s.n; out.vSkin = object.normalMatrix * n; out.vAcross = object.normalMatrix * s.across;
  out.vPlace = vec4f(strip.z, strip.y, strip.x, s.rows);
  // no two shoots of one green, and here and there one that has dried
  let hue = part(seed, 7.0) - 0.5; let dry = 0.8 * smoothstep(0.955, 0.985, part(seed, 8.0));
  out.vTone = vec4f(m[2].rgb * s.tone * mix(vec3f(1.0 + 0.30 * hue, 1.0 + 0.10 * hue, 1.0 - 0.30 * hue) * (0.86 + 0.34 * m[2].w), vec3f(1.55, 1.02, 0.80), dry), s.high * mix(0.80, 1.0, deep));
  let sunUp = dot(lights.hemisphereLights[0].direction, lights.directionalLights[0].direction); let facing = object.normalMatrix * n;
  let roof = woodRoofAt(root - U.uCamL, U.uWoodStand.w);
  out.vWood = vec3f(roof, leafGlowToward(dot(facing, lights.hemisphereLights[0].direction), sunUp, dot(facing, lights.directionalLights[0].direction)), distance(root, U.uCamL) * select(1.0, -1.0, tree));
  if (lights.numDirectionalShadows > 0u) {
    // (what it grows on is drawn too coarsely into the shadow maps to shade things of this size: they ask where that does,
    // or a mat that the sun just grazes is black twigs on bright moss)
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * (object.modelMatrix * vec4f(at + n * lights.directionalLightShadows[0].shadowNormalBias, 1.0));
  }
  return out;
}
@vertex fn vs(@location(0) strip: vec3f, @location(1) how: vec3f, @location(2) id: vec2f) -> VOut { return shootVertex(strip, how, id, mat4x4f(vec4f(0.0), vec4f(0.0, 1.0, 0.0, 0.0), vec4f(0.0), vec4f(1.0, 0.0, 0.0, 0.0))); }
@vertex fn vsInstanced(@location(0) strip: vec3f, @location(1) how: vec3f, @location(2) id: vec2f, @location(3) c0: vec4f, @location(4) c1: vec4f, @location(5) c2: vec4f, @location(6) c3: vec4f) -> VOut { return shootVertex(strip, how, id, mat4x4f(c0, c1, c2, c3)); }

@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let view = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5); let skin = normalize(in.vSkin); let across = normalize(in.vAcross);
  // round across, and made of scales that lie over one another toward its tip
  let along = in.vPlace.y * in.vPlace.w - 0.55 * abs(in.vPlace.x); let fine = select(0.0, 1.0 - smoothstep(0.25, 0.7, fwidth(along)), in.vPlace.w > 0.0); let scale = fract(along);
  var strand = normalize(in.vNormal) ; if (dot(strand, view) < 0.0) { strand = -strand; }
  strand = normalize(strand + across * (0.75 * in.vPlace.x) + fine * (scale - 0.5) * 0.5 * normalize(cross(across, strand)));
  let normal = normalize(0.55 * skin + 0.75 * strand);
  let rib = select(0.0, 1.0 - smoothstep(0.0, 0.35, abs(in.vPlace.x)), in.vPlace.w == 0.0);
  var albedo = in.vTone.rgb * mix(1.0, 0.66 + 0.62 * scale, fine) * (1.0 + 0.22 * rib);
  let open = in.vTone.a; let bark = select(0.0, 1.0, in.vWood.z < 0.0);

  let film = U.uFilm.x; let wood = woodLight(in.vWood.x, in.vWood.y);
  var material: LambertMaterial; material.diffuseColor = albedo * (1.0 - 0.25 * film); material.specularStrength = 1.0;
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0)); let geometryPosition = -in.vViewPosition; let clear = vec3f(0.0);
  let zenith = lights.hemisphereLights[0].direction; let sun = lights.directionalLights[0]; let risen = sunAbove(dot(zenith, sun.direction));
  var direct: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    direct = getPointLightInfo(lights.pointLights[i], geometryPosition); direct.color *= sunsAbove(lights.pointLights[i], dot(zenith, direct.direction)) * (0.4 + 0.6 * open) * nearLamp(lights.pointLights[i], geometryPosition);
    RE_Direct_Lambert(direct, geometryPosition, normal, view, clear, material, &reflectedLight);
  }
  if (lights.numDirectionalLights > 0u) {
    var shade = 1.0;
    if (lights.numDirectionalShadows > 0u && object.receiveShadow > 0.5) { let map = lights.directionalLightShadows[0]; shade = getShadow(map.shadowMapSize, map.shadowIntensity, map.shadowBias, map.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position)); }
    // the mat as a whole is lit as its ground lies; down in it less of that arrives, and what a leaf lets through is yellower
    let lit = sun.color * (shade * risen * woodSun(in.vWood.x, 0.0)) * smoothstep(-0.10, 0.25, dot(skin, sun.direction)); let nl = dot(normal, sun.direction);
    reflectedLight.directDiffuse += lit * saturate((nl + 0.30) / 1.30) * mix(0.45, 1.0, open) * BRDF_Lambert(material.diffuseColor);
    let against = pow(saturate(dot(-view, sun.direction)), 3.0); reflectedLight.directDiffuse += lit * ((0.10 + 0.30 * saturate(-dot(strand, sun.direction)) + 0.9 * against) * open) * BRDF_Lambert(material.diffuseColor * vec3f(1.12, 1.26, 0.42));
    let shine = pow(saturate(dot(strand, normalize(view + sun.direction))), mix(16.0, 70.0, film)); reflectedLight.directDiffuse += lit * (shine * saturate(nl) * mix(0.012, 0.085, film) * open);
  }
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) { irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], normal); }
  irradiance *= wood.sky * (1.0 + bark * mix(0.3, 0.58, in.vWood.x) * dot(skin, sun.direction)); if (in.vWood.x > 0.01) { irradiance += sun.color * (risen * sunOnRoof(in.vDirectionalShadowCoord0)) * wood.leaves; }
  irradiance *= mix(0.40, 1.12, open);
  RE_IndirectDiffuse_Lambert(irradiance, geometryPosition, normal, view, clear, material, &reflectedLight);
  let high = 0.5 + 0.5 * dot(skin, zenith); let round_ = mix(U.uBarkGround * (1.0 - 0.7 * in.vWood.x), U.uBarkSky.rgb * wood.sky, mix(0.35, 0.88, high));
  reflectedLight.indirectDiffuse += material.diffuseColor * round_ * (0.32 * bark * U.uBarkSky.w * mix(0.44, 1.12, high) * mix(0.40, 1.12, open));
  // seen along the mat, against its edge, the tips are all there is: a pale down
  let rim = pow(1.0 - abs(dot(skin, view)), 3.0); reflectedLight.indirectDiffuse += irradiance * (RECIPROCAL_PI * rim * open * (0.012 + 0.03 * film)) + irradiance * material.diffuseColor * (RECIPROCAL_PI * 0.45 * rim * open);
  ${lightIsolation}
  let light = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  return vec4f(applyFog(light, in.vViewPosition.z), 1.0);
}
`;

/**
 * So many strips of so many rows: the numbers of a corner are how far along the shoot its
 * strip begins, how far along the strip it is, and across; which side of the stem (0: it is
 * the stem), how wide, and whether it is the tip of a leaf; which strip of how many.
 */
export function shootMesh(strips, rows, wide, teeth) {
  const position = [], normal = [], uv = [], index = [], pairs = (strips - 1) / 2;
  for (let k = 0; k < strips; k++) {
    const hand = k ? (k % 2 ? 1 : -1) : 0, from = k ? Math.min(0.97, 0.05 + 0.92 * (Math.floor((k - 1) / 2) + (k % 2 ? 0.25 : 0.7)) / pairs) : 0, first = position.length / 3;
    for (let r = 0; r < rows; r++) for (const side of [-1, 1]) { position.push(from, r / rows, side); normal.push(hand, wide, teeth && hand && r % 2 ? 1 : 0); uv.push(k, strips); }
    position.push(from, 1, 0); normal.push(hand, wide, 0); uv.push(k, strips);
    for (let r = 0; r < rows; r++) { const a = first + 2 * r; if (r < rows - 1) index.push(a, a + 1, a + 3, a, a + 3, a + 2); else index.push(a, a + 1, a + 2); }
  }
  const geometry = new THREE.BufferGeometry().setIndex(index);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3)).setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.1); return geometry;
}

/** `chart` holds uOrigin and uCamL, which the one who finds the shoots keeps up to date. */
export const portMossShoot = worldMaterialPort(function (material, chart) {
  material.userData.wgslWorld = {
    code: MOSS_SHOOT_WGSL, instanceVertex: 'vsInstanced', layout: LAYOUT, uniforms: { uFilm: weatherFilm.uFilm, ...woodCharts.uniforms, ...chart },
    textures: woodChartTextures(1), attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f']],
    phase: 'opaque', state: { cullMode: 'none', depthTest: true, depthWrite: true, blend: 'none' },
  };
  return material;
});
export const mossShootMaterial = (chart) => portMossShoot(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), chart);
