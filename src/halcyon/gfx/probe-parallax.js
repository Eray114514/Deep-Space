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
  // Keep three's lobe directions and anisotropy helpers. In r188 the
  // latter are also used by lights_fragment_begin outside USE_ENVMAP.
  const physical = THREE.ShaderChunk.envmap_physical_pars_fragment
    .replace('envMapRotation * worldNormal', 'probeCubeDir(probeLocalDir(worldNormal))')
    .replace(/vec4 envMapColor = textureLod\( envMap, envMapRotation \* (reflectVec|retroVec), roughnessToMip\( roughness \) \);\s*return envMapColor.rgb \* envMapIntensity;/g,
      'return probeRadiance($1, roughness);');
  if (!physical.includes('probeRadiance(reflectVec') || physical.includes('envMapRotation')) {
    throw new Error('HALCYON probe lookup no longer matches the physical environment shader');
  }
  return /* glsl */`
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  uniform mat4 uWorldToShip;
  uniform float uProbeCubeX;
  uniform vec3 uProbeSky;
  uniform vec3 uProbePlanet;
  uniform vec3 uProbePlanetDir;
  uniform float uProbePlanetCos;
  varying vec3 vProbeWorld;

  vec3 probeLocalDir(vec3 worldDir) { return normalize(mat3(uWorldToShip) * worldDir); }
  // Keep the ray and wall hit in ship space. Only the texture address
  // depends on whether this cube came from files or a WebGL render target.
  vec3 probeCubeDir(vec3 dir) { return vec3(dir.x * uProbeCubeX, dir.yz); }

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

  vec3 probeRadiance(vec3 worldDir, float roughness) {
    vec3 shipDir = probeLocalDir(worldDir);
    vec3 hit;
    vec3 boxed = probeBoxed(shipDir, hit);
    // Blurry lobes integrate over most of the room; parallax matters less.
    vec3 sampleDir = normalize(mix(boxed, shipDir, roughness * roughness));
    vec3 room = textureLod(envMap, probeCubeDir(sampleDir), roughnessToMip(roughness)).rgb * envMapIntensity;
    float outside = probeOutside(sampleDir) * (1.0 - roughness * 0.6);
    #ifdef SHIP_WINDOW_VIEW
      outside *= SHIP_WINDOW_VIEW;
    #endif
    return room * (1.0 - 0.85 * outside) + probeExterior(worldDir, roughness) * outside;
  }
#endif
${physical}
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
    const env = shader.uniforms.envMap;
    shader.uniforms.uProbeCubeX = { get value() {
      const map = env?.value ?? material.envMap;
      return map?.isCubeTexture && !map.isRenderTargetTexture ? -1 : 1;
    } };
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
  material.customProgramCacheKey = () => `${cacheKey?.() || material.type}|probe-parallax-4-${zoneName}`;
  material.userData.probeParallax = zoneName;
  material.needsUpdate = true;
  return material;
}
