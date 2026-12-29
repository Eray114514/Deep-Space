// WebGPU port of src/atmosphere-pass-webgl.js.
// Reuses existing optical-depth LUT generation, atmosphere chemistry profile,
// uniforms factory, and stellar occlusion binding; swaps rendering to WgslPass.
import * as THREE from 'three';
import { atmosphereUniforms } from '../../../atmosphere-uniforms.js';
import { bindStellarOcclusion } from '../../../stellar-occlusion.js';
import {
  aerosolLoad, atmosphereRenderProfile, clearAir, floorAlbedo, groundAlbedo,
  makeLutTexture, opticalDepthCacheKey, prewarmOpticalDepth,
} from '../../../atmosphere-pass-webgl.js';
import { openSky } from '../../../atmosphere-sky-light.js';
import { WgslPass } from '../wgsl-pass.js';
import { bindSurfaceLight } from '../common/surface-light.js';
import { bindHaze, hazeUniforms } from '../common/haze-in-air.js';
import { landSkyUniforms } from '../../world/land-sky.js';
import { LOOK } from '../common/look.js';
import { chartedLightingLayout } from '../cloud/cloud-field-wgsl.js';
import {
  atmospherePassWGSL,
  atmospherePassUniformLayout,
  atmospherePassTextures,
} from './atmosphere-wgsl.js';
import {
  createMultipleScatteringLutWebGPU,
  disposeMultipleScatteringBakeCache,
} from './atmosphere-multiple-scattering.js';
import { SKY_LIGHT_GRID } from './atmosphere-transport-wgsl.js';
import { AtmosphereLut } from './atmosphere-lut.js';

const surfaceInputs = [...chartedLightingLayout.map(([name]) => name), 'tShade', 'uSurfaceTex'];

const LUT_CACHE_LIMIT = 4;
const { smoothstep } = THREE.MathUtils;

