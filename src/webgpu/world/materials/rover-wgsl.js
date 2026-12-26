// WGSL half of src/rover/surface.js: the skin, glass and displays of ARGALI and
// STORK, lit like the other machines on the ground (k9-body-wgsl.js).
import * as THREE from 'three/webgpu';
import { berthFunctions, berthUniforms } from '../../../halcyon/ship/exterior-light.js';
import { noiseFunctions, surfaceBody } from '../../../rover/surface.js';
import { WOOD_CHART_LAYOUT, WOOD_LIGHT_WGSL, WOOD_SUN_WGSL, woodChartBindings, woodChartTextures, woodChartWGSL, woodCharts } from '../../../vegetation/understorey-light.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { PMREM_LAYOUT, PMREM_WGSL, pmremUniforms } from './three-extra-chunks-wgsl.js';

const LAYOUT = [
  ['uDust', 'vec4f'], ['uLampLow', 'vec4f'], ['uLampHigh', 'vec4f'],
  ['uGlowA', 'vec3f'], ['uGlowB', 'vec3f'], ['uGlowC', 'vec3f'], ['uGlowD', 'vec3f'], ['uUp', 'vec3f'],
  ['uWet', 'f32'], ['uScreenGain', 'f32'], ['uOpen', 'f32'], ['uPane', 'f32'], ['fog', 'f32'], ['useEnv', 'f32'],
  ...Object.keys(berthUniforms).map((name) => [name, 'vec3f']), ...WOOD_CHART_LAYOUT, ['uWoodUp', 'vec3f'], ...PMREM_LAYOUT,
];

