import { atmosphereUniforms } from './atmosphere-uniforms.js';
import { bindStellarOcclusion } from './stellar-occlusion.js';
import * as THREE from 'three';
import { Pass, FullScreenQuad } from '../vendor/jsm/postprocessing/Pass.js';
import { atmosphereTransportGLSL, atmosphereUniformGLSL } from './atmosphere-transport-glsl.js';
import { createMultipleScatteringLut } from './atmosphere-multiple-scattering.js';
import { resolveAtmosphereModel } from './atmosphere-chemistry.js';
import { levelAir } from './atmosphere-physics.js';
import { openSky } from './atmosphere-sky-light.js';
import { veilShare } from './own-air-shader.js';
import {
  ATMOSPHERE_VIEW_STEPS, ATMOSPHERE_LUT_STEPS,
  atmosphereSampleBoundary, atmosphereQuadratureGLSL,
} from './atmosphere-quadrature.js';

const LUT_WIDTH = 256;
const LUT_HEIGHT = 96;
const LUT_STEPS = ATMOSPHERE_LUT_STEPS;
const VIEW_STEPS = ATMOSPHERE_VIEW_STEPS;
const LUT_CACHE_LIMIT = 4;

const _cameraOffset = new THREE.Vector3();
const _eyeOffset = new THREE.Vector3();
const _localCamera = new THREE.Vector3();
const _rotation = new THREE.Matrix4();
const _gaze = new THREE.Vector3();

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function raySphereDistance(radius, radialCosine, sphereRadius) {
  const b = radius * radialCosine;
  const discriminant = b * b + sphereRadius * sphereRadius - radius * radius;
  if (discriminant < 0) return Infinity;
  const root = Math.sqrt(discriminant);
  const near = -b - root;
  const far = -b + root;
  if (near > 1e-6) return near;
  return far > 1e-6 ? far : Infinity;
}

function pathHitsGround(radius, radialCosine, groundRadius) {
  const b = radius * radialCosine;
  const discriminant = b * b + groundRadius * groundRadius - radius * radius;
  return discriminant >= 0 && -b - Math.sqrt(discriminant) > 1e-6;
}

function ozoneDensity(profile, altitude) {
  return Math.max(0,
    1 - Math.abs(altitude - profile.ozoneCenterMeters) / profile.ozoneHalfWidthMeters);
}

// Authored atmosphereHeight remains a gameplay/cloud envelope. It must not
// stretch the molecular scale heights used for optical scattering.
export function atmosphereRenderProfile(planet) {
  return resolveAtmosphereModel(planet);
}

export function opticalDepthCacheKey(profile) {
  return JSON.stringify([
    profile.groundRadiusMeters,
    profile.topAltitudeMeters,
    profile.rayleighScaleHeightMeters,
    profile.mieScaleHeightMeters,
    profile.ozoneCenterMeters,
    profile.ozoneHalfWidthMeters,
    profile.levelPath,
  ]);
}

