// Fixed at startup. Diagnostic variants strip one contribution before
// tone mapping. Empty in ordinary builds, no additional uniform or pass.
export const woodlandView = new URLSearchParams(globalThis.location?.search).get('woodlandView');
export const lightIsolation = woodlandView === 'direct' ? `
  reflectedLight.indirectDiffuse = vec3f(0.0);
  reflectedLight.indirectSpecular = vec3f(0.0);`
  : woodlandView === 'ambient' ? `
  reflectedLight.directDiffuse = vec3f(0.0);
  reflectedLight.directSpecular = vec3f(0.0);` : '';
export const localAir = !['direct','ambient','noair'].includes(woodlandView);

// The receiver and the eye share the cascades' camera-relative coordinates.
// Integrate only the lit portion in front of this fragment, so solid trunks
// stop the beam. Single depth compares, no multi-tap surface PCF in air.
export const woodlandLight = localAir ? /* wgsl */`
fn woodlandLight(ray: vec3f, stand: f32, forward: f32) -> vec3f {
  let d = length(ray);
  if (lights.cascadeCount == 0u || lights.numDirectionalLights == 0u || d < 2.0 || d > 152.0 ||
      stand < 0.04 || forward < 0.21) { return vec3f(0.0); }
  var lit = 0.0;
  let lengthM = min(d,36.0);
  let unit = ray/d;
  for (var i = 0; i < 6; i++) {
    let path = (f32(i)+0.5)*lengthM/6.0;
    let layer = cascadeIndex(path);
    let p = (lights.cascadeMatrices[layer]*vec4f(unit*path,1.0)).xyz;
    if (all(p > vec3f(0.0)) && all(p < vec3f(1.0))) {
      lit += textureSampleCompareLevel(directionalShadowMap,shadowSampler,vec2f(p.x,1.0-p.y),i32(layer),p.z);
    }
  }
  let phase = smoothstep(0.21,1.0,forward);
  let fade = (1.0-smoothstep(82.0,152.0,d))*stand*phase*phase;
  return lights.directionalLights[0].color * vec3f(1.0,0.94,0.78) * fade * lit
    * lengthM * (0.000039 + U.uFilm.x*0.000035) * (1.0-0.64*U.uFilm.y);
}
` : '';