function code(rows, kind) {
  const glass = kind === 'glass', screen = kind === 'screen';
  return THREE_LIGHTING_WGSL + /* wgsl */`
struct RoverUniforms { ${LAYOUT.map(([n, t]) => `${n}: ${t},`).join(' ')} }
@group(2) @binding(0) var<uniform> U: RoverUniforms;
@group(2) @binding(1) var envMap: texture_cube<f32>;
@group(2) @binding(2) var envMapSampler: sampler;
@group(2) @binding(3) var panel: texture_2d<f32>;
@group(2) @binding(4) var panelSampler: sampler;
${PMREM_WGSL}
${woodChartBindings(2, 5)}${WOOD_LIGHT_WGSL}${WOOD_SUN_WGSL}${woodChartWGSL('U')}
${berthFunctions(true)}
${noiseFunctions(true)}
const RV = array<vec4f, ${rows.length}>(${rows.map((r) => `vec4f(${r.map((v) => v.toFixed(5)).join(',')})`).join(',')});
var<private> lower: bool;
fn along(v: vec3f) -> vec3f { let d = dpdxFine(v); return d + select(vec3f(0.0), dpdyFine(d), lower); }
struct Out {
  @builtin(position) clip: vec4f,
  @location(0) viewPos: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) rvA: vec4f,
  @location(3) @interpolate(flat) rvB: vec4f,
  @location(4) @interpolate(flat) rvC: vec4f,
  @location(5) rvPaint: vec3f,
  @location(6) rvPos: vec3f,
  @location(7) rvNrm: vec3f,
  @location(8) rvLit: vec3f,
  @location(9) rvUp: vec3f,
  @location(10) world: vec3f,
  @location(11) shadow: vec4f,
  @location(12) roof: f32,
  @location(13) uv: vec2f,
}
@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) paint: vec4f, @location(3) glowIn: vec4f, @location(4) uv: vec2f) -> Out {
  var o: Out;
  let mv = object.modelViewMatrix * vec4f(p, 1.0);
  let turned = object.normalMatrix * n;
  let wp = object.modelMatrix * vec4f(p, 1.0);
  o.clip = frame.projectionMatrix * mv;
  o.viewPos = -mv.xyz;
  o.normal = normalize(turned);
  let row = i32(paint.y * 255.0 + 0.5) * 3;
  o.rvA = RV[row]; o.rvB = RV[row + 1]; o.rvC = RV[row + 2];
  o.rvPaint = paint.xzw;
  o.rvPos = p;
  o.rvNrm = n;
  let glow = glowIn * glowIn;
  o.rvLit = glow.x * U.uGlowA + glow.y * U.uGlowB + glow.z * U.uGlowC + glow.w * U.uGlowD;
  o.rvUp = U.uUp * mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  o.world = wp.xyz;
  o.uv = uv;
  o.roof = woodRoofAt(wp.xyz - frame.cameraPosition, U.uWoodStand.w);
  if (lights.numDirectionalShadows > 0u) {
    let nWorld = transformNormalByInverseViewMatrix(turned, frame.viewMatrix);
    o.shadow = lights.directionalShadowMatrix[0] * (wp + vec4f(nWorld * lights.directionalLightShadows[0].shadowNormalBias, 0.0));
  }
  return o;
}
@fragment fn fs(in: Out, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  lower = (u32(in.clip.y) & 1u) == 0u;
  let rvA = in.rvA; let rvB = in.rvB; let rvC = in.rvC;
  let rvPaint = in.rvPaint; let rvPos = in.rvPos; let rvNrm = normalize(in.rvNrm); let rvUp = in.rvUp;
  let uDust = U.uDust; let uWet = U.uWet;
  let rvFoot = length(abs(along(rvPos)) + abs(dpdyCoarse(rvPos)));
  ${surfaceBody(true)}
  let nonPerturbedNormal = normalize(in.normal);
  var normal = nonPerturbedNormal;
  {
    let sx = along(-in.viewPos); let sy = -dpdyCoarse(-in.viewPos);
    let r1 = cross(sy, normal); let r2 = cross(normal, sx);
    let area = dot(sx, r1);
    let hx = dpdxFine(rvHeight); let dh = hx + select(0.0, dpdyFine(hx), lower);
    normal = normalize(abs(area) * normal - sign(area) * (dh * r1 - dpdyCoarse(rvHeight) * r2));
  }
  var totalEmissiveRadiance = vec3f(0.0);
  ${screen ? 'totalEmissiveRadiance = textureSample(panel, panelSampler, in.uv).rgb * U.uScreenGain;' : `if (rvC.y > 0.5) {
    let level = select(U.uLampLow[i32(rvC.y) & 3], U.uLampHigh[i32(rvC.y) & 3], rvC.y > 3.5);
    totalEmissiveRadiance = rvA.rgb * (1.0 - 0.7 * rvFilm) * level;
  }`}
  var material: PhysicalMaterial;
  material.diffuseColor = rvAlbedo;
  material.diffuseContribution = rvAlbedo * (1.0 - rvMetal);
  material.metalness = rvMetal;
  // a bevel narrower than a pixel is rough as far as that pixel can tell
  let bend = max(abs(along(nonPerturbedNormal)), abs(dpdyCoarse(nonPerturbedNormal)));
  let du = along(normal); let dv = dpdyCoarse(normal);
  let spread = min((dot(du, du) + dot(dv, dv)) * 0.36, 0.16);
  material.roughness = min(sqrt(rvRough * rvRough + spread) + 0.5 * max(max(bend.x, bend.y), bend.z), 1.0);
  material.specularColor = ${glass ? 'vec3f(0.058, 0.056, 0.052)' : 'vec3f(0.04)'};${glass ? '   // a coat against the glare' : ''}
  material.specularColorBlended = mix(material.specularColor, rvAlbedo, rvMetal);
  material.specularF90 = 1.0;
  let geometryPosition = -in.viewPos;
  let geometryViewDir = select(normalize(in.viewPos), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  material.dfg = dfgSample(vec2f(material.roughness, saturate(dot(normal, geometryViewDir))));
  let woodUp = (frame.viewMatrix * vec4f(U.uWoodUp, 0.0)).xyz;
  let wood = woodLight(in.roof, leafGlowToward(dot(normal, woodUp), dot(woodUp, lights.directionalLights[0].direction), dot(normal, lights.directionalLights[0].direction)));
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var light: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    light = getPointLightInfo(lights.pointLights[i], geometryPosition);
    RE_Direct(light, geometryPosition, normal, geometryViewDir, vec3f(0.0), material, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    light = getDirectionalLightInfo(lights.directionalLights[i]);
    if (i < lights.numDirectionalShadows && light.visible && object.receiveShadow > 0.5) {
      let s = lights.directionalLightShadows[0];
      light.color *= getShadow(s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, in.shadow, fragCoordGL(in.clip)) * woodSun(in.roof, flecksRun(length(in.viewPos)));
    }
    RE_Direct(light, geometryPosition, normal, geometryViewDir, vec3f(0.0), material, &reflectedLight);
  }
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) { irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], normal); }
  var iblIrradiance = vec3f(0.0);
  var radiance = vec3f(0.0);
  if (U.useEnv > 0.5) {
    iblIrradiance = getIBLIrradiance(normal);
    radiance = getIBLRadiance(geometryViewDir, normal, material.roughness);
  }
  irradiance *= wood.sky;
  iblIrradiance *= wood.sky;
  radiance *= wood.sky;
  if (in.roof > 0.01 && lights.numDirectionalLights > 0u) {
    irradiance += lights.directionalLights[0].color * sunOnRoof(in.shadow) * wood.leaves;
  }
  // The eye takes most of a blue sky's tint on a pale hull for white, and all the more inside it.
  let tint = ${glass ? '0.45' : 'mix(0.22, 0.50, rvPaint.y)'}; let grey = vec3f(0.2126, 0.7152, 0.0722);
  irradiance = mix(vec3f(dot(irradiance, grey)), irradiance, tint);
  iblIrradiance = mix(vec3f(dot(iblIrradiance, grey)), iblIrradiance, tint);
  // (black rubber is all pores: next to nothing of the sky comes back off it, or a tyre in the shade is a blue tyre)
  radiance = mix(vec3f(dot(radiance, grey)), radiance, ${glass ? 'tint' : '0.16 + 0.60 * tint'}) * ${glass ? '1.0' : 'mix(1.0, 0.42, smoothstep(0.55, 0.72, rvRough) * (1.0 - rvMetal) * rvPaint.y)'};
  // The country round the machine throws its own colour up at what faces it.
  if (lights.numDirectionalLights > 0u) {
    let sky = normalize((frame.viewMatrix * vec4f(U.uUp, 0.0)).xyz);
    let sunlit = max(dot(sky, lights.directionalLights[0].direction), 0.0) * (0.5 - 0.5 * dot(normal, sky));
    irradiance += U.uDust.rgb * lights.directionalLights[0].color * (0.50 * sunlit) * wood.sky;
  }
  RE_Indirect(irradiance, iblIrradiance, radiance, geometryPosition, normal, geometryViewDir, normal, material, 1.0, &reflectedLight);
  // @lighting exportMade(false);
  let mirrored = max(reflectedLight.indirectSpecular, vec3f(1e-5));
  // what the bake calls shut still gets what the pieces round it throw back, and
  // a door that stands open is not where it was baked
  let open = ${glass ? '1.0' : 'max(mix(0.20, 1.0, pow(rvPaint.y, 0.72)), 0.62 * U.uOpen)'};
  // where the bake says a pocket is shut the sun does not reach either
  let pocket = ${glass ? '1.0' : 'max(smoothstep(0.004, 0.05, rvPaint.y), U.uOpen)'};
  reflectedLight.directDiffuse *= pocket * U.uPane;
  reflectedLight.directSpecular *= pocket * U.uPane;
  if (U.uBerthLight.x > 0.0) {
    // Under a hall's roof no one lamp stands out: rows of wide ones overhead, lit walls, a dark deck.
    reflectedLight.directDiffuse *= 1.0 - U.uBerthLight.x; reflectedLight.directSpecular *= 1.0 - U.uBerthLight.x;
    let p = U.uBerthOrigin + berthLocal(in.world);
    let facet = berthLocal(inverseTransformDirection(normal, frame.viewMatrix));
    let over = max(facet.y, 0.0); let under = max(-facet.y, 0.0);
    let bounce = vec3f(0.72, 0.715, 0.69) + vec3f(0.82, 0.835, 0.84) * over - vec3f(0.57, 0.55, 0.52) * under * (1.6 - 0.6 * under) + vec3f(0.10, 0.05, -0.02) * facet.x - 0.10 * facet.z;
    reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, material.diffuseContribution * bounce * U.uBerthLight.y, U.uBerthLight.x);
    // paint shows the room as a sheen; only bare metal and glass show what is in it
    let keen = max(smoothstep(0.30, 0.12, material.roughness), rvMetal);
    var room = berthRadiance(p, inverseTransformDirection(reflect(-geometryViewDir, normal), frame.viewMatrix), mix(max(material.roughness, 0.50), material.roughness, keen));
    room = mix(vec3f(dot(room, grey)), room, 0.62 + 0.38 * keen); room *= 1.0 + 0.5 * (1.0 - keen); room /= 1.0 + 0.22 * (1.0 - keen) * room;
    reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, room * EnvironmentBRDF(normal, geometryViewDir, material.specularColorBlended, material.specularF90, material.roughness) * U.uBerthLight.z, U.uBerthLight.x);
  }
  let seen = saturate(dot(normal, geometryViewDir));
  let mirror = saturate(pow(seen + open, exp2(-9.0 * material.roughness - 0.6)) - 1.0 + open);
  reflectedLight.indirectDiffuse *= open * U.uPane;
  reflectedLight.indirectSpecular *= mirror * U.uPane;
  // @lighting exportMaterial(normal, material.roughness, material.metalness, material.diffuseColor * open);
  // @lighting exportMade(false);
  // @lighting lightingEnvironment = packRadiance(unpackRadiance(lightingEnvironment) * min(reflectedLight.indirectSpecular / mirrored, vec3f(1.5)));
  reflectedLight.indirectDiffuse += in.rvLit * mix(rvAlbedo, material.specularColorBlended, 0.35 * rvMetal) * RECIPROCAL_PI;
  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  ${glass ? `let body = 1.0 - pow(0.56, 1.0 / max(seen, 0.35));
  let film = clamp(rvFilm * 0.55, 0.0, 0.7);
  let alpha = body + film * (1.0 - body);
  var outgoing = totalSpecular + totalDiffuse * film;
  if (U.fog > 0.5) { outgoing = applyFog(outgoing, in.viewPos.z) - applyFog(vec3f(0.0), in.viewPos.z) * (1.0 - alpha); }
  return vec4f(max(outgoing, vec3f(0.0)), alpha);` : `var outgoing = totalDiffuse + totalSpecular + totalEmissiveRadiance;
  if (U.fog > 0.5) { outgoing = applyFog(outgoing, in.viewPos.z); }
  return vec4f(outgoing, 1.0);`}
}`;
}

