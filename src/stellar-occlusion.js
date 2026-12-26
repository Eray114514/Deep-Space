import * as THREE from 'three';

export const MAX_STELLAR_OCCLUDERS = 16;

// Select for the whole optical/cloud envelope and BOTH stars, never the camera.
// Exceeding the explicit shader capacity is an error, not silent loss of moons.
// Seen from orbit the edge of a moon's shadow is drawn wider than its star makes it. That of
// a moon close by would be cut out of the day side with scissors, and two stars would lay two
// such pieces over each other. On the ground, where one sees the disc being covered, it is as
// wide as it should be. planet.shadeSoft: how much of that there is, 0 to 1.
export const SOFT_SHADE = 0.42;
export function softShadeAngle(planet, center, radius) {
  if (!planet.shadeSoft) return 0;
  const near = Math.max(radius, center.length() - planet.R);
  return planet.shadeSoft * SOFT_SHADE * Math.asin(Math.min(0.9, radius / near));
}

const _offset = new THREE.Vector3(), _direction = new THREE.Vector3(), _across = new THREE.Vector3();
export function selectStellarOccluders(planet, bodies, stars) {
  const envelope = Math.max(planet.R + 120000, planet.volCloudBand?.rOut || 0);
  const selected = [];
  for (const body of bodies) {
    if (body === planet) continue;
    const offset = _offset.copy(body.posUniv).sub(planet.posUniv);
    const relevant = stars.some((star) => {
      const direction = _direction.copy(star.positionUniv).sub(planet.posUniv);
      const distance = direction.length();
      direction.multiplyScalar(1 / distance);
      const along = offset.dot(direction);
      if (along + envelope + body.R <= 0 || along - envelope - body.R >= distance) return false;
      const perpendicular = _across.copy(offset).addScaledVector(direction, -along).length();
      return perpendicular <= envelope + body.R * (1 + SOFT_SHADE * (planet.shadeSoft || 0)) + Math.max(0, along) * star.spec.radiusRender / distance;
    });
    if (relevant) selected.push({ centerLocal: planet.worldOffsetToLocal(offset, new THREE.Vector3()), radius: body.R });
  }
  if (selected.length > MAX_STELLAR_OCCLUDERS) throw Error('Stellar occluder capacity exceeded');
  return selected;
}

export function stellarOcclusionUniforms() {
  return {
    uLocalStarCount: { value: 0 },
    uLocalStars: { value: [new THREE.Vector4(), new THREE.Vector4()] },
    uLocalOccluderCount: { value: 0 },
    uLocalOccluders: { value: Array.from({ length: MAX_STELLAR_OCCLUDERS }, () => new THREE.Vector4()) },
  };
}

// Select only material topology; no uniform allocation or optical state upload.
export function selectStellarOcclusionVariant(material, planet) {
  if (!material) return false;
  const union = (planet.stellarOccluders?.length || 0) > 1 ? 1 : 0;
  material.defines ||= {};
  if (material.defines.STELLAR_UNION_OCCLUSION === union) return false;
  material.defines.STELLAR_UNION_OCCLUSION = union;
  material.needsUpdate = true;
  return true;
}

export function bindStellarOcclusion(uniforms, planet, material = null) {
  if (!uniforms?.uLocalStarCount) return;
  const sources = planet.stellarLightField?.sources || [], blockers = planet.stellarOccluders || [];
  const soft = blockers.length ? Math.sin(softShadeAngle(planet, blockers[0].centerLocal, blockers[0].radius)) : 0;
  uniforms.uLocalStarCount.value = Math.min(2, sources.length);
  for (let i = 0; i < 2; i++) {
    const source = sources[i];
    const direction = source?.localDirection || planet.sunDirLocal;
    const distance = source?.distance || 1e12;
    uniforms.uLocalStars.value[i].set(direction.x * distance, direction.y * distance, direction.z * distance,
      Math.max(source?.radius || 0, distance * soft));
  }
  uniforms.uLocalOccluderCount.value = blockers.length;
  blockers.forEach((b, i) => uniforms.uLocalOccluders.value[i].set(b.centerLocal.x, b.centerLocal.y, b.centerLocal.z, b.radius));
  selectStellarOcclusionVariant(material, planet);
}

