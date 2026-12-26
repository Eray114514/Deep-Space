// Starflow: the real catalogue and backdrop stars, drawn as capsules that can
// stretch along the direction of travel. At rest every capsule degenerates to
// the exact round point the old THREE.Points sprites drew. During a pulse or a
// warp the head of each capsule is the star's relativistically aberrated
// direction and the tail is the same star at a higher β, so stars gather
// toward the vanishing point and streak outward from it - the sky itself
// becomes the jump-to-lightspeed effect, not a screen overlay of lines.

import * as THREE from 'three';

// One set of uniform objects shared by every starflow material, so the game
// loop sets transit state once per frame.
export const starflowUniforms = {
  uFlowAxis: { value: new THREE.Vector3(0, 0, -1) }, // view-space travel direction
  uStreak: { value: 0 },
  uAberr: { value: 0 },
  uDoppler: { value: 0 },
  uTravel: { value: new THREE.Vector3() }, // view-space metres covered while the shutter is open
  uSky: { value: 1 }, // fades the real sky while the warp conduit carries the motion
  uViewport: { value: new THREE.Vector2(1920, 1080) }, // drawing-buffer pixels
};

export function setStarflowViewport(width, height) {
  starflowUniforms.uViewport.value.set(Math.max(1, width), Math.max(1, height));
}

// Converts a point cloud's attributes into an instanced capsule geometry.
// `attributes` maps the source attribute names to instanced copies.
export function buildStarflowGeometry(positions, attributes) {
  const geometry = new THREE.InstancedBufferGeometry();
  // corner.x: 0 tail .. 1 head, corner.y: -1 .. 1 across
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0,
  ], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('aStar', new THREE.InstancedBufferAttribute(positions, 3));
  for (const [name, { array, itemSize }] of Object.entries(attributes)) {
    geometry.setAttribute(name, new THREE.InstancedBufferAttribute(array, itemSize));
  }
  geometry.instanceCount = positions.length / 3;
  return geometry;
}

// Shared vertex-shader core. `starSize` (pixels) and `starView` (view-space
// position) must be declared by the caller before `starflowVertex()`.


// Catalogue stars: apparent size and brightness fall off with true distance.
export function makeStarflowStarMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...starflowUniforms,
      uDim: { value: 0 },
      uPixelRatio: { value: Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, 2) },
      uProj: { value: 600 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

// Galactic backdrop: fixed pixel sizes and per-star alpha.
export function makeStarflowBackdropMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...starflowUniforms,
      uDim: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
