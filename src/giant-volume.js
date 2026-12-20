import { weatherFunctions, weatherUniformsGLSL } from './giant-cloud-belts.js';
import * as THREE from 'three';
import { liteCloudNoiseTexture } from './cloud/lite-cloud-noise.js';
import { RING_SHADOW_GLSL } from './rings.js';
import { webgpuPort } from './webgpu/registry.js';
import { BOLT_ROWS } from './giant-lightning.js';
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
uniform vec3 uEye;
uniform float uRadius;
varying vec3 vRay, vOffset;
void main() {
  vOffset = -modelViewMatrix[3].xyz * mat3(modelViewMatrix);
  vec3 eye = uEye + vOffset;
  // Reverse the sphere outside the atmosphere to draw only its near face
  // with the same pipeline used for the inward-facing sky during entry.
  vRay = length(eye) > 1.055 * uRadius ? -position * (1.03 * uRadius) - eye : position * 2048.0;
  gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * vRay, 1.0);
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
uniform vec4 uBolt[${BOLT_ROWS}];
varying vec3 vRay, vOffset;
${RING_SHADOW_GLSL}
${weatherFunctions(false)}
${giantFunctions(false)}
void main() {
  #include <logdepthbuf_fragment>
  // Stratify the four lanes across each step. WebGL has no temporal
  // history here. Share the two neighbouring rays to suppress the
  // fixed stipple along sunlit silhouettes without an extra pass.
  vec2 quad = floor(gl_FragCoord.xy * 0.5);
  vec2 split = fract(floor(gl_FragCoord.xy) * 0.5);
  vec3 hash = fract(quad.xyx * vec3(0.1031, 0.1030, 0.0973));
  vec3 seed = hash + vec3(dot(hash, hash.yzx + vec3(33.33)));
  float phase = fract((seed.x + seed.y) * seed.z);
  vec2 parity = fract(seed.y) > 0.5 ? split.yx : split;
  float jitter = fract(phase + dot(parity, vec2(0.5, 1.0))) - 0.5;
  vec4 light = giantMedium((uEye + vOffset) / uRadius, normalize(vRay), jitter);
  vec4 pixel = vec4(light.rgb * light.a, light.a);
  // ES permits a coarse derivative shared by a whole quad. Using
  // a signed pixel pair gives a non-negative mean in either case,
  // even when an odd target height reverses the hardware Y lanes.
  vec2 signPair = 0.5 - 2.0 * split;
  vec4 row = abs(dFdx(pixel * signPair.x));
  vec4 col = abs(dFdy(pixel * signPair.y));
  vec4 soft = 0.12 * pixel + 0.44 * (row + col);
  if (soft.a < 0.00001) discard;
  gl_FragColor = vec4(soft.rgb / max(0.0001, soft.a), soft.a);
}
`;

// Reuse the unit sphere. Outside, its projected depth keeps nearer moons
// and debris in front. Inside, it encloses the flight camera and ship.
export function prepareGiantVolume(giant) {
  if (giant.volume) return giant.volume;
  const uniforms = {
    ...giant.terrainMaterial.uniforms,
    uFlash: { value: giant.environment.interior.flash }, uFlow: { value: 0 },
    uBolt: { value: giant.environment.interior.channel },
    uCloud: { value: volumeNoise() }, uBlend: { value: 0 },
  };
  const image = uniforms.uCloud.value.image;
  giant.cloudField = { data: image.data, size: image.width, channels: 4 };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, side: THREE.BackSide,
  });
  webgpuPort('giant-volume')?.(material);
  const mesh = new THREE.Mesh(giant.mesh.geometry, material);
  mesh.name = 'Gas giant scattering';
  mesh.frustumCulled = false;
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

// At handoff the entire disk is still in view. From here to the core the
// ray traces the same banks, even for an oblique approach across the limb.
const startAltitude = 3.2;
const fullAltitude = 1.5;
export function giantApproachRange(radius, closingSpeed) {
  return startAltitude * radius + THREE.MathUtils.clamp(5 * closingSpeed, .09 * radius, .54 * radius);
}

export function updateGiantVolume(giant, eye) {
  const altitude = eye ? eye.length() / giant.R - 1 : Infinity;
  const blend = 1 - THREE.MathUtils.smoothstep(altitude, fullAltitude, startAltitude);
  // Once the forward chord is opaque, the volume owns occlusion
  // (including the rear arc of the ring). Don't run a second, hidden
  // full-screen weather shader behind it. Keep the disk during fades.
  const inside = altitude <= .10;
  giant.mesh.visible = !inside && blend * giant.appear < 1;
  giant.haze.visible = blend < 1;
  giant.hazeMaterial.uniforms.density.value = giant.appear * (1 - blend);
  if (!blend) {
    if (giant.volume) {
      giant.volume.visible = false;
      if (altitude > startAltitude + .66) releaseGiantVolume(giant);
    }
    return;
  }
  const mesh = prepareGiantVolume(giant);
  // The proxy tests depth but cannot write one depth for the whole column.
  // Composite after satellite atmospheres (1) and clouds (2), before the
  // near ring arc (3). A foreground moon still owns its opaque depth.
  mesh.renderOrder = inside ? 4 : 2.5;
  mesh.visible = true;
  mesh.position.copy(eye);
  const u = mesh.material.uniforms;
  u.uEye.value.copy(eye);
  u.uPhase.value = giant.environment.phase;
  u.uFlow.value = giant.environment.interior.flow;
  u.uBlend.value = blend * giant.appear;
}

// giantMedium returns alpha one below 0.979 R, in every direction.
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
