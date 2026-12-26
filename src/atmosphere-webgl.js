import * as THREE from 'three';
import { resolveAtmosphereModel } from './atmosphere-chemistry.js';
import { webgpuPort } from './webgpu/registry.js';

// Fill a finished shell with another air. The mesh keeps its geometry.
export function setShellRecipe(mesh, { profile, densityScale }) {
  const u = mesh.material.uniforms, grow = profile.topRadiusMeters / u.uTopR.value;
  mesh.scale.multiplyScalar(grow);
  u.uShellScale.value *= grow;
  u.uGroundR.value = profile.groundRadiusMeters;
  u.uAtmoR.value = u.uTopR.value = profile.topRadiusMeters;
  u.uTopAltitude.value = profile.topAltitudeMeters;
  u.uRayleighScaleHeight.value = profile.rayleighScaleHeightMeters;
  u.uMieScaleHeight.value = profile.mieScaleHeightMeters;
  u.uOzoneCenter.value = profile.ozoneCenterMeters;
  u.uOzoneHalfWidth.value = profile.ozoneHalfWidthMeters;
  u.uBetaRayleigh.value.fromArray(profile.rayleigh);
  u.uBetaMieScatter.value.fromArray(profile.mie.scattering);
  u.uBetaMieExtinction.value.fromArray(profile.mie.extinction);
  u.uBetaOzone.value.fromArray(profile.ozoneAbsorption);
  u.uMieAsymmetry.value = profile.mie.asymmetry ?? 0.8;
  u.uDensityScale.value = densityScale;
  u.uLevelPath.value = profile.levelPath;
}

export function makeAtmosphereMaterialWebGL(color, density, groundR, atmoR, profileState = null) {
  const resolved = profileState || resolveAtmosphereModel({
    R: groundR,
    atmoDensity: density,
    type: 'lush',
  });
  const { profile, densityScale } = resolved;
  const effectiveAtmoR = profileState ? profile.topRadiusMeters : Math.min(atmoR, profile.topRadiusMeters);
  const fadeDensity = profileState ? 1 : clamp(Number(density) || 1, 0, 2);

  const material = new THREE.ShaderMaterial({
    name: 'Atmosphere physical shell',
    uniforms: {
      atmoColor: { value: color instanceof THREE.Color ? color.clone() : new THREE.Color(color || 0x69b4ff) },
      // Multiplicative appear/fade envelope (0..1); physical density lives in uDensityScale.
      density: { value: fadeDensity },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },   // planet-local, set by the system
      uStellarDirections0: { value: new THREE.Vector3(0, 1, 0) },
      uStellarRadiance0: { value: new THREE.Color(1, 1, 1) },
      uStarIrradiance0: { value: 1 },
      uStellarDirections1: { value: new THREE.Vector3(0, 1, 0) },
      uStellarRadiance1: { value: new THREE.Color(1, 1, 1) },
      uStarIrradiance1: { value: 0 },
      uEclipseEnabled: { value: 0 },
      uEclipseCenter: { value: new THREE.Vector3() },
      uEclipseRadius: { value: 1 },
      uEclipseStarAngle: { value: 0 },
      uCameraLocal: { value: new THREE.Vector3() },
      uShellScale: { value: 1 },
      uGroundR: { value: profile.groundRadiusMeters },
      uAtmoR: { value: effectiveAtmoR },
      uTopR: { value: profile.topRadiusMeters },
      uTopAltitude: { value: profile.topAltitudeMeters },
      uRayleighScaleHeight: { value: profile.rayleighScaleHeightMeters },
      uMieScaleHeight: { value: profile.mieScaleHeightMeters },
      uOzoneCenter: { value: profile.ozoneCenterMeters },
      uOzoneHalfWidth: { value: profile.ozoneHalfWidthMeters },
      uBetaRayleigh: { value: new THREE.Vector3().fromArray(profile.rayleigh) },
      uBetaMieScatter: { value: new THREE.Vector3().fromArray(profile.mie.scattering) },
      uBetaMieExtinction: { value: new THREE.Vector3().fromArray(profile.mie.extinction) },
      uBetaOzone: { value: new THREE.Vector3().fromArray(profile.ozoneAbsorption) },
      uMieAsymmetry: { value: profile.mie.asymmetry ?? 0.8 },
      uDensityScale: { value: densityScale },
      uLevelPath: { value: profile.levelPath },
      uRadianceScale: { value: 3.2 },
      tSceneDepth: { value: null },
      uDepthReady: { value: 0 },
      uCameraFar: { value: 1.2e11 },
      uVolumeSize: { value: new THREE.Vector2(1, 1) },
      uCamProx: { value: 1 },
    },
    side: THREE.FrontSide,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
  });
  webgpuPort('atmosphere-shell')?.(material);
  return material;
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}
