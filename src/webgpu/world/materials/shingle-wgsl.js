// A stone of a river's bar as a thing (../shingle-stones.js): its shape and what
// it is made of come from one number of its own (pebble-wgsl.js), what stands
// round it from the height of the bed it is part of, and how wet it is from the
// water beside it. Further off its colour comes from the picture of the bed,
// which is the same stone seen from above.
import * as THREE from 'three/webgpu';
import { worldMaterialPort } from '../../registry.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { lightIsolation } from '../../../vegetation/woodland-view.js';
import { NEAR_SCANS } from '../../../terrain-scan-manifest.js';
import { terrainScans } from '../../../terrain-scan-layers.js';
import { GRAVEL, SHINGLE_GROUND_WGSL, SHINGLE_HIGH, SHINGLE_LOW, SHINGLE_TILE } from '../../../shingle-bed.js';
import { PAIR_WGSL, TERRAIN_FIELD_WGSL } from '../shingle-stones-wgsl.js';
import { PEBBLE_WGSL } from './pebble-wgsl.js';

const LAYOUT = [['uFrame', 'mat3x3f'], ['uPlot', 'vec3f'], ['uTint', 'vec3f']];
const T = SHINGLE_TILE.toFixed(1);

export const SHINGLE_STONE_WGSL = THREE_LIGHTING_WGSL + /* wgsl */`
struct StoneUniforms {
  ${LAYOUT.map(([name, type]) => name + ': ' + type + ',').join('\n  ')}
}
@group(2) @binding(0) var<uniform> U: StoneUniforms;   // the chart: along it, across it and up, and where in it the mesh's origin is
@group(2) @binding(1) var uNearColor: texture_2d_array<f32>;
@group(2) @binding(2) var uNearColorSampler: sampler;
${PEBBLE_WGSL}
${PAIR_WGSL}
${TERRAIN_FIELD_WGSL}
${SHINGLE_GROUND_WGSL}
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vOwn: vec3f,                          // metres in the stone's own frame
  @location(2) vPlot: vec3f,                         // tiles of the chart; and metres over the ground
  @location(3) vFrom: vec3f,                         // from the middle of the stone, in tiles; and how near its top
  @location(4) vDirectionalShadowCoord0: vec4f,
  @location(5) vFogDepth: f32,
  @location(6) @interpolate(flat) vSeed: u32,
  @location(7) @interpolate(flat) vSize: vec3f,
  @location(8) @interpolate(flat) vAxisX: vec3f,     // that frame, seen from the eye
  @location(9) @interpolate(flat) vAxisY: vec3f,
  @location(10) @interpolate(flat) vLie: vec4f,      // how high the gravel stands here, how high the sand, up to where it is wet, how much lower than its place in the bed it is drawn
  @location(11) @interpolate(flat) vKind: vec4f,     // 1 for gravel; the country it is in; how the ground climbs along the chart and across
}
fn stoneVertex(way: vec3f, m: mat4x4f) -> VOut {
  var out: VOut; let size = vec3f(length(m[1].xyz), length(m[2].xyz), m[1].w); let axes = mat3x3f(m[1].xyz / size.x, m[2].xyz / size.y, normalize(cross(m[1].xyz, m[2].xyz)));
  let climb = pairOf(m[3].z, -1.0, 0.0005); let up = normalize(U.uFrame * vec3f(-climb, 1.0)); let seed = u32(max(m[0].w, 0.0)); let own = pebbleDome(way, up * axes, size, seed); let off = axes * own; let over = m[3].y + dot(off, up);
  let at = m[0].xyz + off; let mv = object.modelViewMatrix * vec4f(at, 1.0);
  out.position = frame.projectionMatrix * mv; out.vViewPosition = -mv.xyz; out.vFogDepth = -mv.z; out.vOwn = own;
  out.vPlot = vec3f((U.uPlot + at * U.uFrame / ${T}).xy, over); out.vFrom = vec3f((off * U.uFrame).xy / ${T}, way.x); out.vSeed = seed; out.vSize = size;
  out.vAxisX = normalize(object.normalMatrix * axes[0]); out.vAxisY = normalize(object.normalMatrix * axes[1]); 
  let kind = floor(m[3].w); out.vLie = vec4f(pairOf(m[3].x, -0.1, 0.0001), m[2].w, fract(m[3].w) * 0.25); out.vKind = vec4f(f32(kind > 255.5), (kind - select(0.0, 256.0, kind > 255.5)) / 255.0, climb);
  if (lights.numDirectionalShadows > 0u) {
    // It is smaller than what the shadow map can tell: it asks for the light that comes in above it.
    let sunward = transformDirectionByInverseViewMatrix(lights.directionalLights[0].direction, frame.viewMatrix);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * (object.modelMatrix * vec4f(at, 1.0) + vec4f(sunward * 0.30, 0.0));
  }
  return out;
}
@vertex fn vs(@location(0) way: vec3f) -> VOut { return stoneVertex(way, mat4x4f(vec4f(0.0), vec4f(1.0, 0.0, 0.0, 1.0), vec4f(0.0, 1.0, 0.0, 0.0), vec4f(0.0))); }
@vertex fn vsInstanced(@location(0) way: vec3f, @location(1) c0: vec4f, @location(2) c1: vec4f, @location(3) c2: vec4f, @location(4) c3: vec4f) -> VOut { return stoneVertex(way, mat4x4f(c0, c1, c2, c3)); }

fn bedAt(plot: vec2f) -> i32 { return ${NEAR_SCANS.length} + shingleBed(floor(plot)); }
// How high the bed of large stones stands there and the gravel between them, whichever is higher
fn tall(plot: vec2f, layer: i32, lod: f32, gravel: f32) -> f32 {
  let large = textureSampleLevel(uNearColor, uNearColorSampler, plot, layer, lod).a; if (gravel < -0.07) { return mix(${SHINGLE_LOW}, ${SHINGLE_HIGH}, large); }
  return mix(${SHINGLE_LOW}, ${SHINGLE_HIGH}, max(large, textureSampleLevel(uNearColor, uNearColorSampler, plot, ${NEAR_SCANS.length + GRAVEL}, lod).a + gravel * ${(1 / (SHINGLE_HIGH - SHINGLE_LOW)).toFixed(4)}));
}

@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let fine = 0.7 * length(fwidth(in.vOwn)); 
  // where in the picture of the bed this is. It was taken from above: down its sides
  // it is laid round the stone, not let fall, and comes back again underneath
  let near_ = min(abs(in.vFrom.z), 0.9995); let at = in.vPlot.xy - in.vFrom.xy * (1.0 - 0.55 * acos(near_) / sqrt(1.0 - near_ * near_)); let dx = dpdx(at); let dy = dpdy(at);
  let axes = mat3x3f(in.vAxisX, in.vAxisY, cross(in.vAxisX, in.vAxisY)); let q = normalize(in.vOwn / in.vSize); let form = pebbleForm(q, in.vSeed);
  let wet = shingleWet(in.vLie.z, in.vPlot.z, 0.012); let gravel = in.vLie.x; let sand = in.vLie.y;
  let pictured = smoothstep(0.0010, 0.0020, fine); let place = fract(in.vPlot.xy); let bed = bedAt(in.vPlot.xy);
  var look = PebbleLook(vec3f(0.2), 0.75, vec3f(0.0));
  if (pictured < 1.0) { look = pebbleLook(in.vOwn, in.vSeed, in.vSize, fine); }
  if (pictured > 0.0) {
    let c = textureSampleGrad(uNearColor, uNearColorSampler, fract(at), select(bedAt(at), ${NEAR_SCANS.length + GRAVEL}, in.vKind.x > 0.5), dx, dy).rgb;
    look = PebbleLook(mix(look.colour, c, pictured), mix(look.rough, 0.58, pictured), look.bump * (1.0 - pictured));
  }
  look.colour *= U.uTint * shingleTone(in.vKind.y); look = pebbleWet(look, wet);
  var n = normalize(form.lean / in.vSize); n = normalize(n - (look.bump - n * dot(look.bump, n))); let normal = normalize(axes * n);

  // what the stones round it leave it of the sky, and of the sun
  let high = in.vPlot.z + max(max(gravel, sand), 0.0) + in.vLie.w;
  let open = mix(0.42, 1.0, smoothstep(-0.012, 0.005, high - max(tall(place, bed, 2.9, gravel), sand))) * mix(0.30, 1.0, smoothstep(-0.035, 0.018, high - max(tall(place, bed, 4.6, gravel), sand)));
  var sunny = 1.0;
  if (lights.numDirectionalLights > 0u) {
    let sun = transformDirectionByInverseViewMatrix(lights.directionalLights[0].direction, frame.viewMatrix); let s = (vec4f(sun, 0.0) * object.modelMatrix).xyz * U.uFrame;
    // (looked for from a little off its skin: its own picture is too coarse to be its shadow)
    let off = (vec4f(transformDirectionByInverseViewMatrix(normal, frame.viewMatrix), 0.0) * object.modelMatrix).xyz * U.uFrame * max(0.006, 1.5 * fine); let from_ = place + off.xy / ${T}; let over = high + off.z - dot(in.vKind.zw, off.xy);
    let flat_ = max(length(s.xy), 0.02); let way = s.xy / flat_; let climb = s.z / flat_ - dot(in.vKind.zw, way); var shade = 0.0; var t = max(0.0035 * (0.8 + 0.4 * interleavedGradientNoise(fragCoordGL(in.position))), fine);
    for (var i = 0; i < 6; i++) {
      shade = max(shade, (tall(from_ + way * (t / ${T}), bed, clamp(log2(t * (0.10 * 1024.0 / ${T})), 0.0, 4.0), gravel) - over - climb * t - 0.0008) / (0.0030 + 0.13 * t)); t *= 1.9;
    }
    sunny = 1.0 - saturate(shade);
  }

  var material: PhysicalMaterial;
  material.diffuseColor = look.colour; material.diffuseContribution = look.colour; material.metalness = 0.0;
  let bend = max(abs(dpdx(normal)), abs(dpdy(normal)));
  material.roughness = min(sqrt(sqrt(pow4(max(look.rough, 0.10)) + min(0.18, 0.5 * dot(bend, bend)))), 1.0);
  let f0 = mix(0.035, 0.024, wet); material.specularColor = vec3f(f0); material.specularColorBlended = vec3f(f0); material.specularF90 = 1.0;
  let view = normalize(in.vViewPosition); material.dfg = dfgSample(vec2f(material.roughness, saturate(dot(normal, view))));
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0)); let geometryPosition = -in.vViewPosition;
  var light: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    light = getPointLightInfo(lights.pointLights[i], geometryPosition); let irradiance = saturate(dot(normal, light.direction)) * light.color;
    reflectedLight.directSpecular += irradiance * BRDF_GGX(light.direction, view, normal, material); reflectedLight.directDiffuse += irradiance * BRDF_Lambert(material.diffuseColor);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    light = getDirectionalLightInfo(lights.directionalLights[i]);
    if (i < lights.numDirectionalShadows && object.receiveShadow > 0.5) {
      let map0 = lights.directionalLightShadows[0];
      light.color *= sunny * getShadow(map0.shadowMapSize, map0.shadowIntensity, map0.shadowBias, map0.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position));
    }
    let irradiance = saturate(dot(normal, light.direction)) * light.color;
    reflectedLight.directSpecular += irradiance * BRDF_GGX(light.direction, view, normal, material); reflectedLight.directDiffuse += irradiance * BRDF_Lambert(material.diffuseColor);
  }
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    // (what lights it from below is other stones, not the green of the country)
    var sky = lights.hemisphereLights[i]; sky.groundColor = vec3f(1.03, 1.0, 0.95) * dot(sky.groundColor, vec3f(0.2126, 0.7152, 0.0722));
    irradiance += getHemisphereLightIrradiance(sky, normal);
  }
  // (what little light is left between stones has been thrown to and fro by them)
  irradiance *= open * mix(vec3f(1.0), 1.0 + look.colour, 1.0 - open);
  RE_Indirect(irradiance, vec3f(0.0), vec3f(0.0), geometryPosition, normal, view, normal, material, 1.0, &reflectedLight);
  reflectedLight.indirectSpecular *= open * open;
  ${lightIsolation}
  var outgoing = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  let broken = (bitcast<u32>(outgoing.x + outgoing.y + outgoing.z) & 0x7f800000u) == 0x7f800000u;
  if (broken) { outgoing = irradiance * BRDF_Lambert(vec3f(0.15)); if ((bitcast<u32>(outgoing.x) & 0x7f800000u) == 0x7f800000u) { outgoing = vec3f(0.0); } }
  return vec4f(applyFog(outgoing, in.vFogDepth), 1.0);
}
`;

/** `chart` holds the uniforms uFrame, uPlot, uTint and uCamL, which the one who lays the stones keeps up to date. */
export const portShingleMaterial = worldMaterialPort(function (material, chart) {
  material.userData.wgslWorld = {
    code: SHINGLE_STONE_WGSL, instanceVertex: 'vsInstanced', layout: LAYOUT, uniforms: { ...chart, uNearColor: terrainScans.nearColor },
    textures: [{ binding: 1, uniform: 'uNearColor', kind: 'array', sampler: { binding: 2 } }],
    attributes: [['position', 'vec3f']], phase: 'opaque', state: { cullMode: 'back', depthTest: true, depthWrite: true, blend: 'none' },
  };
  return material;
});
export const shingleMaterial = (chart) => portShingleMaterial(new THREE.MeshStandardMaterial({ side: THREE.FrontSide }), chart);