// RGB stores normalized Rayleigh/Mie/ozone optical depth; alpha marks rays
// which reach space without intersecting the ground.
function computeAtmosphereOpticalDepthRows(data, profile, yStart, yEnd,
  width = LUT_WIDTH, height = LUT_HEIGHT, steps = LUT_STEPS) {
  for (let y = yStart; y < yEnd; y++) {
    const altitude = profile.topAltitudeMeters * (y / Math.max(1, height - 1)) ** 2;
    const radius = profile.groundRadiusMeters + altitude;
    for (let x = 0; x < width; x++) {
      const angularCoordinate = -1 + 2 * x / Math.max(1, width - 1);
      const mu = angularCoordinate * Math.abs(angularCoordinate);
      const offset = (y * width + x) * 4;
      const blocked = pathHitsGround(radius, mu, profile.groundRadiusMeters);
      // Retain a valid limiting optical depth on the shadow side. Zero RGB
      // texels mixed with lit neighbours falsely remove atmospheric extinction
      // exactly at sunset. Visibility is integrated separately in the shader.
      const horizonMu = -Math.sqrt(Math.max(0,
        1 - (profile.groundRadiusMeters / radius) ** 2));
      const opticalMu = Math.max(mu, horizonMu + 1e-7);
      const distance = raySphereDistance(radius, opticalMu, profile.topRadiusMeters);
      if (!Number.isFinite(distance)) {
        data[offset + 3] = 1;
        continue;
      }
      let rayleigh = 0;
      let mie = 0;
      let ozone = 0;
      let previous = 0;
      for (let i = 0; i < steps; i++) {
        const next = atmosphereSampleBoundary(0, distance, -radius * opticalMu, (i + 1) / steps);
        const stepLength = next - previous;
        const t = (previous + next) * 0.5;
        previous = next;
        const sampleRadius = Math.sqrt(radius * radius + t * t + 2 * radius * t * opticalMu);
        const sampleAltitude = Math.max(0, sampleRadius - profile.groundRadiusMeters);
        const path = stepLength * levelAir(profile.levelPath, (radius * opticalMu + t) / sampleRadius);
        rayleigh += Math.exp(-sampleAltitude / profile.rayleighScaleHeightMeters) * path;
        mie += Math.exp(-sampleAltitude / profile.mieScaleHeightMeters) * path;
        ozone += ozoneDensity(profile, sampleAltitude) * path;
      }
      data[offset] = rayleigh / profile.rayleighScaleHeightMeters;
      data[offset + 1] = mie / profile.mieScaleHeightMeters;
      data[offset + 2] = ozone / profile.ozoneHalfWidthMeters;
      data[offset + 3] = blocked ? 0 : 1;
    }
  }
}

export function createAtmosphereOpticalDepthLut(profile,
  width = LUT_WIDTH, height = LUT_HEIGHT, steps = LUT_STEPS) {
  const data = new Float32Array(width * height * 4);
  computeAtmosphereOpticalDepthRows(data, profile, 0, height, width, height, steps);
  return { data, width, height };
}

