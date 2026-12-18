// WebGPU port of src/atmosphere-pass-webgl.js.
// Reuses existing optical-depth LUT generation, atmosphere chemistry profile,
// uniforms factory, and stellar occlusion binding; swaps rendering to WgslPass.
import * as THREE from 'three';
import { atmosphereUniforms } from '../../../atmosphere-uniforms.js';
import { bindStellarOcclusion } from '../../../stellar-occlusion.js';
import {
  atmosphereRenderProfile,
  makeLutTexture, opticalDepthCacheKey, prewarmOpticalDepth,
} from '../../../atmosphere-pass-webgl.js';
import { WgslPass } from '../wgsl-pass.js';
import { surfaceLightingLayout } from '../cloud/cloud-field-wgsl.js';
import {
  atmospherePassWGSL,
  atmospherePassUniformLayout,
  atmospherePassTextures,
} from './atmosphere-wgsl.js';
import {
  createMultipleScatteringLutWebGPU,
  disposeMultipleScatteringBakeCache,
} from './atmosphere-multiple-scattering.js';

const surfaceInputs = [...surfaceLightingLayout.map(([name]) => name), 'tShadow', 'uSurfaceTex'];

const LUT_CACHE_LIMIT = 4;

const _cameraOffset = new THREE.Vector3();
const _eyeOffset = new THREE.Vector3();
const _localCamera = new THREE.Vector3();
const _rotation = new THREE.Matrix4();

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// Local weather cannot describe a whole visible hemisphere from orbit.
// Limit it to the full-resolution depth pass. The reduced cloud history
// uses its own representative depth, which diverges at ridgelines.
export function boundaryAerosol(planet, altitude) {
  if (planet.liquid !== 'water' && planet.liquid !== 'toxic') return 0;
  const layer = 1 - THREE.MathUtils.smoothstep(altitude, 6500, 24000);
  return layer * (1.35 + (planet.surfaceAerosol ?? 0.9));
}

function groundAlbedo(planet) {
  const palette = planet?.palU;
  if (!palette) return new THREE.Color(0.18, 0.2, 0.16);
  const average = (colors, count) => {
    const result = new THREE.Color(0, 0, 0);
    const total = Math.max(1, Math.min(colors?.length || 0, Math.round(count || 0)));
    for (let index = 0; index < total; index++) {
      result.add(colors?.[index] || new THREE.Color(0.18, 0.2, 0.16));
    }
    return result.multiplyScalar(1 / total);
  };
  const land = average(palette.landC, palette.landN);
  const combined = !palette.hasSea
    ? land
    : land.multiplyScalar(0.42).add(average(palette.seaC, palette.seaN).multiplyScalar(0.58));
  combined.r = clamp(combined.r, 0.04, 0.42);
  combined.g = clamp(combined.g, 0.04, 0.44);
  combined.b = clamp(combined.b, 0.04, 0.46);
  return combined;
}

export class AtmospherePassWebGPU {
  constructor(renderer, camera, { useLogDepth = false, format = null } = {}) {
    this.renderer = renderer;
    this.camera = camera;
    this.useLogDepth = Boolean(useLogDepth);
    this.activePlanet = null;
    this.profileState = null;
    this.lutTexture = null;
    this.activeCache = null;
    this.profileCache = new Map();
    this.visualEnabled = true;
    this.enabled = true;
    this.sceneDepthTexture = null;

    this.uniforms = {
      ...atmosphereUniforms(camera || undefined),
      tAo: { value: null },
      uShadowTint: { value: new THREE.Color() },
      uAoStrength: { value: 0 },
      uBoundaryLayer: { value: 0 },
      tBase: { value: null },
      tSceneDepth: { value: null },
    };
    // Alias `.material.uniforms` so downstream passes (e.g. LiteCloudPassWebGPU)
    // can share the exact same uniform objects as in WebGL.
    this.material = { uniforms: this.uniforms };

    this.pass = new WgslPass(renderer, {
      label: 'AtmospherePassWebGPU',
      code: atmospherePassWGSL,
      uniforms: Object.create(this.uniforms),
      layout: atmospherePassUniformLayout,
      textures: atmospherePassTextures,
      format,
      constants: () => ({
        USE_LOG_DEPTH: this.useLogDepth ? 1 : 0,
        STELLAR_UNION_OCCLUSION: this.uniforms.uLocalOccluderCount.value > 1 ? 1 : 0,
      }),
    });
  }

  async checkCompilation() {
    return this.pass.checkCompilation();
  }

