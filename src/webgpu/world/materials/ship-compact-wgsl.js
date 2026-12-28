// Keep the authored panels, emissive legends, baked cabin light and probe.
export function compactShipFragment(normalMap) {
  return /* wgsl */`
@fragment fn fs(i: Out, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  var n = normalize(i.normal) * select(-1.0,1.0,front || U.doubleSide<0.5);
  ${normalMap ? `let uv = (U.normalTransform * vec3f(i.uv,1.0)).xy;
  let bump = textureSample(embossed,embossedSampler,uv).xyz * 2.0 - 1.0;
  n = normalize(getTangentFrame(-i.viewPos,n,uv) * vec3f(bump.xy * U.normalScale,bump.z));` : ''}
  var paint = U.diffuse;
  if (U.hasMap>0.5) { paint *= textureSample(mapTex,mapSampler,(U.mapTransform*vec3f(i.uv,1.0)).xy).rgb; }
  var emission = U.emissive;
  if (U.hasEmissiveMap>0.5) { emission *= textureSample(emissiveTex,emissiveSampler,(U.emissiveTransform*vec3f(i.uv,1.0)).xy).rgb; }
  let view = normalize(i.viewPos);
  let ray = transformDirectionByInverseViewMatrix(reflect(-view,n),frame.viewMatrix);
  let probeDir = select(ray,(U.uWorldToShip*vec4f(ray,0.0)).xyz,U.zone!=0);
  var reflection = vec3f(0.0);
  if (U.useEnv>0.5) { reflection = textureSampleLevel(envMap,envMapSampler,normalize(U.envMapRotation*probeDir),
    clamp(U.roughness,0.0,1.0)*f32(textureNumLevels(envMap)-1u)).rgb * U.envMapIntensity; }
  let sun = lights.directionalLights[0];
  let fill = getAmbientLightIrradiance(lights.ambientLightColor) + lights.hemisphereLights[0].skyColor * 0.6;
  let irradiance = (fill + max(dot(n,sun.direction),0.0)*sun.color)*0.31831 + i.baked * U.uCabinIndirect;
  let fresnel = 0.04 + 0.48 * pow(1.0-saturate(dot(n,view)),5.0);
  let f0 = mix(vec3f(fresnel),paint,U.metalness);
  return vec4f(paint * irradiance * (1.0-0.65*U.metalness) + reflection*f0 + emission,U.opacity);
}
`;
}