function makeLutTextureFromData(lut) {
  const half = new Uint16Array(lut.data.length);
  for (let i = 0; i < lut.data.length; i++) {
    half[i] = THREE.DataUtils.toHalfFloat(Math.min(65000, Math.max(-65000, lut.data[i])));
  }
  const texture = new THREE.DataTexture(
    half, lut.width, lut.height, THREE.RGBAFormat, THREE.HalfFloatType,
  );
  texture.name = 'atmosphere.optical-depth';
  // RGBA16F is guaranteed linear-filterable by core WebGL 2 / ES 3.0 without
  // optional float-linear extensions, replacing 4 manual shader taps with 1.
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export function makeLutTexture(profile) {
  return makeLutTextureFromData(createAtmosphereOpticalDepthLut(profile));
}

export function prewarmOpticalDepth(pass, planet, { signal, sliceRows = 12 } = {}) {
  if (!planet?.atmoMesh) return Promise.resolve(false);
  const { profile } = atmosphereRenderProfile(planet);
  const cacheKey = opticalDepthCacheKey(profile);
  if (pass.profileCache.has(cacheKey)) return Promise.resolve(true);
  const data = new Float32Array(LUT_WIDTH * LUT_HEIGHT * 4);
  let y = 0;
  const schedule = typeof requestAnimationFrame === 'function'
    ? (fn) => requestAnimationFrame(fn)
    : (fn) => setTimeout(fn, 0);
  return new Promise((resolve) => {
    const step = () => {
      if (signal?.aborted) { resolve(false); return; }
      if (pass.profileCache.has(cacheKey)) { resolve(true); return; }
      const end = Math.min(LUT_HEIGHT, y + Math.max(1, sliceRows));
      computeAtmosphereOpticalDepthRows(data, profile, y, end, LUT_WIDTH, LUT_HEIGHT, LUT_STEPS);
      y = end;
      if (y < LUT_HEIGHT) {
        schedule(step);
        return;
      }
      if (signal?.aborted) { resolve(false); return; }
      if (!pass.profileCache.has(cacheKey)) {
        const cached = { texture: makeLutTextureFromData({ data, width: LUT_WIDTH, height: LUT_HEIGHT }) };
        pass.profileCache.set(cacheKey, cached);
        if (pass.profileCache.size > LUT_CACHE_LIMIT) {
          for (const [key, entry] of pass.profileCache) {
            if (entry === pass.activeCache) continue;
            entry.texture.dispose();
            entry.multiple?.dispose();
            pass.profileCache.delete(key);
            break;
          }
        }
      }
      resolve(true);
    };
    schedule(step);
  });
}

// Damp weather thickens the haze round a camera and dry air clears it. From
// higher up the view takes in more than one weather.
export function aerosolLoad(planet, altitude) {
  const near = 1 - THREE.MathUtils.smoothstep(altitude, 6500, 24000);
  return 1 + near * 0.5 * ((planet.surfaceAerosol ?? 0.9) - 0.9);
}

export function groundAlbedo(planet) {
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
  // Bound effective Bond albedo fed to multiple-scattering closure so bright
  // snow/ice planets never blow out into milky white fog.
  combined.r = clamp(combined.r, 0.04, 0.42);
  combined.g = clamp(combined.g, 0.04, 0.44);
  combined.b = clamp(combined.b, 0.04, 0.46);
  return combined;
}

// What the sky is lit by from below: the ground, and the white of the clouds
// over it. Half the cover is thin or full of gaps.
const CLOUD_WHITE = new THREE.Color(0.6, 0.6, 0.6);
export function floorAlbedo(planet) {
  return groundAlbedo(planet).lerp(CLOUD_WHITE, 0.5 * clamp(planet.cloudCoverage || 0, 0, 1));
}

// The air as the planet has it, for tables that outlast today's weather.
export function clearAir(uniforms, { activePlanet, profileState }) {
  const { scattering, extinction } = profileState.profile.mie;
  return {
    ...uniforms,
    uGroundAlbedo: { value: floorAlbedo(activePlanet) },
    uBetaMieScatter: { value: new THREE.Vector3().fromArray(scattering) },
    uBetaMieExtinction: { value: new THREE.Vector3().fromArray(extinction) },
  };
}

export class AtmospherePass extends Pass {
  constructor(camera) {
    super();
    this.camera = camera;
    this.activePlanet = null;
    this.profileState = null;
    this.lutTexture = null;
    this.lightingFrame = null;
    this.openSky = undefined;
    // Bounded profile LRU: keys must not retain entire inactive planet graphs.
    // WeakMap planet keys alone did not release the former Set-held textures.
    // Four 256x96 RGBA32F LUTs occupy at most 1.5 MiB before driver overhead.
    this.profileCache = new Map();
    this.visualEnabled = true;
    this.needsSwap = true;
    this.material = new THREE.ShaderMaterial({
      name: 'Atmosphere physical transport',
      depthTest: true,
      depthFunc: THREE.AlwaysDepth,
      depthWrite: true,
      blending: THREE.NoBlending,
      uniforms: { ...atmosphereUniforms(camera), tBase: { value: null }, tSceneDepth: { value: null } },
      vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */`
        precision highp float;
        #define VIEW_STEPS ${VIEW_STEPS}
        uniform sampler2D tBase, tSceneDepth;
        ${atmosphereUniformGLSL}
        varying vec2 vUv;

        ${atmosphereTransportGLSL}

        void main() {
          vec4 base = texture2D(tBase, vUv);
          if (any(isnan(base.rgb)) || any(isinf(base.rgb))) base.rgb = vec3(0.0);
          base.rgb = max(base.rgb, vec3(0.0));
          float sceneDepth = texture2D(tSceneDepth, vUv).x;
          gl_FragDepth = sceneDepth;
          if (uEnabled < 0.5) {
            gl_FragColor = base;
            return;
          }
          vec4 clip = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
          vec4 view = uInvProjection * clip;
          vec3 directionView = normalize(view.xyz / max(abs(view.w), 1e-6));
          vec3 directionWorld = normalize((uCameraWorld * vec4(directionView, 0.0)).xyz);
          vec3 direction = normalize((uWorldToLocal * vec4(directionWorld, 0.0)).xyz);
          vec2 outer = sphereHits(uCameraLocal, uTopR, direction);
          if (outer.y <= 0.0) {
            gl_FragColor = base;
            return;
          }
          float t0 = max(outer.x, 0.0);
          float t1 = outer.y;
          // Rendered terrain and liquid already write logarithmic depth into
          // tSceneDepth. Intersecting an unrendered uGroundR sphere truncated
          // sky rays wherever seas, coastal lowlands or basins lay below R,
          // painting a dark-blue band above the real horizon.
          if (sceneDepth < 0.999999) {
            float forwardDistance = pow(uCameraFar + 1.0, sceneDepth) - 1.0;
            float forwardCosine = max(-directionView.z, 0.0005);
            t1 = min(t1, forwardDistance / forwardCosine);
          }
          if (t1 <= t0) {
            gl_FragColor = base;
            return;
          }

          float span = t1 - t0;
          int steps = VIEW_STEPS;
          if (VIEW_STEPS > 8) {
            float needed = sceneDepth < 0.999999
              ? clamp(4.0 + sqrt(span) * 0.11, 4.0, float(VIEW_STEPS))
              : clamp(16.0 + span / 6500.0, 16.0, float(VIEW_STEPS));
            steps = min(VIEW_STEPS, int(needed + 0.5));
          }
          vec3 radiance, transmittance;
          airIntegrateSteps(uCameraLocal, direction, t0, t1, steps, radiance, transmittance);
          if (sceneDepth < 0.999999 && t1 < outer.y) {
            radiance *= mix(vec3(1.0), ${veilShare('transmittance.g', 'uBetaRayleigh.g * uRayleighScaleHeight * uDensityScale', 'vec3')},
              smoothstep(2000.0, 14000.0, length(uCameraLocal) - uGroundR));
          }
          gl_FragColor = vec4(radiance + base.rgb * transmittance, base.a);
        }`,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  setActivePlanet(planet, nav) {
    if (this.activePlanet === planet && planet) {
      this.updatePlanetUniforms(planet, nav);
      return;
    }
    if (this.activePlanet?.atmoMesh) this.activePlanet.atmoMesh.visible = true;
    if (this.activePlanet) this.activePlanet.atmosphereTransportUniforms = null;
    this.activePlanet = planet?.atmoMesh ? planet : null;
    this.material.uniforms.uEnabled.value
      = this.activePlanet && this.visualEnabled ? 1 : 0;
    if (!this.activePlanet) {
      this.activeCache = null;
      this.lutTexture = null;
      this.profileState = null;
      this.material.uniforms.tOpticalDepth.value = null;
      this.material.uniforms.tMultipleScattering.value = null;
      this.material.uniforms.uMultipleEnabled.value = 0;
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
      cached.multiple?.dispose(); cached.multiple = null;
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
    this.material.uniforms.tMultipleScattering.value = cached.multiple?.texture || null;
    this.material.uniforms.uMultipleEnabled.value = cached.multiple ? 1 : 0;
    this.material.uniforms.tOpticalDepth.value = this.lutTexture;
    const { profile, densityScale } = this.profileState;
    const uniforms = this.material.uniforms;
    uniforms.uGroundR.value = profile.groundRadiusMeters;
    uniforms.uTopR.value = profile.topRadiusMeters;
    uniforms.uTopAltitude.value = profile.topAltitudeMeters;
    uniforms.uRayleighScaleHeight.value = profile.rayleighScaleHeightMeters;
    uniforms.uMieScaleHeight.value = profile.mieScaleHeightMeters;
    uniforms.uOzoneCenter.value = profile.ozoneCenterMeters;
    uniforms.uOzoneHalfWidth.value = profile.ozoneHalfWidthMeters;
    uniforms.uBetaRayleigh.value.fromArray(profile.rayleigh);
    uniforms.uBetaOzone.value.fromArray(profile.ozoneAbsorption);
    uniforms.uMieAsymmetry.value = profile.mie.asymmetry ?? 0.8;
    uniforms.uDensityScale.value = densityScale;
    uniforms.uLevelPath.value = profile.levelPath;
    uniforms.uGroundAlbedo.value.copy(groundAlbedo(this.activePlanet));
    this.updatePlanetUniforms(this.activePlanet, nav);
  }

  setVisualEnabled(enabled) {
    this.visualEnabled = !!enabled;
    this.material.uniforms.uEnabled.value
      = this.activePlanet && this.visualEnabled ? 1 : 0;
  }

  prewarmPlanetProfileAsync(planet, options) {
    return prewarmOpticalDepth(this, planet, options);
  }

  updatePlanetUniforms(planet, nav) {
    if (!planet) return;
    const uniforms = this.material.uniforms;
    planet.atmosphereTransportUniforms = uniforms;
    _cameraOffset.copy(nav || planet.posUniv).sub(planet.posUniv);
    this.camera.updateWorldMatrix(true, false);
    _cameraOffset.add(_eyeOffset.setFromMatrixPosition(this.camera.matrixWorld));
    planet.worldOffsetToLocal?.(_cameraOffset, _localCamera);
    uniforms.uCameraLocal.value.copy(_localCamera);
    _gaze.set(0, 0, -1).transformDirection(this.camera.matrixWorld).applyQuaternion(planet._invFrame);
    this.openSky = openSky(planet, _localCamera, this.openSky, _gaze);
    const { mie } = this.profileState.profile;
    const load = aerosolLoad(planet, _localCamera.length() - planet.R);
    uniforms.uBetaMieScatter.value.fromArray(mie.scattering).multiplyScalar(load);
    uniforms.uBetaMieExtinction.value.fromArray(mie.extinction).multiplyScalar(load);
    _rotation.makeRotationFromQuaternion(planet._invFrame);
    uniforms.uWorldToLocal.value.copy(_rotation);
    uniforms.uRadianceScale.value = planet.stellarLightField?.radianceScale ?? 3.2;
    const sources = planet.stellarLightField?.sources || [];
    const primary = sources[0] || null;
    const secondary = sources[1] || null;
    uniforms.uSunDirection0.value.copy(primary?.localDirection || planet.sunDirLocal);
    uniforms.uSunColor0.value.copy(primary?.colorValue || new THREE.Color(1, 1, 1));
    uniforms.uSunEnergy0.value = primary?.irradianceFraction ?? 1;
    uniforms.uSunDirection1.value.copy(secondary?.localDirection || planet.sunDirLocal);
    uniforms.uSunColor1.value.copy(secondary?.colorValue || new THREE.Color(1, 1, 1));
    uniforms.uSunEnergy1.value = secondary?.irradianceFraction ?? 0;
    bindStellarOcclusion(uniforms, planet, this.material);
    const eclipse = planet.eclipseOccluder;
    uniforms.uEclipseEnabled.value = eclipse ? 1 : 0;
    if (eclipse) {
      uniforms.uEclipseCenter.value.copy(eclipse.centerLocal);
      uniforms.uEclipseRadius.value = eclipse.radius;
      uniforms.uEclipseStarAngle.value = eclipse.starAngularRadius;
    }
  }

  setLightingFrame(lightingFrame, { sunShadowPreTransmitted = false } = {}) {
    const uniforms = this.material.uniforms;
    // Lamps and exposure of the next frame follow the sky this pass draws.
    if (this.lightingFrame) this.lightingFrame.openSky = null;
    this.lightingFrame = lightingFrame;
    if (lightingFrame) lightingFrame.openSky = this.openSky;
    if (!lightingFrame) {
      uniforms.uMoonEnergy.value = 0;
      uniforms.uNightSkyEnergy.value = 0;
      uniforms.uSunShadowPreTransmitted.value = 0;
      return;
    }
    uniforms.uMoonDirection.value.copy(lightingFrame.moonDirectionLocal).normalize();
    uniforms.uMoonColor.value.copy(lightingFrame.moonColor);
    // Physical moonlight & nocturnal skyglow scale cleanly from surface to orbit
    const nearSurface = clamp((lightingFrame.proximity - 0.50) / 0.45, 0, 1);
    uniforms.uMoonEnergy.value = lightingFrame.moonIntensity * (0.28 + 0.72 * nearSurface) * 0.55;
    uniforms.uNightSkyEnergy.value = 0.08 + 0.16 * nearSurface;
    uniforms.uSunShadowPreTransmitted.value = sunShadowPreTransmitted ? 1 : 0;
  }

  prepareTransport(renderer, profiler = null) {
    if (!this.activePlanet || !this.activeCache) return;
    const uniforms = this.material.uniforms;
    if (!this.contextRenderer) {
      this.contextRenderer = renderer;
      this.onContextLost = () => {
        this.quad.dispose();
        for (const entry of this.profileCache.values()) {
          // Remove the old context's dispose listeners before Three resets
          // its property registry; the CPU optical columns remain reusable.
          entry.texture.dispose();
          entry.multiple?.dispose(); entry.multiple = null;
        }
        uniforms.uMultipleEnabled.value = 0;
        uniforms.tMultipleScattering.value = null;
      };
      renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    }
    if (!this.activeCache.multiple) {
      const bake = () => createMultipleScatteringLut(renderer, clearAir(uniforms, this));
      this.activeCache.multiple = profiler ? profiler.run('air-transport', bake) : bake();
    }
    uniforms.tMultipleScattering.value = this.activeCache.multiple.texture;
    uniforms.uMultipleEnabled.value = 1;
  }

  render(renderer, writeBuffer, readBuffer) {
    this.prepareTransport(renderer);
    const uniforms = this.material.uniforms;
    // Copy opaque logarithmic depth along with colour. The following volume
    // composite writes back into the original target: retaining its original
    // depth for sampling there would create a WebGL framebuffer feedback loop.
    const inputDepth = readBuffer.depthTexture || null;
    uniforms.tBase.value = readBuffer.texture;
    uniforms.tSceneDepth.value = inputDepth;
    uniforms.uCameraFar.value = this.camera.far;
    this.camera.updateMatrixWorld(true);
    uniforms.uInvProjection.value.copy(this.camera.projectionMatrixInverse);
    uniforms.uCameraWorld.value.copy(this.camera.matrixWorld);
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.quad.render(renderer);
    this.sceneDepthTexture = !this.renderToScreen && writeBuffer.depthTexture
      ? writeBuffer.depthTexture : inputDepth;
  }

  dispose() {
    this.contextRenderer?.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    if (this.activePlanet?.atmoMesh) this.activePlanet.atmoMesh.visible = true;
    for (const cached of this.profileCache.values()) {
      cached.texture.dispose(); cached.multiple?.dispose();
    }
    this.profileCache.clear();
    this.lutTexture = null;
    this.profileState = null;
    if (this.activePlanet) this.activePlanet.atmosphereTransportUniforms = null;
    this.activePlanet = null;
    this.activeCache = null;
    this.contextRenderer = null;
    this.material.uniforms.tOpticalDepth.value = null;
    this.material.uniforms.tMultipleScattering.value = null;
    this.material.uniforms.uMultipleEnabled.value = 0;
    this.material.uniforms.uEnabled.value = 0;
    this.sceneDepthTexture = null;
    this.material.dispose();
    this.quad.dispose();
  }
}
