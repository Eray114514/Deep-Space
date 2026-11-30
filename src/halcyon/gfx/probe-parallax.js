import * as THREE from 'three';
import { shipAmbient } from '../ship/surfaces.js';

/* Parallax-corrected interior reflections.
 *
 * Each zone's probe is a panorama rendered from one point in the room
 * (tools/blender/halcyon/probe.py). Looked up as if it were infinitely far
 * away, a console a metre from that point reflects the wrong part of the room
 * and the image does not move as the head moves, which is what makes smooth
 * metal read as plastic. Here the reflected ray is traced to the walls of a
 * box fitted to the room and the panorama is sampled towards that hit point
 * instead (box-projected cube mapping).
 *
 * Probes are in ship space, so the lookup is done in ship space too: this also
 * replaces three's envMapRotation path for these materials.
 *
 * Where the reflected ray leaves through the canopy, the baked probe only saw
 * Blender's black world; the live sky / planet radiance is put there instead.
 */
export const probeFrame = {
  uWorldToShip: { value: new THREE.Matrix4() },
};

export const PROBE_ZONES = {
  cockpit: { center: [0, 2.54, -7.42], min: [-3.0, 1.0, -11.7], max: [3.0, 4.9, -3.2], canopy: true },
  cabin: { center: [0.5, 1.52, 0.25], min: [-3.6, 0.0, -3.4], max: [3.6, 3.1, 5.45], canopy: false },
};

const vec = (v) => `vec3(${v.map((x) => Number(x).toFixed(3)).join(', ')})`;

function chunk(zone) {
  return /* glsl */`
#ifdef USE_ENVMAP
  uniform mat4 uWorldToShip;
  uniform vec3 uProbeSky;
  uniform vec3 uProbePlanet;
  uniform vec3 uProbePlanetDir;
  uniform float uProbePlanetCos;
  varying vec3 vProbeWorld;

  vec3 probeLocalDir(vec3 worldDir) { return normalize(mat3(uWorldToShip) * worldDir); }

  // Ship-space direction from the probe centre to where the ray leaves the box.
  vec3 probeBoxed(vec3 dirShip, out vec3 hit) {
    vec3 lo = ${vec(zone.min)}, hi = ${vec(zone.max)};
    vec3 p = clamp((uWorldToShip * vec4(vProbeWorld, 1.0)).xyz, lo + 0.01, hi - 0.01);
    vec3 wall = mix(lo, hi, step(0.0, dirShip));
    vec3 safe = max(abs(dirShip), vec3(1e-4)) * (step(0.0, dirShip) * 2.0 - 1.0);
    vec3 t = max((wall - p) / safe, vec3(0.0));
    float d = min(t.x, min(t.y, t.z));
    hit = p + dirShip * d;
    return normalize(hit - ${vec(zone.center)});
  }

  // How much of a reflected ray escapes through the glazing to the outside.
  float probeOutside(vec3 fromCentre) {
    ${zone.canopy
    ? 'return smoothstep(-0.34, -0.20, fromCentre.y) * smoothstep(0.40, 0.10, fromCentre.z);'
    : 'return 0.0;'}
  }

  // Sky, and the planet's disc at its true angular size, its limb softened
  // by the lobe width.
  vec3 probeExterior(vec3 dirWorld, float roughness) {
    float toPlanet = dot(dirWorld, uProbePlanetDir);
    float soft = 0.006 + roughness * roughness * 0.5;
    return mix(uProbeSky, uProbePlanet, smoothstep(uProbePlanetCos - soft, uProbePlanetCos + soft, toPlanet));
  }

  vec3 getIBLIrradiance(const in vec3 normal) {
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 worldNormal = transformNormalByInverseViewMatrix(normal, viewMatrix);
      vec4 envMapColor = textureCubeUV(envMap, probeLocalDir(worldNormal), 1.0);
      return PI * envMapColor.rgb * envMapIntensity;
    #else
      return vec3(0.0);
    #endif
  }

  vec3 getIBLRadiance(const in vec3 viewDir, const in vec3 normal, const in float roughness) {
    #ifdef ENVMAP_TYPE_CUBE_UV
      vec3 reflectVec = reflect(-viewDir, normal);
      reflectVec = normalize(mix(reflectVec, normal, pow4(roughness)));
      vec3 worldDir = transformDirectionByInverseViewMatrix(reflectVec, viewMatrix);
      vec3 shipDir = probeLocalDir(worldDir);
      vec3 hit;
      vec3 boxed = probeBoxed(shipDir, hit);
      // Blurry lobes integrate over most of the room; parallax matters less.
      vec3 sampleDir = normalize(mix(boxed, shipDir, roughness * roughness));
      vec3 room = textureCubeUV(envMap, sampleDir, roughness).rgb * envMapIntensity;
      float outside = probeOutside(sampleDir) * (1.0 - roughness * 0.6);
      return room * (1.0 - 0.85 * outside) + probeExterior(worldDir, roughness) * outside;
    #else
      return vec3(0.0);
    #endif
  }

  #ifdef USE_ANISOTROPY
    vec3 getIBLAnisotropyRadiance(const in vec3 viewDir, const in vec3 normal, const in float roughness, const in vec3 bitangent, const in float anisotropy) {
      #ifdef ENVMAP_TYPE_CUBE_UV
        vec3 bentNormal = cross(bitangent, viewDir);
        bentNormal = normalize(cross(bentNormal, bitangent));
        bentNormal = normalize(mix(bentNormal, normal, pow2(pow2(1.0 - anisotropy * (1.0 - roughness)))));
        return getIBLRadiance(viewDir, bentNormal, roughness);
      #else
        return vec3(0.0);
      #endif
    }
  #endif
#endif
`;
}

/** Chain a box-projected probe lookup onto an interior zone material. */
export function applyProbeParallax(material, zoneName) {
  const zone = PROBE_ZONES[zoneName];
  if (!zone || (!material?.isMeshStandardMaterial && !material?.isMeshPhysicalMaterial)) return material;
  if (material.userData.probeParallax) return material;
  const beforeCompile = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey?.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    beforeCompile?.(shader, renderer);
    shader.uniforms.uWorldToShip = probeFrame.uWorldToShip;
    shader.uniforms.uProbeSky = shipAmbient.uShipWinSky;
    shader.uniforms.uProbePlanet = shipAmbient.uShipPlanetColor;
    shader.uniforms.uProbePlanetDir = shipAmbient.uShipPlanetDirWorld;
    shader.uniforms.uProbePlanetCos = shipAmbient.uShipPlanetCos;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vProbeWorld;')
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
  #ifdef USE_ENVMAP
    #ifdef USE_INSTANCING
      vProbeWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
    #else
      vProbeWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
    #endif
  #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <envmap_physical_pars_fragment>', chunk(zone));
  };
  material.customProgramCacheKey = () => `${cacheKey?.() || material.type}|probe-parallax-2-${zoneName}`;
  material.userData.probeParallax = zoneName;
  material.needsUpdate = true;
  return material;
}
