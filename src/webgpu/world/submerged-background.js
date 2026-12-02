import * as THREE from 'three';

// Coarse terrain and water are independently triangulated. A grazing ray
// can miss both meshes while their replacement chunks stream in. At the
// distance where three's exponential fog is opaque, only its colour can
// reach the eye, even when there is no triangle to run the fog shader.
export function makeSubmergedBackground() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const material = new THREE.ShaderMaterial();
  material.name = 'submerged-background';
  material.userData.wgslWorld = {
    firstDrawRequired: true,
    phase: 'opaque',
    castShadow: false,
    code: /* wgsl */`
      @vertex fn vs(@location(0) position: vec3f) -> @builtin(position) vec4f {
        // 1 - exp(-density^2 * depth^2) rounds to 1 in f32 at 2^-25.
        let depth = sqrt(25.0 * log(2.0)) / lights.fogDensity;
        let clip = frame.projectionMatrix * vec4f(0.0, 0.0, -depth, 1.0);
        return vec4f(position.xy, clip.z / clip.w, 1.0);
      }
      @fragment fn fs() -> @location(0) vec4f { return vec4f(lights.fogColor, 1.0); }
    `,
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = material.name;
  mesh.frustumCulled = false;
  mesh.visible = false;
  return mesh;
}