export function portRoverSurface(material) {
  const { rows, uniforms, kind } = material.userData.rover;
  const env = () => (material.envMap?.isPMREMTexture ? material.envMap : null);
  const glass = kind === 'glass';
  material.userData.wgslWorld = {
    code: code(rows, kind), layout: LAYOUT, bindingScope: 'pass', rigidDepth: !glass,
    uniforms: {
      ...woodCharts.world, ...uniforms, ...pmremUniforms(material, env),
      fog: { get value() { return Number(material.fog); } },
      useEnv: { get value() { return Number(!!env()); } },
      envMap: { get value() { return env(); } },
      panel: { get value() { return material.emissiveMap; } },
    },
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['_paint', 'vec4f'], ['_glow', 'vec4f'], ['uv', 'vec2f']],
    textures: [
      { binding: 1, uniform: 'envMap', kind: 'cube', sampler: { binding: 2 } },
      { binding: 3, uniform: 'panel', sampler: { binding: 4 } },
      ...woodChartTextures(5),
    ],
    phase: glass ? 'transparent' : 'opaque',
    get state() {
      return { depthTest: true, depthWrite: !glass, cullMode: material.side === THREE.DoubleSide ? 'none' : 'back', blend: glass ? 'premultiplied' : 'none' };
    },
  };
  return material;
}