  prewarmPlanetProfileAsync(planet, options) {
    return prewarmOpticalDepth(this, planet, options);
  }

  setActivePlanet(planet, nav) {
    if (this.activePlanet === planet && planet) {
      this.updatePlanetUniforms(planet, nav);
      return;
    }
    if (this.activePlanet?.atmoMesh) this.activePlanet.atmoMesh.visible = true;
    if (this.activePlanet) this.activePlanet.atmosphereTransportUniforms = null;
    this.activePlanet = planet?.atmoMesh ? planet : null;
    this.uniforms.uEnabled.value = this.activePlanet && this.visualEnabled ? 1 : 0;
    if (!this.activePlanet) {
      this.activeCache = null;
      this.uniforms.uBoundaryLayer.value = 0;
      this.lutTexture = null;
      this.profileState = null;
      this.uniforms.tOpticalDepth.value = null;
      this.uniforms.tMultipleScattering.value = null;
      this.uniforms.uMultipleEnabled.value = 0;
      return;
    }
    this.activePlanet.atmoMesh.visible = false;
    this.profileState = atmosphereRenderProfile(this.activePlanet);
    const cacheKey = opticalDepthCacheKey(this.profileState.profile);
    const multipleKey = JSON.stringify([
      this.profileState.profile.rayleigh,
      this.profileState.profile.mie.scattering,
      this.profileState.profile.mie.extinction,
      this.profileState.profile.mie.asymmetry,
      this.profileState.profile.ozoneAbsorption,
      this.profileState.densityScale,
      groundAlbedo(this.activePlanet).toArray(),
    ]);
    let cached = this.profileCache.get(cacheKey);
    if (!cached) {
      cached = { texture: makeLutTexture(this.profileState.profile) };
    }
    if (cached.multipleKey !== multipleKey) {
      cached.multiple?.dispose();
      cached.multiple = null;
      cached.multipleKey = multipleKey;
    }
    this.profileCache.delete(cacheKey);
    this.profileCache.set(cacheKey, cached);
    if (this.profileCache.size > LUT_CACHE_LIMIT) {
      const oldest = this.profileCache.keys().next().value;
      this.profileCache.get(oldest).texture.dispose();
      this.profileCache.get(oldest).multiple?.dispose();
      this.profileCache.delete(oldest);
    }
    this.lutTexture = cached.texture;
    this.activeCache = cached;
    this.uniforms.tMultipleScattering.value = cached.multiple?.texture || null;
    this.uniforms.uMultipleEnabled.value = cached.multiple ? 1 : 0;
    this.uniforms.tOpticalDepth.value = this.lutTexture;
    const { profile, densityScale } = this.profileState;
    const u = this.uniforms;
    u.uGroundR.value = profile.groundRadiusMeters;
    u.uTopR.value = profile.topRadiusMeters;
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
    u.uGroundAlbedo.value.copy(groundAlbedo(this.activePlanet));
    this.updatePlanetUniforms(this.activePlanet, nav);
  }

  setVisualEnabled(enabled) {
    this.visualEnabled = Boolean(enabled);
    this.uniforms.uEnabled.value = this.activePlanet && this.visualEnabled ? 1 : 0;
  }

  updatePlanetUniforms(planet, nav) {
    if (!planet) return;
    const u = this.uniforms;
    planet.atmosphereTransportUniforms = u;
    _cameraOffset.copy(nav || planet.posUniv).sub(planet.posUniv);
    this.camera.updateWorldMatrix(true, false);
    _cameraOffset.add(_eyeOffset.setFromMatrixPosition(this.camera.matrixWorld));
    planet.worldOffsetToLocal?.(_cameraOffset, _localCamera);
    u.uCameraLocal.value.copy(_localCamera);
    u.uBoundaryLayer.value = boundaryAerosol(planet, _localCamera.length() - planet.R);
    _rotation.makeRotationFromQuaternion(planet._invFrame);
    u.uWorldToLocal.value.copy(_rotation);
    u.uRadianceScale.value = planet.stellarLightField?.radianceScale ?? 3.2;
    const sources = planet.stellarLightField?.sources || [];
    const primary = sources[0] || null;
    const secondary = sources[1] || null;
    u.uSunDirection0.value.copy(primary?.localDirection || planet.sunDirLocal);
    u.uSunColor0.value.copy(primary?.colorValue || new THREE.Color(1, 1, 1));
    u.uSunEnergy0.value = primary?.irradianceFraction ?? 1;
    u.uSunDirection1.value.copy(secondary?.localDirection || planet.sunDirLocal);
    u.uSunColor1.value.copy(secondary?.colorValue || new THREE.Color(1, 1, 1));
    u.uSunEnergy1.value = secondary?.irradianceFraction ?? 0;
    bindStellarOcclusion(u, planet, null);
    const eclipse = planet.eclipseOccluder;
    u.uEclipseEnabled.value = eclipse ? 1 : 0;
    if (eclipse) {
      u.uEclipseCenter.value.copy(eclipse.centerLocal);
      u.uEclipseRadius.value = eclipse.radius;
      u.uEclipseStarAngle.value = eclipse.starAngularRadius;
    }
  }

