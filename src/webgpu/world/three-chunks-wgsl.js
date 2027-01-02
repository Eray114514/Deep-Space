// WGSL port of the Three.js shader chunks (indirect lighting per r188) every lit
// world material shares (common, lights_pars_begin, lights_physical_pars,
// shadowmap_pars, the physical light loop): the shared lighting library of
// migration milestone C2 (docs/engine-webgpu.md). Source: the programs WebGL
// actually compiles (tools/webgpu-world/standard-paritytest.js --capture),
// gated by MeshStandardMaterial parity on the same scene.
//
// Translation rules, so material ports read like their GLSL:
// - names are kept; WGSL has no overloading, so the vec3 forms of pow2 and
//   F_Schlick are pow2v / F_Schlick and the float form is F_Schlick_f;
// - `out` parameters become return values, `inout` ones ptr<function, T>;
// - three's light uniforms live in `lights` (./lights.js) and its loops,
//   unrolled for fixed counts on WebGL, run to the lights.num* counts;
// - gl_FragCoord is passed in explicitly (see fragCoordGL in wgsl-mesh.js);
// - dfgLUT has a single level, so it is read with textureSampleLevel(.., 0),
//   which keeps the BRDF callable from any control flow.

export const COMMON_WGSL = /* wgsl */`
const PI: f32 = 3.141592653589793;
const PI2: f32 = 6.283185307179586;
const PI_HALF: f32 = 1.5707963267948966;
const RECIPROCAL_PI: f32 = 0.3183098861837907;
const RECIPROCAL_PI2: f32 = 0.15915494309189535;
const EPSILON: f32 = 1e-6;

fn saturate(a: f32) -> f32 { return clamp(a, 0.0, 1.0); }
fn saturate3(a: vec3f) -> vec3f { return clamp(a, vec3f(0.0), vec3f(1.0)); }
fn whiteComplement(a: f32) -> f32 { return 1.0 - saturate(a); }
fn pow2(x: f32) -> f32 { return x * x; }
fn pow2v(x: vec3f) -> vec3f { return x * x; }
fn pow3(x: f32) -> f32 { return x * x * x; }
fn pow4(x: f32) -> f32 { let x2 = x * x; return x2 * x2; }
fn max3(v: vec3f) -> f32 { return max(max(v.x, v.y), v.z); }
fn average(v: vec3f) -> f32 { return dot(v, vec3f(0.3333333)); }

struct IncidentLight {
  color: vec3f,
  direction: vec3f,
  visible: bool,
}
struct ReflectedLight {
  directDiffuse: vec3f,
  directSpecular: vec3f,
  indirectDiffuse: vec3f,
  indirectSpecular: vec3f,
}

fn transformDirection(dir: vec3f, matrix: mat4x4f) -> vec3f {
  return normalize((matrix * vec4f(dir, 0.0)).xyz);
}
fn transformNormalByInverseViewMatrix(normal: vec3f, viewMatrix: mat4x4f) -> vec3f {
  return normalize((vec4f(normal, 0.0) * viewMatrix).xyz);
}
fn transformDirectionByInverseViewMatrix(dir: vec3f, viewMatrix: mat4x4f) -> vec3f {
  return normalize((vec4f(dir, 0.0) * viewMatrix).xyz);
}
fn inverseTransformDirection(dir: vec3f, viewMatrix: mat4x4f) -> vec3f {
  return transformDirectionByInverseViewMatrix(dir, viewMatrix);
}
fn isPerspectiveMatrix(m: mat4x4f) -> bool {
  return m[2][3] == -1.0;
}
fn BRDF_Lambert(diffuseColor: vec3f) -> vec3f {
  return RECIPROCAL_PI * diffuseColor;
}
fn F_Schlick(f0: vec3f, f90: f32, dotVH: f32) -> vec3f {
  let fresnel = exp2((-5.55473 * dotVH - 6.98316) * dotVH);
  return f0 * (1.0 - fresnel) + (f90 * fresnel);
}
fn F_Schlick_f(f0: f32, f90: f32, dotVH: f32) -> f32 {
  let fresnel = exp2((-5.55473 * dotVH - 6.98316) * dotVH);
  return f0 * (1.0 - fresnel) + (f90 * fresnel);
}
// gl_FragCoord.xy from @builtin(position): WebGL counts rows bottom-up.
fn fragCoordGL(position: vec4f) -> vec2f {
  return vec2f(position.x, frame.viewport.w - position.y);
}
`;

