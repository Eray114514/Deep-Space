import * as THREE from 'three';

// Optical distortion of the lit world, before the foreground ship and
// the 3D warp medium. Mirrored by webgpu/post/transit/transit-wgsl.js.
export const TransitShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAspect: { value: 1 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uBlur: { value: 0 },
    uFold: { value: 0 },
    uShockR: { value: 0 },
    uShockAmp: { value: 0 },
    uFlash: { value: 0 },
    uEcho: { value: new THREE.Vector2() },
    uColorA: { value: new THREE.Color(1, 0.92, 0.82) },
    uColorB: { value: new THREE.Color(0.75, 0.85, 1) },
    uColorMix: { value: 0 },
  },
};
