// MeshPhysicalMaterial sheen (r185 lights_physical_pars_fragment, USE_SHEEN):
// the Charlie sheen lobe and the RE_* variants that apply its energy
// compensation. Shared by the furniture surface patch and the plain
// physical port (standard-wgsl.js). Needs THREE_LIGHTING_WGSL.
export const SHEEN_WGSL = /* wgsl */`
fn D_Charlie(roughness: f32, dotNH: f32) -> f32 {
  let alpha = pow2(roughness);
  let invAlpha = 1.0 / alpha;
  let cos2h = dotNH * dotNH;
  let sin2h = max(1.0 - cos2h, 0.0078125);
  return (2.0 + invAlpha) * pow(sin2h, invAlpha * 0.5) / (2.0 * PI);
}
fn V_Neubelt(dotNV: f32, dotNL: f32) -> f32 {
  return saturate(1.0 / (4.0 * (dotNL + dotNV - dotNL * dotNV)));
}
fn BRDF_Sheen(lightDir: vec3f, viewDir: vec3f, normal: vec3f, sheenColor: vec3f, sheenRoughness: f32) -> vec3f {
  let halfDir = normalize(lightDir + viewDir);
  let dotNL = saturate(dot(normal, lightDir));
  let dotNV = saturate(dot(normal, viewDir));
  let dotNH = saturate(dot(normal, halfDir));
  let D = D_Charlie(sheenRoughness, dotNH);
  let V = V_Neubelt(dotNV, dotNL);
  return sheenColor * (D * V);
}
fn RE_Direct_Sheen(directLight: IncidentLight, geometryPosition: vec3f, geometryNormal: vec3f, geometryViewDir: vec3f,
    geometryClearcoatNormal: vec3f, material: PhysicalMaterial, sheenColor: vec3f, sheenRoughness: f32,
    reflectedLight: ptr<function, ReflectedLight>, sheenSpecularDirect: ptr<function, vec3f>) {
  let dotNL = saturate(dot(geometryNormal, directLight.direction));
  var irradiance = dotNL * directLight.color;
  *sheenSpecularDirect += irradiance * BRDF_Sheen(directLight.direction, geometryViewDir, geometryNormal, sheenColor, sheenRoughness);
  let sheenAlbedoV = IBLSheenBRDF(geometryNormal, geometryViewDir, sheenRoughness);
  let sheenAlbedoL = IBLSheenBRDF(geometryNormal, directLight.direction, sheenRoughness);
  let sheenEnergyComp = 1.0 - max3(sheenColor) * max(sheenAlbedoV, sheenAlbedoL);
  irradiance *= sheenEnergyComp;
  (*reflectedLight).directSpecular += irradiance * BRDF_GGX_Multiscatter(directLight.direction, geometryViewDir, geometryNormal, material);
  (*reflectedLight).directDiffuse += irradiance * BRDF_Lambert(material.diffuseContribution);
}
fn RE_IndirectDiffuse_Sheen(irradiance: vec3f, geometryPosition: vec3f, geometryNormal: vec3f, geometryViewDir: vec3f,
    geometryClearcoatNormal: vec3f, material: PhysicalMaterial, sheenColor: vec3f, sheenRoughness: f32,
    reflectedLight: ptr<function, ReflectedLight>) {
  var diffuse = irradiance * BRDF_Lambert(material.diffuseContribution);
  let sheenAlbedo = IBLSheenBRDF(geometryNormal, geometryViewDir, sheenRoughness);
  let sheenEnergyComp = 1.0 - max3(sheenColor) * sheenAlbedo;
  diffuse *= sheenEnergyComp;
  (*reflectedLight).indirectDiffuse += diffuse;
}
fn RE_IndirectSpecular_Sheen(radiance: vec3f, irradiance: vec3f, clearcoatRadiance: vec3f, geometryPosition: vec3f,
    geometryNormal: vec3f, geometryViewDir: vec3f, geometryClearcoatNormal: vec3f, material: PhysicalMaterial,
    sheenColor: vec3f, sheenRoughness: f32, reflectedLight: ptr<function, ReflectedLight>,
    sheenSpecularIndirect: ptr<function, vec3f>) {
  *sheenSpecularIndirect += irradiance * sheenColor * IBLSheenBRDF(geometryNormal, geometryViewDir, sheenRoughness) * RECIPROCAL_PI;
  var singleScatteringDielectric = vec3f(0.0);
  var multiScatteringDielectric = vec3f(0.0);
  var singleScatteringMetallic = vec3f(0.0);
  var multiScatteringMetallic = vec3f(0.0);
  computeMultiscattering(geometryNormal, geometryViewDir, material.specularColor, material.specularF90, material.roughness, &singleScatteringDielectric, &multiScatteringDielectric);
  computeMultiscattering(geometryNormal, geometryViewDir, material.diffuseColor, material.specularF90, material.roughness, &singleScatteringMetallic, &multiScatteringMetallic);
  let singleScattering = mix(singleScatteringDielectric, singleScatteringMetallic, material.metalness);
  let multiScattering = mix(multiScatteringDielectric, multiScatteringMetallic, material.metalness);
  let totalScatteringDielectric = singleScatteringDielectric + multiScatteringDielectric;
  let diffuse = material.diffuseContribution * (1.0 - totalScatteringDielectric);
  let cosineWeightedIrradiance = irradiance * RECIPROCAL_PI;
  var indirectSpecular = radiance * singleScattering;
  indirectSpecular += multiScattering * cosineWeightedIrradiance;
  var indirectDiffuse = diffuse * cosineWeightedIrradiance;
  let sheenAlbedo = IBLSheenBRDF(geometryNormal, geometryViewDir, sheenRoughness);
  let sheenEnergyComp = 1.0 - max3(sheenColor) * sheenAlbedo;
  indirectSpecular *= sheenEnergyComp;
  indirectDiffuse *= sheenEnergyComp;
  (*reflectedLight).indirectSpecular += indirectSpecular;
  (*reflectedLight).indirectDiffuse += indirectDiffuse;
}
`;