export const LIGHTS_PARS_WGSL = /* wgsl */`
fn getAmbientLightIrradiance(ambientLightColor: vec3f) -> vec3f {
  let irradiance = ambientLightColor;
  return irradiance;
}
fn getDistanceAttenuation(lightDistance: f32, cutoffDistance: f32, decayExponent: f32) -> f32 {
  var distanceFalloff = 1.0 / max(pow(lightDistance, decayExponent), 0.01);
  if (cutoffDistance > 0.0) {
    distanceFalloff *= pow2(saturate(1.0 - pow4(lightDistance / cutoffDistance)));
  }
  return distanceFalloff;
}
fn getDirectionalLightInfo(directionalLight: DirectionalLight) -> IncidentLight {
  var light: IncidentLight;
  light.color = directionalLight.color;
  light.direction = directionalLight.direction;
  light.visible = true;
  return light;
}
fn getPointLightInfo(pointLight: PointLight, geometryPosition: vec3f) -> IncidentLight {
  var light: IncidentLight;
  let lVector = pointLight.position - geometryPosition;
  light.direction = normalize(lVector);
  let lightDistance = length(lVector);
  light.color = pointLight.color * (1.0 - pointLight.withSun);
  light.color *= getDistanceAttenuation(lightDistance, pointLight.distance, pointLight.decay);
  let cone = vec3f(pointLight.coneX, pointLight.coneY, pointLight.coneZ); let wide = length(cone);
  if (wide > 0.5) {
    // a reflector: brightest down the middle, thinning out to nothing with no edge to be seen, and a little that spills
    let off = -dot(light.direction, cone) / wide; let rim = wide - 1.0;
    let k = saturate((off - rim) / (1.0 - rim));
    light.color *= k * k * (0.42 + 0.58 * pow4(k)) + 0.012 * min(1.0, 240.0 / max(pointLight.color.r, 1.0)) * smoothstep(-0.2, 0.6, off);
  }
  light.visible = any(light.color != vec3f(0.0));
  return light;
}
// A leaf within arm's reach of a lamp would be lit a hundred times what the wood behind it is, and stand
// in the night as a patch of yellow. An eye narrows to that, and a print holds it: of a lamp near by a
// leaf gets this much. What is twenty metres off hardly knows.
fn nearLamp(light: PointLight, place: vec3f) -> f32 {
  let way = light.position - place; let d2 = dot(way, way);
  return d2 / (d2 + 34.0);
}
// How much of a sun is still up over a place, by the sine of its height there. From
// a ship miles up it shines on when it has long set for the land below.
fn sunAbove(mu: f32) -> f32 { return smoothstep(-0.03, 0.012, mu); }
fn sunsAbove(light: PointLight, mu: f32) -> f32 { return select(1.0, sunAbove(mu), dot(light.position, light.position) > 1e10); }
fn getHemisphereLightIrradiance(hemiLight: HemisphereLight, normal: vec3f) -> vec3f {
  let dotNL = dot(normal, hemiLight.direction);
  let hemiDiffuseWeight = 0.5 * dotNL + 0.5;
  let irradiance = mix(hemiLight.groundColor, hemiLight.skyColor, hemiDiffuseWeight);
  let horizon = hemiLight.horizon * (1.0 - dotNL * dotNL);
  let solar = hemiLight.solar * dot(normal, hemiLight.azimuth);
  return max(vec3f(0.0), irradiance + horizon + solar);
}
`;

