import * as THREE from 'three';
import { liteCloudNoiseTexture } from './cloud/lite-cloud-noise.js';
import { RING_SHADOW_GLSL } from './rings.js';
import { webgpuPort } from './webgpu/registry.js';
import { giantFunctions } from './giant-volume-shaders.js';

// The world renderer needs level zero only. Keep the cloud pass's mip
// chain intact: Three's generic mip builder treats 3D images as 2D arrays.
let noise;
function volumeNoise() {
  if (!noise) {
    const { data, width, height, depth } = liteCloudNoiseTexture().image;
    noise = new THREE.Data3DTexture(data, width, height, depth);
    noise.name = 'giant.weather';
    noise.minFilter = noise.magFilter = THREE.LinearFilter;
    noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
    noise.needsUpdate = true;
  }
  return noise;
}

const vertexShader = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vRay, vOffset;
void main() {
  vRay = position;
  vOffset = -modelViewMatrix[3].xyz * mat3(modelViewMatrix);
  gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const fragmentShader = /* glsl */`
#include <common>
#include <logdepthbuf_pars_fragment>
precision highp sampler3D;
uniform sampler3D uCloud;
uniform vec3 uEye, uSunA, uSunB, uFluxA, uFluxB;
uniform float uRadius, uIce, uSeed, uPhase, uBlend;
varying vec3 vRay, vOffset;
${RING_SHADOW_GLSL}
${giantFunctions(false)}
void main() {
  #include <logdepthbuf_fragment>
  vec4 light = giantMedium((uEye + vOffset) / uRadius, normalize(vRay));
  gl_FragColor = vec4(light.rgb, light.a * uBlend);
}
`;

// One inward-facing proxy between the nearby ship and the astronomical
// background. It never writes depth. The actual intervals are analytic.
export function prepareGiantVolume(giant) {
  if (giant.volume) return giant.volume;
  const env = giant.environment;
  const uniforms = {
    ...giant.terrainMaterial.userData.ringShadowUniforms,
    uCloud: { value: volumeNoise() },
    uRadius: { value: giant.R }, uIce: { value: env.ice ? 1 : 0 },
    uSeed: { value: env.seed }, uPhase: { value: env.phase }, uBlend: { value: 0 },
    uEye: { value: new THREE.Vector3() },
    uSunA: { value: giant.sunDirLocal }, uSunB: { value: new THREE.Vector3() },
    uFluxA: { value: new THREE.Color() }, uFluxB: { value: new THREE.Color() },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.BackSide,
  });
  webgpuPort('giant-volume')?.(material);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(4096, 4096, 4096), material);
  mesh.name = 'Gas giant scattering';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.visible = false;
  giant.group.add(mesh);
  giant.volume = mesh;
  return mesh;
}

export function updateGiantVolume(giant, eye) {
  // Finish the handoff well inside the ring system and outside the
  // weather shell. Do not allocate a near field for remote planets.
  const blend = eye ? 1 - THREE.MathUtils.smoothstep(eye.length() / giant.R, 1.075, 1.285) : 0;
  giant.mesh.visible = giant.haze.visible = blend < 1;
  giant.hazeMaterial.uniforms.density.value = giant.appear * (1 - blend);
  if (!blend) {
    if (giant.volume) giant.volume.visible = false;
    return;
  }
  const mesh = prepareGiantVolume(giant);
  mesh.visible = true;
  mesh.position.copy(eye);
  const u = mesh.material.uniforms;
  u.uEye.value.copy(eye);
  u.uPhase.value = giant.environment.phase;
  u.uBlend.value = blend * giant.appear;
  const [a, b] = giant.stellarLightField?.sources ?? [];
  if (a) u.uFluxA.value.copy(a.colorValue).multiplyScalar(a.irradianceFraction ?? 1);
  else u.uFluxA.value.setRGB(1, 1, 1);
  if (b) {
    u.uSunB.value.copy(b.localDirection);
    u.uFluxB.value.copy(b.colorValue).multiplyScalar(b.irradianceFraction ?? 0);
  } else u.uFluxB.value.setRGB(0, 0, 0);
}
