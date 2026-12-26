// Full-screen General Relativistic Black Hole & Gravitational Lensing pass.
//
// Active ONLY when a BlackHole compact object is visible in the current scene
// (or wormhole destination view); completely disabled (0 GPU cost) across all
// ordinary planetary systems.
//
// Runs in linear HDR after participating media and before PortalCompositePass,
// ForegroundPass (ship hull & cockpit), TemporalAA, UnrealBloomPass and tonemap.
// The sky behind is bent round the hole and the disc is drawn in front of it.

import * as THREE from 'three';


export const BlackHolePassShader = {
  uniforms: {
    tBase: { value: null },
    tSceneDepth: { value: null },
    uHasDepth: { value: 0 },
    uInvProjection: { value: new THREE.Matrix4() },
    uProjection: { value: new THREE.Matrix4() },
    uCameraWorld: { value: new THREE.Matrix4() },
    uWorldToViewRot: { value: new THREE.Matrix3() },
    uCameraFar: { value: 1e11 },
    uTime: { value: 0 },
    uBhCenter: { value: new THREE.Vector3() },
    uRs: { value: 1.5e6 },
    uOuter: { value: 3.5e7 },
    uSpin: { value: 0.78 },
    uTempK: { value: 5600 },
    uIntensity: { value: 1.0 },
    uFovRad: { value: 1.08 },
    uViewportHeight: { value: 1080 },
    uDiscRight: { value: new THREE.Vector3(1, 0, 0) },
    uDiscNormal: { value: new THREE.Vector3(0, 1, 0) },
    uDiscForward: { value: new THREE.Vector3(0, 0, 1) },
  },
};