export const PHYSICAL_PARS_WGSL = /* wgsl */`
struct PhysicalMaterial {
  diffuseColor: vec3f,
  diffuseContribution: vec3f,
  specularColor: vec3f,
  specularColorBlended: vec3f,
  roughness: f32,
  metalness: f32,
  specularF90: f32,
  dispersion: f32,
  dfg: vec2f,
}
fn dfgSample(uv: vec2f) -> vec2f {
  return textureSampleLevel(dfgLUT, dfgSampler, uv, 0.0).rg;
}
fn Schlick_to_F0(f: vec3f, f90: f32, dotVH: f32) -> vec3f {
  let x = clamp(1.0 - dotVH, 0.0, 1.0);
  let x2 = x * x;
  let x5 = clamp(x * x2 * x2, 0.0, 0.9999);
  return (f - vec3f(f90) * x5) / (1.0 - x5);
}
fn V_GGX_SmithCorrelated(alpha: f32, dotNL: f32, dotNV: f32) -> f32 {
  let a2 = pow2(alpha);
  let gv = dotNL * sqrt(a2 + (1.0 - a2) * pow2(dotNV));
  let gl = dotNV * sqrt(a2 + (1.0 - a2) * pow2(dotNL));
  return 0.5 / max(gv + gl, EPSILON);
}
fn D_GGX(alpha: f32, dotNH: f32) -> f32 {
  let a2 = pow2(alpha);
  let denom = pow2(dotNH) * (a2 - 1.0) + 1.0;
  return RECIPROCAL_PI * a2 / pow2(denom);
}
fn BRDF_GGX(lightDir: vec3f, viewDir: vec3f, normal: vec3f, material: PhysicalMaterial) -> vec3f {
  let f0 = material.specularColorBlended;
  let f90 = material.specularF90;
  let roughness = material.roughness;
  let alpha = pow2(roughness);
  let halfDir = normalize(lightDir + viewDir);
  let dotNL = saturate(dot(normal, lightDir));
  let dotNV = saturate(dot(normal, viewDir));
  let dotNH = saturate(dot(normal, halfDir));
  let dotVH = saturate(dot(viewDir, halfDir));
  let F = F_Schlick(f0, f90, dotVH);
  let V = V_GGX_SmithCorrelated(alpha, dotNL, dotNV);
  let D = D_GGX(alpha, dotNH);
  return F * (V * D);
}
fn IBLSheenBRDF(normal: vec3f, viewDir: vec3f, roughness: f32) -> f32 {
  let dotNV = saturate(dot(normal, viewDir));
  let r2 = roughness * roughness;
  let rInv = 1.0 / (roughness + 0.1);
  let a = -1.9362 + 1.0678 * roughness + 0.4573 * r2 - 0.8469 * rInv;
  let b = -0.6014 + 0.5538 * roughness - 0.4670 * r2 - 0.1255 * rInv;
  let DG = exp(a * dotNV + b);
  return saturate(DG);
}
fn EnvironmentBRDF(normal: vec3f, viewDir: vec3f, specularColor: vec3f, specularF90: f32, roughness: f32) -> vec3f {
  let dotNV = saturate(dot(normal, viewDir));
  let fab = dfgSample(vec2f(roughness, dotNV));
  return specularColor * fab.x + specularF90 * fab.y;
}
// All lobes use the same split-sum lookup. Return their combined energy.
fn scatterEnergy(fab: vec2f, f0: vec3f, f90: f32) -> vec3f {
  let single = f0 * fab.x + f90 * fab.y;
  let missing = 1.0 - (fab.x + fab.y);
  let average = f0 + (1.0 - f0) * 0.047619;
  return single / (1.0 - missing * average);
}
// Three r188 computes this view-dependent term from one DFG sample per
// surface, shared by every punctual light and the indirect lobes.
fn multiScatteringCompensation(material: PhysicalMaterial) -> vec3f {
  let ess = material.dfg.x + material.dfg.y;
  return 1.0 + material.specularColorBlended * (1.0 / ess - 1.0);
}
fn diffuseBRDF(lightDir: vec3f, viewDir: vec3f, material: PhysicalMaterial) -> vec3f {
  let halfDir = normalize(lightDir + viewDir);
  let fresnel = F_Schlick(material.specularColor, material.specularF90, saturate(dot(viewDir, halfDir)));
  return BRDF_Lambert(material.diffuseContribution) * (1.0 - fresnel);
}
fn RE_Direct(directLight: IncidentLight, geometryPosition: vec3f, geometryNormal: vec3f, geometryViewDir: vec3f,
    geometryClearcoatNormal: vec3f, material: PhysicalMaterial, reflectedLight: ptr<function, ReflectedLight>) {
  let dotNL = saturate(dot(geometryNormal, directLight.direction));
  let irradiance = dotNL * directLight.color;
  (*reflectedLight).directSpecular += irradiance * BRDF_GGX(directLight.direction, geometryViewDir, geometryNormal, material) * multiScatteringCompensation(material);
  (*reflectedLight).directDiffuse += irradiance * diffuseBRDF(directLight.direction, geometryViewDir, material);
}
// r188 lights_pars_begin: filter the sky/ground transition over both the
// GGX lobe and the pixel footprint. Reflection and light axes are view-space.
fn getIndirectLightRadiance(viewDir: vec3f, normal: vec3f, roughness: f32) -> vec3f {
  var light = getAmbientLightIrradiance(lights.ambientLightColor);
  let alpha = roughness * roughness;
  let t = 2.0 * alpha / (1.0 + alpha);
  let direction = normalize(mix(reflect(-viewDir, normal), normal, alpha * alpha));
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    let hemi = lights.hemisphereLights[i];
    let h = dot(direction, hemi.direction);
    let halfPixel = 0.5 * length(vec2f(dpdx(h), dpdy(h)));
    let width2 = t * t * max(0.0, 1.0 - h * h);
    let span = sqrt(pow2(h + halfPixel) + width2) + sqrt(pow2(h - halfPixel) + width2);
    light += mix(hemi.groundColor, hemi.skyColor, saturate(h / max(span, 2e-4) + 0.5));
  }
  return light * RECIPROCAL_PI;
}
// Keep the two sources separate until composition. Local GI can replace
// diffuse fill and SSR can replace probe reflections without removing sky.
fn RE_Indirect(irradiance: vec3f, probeIrradiance: vec3f, probeRadiance: vec3f,
    geometryPosition: vec3f, geometryNormal: vec3f, geometryViewDir: vec3f, lookupNormal: vec3f,
    material: PhysicalMaterial, baseEnergy: f32, reflectedLight: ptr<function, ReflectedLight>) {
  // @lighting exportMaterial(geometryNormal, material.roughness, material.metalness, material.diffuseColor);
  let fab = material.dfg;
  let dielectric = scatterEnergy(fab, material.specularColor, material.specularF90);
  let metal = scatterEnergy(fab, material.diffuseColor, material.specularF90);
  let specular = mix(dielectric, metal, material.metalness) * baseEnergy;
  var fill = irradiance;
  // @lighting fill *= 1.0-localFillShare(geometryPosition);
  let diffuse = BRDF_Lambert(material.diffuseContribution) * (1.0 - dielectric) * baseEnergy;
  let sky = getIndirectLightRadiance(geometryViewDir, lookupNormal, material.roughness);
  // @lighting lightingEnvironment = packRadiance(probeRadiance * specular);
  (*reflectedLight).indirectDiffuse += (fill + probeIrradiance) * diffuse;
  (*reflectedLight).indirectSpecular += (probeRadiance + sky) * specular;
}
fn computeSpecularOcclusion(dotNV: f32, ambientOcclusion: f32, roughness: f32) -> f32 {
  return saturate(pow(dotNV + ambientOcclusion, exp2(-16.0 * roughness - 1.0)) - 1.0 + ambientOcclusion);
}
`;

