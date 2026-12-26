// Per-pixel portal composite for the main view.
//
// The far side of a portal is rendered by a second instance of the production
// pipeline from the mapped camera (portal-view.js), at the same resolution and
// with the same passes. This pass decides per pixel what the eye sees where a
// view ray meets the portal, against the scene's logarithmic depth, with no
// portal mesh to be clipped by the near plane.
//
// Two shapes share it:
//   sphere - a wormhole mouth. From outside it is a lens: the departure sky
//            around it is bent by the point-lens relation (β = θ − θE²/θ),
//            which wraps the sky behind it into an Einstein ring, and the
//            destination inside is seen through the throat as a compressed,
//            wide-angle image. Crossing it is a short ride through the throat
//            (the conduit), not a flat boundary sweeping past.
//   plane  - a fold seam (doors, gates): the opening is a shaped plane.

import * as THREE from 'three';

export const PORTAL_HARMONICS = 4;

export const PortalCompositeShader = {
  uniforms: {
    tBase: { value: null },
    tSceneDepth: { value: null },
    tPortal: { value: null },
    uPortalReady: { value: 0 },
    uEyeAcross: { value: 0 },
    uInvProjection: { value: new THREE.Matrix4() },
    uCameraWorld: { value: new THREE.Matrix4() },
    uCameraFar: { value: 1 },
    uAspect: { value: 1 },
    uShape: { value: 1 },
    uCenter: { value: new THREE.Vector3() },
    uRight: { value: new THREE.Vector3(1, 0, 0) },
    uUp: { value: new THREE.Vector3(0, 1, 0) },
    uNormal: { value: new THREE.Vector3(0, 0, 1) },
    uHalf: { value: new THREE.Vector2(1, 1) },
    uRadius: { value: 1 },
    uOpen: { value: new THREE.Vector2(0, 0) },
    uCenterUv: { value: new THREE.Vector2(0.5, 0.5) },
    uScreenRadius: { value: 0.1 },
    uTime: { value: 0 },
    uHarmK: { value: new THREE.Vector4(3, 5, 7, 11) },
    uHarmA: { value: new THREE.Vector4(0.06, 0.035, 0.02, 0.012) },
    uHarmP: { value: new THREE.Vector4(0.7, 2.1, 4.0, 1.3) },
    uHarmS: { value: new THREE.Vector4(0.12, -0.2, 0.3, 0.5) },
    uLiving: { value: 1 },
    uCleft: { value: 0 },
    uRimWidth: { value: 0.006 },
    uRimColor: { value: new THREE.Color(0.78, 0.9, 1.0) },
    uRimIntensity: { value: 6 },
    uLensing: { value: 0.05 },
    uLensWidth: { value: 0.18 },
    uTension: { value: 0 },
    uFlash: { value: 0 },
    uFarLight: { value: new THREE.Color(1, 1, 1) },
  },
};

