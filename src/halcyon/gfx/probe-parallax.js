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
  };
  material.customProgramCacheKey = () => `${cacheKey?.() || material.type}|probe-parallax-4-${zoneName}`;
  material.userData.probeParallax = zoneName;
  material.needsUpdate = true;
  return material;
}