export const SHADOWMAP_PARS_WGSL = /* wgsl */`
fn interleavedGradientNoise(position: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(position, vec2f(0.06711056, 0.00583715))));
}
fn vogelDiskSample(sampleIndex: i32, samplesCount: i32, phi: f32) -> vec2f {
  const goldenAngle: f32 = 2.399963229728653;
  let r = sqrt((f32(sampleIndex) + 0.5) / f32(samplesCount));
  let theta = f32(sampleIndex) * goldenAngle + phi;
  return vec2f(cos(theta), sin(theta)) * r;
}
// PCF (SHADOWMAP_TYPE_PCF) on the sun map; fragCoord is gl_FragCoord.xy.
fn cascadeIndex(distanceM: f32) -> u32 {
  var layer = 0u;
  while (layer + 1u < lights.cascadeCount && distanceM > lights.cascadeParams[layer].x) { layer++; }
  return layer;
}

// How far from itself a surface asks for the shade, as water does for the light
// on its bed. Such a surface is never at rest, and the resolve lets go of what it
// saw there from frame to frame.
var<private> gShadeDrift: vec3f = vec3f(0.0);

// Which way is up where a thing stands that the map has no room for, a stone of half a metre on
// texels of three; and how tall it is. To such a map its own little faces say nothing of the ground
// about it, and what was allowed for their slant was so much that they stood in the sun behind a mountain.
var<private> gShadeFoot: vec4f = vec4f(0.0);

// The sun is half a degree across. What stands a hand's breadth off has a sharp
// shadow, and a crown twenty metres up throws rounds of light on the ground, not
// the outlines of its leaves. So see how far up the light the casters stand, and
// spread the taps by as much. Each pixel turns them its own way in every frame
// and the resolve brings them together. Where it cannot, more of them all keep one
// turn, on texels wide enough to reach from each to the next (getShadow).
fn softShadow(layer: i32, uv: vec2f, z: f32, plane: vec2f, params: vec4f, turn: f32, taps: i32) -> f32 {
  let texel = 1.0 / lights.cascadeResolution;
  let spread = lights.sunSpread * texel / params.y;   // in uv, for a metre of height
  let reach = clamp(26.0 * spread, 2.0 * texel, 30.0 * texel);
  var over = 0.0;
  var casters = 0.0;
  for (var i = 0; i < 6; i++) {
    let at = vogelDiskSample(i, 6, turn) * reach;
    let gap = z + dot(plane, at) - textureLoad(directionalShadowMap, vec2i((uv + at) * lights.cascadeResolution), layer, 0);
    if (gap > 0.0) { over += gap; casters += 1.0; }
  }
  let radius = clamp(over / max(casters, 1.0) / params.z * spread, 0.7 * texel, reach);
  var lit = 0.0;
  for (var i = 0; i < taps; i++) {
    let at = vogelDiskSample(i, taps, turn + 1.7) * radius;
    lit += textureSampleCompareLevel(directionalShadowMap, shadowSampler, uv + at, layer, z + dot(plane, at));
  }
  return lit / f32(taps);
}

// px, py: screen derivatives of the receiver's position. They give the
// receiver's own plane in the shadow map, so each tap is compared with that
// plane where the tap lands. One depth for all four taps left the far side of
// the tent inside the ground wherever the light met it at a slant, and open
// country a kilometre off came out striped, one stripe to a shadow texel.
fn cascadeSample(layer: u32, position: vec4f, slope: f32, px: vec3f, py: vec3f, fragCoord: vec2f) -> f32 {
  let now = cascadeTaps(lights.cascadeMatrices[layer], lights.cascadeParams[layer], layer, position, slope, px, py, fragCoord);
  let fade = lights.cascadeFade[layer];
  if (fade.x >= 1.0) { return now; }
  return mix(cascadeTaps(lights.cascadeFormer[layer], lights.cascadeParams[layer], u32(fade.y), position, slope, px, py, fragCoord), now, fade.x);
}
fn cascadeTaps(matrix: mat4x4f, params: vec4f, layer: u32, position: vec4f, slope: f32, px: vec3f, py: vec3f, fragCoord: vec2f) -> f32 {
  let coord = (matrix * position).xyz;
  if (any(coord < vec3f(0)) || any(coord > vec3f(1))) { return 1.0; }
  let uv = vec2f(coord.x, 1.0 - coord.y);
  let linear = mat3x3f(matrix[0].xyz, matrix[1].xyz, matrix[2].xyz);
  let cx = linear * px;
  let cy = linear * py;
  let det = cx.y * cy.x - cx.x * cy.y;        // of d(uv)/d(screen), v flipped
  let texel = 1.0 / lights.cascadeResolution;
  let soft = lights.sunSpread > 0.0 && params.y < 0.05 && params.w >= 1.0;
  var plane = vec2f(0.0);                     // d(depth)/d(uv)
  var bias = (min(0.001, params.y * 0.1) + params.y * 0.18) * params.z;
  if (abs(det) > 1e-24) {
    plane = vec2f(cy.z * cx.y - cx.z * cy.y, cy.z * cx.x - cx.z * cy.x) / det;
    // In the distant terrain cascade a single texel can span a cliff.
    // Hardware PCF compares four different heights to one depth. Compare
    // each centre to its own receiver plane instead, and weigh the results.
    // This avoids both striping and a cliff-sized depth bias. Weighed over
    // no more than the nearest four, the edge of a mountain's shade kept the
    // steps of the map it was drawn in, one tooth to every sixteen metres.
    // From as far as that the sun, being half a degree wide, draws no edge
    // finer than a texel or two in any case.
    if (params.y > 6.0) {
      let grid = uv * lights.cascadeResolution - 0.5;
      let f = fract(grid);
      let first = vec2i(floor(grid)) - 1;
      let last = vec2i(i32(lights.cascadeResolution) - 1);
      let dz = plane * texel;
      let lift = dz * min(1.0, 12.0 * params.y * params.z / max(length(dz), 1e-12));
      let steep = 0.14 * length(lift);
      let g = 1.0 - f;
      let wx = vec4f(g.x * g.x * g.x, 4.0 + f.x * f.x * (3.0 * f.x - 6.0), 4.0 + g.x * g.x * (3.0 * g.x - 6.0), f.x * f.x * f.x) / 6.0;
      let wy = vec4f(g.y * g.y * g.y, 4.0 + f.y * f.y * (3.0 * f.y - 6.0), 4.0 + g.y * g.y * (3.0 * g.y - 6.0), f.y * f.y * f.y) / 6.0;
      var clear = 0.0;
      for (var j = 0; j < 4; j++) {
        for (var i = 0; i < 4; i++) {
          let off = vec2f(f32(i), f32(j)) - 1.0 - f;
          // Allow some curvature between the fragment and the sample centre.
          let here = coord.z - bias - steep * max(1.0, length(off)) + dot(off, lift);
          let map = textureLoad(directionalShadowMap, clamp(first + vec2i(i, j), vec2i(0), last), i32(layer), 0);
          clear += wx[i] * wy[j] * step(here, map);
        }
      }
      return mix(1.0, clear, params.w);
    }
    // No steeper than the slope the old bias allowed for, three texels of depth per texel.
    // Close by, the taps are spread over many texels: with less than its true slope a hillside
    // the light grazes is hidden from the sun by itself, and shows a stripe to every texel.
    let one = params.y * params.z * lights.cascadeResolution;
    let steepest = select(3.0, 16.0, soft) * one;
    let fall = length(plane);
    plane *= min(1.0, steepest / max(fall, 1e-12));
    // where the light all but slides along a face, what that leaves out would stripe it
    bias += clamp(fall - steepest, 0.0, 15.0 * one) * texel * 1.2;
    // a tap's four texels sit up to half a texel from it
    bias += (abs(plane.x) + abs(plane.y)) * texel * 0.75;
  } else {
    bias += params.y * 0.85 * slope * params.z;
  }
  let z = coord.z - bias;
  if (soft) {
    let adrift = any(gShadeDrift != vec3f(0.0));
    let turn = select(PI2 * interleavedGradientNoise(fragCoord + lights.shadowTurn), 0.6, adrift);
    return softShadow(i32(layer), uv, z, plane, params, turn, select(7, 12, adrift));
  }
  let delta = 0.52 * texel;
  let lift = plane * delta;
  // A fixed tent covers the same texels under camera motion and FSR jitter.
  let a = textureSampleCompareLevel(directionalShadowMap, shadowSampler, uv + vec2f(-delta,-delta), i32(layer), z - lift.x - lift.y);
  let b = textureSampleCompareLevel(directionalShadowMap, shadowSampler, uv + vec2f( delta,-delta), i32(layer), z + lift.x - lift.y);
  let c = textureSampleCompareLevel(directionalShadowMap, shadowSampler, uv + vec2f(-delta, delta), i32(layer), z - lift.x + lift.y);
  let d = textureSampleCompareLevel(directionalShadowMap, shadowSampler, uv + vec2f( delta, delta), i32(layer), z + lift.x + lift.y);
  return mix(1.0, (a+b+c+d)*0.25, params.w);
}

fn cascadeDebugColor(position: vec4f) -> vec3f {
  let palette = array<vec3f, 6>(vec3f(0.06,0.64,0.24), vec3f(0.08,0.35,0.85), vec3f(0.91,0.42,0.06),
    vec3f(0.62,0.12,0.72), vec3f(0.88,0.16,0.13), vec3f(0.1,0.68,0.65));
  let distanceM = length(position.xyz);
  let i = cascadeIndex(distanceM);
  let radius = lights.cascadeParams[i].x;
  var next = vec3f(0.08);
  if (i + 1u < lights.cascadeCount) { next = palette[i+1u]; }
  let color = mix(palette[i], next, smoothstep(0.85*radius, radius, distanceM));
  if (lights.cascadeDebug == 2u) {
    let uv = (lights.cascadeMatrices[i] * position).xy * lights.cascadeResolution;
    let footprint = max(fwidth(uv), vec2f(0.001));
    let edge = min(abs(fract(uv.x+0.5)-0.5)/footprint.x, abs(fract(uv.y+0.5)-0.5)/footprint.y);
    return color * mix(0.28, 1.0, smoothstep(0.0,1.0,edge));
  }
  return color;
}

@diagnostic(off, derivative_uniformity)
fn getShadow(shadowMapSize: vec2f, shadowIntensity: f32, shadowBias: f32, shadowRadius: f32, shadowCoordIn: vec4f, fragCoord: vec2f) -> f32 {
  if (lights.cascadeCount > 0u) {
    let dist = length(shadowCoordIn.xyz);
    let last = lights.cascadeCount - 1u;
    if (dist >= lights.cascadeParams[last].x) { return 1.0; }
    var layer = cascadeIndex(dist);
    if (any(gShadeDrift != vec3f(0.0)) && layer < last && lights.cascadeParams[layer].y < 0.02) { layer++; }
    let radius = lights.cascadeParams[layer].x;
    var px = dpdx(shadowCoordIn.xyz - gShadeDrift);
    var py = dpdy(shadowCoordIn.xyz - gShadeDrift);
    if (gShadeFoot.w > 0.0 && gShadeFoot.w < 4.0 * lights.cascadeParams[layer].y) {
      px = cross(gShadeFoot.xyz, select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(gShadeFoot.x) > 0.7));
      py = cross(gShadeFoot.xyz, px);
    }
    let face = cross(px, py);
    let worldLight = lights.directionalLights[0].direction * mat3x3f(frame.viewMatrix[0].xyz, frame.viewMatrix[1].xyz, frame.viewMatrix[2].xyz);
    let cosine = abs(dot(face, worldLight)) / max(1e-12, length(face));
    let slope = min(3.0, sqrt(max(0.0, 1.0 - cosine*cosine)) / max(0.001, cosine));
    var visibility = cascadeSample(layer, shadowCoordIn, slope, px, py, fragCoord);
    if (dist > radius * 0.85) {
      var outer = 1.0;
      if (layer < last) { outer = cascadeSample(layer + 1u, shadowCoordIn, slope, px, py, fragCoord); }
      visibility = mix(visibility, outer, smoothstep(radius * 0.85, radius, dist));
    }
    if (lights.contactLayer > 0u) {
      visibility = min(visibility, cascadeSample(lights.contactLayer, shadowCoordIn, slope, px, py, fragCoord));
    }
    return mix(1.0, visibility, shadowIntensity);
  }
  var shadow = 1.0;
  var shadowCoord = shadowCoordIn;
  shadowCoord = vec4f(shadowCoord.xyz / shadowCoord.w, shadowCoord.w);
  shadowCoord.z += shadowBias;
  let inFrustum = shadowCoord.x >= 0.0 && shadowCoord.x <= 1.0 && shadowCoord.y >= 0.0 && shadowCoord.y <= 1.0;
  let frustumTest = inFrustum && shadowCoord.z <= 1.0;
  if (frustumTest) {
    let texelSize = vec2f(1.0) / shadowMapSize;
    let radius = shadowRadius * texelSize.x;
    let phi = interleavedGradientNoise(fragCoord) * PI2;
    shadow = (
      shadowCompare(shadowCoord.xy + vogelDiskSample(0, 5, phi) * radius, shadowCoord.z) +
      shadowCompare(shadowCoord.xy + vogelDiskSample(1, 5, phi) * radius, shadowCoord.z) +
      shadowCompare(shadowCoord.xy + vogelDiskSample(2, 5, phi) * radius, shadowCoord.z) +
      shadowCompare(shadowCoord.xy + vogelDiskSample(3, 5, phi) * radius, shadowCoord.z) +
      shadowCompare(shadowCoord.xy + vogelDiskSample(4, 5, phi) * radius, shadowCoord.z)
    ) * 0.2;
  }
  return mix(1.0, shadow, shadowIntensity);
}
`;

