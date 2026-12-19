import { weatherFunctions, weatherUniformsGLSL } from './giant-cloud-belts.js';
import * as THREE from 'three';
import { liteCloudNoiseTexture } from './cloud/lite-cloud-noise.js';
import { RING_SHADOW_GLSL } from './rings.js';
import { webgpuPort } from './webgpu/registry.js';
import { giantFunctions } from './giant-volume-shaders.js';

// The world renderer needs level zero only. Keep the cloud pass's mip
// chain intact: Three's generic mip builder treats 3D images as 2D arrays.
let noise, proxy;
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
${weatherUniformsGLSL}
uniform sampler3D uCloud;
uniform float uBlend, uFlow;
uniform vec4 uFlash;
varying vec3 vRay, vOffset;
${RING_SHADOW_GLSL}
${weatherFunctions(false)}
${giantFunctions(false)}
void main() {
  #include <logdepthbuf_fragment>
  float jitter = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) - 0.5;
  gl_FragColor = giantMedium((uEye + vOffset) / uRadius, normalize(vRay), jitter);
}
`;

// One inward-facing proxy between the nearby ship and the astronomical
// background. It never writes depth. The actual intervals are analytic.
export function prepareGiantVolume(giant) {
  if (giant.volume) return giant.volume;
  const uniforms = {
    ...giant.terrainMaterial.uniforms,
    uFlash: { value: giant.environment.interior.flash }, uFlow: { value: 0 },
    uCloud: { value: volumeNoise() }, uBlend: { value: 0 },
  };
  const image = uniforms.uCloud.value.image;
  giant.cloudField = { data: image.data, size: image.width, channels: 4 };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.BackSide,
  });
  webgpuPort('giant-volume')?.(material);
  proxy ??= new THREE.BoxGeometry(4096, 4096, 4096);
  const mesh = new THREE.Mesh(proxy, material);
  mesh.name = 'Gas giant scattering';
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.visible = false;
  giant.group.add(mesh);
  giant.volume = mesh;
  return mesh;
}

// The volume noise and proxy are common. Only the current weather bindings
// belong to this body. Retain them beyond the prefetch range for turnbacks.
export function releaseGiantVolume(giant) {
  if (!giant.volume) return;
  giant.group.remove(giant.volume);
  giant.volume.material.dispose();
  giant.volume = giant.cloudField = null;
}

export function giantApproachRange(radius, closingSpeed) {
  return Math.min(0.82 * radius, 0.285 * radius + Math.max(0.09 * radius, 5 * closingSpeed));
}

export function updateGiantVolume(giant, eye) {
  // Finish the handoff well inside the ring system and outside the
  // weather shell. Do not allocate a near field for remote planets.
  const blend = eye ? 1 - THREE.MathUtils.smoothstep(eye.length() / giant.R, 1.075, 1.285) : 0;
  giant.mesh.visible = giant.haze.visible = blend < 1;
  giant.hazeMaterial.uniforms.density.value = giant.appear * (1 - blend);
  if (!blend) {
    if (giant.volume) {
      giant.volume.visible = false;
      if (!eye || eye.lengthSq() > (1.95 * giant.R) ** 2) releaseGiantVolume(giant);
    }
    return;
  }
  const mesh = prepareGiantVolume(giant);
  mesh.visible = true;
  mesh.position.copy(eye);
  const u = mesh.material.uniforms;
  u.uEye.value.copy(eye);
  u.uPhase.value = giant.environment.phase;
  u.uFlow.value = giant.environment.interior.flow;
  u.uBlend.value = blend * giant.appear;
}

// giantMedium returns alpha one below 0.965 R, in every direction.
// Leave a margin for the cockpit/chase camera and a lead on ascent.
// Auxiliary cameras, physical lights, simulation and LOD keep running.
export class GiantOcclusion {
  hidden = [];

  hide(object) {
    if (!object?.visible) return;
    this.hidden.push(object);
    object.visible = false;
  }

  begin(universe, giant) {
    const volume = giant?.volume;
    if (!giant?.isGasGiant || !giant.group.visible || !volume?.visible
        || !volume.material.visible || volume.material.uniforms.uBlend.value < 1
        || volume.position.lengthSq() >= (.945 * giant.R) ** 2) return;
    this.hide(universe.backdropMesh);
    this.hide(universe.nearStarsMesh);
    this.hide(universe.nebulas);
    this.hide(universe.spaceRadiance?.mesh);
    this.hide(giant.ring?.mesh);
    this.hide(giant.ring?.debris?.mesh);
    for (const star of universe.system.starViews) this.hide(star.group);
    for (const body of universe.system.planets) {
      if (body !== giant && body.posUniv.distanceToSquared(giant.posUniv) > giant.R ** 2) this.hide(body.group);
    }
  }

  restore() {
    while (this.hidden.length) this.hidden.pop().visible = true;
  }
}