const _cameraOffset = new THREE.Vector3();
const _eyeOffset = new THREE.Vector3();
const _localCamera = new THREE.Vector3();
const _rotation = new THREE.Matrix4();
const _gaze = new THREE.Vector3();

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export class AtmospherePassWebGPU {
  constructor(renderer, camera, { useLogDepth = false, format = null, airSamples = 1 } = {}) {
    this.renderer = renderer;
    this.camera = camera;
    this.useLogDepth = Boolean(useLogDepth);
    this.airSamples = airSamples;
    this.activePlanet = null;
    this.profileState = null;
    this.lutTexture = null;
    this.activeCache = null;
    this.profileCache = new Map();
    this.visualEnabled = true;
    this.enabled = true;
    this.sceneDepthTexture = null;
    this.lightingFrame = null;
    this.openSky = undefined;
    this.sunMaps = null;   // the world's shadow maps (world-shadow.js)

    this.uniforms = {
      ...atmosphereUniforms(camera || undefined),
      tSkyLight: { value: null },
      tAo: { value: null },
      tSurface: { value: null },
      tSurfaceDepth: { value: null },
      lights: { value: null },
      ...landSkyUniforms(),
      ...hazeUniforms(),
      uShadowTint: { value: new THREE.Color() },
      uAoStrength: { value: 0 },
      uWhiten: { value: 0 },
      tLand: { value: null },
      uLandMatrix: { value: new THREE.Matrix4() },
      uLandLayer: { value: 0 },
      uLandBias: { value: 0 },
      uLandShade: { value: 0 },
      uLandPhase: { value: 0 },
      // Haze the sea adds to these coefficients. The weather is in them now.
      uBoundaryLayer: { value: 0 },
      uSkyRight: { value: new THREE.Vector3(1, 0, 0) },
      uSkyHorizon: { value: 0 },
      uSkyUp: { value: new THREE.Vector3(0, 1, 0) },
      uAirFrustumMax: { value: 0 },
      uAirClearTo: { value: 0 },
      uSkyForward: { value: new THREE.Vector3(0, 0, 1) },
      uAirLutOn: { value: 0 },
      uAirHillOn: { value: 0 },
      tAirSky: { value: null },
      tAirFrustum: { value: null },
      tHillAir: { value: null },
      tBase: { value: null },
      tSceneDepth: { value: null },
    };
    this.lutEnabled = true;
    this.lut = new AtmosphereLut(renderer, { useLogDepth: this.useLogDepth });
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
        ...(this.airSamples !== 1 ? { AIR_SAMPLE_SHARE: this.airSamples } : {}),
        STELLAR_UNION_OCCLUSION: this.uniforms.uLocalOccluderCount.value > 1 ? 1 : 0,
      }),
    });
  }

  async checkCompilation() {
    const err = await this.pass.checkCompilation();
    await this.lut.checkCompilation();
    return err;
  }

  prewarm() { return Promise.all([this.pass.prewarmAsync('rgba16float'), this.lut.prewarm()]); }

  prewarmPlanetProfileAsync(planet, options) {
    return prewarmOpticalDepth(this, planet, options);
  }

  setActivePlanet(planet, nav) {
    if (this.activePlanet === planet && planet) {
      this.updatePlanetUniforms(planet, nav);
      return;
    }
    // Do not lend the previous body's frustum while transport is being prepared.
    this.uniforms.uAirClearTo.value = this.uniforms.uAirFrustumMax.value = 0;
    this.uniforms.uAirLutOn.value = 0;
    if (this.activePlanet?.atmoMesh) this.activePlanet.atmoMesh.visible = true;
    if (this.activePlanet) this.activePlanet.atmosphereTransportUniforms = null;
    this.activePlanet = planet?.atmoMesh ? planet : null;
    this.uniforms.uEnabled.value = this.activePlanet && this.visualEnabled ? 1 : 0;
    if (!this.activePlanet) {
      this.activeCache = null;
      this.lutTexture = null;
      this.profileState = null;
      this.uniforms.tOpticalDepth.value = null;
      this.uniforms.tMultipleScattering.value = null;
      this.uniforms.tSkyLight.value = null;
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
      floorAlbedo(this.activePlanet).toArray(),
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
    this.uniforms.tSkyLight.value = cached.multiple?.skyLight || null;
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
    u.uBetaOzone.value.fromArray(profile.ozoneAbsorption);
    u.uMieAsymmetry.value = profile.mie.asymmetry ?? 0.8;
    u.uNeedles.value = this.activePlanet.type === 'ice' ? 1 : 0;
    u.uDensityScale.value = densityScale;
    u.uLevelPath.value = profile.levelPath;
    u.uGroundAlbedo.value.copy(groundAlbedo(this.activePlanet));
    this.updatePlanetUniforms(this.activePlanet, nav);
  }

  setVisualEnabled(enabled) {
    this.visualEnabled = Boolean(enabled);
    if (!enabled) {
      this.uniforms.uAirClearTo.value = this.uniforms.uAirFrustumMax.value = 0;
      this.uniforms.uAirLutOn.value = 0;
    }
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
    _gaze.set(0, 0, -1).transformDirection(this.camera.matrixWorld).applyQuaternion(planet._invFrame);
    this.openSky = openSky(planet, _localCamera, this.openSky, _gaze);
    const { sunMu, altitude } = this.openSky;   // (from high up veilSeen() has its own account of it)
    u.uWhiten.value = LOOK.air ? 0.34 * smoothstep(sunMu, -0.07, 0.07) * (1 - smoothstep(altitude, 2500, 10000)) : 0;
    const { mie } = this.profileState.profile;
    const load = aerosolLoad(planet, _localCamera.length() - planet.R);
    u.uBetaMieScatter.value.fromArray(mie.scattering).multiplyScalar(load);
    u.uBetaMieExtinction.value.fromArray(mie.extinction).multiplyScalar(load);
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
    // Lamps and exposure of the next frame follow the sky this pass draws.
    if (this.lightingFrame) this.lightingFrame.openSky = null;
    this.lightingFrame = lightingFrame;
    if (lightingFrame) lightingFrame.openSky = this.openSky;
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
      const bake = () => {
        const air = clearAir(u, this);
        const ground = createMultipleScatteringLutWebGPU(renderer, air, { steps: 24 });
        const sky = createMultipleScatteringLutWebGPU(renderer, air, { steps: 24, grid: SKY_LIGHT_GRID });
        return {
          texture: ground.texture, skyLight: sky.texture,
          dispose() { ground.dispose(); sky.dispose(); },
        };
      };
      this.activeCache.multiple = profiler ? profiler.run('air-transport', bake) : bake();
    }
    u.tMultipleScattering.value = this.activeCache.multiple.texture;
    u.tSkyLight.value = this.activeCache.multiple.skyLight;
    u.uMultipleEnabled.value = 1;
  }

  // How far the hills shade the air: all of it from sunrise on, and no more once
  // the sun is so high that hardly any air lies behind them.
  shadeAir() {
    const u = this.uniforms, maps = this.sunMaps;
    const slice = maps?.count ? maps.cascades[maps.count - 1] : null;
    u.uLandShade.value = 0;
    u.tLand.value = null;
    if (!slice?.terrainOnly || !(slice.weight > 0) || slice.body !== this.activePlanet || !this.camera) return;
    const sun = u.uSunDirection0.value, eye = u.uCameraLocal.value;
    // (after dark the maps are a moon's)
    if (slice.lightLocal.dot(sun) < 0.999 * sun.length()) return;
    const height = eye.dot(sun) / (eye.length() * sun.length());
    const shade = (maps.light?.shadow.cascades?.blend ?? 1)
      * smoothstep(height, -0.02, 0) * (1 - smoothstep(height, 0.35, 0.5));
    if (!(shade > 0)) return;
    u.uLandShade.value = shade;
    u.tLand.value = maps.texture;
    u.uLandLayer.value = maps.count - 1;
    u.uLandBias.value = 2 * slice.texel / (slice.camera.far - slice.camera.near);
    u.uLandMatrix.value.multiplyMatrices(slice.sampleMatrix, this.camera.matrixWorld);
    u.uLandPhase.value = (u.uLandPhase.value + 0.61803398875) % 1;
  }

  // Terrain with pages of its own light (terrain-page-cache.js) has its hollows in them.
  shadeHollows() {
    const u = this.uniforms, context = this.sunMaps?.light?.shadow.cascades;
    const known = LOOK.landsky && this.activePlanet?.landform && context?.active
      && this.sunMaps.landSky?.bind(context, this.camera, u);
    u.uLandSky.value = known ? context.blend ?? 1 : 0;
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
    this.shadeAir();
    this.shadeHollows();
    u.tAo.value = ao?.tAo.value ?? u.tBase.value;
    u.uAoStrength.value = ao?.uAoStrength.value ?? 0;
    if (ao) u.uShadowTint.value.copy(ao.uShadowTint.value);
    bindSurfaceLight(this.renderer, u);
    bindHaze(this.renderer, u, readBuffer?.width ?? 0, readBuffer?.height ?? 0);
    this.lut.update(encoder, u, readBuffer?.width ?? 1, readBuffer?.height ?? 1, { enabled: this.lutEnabled });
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
    this.uniforms.tSkyLight.value = null;
    this.uniforms.uMultipleEnabled.value = 0;
    this.uniforms.uEnabled.value = 0;
    this.sceneDepthTexture = null;
    this.lut.dispose();
    this.pass.dispose();
  }
}