// Fog (fog_fragment): exponential squared or linear, per lights.fogType.
export const FOG_WGSL = /* wgsl */`
fn applyFog(color: vec3f, vFogDepth: f32) -> vec3f {
  if (lights.fogType == 2u) {
    let fogFactor = 1.0 - exp(-lights.fogDensity * lights.fogDensity * vFogDepth * vFogDepth);
    return mix(color, lights.fogColor, fogFactor);
  }
  if (lights.fogType == 1u) {
    let fogFactor = smoothstep(lights.fogNear, lights.fogFar, vFogDepth);
    return mix(color, lights.fogColor, fogFactor);
  }
  return color;
}
`;

export const THREE_LIGHTING_WGSL = COMMON_WGSL + LIGHTS_PARS_WGSL + PHYSICAL_PARS_WGSL + SHADOWMAP_PARS_WGSL + FOG_WGSL;

// three r185 morphnormal_vertex, morphtarget_vertex, skinbase_vertex,
// skinnormal_vertex and skinning_vertex. The material's custom varyings can
// still read the original position and normal after these chunks run.
export function deformationChunks({ skin, position, normal }, location) {
  const morph = position || normal;
  const declarations = /* wgsl */`
struct DeformInputs {
  bindMatrix: mat4x4f,
  bindMatrixInverse: mat4x4f,
  base: f32,
  stride: u32,
  weights: array<f32>,
}
@group(3) @binding(0) var<storage, read> deform: DeformInputs;
` + (skin ? '@group(3) @binding(1) var<storage, read> bones: array<mat4x4f>;\n' : '') + (morph ? /* wgsl */`
@group(3) @binding(2) var morphTargets: texture_2d_array<f32>;
fn getMorph(vertexIndex: u32, targetIndex: u32, offset: u32) -> vec3f {
  let index = vertexIndex * deform.stride + offset;
  let width = textureDimensions(morphTargets).x;
  return textureLoad(morphTargets, vec2u(index % width, index / width), targetIndex, 0).xyz;
}
` : '');
  const inputs = [
    ...(skin ? [`@location(${location}) skinIndex: vec4f`, `@location(${location + 1}) skinWeight: vec4f`] : []),
    ...(morph ? ['@builtin(vertex_index) vertexIndex: u32'] : []),
  ].join(', ') + ', ';
  const morphVertex = (variable, offset) => /* wgsl */`
  ${variable} *= deform.base;
  for (var i = 0u; i < textureNumLayers(morphTargets); i++) {
    if (deform.weights[i] != 0.0) {
      ${variable} += getMorph(vertexIndex, i, ${offset}u) * deform.weights[i];
    }
  }`;
  const body = (normal ? morphVertex('objectNormal', 1) : '') + (skin ? /* wgsl */`
  let idx = vec4u(skinIndex);
  let boneMatX = bones[idx.x];
  let boneMatY = bones[idx.y];
  let boneMatZ = bones[idx.z];
  let boneMatW = bones[idx.w];
  var skinMatrix = skinWeight.x * boneMatX + skinWeight.y * boneMatY
    + skinWeight.z * boneMatZ + skinWeight.w * boneMatW;
  skinMatrix = deform.bindMatrixInverse * skinMatrix * deform.bindMatrix;
  objectNormal = (skinMatrix * vec4f(objectNormal, 0.0)).xyz;
` : '') + (position ? morphVertex('transformed', 0) : '') + (skin ? /* wgsl */`
  let skinVertex = deform.bindMatrix * vec4f(transformed, 1.0);
  let skinned = boneMatX * skinVertex * skinWeight.x + boneMatY * skinVertex * skinWeight.y
    + boneMatZ * skinVertex * skinWeight.z + boneMatW * skinVertex * skinWeight.w;
  transformed = (deform.bindMatrixInverse * skinned).xyz;
` : '');
  return { declarations, inputs, body };
}