  setLightingFrame(lightingFrame, { sunShadowPreTransmitted = false } = {}) {
    const u = this.uniforms;
    if (!lightingFrame) {
      u.uMoonEnergy.value = 0;
      u.uNightSkyEnergy.value = 0;
      u.uSunShadowPreTransmitted.value = 0;
      return;
    }
    u.uMoonDirection.value.copy(lightingFrame.moonDirectionLocal).normalize();
    u.uMoonColor.value.copy(lightingFrame.moonColor);
    const nearSurface = clamp((lightingFrame.proximity - 0.50) / 0.45, 0, 1);
    u.uMoonEnergy.value = lightingFrame.moonIntensity * (0.28 + 0.72 * nearSurface) * 0.55;
    u.uNightSkyEnergy.value = 0.08 + 0.16 * nearSurface;
    u.uSunShadowPreTransmitted.value = sunShadowPreTransmitted ? 1 : 0;
  }

  prepareTransport(renderer = this.renderer, profiler = null) {
    if (!this.activePlanet || !this.activeCache) return;
    const u = this.uniforms;
    if (!this.activeCache.multiple) {
      const bake = () => createMultipleScatteringLutWebGPU(renderer, u);
      this.activeCache.multiple = profiler ? profiler.run('air-transport', bake) : bake();
    }
    u.tMultipleScattering.value = this.activeCache.multiple.texture;
    u.uMultipleEnabled.value = 1;
  }

  // Accepts either render(readBuffer, writeBuffer) or EffectComposer-style
  // render(renderer, writeBuffer, readBuffer).
  render(arg0, arg1 = null, arg2 = null, encoder = null, surface = null, ao = null) {
    let readBuffer;
    let writeBuffer;
    if (arg0 === this.renderer) {
      writeBuffer = arg1;
      readBuffer = arg2;
    } else {
      readBuffer = arg0;
      writeBuffer = arg1;
    }
    this.prepareTransport(this.renderer);
    const u = this.uniforms;
    if (readBuffer) {
      if (readBuffer.texture) u.tBase.value = readBuffer.texture;
      if (readBuffer.depthTexture) u.tSceneDepth.value = readBuffer.depthTexture;
      this.sceneDepthTexture = readBuffer.depthTexture || this.sceneDepthTexture;
    }
    if (this.camera) {
      u.uCameraFar.value = this.camera.far;
      this.camera.updateWorldMatrix(false, false, true);
      u.uInvProjection.value.copy(this.camera.projectionMatrixInverse);
      u.uCameraWorld.value.copy(this.camera.matrixWorld);
    }
    u.tAo.value = ao?.tAo.value ?? u.tBase.value;
    u.uAoStrength.value = ao?.uAoStrength.value ?? 0;
    if (ao) u.uShadowTint.value.copy(ao.uShadowTint.value);
    for (const key of surfaceInputs) this.pass.uniforms[key] = surface?.[key];
    this.pass.render(writeBuffer, { encoder });
  }

  dispose() {
    if (this.activePlanet?.atmoMesh) this.activePlanet.atmoMesh.visible = true;
    for (const cached of this.profileCache.values()) {
      cached.texture.dispose();
      cached.multiple?.dispose();
    }
    this.profileCache.clear();
    disposeMultipleScatteringBakeCache(this.renderer);
    this.lutTexture = null;
    this.profileState = null;
    if (this.activePlanet) this.activePlanet.atmosphereTransportUniforms = null;
    this.activePlanet = null;
    this.activeCache = null;
    this.uniforms.tOpticalDepth.value = null;
    this.uniforms.tMultipleScattering.value = null;
    this.uniforms.uMultipleEnabled.value = 0;
    this.uniforms.uEnabled.value = 0;
    this.sceneDepthTexture = null;
    this.pass.dispose();
  }
}
